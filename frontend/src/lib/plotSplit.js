// Splitting the layouts of the final site plan into plots (the Plan plots screen).
//
// Each part of a layout ("Layout 1", "Layout 2" … on the site plan) is split on its own:
//   total area of the part
//   − road along its sides (half of the road between layouts, or the public road edge, as on the site plan)
//   − drainage (a drain along each of those roads and both sides of every internal road, where drains are placed)
//   − internal roads between the rows of plots
//   − parks placed inside it
//   = plottable area → plots, and whatever is left is free space (to be made park / common area later).
//
// Three ways to split:
//   equal: a number of plots, all the same size, as big as still fits
//   size:  a plot size (sq.ft or cents, optional frontage), as many as fit
//   dims:  a plot of breadth (frontage, along the road) × length (depth) in ft, e.g. 30 × 40, as many as fit
// Optionally the free space left over is filled with smaller plots (fill2: { w, d }) in the same way.
import { facingPlan, planPlots } from './plotPlan.js';
import { SQFT_PER_CENT, itemBox, parkSqft, roadStrip } from './siteFeatures.js';

export const DEFAULT_DRAIN_FT = 2;
export const PART_UNITS = [{ value: 'SQFT', label: 'sq.ft' }, { value: 'CENT', label: 'cents' }];
const ASPECT = 0.75; // frontage : depth of a plot when only its area is given (30 × 40)

export const toUnit = (sqft, unit) => (unit === 'CENT' ? sqft / SQFT_PER_CENT : sqft);
export const fromUnit = (v, unit) => (unit === 'CENT' ? v * SQFT_PER_CENT : v);
const r2 = n => Math.round(n * 100) / 100;

/** A part's split settings with defaults filled in. */
export function partConfig(c = {}, layoutUnit = 'SQFT') {
  const unit = c.unit || (String(layoutUnit).toUpperCase() === 'CENT' ? 'CENT' : 'SQFT');
  return {
    unit, mode: ['equal', 'size', 'dims'].includes(c.mode) ? c.mode : 'size',
    widFt: Number(c.widFt) > 0 ? Number(c.widFt) : 30, lenFt: Number(c.lenFt) > 0 ? Number(c.lenFt) : 40,
    fill2: c.fill2 && Number(c.fill2.w) > 0 && Number(c.fill2.d) > 0 ? { w: Number(c.fill2.w), d: Number(c.fill2.d) } : null,
    count: Number(c.count) > 0 ? Math.floor(Number(c.count)) : 20,
    size: Number(c.size) > 0 ? Number(c.size) : unit === 'CENT' ? 2.75 : 1200,
    frontFt: Number(c.frontFt) > 0 ? Number(c.frontFt) : null,
    facing: ['both', 'N', 'E'].includes(c.facing) ? c.facing : 'both',
    rate: Number(c.rate) >= 0 ? Number(c.rate) || 0 : 0,
  };
}

const overlap = (a, b) => a.x0 < b.x1 - 1e-9 && b.x0 < a.x1 - 1e-9 && a.z0 < b.z1 - 1e-9 && b.z0 < a.z1 - 1e-9;
const clipArea = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0));

/** Park and drain items of the site plan as rects in land fractions. */
export function featureRects(items = [], sideFt) {
  return items.filter(it => it.type === 'park' || it.type === 'drain').map(it => {
    const b = itemBox(it, sideFt), pad = it.type === 'drain' ? 3 / sideFt : 0;
    return { type: it.type, sqft: it.type === 'park' ? parkSqft(it) : 0, x0: it.x - b.w / 2 - pad, x1: it.x + b.w / 2 + pad, z0: it.z - b.h / 2 - pad, z1: it.z + b.h / 2 + pad };
  });
}

/**
 * Split one part. rect: its place on the land (fractions); roads: sides with a road (['N', 'E']); facingSide: which way the part faces.
 * cuts: the road sides that take land from the part (not the main road outside the land).
 * sideFt: side of the land; rwFt: road width between layouts; roadFt: internal road width; drainFt: drain width (0: none).
 * feats: featureRects(…). cfg: partConfig(…). noRoads: leave out the internal roads.
 * Returns { plots, roads, drains, open, inner, stats } — plots / roads / drains / open in land fractions, plots in row order.
 */
