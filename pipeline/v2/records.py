"""Write what the app shows: how long past floods took between two gauges.

Usage: VENV/bin/python -I pipeline/v2/records.py --data DIR
Writes public/data/records.json and public/data/stretches.geojson. Nothing here
is a prediction: every time is one that the two gauges recorded.
"""

import gzip
import json
import os
import re
import sys
from datetime import date, datetime
from math import ceil, cos, hypot, radians

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import fetch  # noqa: E402
import catalogue  # noqa: E402

import numpy as np  # noqa: E402

MIN_FLOODS = 5
STORM_DAY = "2025-07-04"
MILES = 0.621371
WORDS = {"Rv": "River", "Ck": "Creek", "Cr": "Creek", "Fk": "Fork", "Br": "Branch", "Bu": "Bayou",
         "nr": "near", "abv": "above", "blw": "below", "bl": "below", "Ft": "Fort", "Mt": "Mount"}


def pretty(name):
    name = re.sub(r",?\s*(TX|Tex\.|NM|LA)\.?$", "", name.strip())
    return " ".join(WORDS.get(w.rstrip("."), w) for w in name.split())


def path_km(path, seg):
    return sum(share * seg[c]["km"] for c, share in path)


def layout(pair, seg, sites):
    """[comid, miles from the upper gauge to the segment's top, segment miles], and
    the part of each segment (fractions from its top) that lies between the gauges."""
    first = 1.0 - sites[pair["up"]]["frac"]
    top = -first * seg[pair["path"][0][0]]["km"] * MILES
    rows, parts = [], {}
    for i, (comid, _) in enumerate(pair["path"]):
        length = seg[comid]["km"] * MILES
        low = first if i == 0 else 0.0
        high = 1.0 - sites[pair["down"]]["frac"] if i == len(pair["path"]) - 1 else 1.0
        rows.append([comid, round(top, 2), round(length, 2)])
        parts[comid] = (low, high)
        top += length
    return rows, parts


def between(pair, sites):
    """Other gauges that sit on the path, with their distance in km from the upper one."""
    order = {c: i for i, (c, _) in enumerate(pair["path"])}
    last = len(order) - 1
    out = []
    for site, g in sites.items():
        i = order.get(g["comid"])
        if i is None or site in (pair["up"], pair["down"]):
            continue
        if i == 0 and g["frac"] >= sites[pair["up"]]["frac"]:
            continue
        if i == last and g["frac"] <= sites[pair["down"]]["frac"]:
            continue
        out.append((site, i))
    return out


def in_order(event, pair, seg, sites, series, middle):
    """True when every gauge in between also rose, after the upper and before the lower."""
    day = date.fromisoformat(event["day"])
    for site, i in middle:
        km = sum(share * seg[c]["km"] for c, share in pair["path"][:i])
        comid = pair["path"][i][0]
        above = (sites[pair["up"]]["frac"] if i == 0 else 1.0) - sites[site]["frac"]
        km += above * seg[comid]["km"]
        if site not in series:
            return False
        step = catalogue.measure(series[pair["up"]], series[site], day, max(km, 1.0))
        if not step or not step["arrived"] or step["lag"] is None:
            return False
        if not -0.5 <= step["lag"] <= event["lag"] + 0.5:
            return False
    return True


def at_least(ordered, share):
    """The shortest time that at least this share of floods matched or beat."""
    return ordered[max(0, ceil(share * len(ordered)) - 1)]


def record(pair, seg, sites, series, flows):
    """One gauge pair's history, or None with too few floods that hold up."""
    middle = between(pair, sites)
    good = [e for e in pair["events"] if e.get("clean") and in_order(e, pair, seg, sites, series, middle)]
    if len(good) < MIN_FLOODS:
        return None
    lags = sorted(e["lag"] for e in good)
    # A river already high when the upper flood began says nothing about what came first.
    arrived = [e for e in pair["events"] if e["arrived"] and e["first"] > -11.0]
    # July 4, 2025 is shown only where the upper gauge really flooded that week.
    level = unusual_flow(flows[pair["up"]])
    storm = [e["lag"] for e in good if e["day"] == STORM_DAY and e["up_peak"] >= level]
    return {
        "up": pair["up"], "down": pair["down"], "miles": round(path_km(pair["path"], seg) * MILES, 1),
        "path": layout(pair, seg, sites)[0],
        "quickest": round(lags[0], 2), "quarter": round(at_least(lags, 0.25), 2), "half": round(at_least(lags, 0.5), 2),
        "floods": len(good), "first": min(e["day"] for e in good)[:4], "last": max(e["day"] for e in good)[:4],
        "early": sum(e["first"] < lags[0] for e in arrived), "arrived": len(arrived),
        "july2025": round(storm[0], 2) if storm else None,
    }


def consistent(found):
    """Drop a longer record that claims to be quicker than a shorter one inside it."""
    kept = []
    for r in sorted(found, key=lambda r: r["miles"]):
        on_path = {c for c, _, _ in r["path"]}
        inside = [s for s in kept if s["miles"] < r["miles"]
                  and (s["up"] == r["up"] or s["down"] == r["down"])
                  and {c for c, _, _ in s["path"]} <= on_path]
        if all(r["quarter"] >= s["quarter"] and r["half"] >= s["half"] for s in inside):
            kept.append(r)
    return kept


