/**
 * Three graphs on one time axis: rain that fell, the modelled arrival of that
 * rain, and the USGS river flow. Each has its own vertical scale, never shared.
 */

export interface Story {
  startMs: number; // time of minute 0
  minutes: number; // length of the axis
  rain: number[]; // basin average mm in each hourly frame, frame 0 starting at minute 0
  curve: number[]; // modelled arrival per minute, 0 to 1
  flow: { minute: number; cfs: number; estimated: boolean }[];
  flowLabel: string;
  modelPeak: number;
  usgsPeak: number;
}

const NS = 'http://www.w3.org/2000/svg';

export const clock = (story: Story, minute: number, withDay = true) => {
  const d = new Date(story.startMs + minute * 60_000 - 5 * 3600_000);
  const time = d.toISOString().slice(11, 16);
  return withDay ? `Jul ${d.getUTCDate()}, ${time}` : time;
};

function node(tag: string, attributes: Record<string, string | number>, parent?: Element, text = '') {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (text) element.textContent = text;
  parent?.append(element);
  return element;
}

export function valuesAt(story: Story, minute: number) {
  const hour = Math.floor(minute / 60);
  let flow: number | null = null;
  let best = 45; // nearest reading within 45 minutes
  for (const point of story.flow) {
    const gap = Math.abs(point.minute - minute);
    if (gap <= best) {
      best = gap;
      flow = point.cfs;
    }
  }
  return { rain: story.rain[hour] ?? null, arrival: story.curve[Math.floor(minute)] ?? 0, flow };
}

