// Decorations on a project's site plan: parks, drainage, street lights, the main-entrance arch and the road width
// of the roads between layouts. Saved on the project as JSON (projects.site_features); placed on the layout screen.
// Positions (x, z) are fractions of the land's side: x west → east, z north → south, both 0..1.

export const SQFT_PER_CENT = 435.6;
export const DEFAULT_ROAD_FT = 30;
export const FT_PER_M = 1 / 0.3048;
/**
 * Depth (ft) of the road strip a W × D ft layout keeps along each of its road sides: half the road, as its neighbour
 * gives the other half. Never more than a third of the layout, so a narrow one keeps some land inside.
 */
export const roadStrip = (halfRoadFt, W, D) => Math.min(halfRoadFt, W / 3, D / 3);
/** Strips (ft) a layout used to keep along the main road (main: those sides), to find plots saved inside them: savedPositions. */
export const mainStrips = (main, m) => Object.fromEntries(['N', 'E', 'S', 'W'].map(k => [k, main.includes(k) ? m : 0]));
/** What the roads take from a layout: rect = its place on the land (fractions), roads = sides with a road inside the layout → { gross, road, net, half } (sq.ft, ft). */
export function roadTake(rect, roads, roadFt, sideFt) {
  const W = (rect.x1 - rect.x0) * sideFt, D = (rect.z1 - rect.z0) * sideFt, half = roadStrip(roadFt / 2, W, D);
  const cut = (a, b) => half * ((roads.includes(a) ? 1 : 0) + (roads.includes(b) ? 1 : 0));
  const gross = W * D, net = (W - cut('W', 'E')) * (D - cut('N', 'S'));
  return { gross, net, road: gross - net, half };
}
export const DEFAULT_ARCH = { widthFt: 30, heightFt: 25 };
export const WALK_COLOR = '#f48fb1'; // internal walkways between plots
export const LIGHT_GAP_FT = 80; // street light spacing when placed along all roads

export const FEATURE_TYPES = [
  { type: 'park', icon: '🌳', label: 'Park', tip: 'Drop on the plan, then set its area in sq.ft or cents' },
  { type: 'drain', icon: '💧', label: 'Drainage', tip: 'A storm-water drain; set its length and direction' },
  { type: 'light', icon: '💡', label: 'Street light', tip: 'A street light pole' },
  { type: 'arch', icon: '⛩', label: 'Entrance arch', tip: 'Drop it anywhere (near the main entrance it sits over the gate); set its width and height' },
];

/** projects.site_features (JSON string or object) → { roadWidthFt, arch, items, along }. along: the roads the `auto` items were last laid along (roadsKey). */
export function readFeatures(v) {
  let o = v;
  if (typeof v === 'string') { try { o = JSON.parse(v); } catch { o = null; } }
  if (!o || typeof o !== 'object') o = {};
  const items = Array.isArray(o.items) ? o.items.filter(it => it && ['park', 'drain', 'light'].includes(it.type)) : [];
  const n = v => (v === '' || v === null || v === undefined ? null : Number(v));
  const a = o.arch;
  const arch = a && typeof a === 'object' ? { widthFt: n(a.widthFt), heightFt: n(a.heightFt), // a size may be blank while it is typed
    ...(Number.isFinite(n(a.x)) && Number.isFinite(n(a.z)) ? { x: n(a.x), z: n(a.z), dir: a.dir === 'v' ? 'v' : 'h' } : {}) } : null; // no x / z: over the main entrance
  return { roadWidthFt: Number(o.roadWidthFt) > 0 ? Number(o.roadWidthFt) : null, arch, items, along: typeof o.along === 'string' ? o.along : null };
}