export function splitPart({ rect, roads = [], cuts = roads, facingSide = 'E', sideFt, rwFt = 30, roadFt = 30, drainFt = DEFAULT_DRAIN_FT, feats = [], noRoads = false, cfg }) {
  const W = (rect.x1 - rect.x0) * sideFt, D = (rect.z1 - rect.z0) * sideFt, gross = W * D;
  // road strip along each road side, as drawn on the site plan
  const m = roadStrip(rwFt / 2, W, D), has = k => roads.includes(k);
  const cut = k => (cuts.includes(k) ? m / sideFt : 0);
  const inner = { x0: rect.x0 + cut('W'), x1: rect.x1 - cut('E'), z0: rect.z0 + cut('N'), z1: rect.z1 - cut('S') };
  const innerArea = (inner.x1 - inner.x0) * (inner.z1 - inner.z0) * sideFt * sideFt;
  const sideRoad = gross - innerArea;
  // drains: when any drain is placed on this part, along every road it has
  const drainsHere = drainFt > 0 && feats.some(f => f.type === 'drain' && overlap(f, rect));
  const dw = drainsHere ? Math.min(drainFt, W / 20, D / 20) : 0;
  const plotRect = { x0: inner.x0 + (has('W') ? dw / sideFt : 0), x1: inner.x1 - (has('E') ? dw / sideFt : 0), z0: inner.z0 + (has('N') ? dw / sideFt : 0), z1: inner.z1 - (has('S') ? dw / sideFt : 0) };
  const drains = [];
  if (dw) {
    const d = dw / sideFt;
    if (has('N')) drains.push({ x0: inner.x0, x1: inner.x1, z0: inner.z0, z1: inner.z0 + d });
    if (has('S')) drains.push({ x0: inner.x0, x1: inner.x1, z0: inner.z1 - d, z1: inner.z1 });
    if (has('W')) drains.push({ x0: inner.x0, x1: inner.x0 + d, z0: inner.z0 + (has('N') ? d : 0), z1: inner.z1 - (has('S') ? d : 0) });
    if (has('E')) drains.push({ x0: inner.x1 - d, x1: inner.x1, z0: inner.z0 + (has('N') ? d : 0), z1: inner.z1 - (has('S') ? d : 0) });
  }
  const PW = (plotRect.x1 - plotRect.x0) * sideFt, PD = (plotRect.z1 - plotRect.z0) * sideFt;
  const parks = feats.filter(f => f.type === 'park' && overlap(f, plotRect));
  const park = parks.reduce((s, f) => s + clipArea(f, plotRect) * sideFt * sideFt, 0);
  const R = Math.max(6, roadFt) + 2 * dw; // internal road with a drain on each side
  const { orient, single } = facingPlan(cfg.facing, facingSide === 'N' || facingSide === 'S' ? 'ew' : 'ns');
  const edge = Object.fromEntries(roads.map(k => [k, true]));
  const fr = q => ({ x0: plotRect.x0 + q.x / sideFt, x1: plotRect.x0 + (q.x + q.w) / sideFt, z0: plotRect.z0 + q.z / sideFt, z1: plotRect.z0 + (q.z + q.d) / sideFt });

  const run = (w, d) => {
    const plan = planPlots({ sideFt: PW, depthFt: PD, roadFt: R, orient, single, items: [], fill: { w, d, fw: w, fd: d }, maxFill: 3000, edge, noRoads });
    const placed = plan.placed.filter(q => !parks.some(pk => overlap(fr(q), pk)));
    return { ...plan, placed };
  };
  const dims = A => {
    const front = cfg.frontFt && cfg.mode === 'size' ? Math.min(cfg.frontFt, A) : Math.sqrt(A * ASPECT);
    return { w: front, d: A / front };
  };
  let A, plan, fixed = null;
  if (PW < 10 || PD < 10) { A = 0; plan = { placed: [], roads: [], free: null }; }
  else if (cfg.mode === 'dims') {
    A = cfg.widFt * cfg.lenFt; fixed = { w: cfg.widFt, d: cfg.lenFt };
    plan = run(cfg.widFt, cfg.lenFt);
  } else if (cfg.mode === 'size') {
    A = fromUnit(cfg.size, cfg.unit);
    const { w, d } = dims(A);
    plan = run(w, d);
  } else {
    // the biggest equal plot that still gives the number asked for
    let lo = 100, hi = Math.max(lo, (PW * PD) / Math.max(1, cfg.count)), best = null;
    for (let i = 0; i < 28; i++) {
      const mid = (lo + hi) / 2, { w, d } = dims(mid), p = run(w, d);
      if (p.placed.length >= cfg.count) { best = { A: mid, p }; lo = mid; } else hi = mid;
    }
    if (best) {
      // round the plot to half feet (smaller, so the same number still fits)
      const b = dims(best.A), w = Math.floor(b.w * 2) / 2, d = Math.floor(b.d * 2) / 2;
      A = w * d; fixed = { w, d }; plan = run(w, d);
    }
    else { A = 100; const { w, d } = dims(A); plan = run(w, d); }
    plan = { ...plan, placed: plan.placed.slice(0, cfg.count) };
  }
  const { w: pw, d: pd } = fixed || (A ? dims(A) : { w: 0, d: 0 });

  // the free space left over, split again into smaller plots (fill2) the same way: rows with their own roads
  let extra = 0;
  if (cfg.fill2 && noRoads) {
    // no internal roads: every gap counts, the ends of the rows too
    const taken = [...plan.placed, ...parks.map(k => ({ x: (k.x0 - plotRect.x0) * sideFt, z: (k.z0 - plotRect.z0) * sideFt, w: (k.x1 - k.x0) * sideFt, d: (k.z1 - k.z0) * sideFt }))];
    const more = fillGaps(PW, PD, taken, cfg.fill2, edge).map(q => ({ ...q, fw: q.sz.w, fd: q.sz.d, second: true }));
    extra = more.length;
    plan = { ...plan, placed: [...plan.placed, ...more], free: extra ? null : plan.free };
  } else if (cfg.fill2 && plan.free && plan.free.w > 10 && plan.free.d > 10) {
    const f = plan.free, e = 0.5;
    // a side of the free space has a road when it is on the layout's road edge, or an internal road runs along it
    const nextTo = k => plan.roads.some(r => (k === 'N' ? Math.abs(r.z + r.d - f.z) < e : k === 'S' ? Math.abs(r.z - (f.z + f.d)) < e : k === 'W' ? Math.abs(r.x + r.w - f.x) < e : Math.abs(r.x - (f.x + f.w)) < e)
      && (k === 'N' || k === 'S' ? r.x < f.x + f.w - e && r.x + r.w > f.x + e : r.z < f.z + f.d - e && r.z + r.d > f.z + e));
    const touch = {
      N: (f.z <= e && !!edge.N) || nextTo('N'), S: (f.z + f.d >= PD - e && !!edge.S) || nextTo('S'),
      W: (f.x <= e && !!edge.W) || nextTo('W'), E: (f.x + f.w >= PW - e && !!edge.E) || nextTo('E'),
    };
    // either way round (30 × 20 fits a strip too shallow for 20 × 30); keep the one giving more plots
    const { w, d } = cfg.fill2;
    const p2 = [[w, d], [d, w]].map(([a, b]) => planPlots({ sideFt: f.w, depthFt: f.d, roadFt: R, orient, single, items: [], fill: { w: a, d: b, fw: a, fd: b, second: true }, maxFill: 3000, edge: touch, noRoads }))
      .reduce((x, y) => (y.placed.length > x.placed.length ? y : x));
    const shift = q => ({ ...q, x: q.x + f.x, z: q.z + f.z });
    const more = p2.placed.map(shift).filter(q => !parks.some(pk => overlap(fr(q), pk)));
    if (more.length) {
      extra = more.length;
      plan = { ...plan, placed: [...plan.placed, ...more], roads: [...plan.roads, ...p2.roads.map(shift)], free: p2.free ? shift(p2.free) : null };
    }
  }

  // plots on a road at the side and the front are corner plots
  const roadRects = plan.roads.map(q => ({ x0: q.x, x1: q.x + q.w, z0: q.z, z1: q.z + q.d }));
  const touches = (b, k) => {
    const e = 0.6;
    if (k === 'N' && b.z0 <= e) return !!edge.N; if (k === 'S' && b.z1 >= PD - e) return !!edge.S;
    if (k === 'W' && b.x0 <= e) return !!edge.W; if (k === 'E' && b.x1 >= PW - e) return !!edge.E;
    return roadRects.some(r => (k === 'N' ? Math.abs(r.z1 - b.z0) < e : k === 'S' ? Math.abs(r.z0 - b.z1) < e : k === 'W' ? Math.abs(r.x1 - b.x0) < e : Math.abs(r.x0 - b.x1) < e)
      && (k === 'N' || k === 'S' ? r.x0 < b.x1 - e && r.x1 > b.x0 + e : r.z0 < b.z1 - e && r.z1 > b.z0 + e));
  };
  const plots = plan.placed.map(q => {
    const b = { x0: q.x, x1: q.x + q.w, z0: q.z, z1: q.z + q.d };
    const corner = (touches(b, 'N') || touches(b, 'S')) && (touches(b, 'E') || touches(b, 'W'));
    const fw = r2(q.fw ?? pw), fd = r2(q.fd ?? pd);
    return { ...fr(q), facing: q.facing, front: fw, depth: fd, sqft: fw * fd, corner, second: !!q.second };
  });
  const roadRectsFr = plan.roads.map(q => ({ ...fr(q), widthFt: roadFt }));
  // drains along both sides of the internal roads
  if (dw) plan.roads.forEach(q => {
    const along = q.w >= q.d, d = dw;
    const a = along ? [{ x: q.x, z: q.z, w: q.w, d }, { x: q.x, z: q.z + q.d - d, w: q.w, d }] : [{ x: q.x, z: q.z, w: d, d: q.d }, { x: q.x + q.w - d, z: q.z, w: d, d: q.d }];
    a.forEach(s => drains.push(fr(s)));
  });
  const internalRoadsAll = plan.roads.reduce((s, q) => s + q.w * q.d, 0);
  const internalRoad = R ? internalRoadsAll * (R - 2 * dw) / R : 0;
  const drain = drains.reduce((s, q) => s + (q.x1 - q.x0) * (q.z1 - q.z0) * sideFt * sideFt, 0); // along the side roads and inside the internal roads
  const plotted = plots.reduce((s, p) => s + p.sqft, 0);
  const plottable = Math.max(0, gross - sideRoad - drain - internalRoad - park);
  const left = Math.max(0, plottable - plotted);
  const open = plan.free ? [fr(plan.free)] : [];
  return {
    plots, roads: roadRectsFr, drains, open, inner,
    stats: { gross, sideRoad, drain, internalRoad, park, plottable, plotted, left, count: plots.length, extra, main: plots.length - extra, plotSqft: r2(pw) * r2(pd), front: r2(pw), depth: r2(pd) },
  };
}

