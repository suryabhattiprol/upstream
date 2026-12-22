"""Arrival model and gate 3. Implements the definitions in METHOD.md.

Reads only public/data (standard library only).

    python3 pipeline/model.py            run, write public/data/results.json
    python3 pipeline/model.py --report   run and print, write nothing
"""

import array
import json
import math
import os
import sys
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

RULES = ("rule", "baseline")
SPACING_M = 100.0
HUNT_LIMIT_H = 3.0
REACH_LIMIT = 0.30


def read_json(name):
    with open(os.path.join(common.OUT, name)) as handle:
        return json.load(handle)


def load_table():
    """comid -> {"rule": m/s, "baseline": m/s, "km": length, "down": comid}."""
    count = read_json("velocity_vpu12.json")["count"]
    with open(os.path.join(common.OUT, "velocity_vpu12.bin"), "rb") as handle:
        raw = handle.read()
    assert len(raw) == 20 * count and sys.byteorder == "little"
    columns = [array.array(code, raw[4 * count * i: 4 * count * (i + 1)])
               for i, code in enumerate("ifffi")]
    return {c: {"baseline": b, "rule": r, "km": km, "down": d}
            for c, b, r, km, d in zip(*columns)}


def reach_hours(table, comid, rule, share=1.0):
    return table[comid]["km"] * 1000.0 * share / table[comid][rule] / 3600.0


def hours_to_gauge(table, rule, comid, share_below, outlet, outlet_share_below):
    """Travel time from a point on a reach to a gauge downstream of it.

    share_below is the part of the point's reach that lies below the point, and
    outlet_share_below the part of the gauge's reach that lies below the gauge.
    Returns None if the point does not drain to the gauge.
    """
    if comid == outlet:
        return reach_hours(table, comid, rule, max(0.0, share_below - outlet_share_below))
    total = reach_hours(table, comid, rule, share_below)
    current, steps = table[comid]["down"], 0
    while current and current != outlet:
        total += reach_hours(table, current, rule)
        current, steps = table[current]["down"], steps + 1
        if steps > 10000:
            return None
    if current != outlet:
        return None
    return total + reach_hours(table, outlet, rule, 1.0 - outlet_share_below)


def densify(coords, x_scale, y_scale):
    """Points along a line, at most SPACING_M apart, as (x, y, share_below).

    The line runs from upstream to downstream.
    """
    xy = [(lon * x_scale, lat * y_scale) for lon, lat in coords]
    lengths = [math.dist(a, b) for a, b in zip(xy, xy[1:])]
    total = sum(lengths)
    points, done = [], 0.0
    for (ax, ay), (bx, by), length in zip(xy, xy[1:], lengths):
        pieces = max(1, math.ceil(length / SPACING_M))
        for i in range(pieces):
            f = i / pieces
            share = 1.0 - (done + f * length) / total if total else 0.0
            points.append((ax + f * (bx - ax), ay + f * (by - ay), share))
        done += length
    points.append((xy[-1][0], xy[-1][1], 0.0))
    return points


def arrival_curve(cells):
    """Rain volume arriving in each minute.

    cells: list of (travel time in minutes, [volume per hourly frame]). Frame i
    falls evenly from minute 60*i to minute 60*(i+1).
    """
    frames = len(cells[0][1])
    horizon = int(math.ceil(max(tau for tau, _ in cells))) + 60 * frames + 1
    curve = [0.0] * horizon
    for tau, volumes in cells:
        for i, volume in enumerate(volumes):
            if not volume:
                continue
            start = 60 * i + tau
            end = start + 60
            rate = volume / 60.0
            for minute in range(int(start), int(math.ceil(end))):
                curve[minute] += rate * (min(end, minute + 1) - max(start, minute))
    return curve


def peak_minute(curve):
    top = max(curve)
    return next(i for i, v in enumerate(curve) if v >= top * (1 - 1e-9))


def quantile(ordered, q):
    return ordered[min(len(ordered) - 1, int(q * len(ordered)))]


def parse_cdt(text):
    return datetime.fromisoformat(text).replace(tzinfo=common.CDT)


def format_cdt(moment):
    return moment.strftime("%Y-%m-%dT%H:%M")


