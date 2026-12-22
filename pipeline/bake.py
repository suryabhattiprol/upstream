"""Turn the raw inputs into the small files in public/data. Runs no model.

Usage: VENV/bin/python -I pipeline/bake.py --data DIR   (needs numpy, pygrib)
"""

import gzip
import json
import math
import os
import sys
import tempfile
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import rule  # noqa: E402

import numpy as np  # noqa: E402
import pygrib  # noqa: E402

MAX_GEOJSON_BYTES = 300_000


def write_json(name, obj):
    with open(os.path.join(common.OUT, name), "w") as handle:
        json.dump(obj, handle, separators=(",", ":"))


def number(text):
    return float(text) if text else None


# ---------------------------------------------------------------- network table

def load_network(data):
    vaa, by_hydroseq = {}, {}
    fields = ["ComID", "Hydroseq", "UpHydroseq", "DnHydroseq", "LengthKM",
              "TotDASqKM", "FromMeas", "ToMeas"]
    for row in common.read_dbf(os.path.join(data, common.VAA), fields):
        comid = int(float(row[0]))
        hydroseq, up, down = (int(float(v)) for v in row[1:4])
        vaa[comid] = {"up_hs": up, "down_hs": down, "length_km": float(row[4]),
                      "area": number(row[5]), "from_meas": float(row[6]),
                      "to_meas": float(row[7])}
        by_hydroseq[hydroseq] = comid
    up = {c: by_hydroseq[r["up_hs"]] for c, r in vaa.items() if r["up_hs"] in by_hydroseq}
    down = {c: by_hydroseq[r["down_hs"]] for c, r in vaa.items() if r["down_hs"] in by_hydroseq}

    velocity = {int(float(c)): number(v) for c, v in
                common.read_dbf(os.path.join(data, common.EROM), ["ComID", "V0001E"])}
    slope = {int(float(c)): number(v) for c, v in
             common.read_dbf(os.path.join(data, common.SLOPES), ["COMID", "SLOPE"])}
    return vaa, up, down, velocity, slope


def bake_network(data):
    vaa, up, down, velocity, slope = load_network(data)
    comids = sorted(vaa)
    v, v_filled = rule.fill_missing(
        {c: velocity.get(c) for c in comids}, up, down, rule.valid_velocity)
    s, s_filled = rule.fill_missing(
        {c: slope.get(c) for c in comids}, up, down, rule.valid_slope)
    a, a_filled = rule.fill_missing(
        {c: vaa[c]["area"] for c in comids}, up, down, rule.valid_area)

    columns = [
        np.array(comids, dtype="<i4"),
        np.array([rule.baseline_speed_ms(v[c]) for c in comids], dtype="<f4"),
        np.array([rule.rule_speed_ms(a[c], s[c]) for c in comids], dtype="<f4"),
        np.array([vaa[c]["length_km"] for c in comids], dtype="<f4"),
        np.array([down.get(c, 0) for c in comids], dtype="<i4"),
    ]
    with open(os.path.join(common.OUT, "velocity_vpu12.bin"), "wb") as handle:
        for column in columns:
            handle.write(column.tobytes())
    write_json("velocity_vpu12.json", {
        "region": "NHDPlusV2 VPU 12 (Texas Gulf)",
        "count": len(comids),
        "byte_order": "little",
        "layout": "one full column after another, each of length count",
        "columns": [
            ["comid", "int32"],
            ["baseline_speed_ms", "float32"],
            ["rule_speed_ms", "float32"],
            ["length_km", "float32"],
            ["down_comid", "int32 (0 = no downstream reach in this region)"],
        ],
        "filled_from_neighbours": {
            "velocity": len(v_filled), "slope": len(s_filled), "area": len(a_filled)},
    })
    print("network:", len(comids), "reaches; filled velocity", len(v_filled),
          "slope", len(s_filled), "area", len(a_filled))
    return vaa, down, v_filled, s_filled


# ---------------------------------------------------------------- demo basins

def douglas_peucker(points, tolerance):
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        ax, ay = points[first]
        bx, by = points[last]
        dx, dy = bx - ax, by - ay
        norm = dx * dx + dy * dy
        worst, index = 0.0, None
        for i in range(first + 1, last):
            px, py = points[i]
            t = 0.0 if norm == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / norm))
            d = math.hypot(px - ax - t * dx, py - ay - t * dy)
            if d > worst:
                worst, index = d, i
        if index is not None and worst > tolerance:
            keep[index] = True
            stack += [(first, index), (index, last)]
    return [p for p, k in zip(points, keep) if k]


