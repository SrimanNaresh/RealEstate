// Top-down site plan, drawn like a developer's master-plan brochure: cream plots with their number and size,
// grey roads with their width written along them, avenue trees, open space as a park and the entry from the main road.
// Takes the same inputs as LandScene (fractions of the land's side, x: west → east, z: north → south).
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_ROAD_FT, archAtGate, archSize, gatePoint, itemBox, parkSqft, SQFT_PER_CENT, WALK_COLOR, roadStrip } from '../lib/siteFeatures.js';
import { arrowPoints, facingArrow, fitName, plotSide } from '../lib/plotPlan.js';

const U = 1000; // the land's side in drawing units
const PAD = 50, MAIN = 70; // margin round the land; extra room on a side with a road
const OFF = 20, RW = 44; // road band: gap from the boundary, width
const ENTRY_ORDER = ['S', 'E', 'W', 'N'];
/** View box for the land plus a road band on each road side. */
const viewBox = sides => {
  const e = k => PAD + (sides.includes(k) ? MAIN : 0);
  return { x: -e('W'), y: -e('N'), w: U + e('W') + e('E'), h: U + e('N') + e('S') };
};
const ALL_SIDES = ['N', 'E', 'S', 'W'];
const SIDE_NAME = { N: 'North', E: 'East', S: 'South', W: 'West' };
const ROT = { N: 0, E: 90, S: 180, W: 270 };
const FRONT = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' };
/** A layout's land inside the roads along its sides (all four when a.roads is not given). */
const inner = (a, x0, y0, w, h, m) => {
  const rs = a.cuts || a.roads || ALL_SIDES, has = k => (rs.includes(k) ? m : 0);
  return { x: x0 + has('W'), y: y0 + has('N'), w: w - has('W') - has('E'), h: h - has('N') - has('S') };
};
export const ROAD = '#5d6166', LAND = '#efe8d2', PLOT = '#f3e1bd', PLOT_EDGE = '#9b7b4c', INK = '#3b2f1e';
const CARS = ['#c0392b', '#2e86c1', '#f4f6f7', '#7f8c8d', '#1b4f72'];

export function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/** Name label of a layout: its text size, width and middle height; at the bottom of a layout divided into plots. */
const nameTag = (a, y0, w, h) => {
  const fs = clamp(Math.min(w / 8, h / 5, 28, (w * 0.92 - 14) / (a.label.length * 0.6)), 6, 28); // fits inside the layout
  return { fs, tw: a.label.length * fs * 0.6 + 14, cy: a.plotted ? y0 + h - fs * 1.4 : y0 + h / 2 };
};
const fmt = n => (Math.round(n * 10) / 10).toLocaleString('en-IN');

export function Tree({ x, y, r }) {
  return (
    <g>
      <circle cx={x + r * 0.25} cy={y + r * 0.3} r={r} fill="#000" opacity="0.18" />
      <circle cx={x} cy={y} r={r} fill="#3f7d32" />
      <circle cx={x - r * 0.3} cy={y - r * 0.3} r={r * 0.55} fill="#5f9e45" />
    </g>
  );
}

/**
 * sideFt: side of the drawn land in ft. areas: [{ label, color, plotted, x0..z1 }] (layouts on a project).
 * plan: { roads: [{ x0..z1, widthFt }], plots: [{ x0..z1, number, size, facingShort, tint, tintOpacity, ghost, highlight, label, title }] }.
 * free: open land { x0..z1 } labelled freeLabel.
 * features: decorations (lib/siteFeatures.js readFeatures): parks, drains, street lights, the entrance arch, the road width between layouts.
 * editable: items can be dropped on the plan (onDropItem(type, x, z)), dragged (onMoveItem(id, x, z)) and picked (onSelect(id | null)).
 */