/** The arch's size to draw: blank or too small sizes fall back to the default. */
export const archSize = a => ({ ...a, widthFt: Number(a?.widthFt) >= 5 ? Number(a.widthFt) : DEFAULT_ARCH.widthFt, heightFt: Number(a?.heightFt) >= 5 ? Number(a.heightFt) : DEFAULT_ARCH.heightFt });
/** Whether the arch stands over the main entrance (it has not been moved elsewhere on the plan). */
export const archAtGate = a => !(a && Number.isFinite(a.x) && Number.isFinite(a.z));
/** The middle of the main entrance on the boundary, as land fractions. */
export const gatePoint = side => ({ S: { x: 0.5, z: 1 }, N: { x: 0.5, z: 0 }, E: { x: 1, z: 0.5 }, W: { x: 0, z: 0.5 } })[side] || { x: 0.5, z: 1 };
/**
 * The arch put at (x, z): back over the main entrance when that is near the gate, else where it was put
 * (spanning west – east unless it was turned, or it sits on a north–south road strip).
 */
export function placeArch(arch, x, z, gateSide) {
  const g = gatePoint(gateSide), base = { widthFt: arch?.widthFt ?? DEFAULT_ARCH.widthFt, heightFt: arch?.heightFt ?? DEFAULT_ARCH.heightFt };
  if (Math.hypot(x - g.x, z - g.z) < 0.07) return base;
  return { ...base, x: clamp01(x), z: clamp01(z), dir: arch?.dir || (gateSide === 'E' || gateSide === 'W' ? 'v' : 'h') };
}

export const newId = () => Math.random().toString(36).slice(2, 10);
export const parkSqft = it => (Number(it.area) > 0 ? Number(it.area) * (it.unit === 'CENT' ? SQFT_PER_CENT : 1) : 0);
const clamp01 = v => Math.min(1, Math.max(0, v));

/** A new item dropped at (x, z). A park starts at about 5% of the land (whole cents), a drain at 100 ft along the nearest road. */
export function newItem(type, x, z, totalSqft) {
  const base = { id: newId(), type, x: clamp01(x), z: clamp01(z) };
  if (type === 'park') return { ...base, area: Math.max(1, Math.round((totalSqft * 0.05) / SQFT_PER_CENT)), unit: 'CENT' };
  if (type === 'drain') return { ...base, lenFt: 100, dir: 'h' };
  return base;
}

/** Keep an item inside the land (a park keeps all of its square inside). */
export function clampItem(it, sideFt) {
  let { x, z } = it;
  if (it.type === 'park') {
    const half = Math.min(0.5, Math.sqrt(parkSqft(it)) / sideFt / 2);
    x = Math.min(1 - half, Math.max(half, x)); z = Math.min(1 - half, Math.max(half, z));
  } else { x = clamp01(x); z = clamp01(z); }
  return { ...it, x, z };
}

/** Size of an item in land fractions: { w, h } (a light is a point). */
export function itemBox(it, sideFt) {
  if (it.type === 'park') { const s = Math.min(1, Math.sqrt(parkSqft(it)) / sideFt); return { w: s, h: s }; }
  if (it.type === 'drain') { const l = Math.min(1, (Number(it.lenFt) || 0) / sideFt); return it.dir === 'v' ? { w: 0, h: l } : { w: l, h: 0 }; }
  return { w: 0, h: 0 };
}

const lightCount = lenFt => Math.max(1, Math.floor(lenFt / LIGHT_GAP_FT));

/**
 * Drains and lights along every road a layout has: one drain along each road side of each layout (where its land meets
 * the road), and lights every LIGHT_GAP_FT down the middle of that road strip. They are marked `auto`: followRoads lays
 * them again when the roads change.
 * parts: [{ rect: {x0..z1}, inner: {x0..z1}, roads: ['N', …] }]
 */
export function alongRoads(type, parts, sideFt) {
  const out = [];
  parts.forEach(({ rect: r, inner: q, roads }, p) => {
    roads.forEach(k => {
      const hor = k === 'N' || k === 'S';
      const [a0, a1] = hor ? [q.x0, q.x1] : [q.z0, q.z1];
      const edge = { N: q.z0, S: q.z1, W: q.x0, E: q.x1 }[k];
      const mid = { N: (r.z0 + q.z0) / 2, S: (r.z1 + q.z1) / 2, W: (r.x0 + q.x0) / 2, E: (r.x1 + q.x1) / 2 }[k];
      const len = (a1 - a0) * sideFt;
      if (len < 5) return;
      if (type === 'drain') {
        out.push({ id: `${type}-${p}${k}`, auto: true, type, x: hor ? (a0 + a1) / 2 : edge, z: hor ? edge : (a0 + a1) / 2, lenFt: Math.round(len), dir: hor ? 'h' : 'v' });
        return;
      }
      const n = lightCount(len);
      for (let i = 0; i < n; i++) {
        const t = a0 + ((i + 0.5) / n) * (a1 - a0);
        out.push({ id: `${type}-${p}${k}${i}`, auto: true, type, x: hor ? t : mid, z: hor ? mid : t });
      }
    });
  });
  return out;
}

