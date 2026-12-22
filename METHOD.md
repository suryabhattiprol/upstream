# Method

Upstream estimates **when** rain that has already fallen reaches a point on a
river. It is timing only. It gives no flow volume, no water level and no
warning. It is a rough heuristic, not a forecast and not a proven bound: real
floods can arrive sooner or later than shown. Do not use it for safety
decisions.

**Rule frozen at** commit `f606d577930b2e6dc21773ae7b157c229b1604ec`,
2026-12-22T15:58:56-06:00, before any model code or baked rain existed. Any
later change to the rule or the test gets a new commit and a visible note on
the site.

## What was known when the rule was chosen

Read this before trusting any comparison below.

- The first rule considered was NHDPlusV2 mean annual velocity times 5/3.
- During planning it was checked against gauge peak times and was 3 to 4 times
  too slow.
- The Manning rule below was chosen **after** seeing that failure. The USGS and
  paper peak times at Hunt, Kerrville and Comfort were known at that point.
- Planning also did a rough hand estimate (depth about 1.5 m, slope about
  0.002, giving about 2.8 m/s) that suggested a Manning rule was plausible.
  That is exposure to the answer too.
- The Manning rule's parameters come from published values. They were fixed and
  committed to git before the model was first run. No parameter, roughness value
  or coefficient is changed after that run to improve the fit.
- Bieger et al. also publish an Interior Plains division equation and a national
  one. Both give deeper channels, so faster speeds. The Great Plains province
  equation is used because it is the smallest region in the paper that contains
  the Edwards Plateau. No alternative was run.

This is therefore not a blind test. The 5/3 baseline stays on the site next to
the Manning rule.

## Data

- River network, channel slope, drainage area, reach length and mean annual
  velocity: NHDPlusV2, vector processing unit 12 (Texas Gulf), files
  `elevslope.dbf`, `PlusFlowlineVAA.dbf` and `EROM_MA0001.DBF`.
- Basin outlines and upstream flowlines: USGS NLDI.
- Rain: NOAA MRMS MultiSensor QPE, 1 hour, Pass 2 (NOAA Open Data on AWS),
  15 frames ending 2025-07-03 23:00 UTC through 2025-07-04 13:00 UTC
  (July 3 18:00 to July 4 08:00 CDT). Later rain is not included. Taking the
  timestamp as the end of the hour is the usual convention; the files state
  only a valid time.
- Gauge series: USGS Water Data API, gauges 08165500 (Hunt), 08166200
  (Kerrville) and 08167000 (Comfort). The Hunt series around the flood is a
  post-event reconstruction, not a direct measurement.

## Speed rules

Both live in `pipeline/rule.py`.

**Headline rule (Manning at bankfull depth)**

    depth (m)      d = 0.32 * DA^0.150          DA = total drainage area, km2
    velocity (m/s) v = (1/n) * d^(2/3) * S^(1/2)   n = 0.035, S >= 0.0005
    wave speed     c = 5/3 * v

- Depth: Bieger, Rathjens, Allen and Arnold (2015), "Development and
  Evaluation of Bankfull Hydraulic Geometry Relationships for the
  Physiographic Regions of the United States", JAWRA 51(3):842-858,
  doi:10.1111/jawr.12282. Supplement 1, Great Plains province. The paper
  reports 76 sites and R2 = 0.25 for this equation, so it is a weak fit.
- n: Chow (1959), "Open-Channel Hydraulics", main channel "clean, straight,
  full, no rifts or deep pools, but more stones and weeds", normal value, as
  reproduced in the HEC-RAS 6.6 Hydraulic Reference Manual, Table 3-1.
- Depth is used in place of hydraulic radius (wide channel approximation).
- c = 5/3 v is the kinematic wave celerity of a wide Manning channel (Chow,
  Maidment and Mays, "Applied Hydrology", 1988, chapter 9).
- S is the NHDPlusV2 `SLOPE` field, floored at 0.0005.

**Baseline**

    c = 5/3 * V0001E * 0.3048        V0001E = mean annual velocity, ft/s

**Missing values.** A reach with no velocity, slope or area takes the median of
the nearest valid value upstream and downstream along the main path (counted as
filled). Velocity is missing mostly where NHDPlus draws an "artificial path"
through a pond or lake. It affects the baseline only.

## Arrival model

Fixed before the first run, together with the rules.

1. Travel time from a point on a flowline to the outlet is the rest of that
   reach plus every reach below it, each as length divided by wave speed.
