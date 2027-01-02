// The project's land by its four side measurements: the inputs on the project form, and the drawing of its real shape
// (site plan and 3D scene) with the roads on its sides and the main entrance. See lib/landShape.js.
import { Suspense, lazy, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SQFT_PER_UNIT, dateOnly, number } from '../lib/format.js';
import { SIDES, SIDE_UNITS, cents, divideShape, polyCentre, readShape, shapeEdges, solveShape } from '../lib/landShape.js';
import { hasToFit, packPlots } from '../lib/landPlots.js';
import { fitName, freeNumbers, readView, saveView } from '../lib/plotPlan.js';
import { BesidePlan, SceneBoundary, TiltView } from './Land3D.jsx';
import { ROAD, Tree, rng } from './SitePlan.jsx';

const LandScene = lazy(() => import('./LandScene.jsx'));

const ENTRANCE_ORDER = ['S', 'E', 'W', 'N']; // when no main entrance is chosen: the first side with a road
const r2 = v => Math.round(v * 100) / 100;
const AREA_UNITS = [['ACRE', 'Acre'], ['CENT', 'Cent'], ['GROUND', 'Ground'], ['HECTARE', 'Hectare'], ['ARE', 'Are'], ['SQM', 'Sq.m'], ['SQFT', 'Sq.ft']];
/** The solved land's area in an area unit: 2 decimals for sq.ft / sq.m, 4 (as saved) for the larger units. */
const areaIn = (solved, unit) => {
  if (unit === SIDE_UNITS[solved.shape.unit].areaUnit) return r2(solved.area);
  const v = solved.sqft / SQFT_PER_UNIT[unit];
  return unit === 'SQFT' || unit === 'SQM' ? r2(v) : Math.round(v * 10000) / 10000;
};
const roadSet = v => new Set(String(v || '').toUpperCase().split(/[^NESW]+/).filter(Boolean));

/**
 * Project form field: "Total area only" or "Four sides". With four sides (and the unit, and the diagonal if known)
 * the land's area is worked out and put in Total area; the area unit is picked only with Total area only; four sides keep the unit already picked, else Acre. A small drawing shows the shape as it is typed.
 * dates [{name, label}]: the form's date fields shown beside the diagonal (with four sides only), to fill that row.
 */
