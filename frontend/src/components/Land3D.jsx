// 3D view of a project's land, sized from its total area and unit.
// The WebGL scene (three.js) lives in LandScene.jsx and is loaded only when this view is shown.
// The land is drawn as a square of equal area. Layouts are laid out in columns from west to east, in order:
//   vertical:   the layout starts a new column (full height of the land)
//   horizontal: the layout stacks below the previous layout, in the same column
// e.g. 1 V, 2 V, 3 H, 4 V, 5 V, 6 H gives  | 1 | 2 / 3 | 4 | 5 / 6 |  — every layout keeps its exact share of the area.
// When plots are given, each layout's plots are drawn inside it (sold / booked ones tinted, focused ones highlighted).
import { Component, Suspense, lazy, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api.js';
import { PLOT_COLORS, TAKEN, buyerOf, label, number, saleStatus, toSqft } from '../lib/format.js';
import { FACING_SHORT, facingPlan, freeNumbers, inNumberOrder, planPlots, plotDims, readFacingPref, readOrient, readView, saveFacingPref, saveView, siteOrder, takenNumbers } from '../lib/plotPlan.js';
import { layPlots, savedPositions, savedWalk } from '../lib/plotSplit.js';
import { readShape, solveShape } from '../lib/landShape.js';
import SitePlan from './SitePlan.jsx';
import { LandShapeView } from './LandShape.jsx';
import { SIDES, SIDE_NAME, autoFacing, autoRoads, mainSides, roadLine, roadsInside, shareRoads, sidesOf } from '../lib/layoutAccess.js';
import { ErrorBox, useAsync } from './ui.jsx';
import SiteFeaturesPanel, { FeaturePalette } from './SiteFeatures.jsx';
import { Icon } from './Shell.jsx';
import { DEFAULT_ARCH, DEFAULT_ROAD_FT, alongRoads, archSize, clampItem, followRoads, mainStrips, newItem, placeArch, readFeatures, WALK_COLOR, roadStrip, roadTake } from '../lib/siteFeatures.js';

const LandScene = lazy(() => import('./LandScene.jsx'));

const STRIP_COLORS = ['#2b6cb0', '#8250df', '#0e7c86', '#6e7781', '#1a7f37', '#cf222e', '#0969da', '#9a6700']; // no orange: that marks the layout being looked at
const NEW_COLORS = ['#e8710a', '#d29922', '#bc4c00', '#c9a227']; // layouts being entered on the form
const FOCUS_COLOR = '#e8710a';
const focusColor = p => (TAKEN.includes(p.status) ? PLOT_COLORS[saleStatus(p)] : FOCUS_COLOR); // a booked or sold plot keeps its own colour

const FACE_KEY = { NORTH: 'N', EAST: 'E', SOUTH: 'S', WEST: 'W' };
/** The most common plot size among a layout's plots, as { w, d } (frontage × depth, ft). */
function commonSize(dims) {
  const seen = new Map();
  dims.forEach(d => { const k = `${Math.round(d.w * 10)}x${Math.round(d.d * 10)}`; seen.set(k, { ...d, n: (seen.get(k)?.n || 0) + 1 }); });
  return [...seen.values()].sort((a, b) => b.n - a.n)[0] || null;
}

/**
 * Plots inside every layout, in project fractions for SitePlan / LandScene.
 * A layout's saved plots go into the part they were saved in, in site-number order (one saved without a part starts in part 1 and overflows into the next);
 * whatever room is left in each part is filled with plots of the layout's usual size (30 × 40 ft when it has none yet),
 * drawn dashed and numbered after the last saved plot there (each part has its own numbers, from 1): the plots still to be created.
 * Each part keeps a strip of road along the sides it connects to, and its plots are packed inside them.
 * savedOnly: draw just the saved plots; a part without any stays an empty layout.
 * prefOf(key): 'both' | 'N' | 'E', which way the layout's plots should face (lib/plotPlan.js facingPlan).
 */
function projectPlan(strips, rects, sideFt, plots, focusIds, prefOf, rwFt = 30, savedOnly = false) {
  const focus = new Set((focusIds || []).map(x => String(x).toLowerCase()));
  const roads = [], walks = [], out = [];
  const counts = new Map(), inners = new Map(), hot = new Set(), taken = new Map(), hidden = []; // hidden: saved plots with no room on the square, { n: layout number, w, d, … }
  const groups = new Map();
  strips.forEach((st, i) => { if (rects[i]) groups.set(st.key, [...(groups.get(st.key) || []), i]); });
  groups.forEach((idx, key) => {
    const lid = strips[idx[0]].layoutId;
    const mine = lid ? plots.filter(p => String(p.layout_id).toLowerCase() === String(lid).toLowerCase()).sort(siteOrder) : [];
    // the strips whose plots were planned together keep them where they were planned; the rest are packed in number order
    const innerOf = i => {
      const st = strips[i], r = rects[i], W = (r.x1 - r.x0) * sideFt, D = (r.z1 - r.z0) * sideFt;
      const m = roadStrip(rwFt / 2, W, D), has = k => (st.cuts.includes(k) ? m / sideFt : 0);
      return { x0: r.x0 + has('W'), x1: r.x1 - has('E'), z0: r.z0 + has('N'), z1: r.z1 - has('S'), was: mainStrips(st.main, m) };
    };
    const partOf = p => Number(p.layout_part) || 1;
    const posOf = new Map();
    if (lid) idx.forEach(i => {
      const n = innerOf(i), part = strips[i].part || 1, pos = savedPositions(strips[i].layout?.plotPlan, part, (n.x1 - n.x0) * sideFt, (n.z1 - n.z0) * sideFt, n.was);
      if (pos && mine.some(p => partOf(p) === part && pos[p.site_number])) posOf.set(part, pos);
    });
    const itemOf = p => ({ ...(plotDims(p) || { w: 0, d: 0 }), plot: p, no: p.site_number });
    const loose = mine.filter(p => !posOf.has(partOf(p))).map(itemOf).filter(it => it.w > 0);
    const typ = commonSize(loose) || { w: 30, d: 40 };
    // plots that may go in any part: saved without one, or in a part that is not drawn
    const drawn = new Set(idx.map(i => strips[i].part || 1)), anyPart = p => idx.length === 1 || !p.layout_part || !drawn.has(partOf(p));
    let carry = loose.filter(it => !drawn.has(partOf(it.plot)));
    const roadW = mine.map(p => Number(p.road_width_ft)).find(x => x >= 6) || rwFt;
    const { orient, single } = facingPlan(prefOf(key), readOrient(lid));
    const fill = savedOnly ? null : { w: typ.w, d: typ.d };
    const size = `${number(Math.round(typ.w * 10) / 10)} × ${number(Math.round(typ.d * 10) / 10)} ft`;
    const noRoom = (list, n) => list.filter(it => it.plot).forEach(({ plot: p, w, d }) => {
      const size = `${number(Math.round(w * 10) / 10)} × ${number(Math.round(d * 10) / 10)} ft`, on = focus.has(String(p.id).toLowerCase()), buyer = buyerOf(p), who = buyer ? ` · ${buyer}` : '';
      hidden.push({ n, w, d, buyer, number: p.site_number, size, title: `Plot ${p.site_number} · ${size} · ${label(saleStatus(p))}${who}`,
        ...(on ? { color: focusColor(p), highlight: true, label: `Plot ${p.site_number} · ${label(saleStatus(p))}${who}` } : { tint: p.status === 'AVAILABLE' ? null : PLOT_COLORS[saleStatus(p)], tintOpacity: TAKEN.includes(p.status) ? 0.85 : 0.55 }) });
    });
    idx.forEach(i => {
      const st = strips[i];
      const inner = innerOf(i);
      const iw = (inner.x1 - inner.x0) * sideFt, idp = (inner.z1 - inner.z0) * sideFt;
      const part = st.part || 1, used = takenNumbers(mine, part, idx.length);
      taken.set(st.n, used);
      const pos = posOf.get(part), edge = Object.fromEntries(st.access.map(k => [k, true]));
      // empty plots for missing numbers, so 1, 2, 3 … run in order
      const queue = pos ? [] : inNumberOrder([...carry, ...loose.filter(it => partOf(it.plot) === part)], typ, used);
      const nextNo = freeNumbers([...used, ...queue.map(it => it.number || it.no)]);
      const plan = pos ? layPlots({ pos, walks: savedWalk(st.layout?.plotPlan, st.part || 1, iw, idp, inner.was)?.rects, sideFt: iw, depthFt: idp, items: mine.filter(p => partOf(p) === (st.part || 1)).map(itemOf).filter(it => it.w > 0), fill, maxFill: 400, edge })
        : planPlots({ sideFt: iw, depthFt: idp, roadFt: roadW, orient, single, items: queue, fill, maxFill: 400, edge });
      const out1 = (plan.unplaced || []).filter(it => it.plot), last = i === idx[idx.length - 1];
      const stay = pos ? out1 : out1.filter(it => last || !anyPart(it.plot)); // saved plots with no room here
      if (!pos) carry = out1.filter(it => !stay.includes(it));
      noRoom(stay, st.n);
      if (pos && last) noRoom(carry, st.n);
      const fr = q => ({ x0: inner.x0 + q.x / sideFt, x1: inner.x0 + (q.x + q.w) / sideFt, z0: inner.z0 + q.z / sideFt, z1: inner.z0 + (q.z + q.d) / sideFt });
      const empty = savedOnly && !plan.placed.some(q => q.plot);
      if (!empty) inners.set(st.n, inner);
      if (!empty) plan.roads.forEach(q => roads.push({ ...fr(q), widthFt: roadW }));
      (plan.walks || []).forEach(q => walks.push({ ...fr(q), widthFt: Math.round(Math.min(q.w, q.d) * 10) / 10 }));
      const c = { saved: 0, sold: 0, booked: 0, available: 0, toCreate: 0, hidden: pos ? 0 : stay.length, facing: { N: 0, E: 0, S: 0, W: 0 } };
      plan.placed.forEach(q => {
        const f = q.facing;
        if (savedOnly && !q.plot) return; // a missing number: its place stays empty
        c.facing[FACE_KEY[f]] += 1;
        if (q.fill || q.kind === 'slot') { // room for one more plot
          const nmb = q.number || nextNo();
          c.toCreate += 1;
          out.push({ ...fr(q), ghost: true, facing: f, number: nmb, facingShort: FACING_SHORT[f] || '', size, title: `Plot ${nmb} (not created yet) · ${size} · ${label(f)} facing` });
          return;
        }
        const p = q.plot, st2 = saleStatus(p);
        const d = plotDims(p), sz = d ? `${number(Math.round(d.w * 10) / 10)} × ${number(Math.round(d.d * 10) / 10)} ft` : '';
        c.saved += 1;
        if (st2 === 'BOOKED') c.booked += 1; else if (TAKEN.includes(st2)) c.sold += 1;
        if (st2 === 'AVAILABLE') c.available += 1;
        const own = p.facing || f, buyer = buyerOf(p), who = buyer ? ` · ${buyer}` : '';
        const base = { ...fr(q), facing: f, buyer, number: p.site_number, facingShort: FACING_SHORT[own] || '', size: sz, title: `Plot ${p.site_number} · ${sz} · ${label(own)} facing · ${label(st2)}${who}` };
        if (focus.has(String(p.id).toLowerCase())) {
          hot.add(st.n);
          out.push({ ...base, color: focusColor(p), highlight: true, label: `Plot ${p.site_number} · ${label(st2)}${who}` });
        } else {
          out.push({ ...base, tint: st2 === 'AVAILABLE' ? null : PLOT_COLORS[st2], tintOpacity: TAKEN.includes(st2) ? 0.85 : 0.55 });
        }
      });
      counts.set(st.n, c);
    });
  });
  return { plan: out.length || roads.length ? { roads, walks, plots: out } : null, counts, inners, hot, hidden, taken };
}

/** Directions per layout number, remembered in this browser under storageKey (e.g. per project). */
function useSplits(storageKey, fallback) {
  const key = storageKey ? `land3d-split:${storageKey}` : null;
  const read = () => { try { return (key && JSON.parse(localStorage.getItem(key))) || {}; } catch { return {}; } };
  const [dirs, setDirs] = useState(read);
  useEffect(() => { setDirs(read()); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = next => { setDirs(next); try { if (key) localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage full or blocked */ } };
  return [n => dirs[n] || fallback, save, dirs];
}

/** Lay layouts (fractions of the land, in order) out in columns: vertical starts a column, horizontal stacks below. */
function cutLand(items) {
  const cols = [];
  items.forEach((it, i) => {
    if (it.dir === 'horizontal' && cols.length) cols[cols.length - 1].push(i);
    else cols.push([i]);
  });
  const rects = new Array(items.length).fill(null);
  let x = 0;
  cols.forEach(col => {
    const w = Math.min(1 - x, col.reduce((s, i) => s + items[i].f, 0)); // column area / full height
    if (w <= 1e-6) return;
    let z = 0;
    col.forEach(i => {
      const h = Math.min(1 - z, items[i].f / w);
      rects[i] = { x0: x, x1: x + w, z0: z, z1: z + h };
      z += h;
    });
    x += w;
  });
  return { rects, free: { x0: x, x1: 1, z0: 0, z1: 1 } };
}

/** A layout part's plots: saved (sold / booked, available), still to create, and how many face each way. */
function PlotCounts({ c, hot, savedOnly }) {
  const total = c.saved + c.toCreate;
  const faces = ['N', 'E', 'S', 'W'].filter(k => c.facing[k]);
  const ne = c.facing.N + c.facing.E;
  return (
    <span className="land3d-plotcounts small">
      {hot && <span className="badge" style={{ background: FOCUS_COLOR, color: '#fff' }}>this plot is here</span>}
      <span><strong>{total}</strong> plot{total === 1 ? '' : 's'}</span>
      {c.saved > 0 && <span>{c.sold} sold · {c.booked} booked · {c.available} available{c.saved - c.sold - c.booked - c.available > 0 ? ` · ${c.saved - c.sold - c.booked - c.available} other` : ''}</span>}
      {!savedOnly && <span>{c.toCreate} still to create</span>}
      {faces.length > 0 && <span title="North and East facing plots are usually preferred">Facing {faces.map(k => `${k} ${c.facing[k]}`).join(' · ')}{total ? <> · <strong style={{ color: '#1a7f37' }}>{Math.round((ne / total) * 100)}% N/E</strong></> : null}</span>}
      {c.hidden > 0 && <span style={{ color: 'var(--red)' }}>{c.hidden} saved plot{c.hidden === 1 ? '' : 's'} did not fit</span>}
    </span>
  );
}

/**
 * Where every layout sits on the land (fractions), with its facing and road sides — the same for every view of a project.
 * dirs: choices kept in this browser (useSplits / readSplits); dirOf(n): split direction of layout n.
 * ownDirs: use the layouts' own `dir` when they have one. roadFt: width of the roads between layouts.
 * Each strip gets: roads, the sides chosen for it or a neighbour along the same road (none by default); main, its sides on a main road;
 * access, both together; cuts, the roads inside the land, which take a strip of it.
 */
export function landGeometry({ area, unit = 'ACRE', layouts = [], roadSides = null, entrance = null, dirs = {}, dirOf = null, ownDirs = false, defaultSplit = 'vertical', roadFt = DEFAULT_ROAD_FT }) {
  const ent = ['N', 'E', 'S', 'W'].includes(entrance) ? entrance : null;
  const sides = [...new Set([...String(roadSides || '').split(',').filter(Boolean), ...(ent ? [ent] : [])])]; // the main entrance always has a road
  const totalSqft = toSqft(area, unit) || 0;
  const dOf = dirOf || (n => dirs[n] || defaultSplit);
  const used = layouts.reduce((s, l) => s + (l.sqft || 0), 0);
  const scaleBy = totalSqft && used > totalSqft ? totalSqft / used : 1; // over-allocated: squeeze strips to fit
  const strips = [];
  let nNew = 0;
  layouts.forEach((l, i) => {
    if (!(l.sqft > 0) || !totalSqft) return; // not drawn, but keeps its number
    const n = i + 1;
    const tag = `Layout ${n}`;
    strips.push({ n, id: l.id, layoutId: l.layoutId || l.id, key: String(l.layoutId || l.id || l.groupKey || `n${n}`).toLowerCase(), part: l.part, name: l.name, f: (l.sqft * scaleBy) / totalSqft, dir: l.stored ? l.dir || defaultSplit : (ownDirs && l.dir) || dOf(n), sub: l.sub, layout: l,
      label: l.current ? `${tag} (${l.current === true ? 'this one' : l.current})` : tag,
      color: l.current ? NEW_COLORS[(nNew++) % NEW_COLORS.length] : STRIP_COLORS[i % STRIP_COLORS.length] });
  });
  const { rects, free } = cutLand(strips), sideFt = Math.sqrt(totalSqft);
  // plots planned when a layout had a road on every side it could: their part keeps those roads, so the plots stay where they are
  const plannedRoads = (st, r) => {
    const all = autoRoads(r, sides), cuts = roadsInside(r, all, sides), W = (r.x1 - r.x0) * sideFt, D = (r.z1 - r.z0) * sideFt, m = roadStrip(roadFt / 2, W, D);
    const n = (a, b) => cuts.filter(k => k === a || k === b).length * m;
    return cuts.length && savedPositions(st.layout.plotPlan, st.part || 1, W - n('W', 'E'), D - n('N', 'S'), mainStrips(st.main, m)) ? all : [];
  };
  // road sides: the layout's own, else chosen here, else none; facing: likewise, else worked out from where it sits
  strips.forEach((st, i) => {
    const r = rects[i], l = st.layout, kept = l.stored ? {} : dirs; // stored: saved with the layout, whatever was chosen in this browser before
    const own = v => v !== undefined && v !== null;
    st.main = r ? mainSides(r, sides) : [];
    const rv = own(l.roads) ? l.roads : l.fixedAccess ? null : kept[`r${st.n}`];
    st.ownRoads = own(rv) ? sidesOf(rv) : r ? plannedRoads(st, r) : []; // as set on this layout; st.roads below adds its neighbours'
    const fv = l.facing || (l.fixedAccess ? null : kept[`f${st.n}`]);
    st.facingAuto = !fv;
    st.autoFacing = r ? autoFacing(r, SIDES.filter(k => st.ownRoads.includes(k) || st.main.includes(k)), sides, ent) : 'E';
    st.facing = fv || st.autoFacing;
    st.fixed = !!l.fixedAccess;
    st.rect = r;
  });
  shareRoads(strips.map(st => st.ownRoads), rects).forEach((roads, i) => { const st = strips[i]; st.roads = roads; st.access = SIDES.filter(k => roads.includes(k) || st.main.includes(k)); st.cuts = rects[i] ? roadsInside(rects[i], roads, sides) : roads; });
  return { ent, sides, totalSqft, sideFt, strips, rects, free, scaleBy };
}

/** The land of each layout inside its roads, for drains and lights along all roads. */
function roadPartsOf({ strips, rects, sideFt }, rwFt) {
  return strips.map((st, i) => {
    const r = rects[i]; if (!r) return null;
    const W = (r.x1 - r.x0) * sideFt, D = (r.z1 - r.z0) * sideFt, m = roadStrip(rwFt / 2, W, D) / sideFt, has = k => (st.cuts.includes(k) ? m : 0);
    return { rect: r, inner: { x0: r.x0 + has('W'), x1: r.x1 - has('E'), z0: r.z0 + has('N'), z1: r.z1 - has('S') }, roads: st.access };
  }).filter(Boolean);
}

/** Every way the layouts could be split (the first always starts a column); with many layouts only all vertical / all horizontal. */
function allSplits(strips) {
  const n = strips.length - 1;
  const ways = n > 7 ? [() => 'vertical', () => 'horizontal'] : Array.from({ length: 2 ** Math.max(0, n) }, (_, b) => i => ((b >> (i - 1)) & 1 ? 'horizontal' : 'vertical'));
  return ways.map(dir => cutLand(strips.map((st, i) => ({ f: st.f, dir: i ? dir(i) : 'vertical' }))).rects);
}

/** projects.site_features as they lie on the land now: drains and lights laid along all roads follow the way the layouts are split. geo: landGeometry. */
export function featuresOnLand(features, geo) {
  const feats = readFeatures(features);
  return followRoads(feats, roadPartsOf(geo, feats.roadWidthFt || DEFAULT_ROAD_FT), geo.sideFt, () => allSplits(geo.strips));
}

/** The split / facing / road choices for a project's layouts kept in this browser (see useSplits). */
export function readSplits(storageKey) {
  try { return (storageKey && JSON.parse(localStorage.getItem(`land3d-split:${storageKey}`))) || {}; } catch { return {}; }
}

/**
 * The plots drawn on the square (plan) as sizes to place on the real land: Map of layout number → { items: [{ w, d (frontage × depth, ft), … }], gapFt, insets }.
 * hidden: saved plots the square had no room for, tried here as well. more: fill the room left with plots still to be created, however many the square had room for; group: the layout they are numbered in; taken: the numbers used in it.
 * gapFt: the road between rows where the plan draws none; insets: the roads along the layout's sides, as on the square.
 */
function plotsToPlace({ plan, hidden, strips, rects, inners, sideFt, gapFt, more, taken }) {
  const out = new Map();
  strips.forEach((st, i) => {
    const r = rects[i], n = inners.get(st.n) || r;
    if (!r) return;
    const within = q => { const x = (q.x0 + q.x1) / 2, z = (q.z0 + q.z1) / 2; return x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1; };
    const items = (plan.plots || []).filter(within).map(q => {
      const ew = (q.x1 - q.x0) * sideFt, ns = (q.z1 - q.z0) * sideFt, across = q.facing === 'EAST' || q.facing === 'WEST';
      const { number, buyer, size, tint, tintOpacity, ghost, must, highlight, color, label: text, title } = q;
      return { w: across ? ns : ew, d: across ? ew : ns, number, buyer, size, tint, tintOpacity, ghost, must, highlight, color, label: text, title: title?.replace(ghost ? /( · [A-Za-z ]+ facing| · (North|South|East|West)$)/ : / · [A-Za-z ]+ facing/, '') }; // which way it faces depends on the real rows
    });
    items.push(...hidden.filter(q => q.n === st.n));
    if (!items.length) return;
    if (more) {
      const like = items.find(q => q.ghost) || items[0], n = items.filter(q => q.ghost).length;
      for (let k = n; k < 400; k++) items.push({ w: like.w, d: like.d, size: like.size, ghost: true, title: `Plot (not created yet) · ${like.size}` });
    }
    const ways = [...(plan.roads || []), ...(plan.walks || [])].filter(within).map(q => q.widthFt).filter(x => x > 0);
    out.set(st.n, { items, group: more ? `${st.key}|${st.part || 1}` : null, taken: taken?.get(st.n) || [], gapFt: ways.length ? Math.min(...ways) : gapFt, fronts: st.main, insets: { N: (n.z0 - r.z0) * sideFt, S: (r.z1 - n.z1) * sideFt, W: (n.x0 - r.x0) * sideFt, E: (r.x1 - n.x1) * sideFt } });
  });
  return out;
}

/** A drawing with a column of settings on its left (under it where there is no room). side: { label, node, slim } or null. */
export function BesidePlan({ side, children }) { // the same elements with and without a side, so the drawing is not started again when it comes or goes
  return (
    <div className={side ? 'land3d-withside' : undefined}><div className={side ? `land3d-split${side.slim ? ' slim' : ''}` : undefined}>
      {side && <div className="land3d-side"><div className="land3d-side-scroll" role="group" aria-label={side.label}>{side.node}</div></div>}
      {children}
    </div></div>
  );
}

export class SceneBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

/**
 * area + unit: the land's total area (e.g. 5, 'ACRE').
 * layouts: optional [{ name, sqft, current, dir, sub }] drawn as strips across the land, numbered Layout 1, Layout 2, … in order.
 *   `current` marks the layout(s) being entered on the layout form; its text is shown after the number, e.g. 'new'.
 * Each layout can be split 'horizontal' or 'vertical' (default `defaultSplit`); the user picks it per layout under the view.
 * storageKey: remembers those choices in this browser (pass the project id).
 * Each layout also has a facing (N/E/S/W) and the sides a road connects to it ('N,E'); facing is worked out from where it
 *   sits (lib/layoutAccess.js) unless the layout's own `facing` / `roads` say otherwise, and the user can change them under the view.
 *   `fixedAccess` shows them without letting them be changed there (saved layouts: change them on the layout).
 * onLayoutChange(n, patch): when given, the layouts' own `dir`, `facing` and `roads` are used and changes made under the view
 *   ({ dir } / { facing } / { roads }, null = worked out) are reported here; return true when handled, otherwise they are kept in this browser.
 *   `sub` is shown under the layout's name on the site plan (e.g. its area and unit).
 * plots: optional plot records (with layout_id) to draw inside their layouts — layouts then need `id`.
 * focusIds: plots to highlight (e.g. the plot or booking being viewed).
 * features: decorations on the site plan (projects.site_features: parks, drains, street lights, entrance arch, road width).
 * side: settings to show beside the drawing, as BesidePlan's.
 * settingsSlot: element to show the decorations' settings in (the layout form's fields), instead of under the view.
 * summary(geo): drawn above the view from where the layouts sit now (landGeometry).
 * landShape: the land's four sides when known (landShapeOf). It then opens on the land's real shape with the layouts and plots in it at their
 *   true size (LandShapeView), with a switch to this square planner, where splits, facings, roads and decorations are changed.
 * onFeaturesChange(next): when given, they can be dragged onto the plan from a palette, moved and changed under the view.
 */
export default function Land3D({ area, unit = 'ACRE', layouts = [], height = 360, title = '3D view of the land', defaultSplit = 'vertical', storageKey, plots = null, focusIds = null, roadSides = null, onLayoutChange = null, splitLocked = false, showPlots = true, entrance = null, features = null, onFeaturesChange = null, planOverride = null, pickedN = null, hideList = false, summary = null, planHeight = null, compact = false, landShape = null, savedOnly = false, settingsSlot, side = null }) {
  const [planner, setPlanner] = useState(false);
  const [dirOf, saveDirs, dirs] = useSplits(storageKey, defaultSplit);
  const geo = landGeometry({ area, unit, layouts, roadSides, entrance, dirs, dirOf, ownDirs: !!(onLayoutChange || splitLocked), roadFt: readFeatures(features).roadWidthFt || undefined });
  const { ent, sides, totalSqft, strips, rects, free } = geo;
  const [resetKey, setResetKey] = useState(0);
  const [view, setViewState] = useState(readView);
  const setView = v => { setViewState(v); saveView(v); };
  const [noGl, setNoGl] = useState(false);
  const [prefTick, setPrefTick] = useState(0);
  const [selected, setSelected] = useState(null);
  const compass = useRef(null);
  if (!totalSqft) return null;
  const feats = featuresOnLand(features, geo);
  const editable = !!onFeaturesChange;
  const rwFt = feats.roadWidthFt || DEFAULT_ROAD_FT;
  const sideFt = Math.sqrt(totalSqft);
  const scaleBy = geo.scaleBy;
  // which way each layout's plots face: kept in this browser per layout (saved layouts by id, others per project + number)
  const prefKey = key => (/^n\d+$|^new$/.test(key) ? `${storageKey || 'form'}:${key}` : key);
  const prefOf = key => { void prefTick; return readFacingPref(prefKey(key)); };
  const setPref = (key, v) => { saveFacingPref(prefKey(key), v); setPrefTick(t => t + 1); };
  const { plan, counts, inners, hot, hidden = [], taken } = planOverride ? { plan: planOverride.plan, hidden: planOverride.hidden, counts: new Map(), inners: planOverride.inners || new Map(), hot: new Set([pickedN ?? []].flat()) }
    : showPlots ? projectPlan(strips, rects, sideFt, plots || [], focusIds, prefOf, rwFt, savedOnly) : { plan: null, counts: new Map(), inners: new Map(), hot: new Set([pickedN ?? []].flat()) };
  const areas = strips.map((s, i) => rects[i] && { label: planOverride?.notes?.get(s.n) ? `${s.label} · ${planOverride.notes.get(s.n)}` : s.label, sub: s.sub, color: s.color, facing: s.facing, roads: s.roads, cuts: s.cuts, plotted: (!savedOnly && counts.has(s.n)) || inners.has(s.n),
    inner: inners.get(s.n), hot: hot.has(s.n), ...rects[i] }).filter(Boolean);
  const actual = landShape && !planner;
  const landSwitch = landShape && (
    <div className="land3d-seg" role="group" aria-label="How the land is shown">
      <button type="button" className={`btn sm ${actual ? 'primary' : ''}`} aria-pressed={!!actual} onClick={() => setPlanner(false)}>Actual land</button>
      <button type="button" className={`btn sm ${actual ? '' : 'primary'}`} aria-pressed={!actual} onClick={() => setPlanner(true)}
        title="The land as a square of the same area: how it is split, facings, roads, parks, drains and lights">Planner view</button>
    </div>
  );
  if (actual) return (
    <div className="land3d">
      {landSwitch}
      <LandShapeView shape={landShape} area={area} unit={unit} roadSides={sides.join(',')} entrance={ent} layouts={strips} plots={plan || hidden.length > 0 ? plotsToPlace({ plan: plan || {}, hidden, strips, rects, inners, sideFt, gapFt: planOverride ? planOverride.gapFt || 0 : rwFt, more: !planOverride && !savedOnly, taken }) : null}
        title={title} summary={summary?.(geo)} height={height} planHeight={planHeight} compact={compact} side={side} />
    </div>
  );
  const freeLeft = (free.x1 - free.x0) * (free.z1 - free.z0) > 0.001;
  // a change made under the view: to the owner (onLayoutChange), else remembered in this browser
  const KEY = { dir: n => n, facing: n => `f${n}`, roads: n => `r${n}` };
  const change = changes => {
    const kept = { ...dirs };
    let keep = false;
    changes.forEach(([n, patch]) => {
      if (onLayoutChange?.(n, patch) === true) return;
      Object.entries(patch).forEach(([k, v]) => { if (v === null) delete kept[KEY[k](n)]; else kept[KEY[k](n)] = v; });
      keep = true;
    });
    if (keep) saveDirs(kept);
  };
  const setDir = (n, d) => change([[n, { dir: d }]]);
  const dirLock = s => !!s.layout.stored && !s.layout.current; // split as saved with its layout: changed on its own page
  const setAll = d => change(strips.filter(s => !dirLock(s)).map(s => [s.n, { dir: d }]));
  // the layouts whose own roads make side k of st a road: one road runs along them all, so it goes on and off for all of them
  const roadOwners = (st, k) => roadLine(strips.indexOf(st), k, rects).map(([j, s]) => ({ st: strips[j], k: s })).filter(x => x.st.ownRoads.includes(x.k));
  const toggleRoad = (st, k) => change(st.roads.includes(k) ? roadOwners(st, k).map(x => [x.st.n, { roads: x.st.ownRoads.filter(y => y !== x.k).join(',') }])
    : [[st.n, { roads: SIDES.filter(x => x === k || st.ownRoads.includes(x)).join(',') }]]);
  // why side k cannot be changed here: the road comes from a saved layout, which is changed on its own page
  const roadLock = (st, k) => { const o = roadOwners(st, k).find(x => x.st.fixed); return o ? `The road on this side comes from ${o.st.label}, a saved layout; change it there` : null; };

  // decorations: drop from the palette, move on the plan, change under the view
  const setFeats = next => onFeaturesChange?.(next);
  const gateSide = ent || ['S', 'E', 'W', 'N'].find(k => sides.includes(k)) || 'S';
  // x / z left out (a click on the palette): in the middle, the arch over the main entrance
  const addFeature = (type, x, z) => {
    if (type === 'arch') { setFeats({ ...feats, arch: x === undefined ? (feats.arch || DEFAULT_ARCH) : placeArch(feats.arch, x, z, gateSide) }); setSelected('arch'); return; }
    const it = clampItem(newItem(type, x ?? 0.5, z ?? 0.5, totalSqft), sideFt);
    setFeats({ ...feats, items: [...feats.items, it] }); setSelected(it.id);
  };
  const moveFeature = (id, x, z) => (id === 'arch' ? setFeats({ ...feats, arch: placeArch(feats.arch, x, z, gateSide) }) : setFeats({ ...feats, items: feats.items.map(it => (it.id === id ? clampItem({ ...it, x, z }, sideFt) : it)) }));
  const roadParts = roadPartsOf(geo, rwFt);
  const fillRoads = type => setFeats({ ...feats, items: [...feats.items.filter(it => it.type !== type), ...alongRoads(type, roadParts, sideFt)] });

  const placeholder = msg => <div className="land3d-canvas land3d-placeholder" style={{ height }}>{msg}</div>;
  // beside the plan on the layout form, else under the view: the layouts (facing, roads, split); and what the colours of the decorations mean
  const layoutList = strips.length > 0 && !hideList && (
      <div className="land3d-layouts">
        {strips.map(s => (
          <div key={s.n} className="land3d-layout">
            <i style={{ background: s.color }} />
            <span className="land3d-layout-name" title={s.name || undefined}><strong>{s.label}</strong>{s.name ? ` · ${s.name}` : ''}{s.sub && <span className="small muted"> · {s.sub}</span>}
              {counts.has(s.n) && <PlotCounts c={counts.get(s.n)} hot={hot.has(s.n)} savedOnly={savedOnly} />}</span>
            {counts.has(s.n) && !savedOnly && (
              <label className="land3d-access small">
                <span className="muted">Plots face</span>
                <select className="input sm" value={prefOf(s.key)} onChange={e => setPref(s.key, e.target.value)}
                  title="Back-to-back rows fit the most plots, half facing each way. North or East only gives every row its own road: every plot faces that way, a few less fit.">
                  <option value="both">Both sides of the road (most plots)</option>
                  <option value="N">North facing only</option>
                  <option value="E">East facing only</option>
                </select>
              </label>
            )}
            <div className="land3d-access">
              {s.fixed || splitLocked ? (
                <span className="small"><span className="muted">Faces</span> <strong>{SIDE_NAME[s.facing]}</strong>
                  <span className="muted"> · Road on</span> <strong>{s.roads.map(k => SIDE_NAME[k]).join(', ') || '-'}</strong></span>
              ) : (
                <>
                  <label className="small muted" htmlFor={`face-${s.n}`}>Faces</label>
                  <select id={`face-${s.n}`} className="input sm" value={s.facingAuto ? '' : s.facing} onChange={e => change([[s.n, { facing: e.target.value || null }]])}>
                    <option value="">Auto ({SIDE_NAME[s.autoFacing]})</option>
                    {SIDES.map(k => <option key={k} value={k}>{SIDE_NAME[k]}</option>)}
                  </select>
                  <span className="small muted">Road on</span>
                  <div className="land3d-seg" role="group" aria-label={`Sides of ${s.label} with a road`}>
                    {SIDES.map(k => (
                      <button key={k} type="button" className={`btn sm ${s.roads.includes(k) ? 'primary' : ''}`} aria-pressed={s.roads.includes(k)} disabled={!!roadLock(s, k)}
                        title={roadLock(s, k) || `${SIDE_NAME[k]}${rects[strips.indexOf(s)] && roadLine(strips.indexOf(s), k, rects).length > 1 ? ' (shared with the layout next to it)' : ''}`} onClick={() => toggleRoad(s, k)}>{k}</button>
                    ))}
                    {s.ownRoads.length > 0 && <button type="button" className="btn sm" title="Clear: take the roads chosen for this layout off" aria-label={`Clear the roads of ${s.label}`} onClick={() => change([[s.n, { roads: '' }]])}>✕</button>}
                  </div>
                </>
              )}
            </div>
            {splitLocked ? <span className="small muted">{s.dir === 'horizontal' ? '☰ Horizontal' : '⫼ Vertical'}</span> : <div className="land3d-seg" role="group" aria-label={`Split ${s.label}`}>
              {[['horizontal', '☰', 'Horizontal', 'Stack below the previous layout, in its column'], ['vertical', '⫼', 'Vertical', 'Start a new column']].map(([d, icon, text, tip]) => (
                <button key={d} type="button" className={`btn sm ${s.dir === d ? 'primary' : ''}`} aria-pressed={s.dir === d} disabled={dirLock(s)} onClick={() => setDir(s.n, d)} title={dirLock(s) ? 'Saved with this layout; change it on its own Edit page' : tip}>
                  <span aria-hidden="true">{icon}</span> {text}
                </button>
              ))}
            </div>}
          </div>
        ))}
        {freeLeft && <div className="land3d-layout"><i style={{ background: '#5f8f3e' }} /><span className="land3d-layout-name">Not in a layout</span></div>}
        {scaleBy < 1 && <div className="small" style={{ color: 'var(--red)' }}>Layouts add up to more than the project area; they are scaled to fit.</div>}
      </div>
    );
  const featureLegend = (feats.items.length > 0 || feats.arch) && (
      <div className="land3d-legend">
        {feats.items.some(it => it.type === 'park') && <span><i style={{ background: '#a5d47a', border: '1px solid #5d9a3a' }} />Park</span>}
        {feats.items.some(it => it.type === 'drain') && <span><i style={{ background: '#3d8fd6' }} />Drainage</span>}
        {feats.items.some(it => it.type === 'light') && <span><i style={{ background: '#ffd23f', borderRadius: '50%' }} />Street light</span>}
        {feats.arch && <span><i style={{ background: '#c96f3b' }} />Entrance arch {number(archSize(feats.arch).widthFt)} ft wide × {number(archSize(feats.arch).heightFt)} ft high</span>}
        {strips.length > 0 && <span className="muted">Roads between layouts {number(rwFt)} ft wide</span>}
      </div>
    );
  const beside = editable && layoutList;
  return (
    <div className="land3d">
      {landSwitch}
      <div className="land3d-head">
        <h3>{title}</h3>
        <div className="land3d-tools">
          {strips.length > 1 && !splitLocked && !strips.every(dirLock) && (
            <div className="land3d-seg" role="group" aria-label="Split all layouts">
              <span className="small muted">All</span>
              <button type="button" className="btn sm" onClick={() => setAll('horizontal')} title="All layouts stacked north to south in one column">☰ Horizontal</button>
              <button type="button" className="btn sm" onClick={() => setAll('vertical')} title="Every layout its own column, side by side west to east">⫼ Vertical</button>
            </div>
          )}
          <div className="land3d-seg" role="group" aria-label="View">
            <button type="button" className={`btn sm ${view === 'plan' ? 'primary' : ''}`} aria-pressed={view === 'plan'} onClick={() => setView('plan')}>Site plan</button>
            <button type="button" className={`btn sm ${view === '3d' ? 'primary' : ''}`} aria-pressed={view === '3d'} onClick={() => setView('3d')}>3D</button>
          </div>
          <button type="button" className="btn sm" onClick={() => setResetKey(n => n + 1)}>Reset view</button>
        </div>
      </div>
      {summary?.(geo)}
      {editable && <FeaturePalette onAdd={type => addFeature(type)} view={view} />}
      <BesidePlan side={beside ? { label: 'Layout settings', node: layoutList } : side}>
      <div className="land3d-stage" role="img"
        aria-label={`${number(area)} ${label(unit)} of land, shown as a square about ${number(Math.round(sideFt))} ft on each side. Drag to rotate, scroll to zoom.`}>
        {view === 'plan' ? <SitePlan sideFt={sideFt} areas={areas} plan={plan} free={freeLeft ? free : null} freeLabel={strips.length ? 'Not in a layout' : 'Land'} roadSides={sides} entrance={ent} height={planHeight || Math.max(height, 560)} resetKey={resetKey}
          features={feats} editable={editable} selected={selected} onSelect={setSelected} onDropItem={addFeature} onMoveItem={moveFeature} />
          : noGl ? <TiltView height={height} resetKey={resetKey} compassRef={compass} onRetry={() => setNoGl(false)}>
            {size => <SitePlan sideFt={sideFt} areas={areas} plan={plan} free={freeLeft ? free : null} freeLabel={strips.length ? 'Not in a layout' : 'Land'} roadSides={sides} entrance={ent} height={size} features={feats} />}
          </TiltView> : (
          <SceneBoundary fallback={placeholder('The 3D view could not be shown.')}>
            <Suspense fallback={placeholder('Loading 3D view…')}>
              <LandScene sideFt={sideFt} areas={areas} plan={plan} roadSides={sides} entrance={ent} features={feats} free={freeLeft ? free : null} height={height} resetKey={resetKey} onError={() => setNoGl(true)}
                onAzimuth={a => { if (compass.current) compass.current.style.transform = `rotate(${a}rad)`; }} />
            </Suspense>
          </SceneBoundary>
        )}
        {view === '3d' && <div className="land3d-compass" aria-hidden="true"><div ref={compass}><span>N</span></div></div>}
        <div className="land3d-hint">{view === 'plan' ? `Scroll or +/− to zoom · drag to move · double-click to reset · ${editable ? 'drag a park, drain or light to move it' : 'hover a plot for details'}` : noGl ? 'Drag to turn and tilt · scroll to zoom · double-click to reset' : 'Drag to rotate · scroll to zoom · right-drag to move'}</div>
      </div>
      </BesidePlan>
      {editable && settingsSlot && createPortal(
        <SiteFeaturesPanel inForm feats={feats} onChange={setFeats} selected={selected} onSelect={setSelected} onFill={fillRoads} hasRoads={roadParts.some(p => p.roads.length)} />, settingsSlot)}
      {editable ? settingsSlot !== undefined ? featureLegend : (
        <details className="card card-pad summary-card land3d-settings">
          <summary>
            <span className="summary-card-text">
              <h2>Roads, parks and drainage settings</h2>
              <span className="small muted">{selected ? 'Click to change or remove the item picked on the plan.' : 'Click to change the road width, entrance arch, parks, drainage and street lights.'}</span>
            </span>
            <span className="summary-card-caret" aria-hidden="true"><Icon name="chevron" size={20} /></span>
          </summary>
          <SiteFeaturesPanel feats={feats} onChange={setFeats} selected={selected} onSelect={setSelected} onFill={fillRoads} hasRoads={roadParts.some(p => p.roads.length)} />
          {featureLegend}
        </details>
      ) : layoutList}
      {plan && !planOverride && (
        <div className="land3d-legend">
          {plan.plots.some(q => q.highlight && q.color === FOCUS_COLOR) && <span><i style={{ background: FOCUS_COLOR }} />{focusIds.length > 1 ? 'These plots' : 'This plot'}</span>}
          <span><i style={{ background: view === 'plan' ? '#f3e1bd' : '#74ad45' }} />Available</span>
          {!savedOnly && <span><i style={{ background: '#f7f1e2', border: '1px dashed #8a7a5c' }} />Still to create</span>}
          {plan.walks?.length > 0 && <span><i style={{ background: WALK_COLOR }} />Internal walkway</span>}
          {view === 'plan' && <span><i style={{ background: '#1a7f37' }} />Front on the road: North / East (preferred)</span>}
          {view === 'plan' && <span><i style={{ background: '#c69026' }} />South / West</span>}
          {['UNDER_FOLLOWUP', 'HOLD', 'BOOKED', 'SOLD', 'REGISTERED', 'BLOCKED'].map(st => <span key={st}><i style={{ background: PLOT_COLORS[st] }} />{label(st)}</span>)}
        </div>
      )}
      {!editable && featureLegend}
      {!compact && <div className="small muted">Shown as a square of the same area with a compound wall and access road for scale; the real boundary may differ.
        {strips.length > 0 && ' Layouts are placed in order, west to east: Vertical starts a new column, Horizontal stacks below the previous layout in the same column. No layout has an inside road until you choose its sides under Road on. Facing is worked out from where each layout sits until you change it; the arrow on the plan shows it.'}
        {plan && savedOnly && ' Only the plots already saved are drawn. Positions are indicative, not from the approved drawing.'}
        {plan && !planOverride && !savedOnly && ' Each layout is filled with plots: saved plots first in site-number order, then dashed plots of its usual size (30 × 40 ft when it has none) to show how many more fit. Positions are indicative, not from the approved drawing.'}</div>}
    </div>
  );
}

/** '50 cents', '20,000 sq.ft' */
const UNIT_TEXT = { SQFT: ['sq.ft', 'sq.ft'], SQM: ['sq.m', 'sq.m'], CENT: ['cent', 'cents'], ACRE: ['acre', 'acres'], GROUND: ['ground', 'grounds'], HECTARE: ['hectare', 'hectares'], ARE: ['are', 'ares'] };
export const areaText = (v, unit) => {
  const u = UNIT_TEXT[String(unit || 'SQFT').toUpperCase()] || [label(unit).toLowerCase(), label(unit).toLowerCase()];
  return `${number(Number(v))} ${Number(v) === 1 ? u[0] : u[1]}`;
};

/** The project's planned layouts (projects.layout_plan, a JSON string or an array) → [{ name, area, unit, dir }]. */
export function readLayoutPlan(v) {
  let a = v;
  if (typeof v === 'string') { try { a = JSON.parse(v); } catch { a = null; } }
  return Array.isArray(a) ? a.filter(x => x && typeof x === 'object') : [];
}

/** Planned layouts as Land3D layouts: each keeps its own area and unit, and its own split direction. */
export function plannedLayouts(plan) {
  return readLayoutPlan(plan).map((x, i) => ({
    name: x.name || '', sqft: toSqft(x.area, x.unit) || 0, dir: x.dir || 'vertical', facing: x.facing || null, roads: x.roads ?? null,
    sub: Number(x.area) > 0 ? areaText(x.area, x.unit) : null, _i: i,
  }));
}

/** A project's saved layouts as Land3D layouts, in order, each split into its parts. current: { [layoutId]: text } shown after a layout's number, or { [`${layoutId}|${part}`]: text } for one of its parts. */
export function projectLayouts(p, current = {}) {
  return (p?.layouts || []).filter(l => l.status !== 'ARCHIVED').flatMap(l => splitParts(l, {
    id: l.id, name: `${l.name || ''}${l.layout_code ? ` (${l.layout_code})` : ''}`.trim(), sqft: toSqft(l.total_area, l.area_unit) || 0,
    sub: l.total_area ? areaText(l.total_area, l.area_unit) : null, current: current[String(l.id).toLowerCase()],
    facing: l.facing || null, roads: l.road_sides ?? null, fixedAccess: true, plotPlan: l.plot_plan,
  }).map(x => ({ ...x, current: x.current ?? current[`${String(l.id).toLowerCase()}|${x.part || 1}`] })));
}

/**
 * A project's land with its layouts and its saved plots drawn inside them, and no others (sold / booked plots solid).
 * project: as GET /projects/:id returns it. focusIds: plots to highlight. showPlots: false draws the layouts only. current: as projectLayouts takes it.
 */
export function ProjectLand3D({ project: p, focusIds = null, current = {}, height = 380, title, showPlots = true }) {
  const { data: plotsRes } = useAsync(() => (showPlots && p?.id ? api.get('/plots', { project_id: p.id, all: '1' }) : Promise.resolve(null)), [p?.id, showPlots]);
  if (!p || !(Number(p.total_area) > 0)) return null;
  const plots = Array.isArray(plotsRes) ? plotsRes : plotsRes?.data || [];
  const real = projectLayouts(p, current);
  const planned = real.length ? [] : plannedLayouts(p.layout_plan);
  return <Land3D area={Number(p.total_area)} unit={p.area_unit || 'ACRE'} layouts={real.length ? real : planned} plots={plots} focusIds={focusIds} height={height}
    storageKey={p.id} title={title} roadSides={p.road_sides} entrance={p.entrance_side} splitLocked={planned.length > 0} features={p.site_features} landShape={landShapeOf(p)} showPlots={showPlots} savedOnly />;
}

/** The real shape of a project's land (its four sides), or null when only its total area is known. */
export const landShapeOf = p => { const s = readShape(p?.land_shape); return s && solveShape(s).ok ? s : null; };

/** A project's land on the layout page: its real shape with every layout in it (layoutId marked, no plots), or the square view when only the area is known. */
export function LayoutLand({ projectId, layoutId }) {
  const { data: p, loading, error } = useAsync(() => api.get(`/projects/${projectId}`), [projectId]);
  if (error) return <ErrorBox error={error} />;
  if (loading && !p) return <div className="card empty">Loading the land…</div>;
  if (!(Number(p?.total_area) > 0)) return <div className="card empty">This project has no total area yet; add it on the project to see its land here.</div>;
  return <div className="card card-pad"><ProjectLand3D project={p} showPlots={false} current={{ [String(layoutId).toLowerCase()]: true }} title={`The land of ${p.name}`} /></div>;
}

/**
 * Under the layout form: the project's land in 3D with its other layouts and the one being entered,
 * so you can see how the project's total area is split. layoutId: the layout being edited (left out of "others").
 */
const MAX_SPLIT = 50;
/** No. of layouts (1–50) from the form or a saved layout. */
const partsOf = v => Math.max(1, Math.min(MAX_SPLIT, Math.floor(Number(v) || 1)));
/**
 * A saved layout as Land3D layouts: split into its "No. of layouts" equal parts (each its own layout on the view,
 * facing worked out per part, no road sides until they are chosen under the view). Its plots are drawn in the first part.
 */
function splitParts(l, item) {
  const n = partsOf(l.layouts_count), access = readAccess(l.plot_plan);
  if (n === 1) return [access ? { ...item, stored: true, dir: access[0]?.dir || null } : item];
  return Array.from({ length: n }, (_, i) => ({
    ...item, id: i === 0 ? item.id : undefined, layoutId: item.id, part: i + 1, name: `${item.name} – part ${i + 1}`, sqft: item.sqft / n,
    sub: l.total_area ? areaText(Number(l.total_area) / n, l.area_unit) : null, facing: null, roads: null, fixedAccess: false,
    ...(access ? { stored: true, fixedAccess: true, ...accessAt(access, i) } : {}),
  }));
}

/** How a saved layout's parts are split, face and connect to roads (layouts.plot_plan.access): [{ dir, facing, roads }], or null when it was saved before these were kept. */
function readAccess(plotPlan) {
  let p = plotPlan;
  if (typeof p === 'string') { try { p = JSON.parse(p); } catch { p = null; } }
  return Array.isArray(p?.access) ? p.access : null;
}
const accessAt = (access, i) => ({ dir: access[i]?.dir || null, facing: access[i]?.facing || null, roads: access[i]?.roads ?? null });
/** The choices for the layout on the form: made on it, else saved with it, else (saved before they were kept) null. A new layout starts with none. */
const formAccess = (values, p, layoutId) => values.layout_access
  ?? (layoutId ? readAccess((p.layouts || []).find(l => l.id.toLowerCase() === layoutId.toLowerCase())?.plot_plan) : []);

/** The same for saving, one per part; for a layout saved before they were kept, the choices made in this browser. */
export function layoutAccess(values, p, layoutId) {
  const { mine, count } = formLayouts(values, p, layoutId), access = formAccess(values, p, layoutId), dirs = access ? null : readSplits(p.id);
  return Array.from({ length: count }, (_, i) => (access ? accessAt(access, i) : { dir: dirs[mine + i] || null, facing: dirs[`f${mine + i}`] || null, roads: dirs[`r${mine + i}`] ?? null }));
}

/** The project's layouts with the one on the layout form among them (its parts are `current`): { layouts, mine: its number, count: its parts }. */
function formLayouts(values, p, layoutId) {
  const isMe = l => layoutId && l.id.toLowerCase() === layoutId.toLowerCase();
  const sqft = toSqft(values.total_area, values.area_unit || 'SQFT') || 0;
  const count = partsOf(values.layouts_count);
  const base = values.name || 'New layout';
  // a single layout being entered takes its facing and road sides from the form (blank = facing worked out from where it sits, no roads)
  const one = { plotPlan: layoutId ? (p.layouts || []).find(isMe)?.plot_plan : null, ...(count === 1 ? { facing: values.facing || null, roads: values.road_sides ?? null } : {}) };
  const access = formAccess(values, p, layoutId);
  const parts = Array.from({ length: count }, (_, i) => ({ ...(access ? { stored: true, ...accessAt(access, i) } : {}), name: count > 1 ? `${base} – part ${i + 1}` : base, sqft: sqft / count, current: layoutId || count === 1 ? true : 'new', ...one,
    layoutId: layoutId || undefined, groupKey: layoutId ? undefined : 'new', part: i + 1 }));
  const others = l => splitParts(l, { id: l.id, name: `${l.name || ''}${l.layout_code ? ` (${l.layout_code})` : ''}`.trim(), sqft: toSqft(l.total_area, l.area_unit) || 0,
    sub: l.total_area ? areaText(l.total_area, l.area_unit) : null, facing: l.facing || null, roads: l.road_sides ?? null, fixedAccess: true, plotPlan: l.plot_plan });
  const layouts = (p.layouts || []).filter(l => l.status !== 'ARCHIVED' || isMe(l)).flatMap(l => (isMe(l) ? parts : others(l)));
  if (!layoutId) layouts.push(...parts); // new layouts come after the existing ones
  return { layouts, mine: layouts.indexOf(parts[0]) + 1, count };
}

/** What the roads take from the layout on the form, all its parts together (sq.ft). geo: landGeometry of formLayouts. capped: the widest road (ft) that fits, when narrower. */
function formRoads(geo, roadFt) {
  const takes = geo.strips.filter(st => st.layout.current && st.rect).map(st => ({ ...roadTake(st.rect, st.cuts, roadFt, geo.sideFt), roads: st.cuts }));
  if (!takes.length) return null;
  const sum = k => takes.reduce((s, x) => s + x[k], 0);
  const narrow = takes.filter(x => x.roads.length && x.half < roadFt / 2 - 0.01).map(x => x.half * 2);
  return { gross: sum('gross'), road: sum('road'), net: sum('net'), capped: narrow.length ? Math.min(...narrow) : null };
}

/** The same for saving the form: { gross, road, net } in sq.ft, or null when the project's land is not known. */
export function layoutRoads(values, p, layoutId) {
  if (!p || !(Number(p.total_area) > 0) || !(Number(values.total_area) > 0)) return null;
  const { layouts } = formLayouts(values, p, layoutId);
  const feats = readFeatures(values.site_features !== undefined ? values.site_features : p.site_features);
  return formRoads(landGeometry({ area: Number(p.total_area), unit: p.area_unit || 'ACRE', layouts, roadSides: p.road_sides, entrance: p.entrance_side, dirs: readSplits(p.id), roadFt: feats.roadWidthFt || undefined }), feats.roadWidthFt || DEFAULT_ROAD_FT);
}

/**
 * 3D view for browsers without WebGL: the site plan drawn on a board tilted in perspective (CSS 3D, no graphics card needed).
 * Drag to turn and tilt, scroll to zoom. children(size) draws the plan as a square of that many px.
 */
const RESTART = typeof navigator === 'undefined' ? '' : /Edg\//.test(navigator.userAgent) ? 'edge://restart' : /Chrome\//.test(navigator.userAgent) ? 'chrome://restart' : '';
const NO_GL = `Simple 3D: this browser has turned its 3D graphics (WebGL) off. ${RESTART ? `To get full 3D back, save your work, then type ${RESTART} in the address bar.` : 'To get full 3D back, close the browser completely and open it again.'}`;
const TILT_DEPTH = 1400; // perspective of .tilt3d in styles.css
const TILT0 = { tilt: 55, spin: -20, zoom: 1 };
export function TiltView({ height, resetKey = 0, compassRef, onRetry, note = NO_GL, children }) {
  const [v, setV] = useState(TILT0);
  const box = useRef(null), drag = useRef(null);
  useEffect(() => { setV(TILT0); }, [resetKey]);
  useEffect(() => { if (compassRef?.current) compassRef.current.style.transform = `rotate(${v.spin}deg)`; });
  useEffect(() => {
    const el = box.current; if (!el) return undefined;
    const onWheel = e => { e.preventDefault(); setV(s => ({ ...s, zoom: Math.max(0.5, Math.min(3, s.zoom * (e.deltaY > 0 ? 1 / 1.12 : 1.12))) })); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width))); ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  // the whole board shows at the starting tilt, whichever way it is turned; `up` makes up for its near side looking bigger
  const rad = a => a * Math.PI / 180, HALF = Math.SQRT1_2;
  const size = Math.round(Math.min((height - 24) / (2 * HALF * Math.cos(rad(TILT0.tilt))), width ? (width * 0.95) / (2 * HALF) : Infinity));
  const reach = size * HALF * v.zoom, up = (reach * Math.cos(rad(v.tilt)) * reach * Math.sin(rad(v.tilt))) / TILT_DEPTH;
  const down = e => { if (e.target.closest('button')) return; drag.current = { x: e.clientX, y: e.clientY, ...v }; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const move = e => {
    const d = drag.current; if (!d) return;
    setV(s => ({ ...s, spin: d.spin + (e.clientX - d.x) * 0.4, tilt: Math.max(0, Math.min(75, d.tilt - (e.clientY - d.y) * 0.3)) }));
  };
  const drop = () => { drag.current = null; };
  return (
    <div ref={box} className="land3d-canvas tilt3d" style={{ height }} onPointerDown={down} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop} onDoubleClick={() => setV(TILT0)}>
      <div className="tilt3d-board" style={{ width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2, transform: `translateY(${-up}px) rotateX(${v.tilt}deg) rotateZ(${v.spin}deg) scale(${v.zoom})` }}>
        {children(size)}
      </div>
      {note && <div className="tilt3d-note small">{note}
        {onRetry && <button type="button" className="btn sm" onClick={onRetry}>Try full 3D</button>}</div>}
    </div>
  );
}

/**
 * For a preview in a form's side panel (FormPage `side`): the height that makes the drawing in `ref` end at the bottom
 * of the screen when the page is at the top, so it shows without scrolling. null until measured or when not compact.
 */
export function useFitHeight(compact) {
  const ref = useRef(null), [fitH, setFitH] = useState(null);
  useEffect(() => {
    const box = ref.current, el = box?.querySelector('.siteplan, .land3d-canvas, canvas') || box, form = box?.closest('.form-side'), panel = box?.closest('.form-side-panel');
    if (!compact || !box || !form || !panel) return;
    const top = form.getBoundingClientRect().top + parseFloat(getComputedStyle(form).paddingTop || 0) + window.scrollY + (el.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop);
    const h = Math.max(360, Math.min(900, Math.floor(window.innerHeight - top - 16)));
    if (fitH === null || Math.abs(h - fitH) > 4) setFitH(h);
  });
  return [ref, compact ? fitH || Math.max(360, Math.min(760, window.innerHeight - 400)) : null];
}

export function LayoutFormLand3D({ values, layoutId, setValues, compact = false, settingsSlot }) {
  const projectId = values.project_id;
  const { data: p } = useAsync(() => (projectId ? api.get(`/projects/${projectId}`) : Promise.resolve(null)), [projectId]);
  const [fitRef, planH] = useFitHeight(compact);
  if (!p || !(Number(p.total_area) > 0)) {
    if (!compact || (projectId && !p)) return null;
    return <div className="alert info">{projectId ? <>This project has no <strong>Total area</strong> yet; add it on the project to see its layouts here.</> : <>Choose the <strong>Project</strong> to see its land and layouts here.</>}</div>;
  }
  const { layouts, mine, count } = formLayouts(values, p, layoutId);
  // changes under the view to the layout being entered, or its parts, go into the form and are saved with it; anything else is kept in this browser
  const onLayoutChange = (n, patch) => {
    if (n < mine || n >= mine + count || !setValues) return false;
    if (count > 1 || 'dir' in patch) {
      const before = layoutAccess(values, p, layoutId);
      setValues(s => { const next = [...(s.layout_access ?? before)]; next[n - mine] = { ...accessAt(next, n - mine), ...patch }; return { ...s, layout_access: Array.from(next, x => x || {}) }; });
      return true;
    }
    setValues(s => ({ ...s, ...('facing' in patch ? { facing: patch.facing } : {}), ...('roads' in patch ? { road_sides: patch.roads } : {}) }));
    return true;
  };
  // park, drainage, street lights, entrance arch and road width: the project's, saved with this layout once changed here
  const features = values.site_features !== undefined ? values.site_features : p.site_features;
  const roadFt = readFeatures(features).roadWidthFt || DEFAULT_ROAD_FT;
  const m = ft => number(Math.round(ft * 0.3048 * 100) / 100);
  const summary = geo => {
    const t = formRoads(geo, roadFt);
    return t && (
      <div className="plan-figures slim" role="group" aria-label="Area left for plots after the roads">
        <div><span className="muted">Total area</span><strong>{number(Math.round(t.gross))} sq.ft</strong></div>
        <div><span className="muted">− Inside roads, {m(roadFt)} m wide</span><strong>{number(Math.round(t.road))} sq.ft</strong>
          {t.capped && <span className="small" style={{ color: 'var(--red)' }}>The layouts are too narrow for this road; it is counted as {m(t.capped)} m</span>}</div>
        <div className="this"><span className="muted">= Left for plots</span><strong>{number(Math.round(t.net))} sq.ft</strong>
          {count > 1 && <span className="small muted">in {count} layouts</span>}</div>
      </div>
    );
  };
  const onFeaturesChange = setValues ? f => setValues(s => ({ ...s, site_features: f })) : null;
  return (
    <div className={compact ? '' : 'mt'} ref={fitRef}>
      <Land3D area={Number(p.total_area)} unit={p.area_unit || 'ACRE'} layouts={layouts} height={planH || 340} storageKey={p.id} title={`${p.name} with its layouts`} roadSides={p.road_sides} entrance={p.entrance_side}
        onLayoutChange={onLayoutChange} showPlots={false} features={features} onFeaturesChange={onFeaturesChange} summary={summary} planHeight={planH} compact={compact} landShape={landShapeOf(p)} settingsSlot={settingsSlot} />
    </div>
  );
}
