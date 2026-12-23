/** What past floods did between gauges (public/data/records.json). No predictions. */

export interface Gauge {
  id: string;
  name: string;
  lat: number;
  lon: number;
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