/** '30 × 40 ft' */
export const sizeText = (w, d) => `${r2(w)} × ${r2(d)} ft`;

/** The largest empty rectangles of a W × D ft area around the covered ones ([{ x, z, w, d }]). */
function emptyRects(W, D, covered) {
  const e = 0.01, xs = [...new Set([0, W, ...covered.flatMap(c => [c.x, c.x + c.w])].map(x => Math.round(Math.min(W, Math.max(0, x)) * 100) / 100))].sort((a, b) => a - b);
  const byZ = [...covered].sort((a, b) => a.z - b.z), out = [];
  for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) {
    const x0 = xs[i], x1 = xs[j];
    let z = 0;
    for (const c of byZ) {
      if (c.x >= x1 - e || c.x + c.w <= x0 + e) continue;
      if (c.z > z + e) out.push({ x: x0, z, w: x1 - x0, d: c.z - z });
      z = Math.max(z, c.z + c.d);
    }
    if (D > z + e) out.push({ x: x0, z, w: x1 - x0, d: D - z });
  }
  return out;
}

/**
 * Split the open space among plots already placed into plots of w × d ft, either way round: the gap that takes the most goes first.
 * W × D: the area (ft); covered: what is taken ([{ x, z, w, d }], an internal walkway with walk: true counts as a road to face); edge: { N, E, S, W } sides with a road outside.
 * Plots are put against that road when their gap reaches it, and face it. Returns [{ x, z, w, d, facing, sz: { w: frontage, d: depth } }].
 */