def reservoirs(work):
    """Positions of USGS reservoir and lake gauges, which mark dams the map misses."""
    cols, out = None, []
    for line in open(os.path.join(work, "lakes.rdb")):
        if line[0] == "#":
            continue
        parts = line.rstrip("\n").split("\t")
        if parts[0] == "agency_cd":
            cols = {name: i for i, name in enumerate(parts)}
        elif parts[0] == "USGS":
            try:
                out.append((float(parts[cols["dec_long_va"]]), float(parts[cols["dec_lat_va"]])))
            except ValueError:
                continue
    return out


def near_dam(pair, seg, sites, lines, dams, km=1.0):
    parts = layout(pair, seg, sites)[1]
    for comid, (low, high) in parts.items():
        for lon, lat in cut(lines.get(str(comid), []), low, high):
            xk = 111.32 * cos(radians(lat))
            if any(abs(lat - b) * 110.57 < km and hypot((lon - a) * xk, (lat - b) * 110.57) < km for a, b in dams):
                return True
    return False


def cut(points, low, high):
    """The part of a line between two fractions of its length."""
    points = [p[:2] for p in points]
    if len(points) < 2 or high <= low:
        return []
    steps = [hypot((b[0] - a[0]) * cos(radians(a[1])), b[1] - a[1]) for a, b in zip(points, points[1:])]
    total = sum(steps) or 1.0
    start, end, done, out = low * total, high * total, 0.0, []
    for (a, b), length in zip(zip(points, points[1:]), steps):
        if length and done + length >= start and done <= end:
            for t in (max(0.0, (start - done) / length), min(1.0, (end - done) / length)):
                p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
                if not out or out[-1] != p:
                    out.append(p)
        done += length
    return out


def river_lines(work, candidates, sites):
    """River lines for every segment a candidate pair runs along, from USGS NLDI."""
    cache = os.path.join(work, "lines.json")
    lines = json.load(open(cache)) if os.path.exists(cache) else {}
    wanted = {c for p in candidates for c, _ in p["path"]}
    for site in sorted({p["down"] for p in candidates}):
        need = {str(c) for p in candidates if p["down"] == site for c, _ in p["path"]}
        if need <= lines.keys():
            continue
        body = fetch.get(f"https://api.water.usgs.gov/nldi/linked-data/comid/{sites[site]['comid']}"
                         "/navigation/UT/flowlines?distance=300")
        if not body:
            raise SystemExit("river line download failed; run again")
        for f in json.loads(body)["features"]:
            key = str(f["properties"]["nhdplus_comid"])
            if int(key) in wanted:
                lines[key] = f["geometry"]["coordinates"]
        json.dump(lines, open(cache, "w"))
    print("river segments", len(wanted), "without a line", len({str(c) for c in wanted} - lines.keys()))
    return lines


def stretches(used, pairs_by_key, seg, sites, lines):
    """Lines clipped to the gauges. a and b are the kept part of each segment."""
    ranges = {}
    for r in used:
        for comid, (low, high) in layout(pairs_by_key[r["up"], r["down"]], seg, sites)[1].items():
            old = ranges.get(comid, (low, high))
            ranges[comid] = (min(low, old[0]), max(high, old[1]))
    features = []
    for comid, (low, high) in sorted(ranges.items()):
        points = []
        for lon, lat in cut(lines.get(str(comid), []), low, high):
            p = [round(lon, 4), round(lat, 4)]
            if not points or points[-1] != p:
                points.append(p)
        if len(points) > 1:
            features.append({"type": "Feature",
                             "properties": {"comid": comid, "a": round(low, 4), "b": round(high, 4)},
                             "geometry": {"type": "LineString", "coordinates": thin(points)}})
    return {"type": "FeatureCollection", "features": features}


def place_gauges(candidates, sites, lines, seg):
    """Where USGS's river index point is far from the gauge's own coordinates, use the
    coordinates. Returns the gauges that still cannot be placed on their segment."""
    lost = set()
    for site, g in sites.items():
        line = [p[:2] for p in lines.get(str(g["comid"]), [])]
        if len(line) < 2:
            continue
        xk = 111.32 * cos(radians(g["lat"]))
        steps = [hypot((b[0] - a[0]) * xk, (b[1] - a[1]) * 110.57) for a, b in zip(line, line[1:])]
        total = sum(steps)

        def away(share_below):
            here = cut(line, 0.0, max(1e-6, 1.0 - share_below))
            end = here[-1] if here else line[0]
            return hypot((end[0] - g["lon"]) * xk, (end[1] - g["lat"]) * 110.57)

        if away(g["frac"]) <= 0.5:
            continue
        best = min((i / 200 for i in range(201)), key=away)
        if away(best) > 0.5:
            lost.add(site)
            continue
        change, g["frac"] = best - g["frac"], best
        for p in candidates:
            if p["up"] == site:
                p["path"][0][1] += change
            if p["down"] == site:
                p["path"][-1][1] -= change
        print("moved", g["name"], "by", round(change * seg[g["comid"]]["km"], 1), "km along its segment")
    return lost


