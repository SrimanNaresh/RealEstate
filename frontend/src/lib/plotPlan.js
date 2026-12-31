// Plot plan for a layout: lays plots out the way a typical plotted layout is drawn.
//
//   ring road ═══════════════════════════════
//   ║ [A][A][A][A] ║ [A][A][A] ║   row A faces the road above it
//   ║ [B][B][B][B] ║ [B][B][B] ║   row B, back to back with A, faces the road below it
//   ║ road ═══════ cross road ═══ ║
//   ║ [A][A][A] …               ║
//
// The layout is taken as a square of its total area. Plots go along each row by their width (frontage) and
// into it by their length (depth). Existing plots are placed first (in site-number order), then the plot being
// added, then as many more plots of that size as still fit, so the plan shows how many plots the layout can take.
//
// orient 'ew': rows run east–west, so plots face NORTH (row A) or SOUTH (row B).
// orient 'ns': rows run north–south, so plots face WEST (row A) or EAST (row B).
// single: every row gets its own road instead of sitting back to back, so all plots face one way:
//   NORTH with 'ew', EAST with 'ns' (the two facings most buyers prefer). Fewer plots fit.

const FACE = { ew: ['NORTH', 'SOUTH'], ns: ['WEST', 'EAST'] };

/**
 * sideFt: east–west width of the layout; depthFt: its north–south depth (defaults to sideFt, a square). roadFt: width of the roads.
 * items: [{ w, d, ...anything }] plots in order (w = frontage, d = depth, in ft).
 * fill: { w, d } size of the extra plots to add after `items` (null for none). maxFill caps how many.
 * Like a real plotted layout: a ring road runs inside the boundary (when the layout is big enough), rows of plots sit
 * back to back between internal roads, and cross roads split long rows into blocks of about a dozen plots.
 * walkFt: an internal walkway this wide instead of internal roads: it starts along the first row when no road runs there, then rows sit
 * back to back with the walkway along every front that has no road outside (walkMode 'front'), or every row has a walkway between it and the next
 * ('rows'), or every plot has one between it and each of its neighbours, beside it and behind it ('all'), and a path across the rows joins the walkways when neither end of them meets a road. They come back as `walks`, not roads.
 * Returns { placed: [{ ...item, x, z, w, d, facing }], roads: [{ x, z, w, d }], unplaced, free: { x, z, w, d } | null, filled }
 * — all in ft from the north-west corner, x east, z south.
 */
