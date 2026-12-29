// The project's land drawn from its four side measurements (as on a patta / FMB sketch):
// North (top), East (right), South (bottom) and West (left), in feet or metres, and optionally the diagonal
// from the North-West corner to the South-East corner. Four sides alone do not fix a shape, so without the
// diagonal the land is drawn as the best fit: the four-sided shape with the largest area for those sides
// (its corners lie on a circle; the area is Brahmagupta's formula). With the diagonal the shape is exact.

export const SIDE_UNITS = {
  FT: { label: 'Feet', short: 'ft', toFt: 1, areaUnit: 'SQFT' },
  M: { label: 'Metres', short: 'm', toFt: 3.28084, areaUnit: 'SQM' },
};
export const SIDES = [['n', 'North'], ['e', 'East'], ['s', 'South'], ['w', 'West']];
const SQFT_PER_CENT = 435.6;

const num = v => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

/** The saved value (JSON text from the server, or the form's object) as { unit, n, e, s, w, d }; null when none. */
export function readShape(v) {
  let o = v;
  if (!o) return null;
  if (typeof o === 'string') { try { o = JSON.parse(o); } catch { return null; } }
  if (!o || typeof o !== 'object') return null;
  return { unit: o.unit === 'M' ? 'M' : 'FT', n: num(o.n), e: num(o.e), s: num(o.s), w: num(o.w), d: num(o.d) };
}

/** What is saved: the four sides (and the diagonal when entered), or null. */
export const shapeForSave = v => {
  const s = readShape(v);
  return s ? { unit: s.unit, n: s.n, e: s.e, s: s.s, w: s.w, ...(s.d > 0 ? { d: s.d } : {}) } : null;
};

/** Corner x of a triangle on base p with sides a (from the base's start) and b (from its end), and its height. */
const apex = (p, a, b) => { const x = (a * a - b * b + p * p) / (2 * p); return { x, h: Math.sqrt(Math.max(0, a * a - x * x)) }; };
const fits = (a, b, c) => a < b + c && b < a + c && c < a + b;

/**
 * The land's corners from its sides: { ok, pts: [nw, ne, se, sw] (x east, y south, in the side unit, top-left at 0,0),
 * area (unit²), sqft, diag, exact, width, depth } or { ok: false, error }.
 */
export function solveShape(shape) {
  const s = readShape(shape);
  if (!s) return { ok: false, error: '' };
  const { n, e, s: so, w, d } = s;
  if (![n, e, so, w].every(x => x > 0)) return { ok: false, error: 'Enter all four sides.' };
  const all = [n, e, so, w], total = n + e + so + w;
  if (all.some(x => x >= total - x)) return { ok: false, error: 'These sides cannot close into a shape: each side must be shorter than the other three together.' };
  let p = d > 0 ? d : null;
  if (p) {
    if (!fits(n, e, p) || !fits(so, w, p)) return { ok: false, error: 'This diagonal does not fit these sides: check the North-West to South-East diagonal.' };
  } else {
    // best fit: the corners on one circle, so the angles at the North-East and South-West corners add up to 180°
    const cos = (n * n + e * e - so * so - w * w) / (2 * (n * e + so * w));
    if (Math.abs(cos) > 1) return { ok: false, error: 'These sides cannot close into a shape.' };
    p = Math.sqrt(n * n + e * e - 2 * n * e * cos);
  }
  // the diagonal from North-West (0,0) to South-East (p,0); North-East above it, South-West below it
  const a = apex(p, n, e), b = apex(p, w, so);
  let pts = [{ x: 0, y: 0 }, { x: a.x, y: -a.h }, { x: p, y: 0 }, { x: b.x, y: b.h }];
  // turn it so the North side runs west to east along the top
  const ang = Math.atan2(pts[1].y, pts[1].x), c = Math.cos(-ang), sn = Math.sin(-ang);
  pts = pts.map(q => ({ x: q.x * c - q.y * sn, y: q.x * sn + q.y * c }));
  const minX = Math.min(...pts.map(q => q.x)), minY = Math.min(...pts.map(q => q.y));
  pts = pts.map(q => ({ x: q.x - minX, y: q.y - minY }));
  const area = Math.abs(pts.reduce((sum, q, i) => { const r = pts[(i + 1) % 4]; return sum + q.x * r.y - r.x * q.y; }, 0)) / 2;
  const toFt = SIDE_UNITS[s.unit].toFt;
  return { ok: true, shape: s, pts, area, sqft: area * toFt * toFt, diag: p, exact: !!(d > 0),
    width: Math.max(...pts.map(q => q.x)), depth: Math.max(...pts.map(q => q.y)) };
}

