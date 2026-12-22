/** The main interaction: choose a point, see its basin coloured by travel time. */
import { LngLatBounds, Marker, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import { loadDemo, loadGauges, loadTable, type DemoKey, type Gauge } from '../model/data.ts';
import {
  GRID, basinCells, cellHours, drains, summarize,
  type Cell, type Flowline, type Geometry, type Outlet,
} from '../model/travel.ts';
import { BANDS, bandOf } from './bands.ts';
import { basinOf, reachAt, upstreamLines } from './nldi.ts';

/** Larger networks than this are too heavy to fetch and draw in a browser. */
const MAX_REACHES = 1500;

interface View {
  title: string;
  target: string; // what the times are measured to
  source: string;
  lines: Flowline[];
  polygon: Geometry;
  outlet: Outlet;
  point: [number, number];
  cells: Cell[];
  hours: number[];
}

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
};

/**
 * Squares below the point on its own river segment are counted as 0 h by the
 * model (see METHOD.md), so 0 is not shown as an arrival time.
 */
function hoverText(hours: number, target: string): string {
  if (hours === 0) return `Beside or just below ${target}: not timed`;
  const time = hours < 0.1 ? 'Under 0.1 h' : `${hours.toFixed(1)} h`;
  return `${time} from here to ${target} (modelled)`;
}