export function planPlots({ sideFt, depthFt, roadFt = 30, orient = 'ew', items = [], fill = null, maxFill = 400, single = false, edge = {}, noRoads = false, walkFt = 0, walkMode = 'front', joinWalks = true, frontWalk = true }) {
  // edge: { N, E, S, W } true where a road already runs just outside the layout, so rows there need no road of their own
  const flipped = single && orient === 'ns';
  const START = orient === 'ns' ? (flipped ? 'E' : 'W') : 'N', END = orient === 'ns' ? (flipped ? 'W' : 'E') : 'S';
  const roadBefore = !!edge[START], roadAfter = !!edge[END];
  const walk = walkFt > 0, apart = walk && walkMode !== 'front', between = walk && walkMode === 'all'; // apart: no rows back to back
  if (apart) frontWalk = false;
  const R = walk ? walkFt : noRoads ? 0 : Math.max(1, roadFt); // noRoads: plots side by side with no roads drawn among them
  const D = depthFt > 0 ? depthFt : sideFt;
  // SU: length along the rows, S: span across them (ew: rows run east–west; ns: north–south)
  const SU = orient === 'ns' ? D : sideFt, S = orient === 'ns' ? sideFt : D;
  const face = FACE[orient] || FACE.ew;
  const typ = fill || items[0] || { w: 30, d: 40 };
  const ring = !walk && !noRoads && S >= 3 * R + 2 * (typ.d || 40) && SU >= 2 * R + 2 * (typ.w || 30);
  const U0 = ring ? R : 0, U1 = ring ? SU - R : SU; // usable span along the rows
  const LIM = ring ? S - R : S; // rows must end before this (the bottom ring road)
  const roads = [], placed = [], unplaced = [];

  // blocks along the rows, separated by cross roads
  const span = U1 - U0;
  let L = Math.min(Math.max(12 * (typ.w || 30), 240), 480);
  if (noRoads || span < 1.4 * L) L = span;
  const blocks = [];
  for (let b = U0; b < U1 - 1;) {
    let e = Math.min(b + L, U1);
    if (U1 - e < (typ.w || 30) + R) e = U1; // too little left for another block: stretch this one
    blocks.push([b, e]);
    b = e + R;
  }
  if (walk) {
    // a path across the rows, after half the plots, unless the walkways run out to a road at one end
    const n = Math.floor((SU - R) / (typ.w || 30)), k = Math.ceil(n / 2) * (typ.w || 30);
    const across = joinWalks && !between && n >= 1 && !(orient === 'ns' ? edge.N || edge.S : edge.E || edge.W);
    blocks.splice(0, blocks.length, ...(across ? [[0, k], [k + R, SU]] : [[0, SU]]));
  }

  // u: along the rows, v: across them (both from the north-west corner)
  let v = 0;
  let row = null;
  const addRoad = () => { roads.push({ u: U0, v, w: U1 - U0, d: R, internal: true }); v += R; };
  const newA = () => { if (!ring && v === 0 && roadBefore) { /* the road outside serves the first row */ } else if (!ring || v > 0) addRoad(); else v = R; row = { type: 'A', v0: v, depth: null, bi: 0, u: blocks[0]?.[0] ?? U0 }; };
  const fits = (r, d) => (ring ? r.v0 + d <= LIM + 1e-6 : r.type === 'A' || roadAfter ? r.v0 + d <= S + 1e-6 : r.v0 + d + R <= S + 1e-6);

  const place = item => {
    if (!blocks.length) return false;
    if (!row && walk) { // no road at the start: the walkway runs there, or the first row backs onto the boundary
      if (!roadBefore && frontWalk) addRoad();
      row = { type: roadBefore || frontWalk || apart ? 'A' : 'B', v0: v, depth: null, bi: 0, u: 0 };
    }
    if (!row) { if (v + (!ring && v === 0 && roadBefore ? 0 : R) >= S) return false; newA(); } // the road outside needs no room of its own
    for (let guard = 0; guard < 5000; guard++) {
      const depthOk = (row.depth !== null && item.d <= row.depth + 1e-6) || fits(row, item.d); // a deeper plot deepens the row it is in
      const blk = blocks[row.bi];
      if (blk && depthOk && row.u + item.w <= blk[1] + 1e-6) {
        placed.push({ ...item, u: row.u, v: row.v0, facing: row.type === 'A' ? face[0] : face[1] });
        row.u += item.w + (between ? R : 0);
        row.depth = Math.max(row.depth ?? 0, item.d);
        return true;
      }
      if (blk && depthOk && row.bi + 1 < blocks.length) { row.bi += 1; row.u = blocks[row.bi][0]; continue; } // next block in this row
      if (blocks.every(([b0, b1]) => item.w > b1 - b0)) return false; // wider than any block
      // move on to the next row
      if (row.depth === null) {
        if (walk) return false;
        if (row.type === 'B') { v = row.v0; if (v + R >= LIM) return false; newA(); continue; }
        return false;
      }
      const end = row.v0 + row.depth;
      if (row.type === 'A' && !single && !apart) {
        const b = { type: 'B', v0: end, depth: null, bi: 0, u: blocks[0][0] };
        if (fits(b, item.d)) { row = b; continue; }
      }
      v = end; if (v + R >= LIM || (walk && v + R + item.d > S + 1e-6)) return false; newA();
    }
    return false;
  };

  items.forEach(it => { if (!place(it)) unplaced.push(it); });
  let filled = 0;
  if (fill && fill.w > 0 && fill.d > 0) {
    while (filled < maxFill && place({ ...fill, fill: true })) filled++;
  }
  if (walk && frontWalk && !roadBefore) {
    // not when that leaves no room for plots, or when every plot can face a road without any walkway
    const alt = planPlots({ sideFt, depthFt, roadFt, orient, items, fill, maxFill, single, edge, noRoads, walkFt, walkMode, joinWalks, frontWalk: false });
    if (alt.placed.length && (!placed.length || (!alt.walks.length && alt.placed.length >= placed.length))) return alt;
    if (!placed.length) roads.length = 0;
  }
  let vEnd = v;
  if (row && row.depth !== null) {
    vEnd = row.v0 + row.depth;
    if (apart) {
      // rows with a walkway on both sides face the way most buyers prefer (north, or east); the first and last face a road when there is one
      const vs = [...new Set(placed.map(p => p.v))], one = vs.length === 1;
      if (one && !roadBefore && !roadAfter) {
        if (vEnd + R > S + 1e-6) return planPlots({ sideFt, depthFt, roadFt, orient, items, fill, maxFill, single, edge, noRoads, walkFt }); // no way to reach the plots
        v = vEnd; addRoad(); vEnd = v;
      }
      const turn = i => (i === 0 ? (roadBefore ? 0 : 1) : i === vs.length - 1 ? (roadAfter ? 1 : 0) : orient === 'ns' ? 1 : 0);
      placed.forEach(p => { p.facing = face[turn(vs.indexOf(p.v))]; });
      if (between) {
        const ends = orient === 'ns' ? edge.N || edge.S : edge.E || edge.W, lines = roads.length;
        const out = roadAfter && !roadBefore && (!ends || !lines); // the walkways meet a road only past the last row
        vs.forEach((v0, i) => {
          const list = placed.filter(p => p.v === v0).sort((p, q) => p.u - q.u), deep = Math.max(...list.map(p => p.d));
          // between the plots of the row; in a single column beside them, when the walkways across meet no road
          list.slice(0, list.length > 1 ? -1 : !ends && lines ? 1 : 0).forEach(p => { if (p.u + p.w + R <= SU + 1e-6) roads.push({ u: p.u + p.w, v: v0, w: R, d: out && i === vs.length - 1 ? S - v0 : deep }); });
        });
      }
    }
    if (!ring && row.type === 'B' && !roadAfter) { v = vEnd; addRoad(); vEnd = v; } // a back row needs its road (the ring road does it otherwise)
  }

  if (walk && blocks.length > 1) {
    // the path across the rows: out to the road when there is one, in pieces between the walkways it crosses
    const rows = [...roads], to = roadAfter && !roadBefore ? S : vEnd;
    if (rows.length < (roadBefore || roadAfter ? 1 : 2)) return planPlots({ sideFt, depthFt, roadFt, orient, items, fill, maxFill, single, edge, noRoads, walkFt, walkMode, frontWalk, joinWalks: false }); // nothing to join
    let at = 0;
    [...rows, { v: to, d: 0 }].forEach(q => { if (q.v - at > 0.01) roads.push({ u: blocks[0][1], v: at, w: R, d: q.v - at }); at = q.v + q.d; });
  }
  // ring road and cross roads
  if (ring) {
    roads.push({ u: 0, v: 0, w: SU, d: R }, { u: 0, v: S - R, w: SU, d: R }, { u: 0, v: R, w: R, d: S - 2 * R }, { u: SU - R, v: R, w: R, d: S - 2 * R });
  }
  const crossTo = ring ? (vEnd > R ? Math.min(LIM, vEnd) : R) : vEnd;
  const crossFrom = ring ? R : R;
  if (!walk && crossTo > crossFrom) for (let i = 0; i + 1 < blocks.length; i++) roads.push({ u: blocks[i][1], v: crossFrom, w: R, d: crossTo - crossFrom });

  const flip = single && orient === 'ns'; // rows with their road on the east, so plots face EAST
  const toXZ = r => {
    const q = orient === 'ns' ? { x: r.v, z: r.u, w: r.d, d: r.w } : { x: r.u, z: r.v, w: r.w, d: r.d };
    if (flip) q.x = sideFt - q.x - q.w;
    return q;
  };
  const out = placed.map(p => { const { u, v: pv, ...rest } = p; return { ...rest, ...toXZ({ u, v: pv, w: p.w, d: p.d }), ...(flip ? { facing: 'EAST' } : {}) }; });
  const roadsXZ = (noRoads || walk ? [] : roads).map(r => ({ ...toXZ(r), internal: !!r.internal }));
  const walks = walk ? roads.map(r => ({ ...toXZ(r), walk: true })) : [];
  const freeTop = Math.max(vEnd, ring ? R : 0);
  const free = LIM - freeTop > 1 ? toXZ({ u: U0, v: freeTop, w: U1 - U0, d: LIM - freeTop }) : null;
  return { placed: out, roads: roadsXZ, walks, unplaced, free, filled, ring };
}

