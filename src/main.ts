import '@fontsource/overpass/latin-400.css';
import '@fontsource/overpass/latin-600.css';
import '@fontsource/overpass/latin-800.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { duration, into, loadData, outOf, past, type Data, type Flood, type Gauge } from './model/records.ts';
import { nearest, startMap, type Hit, type RiverMap, type Stretches } from './map/map.ts';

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

const floods = (r: Flood) => {
  const count = `${r.floods} floods, ${r.first} to ${r.last}.`;
  return r.july2025 === null ? count : `${count} July 4, 2025 took ${duration(r.july2025, true)}.`;
};
/** A quickest time under half the 1-in-4 time is more likely local rain than river water. */
const halfText = (r: Flood) => {
  const half = `Half took ${duration(r.half)} or less.`;
  return r.quickest >= r.quarter / 2 ? `${half} The quickest took ${duration(r.quickest, true)}.` : half;
};

/** One stretch: the quicker floods and the middle one, on a marked post. */
function row(record: Flood, title: string, detail: string): HTMLLIElement {
  const item = el('li');
  const time = el('p', '', 'time');
  time.append(el('strong', duration(record.quarter)), el('span', '1 flood in 4'));
  const rest = el('div');
  rest.append(
    el('p', title, 'from'),
    el('p', detail, 'detail'),
    el('p', halfText(record), 'detail'),
    el('p', floods(record), 'detail'),
  );
  item.append(time, rest);
  return item;
}

function list(items: HTMLLIElement[], label: string) {
  const node = el('ol', '', 'staff');
  node.setAttribute('aria-label', label);
  node.append(...items);
  return node;
}

/** What the lower gauge has done that no upper gauge could show. */
function nearRain(r: Flood, place: string) {
  return el('p', r.early
    ? `Do not count on that long. In ${r.early} of ${r.arrived} floods, ${place} rose sooner than the quickest flood ` +
      'from upstream arrived, often from rain closer in.'
    : 'Rain close to you can arrive much sooner than this.', 'near');
}

function headline(lead: string, hours: number) {
  const node = el('p', '', 'headline');
  node.append(el('span', lead), el('strong', duration(hours)));
  return node;
}

/** One stretch needs no list: the headline already says which. */
function stretchList(shown: Flood[], items: () => HTMLLIElement[], label: string): Node {
  return shown.length === 1
    ? el('p', `${halfText(shown[0])} ${floods(shown[0])}`, 'proof')
    : list(items(), label);
}

function gaugeAnswer(data: Data, gauge: Gauge): { nodes: Node[]; shown: Flood[] } {
  const name = new Map(data.gauges.map((g) => [g.id, g.name]));
  const arriving = into(data, gauge.id);
  const title = el('h2', gauge.name);
  if (arriving.length) {
    const first = arriving.reduce((a, b) => (b.quarter < a.quarter ? b : a));
    return {
      shown: arriving,
      nodes: [
        title,
        headline(`1 flood in 4 from ${name.get(first.up)}, ${miles(first.miles)} upriver, got here within`, first.quarter),
        nearRain(first, 'the river here'),
        stretchList(arriving, () => arriving.map((r) => row(r, `From ${name.get(r.up)}`, `${miles(r.miles)} upriver`)),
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

function spotAnswer(data: Data, hit: Hit): { nodes: Node[]; shown: Flood[] } | null {
  const name = new Map(data.gauges.map((g) => [g.id, g.name]));
  const hits = past(data, hit.comid, hit.share).slice(0, 6);
  if (!hits.length) return null;
  const { record, above, below } = hits[0];
  const shown = hits.map((h) => h.record);
  return {
    shown,
    nodes: [
      el('h2', 'Your spot'),
      headline(`1 flood in 4 from ${name.get(record.up)}, ${miles(above)} above you, got ${miles(below)} past you within`, record.quarter),
      el('p', 'So those passed your spot sooner than that.'),
      nearRain(record, `the river at the ${name.get(record.down)} gauge, below you,`),
      stretchList(shown, () => hits.map((h) => row(h.record, `${name.get(h.record.up)} to ${name.get(h.record.down)}`,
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
  const chooseSpot = (lon: number, lat: number, km = 2) => {
    const hit = nearest(stretches, lon, lat, km);
    const result = hit && spotAnswer(data, hit);
    if (result) render(result, { lon, lat });
    else none(lon, lat);
  };

  try {
    map = startMap('map', data.gauges, stretches, {
      gauge: (id) => chooseGauge(byId.get(id)!),
      river: chooseSpot,
    });
  } catch (error) {
    console.warn(error);
    $('maphelp').textContent = 'The map needs WebGL, which is off in this browser. Search still works.';
  }

  const words = (text: string) =>
    text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && w !== 'at' && w !== 'the');

  $('search').addEventListener('submit', (event) => {
    event.preventDefault();
    const typed = $<HTMLInputElement>('place').value;
    const wanted = words(typed);
    const exact = byName.get(typed);
    const matches = exact ? [exact] : wanted.length
      ? data.gauges.filter((g) => wanted.every((w) => words(g.name).some((n) => n.startsWith(w))))
      : [];
    status.textContent = '';
    if (matches.length === 1) {
      chooseGauge(matches[0]);
    } else if (matches.length) {
      // Several gauges fit: let the person say which, rather than guess.
      const choices = el('ul', '', 'choices');
      choices.append(...matches.sort((a, b) => a.name.localeCompare(b.name)).map((g) => {
        const button = el('button', g.name);
        button.type = 'button';
        button.addEventListener('click', () => {
          chooseGauge(g);
          answer.focus();
        });
        const item = el('li');
        item.append(button);
        return item;
      }));
      answer.replaceChildren(el('h2', `${matches.length} gauges match. Which one?`), choices);
      reveal();
    } else {
      answer.replaceChildren(el('p', 'No gauge with flood records has that name. Try a river name, or tap the map.', 'empty'));
      reveal();
      return;
    }
    answer.focus();
  });

  $('locate').addEventListener('click', () => {
    status.textContent = 'Waiting for your location.';
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        // Matched on this device. The position is not sent anywhere.
        chooseSpot(coords.longitude, coords.latitude);
        answer.focus();
      },
      () => (status.textContent = 'Location is not available. Search or tap the map instead.'),
      { timeout: 10_000 },
    );
  });
}

void start();