/**
 * The solved land's sides, clockwise from the North: { key, a, b (corners), ux, uy (along), nx, ny (outward), mid, len, ra, rb }.
 * ra / rb: 0, or at an inward (reflex) corner tan(half the turn), where a line d outside this side meets the next side's
 * line d * ra (d * rb) before the corner.
 */
export function shapeEdges({ pts }) {
  const e = [0, 1, 2, 3].map(i => {
    const a = pts[i], b = pts[(i + 1) % 4], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
    return { key: ['N', 'E', 'S', 'W'][i], a, b, ux, uy, nx: uy, ny: -ux, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, len };
  });
  const reflex = (p, q) => (p.ux * q.uy - p.uy * q.ux < -1e-9 ? Math.tan(Math.acos(Math.max(-1, Math.min(1, p.ux * q.ux + p.uy * q.uy))) / 2) : 0);
  return e.map((g, i) => ({ ...g, ra: reflex(e[(i + 3) % 4], g), rb: reflex(g, e[(i + 1) % 4]) }));
}

const polyArea = p => p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q.x * r.y - r.x * q.y; }, 0) / 2;
/** Where a polygon's label goes: its centre of area. */
export function polyCentre(p) {
  const a = polyArea(p);
  const sum = k => p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + (q[k] + r[k]) * (q.x * r.y - r.x * q.y); }, 0) / (6 * a);
  return { x: sum('x'), y: sum('y') };
}
/** The part of a polygon on one side of the line axis = at (sign 1: below it, -1: above it). */
const clip = (p, axis, at, sign) => p.flatMap((q, i) => {
  const r = p[(i + 1) % p.length], a = (q[axis] - at) * sign, b = (r[axis] - at) * sign, t = a / (a - b);
  return [...(a <= 0 ? [q] : []), ...(a * b < 0 ? [{ x: q.x + (r.x - q.x) * t, y: q.y + (r.y - q.y) * t }] : [])];
});
/** Cut an area off a polygon, from the west (axis x) or the north (axis y): [the piece, the rest]. */
const cutOff = (p, axis, area) => {
  let lo = Math.min(...p.map(q => q[axis])), hi = Math.max(...p.map(q => q[axis]));
  for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (polyArea(clip(p, axis, mid, 1)) < area) lo = mid; else hi = mid; }
  return [clip(p, axis, hi, 1), clip(p, axis, hi, -1)];
};
/**
 * The solved land divided into layouts the way the planner's square is (Land3D cutLand), each keeping its exact share of the area:
 * a 'vertical' item starts a new column west to east, a 'horizontal' one stacks south of the one before it.
 * items: [{ f: share of the land 0–1, dir }]. Returns { parts: [corners per item, or null], free: the corners left over, or null }.
 */
export function divideShape(solved, items) {
  const cols = [], parts = items.map(() => null), min = solved.area * 1e-4;
  items.forEach((it, i) => { if (it.dir === 'horizontal' && cols.length) cols[cols.length - 1].push(i); else cols.push([i]); });
  let rest = solved.pts, left = solved.area;
  cols.forEach(col => {
    const want = Math.min(left, col.reduce((s, i) => s + items[i].f, 0) * solved.area);
    if (want < min) return;
    let piece = rest;
    if (left - want > min) [piece, rest] = cutOff(rest, 'x', want); else rest = null;
    left = rest ? left - want : 0;
    let inCol = want;
    col.forEach(i => {
      const a = Math.min(inCol, items[i].f * solved.area);
      if (a < min || !piece) return;
      if (inCol - a > min) [parts[i], piece] = cutOff(piece, 'y', a); else { parts[i] = piece; piece = null; }
      inCol -= a;
    });
  });
  return { parts, free: rest };
}

export const cents = sqft => sqft / SQFT_PER_CENT;