export const FACING_SHORT = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTH_EAST: 'NE', NORTH_WEST: 'NW', SOUTH_EAST: 'SE', SOUTH_WEST: 'SW' };

const TURN = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
/** The side a drawn plot faces: its own facing (facingShort), else the way it lies on the plan. 'N', 'E' … or 'NE', 'SW' … */
export const plotSide = p => (p.facingShort in TURN ? p.facingShort : FACING_SHORT[p.facing] || null);
/**
 * The arrow on a w × h plot pointing out of the side it faces, clear of the number and size in the middle.
 * top / bottom: free height above and below that text; edge: width of the strip along the front.
 * lift: height at the bottom of the plot covered by a label, which an arrow pointing south stays above.
 * Returns { x, y: its middle from the plot's top left corner, deg: turn from north, s: size } or null when there is no room.
 */
export function facingArrow(side, w, h, top, bottom, edge = 0, lift = 0) {
  if (!(side in TURN)) return null;
  const south = side.includes('S'), room = south ? bottom - lift : top, slant = side.length > 1, up = side === 'N' || side === 'S';
  const s = Math.min((room - (up || slant ? edge : 0)) / (up ? 2 : slant ? 2.1 : 1.6), (w - edge) / (up ? 1.8 : 3.6), 34); // the arrow is 1.7 s long and 1.4 s wide
  if (!(s > 0)) return null;
  const half = up ? s * 0.95 : s, y = side === 'E' || side === 'W' ? top / 2 : south ? h - lift - edge - half : edge + half;
  return { x: up ? w / 2 : side.includes('E') ? w - edge - s * 0.98 : edge + s * 0.98, y, deg: TURN[side], s };
}
/** A customer's name on a plot `width` wide: { text, fs }, smaller to fit, then cut short; null when there is no room to read it. */
export function fitName(name, width, max, min) {
  if (!name || max < min) return null;
  const fs = Math.min(max, width / (name.length * 0.58));
  if (fs >= min) return { text: name, fs };
  const n = Math.floor(width / (min * 0.58));
  return n >= 4 ? { text: `${name.slice(0, n - 1).trim()}…`, fs: min } : null;
}
/** Outline of that arrow around its middle, pointing north (y down). */
export const arrowPoints = s => [[0, -0.85], [0.7, 0.15], [0.25, 0.15], [0.25, 0.85], [-0.25, 0.85], [-0.25, 0.15], [-0.7, 0.15]].map(([x, y]) => [x * s, y * s]);

