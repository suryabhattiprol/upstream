"""Fit the travel time method, then test it once. Rules: METHOD.md.

Usage: VENV/bin/python -I pipeline/v2/model.py --data DIR
Writes pipeline/v2/out/results.json and DIR/v2/fitted.json.
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import common  # noqa: E402
import travel  # noqa: E402

import numpy as np  # noqa: E402

MIN_GAUGED, MIN_TRAIN = 8, 3
MISS = 0.10


def split(day):
    return "fit" if day < "2019" else "calib" if day < "2022" else "test" if day < "2025" else "storm"


def clean(p, part):
    return [e["lag"] for e in p["events"] if split(e["day"]) == part and e.get("clean")]


def arrived(p, part):
    return [e for e in p["events"] if split(e["day"]) == part and e["arrived"]]


def fit_power(train):
    """Least squares on log(path time) for speed = exp(a) * area^b * slope^c."""
    rows = [(p["segments"], np.log(np.median(clean(p, "fit"))), min(len(clean(p, "fit")), 10) ** 0.5)
            for p in train]
    target = np.array([r[1] for r in rows])
    weight = np.array([r[2] for r in rows])

    def residual(x):
        return (np.log([travel.path_hours(s, x) for s, _, _ in rows]) - target) * weight

    x = np.array([np.log(6.0), 0.0, 0.0])
    damp = 1e-2
    for _ in range(200):
        r = residual(x)
        jac = np.column_stack([(residual(x + 1e-6 * e) - r) / 1e-6 for e in np.eye(3)])
        step = np.linalg.solve(jac.T @ jac + damp * np.eye(3), -jac.T @ r)
        if np.sum(residual(x + step) ** 2) < np.sum(r ** 2):
            x, damp = x + step, damp / 3
        else:
            damp *= 5
        if damp > 1e8 or np.abs(step).max() < 1e-7:
            break
    return [float(v) for v in x]


def fit_constant(train):
    speeds = [p["km"] / np.median(clean(p, "fit")) for p in train]
    return [float(np.log(np.median(speeds))), 0.0, 0.0]


def shrink(ratios):
    """Factor on the typical time so that only MISS of floods arrive sooner."""
    return float(min(1.0, np.quantile(ratios, MISS))) if len(ratios) else None


def calib_factor(train, x):
    ratios = [e["first"] / travel.path_hours(p["segments"], x)
              for p in train for e in arrived(p, "calib") if e["first"] > 0]
    return shrink(ratios)


def folds(usable):
    for huc in sorted({p["huc8"] for p in usable}):
        test = [p for p in usable if p["huc8"] == huc]
        gauges = {g for p in test for g in (p["up"], p["down"])}
        lines = {c for p in test for c, _ in p["path"]}
        train = [p for p in usable if p["huc8"] != huc and p["up"] not in gauges
                 and p["down"] not in gauges and not lines & {c for c, _ in p["path"]}]
        assert not gauges & {g for p in train for g in (p["up"], p["down"])}
        assert not lines & {c for p in train for c, _ in p["path"]}
        yield huc, test, [p for p in train if len(clean(p, "fit")) >= MIN_TRAIN]


class Score:
    def __init__(self):
        self.error, self.gate, self.every, self.ratio, self.pairs = [], [], [], [], set()

    def add(self, p, typical, soonest, part="test"):
        for e in arrived(p, part):
            self.pairs.add((p["up"], p["down"]))
            early = e["first"] < soonest
            self.every.append(early)
            if e["first"] > 0:
                self.gate.append(early)
            if e.get("clean"):
                self.error.append(abs(typical - e["lag"]) / e["lag"])
                self.ratio.append(soonest / e["lag"])

    def report(self, limit):
        if not self.error:
            return {"reaches": 0}
        out = {
            "reaches": len(self.pairs), "clean_floods": len(self.error),
            "median_error": round(float(np.median(self.error)), 3),
            "floods_scored": len(self.gate), "sooner_than_soonest": round(float(np.mean(self.gate)), 3),
            "all_floods": len(self.every), "sooner_all_floods": round(float(np.mean(self.every)), 3),
            "median_soonest_over_lag": round(float(np.median(self.ratio)), 3),
        }
        out["pass"] = bool(out["median_error"] <= limit and out["sooner_than_soonest"] <= MISS
                           and out["median_soonest_over_lag"] >= 0.4)
        return out


def main():
    data = common.data_dir()
    work = os.path.join(data, "v2")
    pairs = json.load(open(os.path.join(work, "catalogue.json")))
    # The test uses neighbouring gauges only. Longer pairs are shown as records, never fitted.
    pairs = [p for p in pairs if p["next"]]
    usable = [p for p in pairs if not p["lake"]]
    measured = [p for p in usable if len(clean(p, "fit")) >= MIN_GAUGED]

    # Choose the estimate method on fit years only.
    cv = {}
    for name, fit in (("constant", fit_constant), ("power", fit_power)):
        errors = []
        for _, test, train in folds(usable):
            x = fit(train)
            for p in test:
                t = travel.path_hours(p["segments"], x)
                errors += [abs(t - lag) / lag for lag in clean(p, "fit")]
        cv[name] = round(float(np.median(errors)), 3)
    method = min(cv, key=cv.get)
    fit = {"constant": fit_constant, "power": fit_power}[method]
    print("cross-validation on fit years", cv, "->", method)

    # Measured reaches: own history, soonest shortened on calibration years.
    own = {(p["up"], p["down"]): (float(np.median(clean(p, "fit"))),
                                  float(np.quantile(clean(p, "fit"), MISS))) for p in measured}
    own_q = shrink([e["first"] / own[p["up"], p["down"]][1]
                    for p in measured for e in arrived(p, "calib") if e["first"] > 0])
    gauged = Score()
    for p in measured:
        typical, fast = own[p["up"], p["down"]]
        gauged.add(p, typical, fast * own_q)

    # Estimated reaches: every reach predicted by a model that never saw its river.
    held = Score()
    storm = {}
    for huc, test, train in folds(usable):
        x = fit(train)
        q = calib_factor(train, x)
        for p in test:
            t = travel.path_hours(p["segments"], x)
            held.add(p, t, t * q)
            if p["up"] in ("08165500", "08166200"):
                key = (p["up"], p["down"])
                real = [e for e in p["events"] if split(e["day"]) == "storm" and e["arrived"]]
                storm[p["name"]] = {
                    "lag_hours": real[0]["lag"] if real else None,
                    "first_hours": real[0]["first"] if real else None,
                    "estimated": {"typical": round(t, 2), "soonest": round(t * q, 2)},
                    "measured": ({"typical": round(own[key][0], 2), "soonest": round(own[key][1] * own_q, 2)}
                                 if key in own else None),
                }

    results = {
        "method": method, "cross_validation_fit_years": cv,
        "pairs": len(pairs), "pairs_through_lakes": len(pairs) - len(usable),
        "measured_reaches": len(measured),
        "floods": {part: sum(len(arrived(p, part)) for p in usable) for part in ("fit", "calib", "test")},
        "measured_test": gauged.report(0.25), "estimated_test": held.report(0.35),
        "july_2025": storm,
    }
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, "results.json"), "w") as handle:
        json.dump(results, handle, indent=1)
    print(json.dumps(results, indent=1))

    final = [p for p in usable if len(clean(p, "fit")) >= MIN_TRAIN]
    x = fit(final)
    with open(os.path.join(work, "fitted.json"), "w") as handle:
        json.dump({"x": x, "q": calib_factor(final, x), "own_q": own_q,
                   "measured": [{"up": p["up"], "down": p["down"], "name": p["name"], "path": p["path"],
                                 "typical": own[p["up"], p["down"]][0],
                                 "soonest": own[p["up"], p["down"]][1] * own_q,
                                 "floods": len(clean(p, "fit"))} for p in measured]}, handle)


if __name__ == "__main__":
    main()