def load_rain():
    meta = read_json("mrms_hunt.json")
    with open(os.path.join(common.OUT, "mrms_hunt.bin"), "rb") as handle:
        values = array.array("H", handle.read())
    size = meta["ny"] * meta["nx"]
    assert len(values) == size * len(meta["frames"])
    frames = [values[i * size:(i + 1) * size] for i in range(len(meta["frames"]))]
    return meta, frames


def run_basin(key, table, gauge, meta, frames, start):
    lines = read_json(key + "_flowlines.geojson")["features"]
    basin = read_json(key + "_basin.geojson")["features"][0]["geometry"]
    y_scale = 110574.0
    x_scale = 111320.0 * math.cos(math.radians(gauge["lat"]))

    ends = {f["properties"]["comid"]: f["geometry"]["coordinates"] for f in lines}
    links = [(c, table[c]["down"]) for c in ends if table[c]["down"] in ends]
    gaps = sum(1 for c, d in links
               if math.dist(ends[c][-1], ends[d][0]) > 0.001)
    assert gaps <= 0.02 * len(links), f"{key}: {gaps} of {len(links)} links misaligned"

    points = [(x, y, comid, share)
              for comid, coords in ends.items()
              for x, y, share in densify(coords, x_scale, y_scale)]

    step = meta["step_deg"]
    cells = []
    for row in range(meta["ny"]):
        lat = meta["lat0"] - step * row
        for col in range(meta["nx"]):
            lon = meta["lon0"] + step * col
            if not common.inside(lon, lat, basin):
                continue
            x, y = lon * x_scale, lat * y_scale
            _, _, comid, share = min(
                points, key=lambda p: (p[0] - x) ** 2 + (p[1] - y) ** 2)
            area = (step * 111320.0 * math.cos(math.radians(lat))) * (step * y_scale)
            index = row * meta["nx"] + col
            volumes = [f[index] * meta["scale_mm"] / 1000.0 * area for f in frames]
            cells.append((comid, share, volumes))

    results = {}
    for rule in RULES:
        timed = []
        for comid, share, volumes in cells:
            tau = hours_to_gauge(table, rule, comid, share, gauge["comid"],
                                 gauge["reach_fraction_below_gauge"])
            assert tau is not None, (key, comid)
            timed.append((tau * 60.0, volumes))
        curve = arrival_curve(timed)
        taus = sorted(t / 60.0 for t, _ in timed)
        minute = peak_minute(curve)
        top = max(curve)
        results[rule] = {
            "travel_hours": {
                "earliest": round(taus[0], 2), "p10": round(quantile(taus, 0.10), 2),
                "median": round(quantile(taus, 0.50), 2),
                "p90": round(quantile(taus, 0.90), 2), "slowest": round(taus[-1], 2)},
            "predicted_peak_cdt": format_cdt(start + timedelta(minutes=minute)),
            "curve": {"start_cdt": format_cdt(start), "step_minutes": 5,
                      "relative": [round(v / top, 4) for v in curve[::5]]},
        }
    return {"cells": len(cells), "rules": results}