export function fillGaps(W, D, covered, { w, d }, edge = {}, max = 400) {
  const out = [], e = 0.05;
  if (!(w > 0 && d > 0)) return out;
  const ways = w === d ? [[w, d]] : [[w, d], [d, w]], paths = covered.filter(c => c.walk);
  const beside = (g, k) => paths.some(p => (k === 'N' || k === 'S' ? p.x < g.x + g.w - e && p.x + p.w > g.x + e && Math.abs(k === 'N' ? p.z + p.d - g.z : p.z - g.z - g.d) < e
    : p.z < g.z + g.d - e && p.z + p.d > g.z + e && Math.abs(k === 'W' ? p.x + p.w - g.x : p.x - g.x - g.w) < e));
  while (out.length < max) {
    let best = null;
    emptyRects(W, D, [...covered, ...out]).forEach(g => ways.forEach(([a, b]) => {
      const nx = Math.floor((g.w + e) / a), nz = Math.floor((g.d + e) / b);
      if (nx * nz > 0 && (!best || nx * nz > best.nx * best.nz)) best = { g, a, b, nx, nz };
    }));
    if (!best) break;
    const { g, a, b, nx, nz } = best;
    const at = { N: (edge.N && g.z <= e) || beside(g, 'N'), S: (edge.S && g.z + g.d >= D - e) || beside(g, 'S'), W: (edge.W && g.x <= e) || beside(g, 'W'), E: (edge.E && g.x + g.w >= W - e) || beside(g, 'E') };
    const ns1 = at.N ? 'NORTH' : at.S ? 'SOUTH' : null, ew1 = at.E ? 'EAST' : at.W ? 'WEST' : null;
    const facing = (nx === 1 && nz > 1 ? ew1 || ns1 : ns1 || ew1) || (a === w ? 'NORTH' : 'EAST'); // a column faces the road beside it
    const x0 = at.E && !at.W ? g.x + g.w - nx * a : g.x, z0 = at.S && !at.N ? g.z + g.d - nz * b : g.z;
    const ns = facing === 'NORTH' || facing === 'SOUTH';
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) out.push({ x: x0 + i * a, z: z0 + k * b, w: a, d: b, facing, sz: ns ? { w: a, d: b } : { w: b, d: a } });
  }
  return out.slice(0, max);
}

/**
 * Arrangements that waste less land than plots of one size with the gaps filled: a strip along one side is kept for plots of a second,
 * smaller size, the main plots fill the rest, and the second size also goes in any gap left. One (the best) for each second size.
 * size: { w, d } of the main plots; sizes: [[w, d] …] for the second. Returns [{ w, d, main: [placed], extra: [placed], used }], most land used first.
 */
export function mixedPlans(W, D, size, sizes, edge = {}) {
  const A = size.w * size.d, sum = l => l.reduce((t, q) => t + q.w * q.d, 0), mains = new Map();
  // main plots in what is left beside a strip t ft deep on side k (null: no strip), with the rows either way
  const mainOf = (k, t) => {
    const id = `${k}${t}`;
    if (!mains.has(id)) {
      const ew = k === 'E' || k === 'W', w = k && ew ? W - t : W, d = k && !ew ? D - t : D, dx = k === 'W' ? t : 0, dz = k === 'N' ? t : 0;
      mains.set(id, w < 10 || d < 10 ? [] : ['ew', 'ns'].map(orient => planPlots({ sideFt: w, depthFt: d, orient, noRoads: true, fill: { w: size.w, d: size.d }, maxFill: 400,
        edge: { N: edge.N && !dz, W: edge.W && !dx, S: edge.S && k !== 'S', E: edge.E && k !== 'E' } }).placed.map(q => ({ ...q, x: q.x + dx, z: q.z + dz }))).filter(l => l.length));
    }
    return mains.get(id);
  };
  const sides = [edge.E || !edge.W ? 'E' : 'W', edge.S || !edge.N ? 'S' : 'N']; // against a road where there is one
  return sizes.filter(([w, d]) => w * d < A).map(([w, d]) => {
    let best = null;
    [[null, 0], ...sides.flatMap(k => [...new Set([w, d])].map(t => [k, t]))].forEach(([k, t]) => {
      mainOf(k, t).forEach(main => {
        const extra = fillGaps(W, D, main, { w, d }, edge), used = sum(main) + sum(extra);
        if (!best || used > best.used + 0.5) best = { w, d, main, extra, used };
      });
    });
    return best;
  }).filter(b => b?.extra.length).sort((a, b) => b.used - a.used || b.main.length - a.main.length);
}