/** Short key of where the roads run; it changes when a layout is split another way, resized, or given other roads. */
function roadsKey(parts) {
  const text = parts.map(({ rect: r, inner: q, roads }) => [r.x0, r.x1, r.z0, r.z1, q.x0, q.x1, q.z0, q.z1].map(v => Math.round(v * 1000)).join() + roads.join('')).join('|');
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** Whether alongRoads could have put this drain or light along a side of rect r, whatever the road width then and whichever other sides had a road. */
function wasAlong(it, r, sideFt) {
  const tol = 1 / sideFt, near = (a, b) => Math.abs(a - b) < tol;
  return ['N', 'S', 'W', 'E'].some(k => {
    const hor = k === 'N' || k === 'S';
    if (it.type === 'drain' && (it.dir === 'v') === hor) return false;
    const [t, across] = hor ? [it.x, it.z] : [it.z, it.x];
    const [a0, a1] = hor ? [r.x0, r.x1] : [r.z0, r.z1];
    const off = { N: across - r.z0, S: r.z1 - across, W: across - r.x0, E: r.x1 - across }[k];
    if (off < tol || t < a0 || t > a1) return false;
    const strip = it.type === 'drain' ? off : off * 2; // a light stands in the middle of the strip
    if (strip > Math.min(r.x1 - r.x0, r.z1 - r.z0) / 3 + tol) return false;
    return [0, strip].some(s0 => [0, strip].some(s1 => {
      const b0 = a0 + s0, b1 = a1 - s1, len = (b1 - b0) * sideFt;
      if (it.type === 'drain') return near(t, (b0 + b1) / 2) && Math.abs(Number(it.lenFt) - len) < 1.5;
      const n = lightCount(len), i = Math.round(((t - b0) / (b1 - b0)) * n - 0.5);
      return i >= 0 && i < n && near(t, b0 + ((i + 0.5) / n) * (b1 - b0));
    }));
  });
}

/**
 * The decorations with the drains and lights that were laid along all roads on the roads as they run now: when a layout is
 * split the other way (or its roads change) they are laid again. Parks and items placed by hand stay where they are.
 * splits(): every way the land could have been split, as lists of rects. Plans saved before items were marked `auto` are
 * recognised from it: the split that explains most of them is the one they were laid along.
 */
export function followRoads(feats, parts, sideFt, splits) {
  const key = roadsKey(parts);
  if (feats.along === key || !parts.length || !feats.items.some(it => it.type !== 'park')) return feats;
  let items = feats.items;
  const old = !feats.along && !items.some(it => it.auto);
  const ways = old ? splits() : [];
  ['drain', 'light'].forEach(type => {
    const all = items.filter(it => it.type === type);
    let auto = all.filter(it => it.auto);
    if (old) ways.forEach(rects => {
      const found = all.filter(it => rects.some(r => r && wasAlong(it, r, sideFt)));
      if (found.length > auto.length) auto = found;
    });
    if (!auto.length) return;
    const now = alongRoads(type, parts, sideFt), tol = 1 / sideFt;
    const inPlace = old && auto.every(it => now.some(q => Math.abs(q.x - it.x) < tol && Math.abs(q.z - it.z) < tol && (type === 'light' || q.dir === (it.dir || 'h'))));
    const gone = new Set(auto);
    items = inPlace ? items.map(it => (gone.has(it) ? { ...it, auto: true } : it)) : [...items.filter(it => !gone.has(it)), ...now];
  });
  return { ...feats, items, along: key };
}
