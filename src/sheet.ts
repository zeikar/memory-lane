import { HALF, type Pt } from './geo';
import type { MapData, Polygon, Road } from './osm';
import { KNOWN, type Piece, type Printed, type ScoreResult, highlights } from './score';

/** The help levels; `quiz` asks for one street at a time. */
export type Mode = 'quiz' | 'landmarks' | 'roads' | 'alleys' | 'buildings';

/** Which streets each help level prints, for scoring. */
export const printedFor = (mode: Mode): Printed =>
  mode === 'quiz' || mode === 'landmarks' ? 'none' : mode === 'alleys' ? 'alleys' : 'major';

/** Canvas colours. The legend in style.css uses the same values. */
export const INK = {
  paper: '#f6f7f0',
  grid: '#d3e2d0',
  gridMajor: '#b9d0b5',
  graphite: '#34383a',
  pin: '#e3342f',
  remembered: '#2350c8',
  forgotten: '#b5c0b2',
  /** Streets the round didn't ask for, under its reveal: paler than forgotten, which they aren't. */
  network: '#d3dbce',
  imaginary: '#f6a23c',
  hint: '#8a978a',
  label: '#5f6d5e',
  water: '#a6cfea',
  park: '#d6e8c4',
  wood: '#bfd9a8',
  landmark: '#3f4a40',
  rail: '#7d867b',
  building: '#e1e7da',
};

export const FONT = '"Familjen Grotesk", system-ui, sans-serif';

/** Size-relative unit: 1 at a 600 px sheet. */
const unit = (size: number) => size / 600;
/** The same for labels, which stop shrinking at about 9 px so a phone-width sheet stays readable. */
const textUnit = (size: number) => Math.max(unit(size), 0.8);

export function toPx(p: Pt, size: number): [number, number] {
  return [((p.x + HALF) / (2 * HALF)) * size, ((HALF - p.y) / (2 * HALF)) * size];
}

export function toMetres(px: number, py: number, size: number): Pt {
  return { x: (px / size) * 2 * HALF - HALF, y: HALF - (py / size) * 2 * HALF };
}

export function drawPaper(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.fillStyle = INK.paper;
  ctx.fillRect(0, 0, size, size);
  // A line every 100 m, darker through the pin. Finer than this and tracing the grid alone scores
  // on any grid-plan district.
  const step = size / 10;
  ctx.lineWidth = Math.max(1, unit(size) * 0.8);
  for (let i = 1; i < 10; i++) {
    ctx.strokeStyle = i === 5 ? INK.gridMajor : INK.grid;
    const v = Math.round(i * step) + 0.5;
    ctx.beginPath();
    ctx.moveTo(v, 0);
    ctx.lineTo(v, size);
    ctx.moveTo(0, v);
    ctx.lineTo(size, v);
    ctx.stroke();
  }
}