export function drawChart(host: HTMLElement, story: Story) {
  const width = Math.max(280, host.clientWidth);
  const left = 40;
  const right = 12;
  const inner = width - left - right;
  const panels = [
    { top: 20, height: 64 },
    { top: 126, height: 90 },
    { top: 282, height: 140 },
  ];
  const height = 446;
  const x = (minute: number) => left + (minute / story.minutes) * inner;
  const svg = node('svg', {
    width, height, viewBox: `0 0 ${width} ${height}`, role: 'img',
    'aria-label': `Rain, modelled arrival and USGS flow. Model peak ${clock(story, story.modelPeak)}, USGS peak ${clock(story, story.usgsPeak)}.`,
  });
  const clip = node('clipPath', { id: 'revealed' }, node('defs', {}, svg));
  const clipRect = node('rect', { x: 0, y: 0, width, height }, clip);

  const rainTop = Math.max(10, Math.ceil(Math.max(...story.rain) / 10) * 10);
  const flowTop = Math.max(...story.flow.map((p) => p.cfs));
  const flowStep = flowTop > 150_000 ? 100_000 : 50_000;
  const flowMax = Math.ceil(flowTop / flowStep) * flowStep;

  const titles = [
    'Rain that fell, basin average (mm in each hour)',
    'Modelled arrival at the gauge (% of its own peak)',
    'River flow (thousand cubic feet per second)',
  ];
  const scales = [
    { max: rainTop, ticks: [0, rainTop / 2, rainTop], label: (v: number) => String(v) },
    { max: 1, ticks: [0, 0.5, 1], label: (v: number) => String(v * 100) },
    { max: flowMax, ticks: [0, flowMax / 2, flowMax], label: (v: number) => String(v / 1000) },
  ];
  const y = (panel: number, value: number) =>
    panels[panel].top + panels[panel].height * (1 - value / scales[panel].max);

  panels.forEach((panel, i) => {
    node('text', { x: 0, y: panel.top - (i === 2 ? 26 : 8), class: 'title' }, svg, titles[i]);
    for (const tick of scales[i].ticks) {
      node('line', { x1: left, x2: width - right, y1: y(i, tick), y2: y(i, tick), class: 'grid' }, svg);
      node('text', { x: left - 6, y: y(i, tick) + 4, class: 'tick', 'text-anchor': 'end' }, svg, scales[i].label(tick));
    }
  });
  node('text', { x: 0, y: panels[2].top - 10, class: 'source' }, svg, story.flowLabel);

  // Hour labels along the bottom; minute 0 is 17:00, so midnight is minute 420.
  const every = width < 500 ? 12 : 6;
  for (let minute = 60; minute <= story.minutes; minute += 60) {
    const hour = Number(clock(story, minute, false).slice(0, 2));
    if (hour % every) continue;
    const base = panels[2].top + panels[2].height;
    node('line', { x1: x(minute), x2: x(minute), y1: base, y2: base + 4, class: 'axis' }, svg);
    node('text', { x: x(minute), y: base + 18, class: 'tick', 'text-anchor': 'middle' }, svg,
      hour === 0 ? clock(story, minute).split(',')[0] : `${String(hour).padStart(2, '0')}:00`);
  }

  // Where the radar rain used by the model stops.
  const rainEnd = story.rain.length * 60;
  node('rect', { x: x(rainEnd), y: panels[0].top, width: x(story.minutes) - x(rainEnd), height: panels[0].height, class: 'nodata' }, svg);
  node('text', { x: x(rainEnd) + 6, y: panels[0].top + 14, class: 'tick' }, svg, 'no rain data used');

  const data = node('g', { 'clip-path': 'url(#revealed)' }, svg);
  story.rain.forEach((mm, i) => {
    const barWidth = Math.max(1, x(60) - x(0) - 2);
    node('rect', { x: x(i * 60) + 1, y: y(0, mm), width: barWidth, height: y(0, 0) - y(0, mm), class: 'rainbar' }, data);
  });
  const line = story.curve
    .filter((_, m) => m % 5 === 0 && m <= story.minutes)
    .map((v, i) => `${x(i * 5).toFixed(1)},${y(1, v).toFixed(1)}`);
  node('path', { d: `M${x(0)},${y(1, 0)}L${line.join('L')}L${x((line.length - 1) * 5)},${y(1, 0)}Z`, class: 'arrival-fill' }, data);
  node('path', { d: `M${line.join('L')}`, class: 'arrival-line' }, data);
  for (let i = 1; i < story.flow.length; i++) {
    const a = story.flow[i - 1];
    const b = story.flow[i];
    if (b.minute > story.minutes) break;
    node('line', {
      x1: x(a.minute), y1: y(2, a.cfs), x2: x(b.minute), y2: y(2, b.cfs),
      class: a.estimated || b.estimated ? 'flow estimated' : 'flow',
    }, data);
  }

  // Both peak times cross the two lower graphs, so the gap is visible.
  const marks: [number, string, string, number][] = [
    [story.modelPeak, 'model-peak', `Model peak ${clock(story, story.modelPeak, false)}`, 1],
    [story.usgsPeak, 'usgs-peak', `USGS peak ${clock(story, story.usgsPeak, false)}`, 2],
  ];
  for (const [minute, className, text, panel] of marks) {
    for (const i of [1, 2]) {
      node('line', { x1: x(minute), x2: x(minute), y1: panels[i].top, y2: y(i, 0), class: className }, svg);
    }
    node('text', { x: x(minute) + 5, y: panels[panel].top + 11, class: 'mark' }, svg, text);
  }

  // A vertical line through each graph, skipping the titles between them.
  const vertical = (at: number) => panels.map((p, i) => `M${at},${p.top}V${y(i, 0)}`).join('');
  const cursor = node('path', { class: 'cursor', visibility: 'hidden' }, svg);
  const crosshair = node('path', { class: 'crosshair', visibility: 'hidden' }, svg);
  const tip = document.createElement('div');
  tip.className = 'tip chart-tip';
  tip.hidden = true;
  svg.addEventListener('pointermove', (event) => {
    const box = svg.getBoundingClientRect();
    const px = (event as PointerEvent).clientX - box.left;
    const minute = Math.round((((px - left) / inner) * story.minutes) / 5) * 5;
    const outside = minute < 0 || minute > story.minutes;
    tip.hidden = outside;
    crosshair.setAttribute('visibility', outside ? 'hidden' : 'visible');
    if (outside) return;
    crosshair.setAttribute('d', vertical(x(minute)));
    const at = valuesAt(story, minute);
    tip.textContent = [
      clock(story, minute),
      at.rain === null ? 'rain not used' : `rain ${at.rain.toFixed(1)} mm that hour`,
      `modelled arrival ${Math.round(at.arrival * 100)}%`,
      at.flow === null ? 'no flow reading' : `flow ${Math.round(at.flow).toLocaleString('en-US')} cfs`,
    ].join('\n');
    tip.style.left = `${Math.min(Math.max(0, x(minute) + 10), width - 200)}px`;
  });
  svg.addEventListener('pointerleave', () => {
    tip.hidden = true;
    crosshair.setAttribute('visibility', 'hidden');
  });

  host.replaceChildren(svg, tip);

  return {
    /** Show the graphs up to a minute, or all of them when minute is null. */
    reveal(minute: number | null) {
      const at = minute === null ? width : x(minute);
      clipRect.setAttribute('width', String(at));
      cursor.setAttribute('visibility', minute === null ? 'hidden' : 'visible');
      cursor.setAttribute('d', vertical(at));
    },
  };
}