def flood_stages(work, ids):
    """National Weather Service flood heights, kept only where NOAA's observed height
    agrees with the USGS gauge height, so both are on the same scale."""
    path = os.path.join(work, "stages.json")
    if os.path.exists(path):
        cached = json.load(open(path))
        if set(ids) <= cached.keys():
            return cached
    usgs = {}
    for i in range(0, len(ids), 100):
        body = fetch.get(f"{fetch.NWIS}/iv/?format=json&parameterCd=00065&period=P1D&sites={','.join(ids[i:i + 100])}")
        if not body:
            raise SystemExit("gauge height download failed; run again")
        for series in json.loads(body)["value"]["timeSeries"]:
            usgs[series["sourceInfo"]["siteCode"][0]["value"]] = [
                (datetime.fromisoformat(v["dateTime"]), float(v["value"])) for v in series["values"][0]["value"]]
    out = {}
    for site in ids:
        body = fetch.get(f"https://api.water.noaa.gov/nwps/v1/gauges/{site}")
        info = json.loads(body) if body else {}
        levels = (info.get("flood") or {}).get("categories") or {}
        seen = (info.get("status") or {}).get("observed") or {}
        out[site] = {}
        if str(info.get("usgsId")) != site or seen.get("primaryUnit") != "ft" or not usgs.get(site):
            continue
        when = datetime.fromisoformat(seen["validTime"].replace("Z", "+00:00"))
        near = min(usgs[site], key=lambda v: abs((v[0] - when).total_seconds()))
        if abs(near[1] - seen["primary"]) > 0.3:
            continue
        for key, name in (("action", "action"), ("minor", "flood")):
            stage = (levels.get(key) or {}).get("stage", -9999)
            if stage > -999:
                out[site][name] = stage
    json.dump(out, open(path, "w"))
    return out


def unusual_flow(values):
    """The same flow level that picked floods for the records."""
    return max(fetch.MIN_FLOW_CFS, float(np.quantile([v for _, v in values], fetch.FLOW_QUANTILE)))


def thin(points, tolerance=0.0003):
    """Douglas and Peucker line simplification."""
    if len(points) < 3:
        return points
    (ax, ay), (bx, by) = points[0], points[-1]
    dx, dy = bx - ax, by - ay
    norm = dx * dx + dy * dy
    worst, index = 0.0, 0
    for i in range(1, len(points) - 1):
        px, py = points[i]
        t = 0.0 if not norm else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / norm))
        d = ((px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2) ** 0.5
        if d > worst:
            worst, index = d, i
    if worst <= tolerance:
        return [points[0], points[-1]]
    return thin(points[:index + 1], tolerance)[:-1] + thin(points[index:], tolerance)


def main():
    data = common.data_dir()
    work = os.path.join(data, "v2")
    seg = catalogue.segments(data)
    pairs = json.load(open(os.path.join(work, "catalogue.json")))
    sites = json.load(open(os.path.join(work, "gauges.json")))
    series = catalogue.load_series(work)
    flows = json.load(gzip.open(os.path.join(work, "daily.json.gz"), "rt"))
    candidates = [p for p in pairs
                  if not p["lake"] and sum(bool(e.get("clean")) for e in p["events"]) >= MIN_FLOODS]
    lines = river_lines(work, candidates, sites)
    lost = place_gauges(candidates, sites, lines, seg)
    for name in sorted(sites[s]["name"] for s in lost):
        print("cannot place", name)
    dams = reservoirs(work)
    open_pairs = [p for p in candidates if not {p["up"], p["down"]} & lost
                  and all(share > 0 for _, share in p["path"])
                  and not near_dam(p, seg, sites, lines, dams)]
    held = [r for r in (record(p, seg, sites, series, flows) for p in open_pairs) if r]
    used = consistent(held)
    print("candidates", len(candidates), "after dams", len(open_pairs),
          "after in-between gauges", len(held), "after consistency", len(used))
    by_key = {(p["up"], p["down"]): p for p in pairs}
    ids = sorted({s for r in used for s in (r["up"], r["down"])})
    stages = flood_stages(work, ids)
    gauges = [{"id": s, "name": pretty(sites[s]["name"]), "lat": round(sites[s]["lat"], 5),
               "lon": round(sites[s]["lon"], 5), "high": round(unusual_flow(flows[s])), **stages[s]} for s in ids]
    with open(os.path.join(common.OUT, "records.json"), "w") as handle:
        json.dump({"gauges": gauges, "records": used}, handle, separators=(",", ":"))
    with open(os.path.join(common.OUT, "stretches.geojson"), "w") as handle:
        json.dump(stretches(used, by_key, seg, sites, lines), handle, separators=(",", ":"))
    print("records", len(used), "gauges", len(gauges), "floods behind them", sum(r["floods"] for r in used),
          "gauges with something upstream", len({r["down"] for r in used}))


if __name__ == "__main__":
    main()
