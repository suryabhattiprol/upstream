"""Download every raw input. Files that already exist are kept.

Usage: python3 -I pipeline/fetch.py --data /some/folder/outside/the/repo
"""

import os
import subprocess
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

NHD = "https://dmap-data-commons-ow.s3.amazonaws.com/NHDPlusV21/Data/NHDPlusTX/"
MRMS = ("https://noaa-mrms-pds.s3.amazonaws.com/CONUS/"
        "MultiSensor_QPE_01H_Pass2_00.00/")
NLDI = "https://api.water.usgs.gov/nldi/linked-data/nwissite/USGS-"
USGS = ("https://api.waterdata.usgs.gov/ogcapi/v0/collections/continuous/items"
        "?f=json&parameter_code=00060&limit=2000"
        "&datetime=2025-07-03T23:00:00Z/2025-07-05T06:00:00Z"
        "&monitoring_location_id=USGS-")


def get(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    request = urllib.request.Request(url, headers={"User-Agent": "upstream-build"})
    with urllib.request.urlopen(request, timeout=120) as response:
        body = response.read()
    with open(path + ".part", "wb") as handle:
        handle.write(body)
    os.replace(path + ".part", path)
    print("fetched", os.path.basename(path), len(body))


def extract(archive, member_paths, into):
    missing = [m for m in member_paths if not os.path.exists(os.path.join(into, m))]
    if missing:
        subprocess.run(["bsdtar", "-xf", archive, "-C", into] + missing, check=True)


def main():
    data = common.data_dir()
    nhd = os.path.join(data, "nhd")
    for name, members in [
        ("NHDPlusV21_TX_12_EROMExtension_06.7z", [common.EROM]),
        ("NHDPlusV21_TX_12_NHDPlusAttributes_09.7z", [common.SLOPES, common.VAA]),
    ]:
        get(NHD + name, os.path.join(nhd, name))
        extract(os.path.join(nhd, name),
                [m[len("nhd/"):] for m in members], nhd)
    for t in common.frame_times():
        name = common.frame_name(t)
        get(MRMS + t.strftime("%Y%m%d") + "/" + name,
            os.path.join(data, "mrms", name))
    for key, site, *_ in common.GAUGES:
        get(NLDI + site, os.path.join(data, "nldi", key + "_site.json"))
        get(NLDI + site + "/basin", os.path.join(data, "nldi", key + "_basin.json"))
        get(NLDI + site + "/navigation/UT/flowlines?distance=500",
            os.path.join(data, "nldi", key + "_flowlines.json"))
        get(USGS + site, os.path.join(data, "usgs", key + ".json"))
    print("all inputs present")


if __name__ == "__main__":
    main()
