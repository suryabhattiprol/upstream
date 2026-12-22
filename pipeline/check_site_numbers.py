"""Checks the built page against public/data. Run after `npm run build`.

    python3 pipeline/check_site_numbers.py

Recomputes every cell of the test tables and the numbers in the opening strip
from results.json and gauges.json, then checks wording rules on the page text.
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


def expected_cells(results, gauges):
    cells = {}
    for reach in results["gauge_to_gauge"]:
        key = reach["from"]
        cells[f"km.{key}"] = f"{reach['length_km']:.1f} km"
        cells[f"usgs.{key}"] = f"{reach['usgs_hours']:.2f} h"
        cells[f"paper.{key}"] = f"{reach['paper_hours']:.2f} h"
        for rule, value in reach["rules"].items():
            cells[f"hours.{rule}.{key}"] = f"{value['predicted_hours']:.2f} h"
            cells[f"err_usgs.{rule}.{key}"] = f"{value['error_vs_usgs'] * 100:+.0f}%"
            cells[f"err_paper.{rule}.{key}"] = f"{value['error_vs_paper'] * 100:+.0f}%"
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

    minutes = round(results["gate3"]["rule"]["hunt_error_hours_vs_paper"] * 60)
    errors = sorted(round(r["rules"]["rule"]["error_vs_usgs"] * 100)
                    for r in results["gauge_to_gauge"])
    commit = results["rule_frozen_commit"][:7]
    for phrase in (f"within {minutes} minutes", f"ran {errors[0]} to {errors[1]}% slow", commit):
        if phrase not in text:
            problems.append(f"missing from page: {phrase!r}")

    # The 54 to 120% range is also written in the map panel's source.
    panel = f"came out {errors[0]} to {errors[1]}% too long"
    if panel not in read("src", "map", "explore.ts"):
        problems.append(f"map panel does not say {panel!r}")

    hunt = next(g for g in gauges if g["key"] == "hunt")
    if hunt["series_label"] != RECONSTRUCTION:
        problems.append("Hunt series label changed: " + hunt["series_label"])

    sources = {"dist/index.html": read("dist", "index.html")}
    for folder, _, names in os.walk(os.path.join(common.REPO, "src")):
        for name in names:
            path = os.path.relpath(os.path.join(folder, name), common.REPO)
            sources[path] = read(path)
    for name in ("index.html", "method.html"):
        sources[name] = read(name)
    banned = {
        "an em dash": "\u2014",
        "'observed'": r"(?i)\bobserved\b",
        "wording that implies spare time": r"(?i)upper[ -]bound|soonest|earliest (possible|it can|arrival)",
    }
    for name, body in sources.items():
        for label, pattern in banned.items():
            if re.search(pattern, body):
                problems.append(f"{name} contains {label}")

    for problem in problems:
        print("FAIL", problem)
    print(f"{len(want)} table cells checked, {len(problems)} problems")
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
