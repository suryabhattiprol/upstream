/** The test results section of the method page, built from results.json. */
const pct = (share: number) => `${Math.round(share * 100)}%`;

export function resultsHtml(results: any): string {
  const rows: [string, (b: any) => string][] = [
    ['Gauge pairs tested', (b) => String(b.reaches)],
    ['Floods scored', (b) => String(b.floods_scored)],
    ['Usual time, median error', (b) => pct(b.median_error)],
    ['Water beat the soonest time', (b) => pct(b.sooner_than_soonest)],
    ['Same, counting floods caused by rain closer in', (b) => pct(b.sooner_all_floods)],
    ['Soonest time as a share of the real time', (b) => pct(b.median_soonest_over_lag)],
    ['Met every target', (b) => (b.pass ? 'yes' : 'no')],
  ];
  const body = rows
    .map(([label, value]) =>
      `<tr><th scope="row">${label}</th><td>${value(results.measured_test)}</td><td>${value(results.estimated_test)}</td></tr>`)
    .join('');
  const failed = !results.measured_test.pass && !results.estimated_test.pass;
  return (
    '<h2>Results on floods from 2022 to 2024</h2>' +
    (failed
      ? '<p><strong>Both kinds of prediction missed the targets, so the app makes none.</strong> ' +
        'It shows only what past floods did between two gauges.</p>'
      : '') +
    '<div class="scroll"><table><thead><tr><th scope="col">Result</th><th scope="col">Measured stretches</th>' +
    `<th scope="col">Estimated stretches</th></tr></thead><tbody>${body}</tbody></table></div>`
  );
}
