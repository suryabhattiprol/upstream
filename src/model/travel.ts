/**
 * The arrival model, ported line for line from pipeline/model.py so the browser
 * gives the same numbers. No DOM and no network: scripts/check-model.ts runs
 * this file against public/data/results.json.
 */

export type Rule = 'rule' | 'baseline';
export type Position = number[];
export type Ring = Position[];
export interface Geometry {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: any;
}
export interface Flowline {
  comid: number;
  coords: Position[]; // upstream to downstream
}
/** Where times are measured to: a reach, and how much of it lies below the point. */
export interface Outlet {
  comid: number;
  shareBelow: number;
  lat: number;
}
export interface Grid {
  lat0: number;
  lon0: number;
  step: number;
}
export interface Cell {
  row: number;
  col: number;
  lon: number;
  lat: number;
  comid: number;
  share: number;
  area: number; // m2
}

/** The radar grid of public/data/mrms_hunt.json, reused for every basin. */
export const GRID: Grid = { lat0: 30.265, lon0: -99.695, step: 0.01 };
const SPACING_M = 100;
const Y_SCALE = 110574;
const X_SCALE = 111320;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** public/data/velocity_vpu12.bin: five columns, one after another. */
export class SpeedTable {
  private index = new Map<number, number>();
  private upstream = new Map<number, number[]>();
  private columns: {
    baseline: Float32Array;
    rule: Float32Array;
    km: Float32Array;
    down: Int32Array;
  };

  constructor(buffer: ArrayBuffer) {
    const count = buffer.byteLength / 20;
    const comid = new Int32Array(buffer, 0, count);
    this.columns = {
      baseline: new Float32Array(buffer, 4 * count, count),
      rule: new Float32Array(buffer, 8 * count, count),
      km: new Float32Array(buffer, 12 * count, count),
      down: new Int32Array(buffer, 16 * count, count),
    };
    for (let i = 0; i < count; i++) {
      this.index.set(comid[i], i);
      const down = this.columns.down[i];
      if (down) {
        const list = this.upstream.get(down);
        if (list) list.push(comid[i]);
        else this.upstream.set(down, [comid[i]]);
      }
    }
  }

  has(comid: number): boolean {
    return this.index.has(comid);
  }

  down(comid: number): number {
    const i = this.index.get(comid);
    return i === undefined ? 0 : this.columns.down[i];
  }

  km(comid: number): number {
    return this.columns.km[this.index.get(comid)!];
  }

  speed(comid: number, rule: Rule): number {
    return this.columns[rule][this.index.get(comid)!];
  }

  /** Main path reaches at or above a reach, counting stops once past `limit`. */
  upstreamCount(comid: number, limit: number): number {
    const seen = new Set([comid]);
    const stack = [comid];
    while (stack.length && seen.size <= limit) {
      for (const up of this.upstream.get(stack.pop()!) ?? []) {
        if (!seen.has(up)) {
          seen.add(up);
          stack.push(up);
        }
      }
    }
    return seen.size;
  }
}

export function reachHours(table: SpeedTable, comid: number, rule: Rule, share = 1): number {
  return (table.km(comid) * 1000 * share) / table.speed(comid, rule) / 3600;
}

/** Hours from a point on a reach to the outlet, or null if it does not drain there. */
export function hoursToOutlet(
  table: SpeedTable,
  rule: Rule,
  comid: number,
  shareBelow: number,
  outlet: Outlet,
): number | null {
  if (comid === outlet.comid) {
    return reachHours(table, comid, rule, Math.max(0, shareBelow - outlet.shareBelow));
  }
  let total = reachHours(table, comid, rule, shareBelow);
  let current = table.down(comid);
  let steps = 0;
  while (current && current !== outlet.comid) {
    total += reachHours(table, current, rule);
    current = table.down(current);
    if (++steps > 10000) return null;
  }
  if (current !== outlet.comid) return null;
  return total + reachHours(table, outlet.comid, rule, 1 - outlet.shareBelow);
}

export function drains(table: SpeedTable, comid: number, outlet: number): boolean {
  let current = comid;
  for (let steps = 0; current && steps <= 10000; steps++) {
    if (current === outlet) return true;
    current = table.down(current);
  }
  return false;
}