export async function startExplore(map: MapLibreMap): Promise<void> {
  const readout = document.getElementById('readout')!;
  const status = document.getElementById('status')!;
  const tip = document.getElementById('tip')!;
  const picks = [...document.querySelectorAll<HTMLButtonElement>('button[data-demo]')];

  let request = 0;
  let abort = new AbortController();
  let pin: Marker | undefined;
  let current: View | undefined;

  const say = (message: string, actions: [string, () => void][] = []) => {
    status.hidden = !message;
    status.replaceChildren(element('p', message));
    for (const [label, run] of actions) {
      const button = element('button', label);
      button.type = 'button';
      button.addEventListener('click', run);
      status.append(button);
    }
  };

  // Style 'load' waits for tiles, so do not depend on the tile host here.
  // Listen for gauge buttons at once: a press before the map is ready waits.
  const loaded = new Promise<void>((resolve) => map.once('styledata', () => resolve()));
  let early: DemoKey = 'hunt';
  let ready = false;
  for (const button of picks) {
    button.addEventListener('click', () => {
      const key = button.dataset.demo as DemoKey;
      if (ready) showDemo(key);
      else {
        early = key;
        press(key);
      }
    });
  }
  await loaded;

  const empty = { type: 'FeatureCollection' as const, features: [] };
  map.addSource('cells', { type: 'geojson', data: empty });
  map.addSource('rivers', { type: 'geojson', data: empty });
  map.addSource('outline', { type: 'geojson', data: empty });
  map.addLayer({
    id: 'cells', type: 'fill', source: 'cells',
    paint: {
      'fill-color': ['match', ['get', 'band'], ...BANDS.flatMap((b, i) => [i, b.colour]), '#999999'] as any,
      'fill-opacity': 0.85,
      'fill-antialias': false,
    },
  }, 'places');
  map.addLayer({
    id: 'rivers', type: 'line', source: 'rivers',
    paint: { 'line-color': '#ffffff', 'line-opacity': 0.85, 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.4, 12, 1.6] },
  }, 'places');
  map.addLayer({
    id: 'outline', type: 'line', source: 'outline',
    paint: { 'line-color': '#14222e', 'line-width': 1.8 },
  }, 'places');

  const setData = (id: string, features: any[]) =>
    (map.getSource(id) as GeoJSONSource).setData({ type: 'FeatureCollection', features });

  function draw(view: View) {
    const half = GRID.step / 2;
    setData('cells', view.cells.map((cell, i) => ({
      type: 'Feature',
      properties: { band: bandOf(view.hours[i]), hours: view.hours[i] },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [cell.lon - half, cell.lat - half], [cell.lon + half, cell.lat - half],
          [cell.lon + half, cell.lat + half], [cell.lon - half, cell.lat + half],
          [cell.lon - half, cell.lat - half],
        ]],
      },
    })));
    setData('rivers', view.lines.map((line) => ({
      type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line.coords },
    })));
    setData('outline', [{ type: 'Feature', properties: {}, geometry: view.polygon }]);

    pin?.remove();
    const dot = element('div', '', 'pin');
    dot.title = view.target;
    pin = new Marker({ element: dot }).setLngLat(view.point).addTo(map);

    const bounds = new LngLatBounds();
    for (const cell of view.cells) bounds.extend([cell.lon, cell.lat]);
    bounds.extend(view.point);
    map.fitBounds(bounds, { padding: { top: 36, bottom: 60, left: 36, right: 56 }, duration: current ? 600 : 0, maxZoom: 12 });
    current = view;
    report(view);
  }

  function report(view: View) {
    const times = summarize(view.hours);
    const total = view.cells.reduce((sum, cell) => sum + cell.area, 0);
    const shares = BANDS.map(() => 0);
    view.cells.forEach((cell, i) => (shares[bandOf(view.hours[i])] += cell.area / total));

    const title = element('h2', view.title);
    const headline = element('p', '', 'headline');
    headline.append(
      'The model puts half of this basin within ', element('strong', `${times.median.toFixed(1)} h`),
      ` of ${view.target}, and the farthest ground `, element('strong', `${times.slowest.toFixed(1)} h`), ' away.',
    );
    const { slowLow, slowHigh } = readout.dataset;
    const caveat = element('p',
      'Modelled, not measured, and not time you can count on. In the one test real water travelled faster ' +
      `than this: modelled river travel times were ${slowLow} to ${slowHigh}% too long.`,
      'caveat');

    const table = element('table', '', 'bands');
    table.append(element('caption', 'Share of the basin by modelled travel time'));
    const body = table.createTBody();
    BANDS.forEach((band, i) => {
      const row = body.insertRow();
      const label = element('th', band.label);
      label.scope = 'row';
      const swatch = element('i');
      swatch.style.background = band.colour;
      label.prepend(swatch);
      row.append(label);
      const bar = element('span', '', 'bar');
      bar.style.width = `${shares[i] * 100}%`;
      bar.style.background = band.colour;
      row.insertCell().append(bar);
      const percent = shares[i] === 0 ? '0%' : shares[i] < 0.01 ? '<1%' : `${Math.round(shares[i] * 100)}%`;
      row.insertCell().textContent = percent;
    });

    const facts = element('p',
      `About ${Math.round(total / 1e6).toLocaleString('en-US')} km² upstream. ${view.source}`, 'facts');
    const hint = element('p', 'Point at a coloured square to read its time. Click to move the point there.', 'facts');
    readout.replaceChildren(title, headline, caveat, table, facts, hint);
  }

  function begin() {
    abort.abort();
    abort = new AbortController();
    say('');
    return ++request;
  }

  const press = (key: string) =>
    picks.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.demo === key)));

  async function showDemo(key: DemoKey) {
    const mine = begin();
    press(key);
    const started = performance.now();
    try {
      const [table, gauges, basin] = await Promise.all([loadTable(), loadGauges(), loadDemo(key)]);
      if (mine !== request) return;
      const gauge = gauges.find((g) => g.key === key)!;
      const outlet = { comid: gauge.comid, shareBelow: gauge.reach_fraction_below_gauge, lat: gauge.lat };
      const cells = basinCells(table, basin.lines, basin.polygon, outlet);
      draw({
        title: gauge.name,
        target: `the ${key[0].toUpperCase()}${key.slice(1)} gauge`,
        source: 'Stored with the site, so it works without any outside service.',
        ...basin, outlet, cells,
        point: [gauge.lon, gauge.lat],
        hours: cellHours(table, 'rule', cells, outlet),
      });
      readout.dataset.ms = String(Math.round(performance.now() - started));
    } catch (error) {
      console.warn(error);
      if (mine !== request) return;
      say('The stored basin files did not load.', [['Try again', () => showDemo(key)]]);
    }
  }

  async function showPoint(lon: number, lat: number) {
    const mine = begin();
    const signal = abort.signal;
    const stale = () => mine !== request;
    const demo: [string, () => void] = ['Show the Hunt demo', () => showDemo('hunt')];
    const refuse = (message: string) => {
      if (!stale()) say(message, [demo]);
    };
    try {
      say('Finding the river segment under your click.');
      const [table, comid] = await Promise.all([loadTable(), reachAt(lon, lat, signal)]);
      if (stale()) return;
      if (comid === null) return refuse('USGS has no river catchment at that spot, for example open water or outside the United States. Click on land near a creek.');
      if (!table.has(comid)) {
        return refuse('That spot is outside the Texas Gulf river basins, the only region this site has speeds for.');
      }
      if (table.upstreamCount(comid, MAX_REACHES) > MAX_REACHES) {
        return refuse(
          `That river is too big to draw here: more than ${MAX_REACHES.toLocaleString('en-US')} river segments ` +
          'drain into it, too many to load in a browser. Click a creek or a smaller river instead.');
      }
      say('Loading the river network upstream from USGS.');
      const [lines, polygon] = await Promise.all([upstreamLines(comid, signal), basinOf(comid, signal)]);
      if (stale()) return;
      const own = lines.find((line) => line.comid === comid);
      if (!own) return refuse('USGS returned no river line for that segment.');
      const point = own.coords[own.coords.length - 1] as [number, number];
      const outlet = { comid, shareBelow: 0, lat: point[1] };
      const inside = lines.filter((line) => table.has(line.comid) && drains(table, line.comid, comid));
      const cells = basinCells(table, inside, polygon, outlet);
      if (!cells.length) return refuse('That basin is smaller than one rain square (about 1 km). Click farther downstream.');
      say('');
      press('');
      draw({
        title: 'Your point',
        target: 'the lower end of the river segment you clicked',
        source: 'Loaded live from the USGS river network.',
        lines: inside, polygon, outlet, cells, point,
        hours: cellHours(table, 'rule', cells, outlet),
      });
    } catch (error) {
      console.warn(error);
      if (stale()) return;
      const name = (error as Error).name;
      const reason = name === 'TimeoutError' ? 'USGS took too long to answer.'
        : error instanceof TypeError ? 'The USGS river service could not be reached.'
        : (error as Error).message;
      say(`${reason} The three gauge basins still work.`, [['Try again', () => showPoint(lon, lat)], demo]);
    }
  }

  ready = true;
  map.getCanvas().style.cursor = 'crosshair';
  map.on('click', (event) => showPoint(event.lngLat.lng, event.lngLat.lat));
  map.on('mousemove', (event) => {
    const hit = current && map.queryRenderedFeatures(event.point, { layers: ['cells'] })[0];
    tip.hidden = !hit;
    if (!hit) return;
    tip.textContent = hoverText(Number(hit.properties.hours), current!.target);
    const width = map.getContainer().clientWidth;
    tip.style.left = `${Math.max(4, Math.min(event.point.x + 12, width - tip.offsetWidth - 4))}px`;
    tip.style.top = `${Math.max(4, event.point.y - 40)}px`;
  });
  map.getCanvas().addEventListener('mouseleave', () => (tip.hidden = true));

  showDemo(early);
  loadGauges().then((gauges: Gauge[]) => {
    for (const gauge of gauges) {
      const label = element('button', gauge.key[0].toUpperCase() + gauge.key.slice(1), 'gauge');
      label.type = 'button';
      label.setAttribute('aria-label', `Show the ${gauge.name} basin`);
      label.addEventListener('click', (event) => {
        event.stopPropagation();
        showDemo(gauge.key);
      });
      new Marker({ element: label, anchor: 'top', offset: [0, 8] }).setLngLat([gauge.lon, gauge.lat]).addTo(map);
    }
  }).catch((error) => console.warn(error));
}
