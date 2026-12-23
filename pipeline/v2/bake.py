"""Write the two files the app reads: public/data/reaches.bin and sites.json.

Usage: VENV/bin/python -I pipeline/v2/bake.py --data DIR
Also writes pipeline/v2/out/check.json for scripts/check-model.ts.
"""

import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import common  # noqa: E402
import catalogue  # noqa: E402
import travel  # noqa: E402

import numpy as np  # noqa: E402

ESTIMATE, MEASURED, LAKE, NONE = 0, 1, 2, 3
WORDS = {"Rv": "River", "Ck": "Creek", "Cr": "Creek", "Fk": "Fork", "Br": "Branch", "Bu": "Bayou",
         "nr": "near", "abv": "above", "blw": "below", "Ft": "Fort", "Mt": "Mount", "Res": "Reservoir"}


def pretty(name):
    name = re.sub(r",?\s*(TX|Tex\.|NM|LA)\.?$", "", name.strip())
    return " ".join(WORDS.get(w.rstrip("."), w) for w in name.split())


def shares(block):
    """The two percentages shown under an answer."""
    return {"sooner": round(100 * block["sooner_than_soonest"]),
            "soonerAll": round(100 * block["sooner_all_floods"]),
            "error": round(100 * block["median_error"])}


def main():
    data = common.data_dir()
    work = os.path.join(data, "v2")
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
    results = json.load(open(os.path.join(out, "results.json")))
    fitted = json.load(open(os.path.join(work, "fitted.json")))
    pairs = json.load(open(os.path.join(work, "catalogue.json")))
    seg = catalogue.segments(data)
    wet = catalogue.lakes(data)

    estimated = results["estimated_test"]
    give_estimates = (estimated["median_error"] <= 0.45 and estimated["sooner_than_soonest"] <= 0.15)

    comids = sorted(seg)
    usual = {c: travel.speed_kmh(seg[c]["area"], seg[c]["slope"], fitted["x"]) for c in comids}
    soonest = {c: usual[c] / fitted["q"] for c in comids}
    kind = {c: LAKE if c in wet else ESTIMATE if give_estimates else NONE for c in comids}
    floods = dict.fromkeys(comids, 0)
    # Where measured paths overlap, the one with more floods wins.
    for reach in sorted(fitted["measured"], key=lambda r: r["floods"]):
        km = sum(share * seg[c]["km"] for c, share in reach["path"])
        for c, _ in reach["path"]:
            usual[c], soonest[c] = km / reach["typical"], km / reach["soonest"]
            kind[c], floods[c] = MEASURED, reach["floods"]

    columns = [
        np.array(comids, "<i4"),
        np.array([seg[c]["down"] for c in comids], "<i4"),
        np.array([seg[c]["km"] for c in comids], "<f4"),
        np.array([seg[c]["area"] for c in comids], "<f4"),
        np.array([usual[c] for c in comids], "<f4"),
        np.array([soonest[c] for c in comids], "<f4"),
        np.array([floods[c] for c in comids], "<u2"),
        np.array([kind[c] for c in comids], "<u1"),
    ]
    with open(os.path.join(common.OUT, "reaches.bin"), "wb") as handle:
        for column in columns:
            handle.write(column.tobytes())

    gauges = json.load(open(os.path.join(work, "gauges.json")))
    sites = [{"name": pretty(g["name"]), "comid": g["comid"], "below": round(g["frac"], 4),
              "lat": round(g["lat"], 4), "lon": round(g["lon"], 4)}
             for g in gauges.values() if g["comid"] not in wet]
    summary = {"measured": shares(results["measured_test"]), "estimated": shares(estimated)}
    with open(os.path.join(common.OUT, "sites.json"), "w") as handle:
        json.dump({"summary": summary, "gauges": sites}, handle, separators=(",", ":"))

    # Expected gauge to gauge times with the baked speeds, for the browser code.
    checks = []
    for p in pairs:
        if any(c in wet for c, _ in p["path"]):
            continue
        row = {"up": pretty(gauges[p["up"]]["name"]), "down": pretty(gauges[p["down"]]["name"]), "km": p["km"]}
        for key, table in (("usual", usual), ("soonest", soonest)):
            row[key] = sum(share * seg[c]["km"] / float(np.float32(table[c])) for c, share in p["path"])
        checks.append(row)
    with open(os.path.join(out, "check.json"), "w") as handle:
        json.dump(checks, handle)
    print("segments", len(comids), "measured", sum(k == MEASURED for k in kind.values()),
          "lake", sum(k == LAKE for k in kind.values()), "gauges", len(sites),
          "estimates shown", give_estimates, "checks", len(checks))


if __name__ == "__main__":
    main()
