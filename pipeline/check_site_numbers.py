"""Checks the built page against public/data. Run after `npm run build`.

    python3 pipeline/check_site_numbers.py

Recomputes every cell of the test tables and the numbers in the opening strip
from results.json and gauges.json, checks that the README and submission drafts
quote the same headline numbers, then checks wording rules.
"""

import json
import os
import re
import sys
from datetime import datetime
from html.parser import HTMLParser

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

RECONSTRUCTION = "USGS post-event reconstruction from high-water marks"


class Page(HTMLParser):
    """Collects the text of each data-k cell and of the whole page."""

    def __init__(self):
        super().__init__()
        self.cells, self.text, self.key = {}, [], None

    def handle_starttag(self, tag, attrs):
        key = dict(attrs).get("data-k")
        if key:
            assert key not in self.cells, "repeated cell " + key
            self.key, self.cells[key] = key, ""

    def handle_endtag(self, tag):
        if tag == "td":
            self.key = None

    def handle_data(self, data):
        self.text.append(data)
        if self.key:
            self.cells[self.key] += data


def read(*parts):
    with open(os.path.join(common.REPO, *parts), encoding="utf-8") as handle:
        return handle.read()


def when(iso):
    moment = datetime.fromisoformat(iso)
    return f"Jul {moment.day}, {moment:%H:%M}"


def late(model, reference):
    gap = datetime.fromisoformat(model) - datetime.fromisoformat(reference)
    minutes = round(gap.total_seconds() / 60)
    size = abs(minutes)
    if not minutes:
        return "on time"
    text = f"{size} min" if size < 60 else f"{size // 60} h {size % 60} min"
    return f"{text} {'late' if minutes > 0 else 'early'}"


def off(model_hours, reference_hours):
    """Percentage worked out from the hours, so it is rounded only once."""
    return f"{(model_hours / reference_hours - 1) * 100:+.0f}%"


def expected_cells(results, gauges):
    cells = {}
    for reach in results["gauge_to_gauge"]:
        key = reach["from"]
        cells[f"km.{key}"] = f"{reach['length_km']:.1f} km"
        cells[f"usgs.{key}"] = f"{reach['usgs_hours']:.2f} h"
        cells[f"paper.{key}"] = f"{reach['paper_hours']:.2f} h"
        for rule, value in reach["rules"].items():
            cells[f"hours.{rule}.{key}"] = f"{value['predicted_hours']:.2f} h"
            cells[f"err_usgs.{rule}.{key}"] = off(value["predicted_hours"], reach["usgs_hours"])
            cells[f"err_paper.{rule}.{key}"] = off(value["predicted_hours"], reach["paper_hours"])
    for gauge in gauges:
        key = gauge["key"]
        cells[f"peak_usgs.{key}"] = when(gauge["usgs_peak_cdt"])
        cells[f"peak_paper.{key}"] = when(gauge["paper_peak_cdt"])
        cells[f"label.{key}"] = gauge["series_label"]
        for rule, value in results["basins"][key]["rules"].items():
            model = value["predicted_peak_cdt"]
            cells[f"peak.{rule}.{key}"] = when(model)
            cells[f"late_usgs.{rule}.{key}"] = late(model, gauge["usgs_peak_cdt"])
            cells[f"late_paper.{rule}.{key}"] = late(model, gauge["paper_peak_cdt"])
    return cells


def main():
    results = json.loads(read("public", "data", "results.json"))
    gauges = json.loads(read("public", "data", "gauges.json"))["gauges"]
    page = Page()
    page.feed(read("dist", "index.html"))
    text = " ".join(" ".join(page.text).split())
    problems = []

    want = expected_cells(results, gauges)
    for key in sorted(set(want) | set(page.cells)):
        if want.get(key) != page.cells.get(key):
            problems.append(f"cell {key}: page {page.cells.get(key)!r}, data {want.get(key)!r}")

    by_key = {g["key"]: g for g in gauges}
    late_by = {}  # modelled peak minus the paper's peak, in minutes
    for key, gauge in by_key.items():
        model = results["basins"][key]["rules"]["rule"]["predicted_peak_cdt"]
        gap = datetime.fromisoformat(model) - datetime.fromisoformat(gauge["paper_peak_cdt"])
        late_by[key] = round(gap.total_seconds() / 60)
    ratios = sorted(r["rules"]["rule"]["predicted_hours"] / r["usgs_hours"]
                    for r in results["gauge_to_gauge"])
    low, high = (round((x - 1) * 100) for x in (ratios[0], ratios[-1]))
    commit = results["rule_frozen_commit"][:7]
    for phrase in (
        f"came {late_by['hunt']} min late at Hunt",
        f"about {round(late_by['kerrville'] / 60)} h late at Kerrville",
        f"about {round(late_by['comfort'] / 60)} h late at Comfort",
        f"took {ratios[0]:.1f} to {ratios[-1]:.1f} times as long",
        commit,
    ):
        if phrase not in text:
            problems.append(f"missing from page: {phrase!r}")

    # The map panel takes its range from the page, filled in at build time.
    for mark in (f'data-slow-low="{low}"', f'data-slow-high="{high}"'):
        if mark not in read("dist", "index.html"):
            problems.append(f"page does not carry {mark}")

    # The written documents quote the same numbers.
    quoted = (f"{late_by['hunt']} min", f"{ratios[0]:.1f} to {ratios[-1]:.1f} times")
    for parts in (("README.md",), ("submission", "DEVPOST.md"), ("submission", "VIDEO_SCRIPT.md")):
        body = " ".join(read(*parts).split())
        for phrase in quoted:
            if phrase not in body:
                problems.append(f"{'/'.join(parts)} does not say {phrase!r}")

    hunt = next(g for g in gauges if g["key"] == "hunt")
    if hunt["series_label"] != RECONSTRUCTION:
        problems.append("Hunt series label changed: " + hunt["series_label"])

    sources = {"dist/index.html": read("dist", "index.html")}
    for folder, _, names in os.walk(os.path.join(common.REPO, "src")):
        for name in names:
            path = os.path.relpath(os.path.join(folder, name), common.REPO)
            sources[path] = read(path)
    for name in ("index.html", "method.html", "README.md", "submission/DEVPOST.md",
                 "submission/VIDEO_SCRIPT.md", "dist/method.html"):
        sources[name] = read(name)
    sources["METHOD.md"] = read("METHOD.md")
    banned = {
        "an em dash": "\u2014",
        "'observed'": r"(?i)\bobserved\b",
        "wording that implies spare time": r"(?i)upper[ -]bound|soonest|earliest (possible|it can|arrival)",
    }
    # METHOD.md quotes the banned phrases in order to rule them out.
    method = {"METHOD.md", "dist/method.html"}
    for name, body in sources.items():
        for label, pattern in banned.items():
            if name in method and label.startswith("wording"):
                continue
            if re.search(pattern, body):
                problems.append(f"{name} contains {label}")

    for problem in problems:
        print("FAIL", problem)
    print(f"{len(want)} table cells checked, {len(problems)} problems")
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
