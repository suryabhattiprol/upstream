# Upstream

Basin tools show where your water comes from. Upstream tries to show roughly when.

Pick a point near a creek in the Texas Gulf river basins. Upstream draws the
basin above it and colours each part by how long, according to a simple model,
water from there takes to arrive.

**Timing only. No flow volume, no water level, no forecast, no warning. Do not
use it for safety decisions.** Warnings come from the
[National Weather Service](https://www.weather.gov/safety/flood).

## How it did in its one test

The speed rule was committed to git before the model was first run, then tested
on the July 4, 2025 Guadalupe River flood. **It failed the test set beforehand.**

| Check | Result |
|---|---|
| Peak at Hunt | 31 min late against a published paper, 26 min late against the USGS series. Passed. |
| Peak at Kerrville | about 2 h late |
| Peak at Comfort | about 4 h late |
| Travel time between gauges, against USGS peak times | 1.5 to 2.2 times as long as the real flood. Failed. |

This was not a blind test: the rule was chosen after a simpler one had already
been seen to run far too slow. The Hunt series around the flood is a USGS
post-event reconstruction. Full detail is in [METHOD.md](METHOD.md).

## Run it

Needs Node 24 or newer. The stored data is in `public/data`, so nothing has to be
downloaded to run the site.

    npm install
    npm run dev       # http://localhost:5183
    npm run build     # type check, then static files in dist/
    npm run preview   # serve dist/

The three gauge basins work with no outside data service. Clicking elsewhere
calls the USGS NLDI, and the background map comes from OpenFreeMap. If the map
tiles cannot be reached, the basins still draw on a plain background.

## Check it

    node scripts/check-model.ts            # browser model against the Python results
    python3 pipeline/check_site_numbers.py # page and document numbers against the data (build first)
    python3 pipeline/model.py --report     # rerun the model from public/data, writes nothing

## Rebuild the data

Raw downloads go in a folder outside the repository.

    python3 -I pipeline/fetch.py --data DIR
    python3 -m venv VENV && VENV/bin/pip install -q numpy pygrib
    VENV/bin/python -I pipeline/bake.py --data DIR
    VENV/bin/python -I pipeline/check_mrms.py --data DIR
    python3 -I pipeline/check_join.py --data DIR

`fetch.py` needs `bsdtar` to unpack the NHDPlus archives. `check_join.py` exits 1
on purpose: two of the three basins miss the 95% bar set for raw velocity data
(see METHOD.md).

## Layout

| Path | What is there |
|---|---|
| `pipeline/` | Python: fetch, bake, speed rule, arrival model, checks |
| `src/model/` | The same arrival model in TypeScript, run in the browser |
| `src/map/`, `src/replay/`, `src/table/` | Map, July 4 replay, test tables |
| `public/data/` | Baked speed table, gauge basins, radar rain, gauge series, results |
| `submission/` | Project write-up and demo video script |

## Built during the challenge

Everything here (code, pipeline, site and documents) was made during the
FRONTIER//26 challenge, starting December 22, 2026. It is a new project. The data,
published equations and libraries listed below are by others.

## Third-party data, research and software

| Item | Use | Terms |
|---|---|---|
| NHDPlusV2, vector processing unit 12 (USGS and EPA) | river network, slope, area, velocity | US government data |
| USGS Network Linked Data Index | basins and flowlines | US government data |
| USGS Water Data API | gauge series | US government data |
| NOAA MRMS, via NOAA Open Data on AWS | hourly radar rain | open data |
| Baruah et al. (2026), [NHESS](https://doi.org/10.5194/nhess-26-4753-2026) | gauge peak times | CC BY 4.0 |
| Bieger et al. (2015), JAWRA, doi:10.1111/jawr.12282 | bankfull depth equation | cited |
| Chow (1959), via the HEC-RAS 6.6 reference manual | roughness value | cited |
| OpenStreetMap, OpenFreeMap, OpenMapTiles | background map | ODbL data, attribution |
| MapLibre GL JS | map drawing | BSD 3-Clause |
| Vite, marked | build | MIT |
| TypeScript | type check | Apache 2.0 |
| Overpass, Source Serif 4 (via Fontsource) | type | SIL OFL 1.1 |

## AI assistance

Claude Code, Anthropic's AI coding agent, was used to research data sources, plan
the work, write the pipeline and site code, draft the site text and these
documents, and review the result.
