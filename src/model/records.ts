/** What past floods did between gauges (public/data/records.json). No predictions. */

export interface Gauge {
  id: string;
  name: string;
  lat: number;
  lon: number;
  high: number; // flow (cfs) the gauge is above only 2 days in 100
  action?: number; // National Weather Service heights in feet, where they exist
  flood?: number;
}

export interface Flood {
  up: string;
  down: string;
  miles: number;
  /** [river segment, miles from the upper gauge to the segment's top, segment miles] */
  path: [number, number, number][];
  quickest: number; // hours: the single shortest
  quarter: number; // hours: at least 1 flood in 4 took this long or less
  half: number; // hours: at least half did
  floods: number;
  first: string;
  last: string;
  early: number;
  arrived: number;
  july2025: number | null;
}

export interface Data {
  gauges: Gauge[];
  records: Flood[];
}

export async function loadData(): Promise<Data> {
  const response = await fetch(`${import.meta.env.BASE_URL}data/records.json`);
  if (!response.ok) throw new Error(`records.json: ${response.status}`);
  return response.json();
}

/** Floods measured arriving at a gauge, nearest upper gauge first. */
export const into = (data: Data, gauge: string) =>
  data.records.filter((r) => r.down === gauge).sort((a, b) => a.miles - b.miles);

/** Floods measured leaving a gauge. */
export const outOf = (data: Data, gauge: string) =>
  data.records.filter((r) => r.up === gauge).sort((a, b) => a.miles - b.miles);

export interface Passing {
  record: Flood;
  above: number; // miles from the spot up to the upper gauge
  below: number; // miles from the spot down to the lower gauge
}

/**
 * Records whose water runs through a spot, shortest stretch first. `share` is how
 * far down the river segment the spot is, 0 at its top.
 */
export function past(data: Data, comid: number, share: number): Passing[] {
  const out: Passing[] = [];
  for (const record of data.records) {
    const hit = record.path.find(([c]) => c === comid);
    if (!hit) continue;
    const above = hit[1] + share * hit[2];
    const below = record.miles - above;
    if (above > 0.05 && below > 0.05) out.push({ record, above, below });
  }
  return out.sort((a, b) => a.record.miles - b.record.miles || a.above - b.above);
}

/**
 * "40 min", "2 h", "3 h 15 min". Rounds up, so "this long or less" stays true.
 * Pass `single` for one recorded flood, which rounds to the nearest step.
 */
export function duration(hours: number, single = false): string {
  const minutes = hours * 60;
  const step = minutes < 180 ? 5 : minutes < 600 ? 15 : 60;
  const rounded = Math.max(5, (single ? Math.round(minutes / step) : Math.ceil((minutes - 1) / step)) * step);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}

/** When a rise that starts at `sources` at hour 0 had reached each gauge, going by quick past floods. */
export function arrivals(data: Data, sources: string[]): Map<string, number> {
  const at = new Map(sources.map((s) => [s, 0]));
  // A time measured straight from a starting gauge beats one added up from shorter stretches.
  const measured = new Set(sources);
  for (const r of data.records) {
    if (!sources.includes(r.up) || sources.includes(r.down)) continue;
    at.set(r.down, Math.min(r.quarter, at.get(r.down) ?? Infinity));
    measured.add(r.down);
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const r of data.records) {
      const from = at.get(r.up);
      if (from === undefined || measured.has(r.down)) continue;
      const hour = from + r.quarter;
      if (hour < (at.get(r.down) ?? Infinity) - 1e-9) {
        at.set(r.down, hour);
        changed = true;
      }
    }
  }
  return at;
}

/** For each river segment the water has got to: the fractions of it, from its top, that are reached. */
export function reached(data: Data, at: Map<string, number>, hour: number): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  for (const r of data.records) {
    const from = at.get(r.up);
    if (from === undefined || hour <= from) continue;
    // Every stretch ends at its lower gauge at the hour given for that gauge.
    const span = (at.get(r.down) ?? from + r.quarter) - from;
    const front = Math.min(1, (hour - from) / (span > 0 ? span : r.quarter)) * r.miles;
    for (const [comid, top, length] of r.path) {
      if (front <= top || !length) continue;
      const low = Math.max(0, -top / length);
      const high = Math.min(1, (front - top) / length);
      if (high <= low) continue;
      const old = out.get(comid);
      out.set(comid, old ? [Math.min(old[0], low), Math.max(old[1], high)] : [low, high]);
    }
  }
  return out;
}
