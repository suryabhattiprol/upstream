/** The map: every stretch with measured floods, and a dot for each gauge. */
import {
  LngLatBounds, Map as MapLibreMap, Marker, NavigationControl, setWorkerUrl,
  type GeoJSONSource,
  type StyleSpecification,
} from 'maplibre-gl';
import type { FeatureCollection, LineString } from 'geojson';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { Gauge } from '../model/records.ts';
import type { State } from '../model/live.ts';

setWorkerUrl(workerUrl);

/** a and b are the part of the river segment the line covers, 0 at its top. */
export type Stretches = FeatureCollection<LineString, { comid: number; a: number; b: number }>;

// The background is part of the style, so the rivers still draw if tiles fail.
const style: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: { base: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
  layers: [
    { id: 'ground', type: 'background', paint: { 'background-color': '#e4e9e6' } },
    { id: 'water', type: 'fill', source: 'base', 'source-layer': 'water', paint: { 'fill-color': '#b4cddd' } },
    { id: 'streams', type: 'line', source: 'base', 'source-layer': 'waterway', paint: { 'line-color': '#a9c5d8', 'line-width': 1 } },
    {
      id: 'roads', type: 'line', source: 'base', 'source-layer': 'transportation',
      filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary'], true, false],
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.5, 13, 3] },
    },
    {
      id: 'places', type: 'symbol', source: 'base', 'source-layer': 'place',
      filter: ['match', ['get', 'class'], ['city', 'town', 'village'], true, false],
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 13 },
      paint: { 'text-color': '#2f434d', 'text-halo-color': '#ffffff', 'text-halo-width': 1.4 },
    },
  ],
};

export interface RiverMap {
  /** Highlight segments, fade everything else, mark the spot and bring it into view. */
  show(spot: { lon: number; lat: number }, segments: Set<number>, gauges: Set<string>): void;
  note(spot: { lon: number; lat: number }): void;
  /** Colour the gauge dots by what they read now. */
  live(states: Map<string, State>): void;
  /** Paint the river the simulated water has reached. */
  flow(reach: Map<number, [number, number]>): void;
}

export interface Picks {
  gauge(id: string): void;
  /** `km` is how far a finger or pointer can miss the line at this zoom. */
  river(lon: number, lat: number, km: number): void;
}

