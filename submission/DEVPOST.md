# Upstream (submission draft, FRONTIER//26, SHIP track)

Not yet submitted. Links marked TODO need the public repository, the deployed
site and the video.

## Tagline

When the river rose upstream before, how fast did it reach you?

## Inspiration

On July 4, 2025 the Guadalupe River in Texas rose very fast after rain upstream.
If you are choosing where to camp or work beside a river, a map can show you what
drains toward you. It is harder to find out how quickly water from up there has
actually arrived. River gauges have recorded it for years.

## What it does

- Pick a spot by name, by tapping the map, or with your location.
- See the time at least 1 recorded flood in 4 needed to get there from each
  gauge upstream, the time half needed, and how many floods that rests on.
- See how often the river at your end rose first, often from rain closer in.
- Where there is no record, it says so.

90 gauge to gauge records over 116 gauges on Texas rivers that drain to the
Gulf, 2007 to 2025. It is not a forecast or a warning.

## How we built it

A Python pipeline downloads USGS 15 minute flow records around floods, pairs each
gauge with gauges downstream along the NHDPlusV2 river network, and measures how
long each flood's rise took to travel. Gauges that stop reporting when the river
gets high are skipped. A flood counts only if every gauge in between rose in
order, and stretches through a large lake or past a reservoir gauge are left out.
The site is static: Vite, TypeScript and MapLibre GL.

## Challenges

- **Predicting did not work.** We wanted to give a time for any point. A first
  speed formula ran far too slow. We then learned speeds from measured floods,
  with the test committed before measuring. Stretches with history were off by
  27% in the typical case and water beat the "soonest" time 15% of the time.
  Elsewhere it was 61% and 20%. Both missed, so the app makes no prediction.
- **Some gauges only report low water.** Two just below Hunt and Kerrville read
  a few hundred cubic feet per second while their neighbours read over 200,000.
- **False records.** An independent review found times that were really local
  rain, and stretches through flood control dams that are dry most of the year.
  We added screens and dropped more than a quarter of the records.
- **Rain between gauges.** The river at the lower gauge often rises before
  the quickest flood from upstream would have arrived. The app shows how often.

## Accomplishments

An answer made only of things that happened, on a screen with very little on it,
and a failed prediction test reported openly.

## What we learned

Flood travel times on the same stretch of river vary by several times from one
flood to the next. A single confident number would be wrong too often.

## Honest limits

- Only stretches with two gauges and at least 5 floods that hold up. Nothing above the
  top gauge, which includes many small creeks where flash floods can be worst.
- A past time is not a limit. The next flood can be faster.
- Rain falling along a stretch can make a flood look faster than water alone.
- Nobody outside the project has tested whether it helps anyone decide anything.

## What's next

More regions, and testing with people who plan outings beside rivers.

## Built with

TypeScript, Vite, MapLibre GL JS, Python, NumPy, marked.

## Third-party data

USGS National Water Information System and Network Linked Data Index; NHDPlusV2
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

- Live site: TODO
- Source code: TODO
- Demo video: TODO
