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
const SQFT_PER_ACRE = 43560;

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

export const cents = sqft => sqft / SQFT_PER_CENT;
export const acres = sqft => sqft / SQFT_PER_ACRE;
