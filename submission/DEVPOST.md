# Upstream (FRONTIER//26, SHIP track)

The text of the Devpost entry.

## Tagline

Is flood water coming down your river?

## Inspiration

On July 4, 2025 the Guadalupe River in Texas rose very fast after rain upstream.
Beside a river, the sky above you can tell you nothing about what is on its way.
Gauges upstream can, and they have recorded how long water took to arrive for
years.

## What it does

- Press **Check my location**, search a name, or tap the map.
- Get a plain answer: a flood warning, flooding or a rise upstream, or no rise
  right now, from live gauge readings and National Weather Service alerts.
- See how long a quick and a typical past flood took to get to you, with the
  gauge readings and flood history one tap away.
- Drag an hour slider, or press Play, and watch a quick past flood move down the
  river.
- Where it cannot check, or has no record, it says so.

90 gauge to gauge records over 116 gauges on Texas rivers that drain to the
Gulf, 2007 to 2025. It is not a forecast or a warning service.

## How we built it

A Python pipeline downloads USGS 15 minute flow records around floods, pairs each
gauge with gauges downstream along the NHDPlusV2 river network, and measures how
long each flood's rise took to travel. Gauges that stop reporting when the river
gets high are skipped. A flood counts only if every gauge in between rose in
order, and stretches through a large lake or past a reservoir gauge are left out.
The site is static: Vite, TypeScript and MapLibre GL. In the browser it reads the
USGS Water Data API and api.weather.gov, and compares readings with the National
Weather Service flood heights that NOAA publishes.

## Challenges

- **Predicting did not work.** I wanted to give a time for any point. A first
  speed formula ran far too slow. I then learned speeds from measured floods,
  with the test committed before measuring. Stretches with history were off by
  27% in the typical case and water beat the "soonest" time 15% of the time.
  Elsewhere it was 61% and 20%. Both missed, so the app makes no prediction.
- **Some gauges only report low water.** Two just below Hunt and Kerrville read
  a few hundred cubic feet per second while their neighbours read over 200,000.
- **False records.** A review by separate AI agents found times that were really local
  rain, and stretches through flood control dams that are dry most of the year.
  I added screens and dropped more than a quarter of the records.
- **Rain between gauges.** The river at the lower gauge often rises before
  the quickest flood from upstream would have arrived. The app shows how often.
- **A slow data service.** The older USGS live service sometimes took a minute to
  answer. The newer one answers for all 116 gauges in about a second.

## Accomplishments

One button gives a plain answer for your own stretch of river, travel times come
only from floods that happened, and a failed prediction test is reported openly.

## What we learned

Flood travel times on the same stretch of river vary by several times from one
flood to the next. A single confident number would be wrong too often.

## Honest limits

- Only stretches with two gauges and at least 5 floods that hold up. Nothing above the
  top gauge, which includes many small creeks where flash floods can be worst.
- A past time is not a limit. The next flood can be faster.
- The rising and flooding screens have only been checked with made-up readings,
  not during a real flood.
- The slider shows river reached, not flooded land.
- Rain falling along a stretch can make a flood look faster than water alone.
- Nobody outside the project has tested whether it helps anyone decide anything.

## What's next

More regions, and testing with people who plan outings beside rivers.

## Built with

TypeScript, Vite, MapLibre GL JS, Python, NumPy, marked, Vercel.

## Third-party data

USGS National Water Information System, Water Data APIs and Network Linked Data
Index; NOAA National Water Prediction Service; National Weather Service API; NHDPlusV2
(USGS and EPA); OpenStreetMap, OpenFreeMap and OpenMapTiles; Overpass font.

## AI assistance

Claude Code, Anthropic's AI coding agent, was used to research data sources,
plan the work, write the pipeline and site code, draft the site text and this
write-up, and review the result.

## Built during the challenge

Everything in the project was built during the challenge, starting December 22,
2026. The first commit is dated that day. Data and libraries are third-party, as
listed above.

## Links

- Live site: https://upstream-ecru.vercel.app
- Source code: https://github.com/suryabhattiprol/upstream
