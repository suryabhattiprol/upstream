# Upstream v2: measured travel times (written Dec 22, 2026, evening EST)

Deadline Dec 24, 2026, 11:45 PM EST. About 2 days including polish. The previous plan is in `.auton/PLAN-v1.md`.

## Amendments (Dec 22, 9 PM CST). These override anything below that disagrees.

The independent check failed the plan on three points. Fixes:

1. Leakage. Folds are by river (HUC 8). For each fold, training and soonest-margin calibration drop every
   reach that shares a gauge or any NHDPlus flowline with a test reach, whatever its HUC 8. A script asserts
   the training and test gauge sets and flowline sets are disjoint in every fold.
2. Safety score. Fitting may use clean floods only. Scoring uses every detected upstream flood with downstream
   data. Go / no-go gate: share of floods beating "soonest" among all floods where the downstream half-rise came
   after the upstream half-rise (only floods where upstream water cannot be the cause are left out). The share
   over ALL detected floods, nothing left out, is also written to results.json and shown on the site.
3. Shipped computation. Speed is a per-flowline function; time = sum of length / speed along the path. The test
   calls that same function on the held-out gauge pairs' paths (Python), and step 4 checks TypeScript against it.
   Model: speed = exp(a) * drainage_area^b * slope^c, fit by least squares on log reach time, compared with one
   constant speed. LightGBM is dropped (it cannot be fit through the path sum on a sample this small).

Also: the targets were set after the probe had seen some 2022 to 2024 floods on 7 reaches (METHOD.md must say
so). A gauged reach needs at least 8 clean fit floods, else it is treated as ungauged. "Soonest" is never called
a guarantee or a safe time, and the nearest band says rain at your spot arrives almost at once. Download is daily
values first, then 15 minute data only in windows around detected floods (not full records).
Floods = daily mean peaks above max(500 cfs, 98th percentile of daily flow), at least 10 days apart.
Execution runs directly in the main thread to save usage.

## The request, as given

1. "make it so it actually fixes the problem. get rid of the ai slop look with all the useless text. stylize it, make it easily usable and accessible"
2. "no, stop. don't do a live answer for the spot. make it so that the core functionality of the app, the way that you source info, is actually accurate and actually works. it needs to be a fulyl functional app that is solving the problem."

So: no live conditions, no alerts, no "what is happening now". The core is replaced: travel times come from measured floods, not from a speed formula. The site becomes one task (pick a spot, get the answer), with very little text.

## 0. Feasibility probe (done during planning, Dec 22)

Raw probe files: `/private/tmp/claude-501/s/040884982394/scratchpad/upstream-data/probe/`. Scripts: `/private/tmp/claude-501/s/040884982394/scratchpad/probe-scripts/` (`lags.py`, `dist.py`).

### Data access

