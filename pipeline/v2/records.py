"""Write what the app shows: how long past floods took between two gauges.

Usage: VENV/bin/python -I pipeline/v2/records.py --data DIR
Writes public/data/records.json and public/data/stretches.geojson. Nothing here
is a prediction: every time is one that the two gauges recorded.
"""

import json
import os
import re
import sys
from statistics import median

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import fetch  # noqa: E402
import catalogue  # noqa: E402

MIN_FLOODS = 5
STORM_DAY = "2025-07-04"
MILES = 0.621371
WORDS = {"Rv": "River", "Ck": "Creek", "Cr": "Creek", "Fk": "Fork", "Br": "Branch", "Bu": "Bayou",
         "nr": "near", "abv": "above", "blw": "below", "bl": "below", "Ft": "Fort", "Mt": "Mount"}


def pretty(name):
    name = re.sub(r",?\s*(TX|Tex\.|NM|LA)\.?$", "", name.strip())
    return " ".join(WORDS.get(w.rstrip("."), w) for w in name.split())


def record(pair, seg):
    """One gauge pair's history, or None with too few clean floods."""
    clean = [e for e in pair["events"] if e.get("clean")]
    if pair["lake"] or len(clean) < MIN_FLOODS:
        return None
    lags = sorted(e["lag"] for e in clean)
    arrived = [e for e in pair["events"] if e["arrived"]]
    miles, path = 0.0, []
    for comid, share in pair["path"]:
        path.append([comid, round(miles, 1)])
        miles += share * seg[comid]["km"] * MILES
    storm = [e["lag"] for e in clean if e["day"] == STORM_DAY]
    return {
        "up": pair["up"], "down": pair["down"], "miles": round(miles, 1), "path": path,
        "fast": round(lags[0], 2), "mid": round(median(lags), 2),
        "floods": len(clean), "first": min(e["day"] for e in clean)[:4], "last": max(e["day"] for e in clean)[:4],
        # Floods where the river at the lower gauge got up sooner than the fastest one above.
        "early": sum(e["first"] < lags[0] for e in arrived), "arrived": len(arrived),
        "july2025": round(storm[0], 2) if storm else None,
    }


def stretches(work, used, sites):
    """River lines for every segment a record runs along, from USGS NLDI."""
    wanted = {c for r in used for c, _ in r["path"]}
    cache = os.path.join(work, "lines.json")
    lines = json.load(open(cache)) if os.path.exists(cache) else {}
    for site in sorted({r["down"] for r in used}):
        need = {str(c) for r in used if r["down"] == site for c, _ in r["path"]}
        if need <= lines.keys():
            continue
        comid = sites[site]["comid"]
        body = fetch.get(f"https://api.water.usgs.gov/nldi/linked-data/comid/{comid}"
                         "/navigation/UT/flowlines?distance=300")
        if not body:
            raise SystemExit("river line download failed; run again")
        for f in json.loads(body)["features"]:
            key = str(f["properties"]["nhdplus_comid"])
            if int(key) in wanted:
                lines[key] = f["geometry"]["coordinates"]
        json.dump(lines, open(cache, "w"))
    missing = wanted - {int(k) for k in lines}
    print("river segments", len(wanted), "without a line", len(missing))
    features = []
    for comid in sorted(wanted - missing):
        points = []
        for lon, lat in (p[:2] for p in lines[str(comid)]):
            p = [round(lon, 4), round(lat, 4)]
            if not points or points[-1] != p:
                points.append(p)
        if len(points) > 1:
            features.append({"type": "Feature", "properties": {"comid": comid},
                             "geometry": {"type": "LineString", "coordinates": thin(points)}})
    return {"type": "FeatureCollection", "features": features}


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
    used = [r for r in (record(p, seg) for p in pairs) if r]
    ids = sorted({s for r in used for s in (r["up"], r["down"])})
    gauges = [{"id": s, "name": pretty(sites[s]["name"]), "lat": round(sites[s]["lat"], 5),
               "lon": round(sites[s]["lon"], 5)} for s in ids]
    with open(os.path.join(common.OUT, "records.json"), "w") as handle:
        json.dump({"gauges": gauges, "records": used}, handle, separators=(",", ":"))
    with open(os.path.join(common.OUT, "stretches.geojson"), "w") as handle:
        json.dump(stretches(work, used, sites), handle, separators=(",", ":"))
    print("records", len(used), "gauges", len(gauges), "floods behind them", sum(r["floods"] for r in used))


if __name__ == "__main__":
    main()
