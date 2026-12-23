import '@fontsource/overpass/latin-400.css';
import '@fontsource/overpass/latin-600.css';
import '@fontsource/overpass/latin-800.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { arrivals, duration, into, loadData, outOf, past, reached, type Data, type Flood, type Gauge } from './model/records.ts';
import { floodAlerts, readGauges, type Alert, type Reading, type State } from './model/live.ts';
import { nearest, startMap, type RiverMap, type Stretches } from './map/map.ts';

const REFRESH_MS = 5 * 60_000;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const answer = $('answer');
const status = $('status');
const announce = $('announce');
const hourInput = $<HTMLInputElement>('hour');
const startSelect = $<HTMLSelectElement>('from');
const play = $<HTMLButtonElement>('play');

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text: string, action: () => void, className = '') {
  const node = el('button', text, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

const miles = (m: number) => `${m < 10 ? m.toFixed(1) : Math.round(m)} mi`;
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** "Guadalupe River at Comfort" reads better without the river twice in a sentence. */
const short = (g: Gauge) => g.name.replace(/^.*?\b(?:at|near|nr|abv|above|below|blw)\b\s+/i, '') || g.name;

const WORD: Record<State, string> = {
  flood: 'Above flood level',
  high: 'Running high',
  rising: 'Rising',
  unknown: 'No recent reading',
  steady: 'Steady',
};
const ORDER: State[] = ['flood', 'high', 'rising', 'unknown', 'steady'];

interface Watch {
  gauge: Gauge;
  record: Flood;
  miles: number; // from the gauge down to you
}

/** What the person picked: a gauge, a spot on a measured river, or a spot with no record. */
interface View {
  title: string;
  lat: number;
  lon: number;
  here: Gauge | null; // the gauge picked, or the first one below the spot
  isSpot: boolean;
  watch: Watch[]; // upstream gauges with a flood history to here, nearest first
  near: { gauge: Gauge; miles: number } | null; // only when the river here has no record
}

interface Verdict {
  tone: 'danger' | 'warn' | 'unknown' | 'calm';
  title: string;
  detail: string;
}

function verdict(view: View, readings: Map<string, Reading>, alerts: Alert[] | null | undefined, loading: boolean): Verdict {
  const state = (g: Gauge) => readings.get(g.id)?.state ?? 'unknown';
  const warning = alerts?.find((a) => /warning|emergency/i.test(a.event));
  if (warning) {
    return { tone: 'danger', title: `${warning.event} here`, detail: 'From the National Weather Service. Do what it says.' };
  }
  const here = view.here ? state(view.here) : 'unknown';
  const hereName = view.isSpot ? 'just below you' : 'here';
  const flooded = view.watch.find((w) => state(w.gauge) === 'flood');
  if (view.near === null && here === 'flood') {
    return { tone: 'danger', title: `The river ${hereName} is above flood level`, detail: 'Stay away from the water.' };
  }
  if (flooded && !loading) {
    return {
      tone: 'danger',
      title: 'Flooding upstream of you',
      detail: `${flooded.gauge.name}, ${miles(flooded.miles)} upriver, is above flood level.`,
    };
  }
  if (loading && !view.near) return { tone: 'unknown', title: 'Checking', detail: 'Reading the river gauges.' };
  if (view.near) {
    return {
      tone: 'unknown',
      title: 'We cannot watch the river at this spot',
      detail: `No flood history here. The nearest gauge, ${view.near.gauge.name} (${miles(view.near.miles)} away, ` +
        `maybe on another river), reads: ${loading ? 'checking' : WORD[state(view.near.gauge)].toLowerCase()}.` +
        (alerts === null ? ' Weather warnings did not load.' : ''),
    };
  }
  const gauges = [...view.watch.map((w) => w.gauge), ...(view.here ? [view.here] : [])];
  const up = gauges.find((g) => state(g) === 'rising') ?? gauges.find((g) => state(g) === 'high');
  if (up) {
    const rising = state(up) === 'rising';
    return {
      tone: 'warn',
      title: rising ? 'The river is rising' : 'The river is running high',
      detail: `${up.name} ${rising ? 'has risen in the last three hours.' : 'is well above normal.'}`,
    };
  }
  const watch = alerts?.[0];
  if (watch) return { tone: 'warn', title: `${watch.event} here`, detail: 'From the National Weather Service.' };
  const missing = gauges.filter((g) => state(g) === 'unknown').length;
  if (missing || alerts === null) {
    return {
      tone: 'unknown',
      title: 'Could not check everything',
      detail: [
        missing ? `${missing} of ${gauges.length} gauges have no recent reading.` : '',
        alerts === null ? 'Weather warnings did not load.' : '',
      ].join(' ').trim(),
    };
  }
  if (alerts === undefined) return { tone: 'unknown', title: 'Checking', detail: 'Asking the National Weather Service.' };
  return view.watch.length
    ? { tone: 'calm', title: 'No rise coming from upstream right now', detail: 'The gauges above you are steady.' }
    : {
      tone: 'calm',
      title: 'This gauge is steady',
      detail: 'We watch nothing upstream of it, so water could arrive with no sign first.',
    };
}

/** `reading` is undefined until the first readings arrive. */
function gaugeRow(gauge: Gauge, reading: Reading | undefined, detail: string, pick: () => void) {
  const state = reading?.state ?? 'unknown';
  const item = el('li', '', `gauge ${state}`);
  const feet = reading && reading.feet !== null ? `, ${reading.feet.toFixed(1)} ft` : '';
  item.append(
    button(gauge.name, pick, 'link'),
    el('p', reading ? `${WORD[state]}${feet}` : 'Checking', 'state'),
  );
  if (detail) item.append(el('p', detail, 'detail'));
  return item;
}

/** The two numbers that matter, from the nearest upstream gauge. */
function times(view: View): Node[] {
  const first = view.watch[0];
  if (!first) return [];
  const { record, gauge } = first;
  const box = (label: string, hours: number) => {
    const node = el('div', '', 'box');
    node.append(el('span', label), el('strong', duration(hours)));
    // At a spot the water passed before it reached the gauge below, so the time is a ceiling.
    if (view.isSpot) node.append(el('span', 'or less'));
    return node;
  };
  const pair = el('div', '', 'times');
  pair.append(box('Quick flood', record.quarter), box('Typical flood', record.half));
  return [
    el('h3', 'If the river rises upstream, how long until it gets here?'),
    pair,
    el('p', `Measured on ${record.floods} past floods from ${gauge.name}, ${miles(first.miles)} upriver.`, 'detail'),
    el('p', 'Heavy rain near you can flood you much sooner.', 'near'),
  ];
}

function more(view: View): Node | null {
  if (!view.watch.length) return null;
  const details = el('details');
  details.append(el('summary', 'More about these times'));
  details.append(el('p', 'Quick flood: 1 past flood in 4 was at least this fast. Typical flood: half were.'));
  for (const { record, gauge } of view.watch) {
    const lines = [`${record.floods} floods, ${record.first} to ${record.last}.`];
    // A time under half the quick one is more likely local rain than river water.
    if (record.quickest >= record.quarter / 2) lines.push(`Fastest: ${duration(record.quickest, true)}.`);
    if (record.july2025 !== null) lines.push(`July 4, 2025: ${duration(record.july2025, true)}.`);
    if (record.early) {
      lines.push(`In ${record.early} of ${record.arrived} floods the lower gauge rose before even the fastest ` +
        'flood from upstream arrived, often from rain closer in.');
    }
    const p = el('p');
    p.append(el('b', `From ${gauge.name}. `), lines.join(' '));
    details.append(p);
  }
  return details;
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
  const tops = data.gauges.filter((g) => !into(data, g.id).length && outOf(data, g.id).length).map((g) => g.id);

  let map: RiverMap | null = null;
  let view: View | null = null;
  let readings = new Map<string, Reading>();
  let checked: number | null = null;
  let alerts: Alert[] | null | undefined; // undefined: still asking
  let drawn = '';
  let asked = 0;

  // ---- The simulation slider ----
  let at = new Map<string, number>();
  let timer = 0;

  const showHour = () => {
    const hour = Number(hourInput.value);
    map?.flow(reached(data, at, hour));
    const label = hour ? `${duration(hour, true)} after the rise starts` : 'Hour 0: the rise starts';
    $('hourtext').textContent = label;
    hourInput.setAttribute('aria-valuetext', label);
    let note = 'Press Play, or drag the slider.';
    if (view && !view.near) {
      const mine = view.here && at.get(view.here.id);
      if (mine) {
        const where = view.isSpot ? 'past your spot and to the next gauge' : `to ${short(view.here!)}`;
        note = hour >= mine
          ? `By now quick floods had got ${where}.`
          : `Quick floods got ${where} within ${duration(mine)}.`;
      }
    }
    // Starting from the picked gauge, or with no pick upstream: say where the water gets to.
    const source = startSelect.value;
    if (source && !(view?.here && at.get(view.here.id))) {
      const stops = [...at].filter(([id]) => id !== source).sort((a, b) => a[1] - b[1]).slice(0, 3)
        .map(([id, h]) => `${short(byId.get(id)!)} within ${duration(h)}`);
      if (stops.length) note = `Quick floods got to ${stops.join(', ')}.`;
    }
    $('simnote').textContent = note;
  };

  const stop = () => {
    clearInterval(timer);
    timer = 0;
    play.textContent = 'Play';
  };

  const setSources = () => {
    stop();
    at = arrivals(data, startSelect.value ? [startSelect.value] : tops);
    const max = Math.max(1, Math.ceil(Math.max(...at.values())));
    hourInput.max = String(max);
    hourInput.step = max <= 12 ? '0.1' : '0.5';
    hourInput.value = '0';
    showHour();
  };

  /** Offer the places a rise could start for what is on screen. */
  const fillStarts = () => {
    const options: Gauge[] = view && !view.near ? view.watch.map((w) => w.gauge) : [];
    if (!options.length && view?.here && outOf(data, view.here.id).length) options.push(view.here);
    startSelect.replaceChildren(...(options.length
      ? options.map((g) => new Option(g.name, g.id))
      : [new Option('the top of every river', '')]));
    const rising = options.find((g) => ['flood', 'high', 'rising'].includes(readings.get(g.id)?.state ?? ''));
    if (rising) startSelect.value = rising.id;
    setSources();
  };

  startSelect.addEventListener('change', setSources);
  hourInput.addEventListener('input', () => {
    stop();
    showHour();
  });
  play.addEventListener('click', () => {
    if (timer) return stop();
    const max = Number(hourInput.max);
    if (Number(hourInput.value) >= max) hourInput.value = '0';
    play.textContent = 'Pause';
    // About nine seconds from start to end, however long the river is.
    let hour = Number(hourInput.value);
    timer = window.setInterval(() => {
      hour = Math.min(max, hour + max / 60);
      hourInput.value = String(hour);
      showHour();
      if (hour >= max) stop();
    }, 150);
  });

  // ---- What is on the left ----
  const counts = () => {
    const found = data.gauges
      .map((g) => ({ g, r: readings.get(g.id) }))
      .filter((x) => x.r && ['flood', 'high', 'rising'].includes(x.r.state))
      .sort((a, b) => ORDER.indexOf(a.r!.state) - ORDER.indexOf(b.r!.state));
    const missing = data.gauges.filter((g) => (readings.get(g.id)?.state ?? 'unknown') === 'unknown').length;
    return { found, missing };
  };

  const home = (): Node[] => {
    if (checked === null) return [el('p', 'Checking the river gauges.', 'lead')];
    const { found, missing } = counts();
    if (missing === data.gauges.length) {
      return [el('p', 'No current gauge readings. Past flood times still work: search or tap a river.', 'lead')];
    }
    const nodes: Node[] = [el('p', found.length
      ? `${found.length} of ${data.gauges.length} river gauges are high or rising right now.`
      : `No watched river is high or rising right now.`, 'lead')];
    if (missing) nodes.push(el('p', missing === 1 ? '1 gauge has no recent reading.' : `${missing} gauges have no recent reading.`, 'detail'));
    if (found.length) {
      const items = el('ul', '', 'gauges');
      items.append(...found.slice(0, 4).map(({ g, r }) => gaugeRow(g, r, '', () => chooseGauge(g, true))));
      nodes.push(items);
      if (found.length > 4) nodes.push(el('p', `${found.length - 4} more are coloured on the map.`, 'detail'));
    }
    nodes.push(el('p', 'Press Check my location to see the river near you.'));
    return nodes;
  };

  const watchOnMap = () => {
    document.querySelector('.mapwrap')!.scrollIntoView({ block: 'start' });
    hourInput.value = '0';
    if (!timer) play.click();
    play.focus({ preventScroll: true });
  };

  const picked = (v: View): Node[] => {
    const now = verdict(v, readings, alerts, checked === null);
    const banner = el('div', '', `verdict ${now.tone}`);
    banner.append(el('p', now.title, 'big'), el('p', now.detail));
    const nodes: Node[] = [el('h2', v.title), banner];
    if (alerts?.length) {
      const items = el('ul', '', 'alerts');
      items.append(...alerts.map((a) => el('li', a.headline || a.event)));
      nodes.push(items);
    }
    nodes.push(...times(v));
    if (v.watch.length) nodes.push(button('Watch it on the map', watchOnMap, 'show'));
    const rows = v.watch.map((w) => gaugeRow(w.gauge, readings.get(w.gauge.id),
      `${miles(w.miles)} upriver. Quick flood: ${v.isSpot ? 'under ' : ''}${duration(w.record.quarter)}.`,
      () => chooseGauge(w.gauge, true)));
    if (v.here) {
      rows.push(gaugeRow(v.here, readings.get(v.here.id), v.isSpot ? 'The next gauge below you.' : 'The gauge you picked.',
        () => chooseGauge(v.here!, true)));
    }
    if (rows.length) {
      const items = el('ul', '', 'gauges');
      items.append(...rows);
      nodes.push(el('h3', 'River gauges right now'), items);
    }
    const extra = more(v);
    if (extra) nodes.push(extra);
    nodes.push(el('p', 'If water is rising where you are, get to higher ground. Never walk or drive into flood water. In an emergency call 911.', 'act'));
    return nodes;
  };

  /** Redraws only when something a person could see has changed, so reading is not interrupted. */
  const render = () => {
    const signature = JSON.stringify([view?.title, view?.lat, view?.lon, alerts === undefined ? 'asking' : alerts,
      checked === null ? null : data.gauges.map((g) => {
        const r = readings.get(g.id);
        return `${r?.state} ${r?.feet?.toFixed(1)}`;
      })]);
    $('checked').textContent = checked === null ? '' :
      counts().missing === data.gauges.length ? `Could not reach the gauges at ${clock(checked)}.` :
        `Gauges checked at ${clock(checked)}. They update about every 15 minutes.`;
    if (signature === drawn) return;
    drawn = signature;
    const open = answer.querySelector('details')?.open ?? false;
    answer.replaceChildren(...(view ? picked(view) : home()));
    const details = answer.querySelector('details');
    if (details) details.open = open;
    const said = view ? `${view.title}. ${verdict(view, readings, alerts, checked === null).title}.` : '';
    if (announce.textContent !== said) announce.textContent = said;
  };

  const askAlerts = async () => {
    if (!view) return;
    const request = ++asked;
    const result = await floodAlerts(view.lat, view.lon);
    if (request !== asked) return; // the person moved on
    alerts = result;
    render();
  };

  // On a narrow screen the answer is above the map, so bring it into view.
  const reveal = () => {
    if (matchMedia('(max-width: 55.99rem)').matches) answer.scrollIntoView({ block: 'start' });
  };

  const choose = (next: View, focus = false) => {
    view = next;
    alerts = undefined;
    status.textContent = '';
    render();
    fillStarts();
    const ids = new Set(next.watch.flatMap((w) => w.record.path.map(([c]) => c)));
    if (!next.near) map?.show(next, ids);
    else map?.note(next);
    reveal();
    if (focus) answer.focus({ preventScroll: true });
    void askAlerts();
  };

  const chooseGauge = (gauge: Gauge, focus = false) => choose({
    title: gauge.name,
    lat: gauge.lat,
    lon: gauge.lon,
    here: gauge,
    isSpot: false,
    watch: into(data, gauge.id).map((r) => ({ gauge: byId.get(r.up)!, record: r, miles: r.miles })),
    near: null,
  }, focus);

  const chooseSpot = (lon: number, lat: number, km = 2) => {
    const hit = nearest(stretches, lon, lat, km);
    const hits = hit ? past(data, hit.comid, hit.share) : [];
    if (hits.length) {
      const seen = new Set<string>();
      const watch = hits
        .filter((h) => !seen.has(h.record.up) && !!seen.add(h.record.up))
        .slice(0, 4)
        .map((h) => ({ gauge: byId.get(h.record.up)!, record: h.record, miles: h.above }))
        .sort((a, b) => a.miles - b.miles);
      choose({ title: 'Your spot', lat, lon, here: byId.get(hits[0].record.down)!, isSpot: true, watch, near: null });
      return;
    }
    const xk = 111.32 * Math.cos((lat * Math.PI) / 180);
    const away = (g: Gauge) => Math.hypot((g.lon - lon) * xk, (g.lat - lat) * 110.57) * 0.621371;
    const closest = data.gauges.reduce((a, b) => (away(b) < away(a) ? b : a));
    if (away(closest) > 60) {
      view = null;
      drawn = '';
      render();
      fillStarts();
      status.textContent = 'That spot is far from every river we watch. We cover parts of Texas only.';
      map?.note({ lon, lat });
      return;
    }
    choose({
      title: 'Your spot', lat, lon, here: null, isSpot: true, watch: [],
      near: { gauge: closest, miles: away(closest) },
    });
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
    if (matches.length === 1) return chooseGauge(matches[0], true);
    view = null;
    drawn = '';
    asked++;
    if (matches.length) {
      // Several gauges fit: let the person say which, rather than guess.
      const choices = el('ul', '', 'choices');
      choices.append(...matches.sort((a, b) => a.name.localeCompare(b.name)).map((g) => {
        const item = el('li');
        item.append(button(g.name, () => chooseGauge(g, true)));
        return item;
      }));
      answer.replaceChildren(el('h2', `${matches.length} gauges match. Which one?`), choices);
    } else {
      answer.replaceChildren(el('p', 'No watched gauge has that name. Try a river name, or tap the map.', 'lead'));
    }
    fillStarts();
    reveal();
    answer.focus({ preventScroll: true });
  });

  $('locate').addEventListener('click', () => {
    status.textContent = 'Finding your location.';
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        chooseSpot(coords.longitude, coords.latitude);
        answer.focus({ preventScroll: true });
      },
      () => (status.textContent = 'Could not get your location. Search or tap the map instead.'),
      { timeout: 10_000 },
    );
  });

  const refresh = async () => {
    const next = await readGauges(data.gauges);
    readings = next;
    checked = Date.now();
    map?.live(new Map([...next].map(([id, r]) => [id, r.state])));
    // A search list on screen is left alone.
    if (view || !answer.querySelector('.choices')) render();
    void askAlerts();
  };

  render();
  fillStarts();
  void refresh();
  setInterval(() => !document.hidden && void refresh(), REFRESH_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && checked !== null && Date.now() - checked > REFRESH_MS) void refresh();
  });
}

void start();