/**
 * Share the open space among the plots: rows get deeper and plots wider until they fill a W × D ft area.
 * plots: [{ x, z, w, d, … }] not overlapping. isFixed(plot): keeps its size and place (saved plots); land only a fixed plot touches stays open.
 * Works row by row, then plot by plot inside each row (and so on), each taking a share of the spare land in proportion to its size.
 * Returns the plots in the same order, with new x, z, w, d.
 */
export function shareSpace(W, D, plots, isFixed = () => false) {
  const out = new Map(), e = 0.02;
  // clusters of plots along one axis: plots whose spans overlap belong together
  const clusters = (list, p, s) => {
    const res = [];
    [...list].sort((a, b) => a[p] - b[p]).forEach(q => {
      const last = res.at(-1);
      if (last && q[p] < last.to - e) { last.list.push(q); last.to = Math.max(last.to, q[p] + q[s]); } else res.push({ from: q[p], to: q[p] + q[s], list: [q] });
    });
    return res.map(c => ({ ...c, fixed: c.list.some(q => isFixed(q.src)) }));
  };
  // r: the land this group may fill
  const fill = (list, r, axis, tried) => {
    if (list.length === 1) { const [q] = list; out.set(q.src, isFixed(q.src) ? { x: q.x, z: q.z, w: q.w, d: q.d } : r); return; }
    const [p, s] = axis === 'z' ? ['z', 'd'] : ['x', 'w'], cs = clusters(list, p, s), other = axis === 'z' ? 'x' : 'z';
    if (cs.length === 1 && tried) { list.forEach(q => out.set(q.src, { x: q.x, z: q.z, w: q.w, d: q.d })); return; } // interlocked: left as it is
    // between the fixed clusters, the free ones share what is spare
    let at = r[p];
    for (let i = 0; i < cs.length;) {
      let j = i;
      while (j < cs.length && !cs[j].fixed) j++;
      const end = j < cs.length ? cs[j].from : r[p] + r[s], sum = cs.slice(i, j).reduce((t, c) => t + c.to - c.from, 0), span = end - at;
      for (let k = i; k < j; k++) {
        const c = cs[k], len = c.to - c.from, size = sum ? (len / sum) * span : len, room = { ...r, [p]: at, [s]: size };
        // move and stretch the cluster into its share, then go on inside it the other way
        fill(c.list.map(q => ({ ...q, [p]: at + ((q[p] - c.from) / len) * size, [s]: (q[s] / len) * size })), room, other, cs.length === 1);
        at += size;
      }
      if (j < cs.length) { const c = cs[j]; fill(c.list, { ...r, [p]: c.from, [s]: c.to - c.from }, other, cs.length === 1); at = c.to; j++; }
      i = j;
    }
  };
  if (plots.length) fill(plots.map(q => ({ src: q, x: q.x, z: q.z, w: q.w, d: q.d })), { x: 0, z: 0, w: W, d: D }, 'z', false);
  return plots.map(q => ({ ...q, ...out.get(q) }));
}

/**
 * The saved plan of a part now W × D ft, and how far to move it: { s, dx, dz }, or null when the part was another size.
 * was: mainStrips, land along the main road that was kept as a road when older plans were saved; their plots stay where they are on the land.
 */
function savedPlace(plotPlan, part, W, D, was) {
  let p = plotPlan;
  if (typeof p === 'string') { try { p = JSON.parse(p); } catch { return null; } }
  const s = p?.placed?.[part];
  if (!s?.at) return null;
  const fits = (w, d) => Math.abs(s.w - w) < 1 && Math.abs(s.d - d) < 1;
  if (fits(W, D)) return { s, dx: 0, dz: 0 };
  return was && fits(W - was.W - was.E, D - was.N - was.S) ? { s, dx: was.W, dz: was.N } : null;
}

/**
 * Where the plots of one part were planned (layouts.plot_plan.placed, kept when they are saved together on Add plot):
 * { [plot number]: [x, z, w, d, facing] }, or null when none are kept or the part is no longer the size they were planned in.
 */
export function savedPositions(plotPlan, part, W, D, was = null) {
  const at = savedPlace(plotPlan, part, W, D, was);
  if (!at) return null;
  return at.dx || at.dz ? Object.fromEntries(Object.entries(at.s.at).map(([no, [x, z, ...rest]]) => [no, [x + at.dx, z + at.dz, ...rest]])) : at.s.at;
}

/** The internal walkway kept with those positions: { ft, mode, rects: [{ x, z, w, d, walk }] }, or null. */
export function savedWalk(plotPlan, part, W, D, was = null) {
  const at = savedPlace(plotPlan, part, W, D, was), s = at?.s.walk;
  return s?.at?.length ? { ft: Number(s.ft), mode: s.mode || 'front', rects: s.at.map(([x, z, w, d]) => ({ x: x + at.dx, z: z + at.dz, w, d, walk: true })) } : null;
}

