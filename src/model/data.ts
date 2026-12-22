/** Loads the files stored with the site. Nothing here calls an outside service. */
import { SpeedTable, type Flowline, type Geometry } from './travel.ts';

export type DemoKey = 'hunt' | 'kerrville' | 'comfort';

export interface Gauge {
  key: DemoKey;
  name: string;
  lon: number;
  lat: number;
  comid: number;
  reach_fraction_below_gauge: number;
  series_label: string;
  usgs_peak_cdt: string;
  paper_peak_cdt: string;
  series: [string, number, string | null, string | null][];
}

export interface Rain {
  scale_mm: number;
  ny: number;
  nx: number;
  lat0: number;
  lon0: number;
  step_deg: number;
  frames: { end_cdt: string }[];
  values: Uint16Array;
}

async function fetchOk(path: string): Promise<Response> {
  const response = await fetch(`${import.meta.env.BASE_URL}data/${path}`);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response;
}

/** Run a loader once, and again only if it failed. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let promise: Promise<T> | undefined;
  return () =>
    (promise ??= load().catch((error) => {
      promise = undefined;
      throw error;
    }));
}

export const loadTable = once(async () =>
  new SpeedTable(await (await fetchOk('velocity_vpu12.bin')).arrayBuffer()));

export const loadGauges = once(async () =>
  (await (await fetchOk('gauges.json')).json()).gauges as Gauge[]);

export const loadRain = once(async (): Promise<Rain> => {
  const meta = await (await fetchOk('mrms_hunt.json')).json();
  const values = new Uint16Array(await (await fetchOk('mrms_hunt.bin')).arrayBuffer());
  return { ...meta, values };
});

export interface Basin {
  lines: Flowline[];
  polygon: Geometry;
}

const demos = new Map<DemoKey, () => Promise<Basin>>();

export function loadDemo(key: DemoKey): Promise<Basin> {
  let loader = demos.get(key);
  if (!loader) {
    loader = once(async () => {
      const [lines, basin] = await Promise.all(
        ['flowlines', 'basin'].map(async (kind) => (await fetchOk(`${key}_${kind}.geojson`)).json()),
      );
      return {
        lines: lines.features.map((f: any) => ({ comid: f.properties.comid, coords: f.geometry.coordinates })),
        polygon: basin.features[0].geometry,
      };
    });
    demos.set(key, loader);
  }
  return loader();
}