def run():
    table = load_table()
    gauges = {g["key"]: g for g in read_json("gauges.json")["gauges"]}
    meta, frames = load_rain()
    start = parse_cdt(meta["frames"][0]["end_cdt"]) - timedelta(hours=1)

    basins = {key: run_basin(key, table, gauges[key], meta, frames, start)
              for key, *_ in common.GAUGES}

    reaches = []
    for upper, lower in (("hunt", "kerrville"), ("kerrville", "comfort")):
        a, b = gauges[upper], gauges[lower]
        observed = {
            source: (parse_cdt(b[source + "_peak_cdt"])
                     - parse_cdt(a[source + "_peak_cdt"])).total_seconds() / 3600.0
            for source in ("usgs", "paper")}
        length, current = a["reach_fraction_below_gauge"] * table[a["comid"]]["km"], \
            table[a["comid"]]["down"]
        while current != b["comid"]:
            length += table[current]["km"]
            current = table[current]["down"]
        length += (1 - b["reach_fraction_below_gauge"]) * table[b["comid"]]["km"]
        entry = {"from": upper, "to": lower, "length_km": round(length, 2),
                 "usgs_hours": round(observed["usgs"], 3),
                 "paper_hours": round(observed["paper"], 3), "rules": {}}
        for rule in RULES:
            hours = hours_to_gauge(table, rule, a["comid"], a["reach_fraction_below_gauge"],
                                   b["comid"], b["reach_fraction_below_gauge"])
            curve_gap = (parse_cdt(basins[lower]["rules"][rule]["predicted_peak_cdt"])
                         - parse_cdt(basins[upper]["rules"][rule]["predicted_peak_cdt"]))
            entry["rules"][rule] = {
                "predicted_hours": round(hours, 3),
                "mean_speed_ms": round(length * 1000 / hours / 3600, 3),
                "error_vs_usgs": round(hours / observed["usgs"] - 1, 3),
                "error_vs_paper": round(hours / observed["paper"] - 1, 3),
                "curve_peak_difference_hours": round(curve_gap.total_seconds() / 3600, 3),
            }
        reaches.append(entry)

    gate = {}
    for rule in RULES:
        predicted = parse_cdt(basins["hunt"]["rules"][rule]["predicted_peak_cdt"])
        errors = {s: (predicted - parse_cdt(gauges["hunt"][s + "_peak_cdt"])
                      ).total_seconds() / 3600.0 for s in ("paper", "usgs")}
        hunt_ok = abs(errors["paper"]) <= HUNT_LIMIT_H
        reach_ok = all(abs(r["rules"][rule]["error_vs_usgs"]) <= REACH_LIMIT
                       for r in reaches)
        gate[rule] = {
            "hunt_predicted_peak_cdt": format_cdt(predicted),
            "hunt_error_hours_vs_paper": round(errors["paper"], 3),
            "hunt_error_hours_vs_usgs": round(errors["usgs"], 3),
            "hunt_pass": hunt_ok, "gauge_to_gauge_pass": reach_ok,
            "pass": hunt_ok and reach_ok,
        }
    return {
        "rule_frozen_commit": "f606d577930b2e6dc21773ae7b157c229b1604ec",
        "units": "travel times in hours, times in CDT",
        "limits": {"hunt_peak_hours": HUNT_LIMIT_H, "gauge_to_gauge_share": REACH_LIMIT},
        "basins": basins, "gauge_to_gauge": reaches, "gate3": gate,
    }


def report(results):
    for key, basin in results["basins"].items():
        for rule, r in basin["rules"].items():
            t = r["travel_hours"]
            print(f"{key:9} {rule:8} peak {r['predicted_peak_cdt']}  travel h: "
                  f"earliest {t['earliest']} median {t['median']} slowest {t['slowest']}"
                  f"  ({basin['cells']} cells)")
    for r in results["gauge_to_gauge"]:
        print(f"{r['from']} to {r['to']}: {r['length_km']} km, USGS "
              f"{r['usgs_hours']} h, paper {r['paper_hours']} h")
        for rule, v in r["rules"].items():
            print(f"    {rule:8} {v['predicted_hours']} h ({v['mean_speed_ms']} m/s), "
                  f"vs USGS {v['predicted_hours'] / r['usgs_hours'] - 1:+.0%}, "
                  f"vs paper {v['predicted_hours'] / r['paper_hours'] - 1:+.0%}, "
                  f"curve peak difference {v['curve_peak_difference_hours']} h")
    for rule, g in results["gate3"].items():
        print(f"GATE 3 {rule:8} Hunt peak {g['hunt_predicted_peak_cdt']} "
              f"({g['hunt_error_hours_vs_paper']:+.2f} h vs paper, "
              f"{g['hunt_error_hours_vs_usgs']:+.2f} h vs USGS) "
              f"{'pass' if g['hunt_pass'] else 'FAIL'}; gauge to gauge "
              f"{'pass' if g['gauge_to_gauge_pass'] else 'FAIL'}; "
              f"overall {'PASS' if g['pass'] else 'FAIL'}")


def main():
    results = run()
    report(results)
    if "--report" not in sys.argv[1:]:
        with open(os.path.join(common.OUT, "results.json"), "w") as handle:
            json.dump(results, handle, separators=(",", ":"))


if __name__ == "__main__":
    main()
