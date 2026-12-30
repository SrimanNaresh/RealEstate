// Plot plan under the plot form: the chosen layout in 3D, divided into plots.
// Shows the existing plots, the plot being entered (highlighted) and how many more plots of the same size still fit,
// with roads between the rows and the direction each plot faces. Next to it: the remaining area figures.
import { Component, Suspense, lazy, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { FACINGS, PLOT_COLORS, TAKEN, label, number, saleStatus, toSqft } from '../lib/format.js';
import { FACING_SHORT, SPLIT_SIDES, faceRoads, freeNumbers, frontOnRoad, inNumberOrder, planPlots, plotDims, readOrient, readView, roadSplit, roadsAt, saveView, siteOrder, splitFor, takenNumbers, turnPlot } from '../lib/plotPlan.js';
import SitePlan from './SitePlan.jsx';
import { useAsync } from './ui.jsx';
import Land3D, { TiltView, landGeometry, landShapeOf, projectLayouts, readSplits } from './Land3D.jsx';
import { STANDARD_SIZES, fillGaps, gridSpaces, layPlots, mixedPlans, openRects, savedPositions, savedWalk, shareSpace, splitSpaces, stretchWalkRows } from '../lib/plotSplit.js';
import { DEFAULT_ROAD_FT, SQFT_PER_CENT, WALK_COLOR, readFeatures, roadStrip } from '../lib/siteFeatures.js';
import { SIDE_NAME } from '../lib/layoutAccess.js';

const LandScene = lazy(() => import('./LandScene.jsx'));
const THIS_COLOR = '#e8710a';

class SceneBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

const dims = plotDims;
export const MIN_SIDE_FT = 10; // smallest length / breadth drawn on Add plot (a size being typed starts with smaller numbers)
export const MIN_WALK_FT = 3; // narrowest internal walkway
const GAP_SIZES = [[15, 30], [20, 20], [20, 25], ...STANDARD_SIZES]; // offered for the open space
/** A saved plot whose size may still be changed from the plan. */
const canChange = p => p.status === 'AVAILABLE' && !p.is_irregular && !!dims(p);
const sqftOf = p => { const d = dims(p); return d ? d.w * d.d : 0; };

/** 'Layout 2', 'Layout 2 and Layout 3', 'Layout 1, Layout 2 and Layout 3'. */
const listText = list => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

/** Rows direction per layout, remembered in this browser. */
function useOrient(layoutId) {
  const key = layoutId ? `plot-plan-orient:${layoutId}` : null;
  const read = () => { try { return (key && localStorage.getItem(key)) || 'ew'; } catch { return 'ew'; } };
  const [o, setO] = useState(read);
  useEffect(() => { setO(read()); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [o, v => { setO(v); try { if (key) localStorage.setItem(key, v); } catch { /* ignore */ } }];
}

/**
 * Land of a W × D ft layout not covered by plots or roads: [{ x, z, w, d }] rects (ft) and their total sq.ft.
 * Measured on a grid of about 40,000 cells, so small slivers between plots are counted too.
 */
export function openLand(W, D, covered) {
  const cell = Math.max(0.5, Math.sqrt((W * D) / 40000));
  const nx = Math.max(1, Math.ceil(W / cell)), nz = Math.max(1, Math.ceil(D / cell));
  const grid = new Uint8Array(nx * nz);
  covered.forEach(r => {
    const x0 = Math.max(0, Math.floor(r.x / cell + 0.01)), x1 = Math.min(nx, Math.ceil((r.x + r.w) / cell - 0.01));
    const z0 = Math.max(0, Math.floor(r.z / cell + 0.01)), z1 = Math.min(nz, Math.ceil((r.z + r.d) / cell - 0.01));
    for (let z = z0; z < z1; z++) grid.fill(1, z * nx + x0, z * nx + Math.max(x0, x1));
  });
  let free = 0;
  for (let i = 0; i < grid.length; i++) if (!grid[i]) free++;
  // free cells as rects: runs along each row, stacked while the run below matches
  const rects = [], open = new Map();
  for (let z = 0; z <= nz; z++) {
    const runs = new Map();
    if (z < nz) for (let x = 0; x < nx;) { if (grid[z * nx + x]) { x++; continue; } const s0 = x; while (x < nx && !grid[z * nx + x]) x++; runs.set(`${s0}:${x}`, [s0, x]); }
    open.forEach((r, k) => { if (runs.has(k)) { r.z1 = z + 1; runs.delete(k); } else { rects.push(r); open.delete(k); } });
    runs.forEach(([a, b], k) => open.set(k, { x0: a, x1: b, z0: z, z1: z + 1 }));
  }
  const out = rects.map(r => ({ x: r.x0 * cell, z: r.z0 * cell, w: Math.min(W, r.x1 * cell) - r.x0 * cell, d: Math.min(D, r.z1 * cell) - r.z0 * cell })).filter(r => r.w > 0.5 && r.d > 0.5);
  return { rects: out, sqft: Math.min(W * D, free * cell * cell) };
}

/**
 * The layouts a layout record is split into on the site plan ("Layout 1", "Layout 2" … as on the layout page), in part order:
 * [{ no, n, label, w, d, iw, id, inner, roads, facing }] with their size and place when the project's land is known (site).
 */
export function layoutParts(l, pj) {
  const nParts = Math.max(1, Math.min(50, Math.floor(Number(l?.layouts_count) || 1)));
  let parts = Array.from({ length: nParts }, (_, i) => ({ no: i + 1, label: `Layout ${i + 1}`, w: null, d: null, roads: [] }));
  let site = null;
  if (l && pj && Number(pj.total_area) > 0) {
    const siteLayouts = projectLayouts(pj, { [String(l.id).toLowerCase()]: true });
    const geo = landGeometry({ area: Number(pj.total_area), unit: pj.area_unit || 'ACRE', layouts: siteLayouts, roadSides: pj.road_sides, entrance: pj.entrance_side, dirs: readSplits(pj.id) });
    const mineSt = geo.strips.filter(st => String(st.layoutId).toLowerCase() === String(l.id).toLowerCase() && st.rect);
    if (mineSt.length === nParts) {
      const rw = readFeatures(pj.site_features).roadWidthFt || DEFAULT_ROAD_FT;
      parts = mineSt.map((st, i) => {
        const r = st.rect, W = (r.x1 - r.x0) * geo.sideFt, D = (r.z1 - r.z0) * geo.sideFt, m = roadStrip(rw / 2, W, D) / geo.sideFt, has = k => (st.roads.includes(k) ? m : 0);
        const inner = { x0: r.x0 + has('W'), x1: r.x1 - has('E'), z0: r.z0 + has('N'), z1: r.z1 - has('S') };
        return { no: i + 1, n: st.n, label: `Layout ${st.n}`, rect: r, w: W, d: D, iw: (inner.x1 - inner.x0) * geo.sideFt, id: (inner.z1 - inner.z0) * geo.sideFt, inner, roads: st.roads, facing: st.facing };
      });
      site = { geo, layouts: siteLayouts };
    }
  }
  return { parts, site };
}

/** Plot form field: which of the layout's split layouts the plot is in (in place of a plot number, which is given on save). */
export function LayoutPartSelect({ layoutId, value, onChange }) {
  const { data } = useAsync(async () => {
    if (!layoutId) return null;
    const l = await api.get(`/layouts/${layoutId}`);
    const [pj, plots] = await Promise.all([api.get(`/projects/${l.project_id}`).catch(() => null), api.get('/plots', { layout_id: layoutId, all: '1' })]);
    return { l, pj, plots: Array.isArray(plots) ? plots : plots?.data || [] };
  }, [layoutId]);
  if (!layoutId) return <select className="input" disabled><option>Choose the layout first</option></select>;
  if (!data) return <select className="input" disabled><option>Loading…</option></select>;
  const { parts } = layoutParts(data.l, data.pj);
  const sel = Math.min(parts.length, Number(value) || 1);
  const nPlots = no => data.plots.filter(p => (Number(p.layout_part) || 1) === no).length;
  return (
    <select className="input" value={sel} onChange={e => onChange(Number(e.target.value))}>
      {parts.map(pt => <option key={pt.no} value={pt.no}>{pt.label}{pt.w ? ` · ${number(Math.round(pt.iw * pt.id))} sq.ft after roads` : ''} · {nPlots(pt.no)} plot{nPlots(pt.no) === 1 ? '' : 's'}</option>)}
    </select>
  );
}

/**
 * Add plot form field: one or more of the layouts a layout is split into, ticked in a dropdown. The same plot size goes to all of them.
 * Nothing is ticked to begin with, nor after another project · layout is chosen. onChange(numbers).
 */
export function LayoutPartsSelect({ layoutId, values, onChange }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const { data } = useAsync(async () => {
    if (!layoutId) return null;
    const l = await api.get(`/layouts/${layoutId}`);
    const [pj, plots] = await Promise.all([api.get(`/projects/${l.project_id}`).catch(() => null), api.get('/plots', { layout_id: layoutId, all: '1' })]);
    return { l, pj, plots: Array.isArray(plots) ? plots : plots?.data || [] };
  }, [layoutId, values.saved_n]); // saved_n: counts again after each save
  useEffect(() => {
    if (!open) return undefined;
    const away = e => { if (!box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  // ticks belong to one project · layout: cleared when another is chosen; one that is not split needs no choice
  const nParts = data && String(data.l.id).toLowerCase() === String(layoutId).toLowerCase() ? layoutParts(data.l, data.pj).parts.length : 0;
  useEffect(() => {
    if (nParts && values.layout_parts_of !== layoutId) onChange(nParts === 1 ? [1] : []);
  }, [nParts, layoutId, values.layout_parts_of]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!layoutId) return <select className="input" disabled><option>Choose the layout first</option></select>;
  if (!nParts) return <select className="input" disabled><option>Loading…</option></select>;
  const { parts } = layoutParts(data.l, data.pj), sel = pickedParts(values, parts.length);
  const text = pt => { const n = data.plots.filter(p => (Number(p.layout_part) || 1) === pt.no).length; return `${pt.label}${pt.w ? ` · ${number(Math.round(pt.iw * pt.id))} sq.ft after roads` : ''} · ${n} plot${n === 1 ? '' : 's'}`; };
  const toggle = no => onChange(sel.includes(no) ? sel.filter(x => x !== no) : [...sel, no].sort((a, b) => a - b));
  const names = sel.map(no => parts[no - 1].label);
  return (
    <div className="multi-select" ref={box} onKeyDown={e => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); box.current.querySelector('button').focus(); } }}>
      <button type="button" className="input" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className={sel.length ? '' : 'muted'}>{!sel.length ? 'Select layouts…' : sel.length === 1 ? text(parts[sel[0] - 1]) : sel.length === parts.length ? `All ${parts.length} layouts` : names.join(', ')}</span><i aria-hidden="true">▾</i>
      </button>
      {open && (
        <div className="multi-select-list" role="group" aria-label="Layouts to use this plot size in">
          {parts.length > 1 && <label className="all"><input type="checkbox" checked={sel.length === parts.length} onChange={e => onChange(e.target.checked ? parts.map(pt => pt.no) : [])} /> Select all</label>}
          {parts.map(pt => <label key={pt.no}><input type="checkbox" checked={sel.includes(pt.no)} disabled={parts.length === 1} onChange={() => toggle(pt.no)} /> {text(pt)}</label>)}
        </div>
      )}
    </div>
  );
}

/** The usual size of these saved plots (the most common one), for the free plots drawn among them; null when none has a size. */
function commonDims(plots) {
  const seen = new Map();
  plots.forEach(p => { const d = dims(p); if (d) { const k = `${Math.round(d.w * 10)}x${Math.round(d.d * 10)}`; seen.set(k, { ...d, n: (seen.get(k)?.n || 0) + 1 }); } });
  const best = [...seen.values()].sort((a, b) => b.n - a.n)[0];
  return best ? { w: best.w, d: best.d } : null;
}

/**
 * The free plots of one layout (part) on the plan: room for plots of the size entered (30 × 40 ft until one is entered),
 * after the plots already saved there, numbered on from the highest plot number there (each part has its own numbers, from 1).
 * Returns { plan, slots: [{ number, facing, placed }] } — plan.placed holds the saved plots ('existing') and the free ones.
 */
export function freePlots({ l, pj, allPlots, values, plotId = null, orient = 'ew', roadFt = 30, canResize = false }) {
  const { parts } = layoutParts(l, pj);
  const nParts = parts.length;
  const fullSqft = toSqft(l.total_area, l.area_unit) || l.area?.saleable_sqft || 0;
  const part = Math.min(nParts, Number(values.layout_part) || 1);
  const cur = parts[part - 1];
  const layoutSqft = cur.w ? cur.w * cur.d : fullSqft / nParts;
  const partW = cur.iw || cur.w || Math.sqrt(layoutSqft), partD = cur.id || cur.d || Math.sqrt(layoutSqft);
  const others = allPlots.filter(p => !plotId || String(p.id).toLowerCase() !== String(plotId).toLowerCase());
  const existing = others.filter(p => nParts === 1 || (Number(p.layout_part) || 1) === part).sort(siteOrder);
  const size = dims(values) || { w: 30, d: 40 };
  // saved plots still available take the size being entered too (values.resize_saved; not by default once the layout was saved as a whole)
  const pos = savedPositions(l.plot_plan, part, partW, partD);
  const resizing = canResize && !!dims(values) && (values.resize_saved ?? !pos);
  const itemOf = p => {
    const d = dims(p) || { w: 0, d: 0 };
    return { ...d, ...(resizing && canChange(p) ? { ...size, resized: { w: size.w, d: size.d } } : {}), kind: 'existing', plot: p, no: p.site_number };
  };
  // saved plots in number order, with a free plot in place of each missing number (1, 2 before a saved 3)
  const items = inNumberOrder(existing.map(itemOf).filter(it => it.w > 0),
    size, takenNumbers(others, part, nParts));
  // an internal walkway of the width entered; left blank: the one saved with the layout's plots, if any
  const kept = savedWalk(l.plot_plan, part, partW, partD), typed = values.walkway_ft ?? null;
  const walkFt = values.is_irregular ? 0 : typed === null ? kept?.ft || 0 : Number(typed) >= MIN_WALK_FT ? Number(typed) : 0;
  const walkMode = typed === null && kept ? kept.mode : values.walkway_mode || 'all', pinMode = kept?.mode; // where it runs: WALK_MODES in pages/Plots.jsx
  const plan = layPlots({ pos: items.some(it => it.resized) ? null : pos, walks: kept?.rects, apartFt: pinMode === 'all' ? kept.ft : 0, walkFt, walkMode, sideFt: partW, depthFt: partD, roadFt, orient, items, fill: size, maxFill: 1000, noRoads: true, edge: Object.fromEntries((cur.roads || []).map(k => [k, true])) });
  const nextNo = freeNumbers([...takenNumbers(others, part, nParts), ...plan.placed.map(q => q.number), ...plan.unplaced.map(q => q.number)]); // then on from the highest
  const slots = [];
  plan.placed.forEach(q => { if (q.kind !== 'existing') { q.number = q.number || nextNo(); slots.push({ number: q.number, facing: q.facing, placed: q }); } });
  slots.sort((a, b) => Number(a.number) - Number(b.number));
  // plots saved together stay where they are, so their walkway does too
  const sameWalk = ft => ft === (kept?.ft || 0) && (!ft || walkMode === pinMode);
  return { plan, slots, part, cur, partW, partD, existing, layoutSqft, fullSqft, nParts, resizing, walkFt: plan.pinned ? kept?.ft || 0 : walkFt, walkMode: plan.pinned ? pinMode : walkMode,
    walkKept: !!plan.pinned && typed !== null && !sameWalk(walkFt), walkNew: !plan.pinned && existing.length > 0 && !sameWalk(plan.walks.length ? walkFt : 0) }; // saved plots planned again around another walkway
}

/** The layouts (parts) ticked on Add plot, in order. Empty until the user ticks one; a layout that is not split has only itself. */
export function pickedParts(values, nParts) {
  const list = [...new Set((Array.isArray(values.layout_parts) ? values.layout_parts : []).map(Number))].filter(n => n >= 1 && n <= nParts).sort((a, b) => a - b);
  return nParts === 1 ? [1] : list;
}

/**
 * Plot selection "Auto": sizes that split a W × D ft layout into n equal plots, best first. Each is a grid of c plots along the rows
 * and r rows (c × r ≥ n, the cells left over stay open space): { orient, w: breadth (frontage), d: length (depth), cells }.
 * Fewest cells first (n exactly when the shape allows), then a usual plot shape (length about 1.4 × breadth).
 * only: { orient, rows } keeps to rows that way, at most that many (a split along the roads: lib/plotPlan.js roadSplit).
 */
export function autoSizes(W, D, n, walkFt = 0, only = null) {
  const out = [], down = v => Math.floor(v * 100 + 1e-6) / 100;
  // walkFt: a walkway between every two rows (r − 1 of them). The plan may also need one past the last row (no road there)
  // or a path across the rows to reach a road: those are tried after, as `more` 1 and 2
  const ways = walkFt > 0 ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0]];
  (only ? [only.orient] : ['ew', 'ns']).forEach(orient => {
    const along = orient === 'ew' ? W : D, deep = orient === 'ew' ? D : W; // ew: rows run east–west, plots face north / south
    for (let r = 1; r <= Math.min(n, only?.rows ?? n); r++) {
      const c = Math.ceil(n / r);
      if (r > 1 && Math.ceil(n / (r - 1)) === c) continue; // same columns with fewer rows leaves less open
      ways.forEach(([past, across]) => {
        const w = down((along - across * walkFt) / c), d = down((deep - (r - 1 + past) * walkFt) / r), ratio = d / w;
        if (w < MIN_SIDE_FT || d < MIN_SIDE_FT) return;
        out.push({ orient, w, d, rows: r, cells: c * r, more: past + across, ok: ratio >= 0.5 && ratio <= 3, shape: Math.abs(Math.log(ratio / 1.4)) });
      });
    }
  });
  return out.sort((a, b) => b.ok - a.ok || a.cells - b.cells || a.more - b.more || a.shape - b.shape);
}

/** The auto size that gives a layout (part) its n plots on the plan, or the one giving the most if none does. */
function autoPick({ l, pj, allPlots, values, roadFt, n, only = null }) {
  const base = freePlots({ l, pj, allPlots, values, roadFt });
  const need = n - base.existing.length;
  if (need <= 0) return null;
  let best = null;
  for (const c of autoSizes(base.partW, base.partD, n, Number(values.walkway_ft) || 0, only).slice(0, 24)) {
    const got = freePlots({ l, pj, allPlots, values: { ...values, width_ft: c.w, length_ft: c.d }, orient: c.orient, roadFt }).slots.length;
    if (got >= need) return c;
    if (!best || got > best.got) best = { ...c, got };
  }
  return best;
}

const areaOf = list => list.reduce((s, q) => s + q.w * q.d, 0);
// results kept while the form changes: layouts of the same shape and plots give the same answer
const kept = new Map();
function keep(key, make) {
  if (!kept.has(key)) { if (kept.size > 300) kept.clear(); kept.set(key, make()); }
  return kept.get(key);
}

/**
 * Add plot: one layout (part) filled with plots of the size chosen. openFill: what to do with the open space left ({ w, d } plots of that
 * size in the gaps; mix: rearrange the plots too); share: give what is still open to the plots. orients: row directions to try, the one with
 * most plots wins. single: one plot is marked as the one "Save plot" adds.
 */
export function planPart({ l, pj, allPlots, values, replacing = null, orients, roadFt, canResize, openFill, share, single, limit = 0, auto = false, addOne = false, more = false }) {
  if (values.resplit && replacing) allPlots = allPlots.filter(p => !replacing.includes(p)); // split again: the plots saved here make way
  const sides = auto ? layoutParts(l, pj).parts[(Number(values.layout_part) || 1) - 1]?.roads || [] : [];
  const split = auto ? splitFor(values.plot_split, sides) : null; // Auto: the split along the roads chosen on the form, as it is possible in this layout
  // Auto: the plot size that splits this layout into `limit` equal plots (no size of its own when its saved plots already make up the number)
  if (auto) {
    // the walkway chosen on Auto runs between the rows of plots (none: 0, so a walkway saved before is not used)
    const walk = Number(values.walkway_ft) >= MIN_WALK_FT ? Number(values.walkway_ft) : 0;
    const blank = { ...values, width_ft: null, length_ft: null, is_irregular: false, walkway_ft: walk, walkway_mode: 'rows' };
    // with a walkway between the rows, the plots behind the first row are reached from it
    const only = split && { orient: split.orient, rows: walk ? limit : split.rows };
    const pick = keep(`auto|${only ? `${only.orient}${only.rows}` : ''}|${sides.join('')}|${l.id}|${values.layout_part}|${limit}|${roadFt}|${walk}|${allPlots.map(p => `${p.id}:${p.site_number}:${p.width_ft}x${p.length_ft}:${p.layout_part}`).join()}`,
      () => autoPick({ l, pj, allPlots, values: blank, roadFt, n: limit, only }));
    values = pick ? { ...blank, width_ft: pick.w, length_ft: pick.d } : blank;
    if (pick) orients = [pick.orient];
  }
  const lay = v => orients.map(orient => freePlots({ l, pj, allPlots, values: v, orient, roadFt, canResize })).reduce((a, b) => (b.plan.placed.length > a.plan.placed.length ? b : a));
  let fp = lay(values), total = false; // total: `limit` counts the saved plots too
  // Manual, and the saved plots leave no room for even one more: those still available take the size entered, so `limit` plots of it are drawn in all
  const want = more && canResize && values.resize_saved !== false && limit > fp.existing.length ? dims(values) : null;
  if (want && fp.existing.some(p => { const d = dims(p); return canChange(p) && (Math.abs(d.w - want.w) > 0.005 || Math.abs(d.d - want.d) > 0.005); }) && !lay({ ...values, resize_saved: false }).slots.length) {
    const fit = lay({ ...values, resize_saved: true });
    if (fit.slots.length) { fp = fit; total = true; }
  }
  // No. of plots: no more new plots than that, counting the ones saved here (Manual: only the plot being added); the land past them stays open
  if (limit > 0 || addOne) {
    // more (Manual): `limit` new plots beside the saved ones; else `limit` plots in all, saved ones included
    const lim = addOne ? 1 : more && !total ? limit : Math.max(0, limit - fp.existing.length), keepQ = new Set(fp.slots.slice(0, lim).map(s => s.placed));
    fp.plan.placed = fp.plan.placed.filter(q => q.kind === 'existing' || keepQ.has(q));
    fp.slots = fp.slots.slice(0, lim);
    fp.plan.filled = Math.min(fp.plan.filled || 0, lim);
  }
  const { plan, part, cur, partW, partD, existing, layoutSqft, resizing, walkFt, walkMode, walkKept, walkNew } = fp, mine = dims(values);
  if (auto && mine) plan.placed.forEach(q => { if (q.kind !== 'existing') q.sz = { w: mine.w, d: mine.d }; }); // each ticked layout has its own size
  const byRoads = sides.length > 0 && !plan.walks?.length;
  if (byRoads) faceRoads(plan.placed, partW, partD, sides, cur.facing);
  const out = { total, split, byRoads, offRoad: byRoads && mine ? plan.placed.filter(q => q.kind !== 'existing' && !frontOnRoad(q, partW, partD, sides)) : [], plan, part, cur, partW, partD, existing, layoutSqft, resizing, walkFt, walkMode, walkKept, walkNew: !!mine && walkNew, size: mine, walkSqft: areaOf(plan.walks || []) };
  if (!mine) { plan.placed = plan.placed.filter(q => q.kind === 'existing'); plan.filled = 0; if (!plan.pinned) plan.walks = []; return out; }
  const pick = single && (fp.slots.find(sl => sl.number === String(values.site_number || '')) || fp.slots[0]);
  if (pick) { pick.placed.kind = 'this'; plan.filled = Math.max(0, plan.filled - 1); }
  const edge = Object.fromEntries((cur.roads || []).map(k => [k, true])), main = [...plan.placed], mainArea = areaOf(main), walks = plan.walks || [], walkSqft = areaOf(walks), land = partW * partD - walkSqft; // the walkway comes off first
  const shape = JSON.stringify([Math.round(partW * 100), Math.round(partD * 100), edge]);
  const rects = JSON.stringify([...main, ...walks].map(q => [q.x, q.z, q.w, q.d].map(v => Math.round(v * 100))));
  const fillWith = s => keep(`${shape}|${rects}|${s.w}x${s.d}`, () => fillGaps(partW, partD, [...main, ...walks], s, edge)).map(q => ({ ...q }));
  // with no plots saved here yet, the plots may also be arranged another way to waste less land
  const mixed = existing.length || walks.length ? [] : keep(`mix|${shape}|${mine.w}x${mine.d}`, () => mixedPlans(partW, partD, mine, GAP_SIZES, edge));
  // what each second size gives here: in the gaps as they are, and (if better) with the plots rearranged
  const between = walks.length > 0 && walkMode === 'all'; // the walkway goes on between the plots put in the open space
  const cut = size => splitSpaces(partW, partD, main, walks, walkFt, edge, size), openOf = c => land - mainArea - areaOf(c.plots) - areaOf(c.walks);
  const choices = GAP_SIZES.map(([w, d]) => {
    if (between) { const c = cut({ w, d }); return { w, d, count: c.plots.length, open: openOf(c), mix: null }; }
    const count = fillWith({ w, d }).length, open = land - mainArea - count * w * d, mix = mixed.find(x => x.w === w && x.d === d && x.used > land - open + 50) || null;
    return { w, d, count, open, mix };
  });
  const mix = openFill?.mix ? choices.find(x => x.w === openFill.w && x.d === openFill.d)?.mix : null;
  // one plot in each open piece, as big as it allows
  const whole = between ? cut(null) : null, fit = whole && { count: whole.plots.length, open: openOf(whole), sizes: whole.plots.map(q => q.sz) };
  const used = between && openFill ? (openFill.fit ? whole : cut({ w: Number(openFill.w), d: Number(openFill.d) })) : null;
  if (used) plan.walks = [...walks, ...used.walks];
  const spaces = between && !used?.plots.length && !share ? gridSpaces(partW, partD, main, walks, walkFt, edge) : null; // open pieces with the part a plot can take
  const extra = (mix ? mix.extra : used ? used.plots : openFill && !openFill.fit ? fillWith({ w: Number(openFill.w), d: Number(openFill.d) }) : []).map(q => ({ ...q, extra: true }));
  if (mix) {
    const no = freeNumbers(takenNumbers(allPlots, part, fp.nParts));
    const all = [...mix.main, ...extra].map(q => ({ ...q, number: no() }));
    if (single) (all.find(q => q.number === String(values.site_number || '')) || all[0]).kind = 'this';
    Object.assign(plan, { placed: all, unplaced: [], free: null, filled: mix.main.length - (single ? 1 : 0) });
  } else if (extra.length) {
    const no = freeNumbers([...takenNumbers(allPlots, part, fp.nParts), ...main.map(q => q.number), ...plan.unplaced.map(q => q.number)]);
    plan.placed = [...main, ...extra.map(q => ({ ...q, number: no() }))];
  }
  const sizes = new Map();
  if (share) {
    const r2 = v => Math.round(v * 100) / 100, before = plan.placed;
    // rows along a walkway all get the same extra; with other plots among them the walkway stays where it is
    const even = walks.length && !plan.pinned && !existing.length && !extra.length ? stretchWalkRows(partW, partD, before, walks, walkFt) : null;
    if (even) plan.walks = even.walks;
    const held = q => q.walk || (q.kind === 'existing' && !q.resized);
    plan.placed = (even?.placed || shareSpace(partW, partD, [...before, ...(plan.walks || [])], held).slice(0, before.length)).map((q, i) => {
      const old = before[i];
      if ((q.kind === 'existing' && !q.resized) || (Math.abs(q.w - old.w) < 0.01 && Math.abs(q.d - old.d) < 0.01)) return old;
      const ns = q.facing === 'NORTH' || q.facing === 'SOUTH';
      const sz = ns ? { w: r2(q.w), d: r2(q.d) } : { w: r2(q.d), d: r2(q.w) };
      return { ...q, sz, bigger: true, ...(q.resized ? { resized: sz } : {}) };
    });
    plan.placed.forEach(q => { if (q.kind !== 'existing' || q.resized) { const z = q.sz || mine, k = `${Math.round(z.w * 10) / 10} × ${Math.round(z.d * 10) / 10}`; sizes.set(k, (sizes.get(k) || 0) + 1); } });
  }
  return { ...out, choices, mainCount: main.length, between, fit, spaces, openSqft: land - mainArea, count: extra.length, mix, walkSqft: areaOf(plan.walks || []), left: partW * partD - areaOf(plan.walks || []) - areaOf(plan.placed), sizes };
}

/** The open-space figures and choices of every ticked layout, added up. */
function sumGaps(planned, openFill) {
  const sum = f => planned.reduce((s, r) => s + f(r), 0), sizes = new Map();
  planned.forEach(r => r.sizes.forEach((n, k) => sizes.set(k, (sizes.get(k) || 0) + n)));
  const all = GAP_SIZES.map(([w, d], i) => ({ w, d, count: sum(r => r.choices[i].count), rearranged: planned.some(r => r.choices[i].mix),
    main: sum(r => r.choices[i].mix?.main.length ?? r.mainCount), extra: sum(r => r.choices[i].mix?.extra.length ?? r.choices[i].count),
    open: sum(r => (r.choices[i].mix ? r.partW * r.partD - r.choices[i].mix.used : r.choices[i].open)) }));
  const mixes = all.filter(x => x.rearranged).sort((a, b) => a.open - b.open || b.main - a.main).slice(0, 4);
  const fits = planned.filter(r => r.fit), fitSizes = new Map();
  fits.forEach(r => r.fit.sizes.forEach(z => { const k = `${Math.round(z.w * 10) / 10} × ${Math.round(z.d * 10) / 10}`; fitSizes.set(k, (fitSizes.get(k) || 0) + 1); }));
  return {
    fit: fits.length ? { count: fits.reduce((n, r) => n + r.fit.count, 0), open: sum(r => r.fit?.open ?? r.openSqft), sizes: [...fitSizes].sort((a, b) => b[1] - a[1]) } : null,
    choices: all.filter(x => x.count > 0).sort((a, b) => b.count * b.w * b.d - a.count * a.w * a.d || b.w * b.d - a.w * a.d), mixes,
    mix: openFill?.mix ? mixes.find(x => x.w === openFill.w && x.d === openFill.d) || null : null,
    openSqft: sum(r => r.openSqft), count: sum(r => r.count), left: sum(r => r.left), sizes: [...sizes].sort((a, b) => b[1] - a[1]),
  };
}

/** Plot form field: which free plot of the layout this is (its number and place on the plan). */
export function PlotSlotSelect({ values, value, onChange }) {
  const { can } = useAuth();
  const layoutId = values.layout_id;
  const { data } = useAsync(async () => {
    if (!layoutId) return null;
    const l = await api.get(`/layouts/${layoutId}`);
    const [pj, plots] = await Promise.all([api.get(`/projects/${l.project_id}`).catch(() => null), api.get('/plots', { layout_id: layoutId, all: '1' })]);
    return { l, pj, plots: Array.isArray(plots) ? plots : plots?.data || [] };
  }, [layoutId]);
  if (!layoutId) return <select className="input" disabled><option>Choose the layout first</option></select>;
  if (!data) return <select className="input" disabled><option>Loading…</option></select>;
  if (!(toSqft(data.l.total_area, data.l.area_unit) > 0)) return <select className="input" disabled><option>Enter the layout's total area first</option></select>;
  const roadFt = Number(values.road_width_ft) >= 6 ? Number(values.road_width_ft) : 30;
  const { slots, existing } = freePlots({ l: data.l, pj: data.pj, allPlots: data.plots, values, orient: readOrient(layoutId), roadFt, canResize: can('plots.edit') });
  return (
    <select className="input" value={value ?? ''} onChange={e => onChange(e.target.value || null)}>
      <option value="">{slots.length ? `Next free plot (${slots[0].number})` : 'No free plot of this size'}</option>
      {slots.map(sl => <option key={sl.number} value={sl.number}>Plot {sl.number} · {label(sl.facing)} facing</option>)}
      {value && !slots.some(sl => sl.number === value) && <option value={value}>Plot {value}</option>}
      {existing.length > 0 && <option disabled>── {existing.length} plot{existing.length === 1 ? '' : 's'} already saved here ──</option>}
    </select>
  );
}

/**
 * values: the plot form values. plotId: the plot being edited (left out of "existing").
 * setValues: lets the panel apply the facing the plan suggests. refreshKey: change it to reload the layout's plots (after a save).
 * focusIds: show saved plots instead of a form — those plots are highlighted with their measurements (plot / booking pages).
 */
export default function PlotPlan({ values: entered, setValues, plotId, refreshKey = 0, focusIds = null, title, onSaveAll = null, compact = false, planRef = null }) {
  if (planRef) planRef.current = null; // set again below once a plan is drawn
  const { can } = useAuth();
  const focusSet = focusIds ? new Set(focusIds.map(x => String(x).toLowerCase())) : null;
  const isFocus = p => focusSet?.has(String(p.id).toLowerCase());
  // Add plot: nothing is drawn until both sides are entered in full; an irregular plot is drawn from its area
  // Plot selection: Auto splits each ticked layout into No. of plots equal plots; Manual draws No. of plots of the length and breadth entered (blank: one)
  const autoOn = !plotId && !focusIds && !!onSaveAll && entered.plot_selection === 'auto';
  const manualOn = !plotId && !focusIds && !!onSaveAll && entered.plot_selection === 'manual'; // No. of plots drawn, else only the plot being added
  const fixedCount = autoOn || manualOn; // no extra plots in the open space, no plots made bigger
  // back on Manual: the length and breadth typed before Auto filled in its own size
  useEffect(() => { if (manualOn && entered.kept_manual && setValues) setValues(v => (v.kept_manual ? { ...v, ...v.kept_manual, kept_manual: undefined } : v)); }, [manualOn]); // eslint-disable-line react-hooks/exhaustive-deps
  const wantN = Math.floor(Number(entered.plots_count)), nWanted = (autoOn || manualOn) && wantN >= 1 && wantN <= 2000 ? wantN : 0;
  const half = !entered.is_irregular ? !(Number(entered.width_ft) >= MIN_SIDE_FT && Number(entered.length_ft) >= MIN_SIDE_FT) : !(Number(entered.area_sqft) >= MIN_SIDE_FT ** 2);
  const values = plotId || focusIds ? entered : autoOn ? { ...entered, is_irregular: false }
    : { ...entered, walkway_ft: undefined, walkway_mode: undefined, ...(half || entered.is_irregular ? { width_ft: null, length_ft: null } : {}), ...(half ? { area_sqft: null } : {}) }; // the walkway is chosen on Auto only
  const layoutId = values.layout_id;
  const { data } = useAsync(async () => {
    if (!layoutId) return null;
    const [layout, plots] = await Promise.all([api.get(`/layouts/${layoutId}`), api.get('/plots', { layout_id: layoutId, all: '1' })]);
    // a layout split into several layouts on the site plan: the project tells where each one sits
    const project = await api.get(`/projects/${layout.project_id}`).catch(() => null);
    // Add plot: the saved plots in use, which keep their layout from being split again
    const inUse = onSaveAll ? await api.get(`/layouts/${layoutId}/plot-split`).then(x => x.locked || []).catch(() => null) : null;
    return { layout, project, inUse, plots: Array.isArray(plots) ? plots : plots?.data || [] };
  }, [layoutId, refreshKey]);
  // the layouts ticked when plots were last saved from this form: those plots stay on the plan while they are still ticked
  const ticked = `${layoutId}|${[entered.layout_parts ?? entered.layout_part ?? ''].flat().join()}`, justSaved = useRef({ key: refreshKey, ticked: null });
  if (justSaved.current.key !== refreshKey) justSaved.current = { key: refreshKey, ticked };
  const [orient, setOrient] = useOrient(layoutId);
  const [openFill, setOpenFill] = useState(null); // plots to split the open space into: { w, d, other: typed in }
  const [share, setShare] = useState(false); // give what is still open to the plots, making them bigger
  const [resetKey, setResetKey] = useState(0);
  const [view, setViewState] = useState(readView);
  const setView = v => { setViewState(v); saveView(v); };
  const [noGl, setNoGl] = useState(false);
  const compass = useRef(null);
  // compact: the plan is as tall as the screen leaves below it when the page is at the top (fields on the left, plan on the right)
  const drawRef = useRef(null), [fitH, setFitH] = useState(null);
  useEffect(() => {
    const box = drawRef.current, el = box?.querySelector('.siteplan, .land3d-canvas, canvas') || box, form = box?.closest('.form-side'), panel = box?.closest('.form-side-panel');
    if (!compact || !box || !form || !panel) return;
    const top = form.getBoundingClientRect().top + parseFloat(getComputedStyle(form).paddingTop || 0) + window.scrollY + (el.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop);
    const h = Math.max(360, Math.min(900, Math.floor(window.innerHeight - top - 16)));
    if (fitH === null || Math.abs(h - fitH) > 4) setFitH(h);
  });

  if (!layoutId || !data) return null;
  const { layout: l, plots: allPlots, project: pj } = data;
  const fullSqft = toSqft(l.total_area, l.area_unit) || l.area?.saleable_sqft || 0;
  if (!(fullSqft > 0)) return <div className="alert info mt">Enter the layout's <strong>Total area</strong> to see how it divides into plots.</div>;

  // which of the layout's parts ("Layout 1", "Layout 2" … on the site plan) the plots go in
  const nParts = Math.max(1, Math.min(50, Math.floor(Number(l.layouts_count) || 1)));
  const partOf = p => Number(p.layout_part) || 1;
  const focusPart = focusSet ? allPlots.filter(isFocus).map(partOf)[0] : null;
  if (!focusSet && !plotId && !pickedParts(values, nParts).length) return <div className="alert info mt">Tick one or more layouts in <strong>Layout</strong> above to see how they divide into plots.</div>;
  if (autoOn && !nWanted) return <div className="alert info mt">Enter the <strong>No. of plots</strong> above: each layout ticked is split into that many equal plots.</div>;
  const part = focusSet || plotId ? Math.min(nParts, focusPart || Number(values.layout_part) || 1) : pickedParts(values, nParts)[0];
  const { parts, site } = layoutParts(l, pj);
  const cur = parts[part - 1];
  const layoutSqft = cur.w ? cur.w * cur.d : fullSqft / nParts;
  // plots go inside the roads along the layout's sides
  const partW = cur.iw || cur.w || Math.sqrt(layoutSqft), partD = cur.id || cur.d || Math.sqrt(layoutSqft);
  const sideFt = site ? site.geo.sideFt : Math.max(partW, partD); // the land (site plan) or a square the part sits in
  const plots = nParts > 1 ? allPlots.filter(p => partOf(p) === part) : allPlots;
  const existing = plots.filter(p => !plotId || String(p.id).toLowerCase() !== String(plotId).toLowerCase()).sort(siteOrder);
  const focused = focusSet ? existing.filter(isFocus) : [];
  const roadSrc = focusSet ? focused[0] || {} : values;
  const roadFt = Number(roadSrc.road_width_ft) >= 6 ? Number(roadSrc.road_width_ft) : 30;
  let mine = focusSet ? null : dims(values);
  let mineSqft = mine ? mine.w * mine.d : 0;

  // Add plot: every layout ticked on the form gets the same plot size; plot numbers start at 1 in each
  const adding = !plotId && !focusSet, picked = adding ? pickedParts(values, nParts) : [part], multi = picked.length > 1;
  const planned = []; // one per layout ticked, the first is `cur`
  let facingOn = false; // each new plot's facing can be chosen (Add plot)
  // Auto: the layouts ticked that have plots saved, and which of those plots stop them from being split again
  const usedIds = new Set((data.inUse || []).map(x => String(x.id).toLowerCase()));
  const again = autoOn && data.inUse && can('plots.edit') ? picked.map(no => {
    const saved = (nParts > 1 ? allPlots.filter(p => partOf(p) === no) : allPlots).slice().sort(siteOrder);
    return { no, label: parts[no - 1].label, saved, held: saved.filter(p => p.status !== 'AVAILABLE' || usedIds.has(String(p.id).toLowerCase())) };
  }).filter(x => x.saved.length) : [];
  const replacing = no => (values.resplit && again.find(x => x.no === no && !x.held.length)?.saved) || null;
  if (adding) {
    picked.forEach((no, i) => {
      const r = planPart({ l, pj, allPlots, values: { ...values, layout_part: no }, replacing: replacing(no), orients: i ? [orient, orient === 'ew' ? 'ns' : 'ew'] : [orient], roadFt,
        canResize: !!onSaveAll && can('plots.edit'), openFill: fixedCount ? null : openFill, share: fixedCount ? false : share, single: !multi, limit: nWanted, auto: autoOn, addOne: manualOn && !nWanted, more: manualOn });
      r.replaces = r.plan.placed.length ? replacing(no) : null; // nothing fits: the saved plots stay
      planned.push(r);
    });
    // the facing chosen for the new plots: one by one under the plan
    planned.forEach(r => { r.fresh = r.plan.placed.filter(q => q.kind !== 'existing').sort((a, b) => Number(a.number) - Number(b.number)); });
    facingOn = !!onSaveAll;
    if (facingOn) planned.forEach(r => {
      // kept per drawing: numbers mean other plots once the plan is split another way
      const at = q => (q ? [q.number, q.x, q.z, q.w, q.d].map(v => Math.round(Number(v))).join(',') : '');
      r.facingKey = `${layoutId}|${r.part}|${r.fresh.length}|${at(r.fresh[0])}|${at(r.fresh.at(-1))}`;
      const own = entered.plot_facings?.[r.facingKey] || {};
      r.fresh.forEach(q => turnPlot(q, own[q.number], r.size));
      if (r.byRoads && r.size) r.offRoad = r.fresh.filter(q => !frontOnRoad(q, r.partW, r.partD, r.cur.roads));
    });
    if (autoOn) { mine = planned[0].size; mineSqft = mine ? mine.w * mine.d : 0; } // the first layout's; each layout has its own
  }
  let plan, gaps = null;
  if (adding) {
    plan = planned[0].plan;
    if (mine) gaps = sumGaps(planned, fixedCount ? null : openFill);
  } else {
    // in number order: the plot being edited sits at its own number, missing numbers before it get free plots
    const own = existing.map(p => ({ ...dims(p) || { w: 0, d: 0 }, kind: 'existing', plot: p, no: p.site_number })).filter(it => it.w > 0);
    if (mine) own.push({ ...mine, kind: 'this', no: values.site_number });
    const items = inNumberOrder(own, mine || commonDims(existing), takenNumbers(allPlots, part, nParts));
    plan = layPlots({ pos: savedPositions(l.plot_plan, part, partW, partD), walks: savedWalk(l.plot_plan, part, partW, partD)?.rects, sideFt: partW, depthFt: partD, roadFt, orient, items, fill: mine, maxFill: 400, edge: Object.fromEntries((cur.roads || []).map(k => [k, true])) });
  }
  // no plot size entered yet: the layouts are drawn empty, without their saved plots (the figures tell how many there are)
  const waiting = adding && !autoOn && !mine && justSaved.current.ticked !== ticked;
  const thisPlaced = plan.placed.find(p => p.kind === 'this');
  const unplacedExisting = (adding ? planned.flatMap(r => r.plan.unplaced) : plan.unplaced).filter(u => u.kind === 'existing').length;

  const fracIn = (o = { x0: 0, z0: 0 }) => r => ({ x0: o.x0 + r.x / sideFt, x1: o.x0 + (r.x + r.w) / sideFt, z0: o.z0 + r.z / sideFt, z1: o.z0 + (r.z + r.d) / sideFt });
  const frac = fracIn(site ? cur.inner : undefined);
  // future plots take the unused numbers first (gaps), then continue after the highest site number
  const nextNo = freeNumbers([...takenNumbers(allPlots, part, nParts), values.site_number, ...plan.placed.map(q => q.number), ...plan.unplaced.map(q => q.number)]);
  const thisNo = thisPlaced?.number || values.site_number || nextNo(); // the free plot picked, else given on save
  const short = f => FACING_SHORT[f] || (f ? f[0] : '');
  const sizeOf = d => (d ? `${number(Math.round(d.w * 10) / 10)} × ${number(Math.round(d.d * 10) / 10)} ft` : '');
  const toScene = (placed, frac) => (focusSet ? placed.filter(p => p.kind === 'existing') : placed).map(p => { // a plot being viewed: saved plots only
      if (p.kind === 'existing') {
        const f = p.plot.facing || p.facing;
        if (isFocus(p.plot)) {
          const sz = dims(p.plot);
          return { ...frac(p), color: TAKEN.includes(p.plot.status) ? PLOT_COLORS[saleStatus(p.plot)] : THIS_COLOR, facing: p.facing, highlight: true, number: p.plot.site_number, facingShort: short(f), size: sizeOf(sz),
            title: `Plot ${p.plot.site_number} · ${sizeOf(sz)} · ${label(f)} · ${label(saleStatus(p.plot))}`,
            label: `Plot ${p.plot.site_number} · ${sz ? `${number(Math.round(sz.w))}×${number(Math.round(sz.d))} ft · ` : ''}${label(f)} · ${label(saleStatus(p.plot))}`,
            dims: { x: `${number(Math.round(p.w))} ft`, z: `${number(Math.round(p.d))} ft` } };
        }
        const st = saleStatus(p.plot);
        return { ...frac(p), facing: p.facing, number: p.plot.site_number, facingShort: short(f), size: sizeOf(p.resized || dims(p.plot)), tint: st === 'AVAILABLE' ? null : PLOT_COLORS[st],
          tintOpacity: TAKEN.includes(st) ? 0.85 : 0.5, title: `Plot ${p.plot.site_number} · ${sizeOf(p.resized || dims(p.plot))}${p.resized && sizeOf(p.resized) !== sizeOf(dims(p.plot)) ? ` (saved as ${sizeOf(dims(p.plot))})` : ''} · ${label(f)} · ${label(st)}` };
      }
      if (p.kind === 'this') return { ...frac(p), color: THIS_COLOR, facing: p.facing, highlight: true, number: thisNo, facingShort: short(p.face || p.facing), size: sizeOf(p.sz || mine), title: `This plot · ${sizeOf(p.sz || mine)} · ${label(p.face || p.facing)}`, label: `Plot ${thisNo} · ${label(p.face || p.facing)}` };
      const gn = p.number || nextNo();
      return { ...frac(p), facing: p.facing, ghost: true, must: fixedCount, ...(p.extra ? { tint: '#9fd18b', tintOpacity: 0.45 } : {}), number: gn, facingShort: short(p.face || p.facing), size: sizeOf(p.sz || mine), title: `${p.extra ? 'In the open space: room' : 'Room'} for plot ${gn} · ${sizeOf(p.sz || mine)} · ${label(p.face || p.facing)}` };
    });
  const toWalks = (list, f) => (list || []).map(q => ({ ...f(q), widthFt: Math.round(Math.min(q.w, q.d) * 10) / 10 }));
  const scenePlan = waiting ? { roads: [], walks: [], plots: [] } : { roads: plan.roads.map(r => ({ ...frac(r), widthFt: roadFt })), walks: toWalks(plan.walks, frac), plots: toScene(plan.placed, frac) };
  // every plot drawn here that is not saved yet, with its number and place: for "Save all"
  const toSave = [], toResize = []; // toResize: saved plots drawn at another size than they have
  const noOf = q => String(q.kind === 'existing' ? q.plot.site_number : q.number);
  if (gaps) planned.forEach(r => r.plan.placed.forEach(q => {
    if (q.kind === 'existing') {
      const was = dims(q.plot), z = q.resized;
      if (z && (Math.abs(z.w - was.w) > 0.005 || Math.abs(z.d - was.d) > 0.005)) {
        toResize.push({ part: r.part, id: q.plot.id, site_number: q.plot.site_number, from: was, width_ft: z.w, length_ft: z.d,
          ...(!q.bigger && values.area_unit === 'CENT' && Number(values.area_sqft) > 0 ? { area_unit: 'CENT', area_sqft: Number(values.area_sqft) } : { area_unit: 'SQFT', area_sqft: null }) });
      }
      return;
    }
    const own = !q.extra && !q.bigger, sz = q.sz || mine;
    toSave.push({ part: r.part, site_number: noOf(q), width_ft: sz.w, length_ft: sz.d, facing: q.face || q.facing,
      ...(own && values.area_unit === 'CENT' && Number(values.area_sqft) > 0 ? { area_unit: 'CENT', area_sqft: Number(values.area_sqft) } : { area_unit: 'SQFT', area_sqft: null }) });
  }));
  const cm = v => Math.round(v * 100) / 100;
  const pickedText = listText(planned.map(r => r.cur.label));
  const payload = () => ({ layout: l, allOnRoad: autoOn && planned.every(r => r.cur.roads?.length && !r.walkSqft && !r.offRoad.length), moved: newWalk, label: pickedText, openSqft: Math.max(0, gaps.left), walkSqft: planned.reduce((n, r) => n + (r.walkSqft || 0), 0), kept: planned.reduce((n, r) => n + r.existing.length, 0) - toResize.length, resize: toResize,
    resplit: planned.filter(r => r.replaces).map(r => ({ label: r.cur.label, nos: r.replaces.map(p => p.site_number) })),
    parts: planned.map(r => ({ label: r.cur.label, plots: toSave.filter(p => p.part === r.part) })),
    body: { parts: planned.map(r => ({
      layout_part: r.part, area: { w: cm(r.partW), d: cm(r.partD) },
      placed: Object.fromEntries(r.plan.placed.map(q => [noOf(q), [cm(q.x), cm(q.z), cm(q.w), cm(q.d), q.facing]])),
      ...(r.plan.walks?.length ? { walk: { ft: r.walkFt, mode: r.walkMode, at: r.plan.walks.map(q => [cm(q.x), cm(q.z), cm(q.w), cm(q.d)]) } } : {}),
      plots: toSave.filter(p => p.part === r.part).map(({ part: _, ...p }) => ({ ...p, road_width_ft: values.road_width_ft ?? null, standard_rate: Number(values.standard_rate) })),
      resize: toResize.filter(p => p.part === r.part).map(({ part: _, from, site_number, ...p }) => p),
      ...(r.walkNew ? { replan: true } : {}),
      ...(r.replaces ? { resplit: r.replaces.map(p => p.id) } : {}),
    })).filter(p => p.plots.length || p.resize.length || p.replan) } });
  const saveAll = () => onSaveAll(payload());
  // the form's Save plot / Save & add another saves this whole set when more than one plot is drawn
  if (planRef) planRef.current = gaps && onSaveAll ? { count: toSave.length, payload, resplit: planned.some(r => r.replaces), one: facingOn && toSave.length === 1 ? toSave[0] : null } : null;
  const changeable = planned.flatMap(r => r.existing.filter(canChange)), resizing = planned.filter(r => r.existing.some(canChange)).every(r => r.resizing);
  const changeText = toResize.length === 1 ? `plot ${toResize[0].site_number}` : `${toResize.length} saved plots`;
  // why the walkway entered is not on the plan
  const typedWalk = Number(values.walkway_ft) || 0, names = f => listText(planned.filter(f).map(r => r.cur.label));
  const walkText = typedWalk > 0 && typedWalk < MIN_WALK_FT ? `An internal walkway needs at least ${MIN_WALK_FT} ft.`
    : planned.some(r => r.walkKept) ? `The plots saved in ${names(r => r.walkKept)} stay where they are, so the walkway there is not changed.${changeable.length ? ' Tick “Use this size for the saved plots too” below to plan them again with this walkway.' : ''}`
      : typedWalk > 0 && planned.some(r => !r.walkSqft && r.plan.placed.length) ? `No walkway is needed in ${names(r => !r.walkSqft && r.plan.placed.length)}: ${values.walkway_mode === 'front' ? 'every plot there already faces a road' : 'only one row of plots fits'}.` : null;
  const newWalk = planned.some(r => r.walkNew);
  const noRate = toSave.length > 0 && (values.standard_rate === undefined || values.standard_rate === null || values.standard_rate === '');
  // open space left in each layout once it is split into plots: its size on the plan and in the figures
  const openText = sq => (values.area_unit === 'CENT' ? `${number(Math.round((sq / SQFT_PER_CENT) * 100) / 100)} cents · ${number(Math.round(sq))} sq.ft` : `${number(Math.round(sq))} sq.ft · ${number(Math.round((sq / SQFT_PER_CENT) * 100) / 100)} cents`);
  // free area of a ticked layout: after the plots drawn, or after the saved ones while no size is entered
  const freeOf = r => Math.max(0, mine ? r.left : r.partW * r.partD - areaOf(r.plan.walks || []) - r.existing.reduce((n, p) => n + (Number(p.area_sqft) || sqftOf(p)), 0));
  // the new plots of a ticked layout as a count and their numbers: "5 new plots, numbered 01 to 05" (each layout has its own numbers)
  const newNumbers = r => {
    const nos = r.plan.placed.filter(q => q.kind !== 'existing').map(q => Number(noOf(q))).filter(Number.isFinite).sort((a, b) => a - b);
    if (!nos.length) return null;
    const pad = n => String(n).padStart(2, '0'), runs = [];
    nos.forEach(n => { const last = runs.at(-1); if (last && n === last[1] + 1) last[1] = n; else runs.push([n, n]); });
    const list = runs.slice(0, 4).map(([a, b]) => (a === b ? pad(a) : `${pad(a)} to ${pad(b)}`)).join(', ') + (runs.length > 4 ? ', …' : '');
    return `${number(nos.length)} new plot${nos.length === 1 ? '' : 's'}, numbered ${list}`;
  };
  const ft1 = v => number(Math.round(v * 10) / 10);
  // length × breadth of the open pieces of a ticked layout, equal ones together: [{ text, n, after }]; strips under 5 ft are added up
  const openPieces = r => {
    const list = r.spaces ? r.spaces.map(s => ({ ...s.open, use: s.use })) : openRects(r.partW, r.partD, [...r.plan.placed, ...(r.plan.walks || [])]) || [];
    const size = q => `${ft1(Math.max(q.w, q.d))} × ${ft1(Math.min(q.w, q.d))} ft`, groups = new Map();
    let small = 0;
    list.forEach(q => {
      if (Math.min(q.w, q.d) < 5) { small += q.w * q.d; return; }
      const after = r.spaces ? (q.use ? size(q.use) : 'too small for a plot') : null, k = `${size(q)}|${after}`, g = groups.get(k) || { text: size(q), after, fits: !!q.use, n: 0, sqft: q.w * q.d };
      g.n += 1; groups.set(k, g);
    });
    return { groups: [...groups.values()].sort((a, b) => b.sqft - a.sqft), small };
  };
  const opens = []; // [{ label, sqft, w, d }]
  const addOpen = (lbl, fr, pl, W, D) => {
    const covered = [...pl.placed, ...pl.roads, ...(pl.walks || [])], { rects: rough, sqft: measured } = openLand(W, D, covered), rects = openRects(W, D, covered) || rough;
    const sqft = pl.roads.length ? measured : Math.max(0, W * D - [...pl.placed, ...(pl.walks || [])].reduce((t, q) => t + q.w * q.d, 0)); // exact without roads (which can overlap)
    if (sqft < 1) return;
    const big = rects.reduce((a, r) => (!a || r.w * r.d > a.w * a.d ? r : a), null);
    opens.push({ label: lbl, sqft, pieces: rects.length });
    (scenePlan.open ||= []).push(...rects.map(r => ({ r, long: r === big && Math.max(r.w, r.d) >= 100 })).map(({ r, long }) => ({ ...fr(r), label: Math.min(r.w, r.d) < 5 ? null : `${long ? 'OPEN SPACE · ' : ''}${ft1(r.w)} × ${ft1(r.d)} FT${long ? ` · ${number(Math.round(r.w * r.d))} SQ.FT` : ''}` })));
  };
  // the layout's other parts on the site plan: their saved plots
  const inners = new Map();
  // saved plots the square plan has no room for: tried on the land's real shape too
  const hidden = [], addHidden = (n, list) => (list || []).filter(u => u.kind === 'existing').forEach(u => { const q = toScene([{ ...u, x: 0, z: 0 }], frac)[0]; hidden.push({ ...q, n, w: u.w, d: u.d }); });
  if (!waiting) (adding ? planned : [{ cur, plan }]).forEach(r => addHidden(r.cur.n, r.plan.unplaced));
  const shownNs = multi ? planned.map(r => r.cur.n) : [cur.n]; // only these parts of the layout are marked "this one"; its other parts look like any layout
  if (site && !waiting) {
    if (scenePlan.plots.length || scenePlan.roads.length) inners.set(cur.n, cur.inner);
    parts.filter(pt => pt.no !== part).forEach(pt => {
      const r = planned.find(x => x.part === pt.no);
      if (r) { // ticked as well: drawn with the same plots
        const f = fracIn(pt.inner);
        scenePlan.plots.push(...toScene(r.plan.placed, f));
        scenePlan.walks.push(...toWalks(r.plan.walks, f));
        if (mine || r.existing.length) addOpen(pt.label, f, r.plan, r.partW, r.partD);
        if (r.plan.placed.length) inners.set(pt.n, pt.inner);
        return;
      }
      const saved = allPlots.filter(p => partOf(p) === pt.no && (!plotId || String(p.id).toLowerCase() !== String(plotId).toLowerCase()));
      const its = inNumberOrder(saved.map(p => ({ ...dims(p) || { w: 0, d: 0 }, kind: 'existing', plot: p, no: p.site_number })).filter(it => it.w > 0),
        commonDims(saved), takenNumbers(allPlots, pt.no, nParts));
      if (!its.length) return;
      const pp = layPlots({ pos: savedPositions(l.plot_plan, pt.no, pt.iw, pt.id), walks: savedWalk(l.plot_plan, pt.no, pt.iw, pt.id)?.rects, sideFt: pt.iw, depthFt: pt.id, roadFt, orient, items: its, edge: Object.fromEntries(pt.roads.map(k => [k, true])) });
      addHidden(pt.n, pp.unplaced);
      const f = fracIn(pt.inner);
      scenePlan.roads.push(...pp.roads.map(r => ({ ...f(r), widthFt: roadFt })));
      scenePlan.plots.push(...toScene(pp.placed, f));
      scenePlan.walks.push(...toWalks(pp.walks, f));
      addOpen(pt.label, f, pp, pt.iw, pt.id);
      inners.set(pt.n, pt.inner);
    });
  }
  const free = plan.free && !waiting ? frac(plan.free) : null;
  if (!waiting && (mine || existing.length)) addOpen(cur.label, frac, plan, partW, partD);
  opens.sort((a, b) => (a.label === cur.label ? -1 : b.label === cur.label ? 1 : a.label.localeCompare(b.label, undefined, { numeric: true })));
  const partArea = nParts > 1 ? [{ label: cur.label, color: THIS_COLOR, plotted: true, x0: 0, x1: partW / sideFt, z0: 0, z1: partD / sideFt, inner: { x0: 0, x1: partW / sideFt, z0: 0, z1: partD / sideFt } }] : [];
  const firstFocus = plan.placed.find(p => p.kind === 'existing' && isFocus(p.plot));
  if (firstFocus) { const c = frac(firstFocus); scenePlan.focus = { x: (c.x0 + c.x1) / 2, z: (c.z0 + c.z1) / 2 }; }

  // Figures: by area (saleable area) and on the plan (after roads)
  // the roads along its sides come off first: a layout's share of the saleable area is by what its roads leave, never more than that
  const net = cur.iw ? cur.iw * cur.id : null, netAll = parts.reduce((s, pt) => s + (pt.iw ? pt.iw * pt.id : 0), 0);
  const saleable = net ? Math.min(net, (l.area?.saleable_sqft ?? fullSqft) * (net / netAll)) : (l.area?.saleable_sqft ?? fullSqft) * (layoutSqft / fullSqft);
  const roadNote = net && layoutSqft - net > 0.5 ? `${number(Math.round(layoutSqft))} sq.ft less ${number(Math.round(layoutSqft - net))} sq.ft of roads` : null;
  const used = existing.reduce((s, p) => s + (Number(p.area_sqft) || sqftOf(p)), 0);
  const afterThis = saleable - used - mineSqft;
  const byArea = mineSqft > 0 ? Math.floor(Math.max(0, afterThis) / mineSqft) : 0;
  const onPlan = plan.filled;
  const leftAfterPlan = afterThis - onPlan * mineSqft;
  const facingCount = plan.placed.reduce((m, p) => { if (p.kind !== 'existing') m[p.facing] = (m[p.facing] || 0) + 1; return m; }, {});
  const suggest = thisPlaced?.facing;
  const over = afterThis < -0.5;

  const placeholder = msg => <div className="land3d-canvas land3d-placeholder" style={{ height: 380 }}>{msg}</div>;
  const rowsText = orient === 'ew' ? 'East–West rows · plots face North / South' : 'North–South rows · plots face East / West';
  // compact (beside the form): the plan comes right after the figures, as tall as the screen allows
  const planH = compact ? fitH || Math.max(360, Math.min(760, window.innerHeight - 400)) : null;
  const drawing = <div ref={drawRef}>
      {site ? (
        <Land3D area={Number(pj.total_area)} unit={pj.area_unit || 'ACRE'} layouts={site.layouts.map((x, i) => (x.current && !shownNs.includes(i + 1) ? { ...x, current: undefined } : x))} height={420} storageKey={pj.id} title={`Final site plan of ${pj.name}`} planHeight={planH} compact={compact}
          roadSides={pj.road_sides} entrance={pj.entrance_side} features={pj.site_features} landShape={landShapeOf(pj)} splitLocked hideList pickedN={multi ? shownNs : cur.n}
          planOverride={{ plan: scenePlan, hidden, inners, notes: new Map((multi ? planned : [{ cur, plan }]).map(r => [r.cur.n, !waiting && r.plan.placed.length ? `${number(r.plan.placed.length)} plot${r.plan.placed.length === 1 ? '' : 's'}` : null])) }} />
      ) : (
      <div className="land3d-stage" role="img" aria-label={`Plot plan of ${l.name}: ${existing.length} existing plots${mine ? `, this plot facing ${label(suggest || '')}, and room for about ${onPlan} more of the same size` : ''}. ${rowsText}.`}>
        {view === 'plan' ? <SitePlan sideFt={sideFt} areas={partArea} plan={scenePlan} free={scenePlan.open ? null : free} freeLabel="Open space" height={planH || 580} resetKey={resetKey} />
          : noGl ? <TiltView height={planH || 380} resetKey={resetKey} compassRef={compass} onRetry={() => setNoGl(false)}>
            {size => <SitePlan sideFt={sideFt} areas={partArea} plan={scenePlan} free={scenePlan.open ? null : free} freeLabel="Open space" height={size} />}
          </TiltView> : (
          <SceneBoundary fallback={placeholder('The 3D view could not be shown.')}>
            <Suspense fallback={placeholder('Loading 3D view…')}>
              <LandScene sideFt={sideFt} plan={scenePlan} free={free} height={planH || 380} resetKey={resetKey} onError={() => setNoGl(true)}
                onAzimuth={a => { if (compass.current) compass.current.style.transform = `rotate(${a}rad)`; }} />
            </Suspense>
          </SceneBoundary>
        )}
        {view === '3d' && <div className="land3d-compass" aria-hidden="true"><div ref={compass}><span>N</span></div></div>}
        <div className="land3d-hint">{view === 'plan' ? 'Scroll or +/− to zoom · drag to move · double-click to reset · hover a plot for details' : noGl ? 'Drag to turn and tilt · scroll to zoom · double-click to reset' : 'Drag to rotate · scroll to zoom · right-drag to move'}</div>
      </div>
      )}
  </div>;
  return (
    <div className={compact ? 'land3d' : 'land3d mt'}>
      <div className="land3d-head">
        <h3>{title || `Plot plan of ${l.name}${nParts > 1 ? ` · ${multi ? pickedText : cur.label}` : ''}`}</h3>
        <div className="land3d-tools">
          {autoOn ? setValues && <SplitButtons planned={planned} value={entered.plot_split} setValues={setValues} /> : <div className="land3d-seg" role="group" aria-label="Row direction">
            <span className="small muted">Rows</span>
            <button type="button" className={`btn sm ${orient === 'ew' ? 'primary' : ''}`} aria-pressed={orient === 'ew'} onClick={() => setOrient('ew')}
              title="Rows run east–west; plots face North or South">☰ East–West (N/S facing)</button>
            <button type="button" className={`btn sm ${orient === 'ns' ? 'primary' : ''}`} aria-pressed={orient === 'ns'} onClick={() => setOrient('ns')}
              title="Rows run north–south; plots face East or West">⫼ North–South (E/W facing)</button>
          </div>}
          {!site && <><div className="land3d-seg" role="group" aria-label="View">
            <button type="button" className={`btn sm ${view === 'plan' ? 'primary' : ''}`} aria-pressed={view === 'plan'} onClick={() => setView('plan')}>Site plan</button>
            <button type="button" className={`btn sm ${view === '3d' ? 'primary' : ''}`} aria-pressed={view === '3d'} onClick={() => setView('3d')}>3D</button>
          </div>
          <button type="button" className="btn sm" onClick={() => setResetKey(k => k + 1)}>Reset view</button></>}
        </div>
      </div>

      {nParts > 1 && (
        <div className="plan-facing">
          <span className="small muted">Plots of</span>
          <strong>{multi ? pickedText : cur.label}</strong>
          <span className="small muted">{multi ? `The same plot size is used in each; plot numbers start at 1 in each. ` : ''}{l.name} is split into {nParts} layouts on the site plan{multi ? '' : cur.w ? `; ${cur.label} is about ${number(Math.round(cur.w))} × ${number(Math.round(cur.d))} ft` : ''}{!multi && cur.roads?.length ? `, road on ${cur.roads.map(k => SIDE_NAME[k]).join(', ')}` : ''}.</span>
        </div>
      )}

      {focusSet ? (
        <div className="plan-figures slim">
          {focused.map(p => {
            const sz = dims(p);
            return (
              <div key={p.id} className="this"><span className="muted">Plot {p.site_number} · {label(p.status)}</span>
                <strong>{sz && !p.is_irregular ? `${number(Number(p.width_ft))} × ${number(Number(p.length_ft))} ft · ` : p.dimensions_text ? `${p.dimensions_text} · ` : ''}{number(Math.round(Number(p.area_sqft) || sqftOf(p)))} sq.ft</strong>
                <span className="small">{p.facing ? `${label(p.facing)} facing` : 'Facing not set'}{p.road_width_ft ? ` · ${number(Number(p.road_width_ft))} ft road` : ''}{p.plot_type === 'CORNER' ? ' · Corner' : ''}</span>
              </div>
            );
          })}
          <div><span className="muted">Layout saleable area</span><strong>{number(Math.round(saleable))} sq.ft</strong></div>
          <div><span className="muted">Plots in layout</span><strong>{existing.length} · {number(Math.round(used))} sq.ft</strong></div>
          <div className={afterThis < -0.5 ? 'bad' : ''}><span className="muted">Saleable area left</span><strong>{number(Math.round(afterThis))} sq.ft</strong></div>
          <div><span className="muted">Sold / booked</span><strong>{existing.filter(p => ['BOOKED', 'REGISTERED'].includes(p.status)).length} of {existing.length}</strong></div>
        </div>
      ) : adding ? (
        <div className="plan-figures slim">
          {autoOn ? (() => {
            const kinds = [...new Set(planned.filter(r => r.size).map(r => `${r.size.d}x${r.size.w}`))];
            return <div className={mine ? 'this' : ''}><span className="muted">Auto · {number(nWanted)} equal plots{multi ? ' in each layout' : ''}</span>
              <strong>{!mine ? (planned.every(r => r.existing.length >= nWanted) ? 'Already that many plots saved' : `Too many: a plot would be under ${MIN_SIDE_FT} ft`) : kinds.length > 1 ? 'Size differs by layout (below)' : `Length ${number(mine.d)} × breadth ${number(mine.w)} ft`}</strong>
              {mine && kinds.length === 1 && <span className="small">{number(Math.round(mineSqft * 100) / 100)} sq.ft each</span>}</div>;
          })() : <div className={mine ? 'this' : ''}><span className="muted">Plot size{multi ? ' for all' : ''}</span><strong>{mine && values.is_irregular ? 'Irregular, drawn as a square' : mine ? `Length ${number(mine.d)} × breadth ${number(mine.w)} ft` : 'Enter length and breadth above'}</strong>
            {mine && <span className="small">{number(Math.round(mineSqft * 100) / 100)} sq.ft each</span>}</div>}
          {planned.map(r => <div key={r.part}><span className="muted">{nParts > 1 ? r.cur.label : 'Layout'} · free area</span><strong>{openText(freeOf(r))}</strong>
            {!(newNumbers(r) && !r.existing.length) && <span className="small">{waiting && r.existing.length ? `${number(r.existing.length)} plot${r.existing.length === 1 ? '' : 's'} already saved here, shown once the plot size is entered` : <>{mine || r.existing.length ? `${number(r.plan.placed.length)} plot${r.plan.placed.length === 1 ? '' : 's'}` : 'No plots yet'}{r.existing.length ? ` (${r.existing.length} already saved)` : ''}</>}</span>}
            {newNumbers(r) && <span className="small"><strong>{newNumbers(r)}</strong></span>}
            {autoOn && r.size && <span className="small">{multi ? `${number(r.size.d)} × ${number(r.size.w)} ft · ${number(Math.round(r.size.w * r.size.d))} sq.ft each` : ''}{r.plan.placed.length < nWanted ? <span style={{ color: 'var(--red)' }}>{multi ? ' · ' : ''}only {number(r.plan.placed.length)} of {number(nWanted)} fit</span> : ''}</span>}
            {manualOn && mine && nWanted > 0 && (n => n > 0 && n < nWanted && <span className="small" style={{ color: 'var(--red)' }}>only {number(n)} of {number(nWanted)} {r.total ? '' : 'more '}fit at this size</span>)(r.plan.placed.filter(q => r.total || q.kind !== 'existing').length)}
            {r.total && toResize.some(p => p.part === r.part) && <span className="small">saved plots change to this size to make room</span>}
            {mine && r.plan.placed.every(q => q.kind === 'existing') && <span className="small" style={{ color: r.existing.length ? undefined : 'var(--red)' }}>{r.existing.length ? 'No room for more plots of this size' : 'No plot of this size fits here'}</span>}
            <span className="small muted">of {number(Math.round(r.partW * r.partD))} sq.ft{r.cur.roads?.length ? ' after roads' : ''}</span>
            {r.walkSqft > 0 && <span className="small"><i className="walk-key" />less {number(Math.round(r.walkSqft))} sq.ft walkway = {number(Math.round(r.partW * r.partD - r.walkSqft))} for plots</span>}</div>)}
          {mine && planned.some(r => r.walkSqft > 0) && <div><span className="muted">Internal walkway{multi ? ', total' : ''}</span><strong>{number(Math.round(planned.reduce((n, r) => n + (r.walkSqft || 0), 0)))} sq.ft</strong>
            <span className="small">{[...new Set(planned.filter(r => r.walkSqft > 0).map(r => r.walkFt))].map(x => number(x)).join(' and ')} ft wide</span></div>}
          {multi && <div><span className="muted">Total free area, {planned.length} layouts</span><strong>{openText(planned.reduce((n, r) => n + freeOf(r), 0))}</strong>
            <span className="small">{number(planned.reduce((n, r) => n + (waiting ? r.existing.length : r.plan.placed.length), 0))} plots{waiting ? ' already saved' : ''}</span></div>}
        </div>
      ) : (
      <div className="plan-figures slim">
        <div><span className="muted">{nParts > 1 ? `${cur.label} saleable area` : 'Layout saleable area'}</span><strong>{number(Math.round(saleable))} sq.ft</strong>{roadNote && <span className="small muted">{roadNote}</span>}</div>
        <div><span className="muted">Existing plots</span><strong>{existing.length} · {number(Math.round(used))} sq.ft</strong></div>
        <div className={mine ? 'this' : ''}><span className="muted">This plot</span>
          <strong>{mine ? `${number(Math.round(mine.w))} × ${number(Math.round(mine.d))} ft · ${number(Math.round(mineSqft))} sq.ft` : 'Enter length × width'}</strong></div>
        <div className={over ? 'bad' : ''}><span className="muted">Remaining after this plot</span>
          <strong>{over ? `Short by ${number(Math.round(-afterThis))} sq.ft` : `${number(Math.round(afterThis))} sq.ft`}</strong></div>
        {mine && !over && <>
          {opens.map(o => <div key={o.label}><span className="muted">Open space{nParts > 1 ? ` · ${o.label}` : ''}</span><strong>{openText(o.sqft)}</strong><span className="small muted">{o.pieces > 1 ? `in ${o.pieces} pieces, ` : ''}after plots and roads</span></div>)}
          <div><span className="muted">More plots of this size</span><strong>{number(onPlan)} on the plan · {number(byArea)} by area</strong></div>
          <div><span className="muted">{net ? 'Spare land' : 'Roads & spare land'} after those {number(onPlan)}</span><strong>{number(Math.max(0, Math.round(leftAfterPlan)))} sq.ft</strong></div>
        </>}
      </div>
      )}

      {again.length > 0 && setValues && <Resplit again={again} on={!!values.resplit} setValues={setValues} />}
      {autoOn && <SplitNotes planned={planned} value={entered.plot_split} noOf={noOf} />}

      {compact && drawing}

      {adding && mine && !values.is_irregular && walkText && <div className="small" style={{ color: 'var(--red)' }}>{walkText}</div>}

      {facingOn && setValues && <PlotFacings planned={planned} values={entered} setValues={setValues} named={nParts > 1} />}

      {mine && !focusSet && !multi && !(facingOn && thisPlaced) && (
        <div className="plan-facing">
          {thisPlaced
            ? <span>This plot lands in a row facing <strong>{label(suggest)}</strong> on the plan.</span>
            : adding && existing.length > 0 && !resizing
              ? <span style={{ color: 'var(--red)' }}>No room for a {sizeOf(mine)} plot: the {existing.length === 1 ? 'plot' : `${existing.length} plots`} already saved in {nParts > 1 ? cur.label : 'this layout'} leave{existing.length === 1 ? 's' : ''} only {number(Math.round(Math.max(0, gaps.left)))} sq.ft free. {nParts > 1 ? 'Choose another layout, or make the saved plots smaller.' : 'Make the saved plots smaller first.'}</span>
              : <span style={{ color: 'var(--red)' }}>This plot does not fit on the plan of what is left of the layout.</span>}
          {!thisPlaced && adding && !resizing && onSaveAll && setValues && can('plots.edit') && changeable.length > 0 &&
            <button type="button" className="btn sm" onClick={() => setValues(v => ({ ...v, resize_saved: true }))}>Make {changeable.length === 1 ? `saved plot ${changeable[0].site_number}` : `the ${changeable.length} saved plots`} {sizeOf(mine)} too</button>}
          {thisPlaced && values.facing !== suggest && setValues &&
            <button type="button" className="btn sm" onClick={() => setValues(v => ({ ...v, facing: suggest }))}>Set facing to {label(suggest)}</button>}
          {Object.keys(facingCount).length > 0 && (
            <span className="small muted">This plot and the ones still to add, by facing: {Object.entries(facingCount).map(([f, c]) => `${label(f)} ${c}`).join(' · ')}</span>
          )}
        </div>
      )}

      {autoOn && setValues && <AutoSize size={mine} values={entered} setValues={setValues} />}
      {autoOn && setValues && mine && <AutoWalk planned={planned} values={entered} setValues={setValues} multi={multi} />}

      {!focusSet && !plotId && setValues && !autoOn && (
        <BestRows size={mine} walk={`${planned[0].walkFt} ${planned[0].walkMode}`} part={`${layoutId}|${part}|${Math.round(partW)}x${Math.round(partD)}`} current={orient} onRows={setOrient} onNewSize={() => setOpenFill(null)}
          count={o => freePlots({ l, pj, allPlots: [], values: { ...values, layout_part: part }, orient: o, roadFt }).plan.placed.length} />
      )}

      {gaps && gaps.left > 1 && planned.some(r => { const { groups, small } = openPieces(r); return groups.length > 0 || small > 1; }) && (
        <div className="open-pieces" role="group" aria-label="Size of the open space">
          <strong>Open space, length × breadth</strong>
          {planned.map(r => { const { groups, small } = openPieces(r); return (groups.length > 0 || small > 1) && (
            <div key={r.part}>{nParts > 1 && <strong>{r.cur.label}: </strong>}
              {groups.slice(0, 12).map((g, i) => <span key={`${g.text}${g.after}`}>{i > 0 && '; '}{g.n > 1 ? `${g.n} pieces of ` : ''}<strong>{g.text}</strong> ({number(Math.round(g.sqft))} sq.ft{g.n > 1 ? ' each' : ''}{g.after ? (g.fits ? `; ${g.after} after the ${ft1(r.walkFt)} ft walkway` : `; ${g.after}`) : ''})</span>)}
              {small > 1 && <span className="muted">{groups.length ? '; ' : ''}narrow strips under 5 ft: {number(Math.round(small))} sq.ft</span>}
            </div>); })}
        </div>
      )}

      {gaps && !fixedCount && (
        <div className="plan-facing" role="group" aria-label="Open space">
          <span><strong>Split the open space</strong> ({openText(gaps.openSqft)}) into</span>
          <select className="input sm" style={{ width: 'auto' }} aria-label="Plot size for the open space" value={!openFill ? '' : openFill.fit ? 'fit' : gaps.mix ? `mix:${openFill.w}x${openFill.d}` : openFill.other ? 'other' : `${openFill.w}x${openFill.d}`}
            onChange={e => { const v = e.target.value; if (!v) setOpenFill(null); else if (v === 'fit') setOpenFill({ fit: true }); else if (v === 'other') setOpenFill({ w: openFill?.w || 20, d: openFill?.d || 25, other: true }); else { const mix = v.startsWith('mix:'), [w, d] = v.replace('mix:', '').split('x').map(Number); setOpenFill({ w, d, ...(mix ? { mix } : {}) }); } }}>
            <option value="">no plots (leave it open)</option>
            {gaps.fit?.count > 0 && <option value="fit">plots the size of each open piece · {gaps.fit.count} more plot{gaps.fit.count === 1 ? '' : 's'} ({gaps.fit.sizes.slice(0, 3).map(([k, n]) => `${n} of ${k}`).join(', ')}{gaps.fit.sizes.length > 3 ? ', …' : ''} ft)</option>}
            {gaps.choices.map((x, i) => <option key={`${x.w}x${x.d}`} value={`${x.w}x${x.d}`}>{x.w} × {x.d} ft · {x.count} more plot{x.count === 1 ? '' : 's'}{i === 0 ? ' (uses the most land)' : ''}</option>)}
            {gaps.mixes.length > 0 && <optgroup label="Rearrange the plots to use more land">
              {gaps.mixes.map(x => <option key={`mix${x.w}x${x.d}`} value={`mix:${x.w}x${x.d}`}>{x.main} plots of {sizeOf(mine)} + {x.extra} of {x.w} × {x.d} ft = {x.main + x.extra} plots · {number(Math.round(x.open))} sq.ft open</option>)}
            </optgroup>}
            {openFill && !openFill.fit && !gaps.mix && !openFill.other && !gaps.choices.some(x => x.w === openFill.w && x.d === openFill.d) && <option value={`${openFill.w}x${openFill.d}`}>{openFill.w} × {openFill.d} ft · none fit</option>}
            <option value="other">another size…</option>
          </select>
          {openFill?.other && <>
            <input type="number" className="input sm" style={{ width: 80 }} min={5} step="any" aria-label="Breadth (ft)" value={openFill.w} onChange={e => setOpenFill(o => ({ ...o, w: e.target.value }))} />
            <span>×</span>
            <input type="number" className="input sm" style={{ width: 80 }} min={5} step="any" aria-label="Length (ft)" value={openFill.d} onChange={e => setOpenFill(o => ({ ...o, d: e.target.value }))} />
            <span className="small muted">ft</span>
          </>}
          {gaps.mix ? <span>Rearranged: <strong>{gaps.mix.main + gaps.count}</strong> plots in all; the {gaps.count} of {gaps.mix.w} × {gaps.mix.d} ft are in green</span> : openFill && (gaps.count ? <span>+ <strong>{gaps.count}</strong> plot{gaps.count === 1 ? '' : 's'}, shown in green</span>
            : <span style={{ color: 'var(--red)' }}>No plot of this size fits in the open space.</span>)}
        </div>
      )}

      {gaps && onSaveAll && can('plots.edit') && changeable.length > 0 && (
        <div className="plan-facing">
          <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={resizing} onChange={e => { const on = e.target.checked; setValues(v => ({ ...v, resize_saved: on })); }} />
            <strong>Use this size for {changeable.length === 1 ? `saved plot ${changeable[0].site_number}` : `the ${changeable.length} saved plots still available`} too</strong>
          </label>
          <span className="small muted">{toResize.length ? `${toResize.length === 1 ? `Saved as ${sizeOf(toResize[0].from)}; the` : 'The'} new size is kept only when you click “Save all”.`
            : resizing ? 'Already this size.' : 'Drawn at the size saved.'}</span>
        </div>
      )}

      {gaps && !fixedCount && (share || gaps.left > 1) && (
        <div className="plan-facing">
          <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={share} onChange={e => setShare(e.target.checked)} />
            <span><strong>Make the plots bigger to use what is still open</strong></span>
          </label>
          <span>{share && gaps.left < 1 ? 'No open space left' : `${openText(Math.max(0, gaps.left))} still open`}</span>
          <span className="small muted">{share
            ? `Plots are now ${gaps.sizes.slice(0, 5).map(([k, n]) => `${n} of ${k} ft`).join(', ')}${gaps.sizes.length > 5 ? ' and other sizes' : ''}. Used by “Save all”; “Save plot” keeps the length and breadth entered above.`
            : 'The gaps left are shared out; the number of plots and the plots already saved stay the same.'}</span>
        </div>
      )}

      {gaps && onSaveAll && !values.is_irregular && !(manualOn && !multi && toSave.length <= 1 && !toResize.length && !newWalk) && (toSave.length + toResize.length > 0 || (newWalk && can('plots.edit'))) && (
        <div className="plan-facing">
          <button type="button" className="btn sm primary" disabled={noRate} onClick={saveAll}>{toSave.length ? `Save all ${number(toSave.length)} plots shown` : toResize.length ? 'Save' : 'Save the walkway'}{toResize.length ? ` ${toSave.length ? '+ ' : ''}new size of ${changeText}` : ''}</button>
          <span className="small muted">{noRate ? 'Enter the Standard rate above first; it is used for every plot.' : !toSave.length && !toResize.length ? 'Keeps the walkway as drawn. Saved plots keep their number and size, and move on the plan to make room for it.' : `Creates every plot drawn in ${pickedText} that is not saved yet. ${toResize.length ? 'Other saved plots' : 'Plots already saved'} stay as they are.`}</span>
        </div>
      )}

      {!compact && drawing}

      <div className="land3d-legend">
        {!(focusSet && focused.every(p => TAKEN.includes(p.status))) && <span><i style={{ background: THIS_COLOR }} />{focusSet ? (focused.length > 1 ? 'These plots' : 'This plot') : 'This plot'}</span>}
        <span><i style={{ background: view === 'plan' ? '#f3e1bd' : '#74ad45' }} />Available</span>
        {['UNDER_FOLLOWUP', 'HOLD', 'BOOKED', 'SOLD', 'REGISTERED', 'BLOCKED'].map(s => <span key={s}><i style={{ background: PLOT_COLORS[s] }} />{label(s)}</span>)}
        {!focusSet && <span><i style={{ background: view === 'plan' ? '#f7f1e2' : '#b9d79f', border: '1px dashed #b9a887' }} />Room for more plots of this size (numbered next)</span>}
        {scenePlan.walks.length > 0 && <span><i style={{ background: WALK_COLOR }} />Internal walkway</span>}
        <span><i style={{ background: '#3d4044' }} />Road ({number(roadFt)} ft)</span>
      </div>
      {!waiting && unplacedExisting > 0 && <div className="small" style={{ color: 'var(--red)' }}>{unplacedExisting} existing plot(s) do not fit on {site && landShapeOf(pj) ? 'the planner view' : 'this drawn plan'} and are not shown{site && landShapeOf(pj) ? ' there' : ''}.</div>}
      <div className="small muted">
        {site ? `Drawn on the project's final site plan as saved on the layout page; the plots go inside ${multi ? pickedText : cur.label}, within the roads along its sides` : `Drawn on a square of the layout's area${multi ? ` (only ${cur.label} is drawn; the others get the same plots)` : ''}`}{gaps || (!focusSet && !plotId) ? (scenePlan.walks.length ? ', with an internal walkway between the plots' : ', with no roads inside') : <>, with {number(roadFt)} ft roads {focusSet ? (Number(roadSrc.road_width_ft) >= 6 ? "(the plot's road width)" : '(no road width on the plot)') : Number(values.road_width_ft) >= 6 ? '(the road width entered above)' : '(enter Road width above to change it)'}</>}.
        {(focusSet || plotId) && 'A ring road runs inside the boundary; rows of plots face a road and back-to-back rows face opposite ways. '}Each plot shows its number, size and facing (N, S, E, W); the arrow on it points to the road or direction it faces.
        {focusSet ? 'Plot positions are indicative: the plan places plots in site-number order, not from the approved drawing.' : '"On the plan" counts plots that fit around the roads; "by area" ignores roads.'}
      </div>
    </div>
  );
}

/**
 * Plot selection "Auto": when the equal plots sit in two or more rows back to back, suggests an internal walkway between the rows
 * (plots 1 and 6, 2 and 7 …). Its width goes in values.walkway_ft; the plots are then sized to fit around it.
 */
function AutoWalk({ planned, values, setValues, multi }) {
  const [draft, setDraft] = useState(10);
  const ft = Number(values.walkway_ft) >= MIN_WALK_FT ? Number(values.walkway_ft) : 0;
  // the rows of new plots in the first layout ticked, each along its row: pairs facing each other across a walkway
  const r = planned[0], mine = r.plan.placed.filter(q => q.kind !== 'existing');
  const ns = mine.some(q => ['EAST', 'WEST'].includes(q.planFacing || q.facing)), across = q => (ns ? q.x : q.z), along = q => (ns ? q.z : q.x);
  const rows = [...new Set(mine.map(q => Math.round(across(q) * 10)))].sort((a, b) => a - b).map(k => mine.filter(q => Math.round(across(q) * 10) === k).sort((a, b) => along(a) - along(b)));
  const pairs = rows.length > 1 ? rows[0].slice(0, rows[1].length).map((q, i) => `${q.number} and ${rows[1][i].number}`) : [];
  const pairText = pairs.length ? `${pairs.slice(0, 5).join(', ')}${pairs.length > 5 ? ', …' : ''}` : '';
  const walkSqft = planned.reduce((n, x) => n + (x.walkSqft || 0), 0);
  const set = v => setValues(st => ({ ...st, walkway_ft: v, walkway_mode: 'rows' }));
  if (!ft && rows.length < 2) return null;
  return (
    <div className="plan-facing" role="group" aria-label="Internal walkway">
      {ft ? <>
        <span><i className="walk-key" /><strong>Internal walkway</strong> between the {rows.length > 2 ? `${rows.length} rows` : 'rows'} of plots{pairText ? ` (plots ${pairText}${rows.length > 2 ? ' and the next rows' : ''})` : ''}: {number(Math.round(walkSqft))} sq.ft{multi ? ' in all' : ''}</span>
        <input type="number" className="input sm" style={{ width: 80 }} min={MIN_WALK_FT} step="any" aria-label="Walkway width (ft)" value={values.walkway_ft ?? ''} onChange={e => set(e.target.value === '' ? null : Number(e.target.value))} />
        <span className="small muted">ft wide</span>
        <button type="button" className="btn sm" onClick={() => set(0)}>Remove walkway</button>
        <span className="small muted">{walkSqft > 0 ? 'Taken off the layout first; the plots are sized to fit around it and stay equal.' : rows.length < 2 ? 'Only one row of plots: no walkway is needed between rows.' : ''}</span>
      </> : <>
        <span><strong>Suggested:</strong> an internal walkway between the {rows.length > 2 ? `${rows.length} rows of plots (${rows.length - 1} walkways), for example` : 'rows of plots,'} between plots {pairText}</span>
        <input type="number" className="input sm" style={{ width: 80 }} min={MIN_WALK_FT} step="any" aria-label="Walkway width (ft)" value={draft} onChange={e => setDraft(e.target.value)} />
        <span className="small muted">ft</span>
        <button type="button" className="btn sm primary" disabled={!(Number(draft) >= MIN_WALK_FT)} onClick={() => set(Number(draft))}>Add walkway</button>
      </>}
    </div>
  );
}

/** Plot selection "Auto": puts the size worked out for the first layout ticked in Length and Breadth, so "Save plot" and the area use it. */
function AutoSize({ size, values, setValues }) {
  const w = size?.w ?? null, d = size?.d ?? null;
  useEffect(() => {
    if (w && (Number(values.width_ft) !== w || Number(values.length_ft) !== d || values.is_irregular)) setValues(v => ({ ...v, width_ft: w, length_ft: d, is_irregular: false, kept_manual: v.kept_manual ?? { width_ft: v.width_ft ?? null, length_ft: v.length_ft ?? null, is_irregular: !!v.is_irregular } }));
  }, [w, d]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/**
 * Add plot: when a size is entered, or another layout ticked first, turn the rows the way that fits the most plots
 * (count('ew' | 'ns')). Draws nothing. The row direction can still be changed on the plan afterwards.
 */
function BestRows({ size, walk, part, current, count, onRows, onNewSize }) {
  const key = size ? `${size.w}x${size.d}|${walk}` : '', last = useRef(null);
  useEffect(() => {
    if (last.current !== null && last.current !== key) onNewSize(); // the open space was split for the size before
    last.current = key;
    if (!key) return;
    const best = count('ew') >= count('ns') ? 'ew' : 'ns';
    if (best !== current) onRows(best);
  }, [key, part]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Auto: which way the plots are cut, so that each one reaches a road. A way is offered when a layout ticked has a road for it. */
function SplitButtons({ planned, value, setValues }) {
  const names = k => SPLIT_SIDES[k].map(x => SIDE_NAME[x]).join(' / ');
  const ways = [[undefined, 'Automatic', 'The usual plot shape; plots behind the first row may not reach a road'],
    ['v', '⫼ Vertical', `Plots side by side, each reaching the ${names('v')} road`], ['h', '☰ Horizontal', `Plots one below another, each reaching the ${names('h')} road`]];
  return (
    <div className="land3d-seg" role="group" aria-label="Split plots">
      <span className="small muted">Split plots</span>
      {ways.map(([k, text, tip]) => {
        const can = !k || planned.some(r => roadSplit(k, r.cur.roads));
        return <button key={text} type="button" className={`btn sm ${value === k ? 'primary' : ''}`} aria-pressed={value === k} disabled={!can && value !== k}
          title={can ? tip : `No road on the ${names(k)} side`} onClick={() => setValues(v => ({ ...v, plot_split: k }))}>{text}</button>;
      })}
    </div>
  );
}

/** Auto: which road the plots of each ticked layout face, and the plots whose front is not on one. */
function SplitNotes({ planned, value, noOf }) {
  return planned.filter(r => r.size && (value || r.offRoad.length)).map(r => {
    const nos = r.offRoad.map(noOf), faces = [...new Set(r.plan.placed.filter(q => q.kind !== 'existing').map(q => label(q.face || q.facing)))];
    return (
      <div key={r.part} className="small">
        <strong>{r.cur.label}</strong>{r.cur.roads?.length ? ` · road on ${r.cur.roads.map(k => SIDE_NAME[k]).join(', ')}` : ''}
        {value && !r.split && ' · its road sides are not known, so the split is automatic'}
        {r.split && r.split.split !== value && ` · no ${SPLIT_SIDES[value].map(k => SIDE_NAME[k]).join(' / ')} road here, so it is split ${r.split.split === 'v' ? 'vertically' : 'horizontally'}`}
        {faces.length > 0 && ` · plots face ${listText(faces)}`}
        {nos.length > 0 && <span style={{ color: 'var(--red)' }}> · {nos.length === 1 ? `plot ${nos[0]} does` : `plots ${nos.slice(0, 8).join(', ')}${nos.length > 8 ? ' …' : ''} do`} not face a road{r.offRoad.some(q => q.chosen) ? ' on the side chosen' : value ? '' : '. Choose Vertical or Horizontal above, or add a walkway'}</span>}
      </div>
    );
  });
}

/** Add plot: the facing of each new plot, one by one. The road sides a plot lies along come first; the breadth is always along its front. */
function PlotFacings({ planned, values, setValues, named }) {
  const list = planned.filter(r => r.fresh.length);
  if (!list.length) return null;
  const all = values.plot_facings || {}, SIDES = { NORTH: 'N', EAST: 'E', SOUTH: 'S', WEST: 'W' };
  const set = (r, no, v) => setValues(st => {
    const own = { ...st.plot_facings?.[r.facingKey] };
    if (v) own[no] = v; else delete own[no];
    return { ...st, plot_facings: { ...st.plot_facings, [r.facingKey]: own } };
  });
  const changed = list.some(r => Object.keys(all[r.facingKey] || {}).length > 0);
  return (
    <div className="plot-facings" role="group" aria-label="Facing of each plot">
      <div className="plan-facing">
        <strong>Facing of each plot</strong>
        <span className="small muted">The breadth is the side along the front, so it changes with the facing.</span>
        {changed && <button type="button" className="btn sm" onClick={() => setValues(st => ({ ...st, plot_facings: undefined }))}>Clear these choices</button>}
      </div>
      {list.map(r => (
        <div key={r.part}>
          {named && <div className="small"><strong>{r.cur.label}</strong></div>}
          <div className="plot-facings-list">
            {r.fresh.map(q => {
              const roads = roadsAt(q, r.partW, r.partD, r.cur.roads || []), own = all[r.facingKey]?.[q.number] || '';
              const usual = q.planFacing, onRoad = f => roads.includes(SIDES[f]);
              return (
                <label key={q.number}><span>Plot {String(q.number).padStart(2, '0')}</span>
                  <select className="input sm" aria-label={`Facing of ${named ? `${r.cur.label} ` : ''}plot ${q.number}`} value={own} onChange={e => set(r, q.number, e.target.value)}>
                    <option value="">{label(usual)}{onRoad(usual) ? ' road' : ''} (as planned)</option>
                    {roads.length > 0 && <optgroup label="Road side">{FACINGS.filter(onRoad).map(f => <option key={f} value={f}>{label(f)} road</option>)}</optgroup>}
                    <optgroup label={roads.length ? 'No road on this side' : 'Direction'}>{FACINGS.filter(f => SIDES[f] && !onRoad(f)).map(f => <option key={f} value={f}>{label(f)}</option>)}</optgroup>
                    <optgroup label="Corner">{FACINGS.filter(f => !SIDES[f]).map(f => <option key={f} value={f}>{label(f)}</option>)}</optgroup>
                  </select>
                </label>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Auto: replace the plots already saved in the layouts ticked with the new split. Not where one of them is booked or otherwise in use. */
function Resplit({ again, on, setValues }) {
  const free = again.filter(x => !x.held.length), held = again.filter(x => x.held.length);
  const n = free.reduce((s, x) => s + x.saved.length, 0);
  return (
    <div className="plan-facing" role="group" aria-label="Split again">
      {free.length > 0 && <>
        <label style={{ display: 'inline-flex', gap: 8, alignItems: 'center', cursor: 'pointer' }}>
          <input type="checkbox" checked={on} onChange={e => { const v = e.target.checked; setValues(s => ({ ...s, resplit: v || undefined })); }} />
          <strong>Re-split: replace the {n === 1 ? 'plot' : `${n} plots`} already saved in {listText(free.map(x => x.label))}</strong>
        </label>
        <span className="small muted">{on ? 'The plan shows the new split. The saved plots are deleted only when you save and confirm.' : 'Otherwise the saved plots stay and count in the No. of plots.'}</span>
      </>}
      {held.map(x => <span key={x.no} className="small" style={{ flexBasis: '100%' }}><strong>{x.label}</strong> cannot be split again: {x.held.slice(0, 8).map(p => `plot ${p.site_number} (${p.status === 'AVAILABLE' ? 'linked to an enquiry, visit, map or document' : label(saleStatus(p))})`).join(', ')}{x.held.length > 8 ? ' …' : ''}</span>)}
    </div>
  );
}