/** Land (sq.ft) the internal walkways of a layout's saved plots take, all its parts together. */
export function savedWalkSqft(plotPlan) {
  let p = plotPlan;
  if (typeof p === 'string') { try { p = JSON.parse(p); } catch { return 0; } }
  return Object.values(p?.placed || {}).reduce((s, x) => s + (x?.walk?.at || []).reduce((t, q) => t + q[2] * q[3], 0), 0);
}

/**
 * Rows of equal plots planned around a walkway (planPlots with walkFt), with the spare land shared out: every plot gets the same
 * extra depth and frontage and the walkways keep their width. Null when the rows are not all alike. Returns { placed (same order), walks }.
 */
export function stretchWalkRows(W, D, placed, walks, ft) {
  if (!placed.length) return null;
  const e = 0.05, ew = placed[0].facing === 'NORTH' || placed[0].facing === 'SOUTH', SU = ew ? W : D, S = ew ? D : W;
  const uv = q => (ew ? { u: q.x, v: q.z, a: q.w, b: q.d } : { u: q.z, v: q.x, a: q.d, b: q.w }), back = r => (ew ? { x: r.u, z: r.v, w: r.a, d: r.b } : { x: r.v, z: r.u, w: r.b, d: r.a });
  const P = placed.map(uv), X = walks.map(uv), along = X.filter(q => q.a >= SU - e), across = X.filter(q => q.a < SU - e);
  const vs = [...new Set(P.map(q => Math.round(q.v * 100)))].sort((a, b) => a - b), rowOf = q => vs.indexOf(Math.round(q.v * 100));
  const n = P.length / vs.length;
  if (P.some(q => Math.abs(q.a - P[0].a) > e || Math.abs(q.b - P[0].b) > e) || vs.some((_, i) => P.filter(q => rowOf(q) === i).length !== n)) return null;
  const col = new Map(vs.map((_, i) => [i, P.filter(q => rowOf(q) === i).sort((p, q) => p.u - q.u)])), first = col.get(0);
  // after which plots of a row a path runs: every one, or only the one that joins the walkways
  const gaps = first.slice(0, -1).flatMap((q, i) => (first[i + 1].u - q.u - q.a > ft - e ? [i] : []));
  if (across.length && !gaps.length) gaps.push(n - 1);
  const b = (S - along.length * ft) / vs.length, a = (SU - gaps.length * ft) / n;
  const vNew = i => i * b + along.filter(w => w.v * 100 < vs[i] + 1).length * ft;
  const out = P.map((q, i) => { const r = rowOf(q), c = col.get(r).indexOf(q); return { ...placed[i], ...back({ u: c * a + gaps.filter(g => g < c).length * ft, v: vNew(r), a, b }) }; });
  const lines = along.map(w => ({ u: 0, v: vs.filter(v => v < w.v * 100 + 1).length * b + along.filter(x => x.v < w.v - e).length * ft, a: SU, b: ft }));
  const path = [];
  gaps.forEach((g, i) => { let at = 0; [...lines].sort((p, q) => p.v - q.v).concat({ v: S, b: 0 }).forEach(q => { if (q.v - at > 0.01) path.push({ u: (g + 1) * a + i * ft, v: at, a: ft, b: q.v - at }); at = q.v + q.b; }); });
  return { placed: out, walks: [...lines, ...path].map(r => ({ ...back(r), walk: true })) };
}

/**
 * The open space of a plan with a walkway between all plots (walkMode 'all'): at the end of each row, and past the last row.
 * Each: { kind: 'end' | 'row', open: { x, z, w, d }, use: the same less the walkway that keeps new plots apart (null: too small) }.
 */
export function gridSpaces(W, D, placed, walks, ft, edge = {}) {
  if (!placed.length) return [];
  const e = 0.05, ew = placed[0].facing === 'NORTH' || placed[0].facing === 'SOUTH', SU = ew ? W : D, S = ew ? D : W;
  const uv = q => (ew ? { u: q.x, v: q.z, a: q.w, b: q.d } : { u: q.z, v: q.x, a: q.d, b: q.w }), back = r => (ew ? { x: r.u, z: r.v, w: r.a, d: r.b } : { x: r.v, z: r.u, w: r.b, d: r.a });
  const P = placed.map(q => ({ ...uv(q), facing: q.facing })), X = walks.map(uv), lines = X.filter(q => q.a >= SU - e).sort((p, q) => p.v - q.v);
  const clear = r => !X.some(q => q.u < r.u + r.a - e && r.u < q.u + q.a - e && q.v < r.v + r.b - e && r.v < q.v + q.b - e);
  const out = [], add = (kind, open, use, more) => {
    if (open.a > e && open.b > e && clear(open)) out.push({ kind, open: back(open), use: use.a >= 10 - e && use.b >= 10 - e ? back(use) : null, ...more, ew, uv: { open, use }, back });
  };
  let last = null;
  // the rows lie between the walkways that run the full width
  [...lines, { v: S, b: 0 }].reduce((from, line) => {
    const list = P.filter(q => q.v > from - e && q.v < line.v - e);
    if (list.length) {
      const end = Math.max(...list.map(q => q.u + q.a)), deep = (line.b ? line.v : Math.max(...list.map(q => q.v + q.b))) - from;
      last = { list, end, v: from + deep, gap: ft };
      add('end', { u: end, v: from, a: SU - end, b: deep }, { u: end + ft, v: from, a: SU - end - ft, b: deep }, { facing: list[0].facing, lead: { u: end, v: from, a: ft, b: deep } });
    } else if (last) last = { ...last, v: from, gap: 0 }; // a walkway already runs past the last row
    return line.v + line.b;
  }, 0);
  if (last) {
    const far = ew ? edge.S : edge.E, v = last.v, g = last.gap, cols = last.list.map(q => ({ u: q.u, a: q.a })).filter((c, i, l) => l.findIndex(x => Math.abs(x.u - c.u) < e) === i).sort((p, q) => p.u - q.u);
    if (SU - last.end - ft >= 10 - e) cols.push({ u: last.end + ft, a: SU - last.end - ft });
    add('row', { u: 0, v, a: SU, b: S - v }, { u: 0, v: v + g, a: SU, b: S - v - g }, { facing: ew ? (far ? 'SOUTH' : 'NORTH') : far ? 'EAST' : 'WEST', lead: g ? { u: 0, v, a: SU, b: g } : null, cols });
  }
  return out;
}

