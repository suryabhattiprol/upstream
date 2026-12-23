"""Measure how long each past flood took between two gauges.

Usage: VENV/bin/python -I pipeline/v2/catalogue.py --data DIR
Reads what fetch.py saved, writes DIR/v2/catalogue.json. Definitions: METHOD.md.
"""

import glob
import json
import os
import sys
from datetime import date, datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import common  # noqa: E402
import rule  # noqa: E402

import numpy as np  # noqa: E402

SNAP = "nhdsnap/NHDPlusTX/NHDPlus12/NHDSnapshot/Hydrography/"
LAKE_KM2 = 2.0
HOUR = 60
STORM_DAY = date(2025, 7, 4)


def minutes(day):
    """Local midnight (Central) as UTC minutes since 1970."""
    return int((datetime(day.year, day.month, day.day) - datetime(1970, 1, 1)).total_seconds() // 60) + 360


def load_series(work):
    parts = {}
    for path in glob.glob(os.path.join(work, "iv", "*.npz")):
        if path.endswith(".tmp.npz"):
            continue
        with np.load(path) as z:
            for key in z.files:
                if key[0] == "t":
                    parts.setdefault(key[1:], []).append((z[key], z["q" + key[1:]]))
    out = {}
    for site, chunks in parts.items():
        t = np.concatenate([c[0] for c in chunks])
        q = np.concatenate([c[1] for c in chunks])
        t, first = np.unique(t, return_index=True)
        out[site] = (t, q[first])
    return out


def cut(series, start, end):
    t, q = series
    i, j = np.searchsorted(t, [start, end])
    return t[i:j], q[i:j]


def crossing(t, q, i, level):
    """Time the flow climbs through level between samples i-1 and i."""
    if i == 0 or q[i] == q[i - 1]:
        return float(t[i])
    share = (level - q[i - 1]) / (q[i] - q[i - 1])
    return float(t[i - 1] + min(1.0, max(0.0, share)) * (t[i] - t[i - 1]))


def last_rise(t, q, peak, level):
    """Start of the final climb above level before the peak."""
    below = np.nonzero(q[:peak] < level)[0]
    if not len(below):
        return None
    i = int(below[-1]) + 1
    return crossing(t, q, i, level)


def first_rise(t, q, start, peak, level):
    """Earliest climb above level at or after start. Already above: start."""
    k = int(np.searchsorted(t, start))
    if k > peak:
        return None
    if q[k] >= level:
        return float(t[k])
    above = k + int(np.argmax(q[k:peak + 1] >= level))
    return crossing(t, q, above, level)


def gap_ok(t, start, end, limit=3 * HOUR):
    i, j = np.searchsorted(t, [start, end])
    i, j = max(0, i - 1), min(len(t), j + 1)
    return j - i > 1 and int(np.diff(t[i:j]).max()) <= limit


def measure(up, down, day, km):
    t, q = cut(up, minutes(day) - 72 * HOUR, minutes(day) + 96 * HOUR)
    a, b = np.searchsorted(t, [minutes(day) - 24 * HOUR, minutes(day) + 48 * HOUR])
    if b - a < 24:
        return None
    pu = int(a + np.argmax(q[a:b]))
    k = int(np.searchsorted(t, t[pu] - 48 * HOUR))
    if pu - k < 24 or pu >= len(t) - 1:
        return None
    base = float(q[k:pu].min())
    rise = float(q[pu]) - base
    if rise < 200:
        return None
    half = last_rise(t, q, pu, base + 0.5 * rise)
    if half is None or not gap_ok(t, half - 3 * HOUR, t[pu]):
        return None

    longest = min(96 * HOUR, (km / 1.0 + 12) * HOUR)
    s, r = cut(down, half - 60 * HOUR, half + longest)
    before = (s >= half - 48 * HOUR) & (s <= half + HOUR)
    after = np.nonzero(s >= half - 12 * HOUR)[0]
    if before.sum() < 24 or len(after) < 24 or s[-1] < half + min(longest, 2 * km / 5 * HOUR) - 6 * HOUR:
        return None
    pd = int(after[0] + np.argmax(r[after[0]:]))
    low = float(r[before].min())
    climb = float(r[pd]) - low
    event = {"up_rise": rise, "down_rise": climb, "up_peak": float(q[pu]), "down_peak": float(r[pd])}
    if climb < max(200.0, 0.2 * rise) or pd >= len(s) - 1:
        event["arrived"] = False
        return event
    level = low + 0.5 * climb
    early = first_rise(s, r, half - 12 * HOUR, pd, level)
    late = last_rise(s, r, pd, level)
    if early is None or not gap_ok(s, min(half, early), s[pd]):
        return None
    lag = None if late is None else (late - half) / 60
    peak_lag = (float(s[pd]) - float(t[pu])) / 60
    clean = (lag is not None and lag > 0 and peak_lag > 0
             and abs(lag - peak_lag) <= max(2.0, 0.5 * lag)
             and r[pd] <= 2.5 * q[pu] and 0.5 <= km / lag <= 40)
    event.update(arrived=True, first=(early - half) / 60, lag=lag, peak_lag=peak_lag, clean=bool(clean))
    return event


def lakes(data):
    size = {}
    for comid, kind, area in common.read_dbf(os.path.join(data, SNAP, "NHDWaterbody.dbf"),
                                             ["ComID", "FType", "AreaSqKm"]):
        if kind in ("LakePond", "Reservoir"):
            size[int(float(comid))] = float(area or 0)
    out = set()
    for comid, body in common.read_dbf(os.path.join(data, SNAP, "NHDFlowline.dbf"),
                                       ["ComID", "WBAreaComI"]):
        if body and size.get(int(float(body)), 0) >= LAKE_KM2:
            out.add(int(float(comid)))
    return out


def segments(data):
    """comid -> length, drainage area and slope, holes filled from neighbours."""
    reach, by_hs = {}, {}
    for comid, hs, up_hs, dn_hs, km, area in common.read_dbf(
            os.path.join(data, common.VAA),
            ["ComID", "Hydroseq", "UpHydroseq", "DnHydroseq", "LengthKM", "TotDASqKM"]):
        comid = int(float(comid))
        reach[comid] = [int(float(up_hs)), int(float(dn_hs)), float(km), float(area or 0)]
        by_hs[int(float(hs))] = comid
    up = {c: by_hs[r[0]] for c, r in reach.items() if r[0] in by_hs}
    down = {c: by_hs[r[1]] for c, r in reach.items() if r[1] in by_hs}
    slope = {int(float(c)): float(v) for c, v in
             common.read_dbf(os.path.join(data, common.SLOPES), ["COMID", "SLOPE"]) if v}
    slope, _ = rule.fill_missing({c: slope.get(c) for c in reach}, up, down, rule.valid_slope)
    area, _ = rule.fill_missing({c: r[3] for c, r in reach.items()}, up, down, rule.valid_area)
    return {c: {"km": r[2], "area": max(1.0, area[c]), "slope": max(1e-4, slope[c]),
                "down": down.get(c, 0)} for c, r in reach.items()}


def main():
    data = common.data_dir()
    work = os.path.join(data, "v2")
    pairs = json.load(open(os.path.join(work, "pairs.json")))
    floods = json.load(open(os.path.join(work, "floods.json")))
    series = load_series(work)
    wet = lakes(data)
    seg = segments(data)
    for p in pairs:
        p["lake"] = any(c in wet for c, _ in p["path"])
        p["segments"] = [[c, share * seg[c]["km"], seg[c]["area"], seg[c]["slope"]] for c, share in p["path"]]
        p["events"] = []
        if p["up"] not in series or p["down"] not in series:
            continue
        for day in [date.fromisoformat(d) for d in floods[p["up"]]] + [STORM_DAY]:
            event = measure(series[p["up"]], series[p["down"]], day, p["km"])
            if event:
                event["day"] = day.isoformat()
                p["events"].append(event)
    with open(os.path.join(work, "catalogue.json"), "w") as handle:
        json.dump(pairs, handle)

    open_pairs = [p for p in pairs if not p["lake"]]
    events = [e for p in open_pairs for e in p["events"]]
    print("pairs", len(pairs), "through a lake", len(pairs) - len(open_pairs))
    print("floods measured", len(events), "arrived", sum(e["arrived"] for e in events),
          "clean", sum(e.get("clean", False) for e in events))
    print("pairs with 8+ clean fit floods", sum(
        sum(e.get("clean", False) and e["day"] < "2019" for e in p["events"]) >= 8 for p in open_pairs))
    for y in range(2007, 2026):
        n = sum(e.get("clean", False) and e["day"].startswith(str(y)) for e in events)
        print(y, n, end="; ")
    print()
    for p in pairs:
        if p["up"] in ("08165500", "08166200"):
            storm = [e for e in p["events"] if e["day"] == STORM_DAY.isoformat()]
            print(p["name"], p["km"], "km, July 2025:", [(e.get("lag"), e.get("first")) for e in storm])


if __name__ == "__main__":
    main()
