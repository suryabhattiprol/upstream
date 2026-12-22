/**
 * The test section, written into the page at build time from results.json and
 * gauges.json. Cells carry data-k so pipeline/check_site_numbers.py can compare
 * each one with its source.
 */

type Rules<T> = { rule: T; baseline: T };

export interface Results {
  rule_frozen_commit: string;
  limits: { hunt_peak_hours: number; gauge_to_gauge_share: number };
  basins: Record<string, { rules: Rules<{ predicted_peak_cdt: string }> }>;
  gauge_to_gauge: {
    from: string;
    to: string;
    length_km: number;
    usgs_hours: number;
    paper_hours: number;
    rules: Rules<{ predicted_hours: number; error_vs_usgs: number; error_vs_paper: number }>;
  }[];
  gate3: Rules<{
    hunt_error_hours_vs_paper: number;
    hunt_pass: boolean;
    gauge_to_gauge_pass: boolean;
    pass: boolean;
  }>;
}

export interface Gauges {
  gauges: {
    key: string;
    series_label: string;
    usgs_peak_cdt: string;
    paper_peak_cdt: string;
  }[];
}

const RULE_NAMES = { rule: 'Frozen rule', baseline: 'Simpler first rule' } as const;

const title = (key: string) => key[0].toUpperCase() + key.slice(1);
/** "2025-07-04T05:36" becomes "Jul 4, 05:36". Times are already CDT. */
const when = (iso: string) => `Jul ${Number(iso.slice(8, 10))}, ${iso.slice(11, 16)}`;
/**
 * Model hours against reference hours. Worked out from the hours, not from the
 * already rounded error fields in results.json, so it is rounded only once.
 */
function percent(model: number, reference: number): string {
  const whole = Math.round((model / reference - 1) * 100);
  return `${whole >= 0 ? '+' : ''}${whole}%`;
}
const word = (passed: boolean) => (passed ? 'passed' : 'failed');

/** Model time minus reference time, in words. */
export function lateness(model: string, reference: string): string {
  const minutes = Math.round((Date.parse(`${model}Z`) - Date.parse(`${reference}Z`)) / 60_000);
  const size = Math.abs(minutes);
  const text = size < 60 ? `${size} min` : `${Math.floor(size / 60)} h ${size % 60} min`;
  return minutes === 0 ? 'on time' : `${text} ${minutes > 0 ? 'late' : 'early'}`;
}

const row = (head: string, cells: [string, string][], className = '') =>
  `<tr${className ? ` class="${className}"` : ''}><th scope="row">${head}</th>${cells
    .map(([key, text]) => `<td data-k="${key}">${text}</td>`)
    .join('')}</tr>`;

const table = (caption: string, columns: string[], rows: string[]) =>
  `<div class="scroll"><table class="results"><caption>${caption}</caption><thead><tr><td></td>${columns
    .map((c) => `<th scope="col">${c}</th>`)
    .join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;

export function testSection(results: Results, gauges: Gauges): string {
  const reaches = results.gauge_to_gauge;
  const per = (key: string, text: (r: Results['gauge_to_gauge'][number]) => string): [string, string][] =>
    reaches.map((r) => [`${key}.${r.from}`, text(r)]);
  const between = table(
    'Time for the flood peak to travel from one gauge to the next',
    reaches.map((r) => `${title(r.from)} to ${title(r.to)}`),
    [
      row('River distance', per('km', (r) => `${r.length_km.toFixed(1)} km`)),
      row('USGS peaks apart', per('usgs', (r) => `${r.usgs_hours.toFixed(2)} h`)),
      row('Published paper peaks apart', per('paper', (r) => `${r.paper_hours.toFixed(2)} h`)),
      ...(['rule', 'baseline'] as const).flatMap((rule) => [
        row(`${RULE_NAMES[rule]}, modelled`, per(`hours.${rule}`, (r) => `${r.rules[rule].predicted_hours.toFixed(2)} h`), rule),
        row('off from USGS', per(`err_usgs.${rule}`, (r) => percent(r.rules[rule].predicted_hours, r.usgs_hours)), 'off'),
        row('off from paper', per(`err_paper.${rule}`, (r) => percent(r.rules[rule].predicted_hours, r.paper_hours)), 'off'),
      ]),
    ],
  );

  const each = (key: string, text: (g: Gauges['gauges'][number]) => string): [string, string][] =>
    gauges.gauges.map((g) => [`${key}.${g.key}`, text(g)]);
  const peaks = table(
    'Time of the peak at each gauge (CDT, 2025)',
    gauges.gauges.map((g) => title(g.key)),
    [
      row('USGS series peak', each('peak_usgs', (g) => when(g.usgs_peak_cdt))),
      row('Where that series comes from', each('label', (g) => g.series_label), 'off'),
      row('Published paper peak', each('peak_paper', (g) => when(g.paper_peak_cdt))),
      ...(['rule', 'baseline'] as const).flatMap((rule) => {
        const model = (g: Gauges['gauges'][number]) => results.basins[g.key].rules[rule].predicted_peak_cdt;
        return [
          row(`${RULE_NAMES[rule]}, modelled`, each(`peak.${rule}`, (g) => when(model(g))), rule),
          row('off from USGS', each(`late_usgs.${rule}`, (g) => lateness(model(g), g.usgs_peak_cdt)), 'off'),
          row('off from paper', each(`late_paper.${rule}`, (g) => lateness(model(g), g.paper_peak_cdt)), 'off'),
        ];
      }),
    ],
  );

  const gate = results.gate3.rule;
  const share = Math.round(results.limits.gauge_to_gauge_share * 100);
  const commit = results.rule_frozen_commit.slice(0, 7);
  return `
<p class="lede">Before the first run we wrote down what would count as passing. The Hunt peak had to come within
${results.limits.hunt_peak_hours} hours, and both travel times between gauges within ${share}%.
<strong>Hunt peak: ${word(gate.hunt_pass)}. Between gauges: ${word(gate.gauge_to_gauge_pass)}.
Overall: ${word(gate.pass)}.</strong></p>
${between}
${peaks}
<p>Only the Hunt peak and the two gauge to gauge times were part of the test. The other peak times are shown so nothing is hidden.</p>
<ul>
  <li><strong>This was not a blind test.</strong> The frozen rule was chosen after a simpler one, mean annual river
  velocity times 5/3, ran 3 to 4 times too slow in a planning check against these same peak times.</li>
  <li><strong>The Hunt series around the flood is a USGS post-event reconstruction</strong> from high-water marks,
  not a direct measurement.</li>
  <li>The Hunt peak matching does not show the speeds are right. It depends heavily on when the rain fell.</li>
  <li>Likely reasons it ran slow, described and not fixed: many reaches have a very low slope in the river data,
  and the flood was far deeper than the bankfull channel the rule assumes (not tested).</li>
</ul>
<p>Speed rule frozen at git commit <code>${commit}</code>, before the first run. Nothing was tuned afterwards.
<a href="method.html">Read METHOD.md</a>.</p>`;
}