2. Each rain cell (0.01 degree) whose centre is inside the basin takes the
   travel time of the nearest flowline point (points at most 100 m apart).
   Time to get from the hillside into a channel is ignored.
3. Each hourly rain frame falls evenly over the hour ending at its timestamp.
   The arrival curve is the sum of all cell rain volumes, each delayed by its
   travel time, on a 1 minute grid. No losses, no storage, no spreading of the
   flood wave.
4. The predicted peak time is the first minute at which that curve is highest.

A gauge's position along its reach comes from its NLDI measure.

## The test (gate 3)

Fixed before the first run.

- **Hunt peak:** predicted arrival peak within 3 hours of 05:05 CDT July 4
  (Hunt peak time in the NHESS paper). The USGS series time, 05:10, is also
  shown.
- **Gauge to gauge:** wave travel time along the main stem from one gauge to
  the next, compared with the difference between the USGS series peak times
  (Hunt to Kerrville 1 h 20 min, Kerrville to Comfort 4 h 15 min). Pass means
  both reaches within 30 percent. The paper's times give 1 h 40 min and
  4 h 15 min and are also shown.
- The differences between predicted arrival curve peaks are shown as extra
  information and are not part of the pass rule.

If the test fails, it is reported as failed. Nothing is tuned.

## Result (first run, 2026-12-22, code commit `93e954b`)

**The test failed.** The Hunt peak passed and the gauge-to-gauge part did not.
Neither the rule nor the test was changed after the run.

| Check | USGS / paper | Manning rule | 5/3 baseline |
|---|---|---|---|
| Hunt peak (CDT, July 4) | 05:05 paper, 05:10 USGS | 05:36, pass | 12:39, fail |
| Hunt to Kerrville (16.9 km) | 1.33 h USGS, 1.67 h paper | 2.93 h, +120% vs USGS | 7.48 h, +461% |
| Kerrville to Comfort (38.6 km) | 4.25 h | 6.54 h, +54% | 14.73 h, +247% |

- **The Manning rule runs slow on the river.** It can show water arriving much
  later than it really did. Never read a travel time here as "the soonest it
  can arrive".
- The Hunt peak matching does not show that the speeds are right: the predicted
  peak time depends heavily on when the rain fell, and the speeds are too slow
  between gauges.
- One visible reason: 11 of 31 reaches from Hunt to Kerrville and 11 of 27 from
  Kerrville to Comfort have a channel slope in NHDPlusV2 below the 0.0005
  floor. They account for 46% and 39% of the rule's travel time.
- A likely further reason, not tested: the flood was far deeper than a
  bankfull channel, and the rule uses bankfull depth.
- In this run the baseline took 3.5 to 5.6 times as long as the USGS series
  times.

## Notes added after the first run (2026-12-22)

Nothing here changes the rule, its parameters, the test or `results.json`.

**Wording and rounding corrections**

- An earlier version headed the reference column of the result table as if every
  time in it had been measured, and used the same word in two other places. The
  Hunt time comes from a post-event reconstruction, so those places now say
  "USGS / paper" or "USGS series".
- The 5/3 baseline from Kerrville to Comfort was printed as +246%. It is
  14.728 h against 4.25 h, which is +246.5%, so +247%. The old figure came from
  rounding an already rounded number. `model.py` changed only in the line that
  prints this.

**What USGS marks on the peak points used here**

- Hunt, 05:10 CDT: the point is flagged `DAYUNKNOWN, REVISED`, and the USGS
  annual peak file gives the day of this peak as unknown or not exact. The points
  around it are flagged `ESTIMATED`.
- Kerrville, 06:30 CDT: the peak point itself is flagged `REVISED`, not
  estimated. The points just before and after it are flagged `ESTIMATED`.
- Comfort, 10:45 CDT: flagged `REVISED`, not estimated.

**Zero hour squares**

- A rain square inside the basin outline whose nearest river point is below the
  gauge, on the gauge's own reach, is counted as 0 h. There are 3 such squares at
  Kerrville (of 1,180) and 5 at Comfort (of 2,041), none at Hunt. So the
  "earliest" 0.0 h in `results.json` is a side effect of the method, not an
  arrival time. Their rain also enters the arrival curve with no delay. The site
  does not show 0 h as an arrival time.

Data check: the share of flowlines with a raw NHDPlus velocity is 98.0% at
Hunt, 93.5% at Kerrville and 90.4% at Comfort (target 95%; by river length
98% or more). This affects the baseline only.

Reproduce: `python3 pipeline/model.py --report`.
