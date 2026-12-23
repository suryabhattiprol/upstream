"""Download the gauge records the travel times are measured from.

Usage: VENV/bin/python -I pipeline/v2/fetch.py --data DIR
DIR is the raw data folder (outside the repo). It needs iv/meta/sites_expanded.rdb
(USGS site list) and the NHDPlus VPU 12 tables used by the first pipeline.
Every stage caches its output, so the script can be run again after a stop.
"""

import gzip
import hashlib
import json
import os
import sys
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import common  # noqa: E402

import numpy as np  # noqa: E402

NWIS = "https://nwis.waterservices.usgs.gov/nwis"
NLDI = "https://api.water.usgs.gov/nldi/linked-data/nwissite/USGS-"
AGENT = {"User-Agent": "upstream-research", "Accept-Encoding": "gzip"}
FIRST, LAST = "2007-10-01", "2024-12-31"
STORM_2025 = (date(2025, 6, 30), date(2025, 7, 9))
MIN_KM, MAX_KM, MAX_AREA_RATIO = 5.0, 250.0, 3.0
MIN_FLOW_CFS, FLOW_QUANTILE, GAP_DAYS = 500.0, 0.98, 10
TZ = {"CST": -6, "CDT": -5, "MST": -7, "MDT": -6, "UTC": 0}
LOCK = threading.Lock()


def get(url, tries=4):
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=120) as r:
                body = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
                return body.decode("utf-8", "replace")
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return ""
            print("HTTP", error.code, url[:160], flush=True)
            time.sleep(20 * (attempt + 1))
        except Exception as error:
            print("ERR", error, url[:160], flush=True)
            time.sleep(5 * (attempt + 1))
    return None


def rdb_rows(text):
    """Yield (site, datetime text, tz, value) from a USGS tab separated reply."""
    cols = None
    for line in text.splitlines():
        if not line or line[0] == "#":
            continue
        parts = line.split("\t")
        if parts[0] == "agency_cd":
            cols = {name: i for i, name in enumerate(parts)}
            values = [i for name, i in cols.items()
                      if name.endswith("_00060") or name.endswith("_00060_00003")]
            continue
        if parts[0] != "USGS" or cols is None:
            continue
        for i in values:
            try:
                value = float(parts[i])
            except (ValueError, IndexError):
                continue
            if value >= 0:
                tz = parts[cols["tz_cd"]] if "tz_cd" in cols else None
                yield parts[cols["site_no"]], parts[cols["datetime"]], tz, value
                break


def sites(data):
    path = os.path.join(data, "iv", "meta", "sites_expanded.rdb")
    out, cols = [], None
    for line in open(path):
        if line[0] == "#":
            continue
        parts = line.rstrip("\n").split("\t")
        if parts[0] == "agency_cd":
            cols = {name: i for i, name in enumerate(parts)}
        elif parts[0] == "USGS" and parts[cols["site_tp_cd"]].startswith("ST"):
            if parts[cols["huc_cd"]].startswith("12"):
                out.append({"site": parts[cols["site_no"]], "name": parts[cols["station_nm"]],
                            "huc8": parts[cols["huc_cd"]][:8],
                            "lat": float(parts[cols["dec_lat_va"]]),
                            "lon": float(parts[cols["dec_long_va"]])})
    return out


def link_gauges(work, rows):
    path = os.path.join(work, "links.json")
    done = json.load(open(path)) if os.path.exists(path) else {}

    def one(row):
        body = get(NLDI + row["site"])
        if body is None:
            return
        try:
            props = json.loads(body)["features"][0]["properties"] if body else {}
        except (ValueError, KeyError, IndexError):
            props = {}
        with LOCK:
            done[row["site"]] = {"comid": props.get("comid"), "measure": props.get("measure")}

    todo = [r for r in rows if r["site"] not in done]
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(one, todo))
    json.dump(done, open(path, "w"))
    return done


