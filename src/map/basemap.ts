/**
 * A quiet topographic style. The background is part of the style, so the basin
 * layers still draw if the tile host is unreachable.
 */
import { Map as MapLibreMap, NavigationControl, ScaleControl, setWorkerUrl, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

setWorkerUrl(workerUrl);

const style: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    base: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
  },
  layers: [
    { id: 'paper', type: 'background', paint: { 'background-color': '#eef2ed' } },
    {
      id: 'wood', type: 'fill', source: 'base', 'source-layer': 'landcover',
      filter: ['==', ['get', 'class'], 'wood'], paint: { 'fill-color': '#e0e9dc' },
    },
    { id: 'water', type: 'fill', source: 'base', 'source-layer': 'water', paint: { 'fill-color': '#a9c6de' } },
    {
      id: 'streams', type: 'line', source: 'base', 'source-layer': 'waterway',
      paint: { 'line-color': '#8fb3d1', 'line-width': 1 },
    },
    {
      id: 'roads', type: 'line', source: 'base', 'source-layer': 'transportation',
      filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary'], true, false],
      paint: { 'line-color': '#c4b7a6', 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.5, 13, 2.5] },
    },
    {
      id: 'places', type: 'symbol', source: 'base', 'source-layer': 'place',
      filter: ['match', ['get', 'class'], ['city', 'town', 'village'], true, false],
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 12 },
      paint: { 'text-color': '#3d4a53', 'text-halo-color': '#ffffff', 'text-halo-width': 1.4 },
    },
  ],
};

export function createMap(container: string): MapLibreMap {
  const map = new MapLibreMap({
    container,
    style,
    center: [-99.3, 30.02],
    zoom: 9.2,
    dragRotate: false,
    pitchWithRotate: false,
    cooperativeGestures: true,
    attributionControl: { compact: true },
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
  map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');
  // A missing tile or label font must not stop the page: note it and carry on.
  map.on('error', (event) => console.warn('map:', event.error?.message ?? event));
  return map;
}