def thin(points, tolerance):
    out = []
    for lon, lat in douglas_peucker([tuple(p[:2]) for p in points], tolerance):
        p = [round(lon, 5), round(lat, 5)]
        if not out or out[-1] != p:
            out.append(p)
    return out


def thin_polygon(geometry, tolerance):
    if geometry["type"] == "Polygon":
        return {"type": "Polygon",
                "coordinates": [thin(r, tolerance) for r in geometry["coordinates"]]}
    return {"type": "MultiPolygon", "coordinates": [
        [thin(r, tolerance) for r in poly] for poly in geometry["coordinates"]]}


def write_thinned(name, build):
    """Write GeoJSON, loosening the simplification until it is small enough."""
    tolerance = 0.0001
    while True:
        text = json.dumps(build(tolerance), separators=(",", ":"))
        if len(text) <= MAX_GEOJSON_BYTES:
            break
        tolerance *= 1.5
    with open(os.path.join(common.OUT, name), "w") as handle:
        handle.write(text)
    print(name, len(text), "bytes, simplification tolerance", round(tolerance, 6), "deg")


def bake_basin(data, key, vaa, v_filled, s_filled):
    with open(os.path.join(data, "nldi", key + "_flowlines.json")) as handle:
        lines = json.load(handle)["features"]
    with open(os.path.join(data, "nldi", key + "_basin.json")) as handle:
        polygon = json.load(handle)["features"][0]["geometry"]

    def flowlines(tolerance):
        features = []
        for line in lines:
            comid = int(line["properties"]["nhdplus_comid"])
            props = {"comid": comid, "len_km": round(vaa[comid]["length_km"], 3)}
            if comid in v_filled:
                props["vf"] = 1
            if comid in s_filled:
                props["sf"] = 1
            features.append({"type": "Feature", "properties": props, "geometry": {
                "type": "LineString",
                "coordinates": thin(line["geometry"]["coordinates"], tolerance)}})
        return {"type": "FeatureCollection", "features": features}

    def basin(tolerance):
        return {"type": "FeatureCollection", "features": [
            {"type": "Feature", "properties": {"gauge": key},
             "geometry": thin_polygon(polygon, tolerance)}]}

    write_thinned(key + "_flowlines.geojson", flowlines)
    write_thinned(key + "_basin.geojson", basin)


# ---------------------------------------------------------------- rain

def ring_points(geometry):
    polys = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
    return [p for poly in polys for ring in poly for p in ring]


def bake_rain(data):
    with open(os.path.join(data, "nldi", "comfort_basin.json")) as handle:
        points = ring_points(json.load(handle)["features"][0]["geometry"])
    lons, lats = [p[0] for p in points], [p[1] for p in points]
    west, east = min(lons) - 0.01, max(lons) + 0.01
    south, north = min(lats) - 0.01, max(lats) + 0.01

    frames, meta, window = [], [], None
    for t in common.frame_times():
        path = os.path.join(data, "mrms", common.frame_name(t))
        with tempfile.TemporaryDirectory() as tmp:
            plain = os.path.join(tmp, "frame.grib2")
            with gzip.open(path) as src, open(plain, "wb") as dst:
                dst.write(src.read())
            grib = pygrib.open(plain)
            message = grib[1]
            stamp = datetime.strptime(
                f"{message['validityDate']}{message['validityTime']:04d}",
                "%Y%m%d%H%M").replace(tzinfo=timezone.utc)
            assert stamp == t, (stamp, t)
            assert (message["discipline"], message["parameterCategory"],
                    message["parameterNumber"]) == (209, 6, 37)
            if window is None:
                lat_first = message["latitudeOfFirstGridPointInDegrees"]
                lon_first = message["longitudeOfFirstGridPointInDegrees"] - 360
                step = message["iDirectionIncrementInDegrees"]
                assert message["jScansPositively"] == 0
                row0 = math.ceil((lat_first - north) / step)
                row1 = math.floor((lat_first - south) / step)
                col0 = math.ceil((west - lon_first) / step)
                col1 = math.floor((east - lon_first) / step)
                window = (row0, row1, col0, col1, step,
                          lat_first - row0 * step, lon_first + col0 * step)
            row0, row1, col0, col1 = window[:4]
            values = np.ma.filled(message.values, -1.0)[row0:row1 + 1, col0:col1 + 1]
            grib.close()
        missing = int((values < 0).sum())
        tenths = np.rint(np.clip(values, 0, None) * 10)
        assert tenths.max() <= 65535
        frames.append(tenths.astype("<u2"))
        meta.append({"end_utc": t.strftime("%Y-%m-%dT%H:%M:%SZ"),
                     "end_cdt": t.astimezone(common.CDT).strftime("%Y-%m-%dT%H:%M"),
                     "missing_cells": missing})

    stack = np.stack(frames)
    with open(os.path.join(common.OUT, "mrms_hunt.bin"), "wb") as handle:
        handle.write(stack.tobytes())
    row0, row1, col0, col1, step, lat0, lon0 = window
    write_json("mrms_hunt.json", {
        "product": "NOAA MRMS MultiSensor_QPE_01H_Pass2",
        "dtype": "uint16 little endian", "scale_mm": 0.1,
        "order": "frame, then row north to south, then column west to east",
        "ny": int(stack.shape[1]), "nx": int(stack.shape[2]),
        "lat0": round(lat0, 4), "lon0": round(lon0, 4), "step_deg": round(step, 4),
        "note": "lat0 and lon0 are the centre of the first cell. Each frame is "
                "taken as the hour ending at end_utc. Missing cells are zero.",
        "frames": meta,
    })
    print("rain:", stack.shape, "max cell mm", stack.max() / 10)