/** Points along a line at most 100 m apart, pushed as x, y, share below. */
function densify(coords: Position[], xScale: number, push: (x: number, y: number, share: number) => void) {
  const xy = coords.map(([lon, lat]) => [lon * xScale, lat * Y_SCALE]);
  const lengths = xy.slice(1).map((b, i) => Math.hypot(b[0] - xy[i][0], b[1] - xy[i][1]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let done = 0;
  lengths.forEach((length, k) => {
    const [ax, ay] = xy[k];
    const [bx, by] = xy[k + 1];
    const pieces = Math.max(1, Math.ceil(length / SPACING_M));
    for (let i = 0; i < pieces; i++) {
      const f = i / pieces;
      const share = total ? 1 - (done + f * length) / total : 0;
      push(ax + f * (bx - ax), ay + f * (by - ay), share);
    }
    done += length;
  });
  const last = xy[xy.length - 1];
  push(last[0], last[1], 0);
}

/** Nearest point lookup on 1 km buckets. Ties go to the point added first. */
class NearestPoints {
  private static SIZE = 1000;
  private buckets = new Map<string, number[]>();
  private x: number[] = [];
  private y: number[] = [];
  readonly comid: number[] = [];
  readonly share: number[] = [];

  add(x: number, y: number, comid: number, share: number) {
    const key = `${Math.floor(x / NearestPoints.SIZE)},${Math.floor(y / NearestPoints.SIZE)}`;
    const list = this.buckets.get(key);
    if (list) list.push(this.x.length);
    else this.buckets.set(key, [this.x.length]);
    this.x.push(x);
    this.y.push(y);
    this.comid.push(comid);
    this.share.push(share);
  }

  nearest(x: number, y: number): number {
    const size = NearestPoints.SIZE;
    const cx = Math.floor(x / size);
    const cy = Math.floor(y / size);
    let best = -1;
    let bestD = Infinity;
    for (let r = 0; r < 2000; r++) {
      for (let dx = -r; dx <= r; dx++) {
        const edge = Math.abs(dx) === r;
        for (let dy = -r; dy <= r; dy += edge || r === 0 ? 1 : 2 * r) {
          for (const i of this.buckets.get(`${cx + dx},${cy + dy}`) ?? []) {
            const d = (this.x[i] - x) ** 2 + (this.y[i] - y) ** 2;
            if (d < bestD || (d === bestD && i < best)) {
              bestD = d;
              best = i;
            }
          }
        }
      }
      if (best >= 0 && bestD < (r * size) ** 2) break;
    }
    return best;
  }
}

/**
 * Every grid cell whose centre is inside the basin, with the nearest flowline
 * point. Flowlines that do not drain to the outlet are left out.
 */
export function basinCells(
  table: SpeedTable,
  lines: Flowline[],
  basin: Geometry,
  outlet: Outlet,
  grid: Grid = GRID,
): Cell[] {
  const xScale = X_SCALE * Math.cos(rad(outlet.lat));
  const byComid = new Map<number, Position[]>();
  for (const line of lines) byComid.set(line.comid, line.coords);

  const points = new NearestPoints();
  let any = false;
  for (const [comid, coords] of byComid) {
    if (!drains(table, comid, outlet.comid)) continue;
    densify(coords, xScale, (x, y, share) => points.add(x, y, comid, share));
    any = true;
  }
  if (!any) return [];

  const rings: Ring[] = basin.type === 'Polygon' ? basin.coordinates : basin.coordinates.flat(1);
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const ring of rings) {
    for (const [lon, lat] of ring) {
      south = Math.min(south, lat);
      north = Math.max(north, lat);
      west = Math.min(west, lon);
      east = Math.max(east, lon);
    }
  }

  const cells: Cell[] = [];
  const { lat0, lon0, step } = grid;
  for (let row = Math.floor((lat0 - north) / step); row <= Math.ceil((lat0 - south) / step); row++) {
    const lat = lat0 - step * row;
    // Even-odd rule: where each edge crosses this row.
    const crossings: number[] = [];
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const [x1, y1] = ring[i];
        const [x2, y2] = ring[(i + 1) % ring.length];
        if (y1 > lat !== y2 > lat) crossings.push(x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1));
      }
    }
    if (!crossings.length) continue;
    for (let col = Math.floor((west - lon0) / step); col <= Math.ceil((east - lon0) / step); col++) {
      const lon = lon0 + step * col;
      let above = 0;
      for (const xi of crossings) if (lon < xi) above++;
      if (above % 2 === 0) continue;
      const i = points.nearest(lon * xScale, lat * Y_SCALE);
      const area = step * X_SCALE * Math.cos(rad(lat)) * (step * Y_SCALE);
      cells.push({ row, col, lon, lat, comid: points.comid[i], share: points.share[i], area });
    }
  }
  return cells;
}

/** Travel time in hours for each cell, in the order given. */
export function cellHours(table: SpeedTable, rule: Rule, cells: Cell[], outlet: Outlet): number[] {
  return cells.map((cell) => hoursToOutlet(table, rule, cell.comid, cell.share, outlet)!);
}

export interface Summary {
  earliest: number;
  p10: number;
  median: number;
  p90: number;
  slowest: number;
}

export function summarize(hours: number[]): Summary {
  const sorted = [...hours].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return {
    earliest: sorted[0],
    p10: q(0.1),
    median: q(0.5),
    p90: q(0.9),
    slowest: sorted[sorted.length - 1],
  };
}

/**
 * Rain volume arriving in each minute. Frame i of each cell falls evenly from
 * minute 60*i to 60*(i+1) and arrives `minutes` later.
 */
export function arrivalCurve(minutes: number[], volumes: number[][]): number[] {
  const frames = volumes[0].length;
  let longest = 0;
  for (const tau of minutes) longest = Math.max(longest, tau);
  const curve = new Array<number>(Math.ceil(longest) + 60 * frames + 1).fill(0);
  minutes.forEach((tau, c) => {
    volumes[c].forEach((volume, i) => {
      if (!volume) return;
      const start = 60 * i + tau;
      const end = start + 60;
      const rate = volume / 60;
      for (let m = Math.floor(start); m < Math.ceil(end); m++) {
        curve[m] += rate * (Math.min(end, m + 1) - Math.max(start, m));
      }
    });
  });
  return curve;
}

export function peakMinute(curve: number[]): number {
  let top = 0;
  for (const v of curve) top = Math.max(top, v);
  return curve.findIndex((v) => v >= top * (1 - 1e-9));
}
