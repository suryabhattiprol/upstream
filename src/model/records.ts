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
  /** [river segment, miles from the upper gauge to where the segment starts] */
  path: [number, number][];
  fast: number; // hours
  mid: number;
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

/** Records whose water runs through a river segment, shortest stretch first. */
export function past(data: Data, comid: number): Passing[] {
  const out: Passing[] = [];
  for (const record of data.records) {
    const hit = record.path.find(([c]) => c === comid);
    if (hit) out.push({ record, above: hit[1], below: Math.max(0, record.miles - hit[1]) });
  }
  return out.sort((a, b) => a.record.miles - b.record.miles || a.above - b.above);
}

/** "40 min", "2 h", "3 h 15 min". */
export function duration(hours: number): string {
  const minutes = hours * 60;
  const step = minutes < 180 ? 5 : minutes < 600 ? 15 : 60;
  const rounded = Math.max(5, Math.round(minutes / step) * step);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}