export default function SitePlan({ sideFt, areas = [], plan = null, free = null, freeLabel = 'Open space', height = 520, resetKey = 0, roadSides = [], entrance = null,
  features = null, editable = false, selected = null, onSelect, onDropItem, onMoveItem }) {
  // not entered: assume a road on the south; the main entrance always has a road
  const sides = [...new Set([...(roadSides.length ? roadSides : ['S']), ...(entrance ? [entrance] : [])])];
  const VB0 = viewBox(sides);
  const [vb, setVb] = useState(VB0);
  const vbRef = useRef(vb); vbRef.current = vb;
  const svg = useRef(null);
  const drag = useRef(null);
  useEffect(() => { setVb(VB0); }, [resetKey, sides.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  // zoom with the wheel around the pointer, drag to move, double-click to reset
  const toSvg = (cx, cy, v = vbRef.current) => {
    const r = svg.current.getBoundingClientRect();
    const s = Math.min(r.width / v.w, r.height / v.h);
    return { x: v.x + (cx - r.left - (r.width - v.w * s) / 2) / s, y: v.y + (cy - r.top - (r.height - v.h * s) / 2) / s, s };
  };
  const zoom = (f, cx, cy) => {
    const v = vbRef.current;
    const w = clamp(v.w * f, VB0.w / 14, VB0.w * 1.1), k = w / v.w;
    const p = cx == null ? { x: v.x + v.w / 2, y: v.y + v.h / 2 } : toSvg(cx, cy, v);
    setVb({ x: p.x - (p.x - v.x) * k, y: p.y - (p.y - v.y) * k, w, h: v.h * k });
  };
  useEffect(() => {
    const el = svg.current; if (!el) return undefined;
    const onWheel = e => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // an item being dragged: where it started, and where it is now (saved on release)
  const itemDrag = useRef(null);
  const [live, setLive] = useState(null);
  const onItemDown = (e, id, x, z) => {
    if (!editable || e.button > 0) return;
    e.stopPropagation();
    const p = toSvg(e.clientX, e.clientY);
    itemDrag.current = { id, px: p.x, py: p.y, x, z, moved: false };
    svg.current.setPointerCapture?.(e.pointerId);
    onSelect?.(id);
  };
  const onDown = e => { onSelect?.(null); drag.current = { x: e.clientX, y: e.clientY, v: vbRef.current }; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const onMove = e => {
    const it = itemDrag.current;
    if (it) {
      const p = toSvg(e.clientX, e.clientY);
      it.moved = true;
      const pos = { id: it.id, x: it.x + (p.x - it.px) / U, z: it.z + (p.y - it.py) / U };
      it.pos = pos; setLive(pos);
      return;
    }
    const d = drag.current; if (!d) { showRoad(e); return; }
    if (tip) setTip(null);
    const { s } = toSvg(e.clientX, e.clientY, d.v);
    setVb({ ...d.v, x: d.v.x - (e.clientX - d.x) / s, y: d.v.y - (e.clientY - d.y) / s });
  };
  const onUp = () => {
    const it = itemDrag.current;
    if (it) { itemDrag.current = null; setLive(null); if (it.moved && it.pos) onMoveItem?.(it.id, it.pos.x, it.pos.z); }
    drag.current = null;
  };
  // a palette item dropped on the plan
  const onDragOver = e => { if (!editable) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; };
  const onDrop = e => {
    if (!editable) return;
    const type = e.dataTransfer.getData('application/x-site-item') || e.dataTransfer.getData('text/plain');
    if (!['park', 'drain', 'light', 'arch'].includes(type)) return;
    e.preventDefault();
    const p = toSvg(e.clientX, e.clientY);
    onDropItem?.(type, p.x / U, p.y / U);
  };

  const P = f => f * U;
  const unitsPerFt = U / sideFt;
  // the width of the road under the pointer
  const [tip, setTip] = useState(null);
  const showRoad = e => {
    const p = toSvg(e.clientX, e.clientY), road = roadAt(p.x / U, p.y / U), box = svg.current.getBoundingClientRect();
    if (road) setTip({ ...road, x: e.clientX - box.left, y: e.clientY - box.top, left: e.clientX - box.left > box.width - 230, up: e.clientY - box.top > box.height - 80 });
    else if (tip) setTip(null);
  };
  /** Road at a point of the land (fractions): { ft, parts: [{ label, ft }] } with what each layout along it gives, or null. */
  const roadAt = (x, z) => {
    const half = ((features?.roadWidthFt || DEFAULT_ROAD_FT) / 2), OPP = { N: 'S', S: 'N', E: 'W', W: 'E' }, EDGE = { N: 'z0', S: 'z1', W: 'x0', E: 'x1' };
    const depth = (a, k) => { // ft of road the layout gives along side k
      if (a.plotted) return a.inner ? Math.abs(a.inner[EDGE[k]] - a[EDGE[k]]) * sideFt : 0;
      return (a.cuts || a.roads || ALL_SIDES).includes(k) ? roadStrip(half, (a.x1 - a.x0) * sideFt, (a.z1 - a.z0) * sideFt) : 0;
    };
    const inRow = (plan?.roads || []).find(q => q.widthFt && x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1);
    if (inRow) return { ft: inRow.widthFt, parts: [] };
    const a = areas.find(q => x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1);
    if (!a) return null;
    const off = { N: z - a.z0, S: a.z1 - z, W: x - a.x0, E: a.x1 - x };
    const k = ALL_SIDES.filter(s => depth(a, s) > 0.01 && off[s] * sideFt <= depth(a, s)).sort((p, q) => off[p] - off[q])[0];
    if (!k) return null;
    const [t, lo, hi] = k === 'N' || k === 'S' ? [x, 'x0', 'x1'] : [z, 'z0', 'z1'];
    const b = areas.find(q => q !== a && Math.abs(q[EDGE[OPP[k]]] - a[EDGE[k]]) < 1e-4 && t >= q[lo] && t <= q[hi]);
    const parts = [a, b].filter(Boolean).map(q => ({ label: q.label, ft: depth(q, q === a ? k : OPP[k]) })).filter(q => q.ft > 0.01);
    return { ft: parts.reduce((s, q) => s + q.ft, 0), parts };
  };
  const widthText = ft => `${fmt(Math.round(ft * 10) / 10)} ft (${(Math.round(ft * 30.48) / 100).toLocaleString('en-IN')} m)`;
  const roads = plan?.roads || [];
  const plots = plan?.plots || [];
  // the layout names drawn over the plots, which the arrows keep clear of
  const tags = areas.filter(x => x.plotted && x.label).map(x => {
    const x0 = x.x0 * U, y0 = x.z0 * U, w = x.x1 * U - x0, t = nameTag(x, y0, w, x.z1 * U - y0), cx = x0 + w / 2;
    return { x0: cx - t.tw / 2, x1: cx + t.tw / 2, y0: t.cy - t.fs * 0.85, y1: t.cy + t.fs * 0.85 };
  });
  const drainStrips = plan?.drains || [], openSpaces = plan?.open || [];
  const r1 = rng(97);
  const halfRoad = ((features?.roadWidthFt || DEFAULT_ROAD_FT) / 2) * unitsPerFt; // each layout keeps half the road between it and its neighbour
  // the arch: over the main entrance, or wherever it was dropped (while dragged, where the pointer is)
  const arch0 = features?.arch ? archSize(features.arch) : null;
  const arch = arch0 && live?.id === 'arch' ? { ...arch0, x: live.x, z: live.z, dir: arch0.dir || 'h' } : arch0;
  const archGate = arch && archAtGate(arch);
  const items = (features?.items || []).map(it => (live && live.id === it.id ? { ...it, x: live.x, z: live.z } : it));

  // avenue trees along the long edges of each road, skipped where another road crosses
  const trees = [];
  const inRoad = (x, y, skip) => roads.some((q, i) => i !== skip && x > P(q.x0) - 2 && x < P(q.x1) + 2 && y > P(q.z0) - 2 && y < P(q.z1) + 2);
  roads.forEach((q, i) => {
    const x0 = P(q.x0), x1 = P(q.x1), y0 = P(q.z0), y1 = P(q.z1);
    const along = x1 - x0 >= y1 - y0, wid = along ? y1 - y0 : x1 - x0, len = along ? x1 - x0 : y1 - y0;
    if (wid < 6) return;
    const gap = clamp(45 * unitsPerFt, 16, 60), r = clamp(wid * 0.2, 3, 9);
    for (let t = gap / 2; t < len && trees.length < 900; t += gap) {
      const pts = along ? [[x0 + t, y0 + r * 0.9], [x0 + t, y1 - r * 0.9]] : [[x0 + r * 0.9, y0 + t], [x1 - r * 0.9, y0 + t]];
      pts.forEach(([x, y]) => { if (!inRoad(x, y, i)) trees.push({ x, y, r }); });
    }
  });

  const gateW = archGate ? clamp(arch.widthFt * unitsPerFt, 18, 300) : clamp(30 * unitsPerFt, 18, 60);
  const gate = entrance || ENTRY_ORDER.find(k => sides.includes(k)); // main entrance: chosen, else the first road side of S, E, W, N
  const EXT = 600; // roads run on past the view
  // road band rectangle outside the boundary on side k
  const band = k => ({
    S: { x: -EXT, y: U + OFF, w: U + 2 * EXT, h: RW }, N: { x: -EXT, y: -OFF - RW, w: U + 2 * EXT, h: RW },
    E: { x: U + OFF, y: -EXT, w: RW, h: U + 2 * EXT }, W: { x: -OFF - RW, y: -EXT, w: RW, h: U + 2 * EXT },
  })[k];
  // driveway from the boundary to the road at the entrance, and where its sign goes
  const stub = {
    S: { x: U / 2 - gateW / 2, y: U - 2, w: gateW, h: OFF + 4 }, N: { x: U / 2 - gateW / 2, y: -OFF - 2, w: gateW, h: OFF + 4 },
    E: { x: U - 2, y: U / 2 - gateW / 2, w: OFF + 4, h: gateW }, W: { x: -OFF - 2, y: U / 2 - gateW / 2, w: OFF + 4, h: gateW },
  }[gate];
  const sign = { S: [U / 2, U + OFF / 2], N: [U / 2, -OFF / 2], E: [U + OFF / 2, U / 2], W: [-OFF / 2, U / 2] }[gate];
  const scaleFt = [20, 50, 100, 200, 500, 1000, 2000, 5000].find(n => n * unitsPerFt >= 110) || 5000;
  const noLand = !plan && !areas.length;

  return (
    <div className={`siteplan${editable ? ' editable' : ''}`} style={{ height }} onDragOver={onDragOver} onDrop={onDrop}>
      <svg ref={svg} viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} preserveAspectRatio="xMidYMid meet" width="100%" height="100%"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => { onUp(); setTip(null); }} onDoubleClick={() => setVb(VB0)}
        style={{ cursor: drag.current ? 'grabbing' : 'grab', touchAction: 'none' }} fontFamily="Inter, 'Segoe UI', system-ui, sans-serif">
        {/* surroundings */}
        <rect x={-3000} y={-3000} width={7000} height={7000} fill="#dde8c6" />
        {Array.from({ length: 10 }, (_, i) => <rect key={i} x={-PAD - 400 + (i % 5) * 380} y={i < 5 ? -PAD - 420 : U + PAD + MAIN + 10} width={360} height={380} fill={i % 2 ? '#d3e1b6' : '#e3ebcd'} />)}
        {/* roads along the sides that touch one, and the entry from the first of S, E, W, N */}
        {sides.map(k => {
          const r = band(k), hor = k === 'N' || k === 'S';
          const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
          return (
            <g key={k}>
              <rect x={r.x} y={r.y} width={r.w} height={r.h} fill={ROAD} />
              {hor ? <line x1={r.x} x2={r.x + r.w} y1={cy} y2={cy} stroke="#f2f2e8" strokeWidth="2" strokeDasharray="16 12" />
                : <line y1={r.y} y2={r.y + r.h} x1={cx} x2={cx} stroke="#f2f2e8" strokeWidth="2" strokeDasharray="16 12" />}
              <text x={hor ? U * 0.82 : cx} y={hor ? cy : U * 0.82} fill="#fff" fontSize="14" fontWeight="700" letterSpacing="2" textAnchor="middle" dominantBaseline="middle"
                stroke={ROAD} strokeWidth="5" paintOrder="stroke" transform={hor ? undefined : `rotate(-90 ${cx} ${U * 0.82})`}>ROAD</text>
            </g>
          );
        })}
        <rect x={stub.x} y={stub.y} width={stub.w} height={stub.h} fill={ROAD} />
        {(() => { // zebra crossing on the road in front of the entry
          const r = band(gate), hor = gate === 'N' || gate === 'S';
          return Array.from({ length: 5 }, (_, i) => hor
            ? <rect key={i} x={U / 2 - gateW / 2 + 3 + i * (gateW - 6) / 5} y={r.y + 6} width={(gateW - 6) / 10} height={RW - 12} fill="#f2f2e8" />
            : <rect key={i} y={U / 2 - gateW / 2 + 3 + i * (gateW - 6) / 5} x={r.x + 6} height={(gateW - 6) / 10} width={RW - 12} fill="#f2f2e8" />);
        })()}
        {/* land and its boundary wall */}
        <rect x={0} y={0} width={U} height={U} fill={LAND} stroke="#8c8f7a" strokeWidth="4" />
        {['N', 'E', 'S', 'W'].map(k => { // trees round the boundary: on the verge where a road runs, further out elsewhere
          const d = sides.includes(k) ? OFF / 2 : PAD / 2, r = sides.includes(k) ? 6 : 11;
          return Array.from({ length: 14 }, (_, i) => {
            const t = 35 + i * 70;
            if (k === gate && Math.abs(t - U / 2) < gateW) return null;
            const [x, y] = { N: [t, -d], S: [t, U + d], W: [-d, t], E: [U + d, t] }[k];
            return <Tree key={`${k}${i}`} x={x} y={y} r={r} />;
          });
        })}

        {/* layouts on a project */}
        {areas.map((a, i) => {
          const x0 = P(a.x0), y0 = P(a.z0), w = P(a.x1) - x0, h = P(a.z1) - y0;
          if (w < 1 || h < 1) return null;
          if (a.plotted) { // its plots are drawn below: the roads along its sides, then levelled land with a wash of its colour
            const q = a.inner ? { x: P(a.inner.x0), y: P(a.inner.z0), w: P(a.inner.x1) - P(a.inner.x0), h: P(a.inner.z1) - P(a.inner.z0) } : { x: x0, y: y0, w, h };
            return (
              <g key={i}>
                <rect x={x0} y={y0} width={w} height={h} fill={ROAD} />
                <rect x={q.x} y={q.y} width={q.w} height={q.h} fill={LAND} />
                <rect x={q.x} y={q.y} width={q.w} height={q.h} fill={a.color} opacity="0.12" stroke={a.color} strokeWidth="2" />
              </g>
            );
          }
          const m = roadStrip(halfRoad, w, h);
          const q = inner(a, x0, y0, w, h, m);
          const rs = a.cuts || a.roads || ALL_SIDES; // the main road lies outside the land
          return (
            <g key={i}>
              {/* the roads inside the land, between layouts; plain boundary elsewhere */}
              {rs.includes('N') && <rect x={x0} y={y0} width={w} height={m} fill={ROAD} />}
              {rs.includes('S') && <rect x={x0} y={y0 + h - m} width={w} height={m} fill={ROAD} />}
              {rs.includes('W') && <rect x={x0} y={y0} width={m} height={h} fill={ROAD} />}
              {rs.includes('E') && <rect x={x0 + w - m} y={y0} width={m} height={h} fill={ROAD} />}
              <rect x={q.x} y={q.y} width={q.w} height={q.h} fill={LAND} />
              <rect x={q.x} y={q.y} width={q.w} height={q.h} fill={a.color} opacity="0.22" stroke={a.color} strokeWidth="1.5" strokeDasharray="6 5" />
            </g>
          );
        })}

        {/* open space as a park */}
        {free && P(free.x1) - P(free.x0) > 4 && P(free.z1) - P(free.z0) > 4 && (() => {
          const x0 = P(free.x0), y0 = P(free.z0), w = P(free.x1) - x0, h = P(free.z1) - y0;
          const fs = clamp(Math.min(w / 12, h / 4), 8, 22);
          const sq = (w / unitsPerFt) * (h / unitsPerFt);
          return (
            <g>
              <rect x={x0} y={y0} width={w} height={h} fill="#b9d98c" stroke="#7fae55" strokeWidth="2" />
              {w > 80 && h > 50 && Array.from({ length: Math.min(30, Math.floor((w * h) / 9000)) }, (_, i) => (
                <Tree key={i} x={x0 + 12 + r1() * (w - 24)} y={y0 + 12 + r1() * (h - 24)} r={clamp(Math.min(w, h) / 20, 4, 10)} />
              ))}
              {fs >= 8 && <text x={x0 + w / 2} y={y0 + h / 2} fontSize={fs} fontWeight="700" fill="#2f5a1d" textAnchor="middle" dominantBaseline="middle" stroke="#e8f3d6" strokeWidth={fs / 5} paintOrder="stroke">
                {freeLabel.toUpperCase()} · {fmt(Math.round(sq))} SQ.FT</text>}
            </g>
          );
        })()}

        {/* roads */}
        {roads.map((q, i) => {
          const x0 = P(q.x0), y0 = P(q.z0), w = P(q.x1) - x0, h = P(q.z1) - y0;
          const along = w >= h, wid = along ? h : w, len = along ? w : h;
          const cx = x0 + w / 2, cy = y0 + h / 2;
          const fs = clamp(wid * 0.42, 6, 15);
          const txt = q.widthFt ? `${fmt(q.widthFt)} FT (${fmt(q.widthFt * 0.3048)} M) WIDE ROAD` : 'ROAD';
          const showTxt = wid >= 12 && len > txt.length * fs * 0.68 + 40;
          const car = len > 220 && wid >= 12 ? { t: 0.18 + r1() * 0.1, c: CARS[i % CARS.length] } : null;
          return (
            <g key={i}>
              <rect x={x0} y={y0} width={w} height={h} fill={ROAD} stroke="#d9d6cc" strokeWidth="1.2" />
              {wid >= 10 && (along
                ? <line x1={x0 + 4} x2={x0 + w - 4} y1={cy} y2={cy} stroke="#f2f2e8" strokeWidth="1.2" strokeDasharray="10 9" opacity="0.8" />
                : <line y1={y0 + 4} y2={y0 + h - 4} x1={cx} x2={cx} stroke="#f2f2e8" strokeWidth="1.2" strokeDasharray="10 9" opacity="0.8" />)}
              {showTxt && <text x={cx} y={cy} fontSize={fs} fontWeight="700" fill="#fff" textAnchor="middle" dominantBaseline="middle" letterSpacing="1"
                transform={along ? undefined : `rotate(-90 ${cx} ${cy})`} stroke={ROAD} strokeWidth={fs / 3} paintOrder="stroke">{txt}</text>}
              {car && (() => {
                const cw = clamp(wid * 0.5, 8, 16), ch = cw / 2;
                const px = along ? x0 + len * car.t : cx + wid * 0.22, py = along ? cy - wid * 0.22 : y0 + len * car.t;
                return <rect x={px - (along ? cw : ch) / 2} y={py - (along ? ch : cw) / 2} width={along ? cw : ch} height={along ? ch : cw} rx={ch / 3} fill={car.c} stroke="#222" strokeWidth="0.6" />;
              })()}
            </g>
          );
        })}

        {/* internal walkways between the plots */}
        {(plan?.walks || []).map((q, i) => {
          const x0 = P(q.x0), y0 = P(q.z0), w = P(q.x1) - x0, h = P(q.z1) - y0, along = w >= h, wid = along ? h : w, len = along ? w : h;
          const cx = x0 + w / 2, cy = y0 + h / 2, txt = `INTERNAL WALKWAY · ${fmt(q.widthFt)} FT`, fs = clamp(wid * 0.55, 3, 13);
          return (
            <g key={`wk${i}`}>
              <title>{`Internal walkway, ${fmt(q.widthFt)} ft wide`}</title>
              <rect x={x0} y={y0} width={w} height={h} fill={WALK_COLOR} stroke="#ad1457" strokeWidth="0.8" />
              {len > txt.length * fs * 0.7 && <text x={cx} y={cy} fontSize={fs} fontWeight="700" fill="#880e4f" textAnchor="middle" dominantBaseline="middle" transform={along ? undefined : `rotate(-90 ${cx} ${cy})`}>{txt}</text>}
            </g>
          );
        })}

        {/* drains beside the roads, and land left free by the plot split */}
        {drainStrips.map((q, i) => {
          const x0 = P(q.x0), y0 = P(q.z0), w = P(q.x1) - x0, h = P(q.z1) - y0, along = w >= h;
          return (
            <g key={`dr${i}`}>
              <rect x={x0} y={y0} width={w} height={h} fill="#9fb6c4" />
              {along ? <line x1={x0} x2={x0 + w} y1={y0 + h / 2} y2={y0 + h / 2} stroke="#2f7fc4" strokeWidth={Math.max(1.2, h * 0.5)} strokeDasharray="6 3" />
                : <line y1={y0} y2={y0 + h} x1={x0 + w / 2} x2={x0 + w / 2} stroke="#2f7fc4" strokeWidth={Math.max(1.2, w * 0.5)} strokeDasharray="6 3" />}
            </g>
          );
        })}
        {openSpaces.map((q, i) => {
          const x0 = P(q.x0), y0 = P(q.z0), w = P(q.x1) - x0, h = P(q.z1) - y0;
          if (w < 2 || h < 2) return null;
          const tall = h > w * 1.3, long = tall ? h : w, short = tall ? w : h; // a tall strip gets its label turned along it
          const fs = clamp(Math.min((long * 0.92) / (String(q.label || '').length * 0.62 || 1), short * 0.7, 16), 3, 16);
          const cx = x0 + w / 2, cy = y0 + h / 2;
          return (
            <g key={`op${i}`}>
              <rect x={x0} y={y0} width={w} height={h} fill="#e6f0d2" stroke="#8fb36a" strokeWidth="1.2" strokeDasharray="5 4" />
              {q.label && <text x={cx} y={cy} fontSize={fs} fontWeight="700" fill="#3f6a22" textAnchor="middle" dominantBaseline="middle"
                stroke="#f4f9ea" strokeWidth={fs / 5} paintOrder="stroke" transform={tall ? `rotate(-90 ${cx} ${cy})` : undefined}>{q.label}</text>}
            </g>
          );
        })}

        {/* plots */}
        {plots.map((p, i) => {
          const x0 = P(p.x0), y0 = P(p.z0), w = P(p.x1) - x0, h = P(p.z1) - y0;
          const solid = !p.ghost && !p.highlight && p.tint && (p.tintOpacity ?? 0.5) > 0.7;
          const ink = p.highlight || solid ? '#fff' : p.ghost ? '#8a7a5c' : INK;
          const nfs = Math.min(w * 0.3, h * 0.28, 30), dfs = Math.min(w * 0.165, h * 0.16, nfs * 0.6);
          // the customer's name: under the size, or above the number where the arrow or the layout's name is below
          const tag = tags.find(t => t.x0 < x0 + w && t.x1 > x0 && t.y0 < y0 + h && t.y1 > y0 + h * 0.75), side = plotSide(p), sized = p.size && dfs >= 4;
          const up = h / 2 - (nfs >= 4 ? nfs * 0.5 : 0) - (sized ? dfs * 0.7 : 0), down = h / 2 - (sized ? nfs * 0.62 + dfs * 0.55 : nfs >= 4 ? nfs * 0.5 : 0);
          const buyer = fitName(p.buyer, w * 0.9, Math.min(dfs * 1.35, h * 0.16), Math.max(4.5, Math.min(dfs, h * 0.16))), line = buyer ? buyer.fs * 1.35 : 0;
          const above = buyer && (side?.includes('S') || (tag && y0 + h - down + line > tag.y0));
          return (
            <g key={i}>
              <title>{p.title || `Plot ${p.number}`}</title>
              <rect x={x0} y={y0} width={w} height={h} fill={p.ghost ? '#f7f1e2' : PLOT} stroke={PLOT_EDGE} strokeWidth="1" strokeDasharray={p.ghost ? '4 3' : undefined} />
              {p.tint && !p.highlight && <rect x={x0} y={y0} width={w} height={h} fill={p.tint} opacity={p.tintOpacity ?? 0.5} />}
              {p.highlight && <rect x={x0 + 1.5} y={y0 + 1.5} width={w - 3} height={h - 3} fill={p.color || '#e8710a'} stroke="#ffb703" strokeWidth="3" />}
              {FRONT[p.facing] && (() => { // the plot's front, on its road: green for North / East (preferred), amber otherwise
                const t = clamp(Math.min(w, h) * 0.13, 2, 9), own = plotSide(p), side = ROT[own] === undefined ? FRONT[p.facing] : own;
                const r = { N: [x0, y0, w, t], S: [x0, y0 + h - t, w, t], W: [x0, y0, t, h], E: [x0 + w - t, y0, t, h] }[side];
                return <rect x={r[0]} y={r[1]} width={r[2]} height={r[3]} fill={side === 'N' || side === 'E' ? '#1a7f37' : '#c69026'} opacity={p.ghost ? 0.6 : 0.95} />;
              })()}
              {p.number && nfs >= 4 && (
                <text x={x0 + w / 2} y={y0 + h / 2 - (dfs >= 4 && p.size ? dfs * 0.7 : 0)} fontSize={nfs} fontWeight="700" fill={ink} textAnchor="middle" dominantBaseline="middle">
                  {String(p.number).padStart(2, '0')}</text>
              )}
              {p.size && dfs >= 4 && (
                <text x={x0 + w / 2} y={y0 + h / 2 + nfs * 0.62} fontSize={dfs} fill={ink} textAnchor="middle" dominantBaseline="middle">
                  {p.size}{p.facingShort ? ` · ${p.facingShort}` : ''}</text>
              )}
              {buyer && <text className="plot-buyer" x={x0 + w / 2} y={above ? y0 + up - line * 0.55 : y0 + h - down + line * 0.6} fontSize={buyer.fs} fontWeight="700" fill={ink} textAnchor="middle" dominantBaseline="middle">{buyer.text}</text>}
              {(() => { // an arrow pointing to the road or direction the plot faces
                const fit = lift => facingArrow(side, w, h, up - (above ? line : 0), down - (above ? 0 : line), clamp(Math.min(w, h) * 0.13, 2, 9), lift);
                const clear = tag && fit(y0 + h - tag.y0), ar = clear?.s >= 4 ? clear : fit(0); // no room above the layout's name: at the edge as usual
                if (!ar || ar.s < 2.5) return null;
                return <path className="plot-arrow" data-facing={side} transform={`translate(${x0 + ar.x} ${y0 + ar.y}) rotate(${ar.deg})`} d={`M${arrowPoints(ar.s).map(q => q.join(' ')).join(' L')} Z`}
                  fill={p.highlight || solid ? '#fff' : side.includes('N') || side === 'E' ? '#1a7f37' : '#b26a00'} stroke={p.highlight || solid ? '#5a2d00' : '#fff'} strokeWidth={Math.max(0.8, ar.s / 10)} strokeLinejoin="round" />;
              })()}
            </g>
          );
        })}
        {trees.map((t, i) => <Tree key={i} {...t} />)}

        {/* decorations: parks, drains, street lights */}
        {items.map(it => {
          const cx = P(it.x), cy = P(it.z), sel = selected === it.id;
          const grab = editable ? { onPointerDown: e => onItemDown(e, it.id, it.x, it.z), style: { cursor: 'move' } } : {};
          if (it.type === 'park') {
            const b = itemBox(it, sideFt), w = P(b.w), h = P(b.h);
            if (w < 2) return null;
            const sq = parkSqft(it), fs = clamp(Math.min(w / 7, 18), 6, 18);
            const rr = rng(parseInt(String(it.id).replace(/[^0-9a-z]/gi, '').slice(0, 6), 36) || 7);
            return (
              <g key={it.id} {...grab}>
                <title>{`Park · ${fmt(sq)} sq.ft (${fmt(sq / SQFT_PER_CENT)} cents)`}</title>
                <rect x={cx - w / 2} y={cy - h / 2} width={w} height={h} rx={Math.min(w, h) * 0.04} fill="#a5d47a" stroke={sel ? '#e8710a' : '#5d9a3a'} strokeWidth={sel ? 4 : 2.5} strokeDasharray={sel ? '10 6' : undefined} />
                {w > 30 && <ellipse cx={cx} cy={cy} rx={w * 0.32} ry={h * 0.3} fill="none" stroke="#efe2bd" strokeWidth={clamp(w / 40, 1.5, 6)} />}
                {w > 30 && Array.from({ length: Math.min(14, Math.max(3, Math.floor((w * h) / 2500))) }, (_, i) => {
                  const a = rr() * Math.PI * 2, rad = 0.38 + rr() * 0.08;
                  return <Tree key={i} x={cx + Math.cos(a) * w * rad} y={cy + Math.sin(a) * h * rad} r={clamp(w / 22, 3, 10)} />;
                })}
                {fs >= 6 && <text x={cx} y={cy - fs * 0.15} fontSize={fs} fontWeight="800" fill="#2f5a1d" textAnchor="middle" dominantBaseline="middle" stroke="#eef7e2" strokeWidth={fs / 4} paintOrder="stroke">PARK</text>}
                {fs >= 6 && sq > 0 && <text x={cx} y={cy + fs * 1.05} fontSize={fs * 0.72} fontWeight="700" fill="#2f5a1d" textAnchor="middle" dominantBaseline="middle" stroke="#eef7e2" strokeWidth={fs / 5} paintOrder="stroke">
                  {it.unit === 'CENT' ? `${fmt(Number(it.area))} cents · ${fmt(Math.round(sq))} sq.ft` : `${fmt(Math.round(sq))} sq.ft · ${fmt(sq / SQFT_PER_CENT)} cents`}</text>}
              </g>
            );
          }
          if (it.type === 'drain') {
            const b = itemBox(it, sideFt), hl = P(b.w) / 2, vl = P(b.h) / 2;
            const sw = clamp(2.5 * unitsPerFt, 3, 8);
            const ln = { x1: cx - hl, x2: cx + hl, y1: cy - vl, y2: cy + vl };
            return (
              <g key={it.id} {...grab}>
                <title>{`Drainage · ${fmt(Number(it.lenFt) || 0)} ft`}</title>
                <line {...ln} stroke="transparent" strokeWidth={Math.max(16, sw * 3)} />
                <line {...ln} stroke={sel ? '#e8710a' : '#6f7c86'} strokeWidth={sw + 3} strokeLinecap="round" />
                <line {...ln} stroke="#3d8fd6" strokeWidth={sw} strokeDasharray={`${sw * 2.5} ${sw * 1.2}`} strokeLinecap="round" />
              </g>
            );
          }
          return ( // street light: a pole with a lamp and its pool of light
            <g key={it.id} {...grab}>
              <title>Street light</title>
              <circle cx={cx} cy={cy} r={11} fill="#ffe680" opacity={0.35} />
              <circle cx={cx} cy={cy} r={sel ? 7 : 5.5} fill="#ffd23f" stroke={sel ? '#e8710a' : '#5b4a00'} strokeWidth={sel ? 3 : 1.5} />
              <circle cx={cx} cy={cy} r={1.8} fill="#2b2f33" />
            </g>
          );
        })}

        {/* labels on top: layout names, highlighted plots */}
        {areas.map((a, i) => {
          const x0 = P(a.x0), y0 = P(a.z0), w = P(a.x1) - x0, h = P(a.z1) - y0;
          if (w < 1 || h < 1) return null;
          const { fs, tw, cy } = nameTag(a, y0, w, h);
          const lines = a.plotted ? [] : [
            [a.sub, a.facing && `Faces ${SIDE_NAME[a.facing]}`].filter(Boolean).join(' · '),
            a.roads?.length > 0 && `Road on ${a.roads.map(k => SIDE_NAME[k]).join(', ')}`,
          ].filter(Boolean);
          const sfs = Math.min(fs * 0.72, (w * 0.9) / (Math.max(0, ...lines.map(t => t.length)) * 0.6 || 1));
          // facing: an arrow on the inside of the side the layout faces, pointing out of it; for east and west just above the
          // layout's name, and for south beside the text where a short layout leaves no room under it
          const q = inner(a, x0, y0, w, h, roadStrip(halfRoad, w, h));
          const as = clamp(Math.min(q.w, q.h) / 9, 8, 26);
          const mid = x0 + w / 2, overName = Math.max(q.y + as * 0.8, cy - fs * 0.85 - as * 0.95);
          const textEnd = sfs >= 6 && h > fs * 2.6 + lines.length * sfs * 2.6 && lines.length ? cy + fs * 1.2 + sfs * (1.5 + (lines.length - 1) * 1.35) : cy + fs * 0.85;
          const textW = Math.max(tw, sfs * 0.6 * Math.max(0, ...lines.map(t => t.length)));
          const southX = q.y + q.h - as * 2.05 < textEnd && mid + textW / 2 + as * 1.8 < q.x + q.w ? mid + textW / 2 + as : q.x + q.w / 2;
          const tip = a.facing && !a.plotted && q.w > as * 3 && q.h > as * 3 && {
            N: [q.x + q.w / 2, q.y + as * 0.35], S: [southX, q.y + q.h - as * 0.35],
            E: [mid + as * 0.85, overName], W: [mid - as * 0.85, overName],
          }[a.facing];
          return (
            <g key={i}>
              {a.hot && <rect x={x0 + 2} y={y0 + 2} width={w - 4} height={h - 4} fill="none" stroke="#e8710a" strokeWidth="6" strokeDasharray="18 8" />}
              {tip && (
                <g transform={`translate(${tip[0]} ${tip[1]}) rotate(${ROT[a.facing]})`}>
                  <title>{`${a.label} faces ${SIDE_NAME[a.facing]}`}</title>
                  <path d={`M0 0 L${as * 0.7} ${as} L${as * 0.25} ${as} L${as * 0.25} ${as * 1.7} L${-as * 0.25} ${as * 1.7} L${-as * 0.25} ${as} L${-as * 0.7} ${as} Z`}
                    fill={a.color} stroke="#fff" strokeWidth={Math.max(1, as / 10)} strokeLinejoin="round" />
                </g>
              )}
              <rect x={x0 + w / 2 - tw / 2} y={cy - fs * 0.85} width={tw} height={fs * 1.7} rx={fs * 0.85} fill={a.color} />
              <text x={x0 + w / 2} y={cy} fontSize={fs} fontWeight="700" fill="#fff" textAnchor="middle" dominantBaseline="middle">{a.label}</text>
              {sfs >= 6 && h > fs * 2.6 + lines.length * sfs * 2.6 && lines.map((t, j) => (
                <text key={j} x={x0 + w / 2} y={cy + fs * 1.2 + sfs * (0.9 + j * 1.35)} fontSize={sfs} fontWeight="700" fill="#1f2d16" textAnchor="middle" dominantBaseline="middle"
                  stroke="#ffffff" strokeWidth={sfs * 0.25} paintOrder="stroke" strokeLinejoin="round">{t}</text>
              ))}
            </g>
          );
        })}
        {plots.filter(p => p.highlight && p.label).map((p, i) => {
          const x0 = P(p.x0), y0 = P(p.z0), w = P(p.x1) - x0;
          const fs = 15, tw = p.label.length * fs * 0.58 + 18, cx = clamp(x0 + w / 2, tw / 2, U - tw / 2), top = Math.max(y0 - 34, VB0.y + 4);
          return (
            <g key={`h${i}`}>
              <line x1={x0 + w / 2} y1={y0} x2={cx} y2={top + 24} stroke={p.color || '#e8710a'} strokeWidth="2" />
              <rect x={cx - tw / 2} y={top} width={tw} height={26} rx={13} fill={p.color || '#e8710a'} stroke="#fff" strokeWidth="2" />
              <text x={cx} y={top + 13.5} fontSize={fs} fontWeight="700" fill="#fff" textAnchor="middle" dominantBaseline="middle">{p.label}</text>
            </g>
          );
        })}

        {/* entrance arch: two pillars either side of the way in and the beam across it */}
        {arch && (() => {
          const g0 = gatePoint(gate);
          const at = archGate ? { S: [U / 2, U, 0], N: [U / 2, 0, 180], E: [U, U / 2, -90], W: [0, U / 2, 90] }[gate] : [P(arch.x), P(arch.z), arch.dir === 'v' ? 90 : 0];
          const aw = archGate ? gateW : clamp(arch.widthFt * unitsPerFt, 10, 900);
          const pw = clamp(4 * unitsPerFt, 12, 22), sel = selected === 'arch', bow = Math.min(aw * 0.22, OFF + 6);
          const start = archGate ? g0 : { x: arch.x, z: arch.z };
          const tag = `ARCH ${fmt(arch.widthFt)} × ${fmt(arch.heightFt)} FT`;
          return (
            <g {...(editable ? { onPointerDown: e => onItemDown(e, 'arch', start.x, start.z), style: { cursor: 'move' } } : {})}>
              <title>{`Entrance arch · ${fmt(arch.widthFt)} ft wide · ${fmt(arch.heightFt)} ft high${editable ? ' · drag to move it; drop it near the main entrance to put it back over the gate' : ''}`}</title>
              <g transform={`translate(${at[0]} ${at[1]}) rotate(${at[2]})`}>
                <rect x={-aw / 2 - pw * 1.5} y={-pw * 1.2} width={aw + pw * 3} height={pw * 2.4} fill="transparent" />
                <path d={`M${-aw / 2} 0 Q0 ${bow * 2} ${aw / 2} 0`} fill="none" stroke="#8c3b1e" strokeWidth={pw * 0.45} strokeLinecap="round" opacity="0.9" />
                <rect x={-aw / 2 - pw} y={-pw * 0.3} width={aw + pw * 2} height={pw * 0.6} fill="#8c3b1e" stroke={sel ? '#e8710a' : '#fff'} strokeWidth={sel ? 3 : 1.5} />
                {[-1, 1].map(s => <rect key={s} x={s < 0 ? -aw / 2 - pw : aw / 2} y={-pw / 2} width={pw} height={pw} fill="#c96f3b" stroke={sel ? '#e8710a' : '#5a2a12'} strokeWidth={sel ? 3 : 1.5} />)}
              </g>
              {!archGate && <text x={at[0] + (arch.dir === 'v' ? pw * 1.4 : 0)} y={at[1] + (arch.dir === 'v' ? 0 : -pw * 1.4)} fontSize="13" fontWeight="800" fill="#8c3b1e"
                textAnchor={arch.dir === 'v' ? 'start' : 'middle'} dominantBaseline="middle" stroke="#ffffff" strokeWidth="4" paintOrder="stroke">{tag}</text>}
            </g>
          );
        })()}

        {/* entry, north arrow, scale */}
        <circle cx={sign[0]} cy={sign[1]} r={11} fill="#fff" stroke={INK} strokeWidth="2" />
        <text x={sign[0]} y={sign[1] + 1} fontSize="8" fontWeight="700" fill={INK} textAnchor="middle" dominantBaseline="middle">IN</text>
        <text x={gate === 'N' || gate === 'S' ? sign[0] + gateW / 2 + 8 : sign[0] + (gate === 'E' ? 16 : -16)} y={gate === 'N' || gate === 'S' ? sign[1] : sign[1] - gateW / 2 - 10}
          fontSize="15" fontWeight="800" fill="#b3470a" dominantBaseline="middle" textAnchor={gate === 'W' ? 'end' : 'start'}
          stroke="#dde8c6" strokeWidth="4" paintOrder="stroke">MAIN ENTRANCE{archGate ? ` · ARCH ${fmt(arch.widthFt)} FT W × ${fmt(arch.heightFt)} FT H` : ''}</text>
        <g transform={`translate(${VB0.x + VB0.w - 28}, ${VB0.y + 26})`}>
          <circle r={20} fill="#fff" stroke={INK} strokeWidth="1.5" />
          <path d="M0,-15 L7,6 L0,2 L-7,6 Z" fill="#c0392b" />
          <text y={15} fontSize="10" fontWeight="700" fill={INK} textAnchor="middle">N</text>
        </g>
        <g transform={`translate(${VB0.x + 14}, ${VB0.y + 16})`}>
          <rect width={scaleFt * unitsPerFt} height={6} fill={INK} />
          <rect width={(scaleFt * unitsPerFt) / 2} height={6} fill="#fff" stroke={INK} strokeWidth="1" />
          <text x={scaleFt * unitsPerFt + 8} y={6} fontSize="12" fill={INK}>{fmt(scaleFt)} ft</text>
          <text x={scaleFt * unitsPerFt + 70} y={6} fontSize="12" fill={INK}>Side {fmt(Math.round(sideFt))} ft</text>
        </g>
        {noLand && !free && <text x={U / 2} y={U / 2} fontSize="20" fill={INK} textAnchor="middle">{fmt(Math.round(sideFt * sideFt))} sq.ft</text>}
      </svg>
      {tip && (
        <div className="siteplan-tip" role="tooltip" style={{ left: tip.x, top: tip.y, transform: `translate(${tip.left ? 'calc(-100% - 12px)' : '14px'}, ${tip.up ? 'calc(-100% - 8px)' : '14px'})` }}>
          <strong>Road width: {widthText(tip.ft)}</strong>
          {tip.parts.length > 1 && (Math.abs(tip.parts[0].ft - tip.parts[1].ft) < 0.05 ? <span>{widthText(tip.parts[0].ft)} from each layout</span> : tip.parts.map(q => <span key={q.label}>{q.label}: {widthText(q.ft)}</span>))}
        </div>
      )}
      <div className="siteplan-zoom">
        <button type="button" className="btn sm" onClick={() => zoom(1 / 1.4)} aria-label="Zoom in">+</button>
        <button type="button" className="btn sm" onClick={() => zoom(1.4)} aria-label="Zoom out">−</button>
      </div>
    </div>
  );
}
