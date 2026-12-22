/** Live lookups against the USGS Network Linked Data Index. */
import type { Flowline, Geometry } from '../model/travel.ts';

const ROOT = 'https://api.water.usgs.gov/nldi/linked-data/comid';
const TIMEOUT_MS = 15_000;

async function get(url: string, signal: AbortSignal, notFound?: null): Promise<any> {
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
  if (response.status === 404 && notFound !== undefined) return notFound;
  if (response.status === 429) throw new Error('USGS is limiting requests right now (429).');
  if (!response.ok) throw new Error(`USGS answered with an error (${response.status}).`);
  return response.json();
}

/** The river reach whose own catchment holds the point, or null. */
export async function reachAt(lon: number, lat: number, signal: AbortSignal): Promise<number | null> {
  const point = encodeURIComponent(`POINT(${lon.toFixed(5)} ${lat.toFixed(5)})`);
  // NLDI answers 404 where no catchment holds the point, such as open sea.
  const body = await get(`${ROOT}/position?coords=${point}`, signal, null);
  const properties = body?.features?.[0]?.properties;
  return properties ? Number(properties.comid ?? properties.identifier) : null;
}

export async function upstreamLines(comid: number, signal: AbortSignal): Promise<Flowline[]> {
  const body = await get(`${ROOT}/${comid}/navigation/UT/flowlines?distance=500`, signal);
  return body.features.map((f: any) => ({ comid: Number(f.properties.nhdplus_comid), coords: f.geometry.coordinates }));
}

export async function basinOf(comid: number, signal: AbortSignal): Promise<Geometry> {
  const body = await get(`${ROOT}/${comid}/basin`, signal);
  const geometry = body.features?.[0]?.geometry;
  if (!geometry) throw new Error('USGS returned no basin outline for this river segment.');
  return geometry;
}