/** Frontage (w) and depth (d) of a plot record in ft: width × length when both are known, else a square of the area. */
export function plotDims(p) {
  const L = Number(p.length_ft), Wd = Number(p.width_ft), A = Number(p.area_sqft);
  if (!p.is_irregular && L > 0 && Wd > 0) return { w: Wd, d: L };
  if (A > 0) { const s = Math.sqrt(A); return { w: s, d: s }; }
  return null;
}

/**
 * Plot numbers for plots not created yet: the lowest numbers no saved plot uses, gaps first (1, 2 when only 3 is saved, then 4, 5 …).
 * taken: site numbers already in use. Returns a function giving the next free number as a string on each call.
 */
export function freeNumbers(taken) {
  const used = new Set((taken || []).map(x => parseInt(x, 10)).filter(Number.isFinite));
  let n = 1;
  return () => { while (used.has(n)) n++; used.add(n); return String(n); };
}

/**
 * The plot numbers in use in one part of a layout (numbers restart at 1 in each part). plots: the layout's plots; nParts: how many it is split into.
 * A part numbered on from another one (17, 18 … after 1–16) keeps doing so: the lower numbers count as used. The API does the same (services/plotNumbers.js).
 */
export function takenNumbers(plots, part, nParts) {
  const nos = nParts === 1 ? plots : plots.filter(p => (Number(p.layout_part) || 1) === part), own = nos.map(p => p.site_number);
  const first = Math.min(...own.map(x => parseInt(x, 10)).filter(Number.isFinite));
  return Number.isFinite(first) ? [...own, ...plots.map(p => p.site_number).filter(x => parseInt(x, 10) < first)] : own;
}

