/**
 * Checks the browser model against pipeline/model.py's results on the three
 * stored basins. Run: node scripts/check-model.ts
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  GRID, SpeedTable, arrivalCurve, basinCells, cellHours, hoursToOutlet, peakMinute, summarize,
  type Rule,
} from '../src/model/travel.ts';

const data = join(import.meta.dirname, '..', 'public', 'data');
const json = (name: string) => JSON.parse(readFileSync(join(data, name), 'utf8'));
const bytes = (name: string) => {
  const b = readFileSync(join(data, name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

const results = json('results.json');
const gauges = json('gauges.json').gauges;
const rain = json('mrms_hunt.json');
const table = new SpeedTable(bytes('velocity_vpu12.bin'));
const values = new Uint16Array(bytes('mrms_hunt.bin'));

let failures = 0;
let checks = 0;
const same = (label: string, got: number | string, want: number | string, tolerance = 0) => {
  checks++;
  const ok = typeof got === 'number' ? Math.abs(got - (want as number)) <= tolerance : got === want;
  if (!ok) {
    failures++;
    if (failures <= 20) console.log('MISMATCH', label, 'browser', got, 'python', want);
  }
};

same('grid lat0', GRID.lat0, rain.lat0);
same('grid lon0', GRID.lon0, rain.lon0);
same('grid step', GRID.step, rain.step_deg);

const start = Date.parse(rain.frames[0].end_cdt + ':00-05:00') - 3600_000;
const cdt = (minute: number) => new Date(start + minute * 60_000 - 5 * 3600_000).toISOString().slice(0, 16);
const outletOf = (g: any) => ({ comid: g.comid, shareBelow: g.reach_fraction_below_gauge, lat: g.lat });

for (const gauge of gauges) {
  const basin = results.basins[gauge.key];
  const lines = json(`${gauge.key}_flowlines.geojson`).features.map((f: any) => ({
    comid: f.properties.comid, coords: f.geometry.coordinates,
  }));
  const polygon = json(`${gauge.key}_basin.geojson`).features[0].geometry;
  const outlet = outletOf(gauge);
  const cells = basinCells(table, lines, polygon, outlet);
  same(`${gauge.key} cells`, cells.length, basin.cells);
  const volumes = cells.map((c) =>
    rain.frames.map((_: unknown, i: number) =>
      (values[(i * rain.ny + c.row) * rain.nx + c.col] * rain.scale_mm) / 1000 * c.area));
  for (const rule of ['rule', 'baseline'] as Rule[]) {
    const want = basin.rules[rule];
    const hours = cellHours(table, rule, cells, outlet);
    const got = summarize(hours);
    for (const key of Object.keys(got) as (keyof typeof got)[]) {
      same(`${gauge.key} ${rule} ${key}`, got[key], want.travel_hours[key], 0.0051);
    }
    const curve = arrivalCurve(hours.map((h) => h * 60), volumes);
    const peak = peakMinute(curve);
    same(`${gauge.key} ${rule} peak`, cdt(peak), want.predicted_peak_cdt);
    let top = 0;
    for (const v of curve) top = Math.max(top, v);
    const sampled = curve.filter((_, i) => i % 5 === 0).map((v) => v / top);
    same(`${gauge.key} ${rule} curve length`, sampled.length, want.curve.relative.length);
    sampled.forEach((v, i) => same(`${gauge.key} ${rule} curve ${i}`, v, want.curve.relative[i], 0.00011));
    const t = got;
    console.log(`${gauge.key.padEnd(9)} ${rule.padEnd(8)} ${cells.length} cells  median ${t.median.toFixed(2)} h  farthest ${t.slowest.toFixed(2)} h  peak ${cdt(peak)}`);
  }
}

for (const reach of results.gauge_to_gauge) {
  const a = gauges.find((g: any) => g.key === reach.from);
  const b = gauges.find((g: any) => g.key === reach.to);
  for (const rule of ['rule', 'baseline'] as Rule[]) {
    const hours = hoursToOutlet(table, rule, a.comid, a.reach_fraction_below_gauge, outletOf(b))!;
    same(`${reach.from} to ${reach.to} ${rule}`, hours, reach.rules[rule].predicted_hours, 0.00051);
  }
}

console.log(`${checks - failures} of ${checks} checks match results.json`);
process.exit(failures ? 1 : 0);
