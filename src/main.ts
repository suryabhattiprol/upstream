import '@fontsource/overpass/latin-400.css';
import '@fontsource/overpass/latin-600.css';
import '@fontsource/overpass/latin-800.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { duration, into, loadData, outOf, past, type Data, type Flood, type Gauge } from './model/records.ts';
import { nearest, startMap, type RiverMap, type Stretches } from './map/map.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const answer = $('answer');
const status = $('status');

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

const miles = (m: number) => `${m < 10 ? m.toFixed(1) : Math.round(m)} mi`;

/** One stretch: the fastest flood and the middle one, on a marked post. */
function row(record: Flood, title: string, detail: string): HTMLLIElement {
  const item = el('li');
  const fast = el('p', '', 'fast');
  fast.append(el('strong', duration(record.fast)), el('span', 'fastest'));
  const rest = el('div', '', 'rest');
  rest.append(
    el('p', title, 'from'),
    el('p', detail, 'detail'),
    el('p', `Half the floods took under ${duration(record.mid)}.`, 'detail'),
  );
  const count = `${record.floods} floods, ${record.first} to ${record.last}`;
  rest.append(el('p', record.july2025 === null ? count : `${count}. July 4, 2025: ${duration(record.july2025)}`, 'detail'));
  item.append(fast, rest);
  return item;
}

function list(items: HTMLLIElement[], label: string) {
  const node = el('ol', '', 'staff');
  node.setAttribute('aria-label', label);
  node.append(...items);
  return node;
}

/** What rain between the two gauges has done, which no upstream gauge can show. */
function nearRain(r: Flood) {
  return el('p', r.early
    ? `Do not count on that long. In ${r.early} of ${r.arrived} floods the river here rose sooner, from rain nearer by.`
    : 'Rain close to you can arrive much sooner than this.', 'near');
}

function headline(lead: string, hours: number) {
  const node = el('p', '', 'headline');
  node.append(el('span', lead), el('strong', duration(hours)));
  return node;
}

function gaugeAnswer(data: Data, gauge: Gauge): { nodes: Node[]; shown: Flood[] } {
  const name = new Map(data.gauges.map((g) => [g.id, g.name]));
  const arriving = into(data, gauge.id);
  const title = el('h2', gauge.name);
  if (arriving.length) {
    const first = arriving.reduce((a, b) => (b.fast < a.fast ? b : a));
    return {
      shown: arriving,
      nodes: [
        title,
        headline(`The fastest flood from ${name.get(first.up)}, ${miles(first.miles)} upriver, reached here in`, first.fast),
        nearRain(first),
        list(arriving.map((r) => row(r, `From ${name.get(r.up)}`, `${miles(r.miles)} upriver`)),
          'Past floods arriving here, nearest upstream gauge first'),
      ],
    };
  }
  const leaving = outOf(data, gauge.id);
  return {
    shown: leaving,
    nodes: [
      title,
      el('p', 'Nothing upstream of this gauge has a flood record, so there is no time to give for water arriving here.', 'near'),
      el('p', 'From here, floods went on to:'),
      list(leaving.map((r) => row(r, name.get(r.down)!, `${miles(r.miles)} downriver`)),
        'Past floods leaving here, nearest first'),
    ],
  };
}

function spotAnswer(data: Data, comid: number): { nodes: Node[]; shown: Flood[] } | null {
  const name = new Map(data.gauges.map((g) => [g.id, g.name]));
  const hits = past(data, comid).slice(0, 6);
  if (!hits.length) return null;
  const { record, above, below } = hits[0];
  return {
    shown: hits.map((h) => h.record),
    nodes: [
      el('h2', 'Your spot'),
      headline(`The fastest flood from ${name.get(record.up)}, ${miles(above)} above you, got ${miles(below)} past you in`, record.fast),
      el('p', 'So it passed your spot sooner than that.'),
      nearRain(record),
      list(hits.map((h) => row(h.record, `${name.get(h.record.up)} to ${name.get(h.record.down)}`,
        `Starts ${miles(h.above)} above you, ends ${miles(h.below)} below`)),
        'Past floods that ran through your spot, shortest stretch first'),
    ],
  };
}

async function start() {
  let data: Data;
  let stretches: Stretches;
  try {
    [data, stretches] = await Promise.all([
      loadData(),
      fetch(`${import.meta.env.BASE_URL}data/stretches.geojson`).then((r) => {
        if (!r.ok) throw new Error(`stretches: ${r.status}`);
        return r.json();
      }),
    ]);
  } catch (error) {
    console.warn(error);
    status.textContent = 'The flood records did not load. Reload the page to try again.';
    return;
  }

  const byName = new Map(data.gauges.map((g) => [g.name, g]));
  const byId = new Map(data.gauges.map((g) => [g.id, g]));
  $('places').append(...[...byName.keys()].sort().map((n) => new Option(n)));
  let map: RiverMap | null = null;

  const render = (result: { nodes: Node[]; shown: Flood[] }, spot: { lon: number; lat: number }) => {
    status.textContent = '';
    answer.replaceChildren(...result.nodes);
    map?.show(spot, new Set(result.shown.flatMap((r) => r.path.map(([c]) => c))));
    reveal();
  };
  // On a narrow screen the answer sits under the map, so bring it into view.
  const reveal = () => {
    if (matchMedia('(max-width: 55.99rem)').matches) answer.scrollIntoView({ block: 'start' });
  };
  const chooseGauge = (gauge: Gauge) => render(gaugeAnswer(data, gauge), gauge);
  const none = (lon: number, lat: number) => {
    map?.note({ lon, lat });
    status.textContent = '';
    answer.replaceChildren(
      el('h2', 'No flood record here'),
      el('p', 'No two gauges have measured floods running past that spot, so there is no time to give. Pick a blue stretch of river.', 'empty'),
    );
    reveal();
  };
  const chooseSegment = (comid: number, lon: number, lat: number) => {
    const result = spotAnswer(data, comid);
    if (result) render(result, { lon, lat });
    else none(lon, lat);
  };

  try {
    map = startMap('map', data.gauges, stretches, {
      gauge: (id) => chooseGauge(byId.get(id)!),
      segment: chooseSegment,
      nothing: none,
    });
  } catch (error) {
    console.warn(error);
    $('maphelp').textContent = 'The map needs WebGL, which is off in this browser. Search still works.';
  }

  $('search').addEventListener('submit', (event) => {
    event.preventDefault();
    const typed = $<HTMLInputElement>('place').value;
    const words = typed.toLowerCase().split(/\s+/).filter((w) => w && w !== 'at' && w !== 'the');
    const matches = words.length
      ? data.gauges.filter((g) => words.every((w) => g.name.toLowerCase().includes(w)))
      : [];
    // Of several matches, prefer the one with the most upstream records.
    const hit = byName.get(typed) ?? matches.sort((a, b) => into(data, b.id).length - into(data, a.id).length)[0];
    if (!hit) {
      status.textContent = 'No gauge with flood records matches that. Try a river name, or tap the map.';
      return;
    }
    chooseGauge(hit);
    answer.focus();
  });

  $('locate').addEventListener('click', () => {
    status.textContent = 'Waiting for your location.';
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        // Matched on this device. The position is not sent anywhere.
        const comid = nearest(stretches, coords.longitude, coords.latitude);
        if (comid === null) none(coords.longitude, coords.latitude);
        else chooseSegment(comid, coords.longitude, coords.latitude);
        answer.focus();
      },
      () => (status.textContent = 'Location is not available. Search or tap the map instead.'),
      { timeout: 10_000 },
    );
  });
}

void start();