def daily(work, rows):
    path = os.path.join(work, "daily.json.gz")
    if os.path.exists(path):
        return json.load(gzip.open(path, "rt"))
    ids = [r["site"] for r in rows]
    batches = [ids[i:i + 20] for i in range(0, len(ids), 20)]
    out = {}

    def one(batch):
        body = get(f"{NWIS}/dv/?format=rdb&sites={','.join(batch)}&startDT={FIRST}&endDT={LAST}"
                   "&parameterCd=00060&statCd=00003")
        if body is None:
            raise SystemExit("daily download failed; run again")
        for site, when, _, value in rdb_rows(body):
            with LOCK:
                out.setdefault(site, []).append((when[:10], value))

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(one, batches))
    with gzip.open(path, "wt") as handle:
        json.dump(out, handle)
    return out


def network(data):
    fields = ["ComID", "Hydroseq", "DnHydroseq", "LengthKM", "TotDASqKM", "FromMeas", "ToMeas"]
    reach, by_hs = {}, {}
    for row in common.read_dbf(os.path.join(data, common.VAA), fields):
        comid, hs, dn = (int(float(v)) for v in row[:3])
        reach[comid] = {"dn_hs": dn, "km": float(row[3]), "area": float(row[4] or 0),
                        "from": float(row[5]), "to": float(row[6])}
        by_hs[hs] = comid
    for r in reach.values():
        r["down"] = by_hs.get(r["dn_hs"])
    return reach


def low_flow_only(series, area_km2):
    """True for a gauge that stops reporting when the river gets high."""
    values = np.array([v for _, v in series])
    top = float(values.max())
    return top < area_km2 and top < 2 * float(np.quantile(values, 0.999))


def pairs(work, reach, rows, links, flows):
    """Each gauge with the next usable gauge downstream of it."""
    gauges, on_comid = {}, {}
    for row in rows:
        link = links.get(row["site"], {})
        comid = int(link["comid"]) if link.get("comid") else None
        if comid not in reach or len(flows.get(row["site"], [])) < 1000 or link.get("measure") is None:
            continue
        r = reach[comid]
        if low_flow_only(flows[row["site"]], r["area"]):
            continue
        frac = (float(link["measure"]) - r["from"]) / ((r["to"] - r["from"]) or 1)
        gauges[row["site"]] = dict(row, comid=comid, frac=min(1.0, max(0.0, frac)), area=r["area"])
        on_comid.setdefault(comid, []).append(row["site"])

    out = []
    for site, g in gauges.items():
        comid, path, km, neighbour = g["comid"], [], 0.0, True
        covered = g["frac"]  # share of this flowline between the point and its downstream end
        while comid is not None and km <= MAX_KM and reach[comid]["area"] < MAX_AREA_RATIO * g["area"]:
            for other in sorted(on_comid.get(comid, []), key=lambda s: -gauges[s]["frac"]):
                frac = gauges[other]["frac"]
                part = covered - frac if comid == g["comid"] else 1.0 - frac
                total = km + part * reach[comid]["km"]
                if other == site or part < 0 or total < MIN_KM:
                    continue
                if total <= MAX_KM and gauges[other]["area"] < MAX_AREA_RATIO * g["area"]:
                    out.append({"up": site, "down": other, "km": round(total, 3), "next": neighbour,
                                "path": path + [[comid, round(part, 4)]],
                                "huc8": g["huc8"], "name": f"{g['name']} > {gauges[other]['name']}",
                                "up_area": g["area"], "down_area": gauges[other]["area"]})
                # Only the first gauge met counts as the neighbour, kept or not.
                neighbour = False
            path.append([comid, round(covered, 4)])
            km += covered * reach[comid]["km"]
            covered, comid = 1.0, reach[comid]["down"]
    json.dump(gauges, open(os.path.join(work, "gauges.json"), "w"))
    json.dump(out, open(os.path.join(work, "pairs.json"), "w"))
    return gauges, out


def floods(series):
    """Days of daily mean flood peaks, biggest first, GAP_DAYS apart."""
    values = np.array([v for _, v in series])
    if not len(values):
        return []
    threshold = max(MIN_FLOW_CFS, float(np.quantile(values, FLOW_QUANTILE)))
    picked = []
    for day, value in sorted(series, key=lambda x: -x[1]):
        if value < threshold:
            break
        d = date.fromisoformat(day)
        if all(abs((d - p).days) > GAP_DAYS for p in picked):
            picked.append(d)
    return sorted(picked)


