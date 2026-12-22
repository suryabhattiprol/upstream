/**
 * Fills {{name}} marks in the static pages from public/data, so that no result
 * is typed into the page by hand. Runs at build time (see vite.config.ts).
 */

export interface Results {
  rule_frozen_commit: string;
  gauge_to_gauge: {
    from: string;
    to: string;
    length_km: number;
    usgs_hours: number;
    paper_hours: number;
    rules: Record<string, { predicted_hours: number; error_vs_usgs: number }>;
  }[];
  gate3: Record<
    string,
    { hunt_error_hours_vs_paper: number; hunt_error_hours_vs_usgs: number }
  >;
}

export interface Gauges {
  gauges: unknown[];
}

export function values(results: Results): Record<string, string> {
  const errors = results.gauge_to_gauge
    .map((reach) => Math.round(reach.rules.rule.error_vs_usgs * 100))
    .sort((a, b) => a - b);
  return {
    huntLateMinutes: String(Math.round(results.gate3.rule.hunt_error_hours_vs_paper * 60)),
    slowLow: String(errors[0]),
    slowHigh: String(errors[errors.length - 1]),
    commit: results.rule_frozen_commit.slice(0, 7),
  };
}

export function fillNumbers(html: string, results: Results, _gauges: Gauges): string {
  const known = values(results);
  return html.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (!(name in known)) throw new Error(`unknown number in page: ${name}`);
    return known[name];
  });
}
