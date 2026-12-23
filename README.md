# Upstream

Is flood water coming down your river?

**Live:** https://upstream-ecru.vercel.app

Press **Check my location** on a Texas river. Upstream shows:

- what the river gauges above you read right now (rising, high, above flood level);
- any National Weather Service flood warning for that point;
- how long quick and typical past floods took to get to you from upstream;
- an hour slider that replays a quick past flood moving down the river on the map.

**It is not a warning service and it makes no forecast.** Warnings come from the
[National Weather Service](https://www.weather.gov/safety/flood).

## What it covers

90 gauge to gauge records over 116 gauges on Texas rivers that drain to the
Gulf, from 2007 to 2025. Of those gauges, 68 have a time for water arriving from
upstream; the other 48, Hunt on the Guadalupe among them, are the top of their
record. Stretches without two gauges and at least 5 floods that hold up get no
time, and neither do stretches through a large lake or past a reservoir gauge.
Small headwater creeks, where flash floods can be worst, are mostly in that gap.

The slider colours river that the water had reached. It does not show flooded
land: there is no ground height data in this project.

## Why it predicts nothing

We tried to predict travel times, with the test written down and committed before
any flood was measured. Both versions missed their targets on 2022 to 2024
floods:

| | Stretches with history | Everywhere else |
|---|---|---|
| Usual time, median error (target) | 27% (25%) | 61% (35%) |
| Water beat the "soonest" time (target 10%) | 15% | 20% |

So the app shows the record and no prediction. Details in [METHOD.md](METHOD.md).

## Run it

Needs Node 24 or newer. The past flood data is stored in `public/data`.

    npm install
    npm run dev       # http://localhost:5183
    npm test          # checks the reading states and the slider arithmetic
    npm run build     # type check, then static files in dist/
    npm run preview   # serve dist/

In the browser the app calls three US government services, none needing a key:
USGS Water Data (readings), api.weather.gov (warnings) and, at build time only,
NOAA (flood heights). The background map loads from OpenFreeMap. If a service
fails, the app says it could not check.

**Location:** your position is matched to a river on your own device, but to look
for warnings the checked point is rounded to about 100 m and sent to the National
Weather Service (api.weather.gov). The screen says so beside the button.

## Rebuild the data

Raw downloads go in a folder outside the repository (`DIR`). It needs the USGS
site list for region 12 at `DIR/iv/meta/sites_expanded.rdb` and, from the EPA's
NHDPlusV2 unit 12 archives, `elevslope.dbf` and `PlusFlowlineVAA.dbf` under
`DIR/nhd/` and `NHDFlowline.dbf` and `NHDWaterbody.dbf` under `DIR/nhdsnap/`
(paths in `pipeline/common.py` and `pipeline/v2/catalogue.py`).

    python3 -m venv VENV && VENV/bin/pip install -q numpy
    VENV/bin/python -I pipeline/v2/fetch.py --data DIR      # USGS flow records
    VENV/bin/python -I pipeline/v2/catalogue.py --data DIR  # measure each flood
    VENV/bin/python -I pipeline/v2/model.py --data DIR      # the prediction test
    VENV/bin/python -I pipeline/v2/records.py --data DIR    # what the app shows

## Layout

| Path | What is there |
|---|---|
| `pipeline/v2/` | Download, flood measurement, prediction test, app data |
| `src/` | The app: map, search, answer, live readings (`model/live.ts`), slider (`model/records.ts`) |
| `test/` | Logic checks |
| `public/data/` | `records.json` and the river lines |
| `submission/` | Project write-up and demo video script |

## Built during the challenge

Everything here (code, pipeline, site and documents) was made during the
FRONTIER//26 challenge, starting December 22, 2026. A first version that
estimated times with a speed formula was built and dropped in the same period; it
is in the git history. The data and libraries below are by others.

## Third-party data and software

| Item | Use | Terms |
|---|---|---|
| USGS National Water Information System and Water Data APIs | river flow records and live readings | US government data |
| NOAA National Water Prediction Service | flood heights | US government data |
| National Weather Service API | flood warnings | US government data |
| NHDPlusV2, unit 12 (USGS and EPA) | river lines, lengths, lakes | US government data |
| USGS Network Linked Data Index | gauge positions and line shapes | US government data |
| OpenStreetMap, OpenFreeMap, OpenMapTiles | background map | ODbL data, attribution |
| MapLibre GL JS | map drawing | BSD 3-Clause |
| NumPy | data processing | BSD 3-Clause |
| Vite, marked | build | MIT |
| TypeScript | type check | Apache 2.0 |
| Overpass (via Fontsource) | type | SIL OFL 1.1 |

## AI assistance

Claude Code, Anthropic's AI coding agent, was used to research data sources, plan
the work, write the pipeline and site code, draft the site text and these
documents, and review the result.