function path(ctx: CanvasRenderingContext2D, pts: Pt[], size: number): void {
  ctx.beginPath();
  pts.forEach((p, i) => {
    const [x, y] = toPx(p, size);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
}

/** Parks, woods, water, railways, and building footprints when asked for. */
function drawContext(ctx: CanvasRenderingContext2D, size: number, map: MapData, buildings: boolean): void {
  const u = unit(size);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.fillStyle = INK.park;
  for (const p of map.parks) fillPolygon(ctx, p, size);
  ctx.fillStyle = INK.wood;
  for (const w of map.woods) fillPolygon(ctx, w, size);
  ctx.fillStyle = INK.water;
  for (const w of map.waterAreas) fillPolygon(ctx, w, size);
  if (buildings) {
    ctx.fillStyle = INK.building;
    for (const b of map.buildings) fillPolygon(ctx, b, size);
  }
  ctx.strokeStyle = INK.water;
  ctx.lineWidth = 7 * u;
  for (const w of map.water) {
    path(ctx, w, size);
    ctx.stroke();
  }
  ctx.strokeStyle = INK.rail;
  for (const r of map.rail) {
    ctx.lineWidth = 1.6 * u;
    path(ctx, r, size);
    ctx.stroke();
    drawRailTicks(ctx, r, size);
  }
}

function fillPolygon(ctx: CanvasRenderingContext2D, poly: Polygon, size: number): void {
  ctx.beginPath();
  for (const ring of poly) {
    ring.forEach((p, i) => {
      const [x, y] = toPx(p, size);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
  ctx.fill('evenodd');
}

/** Left, top, right, bottom, in pixels. */
type Box = [number, number, number, number];

const overlap = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/** Shortens a label to fit `max` pixels, with an ellipsis. */
function fitLabel(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  const chars = [...text];
  while (chars.length > 1 && ctx.measureText(`${chars.join('').trimEnd()}…`).width > max) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

/**
 * Named places as dots with labels, to hang a memory on. A label that would collide with one
 * already placed, or run off the sheet, is left out together with its dot. Returns the space taken,
 * for the street names to keep clear of. Without `halo`, only the ink goes on: a second pass over a
 * result's lines, which keeps the names readable without cutting gaps in the lines.
 */
export function drawLandmarks(ctx: CanvasRenderingContext2D, size: number, map: MapData, halo = true): Box[] {
  const u = textUnit(size);
  // The scale bar and north arrow (drawFurniture) are already there.
  const placed: Box[] = [
    [0, size - 40 * u, 18 * u + size / 5 + 6 * u, size],
    [size - 40 * u, 0, size, 60 * u],
  ];
  ctx.save();
  ctx.font = `600 ${11 * u}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const l of map.landmarks) {
    const [x, y] = toPx(l.at, size);
    // Some names run a third of the sheet (Prague's university faculties).
    const name = fitLabel(ctx, l.name, size / 4);
    const w = ctx.measureText(name).width;
    const box: Box = [x - w / 2 - 3 * u, y - 5 * u, x + w / 2 + 3 * u, y + 20 * u];
    if (box[0] < 0 || box[2] > size || box[1] < 0 || box[3] > size) continue;
    if (placed.some((b) => overlap(box, b))) continue;
    placed.push(box);
    ctx.fillStyle = INK.paper;
    ctx.strokeStyle = INK.landmark;
    ctx.lineWidth = 1.6 * u;
    ctx.beginPath();
    // Stations get a square, mountain tops a triangle, everything else a circle.
    if (l.cls === 'railway') ctx.rect(x - 4 * u, y - 4 * u, 8 * u, 8 * u);
    else if (l.cls === 'peak') {
      ctx.moveTo(x, y - 5 * u);
      ctx.lineTo(x + 5 * u, y + 4 * u);
      ctx.lineTo(x - 5 * u, y + 4 * u);
      ctx.closePath();
    } else ctx.arc(x, y, 4 * u, 0, Math.PI * 2);
    if (halo) ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 3.5 * u;
    ctx.strokeStyle = INK.paper;
    if (halo) ctx.strokeText(name, x, y + 6 * u);
    ctx.fillStyle = INK.landmark;
    ctx.fillText(name, x, y + 6 * u);
  }
  ctx.restore();
  return placed;
}

function drawRailTicks(ctx: CanvasRenderingContext2D, pts: Pt[], size: number): void {
  const u = unit(size);
  const gap = 9 * u;
  let carry = 0;
  ctx.beginPath();
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = toPx(pts[i]!, size);
    const [bx, by] = toPx(pts[i + 1]!, size);
    const len = Math.hypot(bx - ax, by - ay);
    if (len === 0) continue;
    const nx = (-(by - ay) / len) * 3 * u;
    const ny = ((bx - ax) / len) * 3 * u;
    for (let d = gap - carry; d < len; d += gap) {
      const x = ax + ((bx - ax) * d) / len;
      const y = ay + ((by - ay) * d) / len;
      ctx.moveTo(x - nx, y - ny);
      ctx.lineTo(x + nx, y + ny);
    }
    carry = (carry + len) % gap;
  }
  ctx.stroke();
}

function drawHintRoads(ctx: CanvasRenderingContext2D, size: number, map: MapData): void {
  const u = unit(size);
  const major = map.roads.filter((r) => r.cls === 'major');
  ctx.strokeStyle = INK.hint;
  ctx.lineWidth = 2.6 * u;
  ctx.setLineDash([9 * u, 6 * u]);
  for (const r of major) {
    path(ctx, r.pts, size);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

/** The printed main roads' names, where they fit. */
const hintNames = (map: MapData): StreetNames => ({ lines: map.named.filter((r) => r.cls === 'major') });

interface StreetNames {
  lines: Road[];
  /** These streets must be named, in this colour each; the others only where there is room. */
  must?: Map<string, string>;
}

/**
 * One label per street name, along a stretch of the street straight enough to carry it, clear of
 * everything in `taken`: landmarks, the pin, and the names already written. A name with no such
 * stretch is left out, unless the street must be named: then it goes where it covers the least, or
 * level beside the street if no stretch is long enough.
 */
function labelRoads(ctx: CanvasRenderingContext2D, size: number, { lines, must }: StreetNames, taken: Box[]): void {
  const t = textUnit(size);
  const u = unit(size);
  const placed: Box[] = [...taken, [size / 2 - 8 * u, size / 2 - 23 * u, size / 2 + 8 * u, size / 2]];
  const byName = new Map<string, [number, number][][]>();
  for (const r of lines) {
    if (!r.name) continue;
    const px = r.pts.map((p) => toPx(p, size));
    const list = byName.get(r.name);
    if (list) list.push(px);
    else byName.set(r.name, [px]);
  }
  ctx.save();
  ctx.font = `500 ${11.5 * t}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  // The streets that must be named get first pick of the room.
  const names = [...byName].sort(([a], [b]) => Number(must?.has(b) ?? false) - Number(must?.has(a) ?? false));
  for (const [name, paths] of names) {
    const color = must?.get(name);
    const width = ctx.measureText(name).width;
    let best: Spot | null = null;
    const spots = paths.map((path) => spotsAlong(path, width, t));
    const longest = Math.max(...spots.map((s) => s.length));
    for (const { spots: list, length } of spots) {
      for (const spot of list) {
        // On the street proper rather than on a side branch that shares its name.
        spot.cost += cover(spot.boxes, placed, size) + 3 * (1 - length / longest);
        if (!best || spot.cost < best.cost) best = spot;
      }
    }
    if ((!best || best.cost >= COVERED) && !color) continue;
    if (!best) {
      for (const [x, y] of paths.flat()) {
        // A level label can stick out past the sheet's edge; keep it whole.
        const cx = Math.min(Math.max(x, width / 2 + 4 * t), size - width / 2 - 4 * t);
        const cy = Math.min(Math.max(y - 9 * t, 9 * t), size - 9 * t);
        const boxes: Box[] = [[cx - width / 2, cy - 7 * t, cx + width / 2, cy + 7 * t]];
        const cost = cover(boxes, placed, size);
        if (!best || cost < best.cost) best = { x: cx, y: cy, angle: 0, boxes, cost };
      }
    }
    if (!best) continue;
    placed.push(...best.boxes);
    ctx.save();
    ctx.translate(best.x, best.y);
    ctx.rotate(best.angle);
    ctx.lineWidth = 4 * t;
    ctx.strokeStyle = INK.paper;
    ctx.strokeText(name, 0, 0);
    ctx.fillStyle = color ?? INK.label;
    ctx.fillText(name, 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

/** Somewhere a street's name could go: its centre and angle, and the space it would take. */
interface Spot {
  x: number;
  y: number;
  angle: number;
  boxes: Box[];
  /** Lower is better; COVERED and up means it covers something. */
  cost: number;
}

const COVERED = 10;

/** How much of a label would cover something or fall off the sheet, in COVERED per box. */
const cover = (boxes: Box[], placed: Box[], size: number) =>
  COVERED *
  boxes.filter((b) => b[0] < 0 || b[1] < 0 || b[2] > size || b[3] > size || placed.some((q) => overlap(b, q))).length;

/** Places for a label of this width along a line, on either side, preferring straight stretches near its middle. */
function spotsAlong(path: [number, number][], width: number, t: number): { spots: Spot[]; length: number } {
  const along = [0];
  for (let i = 1; i < path.length; i++) {
    along.push(along[i - 1]! + Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]));
  }
  const total = along[along.length - 1]!;
  const point = (d: number): [number, number] => {
    let i = 1;
    while (i < along.length - 1 && along[i]! < d) i++;
    const span = along[i]! - along[i - 1]!;
    const f = span ? (d - along[i - 1]!) / span : 0;
    const [a, b] = [path[i - 1]!, path[i]!];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };
  const spots: Spot[] = [];
  const need = width * 1.1;
  for (let from = 0; from + need <= total; from += 8 * t) {
    const a = point(from);
    const b = point(from + need);
    const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const bend = 1 - chord / need;
    // Much more of a bend and the straight text visibly leaves the street.
    if (bend > 0.03) continue;
    let angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (angle > Math.PI / 2) angle -= Math.PI;
    if (angle < -Math.PI / 2) angle += Math.PI;
    for (const side of [-1, 1]) {
      const x = (a[0] + b[0]) / 2 - Math.sin(angle) * side * 8 * t;
      const y = (a[1] + b[1]) / 2 + Math.cos(angle) * side * 8 * t;
      // A tilted label's space, as a row of small boxes.
      const n = Math.max(1, Math.ceil(width / (12 * t)));
      const boxes = Array.from({ length: n }, (_, i): Box => {
        const d = ((i + 0.5) / n - 0.5) * width;
        const [cx, cy] = [x + Math.cos(angle) * d, y + Math.sin(angle) * d];
        return [cx - 6 * t, cy - 6 * t, cx + 6 * t, cy + 6 * t];
      });
      const offMiddle = Math.abs(from + need / 2 - total / 2) / total;
      spots.push({ x, y, angle, boxes, cost: bend * 30 + offMiddle + (side > 0 ? 0.3 : 0) });
    }
  }
  return { spots, length: total };
}

export function drawPin(ctx: CanvasRenderingContext2D, size: number): void {
  const u = unit(size);
  const cx = size / 2;
  const cy = size / 2;
  const r = 7 * u;
  ctx.save();
  ctx.fillStyle = INK.pin;
  ctx.beginPath();
  ctx.arc(cx, cy - 2.2 * r, r, Math.PI * 0.82, Math.PI * 0.18);
  ctx.lineTo(cx, cy);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = INK.paper;
  ctx.beginPath();
  ctx.arc(cx, cy - 2.2 * r, r * 0.38, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Scale bar and north arrow. */
export function drawFurniture(ctx: CanvasRenderingContext2D, size: number): void {
  const u = unit(size);
  const pad = 18 * u;
  const bar = size / 5; // 200 m
  ctx.save();
  ctx.strokeStyle = INK.graphite;
  ctx.fillStyle = INK.graphite;
  ctx.lineWidth = 1.5 * u;
  const y = size - pad;
  ctx.beginPath();
  ctx.moveTo(pad, y - 5 * u);
  ctx.lineTo(pad, y);
  ctx.lineTo(pad + bar, y);
  ctx.lineTo(pad + bar, y - 5 * u);
  ctx.stroke();
  ctx.font = `500 ${11 * u}px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText('200 m', pad + 4 * u, y - 4 * u);

  const nx = size - pad - 6 * u;
  const ny = pad + 4 * u;
  ctx.beginPath();
  ctx.moveTo(nx, ny);
  ctx.lineTo(nx + 6 * u, ny + 16 * u);
  ctx.lineTo(nx, ny + 12 * u);
  ctx.lineTo(nx - 6 * u, ny + 16 * u);
  ctx.closePath();
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('N', nx, ny + 19 * u);
  ctx.restore();
}

export function drawStrokes(ctx: CanvasRenderingContext2D, size: number, strokes: Pt[][]): void {
  const u = unit(size);
  ctx.save();
  ctx.strokeStyle = INK.graphite;
  ctx.globalAlpha = 0.88;
  ctx.lineWidth = 2.3 * u;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strokes) {
    path(ctx, s, size);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Everything under the player's pencil while drawing. Cached by the caller. `printed` is the side
 * streets the Side streets level prints (ScoreResult.printed).
 */
export function drawBase(
  ctx: CanvasRenderingContext2D,
  size: number,
  map: MapData | null,
  mode: Mode,
  printed: Piece[] = [],
  answered: string[] = [],
): void {
  drawPaper(ctx, size);
  if (map) {
    drawContext(ctx, size, map, mode === 'buildings');
    if (printedFor(mode) === 'major') drawHintRoads(ctx, size, map);
    drawPrintedStreets(ctx, size, printed);
    drawAnswered(ctx, size, map, answered);
    const taken = drawLandmarks(ctx, size, map);
    if (printedFor(mode) === 'major') labelRoads(ctx, size, hintNames(map), taken);
    labelRoads(ctx, size, namesOf(map, new Map(answered.map((n) => [n, INK.label]))), taken);
  }
  drawFurniture(ctx, size);
}

/**
 * Streets already asked on the one-street-at-a-time level: solid and named, so each answer becomes
 * something to find the next street by.
 */
function drawAnswered(ctx: CanvasRenderingContext2D, size: number, map: MapData, names: string[]): void {
  if (!names.length) return;
  const lines = map.named.filter((r) => r.name && names.includes(r.name));
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK.hint;
  ctx.lineWidth = Math.max(2.4 * unit(size), 1.5);
  for (const r of lines) {
    path(ctx, r.pts, size);
    ctx.stroke();
  }
  ctx.restore();
}

/** The lines of the streets that must be named, with the colour of each name. */
const namesOf = (map: MapData, must: Map<string, string>): StreetNames => ({
  lines: map.named.filter((r) => r.name && must.has(r.name)),
  must,
});

/** The side streets printed on the Side streets level: thin, solid, unnamed. */
function drawPrintedStreets(ctx: CanvasRenderingContext2D, size: number, printed: Piece[]): void {
  ctx.save();
  ctx.lineCap = 'round';
  // At least about 1 px, or they all but vanish on a phone-width sheet.
  drawPieces(ctx, size, printed, INK.hint, Math.max(1.5 * unit(size), 1.1));
  ctx.restore();
}

function drawPieces(ctx: CanvasRenderingContext2D, size: number, pieces: Piece[], color: string, width: number): void {
  if (!pieces.length) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  for (const p of pieces) {
    const [ax, ay] = toPx(p.a, size);
    const [bx, by] = toPx(p.b, size);
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
  }
  ctx.stroke();
}

/**
 * The reveal: real streets over the drawing. `progress` (0–1) is how much of the real network has
 * been inked in so far.
 */
export function drawResult(
  ctx: CanvasRenderingContext2D,
  size: number,
  map: MapData,
  mode: Mode,
  strokes: Pt[][],
  result: ScoreResult,
  progress = 1,
): void {
  drawPaper(ctx, size);
  // Every level reveals the buildings, so each street sits in its blocks.
  drawContext(ctx, size, map, true);
  // The round only scored the streets it asked for; the rest of the network goes in faintly, so
  // the reveal reads as the whole map.
  if (mode === 'quiz') drawNetwork(ctx, size, map);
  // Under the result ink, so their paper halos don't cut through it.
  const taken = drawLandmarks(ctx, size, map);
  if (printedFor(mode) === 'major') drawHintRoads(ctx, size, map);
  drawPrintedStreets(ctx, size, result.printed);
  drawAnswer(ctx, size, result, strokes, progress);
  drawLandmarks(ctx, size, map, false);
  const names = namesOf(map, resultNames(mode, result));
  if (printedFor(mode) === 'major') names.lines.push(...hintNames(map).lines);
  labelRoads(ctx, size, names, taken);
  drawPin(ctx, size);
  drawFurniture(ctx, size);
}

/**
 * The streets to name on the reveal: every one asked for on the one-street-at-a-time level, and
 * otherwise the ones the panel lists, so the player can find them. Blue for the ones they knew.
 */
function resultNames(mode: Mode, result: ScoreResult): Map<string, string> {
  const { best, forgot } = highlights(result);
  const listed = mode === 'quiz' ? result.streets.map((s) => s.name) : [...best, ...forgot];
  const known = new Set(result.streets.filter((s) => s.recall >= KNOWN).map((s) => s.name));
  return new Map(listed.map((n) => [n, known.has(n) ? INK.remembered : INK.label]));
}

/** Every street on the map, paler than the forgotten grey, the big roads a little wider. */
function drawNetwork(ctx: CanvasRenderingContext2D, size: number, map: MapData): void {
  const u = unit(size);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK.network;
  for (const r of map.roads) {
    ctx.lineWidth = (r.cls === 'major' ? 2.6 : 1.6) * u;
    path(ctx, r.pts, size);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * The real streets in result colours, with the player's lines over them and imaginary stretches
 * highlighted: the reveal's ink, and a checked question on the one-street-at-a-time level.
 * `progress` (0–1) is how much of the real network has been inked in so far. `missed` colours
 * the forgotten stretches of asked-for streets.
 */
export function drawAnswer(
  ctx: CanvasRenderingContext2D,
  size: number,
  result: ScoreResult,
  strokes: Pt[][],
  progress = 1,
  missed: string = INK.forgotten,
): void {
  const u = unit(size);
  ctx.save();
  ctx.lineCap = 'round';
  const shown = result.roadPieces.slice(0, Math.ceil(result.roadPieces.length * progress));
  // Alleys weren't asked for, so a forgotten one stays faint; a remembered one still shows.
  drawPieces(ctx, size, shown.filter((p) => !p.hit && !p.key), INK.forgotten, 1.6 * u);
  drawPieces(ctx, size, shown.filter((p) => !p.hit && p.key), missed, 3.8 * u);
  drawPieces(ctx, size, shown.filter((p) => p.hit && !p.key), INK.remembered, 2.4 * u);
  drawPieces(ctx, size, shown.filter((p) => p.hit && p.key), INK.remembered, 4.4 * u);
  ctx.globalAlpha = 0.75;
  drawPieces(ctx, size, result.strokePieces.filter((p) => !p.hit), INK.imaginary, 8 * u);
  ctx.restore();
  drawStrokes(ctx, size, strokes);
}