export function LandSidesInput({ value, onChange, values, setValues, dates = [], label = 'Land measurement' }) {
  const shape = readShape(value);
  const on = !!shape;
  const solved = on ? solveShape(shape) : null;
  const unit = SIDE_UNITS[shape?.unit || 'FT'];
  const areaUnit = SQFT_PER_UNIT[values.area_unit] ? values.area_unit : 'ACRE';
  const change = patch => {
    const next = { ...(shape || { unit: 'FT' }), ...patch };
    onChange(next);
    const r = solveShape(next);
    if (r.ok) setValues(s => ({ ...s, land_shape: next, total_area: areaIn(r, areaUnit), area_unit: areaUnit }));
  };
  const [full, setFull] = useState(false);
  const box = (k, label, hint) => (
    <label className="land-side">
      <span className="land-side-label">{label}{hint && <em> {hint}</em>}</span>
      <div className="land-side-input">
        <input type="number" inputMode="decimal" className="input" min="0" step="any" value={shape?.[k] ?? ''} placeholder={k === 'd' ? 'Optional' : 'Length'}
          onChange={e => change({ [k]: e.target.value === '' ? null : Number(e.target.value) })} />
        <span className="land-side-unit">{unit.short}</span>
      </div>
    </label>
  );
  const typed = on && ['n', 'e', 's', 'w', 'd'].some(k => shape[k] > 0);
  return (
    <div className="land-sides">
      <div className="land-sides-top">
      <div>
      <label>{label}{!on && <span className="req"> *</span>}</label>
      <div className="land-sides-head">
        <div className="land3d-seg" role="group" aria-label="How the land is measured">
          <button type="button" className={`btn sm ${!on ? 'primary' : ''}`} aria-pressed={!on} onClick={() => onChange(null)}>Total area only</button>
          <button type="button" className={`btn sm ${on ? 'primary' : ''}`} aria-pressed={on} onClick={() => { if (!on) onChange({ unit: 'FT' }); }}>Four sides (N, E, S, W)</button>
        </div>
        {!on && <select className="input" aria-label="Area unit" title="Area unit" value={SQFT_PER_UNIT[values.area_unit] ? values.area_unit : ''} onChange={e => setValues(s => ({ ...s, area_unit: e.target.value || null }))}>
          <option value="">Select</option>
          {AREA_UNITS.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
        </select>}
      </div>
      </div>
      {/* the four sides right beside the buttons, as they go round the land */}
      {on && (
        <div className="land-sides-fields four">
          {box('n', 'North', '(top)')}
          {box('e', 'East', '(right)')}
          {box('s', 'South', '(bottom)')}
          {box('w', 'West', '(left)')}
        </div>
      )}
      </div>
      {on && (
        <div className="land-sides-body">
          <div className="land-sides-fields rest">
            {/* then the unit, the diagonal and the dates */}
            <label className="land-side">
              <span className="land-side-label">Side unit</span>
              <select className="input" value={shape.unit} onChange={e => change({ unit: e.target.value })}>
                {Object.entries(SIDE_UNITS).map(([k, u]) => <option key={k} value={k}>{u.label}</option>)}
              </select>
            </label>
            {box('d', 'Diagonal', '(NW to SE corner)')}
            {dates.map(f => (
              <label key={f.name} className="land-side">
                <span className="land-side-label">{f.label}</span>
                <input type="date" className="input" value={dateOnly(values[f.name])} onChange={e => setValues(s => ({ ...s, [f.name]: e.target.value || null }))} />
              </label>
            ))}
            {(solved?.ok || (typed && solved?.error)) && <div className={`land-sides-result ${solved.ok ? 'ok' : 'bad'}`}>
              <div>{solved?.ok
                ? <>Area <strong>{number(r2(solved.area))} sq.{unit.short}</strong>{shape.unit === 'M' && <> ({number(Math.round(solved.sqft))} sq.ft)</>} · {number(r2(cents(solved.sqft)))} cents. <strong>Total area</strong>: <strong>{areaIn(solved, areaUnit).toLocaleString('en-IN', { maximumFractionDigits: 4 })} {AREA_UNITS.find(([k]) => k === areaUnit)[1]}</strong>.
                  {!solved.exact && <span className="muted"> Without the diagonal the shape is the best fit for these sides; enter it for the exact shape.</span>}</>
                : solved.error}</div>
            </div>}
          </div>
          {solved?.ok && (
            <button type="button" className="land-sides-thumb" title="Open the full page preview" onClick={() => setFull(true)}>
              <LandShapeThumb solved={solved} roadSides={values.road_sides} entrance={values.entrance_side} height={140} />
              <span className="land-sides-thumb-open">⛶ Full page preview</span>
            </button>
          )}
          {full && solved?.ok && <LandFullPage shape={shape} area={values.total_area} unit={values.area_unit} roadSides={values.road_sides} entrance={values.entrance_side} onClose={() => setFull(false)} />}
        </div>
      )}
    </div>
  );
}

/** The land drawn to scale from its sides, for the thumbnail on the form: roads along the sides that have one, the main entrance, side lengths, area. */
function LandShapeThumb({ solved, roadSides, entrance, height }) {
  const { pts, shape, width, depth } = solved;
  const u = SIDE_UNITS[shape.unit];
  const big = Math.max(width, depth);
  const rw = big * 0.075, pad = big * 0.2, fs = big * 0.065;
  const roads = roadSet(roadSides);
  const ent = entrance && entrance !== 'AUTO' ? entrance : ENTRANCE_ORDER.find(x => roads.has(x)) || null;
  const edges = shapeEdges(solved);
  const cx = pts.reduce((t, q) => t + q.x, 0) / 4, cy = pts.reduce((t, q) => t + q.y, 0) / 4;
  return (
    <svg className="land-shape-svg" viewBox={`${-pad} ${-pad} ${width + 2 * pad} ${depth + 2 * pad}`} preserveAspectRatio="xMidYMid meet" width="100%" height={height} role="img" aria-label={ariaOf(solved)}>
      <rect x={-pad * 3} y={-pad * 3} width={width + pad * 6} height={depth + pad * 6} fill="#dde8c6" />
      {edges.filter(g => roads.has(g.key)).map(g => (
        <g key={g.key}>
          <polygon points={strip(g, 0, rw, rw * 0.9)} fill="#4b5157" />
          <polyline points={strip(g, rw / 2, rw / 2, rw * 0.9, true)} stroke="#f2f2e8" strokeWidth={rw * 0.06} strokeDasharray={`${rw * 0.5} ${rw * 0.4}`} />
        </g>
      ))}
      <polygon points={pts.map(pt).join(' ')} fill="#b7d68a" stroke="#5f7d33" strokeWidth={big * 0.008} strokeLinejoin="round" />
      {ent && (() => {
        const g = edges.find(x => x.key === ent), w = Math.min(g.len * 0.25, big * 0.12), A = along(g, -w / 2, 0), C = along(g, w / 2, 0);
        return <line x1={A.x} y1={A.y} x2={C.x} y2={C.y} stroke="#e8710a" strokeWidth={big * 0.022} strokeLinecap="round"><title>Main entrance</title></line>;
      })()}
      {edges.map(g => {
        const side = Math.abs(g.nx) > 0.5, q = along(g, 0, (roads.has(g.key) ? rw : 0) + (side ? fs * 0.5 : fs * 1.4));
        return <text key={g.key} x={q.x} y={q.y} fontSize={fs} fontWeight="700" fill="#1c2733" textAnchor={anchorOf(g)} dominantBaseline="middle">{number(r2(g.len))} {u.short}</text>;
      })}
      <text x={cx} y={cy} fontSize={fs * 0.85} fontWeight="700" fill="#2f4a12" textAnchor="middle" dominantBaseline="middle">{number(Math.round(solved.area))} sq.{u.short}</text>
    </svg>
  );
}

const pt = q => `${q.x},${q.y}`;
/** The point t along a side from its middle, d outside it. */
const along = (g, t, d) => ({ x: g.mid.x + g.ux * t + g.nx * d, y: g.mid.y + g.uy * t + g.ny * d });
/** A strip from d0 to d1 outside a side, running ext past its corners (at an inward corner: up to the next side's strip); line: its d0 edge only. */
const strip = (g, d0, d1, ext, line = false) => {
  const lo = d => -g.len / 2 - (g.ra ? -d * g.ra : ext), hi = d => g.len / 2 + (g.rb ? -d * g.rb : ext);
  return [along(g, lo(d0), d0), along(g, hi(d0), d0), ...(line ? [] : [along(g, hi(d1), d1), along(g, lo(d1), d1)])].map(pt).join(' ');
};
const anchorOf = g => (Math.abs(g.nx) <= 0.5 ? 'middle' : g.nx > 0 ? 'start' : 'end');
const ariaOf = ({ shape: s, area }) => `Land: North ${s.n}, East ${s.e}, South ${s.s}, West ${s.w} ${SIDE_UNITS[s.unit].short}; about ${number(Math.round(area))} square ${SIDE_UNITS[s.unit].label.toLowerCase()}`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const SIDE_NAME = Object.fromEntries(SIDES.map(([k, name]) => [k.toUpperCase(), name]));

/** The sides with a road and the main entrance's side, as the Total area preview takes them: no road entered = one on the South. */
const access = (roadSides, entrance) => {
  const roads = roadSet(roadSides), chosen = entrance && entrance !== 'AUTO' ? entrance : null;
  if (!roads.size) roads.add('S');
  if (chosen) roads.add(chosen);
  return { roads, gate: chosen || ENTRANCE_ORDER.find(k => roads.has(k)) };
};

/** Top-down site plan of the land's real shape, with its layouts (divided: divideLand), in the style of SitePlan.jsx. Scroll or +/− to zoom, drag to move, double-click to reset. */
function LandShapePlan({ solved, divided = null, roadSides, entrance, height, resetKey = 0 }) {
  const OFF = 20, RW = 44; // road band: gap from the boundary, width (the land's longest extent is 1000 units)
  const { shape } = solved, u = SIDE_UNITS[shape.unit];
  const k = 1000 / Math.max(solved.width, solved.depth); // drawing units per foot / metre
  const pts = solved.pts.map(q => ({ x: q.x * k, y: q.y * k })), W = solved.width * k, D = solved.depth * k;
  const edges = shapeEdges({ pts });
  const { roads, gate } = access(roadSides, entrance);
  const PAD = 150, VB0 = { x: -PAD, y: -PAD, w: W + 2 * PAD, h: D + 2 * PAD };
  const [vb, setVb] = useState(VB0);
  const vbRef = useRef(vb); vbRef.current = vb;
  const svg = useRef(null), drag = useRef(null), clipId = useId();
  useEffect(() => { setVb(VB0); }, [resetKey, W, D]); // eslint-disable-line react-hooks/exhaustive-deps
  const scaleOf = v => { const r = svg.current.getBoundingClientRect(); return { r, s: Math.min(r.width / v.w, r.height / v.h) }; };
  const zoom = (f, cx, cy) => {
    const v = vbRef.current, { r, s } = scaleOf(v), w = clamp(v.w * f, 100, (W + 2 * PAD) * 1.1), q = w / v.w;
    const p = cx == null ? { x: v.x + v.w / 2, y: v.y + v.h / 2 } : { x: v.x + (cx - r.left - (r.width - v.w * s) / 2) / s, y: v.y + (cy - r.top - (r.height - v.h * s) / 2) / s };
    setVb({ x: p.x - (p.x - v.x) * q, y: p.y - (p.y - v.y) * q, w, h: v.h * q });
  };
  const zoomRef = useRef(zoom); zoomRef.current = zoom;
  useEffect(() => {
    const el = svg.current, onWheel = e => { e.preventDefault(); zoomRef.current(e.deltaY > 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  const onDown = e => { drag.current = { x: e.clientX, y: e.clientY, v: vbRef.current }; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const onMove = e => { const d = drag.current; if (d) { const { s } = scaleOf(d.v); setVb({ ...d.v, x: d.v.x - (e.clientX - d.x) / s, y: d.v.y - (e.clientY - d.y) / s }); } };
  const onUp = () => { drag.current = null; };

  const scaled = p => p.map(q => ({ x: q.x * k, y: q.y * k }));
  const layouts = (divided?.layouts || []).map(l => ({ ...l, pts: scaled(l.pts), plots: l.plots?.map(q => ({ ...q, pts: scaled(q.pts) })), roads: l.roads?.map(scaled) }));
  const free = divided ? divided.free && scaled(divided.free) : pts; // land in no layout: the whole land when none are given
  const inside = (x, y, m, sides = edges) => { // in the land (or a part of it), at least m from every side
    let odd = false, dist = Infinity;
    sides.forEach(({ a, b, ux, uy, len }) => {
      if ((a.y > y) !== (b.y > y) && x < a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)) odd = !odd;
      const t = clamp((x - a.x) * ux + (y - a.y) * uy, 0, len);
      dist = Math.min(dist, Math.hypot(x - a.x - ux * t, y - a.y - uy * t));
    });
    return odd && dist > m;
  };
  const gateEdge = edges.find(g => g.key === gate), gateW = Math.min(clamp((30 * k) / u.toFt, 18, 60), gateEdge.len * 0.4);
  // the middle of the longer diagonal's half that lies inside: the label's place even when a corner points inward
  const mids = [[0, 2], [1, 3]].map(([i, j]) => ({ x: (pts[i].x + pts[j].x) / 2, y: (pts[i].y + pts[j].y) / 2 }));
  const avg = { x: (mids[0].x + mids[1].x) / 2, y: (mids[0].y + mids[1].y) / 2 };
  const c = layouts.length ? free && polyCentre(free) : [avg, ...mids].find(q => inside(q.x, q.y, 10)) || avg;
  const freeEdges = free && polyEdges(free);
  const freeText = layouts.length ? 'NOT IN A LAYOUT' : 'LAND', freeArea = free ? polySize(free) / (k * k) : 0;
  const r = rng(97), trees = [];
  for (let i = 0; free && i < 400 && trees.length < 30; i++) {
    const x = r() * W, y = r() * D;
    if (inside(x, y, 14, freeEdges) && !(Math.abs(y - c.y) < 40 && Math.abs(x - c.x) < 210)) trees.push({ x, y, r: 9 });
  }
  const sign = along(gateEdge, 0, OFF / 2), entryText = along(gateEdge, 0, -26);
  const ink = '#3b2f1e', scaleLen = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find(n => n * k >= 110) || 5000;
  return (
    <div className="siteplan" style={{ height }}>
      <svg ref={svg} viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} preserveAspectRatio="xMidYMid meet" width="100%" height="100%" role="img" aria-label={ariaOf(solved)}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp} onDoubleClick={() => setVb(VB0)}
        style={{ cursor: 'grab', touchAction: 'none' }} fontFamily="Inter, 'Segoe UI', system-ui, sans-serif">
        <rect x={-3000} y={-3000} width={7000} height={7000} fill="#dde8c6" />
        {/* roads along the sides that touch one, the way in and its zebra crossing */}
        {edges.filter(g => roads.has(g.key)).map(g => <polygon key={g.key} points={strip(g, OFF, OFF + RW, 2500)} fill={ROAD} />)}
        {edges.filter(g => roads.has(g.key)).map(g => {
          const q = along(g, g.len * 0.32, OFF + RW / 2);
          const deg = upright(g);
          return (
            <g key={g.key}>
              <polyline points={strip(g, OFF + RW / 2, 0, 2500, true)} stroke="#f2f2e8" strokeWidth="2" strokeDasharray="16 12" />
              <text x={q.x} y={q.y} fill="#fff" fontSize="14" fontWeight="700" letterSpacing="2" textAnchor="middle" dominantBaseline="middle" stroke={ROAD} strokeWidth="5" paintOrder="stroke" transform={`rotate(${deg} ${q.x} ${q.y})`}>ROAD</text>
            </g>
          );
        })}
        <polygon points={[along(gateEdge, -gateW / 2, -2), along(gateEdge, gateW / 2, -2), along(gateEdge, gateW / 2, OFF + 2), along(gateEdge, -gateW / 2, OFF + 2)].map(pt).join(' ')} fill={ROAD} />
        {Array.from({ length: 5 }, (_, i) => {
          const t = -gateW / 2 + 3 + (i * (gateW - 6)) / 5, w = (gateW - 6) / 10;
          return <polygon key={i} points={[along(gateEdge, t, OFF + 6), along(gateEdge, t + w, OFF + 6), along(gateEdge, t + w, OFF + RW - 6), along(gateEdge, t, OFF + RW - 6)].map(pt).join(' ')} fill="#f2f2e8" />;
        })}
        {/* the land, its boundary wall and trees */}
        <polygon points={pts.map(pt).join(' ')} fill="#b9d98c" stroke="#8c8f7a" strokeWidth="4" strokeLinejoin="round" />
        {trees.map((t, i) => <Tree key={i} {...t} />)}
        {/* its layouts, each with its share of the area; the lengths of their own sides on the inside */}
        {layouts.map(l => (
          <g key={l.n}>
            <title>{`${l.label}${l.name ? ` · ${l.name}` : ''} · ${l.areaText}`}</title>
            <polygon points={l.pts.map(pt).join(' ')} fill="#efe8d2" />
            <polygon points={l.pts.map(pt).join(' ')} fill={l.color} fillOpacity={l.current ? 0.38 : 0.2} stroke={l.color} strokeWidth={l.current ? 5 : 2.5} strokeLinejoin="round" />
            {l.roads?.length > 0 && <clipPath id={`${clipId}-${l.n}`}><polygon points={l.pts.map(pt).join(' ')} /></clipPath>}
            {l.roads?.length > 0 && <g clipPath={`url(#${clipId}-${l.n})`}>{l.roads.map((q, i) => <polygon key={i} points={q.map(pt).join(' ')} fill={ROAD} />)}</g>}
            {l.plots?.map((q, i) => {
              const [a, b, d] = q.pts, w = Math.hypot(b.x - a.x, b.y - a.y), h = Math.hypot(d.x - b.x, d.y - b.y), x = (a.x + d.x) / 2, y = (a.y + d.y) / 2;
              // the text runs along the plot's longer side when that is where it fits
              const along = w >= h * 0.8 ? q.angle : q.angle + Math.PI / 2, tw = w >= h * 0.8 ? w : h, th = w >= h * 0.8 ? h : w;
              const fs = Math.min(tw * 0.28, th * 0.34, 30), sfs = Math.min(fs * 0.6, (tw * 0.88) / (String(q.size || '').length * 0.56 || 1));
              const solid = !q.ghost && !q.highlight && q.tint && (q.tintOpacity ?? 0.5) > 0.7, ink = q.highlight || solid ? '#fff' : q.ghost ? '#8a7a5c' : '#3b2f1e';
              const buyer = fitName(q.buyer, tw * 0.9, Math.min(fs * 0.7, th * 0.16), Math.max(4.5, Math.min(sfs, th * 0.16, fs * 0.7)));
              return (
                <g key={i}>
                  <title>{q.title || `Plot ${q.number}`}</title>
                  <polygon points={q.pts.map(pt).join(' ')} fill={q.highlight ? q.color || '#e8710a' : q.ghost ? '#f7f1e2' : '#f3e1bd'} stroke={q.highlight ? '#ffb703' : '#9b7b4c'} strokeWidth={q.highlight ? 3 : 1.5} strokeDasharray={q.ghost ? '5 4' : undefined} />
                  {q.tint && !q.highlight && <polygon points={q.pts.map(pt).join(' ')} fill={q.tint} opacity={q.tintOpacity ?? 0.5} />}
                  {fs >= 4 && (
                    <g transform={`rotate(${upright({ ux: Math.cos(along), uy: Math.sin(along) })} ${x} ${y})`} fill={ink} textAnchor="middle">
                      {q.number && <text x={x} y={y - (sfs >= 4 ? sfs * 0.6 : 0)} fontSize={fs} fontWeight="700" dominantBaseline="middle">{String(q.number).padStart(2, '0')}</text>}
                      {q.size && sfs >= 4 && <text x={x} y={y + fs * 0.62} fontSize={sfs} dominantBaseline="middle">{q.size}</text>}
                      {buyer && <text className="plot-buyer" x={x} y={y + (q.size && sfs >= 4 ? fs * 0.62 + sfs * 0.5 : fs * 0.5) + buyer.fs * 0.8} fontSize={buyer.fs} fontWeight="700" dominantBaseline="middle">{buyer.text}</text>}
                    </g>
                  )}
                </g>
              );
            })}
            {!l.plots?.length && polyEdges(l.pts).map((g, i) => {
              if (g.len < 70 || edges.some(e => Math.abs(e.len - g.len) < 1 && Math.hypot(e.mid.x - g.mid.x, e.mid.y - g.mid.y) < 1)) return null; // too short, or a whole side of the land (labelled outside)
              const q = along(g, 0, -13), deg = upright(g);
              return <text key={i} x={q.x} y={q.y} fontSize="13" fontWeight="600" fill="#3b2f1e" textAnchor="middle" dominantBaseline="middle" stroke="#f6f1e1" strokeWidth="4" paintOrder="stroke" transform={`rotate(${deg} ${q.x} ${q.y})`}>{number(r2(g.len / k))} {u.short}</text>;
            })}
          </g>
        ))}
        {layouts.filter(l => !l.plots?.length).map(l => {
          const q = polyCentre(l.pts), xs = l.pts.map(o => o.x), room = Math.max(...xs) - Math.min(...xs);
          const fs = clamp((room * 0.8) / (l.label.length * 0.6), 7, 22);
          return (
            <text key={l.n} x={q.x} y={q.y - fs * 0.4} fontSize={fs} fontWeight="700" fill="#1c2733" textAnchor="middle" dominantBaseline="middle" stroke="#ffffff" strokeWidth={fs / 4} paintOrder="stroke">
              {l.label}<tspan x={q.x} dy={fs * 1.2} fontSize={fs * 0.8} fontWeight="600">{l.areaText}</tspan></text>
          );
        })}
        {edges.map(g => Array.from({ length: Math.floor(g.len / 70) }, (_, i) => {
          const t = -g.len / 2 + 35 + i * 70, road = roads.has(g.key), q = along(g, t, road ? OFF / 2 : 25);
          return (g.key === gate && Math.abs(t) < gateW) || Math.abs(t) < (road ? 0 : 80) ? null : <Tree key={`${g.key}${i}`} x={q.x} y={q.y} r={road ? 6 : 11} />;
        }))}
        {!layouts.length && <line x1={pts[0].x} y1={pts[0].y} x2={pts[2].x} y2={pts[2].y} stroke="#5f7d33" strokeWidth="2" strokeDasharray="12 10" opacity="0.6"><title>{`Diagonal ${number(r2(solved.diag))} ${u.short}${solved.exact ? '' : ' (worked out)'}`}</title></line>}
        {c && <text x={c.x} y={c.y} fontSize={layouts.length ? 14 : 22} fontWeight="700" fill="#2f5a1d" textAnchor="middle" dominantBaseline="middle" stroke="#e8f3d6" strokeWidth="5" paintOrder="stroke">{freeText} · {number(Math.round(freeArea))} SQ.{u.short.toUpperCase()}</text>}
        {/* each side's length, beyond its road */}
        {edges.map(g => {
          const q = along(g, 0, (roads.has(g.key) ? OFF + RW : 0) + (Math.abs(g.nx) > 0.5 ? 12 : 26));
          return (
            <text key={g.key} x={q.x} y={q.y} fontSize="20" fontWeight="700" fill="#1c2733" textAnchor={anchorOf(g)} dominantBaseline="middle" stroke="#dde8c6" strokeWidth="5" paintOrder="stroke">
              {number(r2(g.len / k))} {u.short}<tspan x={q.x} dy="20" fontSize="14" fontWeight="600" fill="#5d6b7a">{SIDE_NAME[g.key]}</tspan></text>
          );
        })}
        {/* entry, north arrow, scale */}
        <circle cx={sign.x} cy={sign.y} r={11} fill="#fff" stroke={ink} strokeWidth="2" />
        <text x={sign.x} y={sign.y + 1} fontSize="8" fontWeight="700" fill={ink} textAnchor="middle" dominantBaseline="middle">IN</text>
        <text x={entryText.x} y={entryText.y} fontSize="15" fontWeight="800" fill="#b3470a" dominantBaseline="middle" textAnchor={{ start: 'end', end: 'start', middle: 'middle' }[anchorOf(gateEdge)]} stroke="#e8f3d6" strokeWidth="4" paintOrder="stroke">MAIN ENTRANCE</text>
        <g transform={`translate(${VB0.x + VB0.w - 28}, ${VB0.y + 26})`}>
          <circle r={20} fill="#fff" stroke={ink} strokeWidth="1.5" />
          <path d="M0,-15 L7,6 L0,2 L-7,6 Z" fill="#c0392b" />
          <text y={15} fontSize="10" fontWeight="700" fill={ink} textAnchor="middle">N</text>
        </g>
        <g transform={`translate(${VB0.x + 14}, ${VB0.y + 16})`}>
          <rect width={scaleLen * k} height={6} fill={ink} />
          <rect width={(scaleLen * k) / 2} height={6} fill="#fff" stroke={ink} strokeWidth="1" />
          <text x={scaleLen * k + 8} y={6} fontSize="12" fill={ink}>{number(scaleLen)} {u.short}</text>
        </g>
      </svg>
      <div className="siteplan-zoom">
        <button type="button" className="btn sm" onClick={() => zoom(1 / 1.4)} aria-label="Zoom in">+</button>
        <button type="button" className="btn sm" onClick={() => zoom(1.4)} aria-label="Zoom out">−</button>
      </div>
    </div>
  );
}

/** The sides of any part of the land (corners clockwise), as shapeEdges gives them. */
const polyEdges = p => p.map((a, i) => {
  const b = p[(i + 1) % p.length], len = Math.hypot(b.x - a.x, b.y - a.y) || 1e-9, ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  return { a, b, ux, uy, nx: uy, ny: -ux, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, len };
});
const polySize = p => Math.abs(p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q.x * r.y - r.x * q.y; }, 0)) / 2;
/** The angle of text along a side, never upside down. */
const upright = g => { const deg = (Math.atan2(g.uy, g.ux) * 180) / Math.PI; return deg > 90 || deg <= -90 ? deg + 180 : deg; };

/**
 * The land divided into layouts (landGeometry strips): { layouts: [{ n, label, name, color, current, areaText, pts, plots, roads, missing }], free }, or null when there are none.
 * plots: Map of layout number → { items, gapFt, insets } to place in it (lib/landPlots.js packPlots).
 */
const divideLand = (solved, strips, plots) => {
  if (!strips?.length) return null;
  const { parts, free } = divideShape(solved, strips);
  const ft = SIDE_UNITS[solved.shape.unit].toFt, sides = shapeEdges(solved);
  const toFt = p => p.map(q => ({ x: q.x * ft, y: q.y * ft })), fromFt = p => p.map(q => ({ x: q.x / ft, y: q.y / ft }));
  /** The side of the land a layout's edge lies on, or for a line between layouts the way it looks. */
  const sideOf = p => i => {
    const g = polyEdges(p)[i], on = sides.find(e => [g.a, g.b].every(q => Math.abs((q.x - e.a.x) * e.nx + (q.y - e.a.y) * e.ny) < solved.width * 1e-4));
    return on ? on.key : Math.abs(g.nx) > Math.abs(g.ny) ? (g.nx > 0 ? 'E' : 'W') : g.ny > 0 ? 'S' : 'N';
  };
  // plots still to be created are numbered as they are placed: the lowest numbers their layout has free
  const numbers = new Map(), nextNo = g => {
    if (!numbers.has(g)) numbers.set(g, freeNumbers([...plots.values()].filter(w => w.group === g).flatMap(w => [...w.taken, ...w.items.filter(q => !q.ghost).map(q => q.number)])));
    return numbers.get(g)();
  };
  const named = (q, g) => { if (!q.ghost || !g) return q; const number = nextNo(g); return { ...q, number, title: q.title?.replace(/^Plot \S* ?\(/, `Plot ${number} (`) }; };
  const placed = (n, pts) => {
    const want = plots?.get(n);
    if (!want) return {};
    const r = packPlots({ outline: toFt(pts), sideOf: sideOf(pts), ...want });
    return { plots: r.placed.map(q => ({ ...named(q.item, want.group), angle: q.angle, pts: fromFt(q.pts) })), roads: [...r.sideRoads, ...r.roads].map(fromFt), missing: r.missing, planned: want.items.filter(hasToFit).length };
  };
  return { free, layouts: strips.map((st, i) => parts[i] && { n: st.n, label: st.label, name: st.name, color: st.color, current: !!st.layout?.current,
    areaText: `${number(Math.round(st.f * solved.sqft))} sq.ft`, pts: parts[i], ...placed(st.n, parts[i]) }).filter(Boolean) };
};

const plotsText = list => { const n = list.filter(q => !q.ghost).length, fresh = list.filter(q => q.ghost && q.must).length, more = list.length - n - fresh; return [n && `${n} plot${n === 1 ? '' : 's'}`, fresh && `${fresh} new`, more && `room for ${more}${n ? ' more' : ''}`].filter(Boolean).join(', '); };

/** The outline as LandScene takes it: centred, as fractions of the land's longest extent. */
const sceneShape = (solved, divided) => {
  const big = Math.max(solved.width, solved.depth), u = SIDE_UNITS[solved.shape.unit];
  const at = q => ({ x: (q.x - solved.width / 2) / big, z: (q.y - solved.depth / 2) / big });
  return { pts: solved.pts.map(at), ...(divided ? { free: divided.free && divided.free.map(at), layouts: divided.layouts.map(l => ({ label: `${l.label} · ${l.plots?.length ? plotsText(l.plots) : l.areaText}`, color: l.color, current: l.current, pts: l.pts.map(at), tag: at(polyCentre(l.pts)),
    roads: (l.roads || []).map(q => q.map(at)), plots: (l.plots || []).map(q => ({ number: q.number, buyer: q.buyer, ghost: q.ghost, highlight: q.highlight, label: q.label, color: q.highlight ? q.color : q.tint, opacity: q.tintOpacity, angle: q.angle, pts: q.pts.map(at) })) })) } : {}), edges: shapeEdges(solved).map(g => ({ key: g.key, len: g.len / big, mid: at(g.mid), nx: g.nx, nz: g.ny, ra: g.ra, rb: g.rb, label: `${SIDE_NAME[g.key]} ${number(r2(g.len))} ${u.short}` })) };
};

/** The land preview over the whole page. Esc or Close goes back to where it was opened. */
function LandFullPage({ onClose, ...land }) {
  const box = useRef(null), close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const back = document.activeElement, scroll = document.body.style.overflow;
    const onKey = e => {
      if (e.key === 'Escape') { close.current(); return; }
      if (e.key !== 'Tab') return; // keep the focus in the preview
      const all = [...box.current.querySelectorAll('button')], at = all.indexOf(document.activeElement);
      if (at < 0 || at === (e.shiftKey ? 0 : all.length - 1)) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0]?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    box.current.focus();
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = scroll; back?.focus?.(); };
  }, []);
  return createPortal(
    <div ref={box} className="land-full" role="dialog" aria-modal="true" aria-label="Preview of the land" tabIndex={-1}>
      <LandShapeView {...land} onClose={onClose} />
    </div>, document.body);
}

