/** What the gauges and the National Weather Service report right now. Nothing here is forecast by us. */
import type { Gauge } from './records.ts';

const USGS = 'https://api.waterdata.usgs.gov/ogcapi/v0/collections/continuous/items';
const NWS = 'https://api.weather.gov/alerts/active';

/** Worst first. 'unknown' means no reading we can trust, never "fine". */
export type State = 'flood' | 'high' | 'rising' | 'unknown' | 'steady';

export interface Reading {
  state: State;
  feet: number | null;
  time: number | null; // ms
}

const UNKNOWN: Reading = { state: 'unknown', feet: null, time: null };

type Series = [number, number][]; // [ms, value], oldest first

/** `now` is passed in so that old readings can be told from current ones. */
export function judge(gauge: Gauge, stage: Series, flow: Series, now: number): Reading {
  const fresh = (s: Series) => (s.length && now - s[s.length - 1][0] < 3 * 3600_000 ? s[s.length - 1] : null);
  const h = fresh(stage);
  const q = fresh(flow);
  if (!h && !q) return UNKNOWN;
  // The reading about three hours before the latest one.
  const before = (s: Series, latest: [number, number]) => s.find(([t]) => t >= latest[0] - 3.1 * 3600_000)?.[1];
  const h0 = h && before(stage, h);
  const q0 = q && before(flow, q);
  const rising = (h && h0 !== undefined && h0 !== null && h[1] - h0 >= 0.5) ||
    (q && q0 !== undefined && q0 !== null && q[1] - q0 >= 100 && q[1] >= 1.5 * q0);
  const state: State =
    h && gauge.flood !== undefined && h[1] >= gauge.flood ? 'flood'
      : (h && gauge.action !== undefined && h[1] >= gauge.action) || (q && q[1] >= gauge.high) ? 'high'
        : rising ? 'rising' : 'steady';
  return { state, feet: h ? h[1] : null, time: (h ?? q)![0] };
}

async function json(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000), cache: 'no-store' });
  if (!response.ok) throw new Error(`${response.status}`);
  return response.json();
}

interface Point {
  properties: { monitoring_location_id: string; parameter_code: string; time_series_id: string; time: string; value: string | null };
}

/** Sorts raw values into one height and one flow series per gauge, newest sensor first. */
export function series(points: Point[]): Map<string, { stage: Series; flow: Series }> {
  // A gauge can have two sensors for one measure, so keep them apart before choosing.
  const sensors = new Map<string, Series>();
  for (const { properties: p } of points) {
    if (p.value === null || !(Number(p.value) > -999_000)) continue;
    const key = `${p.monitoring_location_id.replace('USGS-', '')}|${p.parameter_code}|${p.time_series_id}`;
    let values = sensors.get(key);
    if (!values) sensors.set(key, (values = []));
    values.push([Date.parse(p.time), Number(p.value)]);
  }
  const out = new Map<string, { stage: Series; flow: Series }>();
  for (const [key, values] of sensors) {
    values.sort((a, b) => a[0] - b[0]);
    const [id, code] = key.split('|');
    const entry = out.get(id) ?? { stage: [], flow: [] };
    out.set(id, entry);
    const kind = code === '00065' ? 'stage' : 'flow';
    const last = (v: Series) => (v.length ? v[v.length - 1][0] : 0);
    if (last(values) > last(entry[kind]) || (last(values) === last(entry[kind]) && values.length > entry[kind].length)) {
      entry[kind] = values;
    }
  }
  return out;
}

/** Latest readings for each gauge. If the request fails, every gauge reads 'unknown'. */
export async function readGauges(gauges: Gauge[]): Promise<Map<string, Reading>> {
  let found = new Map<string, { stage: Series; flow: Series }>();
  try {
    const ids = gauges.map((g) => `USGS-${g.id}`).join(',');
    let url: string | undefined =
      `${USGS}?f=json&skipGeometry=true&limit=10000&time=PT4H&parameter_code=00060,00065&monitoring_location_id=${ids}`;
    const points: Point[] = [];
    // A long answer comes in pages. Half an answer could hide the newest reading, so take them all.
    for (let page = 0; url && page < 5; page++) {
      const body: { features: Point[]; links?: { rel: string; href: string }[] } = await json(url);
      points.push(...body.features);
      url = body.links?.find((l) => l.rel === 'next')?.href;
    }
    if (url) throw new Error('too many pages of readings');
    found = series(points);
  } catch (error) {
    console.warn('gauge readings:', error);
  }
  const now = Date.now();
  return new Map(gauges.map((g) => {
    const s = found.get(g.id);
    return [g.id, s ? judge(g, s.stage, s.flow, now) : UNKNOWN];
  }));
}

export interface Alert {
  event: string;
  headline: string;
}

/** Flood alerts covering a point, or null when they could not be checked. */
export async function floodAlerts(lat: number, lon: number): Promise<Alert[] | null> {
  try {
    const body = await json(`${NWS}?point=${lat.toFixed(3)},${lon.toFixed(3)}`);
    return body.features
      .map((f: { properties: Alert }) => ({ event: f.properties.event, headline: f.properties.headline }))
      .filter((a: Alert) => /flood/i.test(a.event));
  } catch (error) {
    console.warn('alerts:', error);
    return null;
  }
}
