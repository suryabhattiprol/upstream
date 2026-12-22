/** The July 4, 2025 replay: radar rain, modelled arrival and the USGS series. */
import { loadDemo, loadGauges, loadRain, loadTable, type DemoKey, type Gauge, type Rain } from '../model/data.ts';
import { arrivalCurve, basinCells, cellHours, peakMinute, type Cell, type Flowline, type Geometry } from '../model/travel.ts';
import { lateness } from '../table/render.ts';
import { clock, drawChart, valuesAt, type Story } from './chart.ts';

const MINUTES = 1980; // Jul 3 17:00 to Jul 5 02:00 CDT
const PLAY_SECONDS = 18;

/** Rain in one hour, mm. */
const RAIN_STEPS = [
  { from: 1, label: '1 to 5 mm', colour: '#cfe3f4' },
  { from: 5, label: '5 to 15 mm', colour: '#9cc4e6' },
  { from: 15, label: '15 to 30 mm', colour: '#5f9bd3' },
  { from: 30, label: '30 to 60 mm', colour: '#2a6fb0' },
  { from: 60, label: '60 mm or more', colour: '#0c3a66' },
];

interface Scene {
  story: Story;
  cells: Cell[];
  depth: number[][]; // mm per cell per frame
  lines: Flowline[];
  polygon: Geometry;
  gauge: Gauge;
  heaviest: number;
}

const cdtMs = (text: string) => Date.parse(`${text}:00-05:00`);

async function buildScene(key: DemoKey): Promise<Scene> {
  const [table, gauges, basin, rain] = await Promise.all([loadTable(), loadGauges(), loadDemo(key), loadRain()]);
  const gauge = gauges.find((g) => g.key === key)!;
  const outlet = { comid: gauge.comid, shareBelow: gauge.reach_fraction_below_gauge, lat: gauge.lat };
  const cells = basinCells(table, basin.lines, basin.polygon, outlet);
  const depth = cells.map((cell) => depthAt(rain, cell));
  const volumes = depth.map((mm, c) => mm.map((v) => (v / 1000) * cells[c].area));
  const curve = arrivalCurve(cellHours(table, 'rule', cells, outlet).map((h) => h * 60), volumes);
  const top = curve.reduce((a, b) => Math.max(a, b), 0);
  const area = cells.reduce((sum, cell) => sum + cell.area, 0);
  const mean = rain.frames.map((_, i) => (volumes.reduce((sum, v) => sum + v[i], 0) / area) * 1000);
  const startMs = cdtMs(rain.frames[0].end_cdt) - 3600_000;
  const minuteOf = (ms: number) => (ms - startMs) / 60_000;
  return {
    story: {
      startMs,
      minutes: MINUTES,
      rain: mean,
      curve: curve.map((v) => v / top),
      flow: gauge.series.map(([time, cfs, , qualifier]) => ({
        minute: minuteOf(Date.parse(time)), cfs, estimated: /ESTIMATED/.test(qualifier ?? ''),
      })),
      flowLabel: gauge.series_label,
      modelPeak: peakMinute(curve),
      usgsPeak: minuteOf(cdtMs(gauge.usgs_peak_cdt)),
    },
    cells, depth, lines: basin.lines, polygon: basin.polygon, gauge,
    heaviest: mean.indexOf(Math.max(...mean)),
  };
}

function depthAt(rain: Rain, cell: Cell): number[] {
  const inside = cell.row >= 0 && cell.row < rain.ny && cell.col >= 0 && cell.col < rain.nx;
  return rain.frames.map((_, i) =>
    inside ? rain.values[(i * rain.ny + cell.row) * rain.nx + cell.col] * rain.scale_mm : 0);
}

function drawMap(canvas: HTMLCanvasElement, scene: Scene, frame: number) {
  const rings: number[][][] = scene.polygon.type === 'Polygon' ? scene.polygon.coordinates : scene.polygon.coordinates.flat(1);
  const all = rings.flat();
  const west = Math.min(...all.map((p) => p[0])) - 0.01;
  const east = Math.max(...all.map((p) => p[0])) + 0.01;
  const south = Math.min(...all.map((p) => p[1])) - 0.01;
  const north = Math.max(...all.map((p) => p[1])) + 0.01;
  const squash = Math.cos((scene.gauge.lat * Math.PI) / 180);
  const width = canvas.clientWidth;
  const scale = width / ((east - west) * squash);
  const height = Math.round((north - south) * scale);
  const ratio = window.devicePixelRatio || 1;
  canvas.style.height = `${height}px`;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const g = canvas.getContext('2d')!;
  g.scale(ratio, ratio);
  const px = (lon: number) => (lon - west) * squash * scale;
  const py = (lat: number) => (north - lat) * scale;
  const path = (points: number[][]) => {
    points.forEach(([lon, lat], i) => (i ? g.lineTo(px(lon), py(lat)) : g.moveTo(px(lon), py(lat))));
  };

  g.beginPath();
  rings.forEach(path);
  g.fillStyle = '#eef2ed';
  g.fill('evenodd');
  const w = 0.01 * squash * scale + 0.6;
  const h = 0.01 * scale + 0.6;
  scene.cells.forEach((cell, c) => {
    const mm = frame < scene.story.rain.length ? scene.depth[c][frame] : 0;
    const step = [...RAIN_STEPS].reverse().find((s) => mm >= s.from);
    if (!step) return;
    g.fillStyle = step.colour;
    g.fillRect(px(cell.lon - 0.005), py(cell.lat + 0.005), w, h);
  });
  g.strokeStyle = 'rgba(20, 34, 46, 0.45)';
  g.lineWidth = 0.7;
  g.beginPath();
  scene.lines.forEach((line) => path(line.coords));
  g.stroke();
  g.strokeStyle = '#14222e';
  g.lineWidth = 1.5;
  g.beginPath();
  rings.forEach(path);
  g.stroke();
  g.beginPath();
  g.arc(px(scene.gauge.lon), py(scene.gauge.lat), 6, 0, 2 * Math.PI);
  g.fillStyle = '#ffd23f';
  g.fill();
  g.lineWidth = 2;
  g.stroke();
}

