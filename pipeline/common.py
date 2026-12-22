"""Shared constants and readers for the data pipeline (standard library only)."""

import argparse
import os
import struct
from datetime import datetime, timedelta, timezone

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "public", "data")

GAUGES = [
    # key, USGS id, name, paper peak (CDT), series label
    ("hunt", "08165500", "Guadalupe River at Hunt", "2025-07-04T05:05",
     "USGS post-event reconstruction from high-water marks"),
    ("kerrville", "08166200", "Guadalupe River at Kerrville", "2025-07-04T06:45",
     "USGS record, estimated around the peak"),
    ("comfort", "08167000", "Guadalupe River at Comfort", "2025-07-04T11:00",
     "USGS record"),
]
PAPER_DOI = "10.5194/nhess-26-4753-2026"

CDT = timezone(timedelta(hours=-5), "CDT")
FIRST_FRAME = datetime(2025, 7, 3, 23, tzinfo=timezone.utc)
FRAME_COUNT = 15

EROM = "nhd/NHDPlusTX/NHDPlus12/EROMExtension/EROM_MA0001.DBF"
SLOPES = "nhd/NHDPlusTX/NHDPlus12/NHDPlusAttributes/elevslope.dbf"
VAA = "nhd/NHDPlusTX/NHDPlus12/NHDPlusAttributes/PlusFlowlineVAA.dbf"


def frame_times():
    return [FIRST_FRAME + timedelta(hours=i) for i in range(FRAME_COUNT)]


def frame_name(t):
    return ("MRMS_MultiSensor_QPE_01H_Pass2_00.00_"
            + t.strftime("%Y%m%d-%H0000") + ".grib2.gz")


def data_dir():
    """Folder for raw downloads. It must be outside the repository."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", default=os.environ.get("UPSTREAM_DATA"),
                        help="folder for raw downloads, outside the repo")
    path = parser.parse_args().data
    if not path:
        parser.error("pass --data DIR or set UPSTREAM_DATA")
    path = os.path.realpath(path)
    if os.path.commonpath([path, os.path.realpath(REPO)]) == os.path.realpath(REPO):
        parser.error("the data folder must be outside the repository")
    return path


def read_dbf(path, wanted):
    """Yield one tuple of stripped strings per record, for the wanted fields.

    Field names are matched without regard to case.
    """
    with open(path, "rb") as handle:
        header = handle.read(32)
        count, header_len, record_len = struct.unpack("<IHH", header[4:12])
        layout = {}
        offset = 1
        while True:
            field = handle.read(32)
            if not field or field[0] == 0x0D:
                break
            name = field[:11].split(b"\0")[0].decode("ascii").upper()
            layout[name] = (offset, field[16])
            offset += field[16]
        spans = [layout[name.upper()] for name in wanted]
        handle.seek(header_len)
        for _ in range(count):
            record = handle.read(record_len)
            if record[:1] == b"*":
                continue
            yield tuple(record[o:o + n].decode("latin-1").strip() for o, n in spans)


def inside(lon, lat, geometry):
    """Even-odd test of a point against a GeoJSON Polygon or MultiPolygon."""
    polys = ([geometry["coordinates"]] if geometry["type"] == "Polygon"
             else geometry["coordinates"])
    hit = False
    for poly in polys:
        for ring in poly:
            for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
                if (y1 > lat) != (y2 > lat) and lon < x1 + (lat - y1) * (x2 - x1) / (y2 - y1):
                    hit = not hit
    return hit
