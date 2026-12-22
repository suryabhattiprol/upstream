/**
 * Fills {{name}} marks in the static pages from public/data, so that no result
 * is typed into the page by hand. Runs at build time (see vite.config.ts).
 */
import { testSection, type Gauges, type Results } from './render.ts';

export function fillNumbers(html: string, results: Results, gauges: Gauges): string {
  const ratios = results.gauge_to_gauge
    .map((reach) => reach.rules.rule.predicted_hours / reach.usgs_hours)
    .sort((a, b) => a - b);
  const low = ratios[0];
  const high = ratios[ratios.length - 1];
  /** Modelled peak minus the paper's peak at a gauge, in whole hours. */
  const lateHours = (key: string) => {
    const paper = gauges.gauges.find((g) => g.key === key)!.paper_peak_cdt;
    const model = results.basins[key].rules.rule.predicted_peak_cdt;
    return String(Math.round((Date.parse(`${model}Z`) - Date.parse(`${paper}Z`)) / 3_600_000));
  };
  const known: Record<string, string> = {
    huntLateMinutes: String(Math.round(results.gate3.rule.hunt_error_hours_vs_paper * 60)),
    kerrvilleLateHours: lateHours('kerrville'),
    comfortLateHours: lateHours('comfort'),
    ratioLow: low.toFixed(1),
    ratioHigh: high.toFixed(1),
    slowLow: String(Math.round((low - 1) * 100)),
    slowHigh: String(Math.round((high - 1) * 100)),
    commit: results.rule_frozen_commit.slice(0, 7),
    testSection: testSection(results, gauges),
  };
  return html.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (!(name in known)) throw new Error(`unknown number in page: ${name}`);
    return known[name];
  });
}