function hourTable(host: HTMLElement, story: Story) {
  const table = document.createElement('table');
  table.className = 'results';
  const head = table.createTHead().insertRow();
  for (const text of ['Time (CDT)', 'Rain that hour, mm', 'Modelled arrival, % of peak', 'USGS flow, cfs']) {
    const th = document.createElement('th');
    th.textContent = text;
    head.append(th);
  }
  const body = table.createTBody();
  for (let minute = 60; minute <= story.minutes; minute += 60) {
    const at = valuesAt(story, minute);
    const rain = story.rain[minute / 60 - 1];
    const row = body.insertRow();
    for (const text of [
      clock(story, minute),
      rain === undefined ? 'not used' : rain.toFixed(1),
      String(Math.round(at.arrival * 100)),
      at.flow === null ? '' : Math.round(at.flow).toLocaleString('en-US'),
    ]) row.insertCell().textContent = text;
  }
  host.replaceChildren(table);
}

export function startReplay(): void {
  const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const play = byId<HTMLButtonElement>('play');
  const scrub = byId<HTMLInputElement>('scrub');
  const time = byId<HTMLOutputElement>('clock');
  const outcome = byId('outcome');
  const caption = byId('rain-caption');
  const canvas = byId<HTMLCanvasElement>('rain-canvas');
  const chartHost = byId('chart');
  const picks = [...document.querySelectorAll<HTMLButtonElement>('button[data-replay]')];

  byId('rain-key').replaceChildren(...RAIN_STEPS.map((step) => {
    const item = document.createElement('li');
    const swatch = document.createElement('i');
    swatch.style.background = step.colour;
    item.append(swatch, step.label);
    return item;
  }));

  let scene: Scene | undefined;
  let chart: ReturnType<typeof drawChart> | undefined;
  let minute: number | null = null; // null: not replaying, everything shown
  let running = 0;
  let shownFrame = -1;
  let request = 0;

  function render() {
    if (!scene || !chart) return;
    const { story } = scene;
    chart.reveal(minute);
    const frame = minute === null ? scene.heaviest : Math.floor(minute / 60);
    const hours = frame < story.rain.length
      ? `${clock(story, frame * 60)} to ${clock(story, (frame + 1) * 60, false)}` : '';
    caption.textContent = minute === null ? `Radar rain, heaviest hour: ${hours}`
      : hours ? `Radar rain, ${hours}` : 'Radar rain after 08:00 is not used';
    if (frame !== shownFrame) drawMap(canvas, scene, (shownFrame = frame));
    scrub.value = String(minute ?? MINUTES);
    time.textContent = minute === null ? 'Whole window' : clock(story, minute);
  }

  function stop() {
    cancelAnimationFrame(running);
    running = 0;
    play.textContent = minute === null || minute >= MINUTES ? 'Replay July 4, 2025' : 'Resume';
  }

  function start() {
    if (minute === null || minute >= MINUTES) minute = 0;
    let last: number | undefined;
    let exact = minute;
    const tick = (now: number) => {
      exact = Math.min(MINUTES, exact + ((now - (last ?? now)) / 1000) * (MINUTES / PLAY_SECONDS));
      last = now;
      minute = Math.floor(exact);
      render();
      if (exact < MINUTES) running = requestAnimationFrame(tick);
      else {
        // Finished: go back to the whole picture.
        minute = null;
        stop();
        render();
      }
    };
    running = requestAnimationFrame(tick);
    play.textContent = 'Pause';
  }

  function layout() {
    if (!scene) return;
    chart = drawChart(chartHost, scene.story);
    shownFrame = -1;
    render();
  }

  async function show(key: DemoKey) {
    const mine = ++request;
    picks.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.replay === key)));
    try {
      const built = await buildScene(key);
      if (mine !== request) return;
      cancelAnimationFrame(running);
      scene = built;
      minute = null;
      stop();
      const { story, gauge } = built;
      const model = new Date(story.startMs + story.modelPeak * 60_000 - 5 * 3600_000).toISOString().slice(0, 16);
      outcome.textContent =
        `${gauge.name}: the modelled arrival peaks at ${clock(story, story.modelPeak)}, ` +
        `the USGS series at ${clock(story, story.usgsPeak)}. Against the USGS series the model is ${lateness(model, gauge.usgs_peak_cdt)}.`;
      play.disabled = scrub.disabled = false;
      layout();
      hourTable(byId('hours'), story);
    } catch (error) {
      console.warn(error);
      if (mine === request) outcome.textContent = 'The stored replay files did not load. Reload the page to try again.';
    }
  }

  picks.forEach((b) => b.addEventListener('click', () => show(b.dataset.replay as DemoKey)));
  play.addEventListener('click', () => (running ? stop() : start()));
  scrub.addEventListener('input', () => {
    minute = Number(scrub.value);
    stop();
    render();
  });
  let width = 0;
  new ResizeObserver(() => {
    if (chartHost.clientWidth !== width) {
      width = chartHost.clientWidth;
      layout();
    }
  }).observe(chartHost);

  show('hunt');
}
