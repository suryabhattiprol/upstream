import { readFileSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { arrivals, reached, duration } = await import(`${root}/src/model/records.ts`);
const { judge, series } = await import(`${root}/src/model/live.ts`);
const data = JSON.parse(readFileSync(`${root}/public/data/records.json`));
const id = Object.fromEntries(data.gauges.map((g) => [g.name, g.id]));
let fails = 0;
const ok = (name, cond) => { if (!cond) fails++; console.log(cond ? 'ok  ' : 'FAIL', name); };

const hunt = id['Guadalupe River at Hunt'], kerr = id['Guadalupe River at Kerrville'], comfort = id['Guadalupe River at Comfort'];
const at = arrivals(data, [hunt]);
ok(`Hunt start: Kerrville ${at.get(kerr)}, Comfort ${at.get(comfort)} equal the measured times`,
  at.get(kerr) === 1.42 && at.get(comfort) === 6.78);
ok('nothing is reached at hour 0', reached(data, at, 0).size === 0);
// Every gauge a source reaches directly shows the measured time; reach only ever grows.
let wrong = 0, shrink = 0;
for (const g of data.gauges) {
  const a = arrivals(data, [g.id]);
  for (const r of data.records.filter((r) => r.up === g.id)) if (a.get(r.down) !== r.quarter) wrong++;
  const max = Math.max(...a.values());
  let before = new Map();
  for (let h = 0; h <= max + 1; h += Math.max(0.25, max / 40)) {
    const now = reached(data, a, h);
    for (const [c, [lo, hi]] of before) if (!now.has(c) || now.get(c)[1] < hi - 1e-9 || now.get(c)[0] > lo + 1e-9) shrink++;
    for (const [lo, hi] of now.values()) if (!(lo >= 0 && hi <= 1 && hi > lo)) wrong++;
    before = now;
  }
}
ok(`all ${data.gauges.length} start gauges: direct times kept (${wrong} wrong), water never retreats (${shrink})`, !wrong && !shrink);

const now = Date.now(), hours = (h) => now - h * 3600e3;
const g = { id: 'x', name: 'x', lat: 0, lon: 0, high: 1000, action: 10, flood: 14 };
const state = (stage, flow) => judge(g, stage, flow, now).state;
ok('above flood height', state([[hours(1), 14]], []) === 'flood');
ok('above action height', state([[hours(1), 10]], []) === 'high');
ok('flow over the unusual level', state([], [[hours(1), 1000]]) === 'high');
ok('rose half a foot in three hours', state([[hours(3), 2], [hours(0), 2.6]], []) === 'rising');
ok('rose a little is steady', state([[hours(3), 2], [hours(0), 2.3]], []) === 'steady');
ok('flow up by half and 100 cfs', state([], [[hours(3), 200], [hours(0), 320]]) === 'rising');
ok('old reading is unknown', state([[hours(4), 2]], []) === 'unknown');
ok('no reading is unknown', state([], []) === 'unknown');
const p = (t, v, sensor) => ({ properties: { monitoring_location_id: 'USGS-x', parameter_code: '00065', time_series_id: sensor, time: new Date(t).toISOString(), value: v } });
const s = series([p(hours(0), '5', 'new'), p(hours(2), '4', 'new'), p(hours(9), '99', 'dead'), p(hours(1), null, 'new'), p(hours(1), '-999999', 'new')]).get('x');
ok('live sensor chosen, sorted, blanks dropped', s.stage.map((v) => v[1]).join() === '4,5');
ok('rounding up', duration(4.29) === '4 h 30 min' && duration(6.78) === '7 h');
console.log(fails ? `${fails} failed` : 'all passed');
process.exitCode = fails ? 1 : 0;
