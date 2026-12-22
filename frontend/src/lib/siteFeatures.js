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
/** What the roads take from a layout: rect = its place on the land (fractions), roads = sides with a road → { gross, road, net, half } (sq.ft, ft). */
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

/** projects.site_features (JSON string or object) → { roadWidthFt, arch, items }. */
export function readFeatures(v) {
  let o = v;
  if (typeof v === 'string') { try { o = JSON.parse(v); } catch { o = null; } }
  if (!o || typeof o !== 'object') o = {};
  const items = Array.isArray(o.items) ? o.items.filter(it => it && ['park', 'drain', 'light'].includes(it.type)) : [];
  const n = v => (v === '' || v === null || v === undefined ? null : Number(v));
  const a = o.arch;
  const arch = a && typeof a === 'object' ? { widthFt: n(a.widthFt), heightFt: n(a.heightFt), // a size may be blank while it is typed
    ...(Number.isFinite(n(a.x)) && Number.isFinite(n(a.z)) ? { x: n(a.x), z: n(a.z), dir: a.dir === 'v' ? 'v' : 'h' } : {}) } : null; // no x / z: over the main entrance
  return { roadWidthFt: Number(o.roadWidthFt) > 0 ? Number(o.roadWidthFt) : null, arch, items };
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

/**
 * Drains and lights along every road a layout has: one drain along each road side of each layout (where its land meets
 * the road), and lights every LIGHT_GAP_FT down the middle of that road strip.
 * parts: [{ rect: {x0..z1}, inner: {x0..z1}, roads: ['N', …] }]
 */
export function alongRoads(type, parts, sideFt) {
  const out = [];
  parts.forEach(({ rect: r, inner: q, roads }) => {
    roads.forEach(k => {
      const hor = k === 'N' || k === 'S';
      const [a0, a1] = hor ? [q.x0, q.x1] : [q.z0, q.z1];
      const edge = { N: q.z0, S: q.z1, W: q.x0, E: q.x1 }[k];
      const mid = { N: (r.z0 + q.z0) / 2, S: (r.z1 + q.z1) / 2, W: (r.x0 + q.x0) / 2, E: (r.x1 + q.x1) / 2 }[k];
      const len = (a1 - a0) * sideFt;
      if (len < 5) return;
      if (type === 'drain') {
        out.push({ id: newId(), type, x: hor ? (a0 + a1) / 2 : edge, z: hor ? edge : (a0 + a1) / 2, lenFt: Math.round(len), dir: hor ? 'h' : 'v' });
        return;
      }
      const n = Math.max(1, Math.floor(len / LIGHT_GAP_FT));
      for (let i = 0; i < n; i++) {
        const t = a0 + ((i + 0.5) / n) * (a1 - a0);
        out.push({ id: newId(), type, x: hor ? t : mid, z: hor ? mid : t });
      }
    });
  });
  return out;
}
