"""Gate 2: the baked rain has 15 frames, rain over every basin and sane values.

The busiest frame is also compared with a second, independent read of the raw
GRIB file (by coordinates, not array position).

Usage: VENV/bin/python -I pipeline/check_mrms.py --data DIR
"""

import gzip
import json
import os
import sys
import tempfile
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

import numpy as np  # noqa: E402
import pygrib  # noqa: E402


def main():
    data = common.data_dir()
    with open(os.path.join(common.OUT, "mrms_hunt.json")) as handle:
        meta = json.load(handle)
    ny, nx, step = meta["ny"], meta["nx"], meta["step_deg"]
    cube = np.fromfile(os.path.join(common.OUT, "mrms_hunt.bin"), dtype="<u2")
    cube = cube.reshape(len(meta["frames"]), ny, nx) * meta["scale_mm"]
    lats = meta["lat0"] - step * np.arange(ny)
    lons = meta["lon0"] + step * np.arange(nx)
    print(f"frames: {cube.shape[0]}, grid {ny} x {nx}")
    ok = cube.shape[0] == common.FRAME_COUNT

    for frame, values in zip(meta["frames"], cube):
        print(f"  ending {frame['end_cdt']} CDT  max {values.max():6.1f} mm  "
              f"missing {frame['missing_cells']}")
    peak_cell = float(cube.max())
    ok = ok and 10 <= peak_cell <= 150
    print(f"largest hourly cell value: {peak_cell:.1f} mm")

    for key, *_ in common.GAUGES:
        with open(os.path.join(common.OUT, key + "_basin.geojson")) as handle:
            geometry = json.load(handle)["features"][0]["geometry"]
        mask = np.array([[common.inside(lon, lat, geometry) for lon in lons] for lat in lats])
        mean = float(cube.sum(axis=0)[mask].mean())
        ok = ok and mean > 0
        print(f"{key}: {int(mask.sum())} cells, 15 h mean rain {mean:.1f} mm, "
              f"max {float(cube.sum(axis=0)[mask].max()):.1f} mm")

    busiest = int(np.argmax(cube.max(axis=(1, 2))))
    stamp = datetime.fromisoformat(meta["frames"][busiest]["end_utc"].replace("Z", "+00:00"))
    with tempfile.TemporaryDirectory() as tmp:
        plain = os.path.join(tmp, "frame.grib2")
        with gzip.open(os.path.join(data, "mrms", common.frame_name(stamp))) as src:
            with open(plain, "wb") as dst:
                dst.write(src.read())
        grib = pygrib.open(plain)
        values, glats, glons = grib[1].data(
            lat1=float(lats[-1]) - 0.001, lat2=float(lats[0]) + 0.001,
            lon1=360 + float(lons[0]) - 0.001, lon2=360 + float(lons[-1]) + 0.001)
        grib.close()
    values = np.ma.filled(values, -1.0).reshape(ny, nx)
    glats, glons = glats.reshape(ny, nx), glons.reshape(ny, nx)
    difference = float(np.abs(np.clip(values, 0, None) - cube[busiest]).max())
    same_place = (np.allclose(glats[:, 0], lats, atol=0.002)
                  and np.allclose(glons[0, :] - 360, lons, atol=0.002))
    print(f"independent read of frame ending {meta['frames'][busiest]['end_cdt']}: "
          f"largest difference {difference:.3f} mm, coordinates match: {same_place}")
    ok = ok and difference <= 0.051 and same_place
    print("GATE 2", "PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
