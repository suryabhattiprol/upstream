/** The map: every stretch with measured floods, and a dot for each gauge. */
import {
  LngLatBounds, Map as MapLibreMap, Marker, NavigationControl, setWorkerUrl,
  type StyleSpecification,
} from 'maplibre-gl';
import type { FeatureCollection, LineString } from 'geojson';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { Gauge } from '../model/records.ts';

setWorkerUrl(workerUrl);

export type Stretches = FeatureCollection<LineString, { comid: number }>;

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
  /** Highlight segments, mark the spot and bring both into view. */
  show(spot: { lon: number; lat: number }, segments: Set<number>): void;
  note(spot: { lon: number; lat: number }): void;
}

export interface Picks {
  gauge(id: string): void;
  segment(comid: number, lon: number, lat: number): void;
  nothing(lon: number, lat: number): void;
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
  let ready = false;

  const paint = () => {
    if (ready) map.setFilter('chosen', ['in', ['get', 'comid'], ['literal', [...chosen]]]);
  };

  map.once('styledata', () => {
    map.addSource('stretches', { type: 'geojson', data: stretches });
    map.addSource('gauges', {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: gauges.map((g) => ({
          type: 'Feature', properties: { id: g.id }, geometry: { type: 'Point', coordinates: [g.lon, g.lat] },
        })),
      },
    });
    const round = { 'line-cap': 'round' as const, 'line-join': 'round' as const };
    map.addLayer({ id: 'rivers', type: 'line', source: 'stretches', layout: round, paint: { 'line-color': '#0b5c8a', 'line-width': 2.5 } }, 'places');
    map.addLayer({ id: 'chosen', type: 'line', source: 'stretches', layout: round, filter: ['in', ['get', 'comid'], ['literal', []]], paint: { 'line-color': '#b83d02', 'line-width': 6 } }, 'places');
    // A wide invisible line, so a finger can hit a river.
    map.addLayer({ id: 'hit', type: 'line', source: 'stretches', paint: { 'line-width': 18, 'line-opacity': 0 } });
    map.addLayer({
      id: 'dots', type: 'circle', source: 'gauges',
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 3, 10, 7], 'circle-color': '#ffffff', 'circle-stroke-color': '#10222b', 'circle-stroke-width': 2 },
    });
    ready = true;
    paint();
  });

  const choose = (point: { x: number; y: number }, lon: number, lat: number) => {
    if (!ready) return;
    const near = (layer: string, r: number) =>
      map.queryRenderedFeatures([[point.x - r, point.y - r], [point.x + r, point.y + r]], { layers: [layer] })[0];
    const dot = near('dots', 10);
    if (dot) return picks.gauge(String(dot.properties.id));
    const line = near('hit', 4);
    if (line) return picks.segment(Number(line.properties.comid), lon, lat);
    picks.nothing(lon, lat);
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
    note: mark,
    show(spot, segments) {
      mark(spot);
      chosen = segments;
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

/** The measured segment closest to a point, if one is within about 2 km. */
export function nearest(stretches: Stretches, lon: number, lat: number): number | null {
  const xk = 111.32 * Math.cos((lat * Math.PI) / 180);
  let best = 2;
  let hit: number | null = null;
  for (const f of stretches.features) {
    const c = f.geometry.coordinates;
    for (let i = 1; i < c.length; i++) {
      const ax = (c[i - 1][0] - lon) * xk;
      const ay = (c[i - 1][1] - lat) * 110.57;
      const dx = (c[i][0] - c[i - 1][0]) * xk;
      const dy = (c[i][1] - c[i - 1][1]) * 110.57;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < best) {
        best = d;
        hit = f.properties.comid;
      }
    }
  }
  return hit;
}
