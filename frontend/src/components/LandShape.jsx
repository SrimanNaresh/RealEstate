// The project's land by its four side measurements: the inputs on the project form, and the drawing of its real shape
// (site plan, and a tilted 3D board) with the roads on its sides and the main entrance. See lib/landShape.js.
import { useRef, useState } from 'react';
import { number } from '../lib/format.js';
import { SIDES, SIDE_UNITS, acres, cents, readShape, solveShape } from '../lib/landShape.js';
import { TiltView } from './Land3D.jsx';

const SIDE_IDX = { N: 0, E: 1, S: 2, W: 3 };
const ENTRANCE_ORDER = ['S', 'E', 'W', 'N']; // when no main entrance is chosen: the first side with a road
const r2 = v => Math.round(v * 100) / 100;
const roadSet = v => new Set(String(v || '').toUpperCase().split(/[^NESW]+/).filter(Boolean));

/**
 * Project form field: "Total area only" or "Four sides". With four sides (and the unit, and the diagonal if known)
 * the land's area is worked out and put in Total area / Area unit; a small drawing shows the shape as it is typed.
 */
export function LandSidesInput({ value, onChange, values, setValues }) {
  const shape = readShape(value);
  const on = !!shape;
  const solved = on ? solveShape(shape) : null;
  const unit = SIDE_UNITS[shape?.unit || 'FT'];
  const change = patch => {
    const next = { ...(shape || { unit: 'FT' }), ...patch };
    onChange(next);
    const r = solveShape(next);
    if (r.ok) setValues(s => ({ ...s, land_shape: next, total_area: r2(r.area), area_unit: SIDE_UNITS[next.unit].areaUnit }));
  };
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
      <div className="land3d-seg" role="group" aria-label="How the land is measured">
        <button type="button" className={`btn sm ${!on ? 'primary' : ''}`} aria-pressed={!on} onClick={() => onChange(null)}>Total area only</button>
        <button type="button" className={`btn sm ${on ? 'primary' : ''}`} aria-pressed={on} onClick={() => { if (!on) onChange({ unit: 'FT' }); }}>Four sides (N, E, S, W)</button>
      </div>
      {on && (
        <div className="land-sides-body">
          <div className="land-sides-fields">
            {/* the four sides in one row, as they go round the land */}
            {box('n', 'North', '(top)')}
            {box('e', 'East', '(right)')}
            {box('s', 'South', '(bottom)')}
            {box('w', 'West', '(left)')}
            {/* then the unit and the diagonal */}
            <label className="land-side">
              <span className="land-side-label">Side unit</span>
              <select className="input" value={shape.unit} onChange={e => change({ unit: e.target.value })}>
                {Object.entries(SIDE_UNITS).map(([k, u]) => <option key={k} value={k}>{u.label}</option>)}
              </select>
            </label>
            {box('d', 'Diagonal', '(NW to SE corner)')}
            <div className={`land-sides-result${solved?.ok ? ' ok' : typed && solved?.error ? ' bad' : ''}`}>
              {solved?.ok
                ? <>Area <strong>{number(r2(solved.area))} sq.{unit.short}</strong>{shape.unit === 'M' && <> ({number(Math.round(solved.sqft))} sq.ft)</>} · {number(r2(cents(solved.sqft)))} cents, put in <strong>Total area</strong>.
                  {!solved.exact && <span className="muted"> Without the diagonal the shape is the best fit for these sides; enter it for the exact shape.</span>}</>
                : typed ? solved?.error : 'Enter the four sides as measured (the diagonal if you have it); the area is worked out from them.'}
            </div>
          </div>
          {solved?.ok && (
            <div className="land-sides-thumb" title="The land as entered">
              <LandShapePlan solved={solved} roadSides={values.road_sides} entrance={values.entrance_side} height={190} small />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The land drawn to scale from its sides: the plot of land, roads along the sides that have one, the main entrance,
 * each side's length, the diagonal and the area. small: fewer labels (for the thumbnail on the form).
 */
export function LandShapePlan({ solved, roadSides, entrance, height = 420, small = false }) {
  const { pts, shape, width, depth } = solved;
  const u = SIDE_UNITS[shape.unit];
  const big = Math.max(width, depth);
  const rw = big * 0.075; // road drawn this wide, whatever the land's size
  const pad = big * (small ? 0.2 : 0.3);
  const fs = big * (small ? 0.065 : 0.036);
  const roads = roadSet(roadSides);
  const ent = entrance && entrance !== 'AUTO' ? entrance : ENTRANCE_ORDER.find(x => roads.has(x)) || null;
  const lens = [shape.n, shape.e, shape.s, shape.w];
  const edges = [0, 1, 2, 3].map(i => {
    const a = pts[i], b = pts[(i + 1) % 4], dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy);
    const nx = dy / l, ny = -dx / l; // outward (the corners go clockwise on the screen)
    return { a, b, ux: dx / l, uy: dy / l, nx, ny, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, key: ['N', 'E', 'S', 'W'][i], len: lens[i] };
  });
  const pt = q => `${q.x},${q.y}`;
  const cx = pts.reduce((s, q) => s + q.x, 0) / 4, cy = pts.reduce((s, q) => s + q.y, 0) / 4;
  const vb = `${-pad} ${-pad} ${width + 2 * pad} ${depth + 2 * pad}`;
  return (
    <svg className="land-shape-svg" viewBox={vb} preserveAspectRatio="xMidYMid meet" width="100%" height={height} role="img"
      aria-label={`Land: North ${lens[0]}, East ${lens[1]}, South ${lens[2]}, West ${lens[3]} ${u.short}; about ${number(Math.round(solved.area))} square ${u.label.toLowerCase()}`}>
      <rect x={-pad * 3} y={-pad * 3} width={width + pad * 6} height={depth + pad * 6} fill="#dde8c6" />
      {/* roads along the sides that have one */}
      {edges.filter(g => roads.has(g.key)).map(g => {
        const ext = rw * 0.9, A = { x: g.a.x - g.ux * ext, y: g.a.y - g.uy * ext }, B = { x: g.b.x + g.ux * ext, y: g.b.y + g.uy * ext };
        const o = q => ({ x: q.x + g.nx * rw, y: q.y + g.ny * rw }), m = q => ({ x: q.x + g.nx * rw / 2, y: q.y + g.ny * rw / 2 });
        return (
          <g key={g.key}>
            <polygon points={[A, B, o(B), o(A)].map(pt).join(' ')} fill="#4b5157" />
            <line x1={m(A).x} y1={m(A).y} x2={m(B).x} y2={m(B).y} stroke="#f2f2e8" strokeWidth={rw * 0.06} strokeDasharray={`${rw * 0.5} ${rw * 0.4}`} />
          </g>
        );
      })}
      {/* the land with its boundary wall */}
      <polygon points={pts.map(pt).join(' ')} fill="#b7d68a" stroke="#5f7d33" strokeWidth={big * 0.008} strokeLinejoin="round" />
      {!small && <line x1={pts[0].x} y1={pts[0].y} x2={pts[2].x} y2={pts[2].y} stroke="#5f7d33" strokeWidth={big * 0.003} strokeDasharray={`${big * 0.015} ${big * 0.012}`} opacity="0.7" />}
      {!small && <text x={(pts[0].x + pts[2].x) / 2} y={(pts[0].y + pts[2].y) / 2 - fs * 0.5} fontSize={fs * 0.7} fill="#3f5a1c" textAnchor="middle" opacity="0.85">
        diagonal {number(r2(solved.diag))} {u.short}{solved.exact ? '' : ' (worked out)'}</text>}
      {/* main entrance on its side */}
      {ent && (() => {
        const g = edges[SIDE_IDX[ent]], w = Math.min(g.len * 0.25, big * 0.12);
        const A = { x: g.mid.x - g.ux * w / 2, y: g.mid.y - g.uy * w / 2 }, B = { x: g.mid.x + g.ux * w / 2, y: g.mid.y + g.uy * w / 2 };
        return <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} stroke="#e8710a" strokeWidth={big * 0.022} strokeLinecap="round"><title>Main entrance</title></line>;
      })()}
      {/* each side's length, outside the land (beyond its road) */}
      {edges.map(g => {
        // labels of the left and right sides start beside them (beyond the road), so they never sit across it
        const side = Math.abs(g.nx) > 0.5, anchor = !side ? 'middle' : g.nx > 0 ? 'start' : 'end';
        const off = (roads.has(g.key) ? rw : 0) + (side ? fs * 0.5 : fs * 1.4);
        const x = g.mid.x + g.nx * off, y = g.mid.y + g.ny * off;
        return (
          <g key={`l${g.key}`}>
            <text x={x} y={y} fontSize={fs} fontWeight="700" fill="#1c2733" textAnchor={anchor} dominantBaseline="middle">{number(g.len)} {u.short}</text>
            {!small && <text x={x} y={y + fs * 1.05} fontSize={fs * 0.7} fill="#5d6b7a" textAnchor={anchor} dominantBaseline="middle">{g.key === 'N' ? 'North' : g.key === 'E' ? 'East' : g.key === 'S' ? 'South' : 'West'}{ent === g.key ? ' · main entrance' : ''}</text>}
          </g>
        );
      })}
      {/* area in the middle */}
      <text x={cx} y={cy - (small ? 0 : fs * 0.4)} fontSize={fs * (small ? 0.85 : 1.1)} fontWeight="700" fill="#2f4a12" textAnchor="middle" dominantBaseline="middle">
        {number(Math.round(solved.area))} sq.{u.short}</text>
      {!small && <text x={cx} y={cy + fs * 0.9} fontSize={fs * 0.75} fill="#3f5a1c" textAnchor="middle" dominantBaseline="middle">{number(r2(cents(solved.sqft)))} cents · {number(Math.round(acres(solved.sqft) * 1000) / 1000)} acre</text>}
      {/* north arrow */}
      {!small && (() => {
        const x = width + pad * 0.6, y = -pad * 0.55, s = fs * 1.1;
        return (
          <g>
            <circle cx={x} cy={y + s * 0.3} r={s * 1.05} fill="#fff" opacity="0.9" />
            <path d={`M ${x} ${y - s * 0.55} L ${x + s * 0.38} ${y + s * 0.35} L ${x} ${y + s * 0.15} L ${x - s * 0.38} ${y + s * 0.35} Z`} fill="#cf222e" />
            <text x={x} y={y + s * 0.95} fontSize={s * 0.55} fontWeight="700" fill="#1c2733" textAnchor="middle">N</text>
          </g>
        );
      })()}
    </svg>
  );
}

/** The land's own shape with Site plan / 3D (tilted board) and the figures under it. */
export function LandShapeView({ shape, roadSides, entrance, title = 'Preview of the land', height = 380 }) {
  const solved = solveShape(shape);
  const [view, setView] = useState('plan');
  const [resetKey, setResetKey] = useState(0);
  const compass = useRef(null);
  if (!solved.ok) return <div className="alert error mt">{solved.error || 'Enter the four sides of the land.'}</div>;
  const s = solved.shape, u = SIDE_UNITS[s.unit];
  return (
    <div className="land3d">
      <div className="land3d-head">
        <h3>{title}</h3>
        <div className="land3d-tools">
          <div className="land3d-seg" role="group" aria-label="View">
            <button type="button" className={`btn sm ${view === 'plan' ? 'primary' : ''}`} aria-pressed={view === 'plan'} onClick={() => setView('plan')}>Site plan</button>
            <button type="button" className={`btn sm ${view === '3d' ? 'primary' : ''}`} aria-pressed={view === '3d'} onClick={() => setView('3d')}>3D</button>
          </div>
          <button type="button" className="btn sm" onClick={() => setResetKey(k => k + 1)}>Reset view</button>
        </div>
      </div>
      <div className="land3d-stage">
        {view === 'plan'
          ? <div className="land3d-canvas land-shape-canvas" style={{ height }}><LandShapePlan key={resetKey} solved={solved} roadSides={roadSides} entrance={entrance} height={height} /></div>
          : <TiltView height={height} resetKey={resetKey} compassRef={compass} note="3D view of the land as measured">
            {size => <div style={{ width: size, height: size, background: '#dde8c6' }}><LandShapePlan solved={solved} roadSides={roadSides} entrance={entrance} height={size} /></div>}
          </TiltView>}
        {view === '3d' && <div className="land3d-compass" aria-hidden="true"><div ref={compass}><span>N</span></div></div>}
        <div className="land3d-hint">{view === 'plan' ? 'Drawn to scale from the four sides' : 'Drag to turn and tilt · scroll to zoom · double-click to reset'}</div>
      </div>
      <div className="plan-figures slim mt">
        <div><span className="muted">Sides</span><strong>N {number(s.n)} · E {number(s.e)} · S {number(s.s)} · W {number(s.w)} {u.short}</strong></div>
        <div><span className="muted">Diagonal NW–SE</span><strong>{number(r2(solved.diag))} {u.short}</strong><span className="small muted">{solved.exact ? 'as entered' : 'worked out'}</span></div>
        <div className="this"><span className="muted">Area</span><strong>{number(r2(solved.area))} sq.{u.short}</strong>{s.unit === 'M' && <span className="small">{number(Math.round(solved.sqft))} sq.ft</span>}</div>
        <div><span className="muted">In cents</span><strong>{number(r2(cents(solved.sqft)))}</strong></div>
        <div><span className="muted">In acres</span><strong>{number(Math.round(acres(solved.sqft) * 1000) / 1000)}</strong></div>
      </div>
      {!solved.exact && <div className="small muted mt">Four sides alone do not fix the shape, so this is the best fit for them (the largest area those sides can close). Enter the North-West to South-East diagonal on the Project step for the exact shape.</div>}
    </div>
  );
}