| Fact | Result |
|---|---|
| OGC Water Data API, `api.waterdata.usgs.gov/ogcapi/v0/collections/continuous` | Works. 15 minute discharge back to about 2000 at Hill Country gauges (1995 is hourly, 1990 empty). Most VPU 12 series in `time-series-metadata` start Oct 2007. |
| OGC API rate limit without a key | Run by api.data.gov. Headers say `x-ratelimit-limit: 1000` per hour, but after about 140 unkeyed calls it returned 429 with `retry-after: 693`, and was still 429 well after that. Unkeyed access is not dependable for bulk pulls. A free api.data.gov key raises it to 1000 per hour (signup needs an email: the user's action, not ours). |
| Legacy service `nwis.waterservices.usgs.gov/nwis/iv/` (rdb) | Works with no key. The earlier failure was `waterservices.usgs.gov`, which now only answers 301. One request for 4 gauges x 4 years returned 555,180 values in 34 s (1.8 MB compressed, 23 MB as text). This is the bulk path. |
| Gauges | `time-series-metadata` lists 620 VPU 12 (HUC 12) gauges with instantaneous discharge, 542 still active, 389 starting before 2008. |
| River distance | Gauge to NHDPlus comid and measure from NLDI, then walk `down_comid` and `length_km` in the existing baked table. Hunt to Kerrville comes out 17.2 km (old pipeline: 16.9 km). |
| Disk, CPU | 19 GB free. 10 cores, 83% idle at probe time. |

### How variable real travel times are

Sample: the 10 largest daily floods (2000 to 2024) at the upstream gauge of 7 reaches (Guadalupe x3, Blanco, Llano x2, Onion Creek). Lag = time between peaks at the two gauges from 15 or 5 minute data. 69 floods pulled, 45 kept after a crude filter (peaks found, rise and peak lags agree, downstream peak not tiny). Dropped ones are mostly floods where rain fell between the gauges, so the downstream gauge rose first or with no lag.

| Reach | km | Floods kept | Lag, h (min / median / max) | Median wave speed, km/h |
|---|---|---|---|---|
| Guadalupe, Hunt to Kerrville | 17.2 | 6 | 0.50 / 1.62 / 2.25 | 11.2 |
| Guadalupe, Kerrville to Comfort | 38.6 | 7 | 2.75 / 5.00 / 7.00 | 7.7 |
| Guadalupe, Comfort to Spring Branch | 101.5 | 7 | 1.00 / 16.75 / 19.25 | 6.1 |
| Blanco, Wimberley to Kyle | 27.3 | 6 | 1.50 / 2.38 / 3.25 | 11.5 |
| Llano, Junction to Mason | 89.5 | 8 | 3.83 / 9.25 / 21.00 | 9.7 |
| Llano, Mason to Llano | 50.7 | 7 | 1.50 / 4.00 / 5.00 | 12.7 |
| Onion Creek, Driftwood to US 183 | 57.1 | 4 | 2.98 / 8.54 / 10.50 | 6.7 |

Findings:
- On one reach, a flood's lag differs from the median of the other floods by 22% (median absolute error, leave one flood out). Floods on the same reach span 2 to 5 times between fastest and slowest.
- A single wave speed taken from the other reaches misses a held-out reach by 32% (median), worst 45% (leave one reach out). This is the crude ungauged baseline the model must beat.
- Using "the fastest flood seen before" as the soonest time failed 7 of 45 times (16%). The soonest time needs a calibrated margin, not just the minimum.
- July 4, 2025 (already seen, never fitted): Hunt to Kerrville took 1.33 h, inside the measured 0.50 to 2.25 h; Kerrville to Comfort took 4.25 h, inside 2.75 to 7.00 h. The historical medians would have been 22% and 18% too slow, the historical minimum would have been safe on both. The old Manning rule was 120% and 54% too slow.
- Rain that falls between the spot and the nearest upstream point arrives with almost no lead time. The answer must be given by where the rain falls (distance up the river), never as one number for the whole basin.

### What accuracy is realistic

Floods on the same reach really do vary by about a factor of 2, so no method gives one exact time. What is reachable: a typical time within about 25% on gauged reaches and 30 to 35% on ungauged ones, plus a soonest time that real water beats about 1 flood in 10. The soonest time will usually be about half the typical time. That is the honest price of erring short.

## Targets (go / no-go), fixed before any fitting

Measured on the test years 2022 to 2024, which are never used for fitting or calibration. Error is |predicted - measured| / measured on leading-edge lag (time between half-rise at the two gauges), per flood.

| Check | Gauged reach (measured history) | Held-out reach (ungauged answer) |
|---|---|---|
| Typical time, median error | 25% or less | 35% or less |
| Water arrives before "soonest" | 10% of floods or less | 10% of floods or less |
| Soonest not useless | median soonest at least 0.4 x measured | same |
| July 4, 2025 (seen, report only) | soonest at or below 1.33 h and 4.25 h | soonest at or below, with both Guadalupe reaches held out |

No-go handling, decided now:
- Held-out reaches fail (typical error over 45% or soonest beaten over 15%): ungauged clicks get "Not enough measured floods here to give a time" and the app answers only along gauged rivers. This is the honest fallback, not a failure to ship.
- Gauged reaches fail too: the app shows the measured floods themselves (fastest, typical, slowest seen) with no prediction.
- Results are reported as measured, pass or fail. Nothing is retuned on the test years.

## Steps

### Step 1. Gauge network and measured flood catalogue
- What: `pipeline/v2/` Python. (a) List VPU 12 gauges with 15 minute discharge (OGC `time-series-metadata`, one call). (b) Map each to NHDPlus comid and measure via NLDI; walk `down_comid` to link each gauge to the next gauge downstream; keep pairs 5 to 250 km apart whose drainage area grows by less than 3 times; record path length, drainage areas, mean NHDPlus slope, share of path through lakes (FCode 55800) and whether a large reservoir sits between them (those pairs are flagged and excluded from fitting). (c) Bulk download 15 minute discharge from the legacy rdb service, Oct 2007 to Dec 2024, a few gauges per request, at most 4 requests at a time, parsed straight to compact per-gauge numpy files; July 2025 pulled separately and tagged. (d) Find floods on each upstream gauge (peaks over a high flow threshold, 10 days apart), measure leading-edge (half-rise) and peak lags, and keep a flood only if the upstream rise comes first, rise and peak lags agree, and the downstream peak is not dominated by rain in between. Output `events.csv` (one row per reach and flood, with year) and `reaches.csv` in the scratchpad; a small copy in `pipeline/v2/out/`.
- Verify: at least 40 usable reaches and 400 kept floods (print counts by year and river); the 7 probe reaches reproduce the probe lags within 15 minutes; 12 randomly drawn floods plotted to PNG (both hydrographs, marked rise and peak) and looked at; Hunt to Kerrville distance within 0.5 km of 17.2.
- Scope: `pipeline/v2/fetch_gauges.py`, `pipeline/v2/catalogue.py`, scratchpad `upstream-data/v2/`
- Depends on: none
- Risk: safe-autonomous. If the legacy host blocks or is retired mid-run, stop and ask the user to create a free api.data.gov key (needs his email), then use the OGC API.
- Check: yes (independent check of the event filter on the plotted sample)
- Complexity: complex

### Step 2. Freeze the test before fitting
- What: rewrite `METHOD.md` around the new method: data sources, flood and lag definitions, the split (fit 2007 to 2018, calibrate the soonest margin on 2019 to 2021, test 2022 to 2024), reach holdout grouped by river (HUC 8) so neighbouring reaches never sit on both sides, the targets table above, the no-go handling, and that July 2025 was seen during planning and is report only. Old Manning rule moves to a short "what failed" note. Commit before any model code runs on the catalogue.
- Verify: commit exists and its timestamp precedes the first commit of step 3 files; `git log -p` shows no model output in it; no em dash in the file.
- Scope: `METHOD.md`
- Depends on: step 1 (event and lag definitions must match the code)
- Risk: safe-autonomous
- Check: no
- Complexity: trivial

### Step 3. Learn and test the travel-time method (one test run)
- What: work in wave speed (km/h), so time = river distance / speed. Gauged reach: the measured flood speeds on that reach (typical = median; soonest = a high speed quantile plus a margin set on the 2019 to 2021 floods so at most 10% of them beat it). Ungauged reach: predict typical and high speed from reach features (drainage area, slope, path length, lake share, NHDPlus mean annual velocity, the old Manning speed, region). Compare, by grouped cross-validation on fit years only: one regional constant, a log-linear regression, and LightGBM quantile models (alpha 0.5 and 0.9), with the soonest margin calibrated the same way (conformal). Pick on fit-year CV, then run the test years once. Also report July 2025 with both Guadalupe reaches held out. Write `pipeline/v2/out/results.json` with every target, pass or fail.
- Verify: `python3 pipeline/v2/model.py --report` reproduces results.json exactly; a script asserts no test-year or 2025 flood appears in fit or calibration rows; numbers checked by hand on 3 reaches; go/no-go branch applied as written in the targets section.
- Scope: `pipeline/v2/model.py`, `pipeline/v2/out/results.json`, venv in scratchpad (`scikit-learn`, `lightgbm`, `numpy`, `pandas`), at most 6 threads (`n_jobs=6`, `num_threads=6`)
- Depends on: step 2
- Risk: safe-autonomous
- Check: yes (leakage and honesty review before the app uses the numbers)
- Complexity: complex

### Step 4. Bake the answer for every VPU 12 river reach
- What: for each of the 68,901 VPU 12 comids, store soonest and typical wave speed, the source (measured reach, model, or "not enough data" when the reach is outside the fitted range of features, behind a large reservoir, or the no-go branch applies), and the test error for that class. Gauged corridors carry their flood count and years. Replace `velocity_vpu12.bin` with the new table plus a JSON layout file; port the lookup and distance walk to `src/model/` in TypeScript.
- Verify: `node scripts/check-model.ts` matches Python on 500 random comids and on the 7 probe reaches to the minute; a click at Kerrville returns, for a point 17 km upstream, soonest and typical equal to the gauged values; a click below a large reservoir returns "not enough data"; `public/data` under 5 MB.
- Scope: `pipeline/v2/bake.py`, `public/data/**`, `src/model/**`, `scripts/check-model.ts`
- Depends on: step 3
- Risk: safe-autonomous
- Check: no
- Complexity: standard

### Step 5. Rebuild the app around one task
- What: use the `frontend-design` skill first. One screen: map plus a search or "use my location" field; pick a spot; the answer panel says, in a few words, how soon water from upstream can reach it, as bands by distance up the river (for example "Rain within 8 km: under 1 h. Within 25 km: 1 to 3 h"), soonest first, typical in smaller type, and "measured on this river, N floods" or "estimated, typical error X%" or "Not enough measured floods here". Upstream river drawn in the same bands with pattern or line-weight differences and text labels, so meaning never depends on colour alone. Remove the replay, failed-test strip, tool comparison and other filler; one small "How this is measured" link to the method page. Distinctive look (not a generic card dashboard), self-hosted fonts, mobile first, WCAG AA contrast, full keyboard use (map spot picking also by search and by arrow keys with a visible crosshair), answer in an `aria-live` region, visible focus, reduced-motion respected. Keep a few baked spots so a demo never depends on NLDI.
- Verify: `npm run build` and `npx tsc --noEmit` exit 0; in the Browser pane at 375 px and desktop: pick a spot with mouse, with keyboard only, and by search, each shows the answer; no sideways scroll; no console errors; with NLDI blocked the baked spots still answer and a live click says it could not be reached.
- Scope: `index.html`, `method.html`, `src/**`, `public/fonts/**`, `package.json`
- Depends on: step 4 (can start layout in parallel after step 2)
- Risk: safe-autonomous
- Check: yes (independent design and usability review against the request's words)
- Complexity: complex

### Step 6. Accessibility, number checks, docs, commit
- What: axe-core and Lighthouse runs; screen reader pass with VoiceOver on the main flow; `check_site_numbers.py` rewritten to check every figure on the page and in README, METHOD.md and `submission/` against `results.json`; README and submission drafts updated to the new method and results (pass or fail as measured); old v1 pipeline kept in `pipeline/` with a one-line note, its outputs removed from the site. Commit in logical pieces with no co-author trailer. Publishing (GitHub, Vercel, video, Devpost) is not part of this plan: each needs the user's explicit yes.
- Verify: axe 0 serious or critical issues; Lighthouse accessibility 100 on mobile and desktop; VoiceOver reads the answer after a keyboard pick; number check 0 problems; `grep -rn` for the em dash character across repo files, dist HTML and commit messages returns nothing; `git log` shows no co-author lines.
- Scope: whole repo
- Depends on: step 5
- Risk: safe-autonomous
- Check: yes (final independent check that the request's two statements are met)
- Complexity: standard

## Timeline
- Dec 22 night: step 1 download running in the background; step 2.
- Dec 23: finish step 1, steps 3 and 4 by midday, step 5 afternoon and evening.
- Dec 24: step 6 and polish; ask for publishing confirmations with time to spare before 11:45 PM EST.

## Rules for every step
- At most 6 cores and 6 GB RAM; check `top -l 1 -n 0 | grep "CPU usage"` before heavy jobs. Downloads at most 4 requests at a time.
- Large data only in `/private/tmp/claude-501/s/040884982394/scratchpad/upstream-data/`; parse downloads with `python3 -I` from scripts in the repo.
- Verbose output to log files, tails only.
- No em dash anywhere. No co-author trailer in commits. No personal names in repo files.