export function startMap(container: string, gauges: Gauge[], stretches: Stretches, picks: Picks): RiverMap {
  const all = new LngLatBounds();
  for (const g of gauges) all.extend([g.lon, g.lat]);
  const map = new MapLibreMap({
    container,
    style,
    bounds: all,
    fitBoundsOptions: { padding: 24 },
    dragRotate: false,
    pitchWithRotate: false,
    attributionControl: { compact: true },
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
  map.on('error', (event) => console.warn('map:', event.error?.message ?? event));

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let pin: Marker | undefined;
  let chosen = new Set<number>();
  let only = new Set<string>(); // gauges to show; empty for all
  let ready = false;

  let states = new Map<string, State>();
  let reach = new Map<number, [number, number]>();
  const source = (id: string) => map.getSource(id) as GeoJSONSource;
  const dots = (): FeatureCollection => ({
    type: 'FeatureCollection',
    features: gauges.map((g) => ({
      type: 'Feature', properties: { id: g.id, state: states.get(g.id) ?? 'unknown' },
      geometry: { type: 'Point', coordinates: [g.lon, g.lat] },
    })),
  });
  const water = (): FeatureCollection => ({
    type: 'FeatureCollection',
    features: stretches.features.flatMap((f) => {
      const span = reach.get(f.properties.comid);
      if (!span) return [];
      const { a, b } = f.properties;
      const line = slice(f.geometry.coordinates, (span[0] - a) / (b - a), (span[1] - a) / (b - a));
      return line.length > 1
        ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: line } }]
        : [];
    }),
  });

  const paint = () => {
    if (!ready) return;
    map.setFilter('chosen', ['in', ['get', 'comid'], ['literal', [...chosen]]]);
    map.setPaintProperty('rivers', 'line-opacity', chosen.size ? 0.25 : 1);
    map.setFilter('dots', only.size ? ['in', ['get', 'id'], ['literal', [...only]]] : null);
    source('gauges').setData(dots());
    source('water').setData(water());
  };

  map.once('styledata', () => {
    map.addSource('stretches', { type: 'geojson', data: stretches });
    map.addSource('gauges', { type: 'geojson', data: dots() });
    map.addSource('water', { type: 'geojson', data: water() });
    const round = { 'line-cap': 'round' as const, 'line-join': 'round' as const };
    map.addLayer({ id: 'rivers', type: 'line', source: 'stretches', layout: round, paint: { 'line-color': '#0b5c8a', 'line-width': 2.5 } }, 'places');
    map.addLayer({ id: 'chosen', type: 'line', source: 'stretches', layout: round, filter: ['in', ['get', 'comid'], ['literal', []]], paint: { 'line-color': '#10222b', 'line-width': 5 } }, 'places');
    map.addLayer({ id: 'halo', type: 'line', source: 'water', layout: round, paint: { 'line-color': '#e4572e', 'line-width': 16, 'line-opacity': 0.35 } }, 'places');
    map.addLayer({ id: 'water-reached', type: 'line', source: 'water', layout: round, paint: { 'line-color': '#c8320a', 'line-width': 5 } }, 'places');
    map.addLayer({
      id: 'dots', type: 'circle', source: 'gauges',
      // Steady gauges stay small so the ones that are not stand out.
      paint: {
        'circle-radius': [
          'interpolate', ['linear'], ['zoom'],
          5, ['match', ['get', 'state'], ['flood', 'high', 'rising'], 5, 2.5],
          10, ['match', ['get', 'state'], ['flood', 'high', 'rising'], 9, 6],
        ],
        'circle-color': ['match', ['get', 'state'], 'flood', '#c8320a', 'high', '#e8710a', 'rising', '#f2c200', 'unknown', '#c3ced2', '#ffffff'],
        'circle-stroke-color': '#10222b', 'circle-stroke-width': 1.25,
      },
    });
    ready = true;
    paint();
  });

  // Rivers are matched against the data itself, so a tap works even before the map has drawn.
  const choose = (point: { x: number; y: number }, lon: number, lat: number) => {
    const dot = ready && map.queryRenderedFeatures(
      [[point.x - 10, point.y - 10], [point.x + 10, point.y + 10]], { layers: ['dots'] })[0];
    if (dot) return picks.gauge(String(dot.properties.id));
    // 16 screen pixels as ground distance (tiles are 512 px).
    picks.river(lon, lat, (16 * 40075 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom()));
  };

  map.getCanvas().setAttribute('aria-label', 'Map. Arrow keys move, plus and minus zoom, Enter picks the centre.');
  map.on('click', (e) => choose(e.point, e.lngLat.lng, e.lngLat.lat));
  map.getCanvas().addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const centre = map.getCenter();
    choose(map.project(centre), centre.lng, centre.lat);
  });

  const mark = ({ lon, lat }: { lon: number; lat: number }) => {
    pin?.remove();
    const dot = document.createElement('div');
    dot.className = 'pin';
    pin = new Marker({ element: dot }).setLngLat([lon, lat]).addTo(map);
  };

  return {
    note(spot) {
      mark(spot);
      chosen = new Set();
      only = new Set();
      paint();
    },
    live(next) {
      states = next;
      paint();
    },
    flow(next) {
      reach = next;
      if (ready) source('water').setData(water());
    },
    show(spot, segments, shown) {
      mark(spot);
      chosen = segments;
      only = shown;
      paint();
      const bounds = new LngLatBounds([spot.lon, spot.lat], [spot.lon, spot.lat]);
      for (const f of stretches.features) {
        if (!segments.has(f.properties.comid)) continue;
        for (const [lon, lat] of f.geometry.coordinates) bounds.extend([lon, lat]);
      }
      map.fitBounds(bounds, { padding: 56, maxZoom: 11, duration: still.matches ? 0 : 600 });
    },
  };
}

/** The part of a line between two fractions of its length. */
export function slice(points: number[][], low: number, high: number): number[][] {
  low = Math.max(0, low);
  high = Math.min(1, high);
  if (high <= low) return [];
  const xk = Math.cos((points[0][1] * Math.PI) / 180);
  const lengths = points.slice(1).map((p, i) => Math.hypot((p[0] - points[i][0]) * xk, p[1] - points[i][1]));
  const total = lengths.reduce((x, y) => x + y, 0) || 1;
  const out: number[][] = [];
  let done = 0;
  lengths.forEach((length, i) => {
    const from = Math.max(0, (low * total - done) / (length || 1));
    const to = Math.min(1, (high * total - done) / (length || 1));
    if (to >= from) {
      for (const t of [from, to]) {
        const p = [0, 1].map((k) => points[i][k] + t * (points[i + 1][k] - points[i][k]));
        const last = out[out.length - 1];
        if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
      }
    }
    done += length;
  });
  return out;
}

export interface Hit {
  comid: number;
  share: number; // how far down the segment, 0 at its top
}

/** The point on a measured stretch closest to a position, if one is within `km`. */
export function nearest(stretches: Stretches, lon: number, lat: number, km = 2): Hit | null {
  const xk = 111.32 * Math.cos((lat * Math.PI) / 180);
  let best = km;
  let hit: Hit | null = null;
  for (const f of stretches.features) {
    const c = f.geometry.coordinates;
    const lengths = c.slice(1).map((p, i) => Math.hypot((p[0] - c[i][0]) * xk, (p[1] - c[i][1]) * 110.57));
    const total = lengths.reduce((a, b) => a + b, 0) || 1;
    let done = 0;
    for (let i = 1; i < c.length; i++) {
      const ax = (c[i - 1][0] - lon) * xk;
      const ay = (c[i - 1][1] - lat) * 110.57;
      const dx = (c[i][0] - c[i - 1][0]) * xk;
      const dy = (c[i][1] - c[i - 1][1]) * 110.57;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < best) {
        best = d;
        const { comid, a, b } = f.properties;
        hit = { comid, share: a + ((done + t * lengths[i - 1]) / total) * (b - a) };
      }
      done += lengths[i - 1];
    }
  }
  return hit;
}