/**
 * Plots in plot-number order, so the plan numbers them in sequence (1, 2, 3 … along the rows):
 * a missing number below the highest one here gets an empty plot of `size` in its place ({ kind: 'slot', number }),
 * unless another part of the layout already uses that number (taken). Non-numeric plot numbers (10A …) go last.
 * items: [{ w, d, no, … }] with no = the plot number (string). Returns the new list; empty plots can be numbered from it.
 */
export function inNumberOrder(items, size, taken = []) {
  const used = new Set((taken || []).map(x => parseInt(x, 10)).filter(Number.isFinite));
  const numOf = it => (/^\d+$/.test(String(it.no ?? '').trim()) ? parseInt(it.no, 10) : NaN);
  const byNo = new Map();
  items.forEach(it => { const n = numOf(it); if (Number.isFinite(n)) byNo.set(n, [...(byNo.get(n) || []), it]); });
  const top = Math.min(Math.max(0, ...byNo.keys()), 2000);
  const out = [];
  for (let n = 1; n <= top; n++) {
    if (byNo.has(n)) out.push(...byNo.get(n));
    else if (size && !used.has(n)) out.push({ w: size.w, d: size.d, kind: 'slot', number: String(n), sz: { w: size.w, d: size.d } });
  }
  [...byNo.keys()].filter(n => n > top).sort((a, b) => a - b).forEach(n => out.push(...byNo.get(n)));
  return [...out, ...items.filter(it => !Number.isFinite(numOf(it)))];
}

/** Site-number order: 1, 2, 10, 10A … */
export const siteOrder = (a, b) => (Number(a.site_number) - Number(b.site_number)) || String(a.site_number).localeCompare(String(b.site_number), undefined, { numeric: true });

/** Rows direction chosen for a layout on its plot plan ('ew' or 'ns'), remembered in this browser. */
/** 'plan' (top-down site plan) or '3d', remembered in this browser for all views. */
export function readView() { try { return localStorage.getItem('plot-view') || 'plan'; } catch { return 'plan'; } }
export function saveView(v) { try { localStorage.setItem('plot-view', v); } catch { /* ignore */ } }

/**
 * Which way a layout's plots should face, remembered in this browser per layout:
 * 'both' (back-to-back rows, most plots), 'N' (North facing only) or 'E' (East facing only).
 */
export function readFacingPref(key) { try { return (key && localStorage.getItem(`plot-facing:${key}`)) || 'both'; } catch { return 'both'; } }
export function saveFacingPref(key, v) { try { if (key) localStorage.setItem(`plot-facing:${key}`, v); } catch { /* ignore */ } }
/** Rows direction and single-sided rows for a facing choice ('both' keeps the layout's own rows direction). */
export const facingPlan = (pref, orient) => (pref === 'N' ? { orient: 'ew', single: true } : pref === 'E' ? { orient: 'ns', single: true } : { orient, single: false });
export const PREFERRED_FACING = ['NORTH', 'EAST', 'NORTH_EAST'];

export function readOrient(layoutId) {
  try { return (layoutId && localStorage.getItem(`plot-plan-orient:${layoutId}`)) || 'ew'; } catch { return 'ew'; }
}