/** The land's own shape, shown like the Total area preview (Land3D): site plan / 3D scene and the figures under it. area + unit: the total area as saved.
 * layouts: the project's layouts (landGeometry strips), drawn inside the land by their exact areas. plots: what to place in them (divideLand). summary: shown above the drawing.
 * planHeight / compact: for a form's side panel (the drawing's height; without the figures). onClose: given when it fills the page (LandFullPage). */
export function LandShapeView({ shape, area, unit, roadSides, entrance, title = 'Preview of the land', height: inlineH = 380, planHeight = null, compact = false, layouts = null, plots = null, summary = null, onClose = null, side = null }) {
  const height = onClose ? '100%' : inlineH; // on the full page: whatever is left of the screen
  const [full, setFull] = useState(false);
  const solved = solveShape(shape);
  const divided = useMemo(() => (solved.ok ? divideLand(solved, layouts, plots) : null), // placing many plots takes a moment: only when something changed
    [JSON.stringify(readShape(shape)), JSON.stringify((layouts || []).map(st => [st.n, st.f, st.dir, st.label, st.name, st.color])), JSON.stringify(plots && [...plots])]); // eslint-disable-line react-hooks/exhaustive-deps
  const [view, setViewState] = useState(readView);
  const setView = v => { setViewState(v); saveView(v); };
  const [resetKey, setResetKey] = useState(0);
  const [noGl, setNoGl] = useState(false);
  const compass = useRef(null);
  if (!solved.ok) return <div className="alert error mt">{solved.error || 'Enter the four sides of the land.'}</div>;
  const s = solved.shape, u = SIDE_UNITS[s.unit];
  const { roads, gate } = access(roadSides, entrance);
  const short = (divided?.layouts || []).filter(l => l.missing?.length), hasPlots = divided?.layouts.some(l => l.plots?.length || l.missing?.length);
  const placeholder = msg => <div className="land3d-canvas land3d-placeholder" style={{ height }}>{msg}</div>;
  return (
    <div className="land3d">
      <div className="land3d-head">
        <h3>{title}</h3>
        <div className="land3d-tools">
          <div className="land3d-seg" role="group" aria-label="View">
            <button type="button" className={`btn sm ${view === 'plan' ? 'primary' : ''}`} aria-pressed={view === 'plan'} onClick={() => setView('plan')}>Site plan</button>
            <button type="button" className={`btn sm ${view === '3d' ? 'primary' : ''}`} aria-pressed={view === '3d'} onClick={() => setView('3d')}>3D</button>
          </div>
          <button type="button" className="btn sm" onClick={() => setResetKey(n => n + 1)}>Reset view</button>
          {onClose ? <button type="button" className="btn sm primary" onClick={onClose}>✕ Close</button>
            : <button type="button" className="btn sm" onClick={() => setFull(true)}>⛶ Full page</button>}
        </div>
      </div>
      {summary}
      {short.length > 0 && (
        <div className="alert warn">
          {short.map(l => <div key={l.n}>{l.label}: {l.planned - l.missing.length} of {l.planned} plots fit on the actual land. No place found for {l.missing.slice(0, 20).map(q => q.number || '(new)').join(', ')}{l.missing.length > 20 ? '…' : ''}.</div>)}
          Try fewer or smaller plots.
        </div>
      )}
      <BesidePlan side={side}>
      <div className="land3d-stage">
        {view === 'plan' ? <LandShapePlan solved={solved} divided={divided} roadSides={roadSides} entrance={entrance} height={onClose ? height : planHeight || Math.max(height, 560)} resetKey={resetKey} />
          : noGl ? <TiltView height={onClose ? Math.max(320, window.innerHeight - 200) : height} resetKey={resetKey} compassRef={compass} onRetry={() => setNoGl(false)}>
            {size => <LandShapePlan solved={solved} divided={divided} roadSides={roadSides} entrance={entrance} height={size} />}
          </TiltView> : (
          <SceneBoundary fallback={placeholder('The 3D view could not be shown.')}>
            <Suspense fallback={placeholder('Loading 3D view…')}>
              <LandScene sideFt={Math.max(solved.width, solved.depth) * u.toFt} shape={sceneShape(solved, divided)} roadSides={[...roads]} entrance={gate} height={height} resetKey={resetKey} onError={() => setNoGl(true)}
                onAzimuth={a => { if (compass.current) compass.current.style.transform = `rotate(${a}rad)`; }} />
            </Suspense>
          </SceneBoundary>
        )}
        {view === '3d' && <div className="land3d-compass" aria-hidden="true"><div ref={compass}><span>N</span></div></div>}
        <div className="land3d-hint">{view === 'plan' ? 'Scroll or +/− to zoom · drag to move · double-click to reset' : noGl ? 'Drag to turn and tilt · scroll to zoom · double-click to reset' : 'Drag to rotate · scroll to zoom · right-drag to move'}</div>
      </div>
      </BesidePlan>
      {divided && (
        <div className="land3d-legend">
          {divided.layouts.map(l => <span key={l.n}><i style={{ background: l.color }} />{l.current ? <strong>{l.label}</strong> : l.label}{l.name ? ` · ${l.name}` : ''} · {l.areaText}{l.plots?.length ? ` · ${plotsText(l.plots)}` : ''}</span>)}
          {divided.free && <span><i style={{ background: '#b9d98c' }} />Not in a layout · {number(Math.round(polySize(divided.free) * u.toFt * u.toFt))} sq.ft</span>}
        </div>
      )}
      {!compact && <div className="land3d-facts">
        {Number(area) > 0 && <div><span className="muted">Total</span><strong>{Number(area).toLocaleString('en-IN', { maximumFractionDigits: 4 })} {(AREA_UNITS.find(([k]) => k === unit)?.[1] || 'Acre').toLowerCase()}</strong></div>}
        <div><span className="muted">In sq.ft</span><strong>{number(Math.round(solved.sqft))}</strong></div>
        <div><span className="muted">In sq.m</span><strong>{number(Math.round(solved.sqft / SQFT_PER_UNIT.SQM))}</strong></div>
        <div><span className="muted">In cents</span><strong>{number(r2(cents(solved.sqft)))}</strong></div>
        <div><span className="muted">Sides</span><strong>N {number(s.n)} · E {number(s.e)} · S {number(s.s)} · W {number(s.w)} {u.short}</strong></div>
        <div><span className="muted">Diagonal NW–SE{solved.exact ? '' : ' (worked out)'}</span><strong>{number(r2(solved.diag))} {u.short}</strong></div>
        <div><span className="muted">30×40 plots (gross)</span><strong>≈ {number(Math.floor(solved.sqft / 1200))}</strong></div>
      </div>}
      <div className="small muted">Drawn to scale from the four sides, with a compound wall and access road.{divided && ' Each layout keeps its exact area; the lines between them are a suggestion, not the approved drawing.'}
        {hasPlots && ' Plots are drawn at their true size, only where they lie wholly inside the boundary and clear of the roads. Their places are indicative; parks and drains are on the planner view only.'}
        {!solved.exact && ' Four sides alone do not fix the shape, so this is the best fit for them (the largest area those sides can close). Enter the North-West to South-East diagonal on the project for the exact shape.'}</div>
      {full && <LandFullPage shape={shape} area={area} unit={unit} roadSides={roadSides} entrance={entrance} layouts={layouts} plots={plots} title={title} onClose={() => setFull(false)} />}
    </div>
  );
}
