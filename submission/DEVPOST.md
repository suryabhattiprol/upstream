# Upstream (submission draft, FRONTIER//26, SHIP track)

Not yet submitted. Links marked TODO need the public repository, the deployed
site and the video.

## Tagline

Basin tools show where your water comes from. Upstream tries to show roughly when.

## Inspiration

On July 4, 2025 the Guadalupe River in Texas rose very fast after rain upstream.
Tools that draw the basin above a point are easy to find. We wanted to know
whether free public data and a published speed equation could also say, roughly,
how long water from each part of that basin takes to arrive.

Timing is not a new idea. USGS StreamStats has a beta tool that times a spill,
and the NOAA National Water Model forecasts when rivers rise. Upstream tries
something narrower: a quick picture, for planning ahead, of which parts of a
basin are near or far in time from a point you choose.

## What it does

- Click near a creek in the Texas Gulf river basins and see the basin above it,
  coloured by modelled travel time.
- Three gauge basins (Hunt, Kerrville, Comfort) are stored with the site.
- Replay the radar rain of July 4, 2025 and watch the modelled arrival beside the
  USGS gauge series.
- Read the test the model had to pass, with the result and a simpler baseline.

It gives timing only: no flow volume, no water level, no forecast and no warning.
It is not for safety decisions.

## How we built it

A Python pipeline joins the NHDPlusV2 river network for the Texas Gulf region
(68,901 reaches) to a wave speed for each reach: Manning's equation at an
estimated bankfull depth, times 5/3. The depth equation and roughness value come
from published work. Rain from NOAA MRMS radar (15 hourly frames) is delayed by
the travel time from each square of about 1 km and added up at the gauge.

The speed rule and the pass mark were committed to git before the model was
first run. The same model was then ported to TypeScript so the browser can time
any clicked basin, and a script checks that the two agree. The site is static:
Vite, TypeScript and MapLibre GL, with the USGS NLDI for live basins. Numbers on
the test page are filled in from the result files at build time.

## The result

**The model failed the test we set beforehand.**

- Against peak times in a published paper, modelled peaks came 31 min late at
  Hunt, about 2 h late at Kerrville and about 4 h late at Comfort. Against the
  USGS series the Hunt figure is 26 min.
- The Hunt peak passed (within 3 hours).
- Between gauges, against USGS peak times, the model took 1.5 to 2.2 times as
  long as the real flood: 2.93 h against 1.33 h from Hunt to Kerrville, and
  6.54 h against 4.25 h from Kerrville to Comfort. The pass mark was 30%.
- The simpler first rule, mean annual river velocity times 5/3, was far worse.

## Challenges

- **The first speed rule did not work.** A planning check showed that ordinary
  mean annual river speed was 3 to 4 times too slow for this flood. We switched
  to a Manning rule, which means the test was not blind. The site says so.
- **The second rule still ran slow,** and we left it that way. Tuning it to this
  one flood would have made the numbers look better and mean less.
- **The reference data is not all direct measurement.** The Hunt series around
  the flood is a USGS post-event reconstruction from high-water marks, and USGS
  marks many Kerrville points as estimated.
- **Gaps in the river data.** Some reaches lack velocity or have a slope below
  the floor the rule uses.

## Accomplishments

A working map that times creek and smaller river basins across the region in the
browser, a test written
down before it was run, and a failure reported on the first screen.

## What we learned

- Mean annual river velocity says little about how fast a flood wave moves.
- Matching one peak time can hide wrong speeds: the Hunt peak depends heavily
  on when the rain fell.
- Reaches whose slope in the river data is below the rule's floor account for 46%
  and 39% of the modelled travel time on the two stretches between gauges. That
  is one visible reason the model ran slow. The flood was also far deeper than
  the bankfull channel the rule assumes, which we have not tested.

## Honest limits

- One flood, one river, not a blind test.
- No soil infiltration, no time from hillside to channel, no reservoirs, no
  spreading or speeding up of the flood wave.
- Modelled times were too long between gauges, so they must never be read as
  time you have left.
- Squares just below a gauge on its own river segment are counted as 0 h.
- Speeds exist only for the Texas Gulf river basins. Very large rivers are
  refused because the browser would have to load too many river segments.
- Live clicks depend on the USGS river service, and the background map on a free
  tile host.
- Nobody outside the project has tested whether the map helps anyone decide
  anything.

## What's next

Test on other floods the rule has not been compared with, before changing it.
Then try depth that rises with the flood, and better slopes, each as a new rule
with its own frozen test.

## Built with

TypeScript, Vite, MapLibre GL JS, Python, NumPy, pygrib, marked.

## Third-party data and research

NHDPlusV2 (USGS and EPA); USGS Network Linked Data Index and Water Data API;
NOAA MRMS on AWS Open Data; Baruah et al. (2026), NHESS,
doi:10.5194/nhess-26-4753-2026 (CC BY 4.0); Bieger et al. (2015), JAWRA,
doi:10.1111/jawr.12282; Chow (1959) via the HEC-RAS 6.6 reference manual;
OpenStreetMap, OpenFreeMap and OpenMapTiles; Overpass and Source Serif 4 fonts.

## AI assistance

Claude Code, Anthropic's AI coding agent, was used to research data sources,
plan the work, write the pipeline and site code, draft the site text and this
write-up, and review the result.

## Built during the challenge

Everything in the project (code, data pipeline, site and documents) was built
during the challenge, starting December 22, 2026. The first commit is dated that
day. Data, published equations and libraries are third-party, as listed above.

## Links

- Live site: TODO
- Source code: TODO
- Demo video: TODO