/**
 * Splitting a layout into plots that each reach a road outside it, by the sides its roads are on:
 *   'v' vertical: plots side by side, west to east, running to the North / South road
 *   'h' horizontal: plots one below another, north to south, running to the East / West road
 * rows: how many plots deep the split may be (back to back when both sides have a road). null: no road on those sides.
 */
export const SPLIT_SIDES = { v: ['N', 'S'], h: ['E', 'W'] };
export function roadSplit(split, roads = []) {
  const sides = SPLIT_SIDES[split]?.filter(k => roads.includes(k)) || [];
  return sides.length ? { split, orient: split === 'v' ? 'ew' : 'ns', rows: sides.length, sides } : null;
}
/** The split asked for, or the other one where a layout has no road for it; null when it has no road at all. */
export const splitFor = (split, roads) => (split ? roadSplit(split, roads) || roadSplit(split === 'v' ? 'h' : 'v', roads) : null);

const SIDE_OF = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' }, FACE_OF = { N: 'NORTH', S: 'SOUTH', E: 'EAST', W: 'WEST' }, ACROSS = { N: 'S', S: 'N', E: 'W', W: 'E' };
/** Whether a plot { x, z, w, d } of a W × D ft layout lies along its road on side k (half a foot of rounding allowed). */
const onRoad = (q, k, W, D, roads) => roads.includes(k) && ({ N: q.z, S: D - q.z - q.d, W: q.x, E: W - q.x - q.w })[k] < 0.5;
/** The road sides a plot lies along: ['N', 'W'] for one on the corner of the north and west roads. */
export const roadsAt = (q, W, D, roads) => ['N', 'E', 'S', 'W'].filter(k => onRoad(q, k, W, D, roads));
/**
 * Turns the new plots whose front is on no road to a road they lie along, if any: the side the layout faces first, else north, east,
 * south, west. The plot keeps its place; its breadth is the side along its new front.
 */
export function turnToRoads(placed, W, D, roads, facing = null) {
  placed.forEach(q => {
    if (q.kind === 'existing' || !SIDE_OF[q.facing]) return;
    if (frontOnRoad(q, W, D, roads)) return;
    const at = roadsAt(q, W, D, roads), k = at.includes(facing) ? facing : at[0];
    if (!k) return;
    const quarter = (k === 'N' || k === 'S') !== (q.facing === 'NORTH' || q.facing === 'SOUTH');
    if (quarter && q.sz) q.sz = { w: q.sz.d, d: q.sz.w };
    q.facing = FACE_OF[k];
  });
}
/**
 * Turns one new plot to the facing chosen for it. The plot keeps its place; its breadth is always the side along its front, so breadth
 * and length change places when it turns a quarter (size: { w: breadth, d: length }). A corner facing (North East …) is only its name:
 * its front stays on the side the plan gave it.
 */
export function turnPlot(q, face, size) {
  q.planFacing = q.facing;
  if (!face || face === q.facing) return;
  q.chosen = true;
  if (!SIDE_OF[face]) { q.face = face; return; }
  const ns = f => f === 'NORTH' || f === 'SOUTH', z = q.sz || size;
  if (ns(face) !== ns(q.facing) && z) q.sz = { w: z.d, d: z.w };
  q.facing = face;
}
/** Whether the front of a plot is on a road outside its layout. */
export const frontOnRoad = (q, W, D, roads) => onRoad(q, SIDE_OF[q.facing], W, D, roads);
/**
 * Turns the new plots to the road: one with its back to a road and none in front faces it instead. A plot with a road at both
 * ends faces the way the layout does (`facing`: N / E / S / W), else north or east.
 */
export function faceRoads(placed, W, D, roads, facing = null) {
  placed.forEach(q => {
    const k = SIDE_OF[q.facing], o = ACROSS[k];
    if (q.kind === 'existing' || !k || !onRoad(q, o, W, D, roads)) return;
    if (!onRoad(q, k, W, D, roads) || o === facing || (k !== facing && (o === 'N' || o === 'E'))) q.facing = FACE_OF[o];
  });
}
