# Method

Upstream answers one question: after the river upstream of you starts to rise,
how long until that rise reaches your spot? The times come from floods that USGS
gauges actually recorded. It is not a warning service. It knows nothing about
today's weather, and rain that falls close to your spot arrives with almost no
notice.

This file was committed before any flood lag was computed for the study below.
Changes after that are listed at the end.

**Outcome:** the predictions described below missed their targets, so the app
shows recorded floods only. See "Changes after the freeze" at the end.

## What was already known when this was written

- A speed formula (Manning at bankfull depth) was tried first. Against the
  July 4, 2025 flood it was 120% and 54% too slow between gauges. It is dropped.
- A planning probe measured lags for some large floods, 2000 to 2024, on seven
  reaches, including some floods from the test years. The targets below were set
  after seeing them. This is therefore not a fully blind test.
- July 4, 2025 had been looked at. It is never used for fitting and is reported
  separately.

## Data

- Flow: USGS National Water Information System, discharge (parameter 00060),
  Texas Gulf gauges (hydrologic region 12), October 2007 to December 2024, plus
  June 30 to July 9, 2025. Daily means find the floods; 15 minute (or finer)
  values time them.
- River lines, lengths, drainage areas, slopes and lakes: NHDPlusV2, unit 12.
- Gauge position on the river: USGS NLDI.

## Definitions

- **Gauge pair**: a gauge and the next gauge downstream, 5 to 250 km apart,
  where drainage area grows less than 3 times.
- **Reservoir pair**: the path crosses a lake or reservoir of 2 km2 or more.
  These pairs are left out, and the app gives no time through such a lake.
- **Flood**: a daily mean peak above the larger of 500 cubic feet per second and
  the 98th percentile of that gauge's daily flow, 10 days or more apart.
- **Half-rise**: the moment flow climbs past halfway between its level before
  the flood and its peak.
- **Lag**: downstream half-rise time minus upstream half-rise time.
- **First lag**: the same, using the earliest time the downstream gauge passed
  its halfway level, even if local rain caused it.
- **Arrived**: the downstream gauge rose by at least 200 cubic feet per second
  and at least a fifth of the upstream rise. Floods that did not arrive have no
  lag.
- **Clean flood** (used for fitting and typical error): lag and peak-to-peak lag
  both positive and within 2 hours or 50% of each other, downstream peak no more
  than 2.5 times the upstream peak, speed between 0.5 and 40 km/h.

## The calculation

The time from a spot to another is the sum over river segments of segment length
divided by segment speed. The same calculation is tested and shipped.

- **Measured reach** (a gauge pair with 8 or more clean floods in the fit
  years): one speed for the pair's path, from its measured lags. Typical is the
  median lag.
- **Estimated reach** (everywhere else): segment speed is
  `exp(a) * drainage_area^b * slope^c`, fitted by least squares on the log of
  measured reach times. It is compared with a single constant speed, and the one
  with the smaller error in cross-validation on fit years is used.
- **Soonest**: a shortened version of the typical time. The shortening is set on
  the calibration years so that at most 1 flood in 10 arrives sooner. It is not
  a guarantee.

## Split

- Fit: October 2007 to December 2018.
- Calibrate the soonest time: 2019 to 2021.
- Test: 2022 to 2024. Run once.
- For estimated reaches, rivers (HUC 8) are held out in turn. Training and
  calibration also drop every reach that shares a gauge or a river segment with
  a held-out one.

## Targets (test years)

| Check | Measured reach | Estimated reach |
|---|---|---|
| Typical time, median error on clean floods | 25% or less | 35% or less |
| Floods arriving before "soonest" (first lag, positive) | 10% or less | 10% or less |
| Median of soonest / lag on clean floods | 0.4 or more | 0.4 or more |

The share arriving before "soonest" over **all** floods that arrived, including
those where the downstream gauge rose first (usually rain nearer to it), is also
reported and shown on the site.

If the estimated reaches miss badly (typical error over 45%, or soonest beaten
over 15%), the app gives no estimate away from measured reaches. If measured
reaches also fail, the app shows only what past floods did, with no prediction.
Results are reported as they come out. Nothing is retuned on the test years.

## Changes after the freeze

- December 22, after the first measuring pass and before any model was fitted or
  scored: some gauges only report low flows (they top out near 500 cubic feet per
  second while their neighbours read over 200,000). A gauge whose highest daily
  flow is below its drainage area in km2 (read as cfs) and below twice its 99.9th
  percentile is now skipped, and the pair runs to the next gauge.
- December 22, after the single test run: both kinds of prediction missed their
  targets (`pipeline/v2/out/results.json`). Following the rule for that case, the
  app predicts nothing. It shows recorded floods only.
- December 23, after two independent reviews of the records found false entries.
  These rules apply to what the app shows, not to the test:
  - A flood counts only if every gauge in between also rose, after the upper one
    and before the lower one.
  - A stretch is dropped if it passes within 1 km of a USGS reservoir or lake
    gauge. This catches flood control dams that are dry most of the year.
  - A stretch is dropped if it claims to be quicker than a shorter stretch inside
    it that shares a gauge.
  - A gauge that cannot be placed on the river line within 500 m is left out.
  - A stretch needs at least 5 floods after these screens.
  - The headline is the time that at least 1 flood in 4 matched, not the single
    fastest flood. Below it are the time at least half matched and, when it is at
    least half the 1-in-4 time, the quickest flood. A time shorter than that is
    more likely rain nearer by than water from upstream, so it is not shown.
  - "Rose sooner" counts floods where the lower gauge passed its halfway level
    before the quickest flood from upstream arrived, leaving out floods where the
    river there was already high.
  - July 4, 2025 is one of the recorded floods.
- Pairs also run between gauges that are not neighbours (up to 250 km, same
  drainage area limit) for this display. They are not fitted or tested.
- Known limit: rain falling along a stretch can still make a flood look faster
  than water alone would travel, and dams with no USGS gauge are not detected.

## The live readings and the hour slider (added December 23)

These were added after the test above. Neither has been tested against a real
flood as it happened; the flooding and rising screens were checked with made-up
readings.

- Readings come from the USGS Water Data API: the last 4 hours at each gauge. A
  newest reading more than 3 hours old counts as no reading. A failed request is
  shown as "could not check", never as calm.
- Above flood level: at or over the National Weather Service flood height that
  NOAA publishes for the gauge. These are used at 84 of the 116 gauges, only
  where NOAA's observed height agreed with the USGS height within 0.3 ft.
- Running high: at or over the Weather Service action height, or a flow the gauge
  passes about 2 days in 100 (at least 500 cubic feet per second).
- Rising: up 0.5 ft in about 3 hours, or flow up by half and by at least 100
  cubic feet per second. These two limits are our own choice.
- Warnings: active National Weather Service flood alerts for the point.
- The slider replays quick past floods (the time at least 1 in 4 matched). A time
  measured straight from the starting gauge is used where there is one; further
  down, stretches are added together, which is rougher. Water is drawn moving at
  a steady speed inside a stretch. It shows river reached, not flooded land, and
  it is not a forecast.
