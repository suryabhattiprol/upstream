"""Gate 1: share of each demo basin's flowlines that join to a raw velocity.

Also checks that every flowline drains to its gauge through the baked table.

Usage: python3 -I pipeline/check_join.py --data DIR
"""

import array
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402


def load_down():
    with open(os.path.join(common.OUT, "velocity_vpu12.json")) as handle:
        count = json.load(handle)["count"]
    with open(os.path.join(common.OUT, "velocity_vpu12.bin"), "rb") as handle:
        raw = handle.read()
    assert len(raw) == 20 * count and sys.byteorder == "little"
    comids = array.array("i", raw[: 4 * count])
    down = array.array("i", raw[16 * count:])
    return dict(zip(comids, down))


def main():
    data = common.data_dir()
    velocity = {int(float(c)): float(v) for c, v in
                common.read_dbf(os.path.join(data, common.EROM), ["ComID", "V0001E"]) if v}
    down = load_down()
    with open(os.path.join(common.OUT, "gauges.json")) as handle:
        outlets = {g["key"]: g["comid"] for g in json.load(handle)["gauges"]}
    ok = True
    for key, *_ in common.GAUGES:
        with open(os.path.join(common.OUT, key + "_flowlines.geojson")) as handle:
            lines = [f["properties"] for f in json.load(handle)["features"]]
        comids = [line["comid"] for line in lines]
        joined = sum(1 for c in comids if velocity.get(c, -1) > 0)
        stranded = []
        for comid in comids:
            current, steps = comid, 0
            while current and current != outlets[key] and steps < 5000:
                current, steps = down.get(current, 0), steps + 1
            if current != outlets[key]:
                stranded.append(comid)
        coverage = joined / len(comids)
        passed = coverage >= 0.95 and not stranded
        ok = ok and passed
        print(f"{key}: {joined} of {len(comids)} flowlines have V0001E > 0 "
              f"({coverage:.1%}); {len(stranded)} do not drain to the gauge; "
              f"{'PASS' if passed else 'FAIL'}")
        # Extra information only. It does not change the pass rule above.
        total_km = sum(line["len_km"] for line in lines)
        with_v_km = sum(line["len_km"] for line in lines
                        if velocity.get(line["comid"], -1) > 0)
        raw_slope = sum(1 for line in lines if "sf" not in line)
        print(f"  info: {with_v_km / total_km:.1%} of river length has velocity; "
              f"{raw_slope} of {len(lines)} flowlines have their own slope "
              f"(headline rule input)")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
