/**
 * Fills {{name}} marks in the static pages from public/data, so that no result
 * is typed into the page by hand. Runs at build time (see vite.config.ts).
 */
import { testSection, type Gauges, type Results } from './render.ts';

export function fillNumbers(html: string, results: Results, gauges: Gauges): string {
  const errors = results.gauge_to_gauge
    .map((reach) => Math.round(reach.rules.rule.error_vs_usgs * 100))
    .sort((a, b) => a - b);
  const known: Record<string, string> = {
    huntLateMinutes: String(Math.round(results.gate3.rule.hunt_error_hours_vs_paper * 60)),
    slowLow: String(errors[0]),
    slowHigh: String(errors[errors.length - 1]),
    commit: results.rule_frozen_commit.slice(0, 7),
    testSection: testSection(results, gauges),
  };
  return html.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (!(name in known)) throw new Error(`unknown number in page: ${name}`);
    return known[name];
  });
}
