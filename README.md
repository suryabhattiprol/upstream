# Upstream

When the river rose upstream before, how fast did it reach you?

Pick a spot on a Texas river. Upstream shows how long past floods took to get
there from the gauges above it: the time at least 1 flood in 4 matched, the time
half matched, how many floods that rests on, and how often the river at your end
rose first, often because it rained closer in. Every time shown comes from
records of two USGS gauges.

**It is not a forecast or a warning.** It knows nothing about today's weather.
Warnings come from the
[National Weather Service](https://www.weather.gov/safety/flood).

## What it covers

94 gauge to gauge records over 117 gauges on Texas rivers that drain to the
Gulf, from 2007 to 2025. Of those gauges, 69 have a time for water arriving from
upstream; the other 48, Hunt on the Guadalupe among them, are the top of their
record. Stretches without two gauges and at least 5 floods that hold up get no
time, and neither do stretches through a large lake or past a reservoir gauge.
Small headwater creeks, where flash floods can be worst, are mostly in that gap.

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

Needs Node 24 or newer. The data is stored in `public/data`.

    npm install
    npm run dev       # http://localhost:5183
    npm run build     # type check, then static files in dist/
    npm run preview   # serve dist/

The records work with no outside service. Only the background map loads from
OpenFreeMap. "Use my location" is matched to a river on your own device.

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
| `src/` | The app: map, search, answer |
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
| USGS National Water Information System | river flow records | US government data |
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