/**
 * Plots in that open space, each with the walkway between it and its neighbours. size: { w, d } either way round, as many as fit;
 * null: one plot as big as each space allows, in line with the plots there. Returns { plots: [{ x, z, w, d, facing, sz }], walks: [{ x, z, w, d, walk }] }.
 */
export function splitSpaces(W, D, placed, walks, ft, edge = {}, size = null) {
  const plots = [], paths = [], e = 0.005;
  gridSpaces(W, D, placed, walks, ft, edge).filter(s => s.use).forEach(s => {
    const { use } = s.uv, cells = []; // plots of this space in rows: [[{ u, v, a, b }]]
    if (!size) {
      const cols = s.kind === 'end' ? [{ u: use.u, a: use.a }] : s.cols.every((c, i) => !i || c.u - s.cols[i - 1].u - s.cols[i - 1].a > ft - 0.05) ? s.cols : [];
      if (cols.length) cells.push(cols.map(c => ({ u: c.u, v: use.v, a: c.a, b: use.b })));
    } else {
      const ways = [[size.w, size.d], [size.d, size.w]].map(([a, b]) => ({ a, b, n: Math.max(0, Math.floor((use.a + ft + e) / (a + ft))), m: Math.max(0, Math.floor((use.b + ft + e) / (b + ft))) }));
      const { a, b, n, m } = ways[1].n * ways[1].m > ways[0].n * ways[0].m ? ways[1] : ways[0];
      if (a > 0 && b > 0 && n) for (let j = 0; j < m; j++) cells.push(Array.from({ length: n }, (_, i) => ({ u: use.u + i * (a + ft), v: use.v + j * (b + ft), a, b })));
    }
    if (!cells.length) return;
    if (s.lead) paths.push(s.lead);
    cells.forEach((row, j) => {
      const end = row.at(-1).u + row.at(-1).a;
      if (j) paths.push({ u: use.u, v: row[0].v - ft, a: end - use.u, b: ft });
      row.forEach((c, i) => {
        if (i) paths.push({ u: row[i - 1].u + row[i - 1].a, v: c.v, a: c.u - row[i - 1].u - row[i - 1].a, b: c.b });
        const q = s.back(c), r2 = v => Math.floor(v * 100 + 1e-6) / 100;
        plots.push({ ...q, facing: s.facing, sz: { w: r2(c.a), d: r2(c.b) } });
      });
    });
    paths.forEach(p => { p.back ||= s.back; });
  });
  return { plots, walks: paths.map(({ back, ...r }) => ({ ...back(r), walk: true })) };
}

/** What a W × D ft area has left around the covered rects, cut into rectangles: [{ x, z, w, d }]. Exact; null when there are too many edges. */
export function openRects(W, D, covered) {
  const cuts = (n, p, s) => { const out = []; [0, n, ...covered.flatMap(c => [c[p], c[p] + c[s]])].map(v => Math.min(n, Math.max(0, v))).sort((a, b) => a - b).forEach(v => { if (!out.length || v - out.at(-1) > 0.03) out.push(v); }); return out; };
  const xs = cuts(W, 'x', 'w'), zs = cuts(D, 'z', 'd'), nx = xs.length - 1, nz = zs.length - 1;
  if (nx * nz > 250000) return null;
  const full = new Uint8Array(nx * nz), at = (l, v) => { let i = 0; while (i < l.length - 1 && l[i] < v - 0.04) i++; return i; };
  covered.forEach(c => { const x0 = at(xs, c.x), x1 = at(xs, c.x + c.w), z0 = at(zs, c.z), z1 = at(zs, c.z + c.d); for (let z = z0; z < z1; z++) full.fill(1, z * nx + x0, z * nx + x1); });
  const out = [], open = new Map();
  for (let z = 0; z <= nz; z++) {
    const runs = new Map();
    if (z < nz) for (let x = 0; x < nx;) { if (full[z * nx + x]) { x++; continue; } const s = x; while (x < nx && !full[z * nx + x]) x++; runs.set(`${s}:${x}`, [s, x]); }
    open.forEach((r, k) => { if (runs.has(k)) { r.z1 = z + 1; runs.delete(k); } else { out.push(r); open.delete(k); } });
    runs.forEach(([a, b], k) => open.set(k, { x0: a, x1: b, z0: z, z1: z + 1 }));
  }
  return out.map(r => ({ x: xs[r.x0], z: zs[r.z0], w: xs[r.x1] - xs[r.x0], d: zs[r.z1] - zs[r.z0] }));
}