# ---------------------------------------------------------------- gauges

def bake_gauges(data, vaa):
    gauges = []
    for key, site, name, paper_peak, label in common.GAUGES:
        with open(os.path.join(data, "nldi", key + "_site.json")) as handle:
            feature = json.load(handle)["features"][0]
        with open(os.path.join(data, "usgs", key + ".json")) as handle:
            body = json.load(handle)
        assert not any(link["rel"] == "next" for link in body.get("links", []))
        series = []
        for item in body["features"]:
            p = item["properties"]
            t = datetime.fromisoformat(p["time"]).astimezone(timezone.utc)
            qualifier = p.get("qualifier")
            if isinstance(qualifier, list):
                qualifier = ", ".join(qualifier)
            series.append([t.strftime("%Y-%m-%dT%H:%M:%SZ"), float(p["value"]),
                           p.get("approval_status"), qualifier])
        series.sort()
        peak = max(series, key=lambda row: row[1])
        peak_t = datetime.fromisoformat(peak[0].replace("Z", "+00:00"))
        comid = int(feature["properties"]["comid"])
        reach = vaa[comid]
        below = (float(feature["properties"]["measure"]) - reach["from_meas"]) / (
            reach["to_meas"] - reach["from_meas"])
        gauges.append({
            "key": key, "usgs_id": site, "name": name,
            "lon": round(feature["geometry"]["coordinates"][0], 6),
            "lat": round(feature["geometry"]["coordinates"][1], 6),
            "comid": comid,
            "reach_fraction_below_gauge": round(min(1.0, max(0.0, below)), 4),
            "series_label": label,
            "usgs_peak_cdt": peak_t.astimezone(common.CDT).strftime("%Y-%m-%dT%H:%M"),
            "usgs_peak_cfs": peak[1], "usgs_peak_qualifier": peak[3],
            "paper_peak_cdt": paper_peak,
            "series": series,
        })
        print("gauge", key, "points", len(series), "peak", gauges[-1]["usgs_peak_cdt"],
              peak[1], "fraction below", gauges[-1]["reach_fraction_below_gauge"])
    write_json("gauges.json", {
        "series_columns": ["time_utc", "discharge_cfs", "approval_status", "qualifier"],
        "source": "USGS Water Data API, parameter 00060",
        "paper": {"doi": common.PAPER_DOI, "licence": "CC BY 4.0",
                  "citation": "Baruah et al. (2026), Nat. Hazards Earth Syst. Sci. 26, 4753-4762"},
        "gauges": gauges,
    })


def main():
    data = common.data_dir()
    os.makedirs(common.OUT, exist_ok=True)
    vaa, _, v_filled, s_filled = bake_network(data)
    for key, *_ in common.GAUGES:
        bake_basin(data, key, vaa, v_filled, s_filled)
    bake_rain(data)
    bake_gauges(data, vaa)


if __name__ == "__main__":
    main()
