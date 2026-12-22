import './fonts.ts';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { createMap } from './map/basemap.ts';
import { startExplore } from './map/explore.ts';
import { startReplay } from './replay/replay.ts';

try {
  const map = createMap('mapcanvas');
  startExplore(map);
  // For checking clicks at known coordinates during development only.
  if (import.meta.env.DEV) Object.assign(window, { upstreamMap: map });
} catch (error) {
  console.warn(error);
  document.getElementById('readout')!.textContent =
    'The map could not start: this browser has WebGL turned off. The test results below still work.';
}

startReplay();