/**
 * planPlots, but plots with a kept position (pos: savedPositions) go exactly there. The other plots, then the fill, go in the gaps left.
 * walks: the walkway kept with them (savedWalk rects); it stays where it was, whatever walkFt says (pinned: true).
 * apartFt: new plots keep this far from the others (a walkway between all plots).
 * items: [{ w, d, no, … }]. Same result shape as planPlots.
 */
export function layPlots({ pos = null, walks = [], apartFt = 0, ...o }) {
  const clear = list => (apartFt ? list.map(q => ({ ...q, x: q.x - apartFt, z: q.z - apartFt, w: q.w + 2 * apartFt, d: q.d + 2 * apartFt })) : list);
  const near = (a, b) => Math.abs(a - b) < 0.1;
  const at = it => { const q = it.no != null && pos?.[String(it.no)]; return q && ((near(q[2], it.w) && near(q[3], it.d)) || (near(q[2], it.d) && near(q[3], it.w))) ? q : null; };
  const items = o.items || [];
  if (!pos || !items.some(at)) return planPlots(o);
  const placed = [], later = [], unplaced = [], W = o.sideFt, D = o.depthFt;
  // with a walkway between all plots, only empty places among the saved ones are filled; splitSpaces does the land past them
  const far = (p, s) => Math.max(0, ...Object.values(pos).map(q => q[p] + q[s])), past = apartFt ? [{ x: far(0, 2), z: 0, w: W, d: D }, { x: 0, z: far(1, 3), w: W, d: D }] : [];
  items.filter(it => it.kind !== 'slot').forEach(it => { const q = at(it); if (q) placed.push({ ...it, x: q[0], z: q[1], w: q[2], d: q[3], facing: q[4] }); else later.push(it); });
  later.forEach(it => { const q = fillGaps(W, D, [...clear(placed), ...walks], it, o.edge, 1)[0]; if (q) placed.push({ ...it, ...q }); else unplaced.push(it); });
  const more = [];
  if (o.fill && apartFt) { while (more.length < (o.maxFill ?? 400)) { const q = fillGaps(W, D, [...clear([...placed, ...more]), ...walks, ...past], o.fill, o.edge, 1)[0]; if (!q) break; more.push({ ...o.fill, ...q, fill: true }); } }
  else if (o.fill) more.push(...fillGaps(W, D, [...placed, ...walks], o.fill, o.edge, o.maxFill ?? 400).map(q => ({ ...o.fill, ...q, fill: true })));
  return { placed: [...placed, ...more], roads: [], walks, pinned: true, unplaced, free: null, filled: more.length, ring: false };
}

/** Plot sizes (breadth × length, ft) offered as options on the Plan plots screen. */
export const STANDARD_SIZES = [[20, 30], [20, 40], [25, 40], [30, 30], [30, 40], [30, 50], [30, 60], [40, 40], [40, 50], [40, 60], [50, 50], [50, 80], [60, 80]];

/**
 * How each plot size splits one part: plots, area in plots, free space left, and the best smaller size to fill
 * that free space (most extra plots, then most area) with how many more plots it gives and what is still left.
 * args: splitPart's arguments without cfg; base: the part's config (unit, facing …); sizes: [[w, d] …].
 */
export function sizeOptions(args, base, sizes = STANDARD_SIZES, { bothWays = false } = {}) {
  const cfgFor = (w, d, fill2 = null) => ({ ...base, mode: 'dims', widFt: w, lenFt: d, fill2 });
  // bothWays: rows east–west (plots face N/S) and north–south (E/W), whichever gives more plot area
  const ways = bothWays ? ['N', 'E'] : [args.facingSide];
  return sizes.map(([w, d]) => {
    const tries = ways.map(fs => ({ fs, a: { ...args, facingSide: fs } })).map(t => ({ ...t, one: splitPart({ ...t.a, cfg: cfgFor(w, d) }).stats }));
    const { fs, a, one } = tries.reduce((x, y) => (y.one.plotted > x.one.plotted + 1e-6 ? y : x));
    let best = null;
    if (one.left > 0) {
      sizes.filter(([w2, d2]) => w2 * d2 < w * d && w2 * d2 <= one.left).forEach(([w2, d2]) => {
        const s2 = splitPart({ ...a, cfg: cfgFor(w, d, { w: w2, d: d2 }) }).stats;
        if (s2.extra > 0 && (!best || s2.extra * w2 * d2 > best.count * best.w * best.d)) best = { w: w2, d: d2, count: s2.extra, plotted: s2.plotted - one.plotted, left: s2.left };
      });
    }
    return { w, d, sqft: w * d, count: one.count, plotted: one.plotted, left: one.left, plottable: one.plottable, fill: best, rows: fs === 'N' || fs === 'S' ? 'ew' : 'ns' };
  });
}