def plan_requests(work, links_pairs, flows):
    """Group the wanted days into requests of up to 24 days and 30 gauges."""
    wanted = {}
    events = {}
    for p in links_pairs:
        days = events.setdefault(p["up"], floods(flows[p["up"]]))
        for d in list(days) + [None]:
            start, end = STORM_2025 if d is None else (d - timedelta(days=3), d + timedelta(days=5))
            for site in (p["up"], p["down"]):
                wanted.setdefault(site, []).append((start, end))
    json.dump({s: [d.isoformat() for d in v] for s, v in events.items()},
              open(os.path.join(work, "floods.json"), "w"))
    flat = sorted((start, end, site) for site, spans in wanted.items() for start, end in spans)
    clusters, current = [], None
    for start, end, site in flat:
        if current and start <= current[1] + timedelta(days=1) and (end - current[0]).days <= 24:
            current[1] = max(current[1], end)
            current[2].add(site)
        else:
            current = [start, end, {site}]
            clusters.append(current)
    requests = []
    for start, end, group in clusters:
        ids = sorted(group)
        requests += [(start, end, ids[i:i + 30]) for i in range(0, len(ids), 30)]
    return requests


def fetch_iv(work, requests):
    folder = os.path.join(work, "iv")
    os.makedirs(folder, exist_ok=True)
    done = [0]

    def one(item):
        start, end, ids = item
        path = os.path.join(folder, f"{start}_{end}_{hashlib.sha1(''.join(ids).encode()).hexdigest()[:12]}.npz")
        if not os.path.exists(path):
            body = get(f"{NWIS}/iv/?format=rdb&sites={','.join(ids)}&startDT={start}&endDT={end}"
                       "&parameterCd=00060")
            if body is None:
                return
            series, stamp = {}, {}
            for site, when, tz, value in rdb_rows(body):
                key = (when, tz)
                if key not in stamp:
                    local = datetime.fromisoformat(when) - timedelta(hours=TZ.get(tz, -6))
                    stamp[key] = int((local - datetime(1970, 1, 1)).total_seconds() // 60)
                series.setdefault(site, ([], []))
                series[site][0].append(stamp[key])
                series[site][1].append(value)
            arrays = {}
            for site, (t, q) in series.items():
                arrays["t" + site] = np.array(t, dtype=np.int32)
                arrays["q" + site] = np.array(q, dtype=np.float32)
            np.savez_compressed(path + ".tmp.npz", **arrays)
            os.replace(path + ".tmp.npz", path)
        with LOCK:
            done[0] += 1
            if done[0] % 50 == 0 or done[0] == len(requests):
                print(f"iv {done[0]}/{len(requests)}", flush=True)

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(one, requests))
    print("iv complete", done[0], "of", len(requests), flush=True)


def reservoir_list(work):
    """USGS reservoir and lake gauges. records.py uses them to find dams."""
    path = os.path.join(work, "lakes.rdb")
    if os.path.exists(path):
        return
    body = get(f"{NWIS}/site/?format=rdb&huc=12&siteType=LK&siteStatus=all")
    if not body:
        raise SystemExit("reservoir list download failed; run again")
    with open(path, "w") as handle:
        handle.write(body)


def main():
    data = common.data_dir()
    work = os.path.join(data, "v2")
    os.makedirs(work, exist_ok=True)
    reservoir_list(work)
    rows = sites(data)
    print("sites", len(rows), flush=True)
    links = link_gauges(work, rows)
    print("linked", sum(1 for v in links.values() if v.get("comid")), flush=True)
    flows = daily(work, rows)
    print("with daily values", len(flows), flush=True)
    gauges, found = pairs(work, network(data), rows, links, flows)
    print("gauges", len(gauges), "pairs", len(found), flush=True)
    requests = plan_requests(work, found, flows)
    print("iv requests", len(requests), flush=True)
    fetch_iv(work, requests)


if __name__ == "__main__":
    main()
