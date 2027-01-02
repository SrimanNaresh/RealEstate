// Plan plots: the final site plan of a layout (its parts, roads, drains, parks, arch) carried forward and split into plots.
// Each part ("Layout 1", "Layout 2" … on the site plan) is picked from a dropdown and split on its own, in sq.ft or cents,
// into equal plots or plots of a given size. Roads, drainage and parks come off its area first; what is left after the
// plots is free space, which is then given to park and common area for the layout or for the whole project. Saving
// replaces the layout's plots with the ones shown.
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { EntitySelect } from '../components/Form.jsx';
import Land3D, { featuresOnLand, landGeometry, landShapeOf, projectLayouts, readSplits } from '../components/Land3D.jsx';
import { ConfirmModal, ErrorBox, Field, Kpi, Loading, PageHead, Spinner, useAsync, useToast } from '../components/ui.jsx';
import { label, number, money0 } from '../lib/format.js';
import SizeOptions from '../components/SizeOptions.jsx';
import { FACING_SHORT } from '../lib/plotPlan.js';
import { DEFAULT_ROAD_FT, SQFT_PER_CENT, readFeatures } from '../lib/siteFeatures.js';
import { DEFAULT_DRAIN_FT, PART_UNITS, STANDARD_SIZES, featureRects, fromUnit, partConfig, sizeOptions, sizeText, splitPart, toUnit } from '../lib/plotSplit.js';

const UNIT_WORD = { SQFT: 'sq.ft', CENT: 'cents' };
const fmtU = (sqft, unit) => `${number(Math.round(toUnit(sqft, unit) * 100) / 100)} ${UNIT_WORD[unit]}`;
const both = (sqft, unit) => (unit === 'CENT' ? `${fmtU(sqft, 'CENT')} · ${number(Math.round(sqft))} sq.ft` : `${number(Math.round(sqft))} sq.ft · ${fmtU(sqft, 'CENT')}`);
const readJson = v => { if (!v) return null; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };
const sameId = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

export default function PlotSplit() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const layoutId = sp.get('layout_id');
  const setLayout = id => setSp(id ? { layout_id: id } : {}, { replace: true });
  const lay = useAsync(() => (layoutId ? api.get(`/layouts/${layoutId}`) : Promise.resolve(null)), [layoutId]);
  const proj = useAsync(() => (lay.data?.project_id ? api.get(`/projects/${lay.data.project_id}`) : Promise.resolve(null)), [lay.data?.project_id]);
  const info = useAsync(() => (layoutId ? api.get(`/layouts/${layoutId}/plot-split`) : Promise.resolve(null)), [layoutId]);
  const ready = layoutId && lay.data && proj.data && info.data && sameId(proj.data.id, lay.data.project_id);
  return (
    <>
      <PageHead crumb={<><Link to="/plots">Plots</Link>{lay.data && <> / <Link to={`/layouts/${lay.data.id}?tab=plots`}>{lay.data.name}</Link></>}</>} title="Plan plots"
        sub="The final layout carried forward: pick a layout, split it into plots in sq.ft or cents, then decide the park, common area and free space." />
      <div className="card card-pad mb">
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <Field label="Layout">
            <EntitySelect path="/layouts" value={layoutId} onChange={id => setLayout(id)} labelOf={l => `${l.project_name} · ${l.name}${l.layout_code ? ` (${l.layout_code})` : ''}`} placeholder="Choose the layout to split" />
          </Field>
        </div>
      </div>
      <ErrorBox error={lay.error || proj.error || info.error} />
      {layoutId && !ready && !(lay.error || proj.error || info.error) && <Loading />}
      {ready && <Planner key={lay.data.id} layout={lay.data} project={proj.data} info={info.data} canSave={!readOnly && can('plots.create')}
        onSaved={() => { info.reload(); lay.reload(); proj.reload(); }} onOpen={() => nav(`/layouts/${lay.data.id}?tab=plots`)} />}
    </>
  );
}

export function Planner({ layout: l, project: p, info, canSave, onSaved, onOpen }) {
  const toast = useToast();
  const saved = readJson(l.plot_plan) || {};
  const feats = readFeatures(p.site_features);
  const [roadFt, setRoadFt] = useState(saved.roadFt || feats.roadWidthFt || DEFAULT_ROAD_FT);
  const [drainFt, setDrainFt] = useState(saved.drainFt ?? DEFAULT_DRAIN_FT);
  const [cfgs, setCfgs] = useState(saved.parts || {});
  const [space, setSpace] = useState(saved.space || {});
  const [scope, setScope] = useState(saved.scope === 'project' ? 'project' : 'layout');
  const projSpace0 = readJson(p.space_plan) || {};
  const [projSpace, setProjSpace] = useState({ unit: projSpace0.unit || 'SQFT', park: projSpace0.park ?? '', common: projSpace0.common ?? '' });
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  // the site plan exactly as it was left on the layout screen
  const layouts = projectLayouts(p, { [String(l.id).toLowerCase()]: true });
  const geo = landGeometry({ area: Number(p.total_area), unit: p.area_unit || 'ACRE', layouts, roadSides: p.road_sides, entrance: p.entrance_side, dirs: readSplits(p.id), roadFt: feats.roadWidthFt || undefined });
  const mine = geo.strips.filter(st => sameId(st.layoutId, l.id) && st.rect).map(st => ({ ...st, partNo: st.part || 1 }));
  const [pick, setPick] = useState(mine[0]?.partNo || 1);
  const rwFt = feats.roadWidthFt || DEFAULT_ROAD_FT;
  const placed = featuresOnLand(p.site_features, geo).items; // drains along the roads as the layouts are split now
  const fr = useMemo(() => featureRects(placed, geo.sideFt), [JSON.stringify(placed), geo.sideFt]); // eslint-disable-line react-hooks/exhaustive-deps
  const cfgOf = n => partConfig(cfgs[n], l.area_unit);

  // split every part; the plots are numbered from 1 in each
  const argsOf = st => ({ rect: st.rect, roads: st.access, cuts: st.cuts, facingSide: st.facing, sideFt: geo.sideFt, rwFt, roadFt: Number(roadFt) || DEFAULT_ROAD_FT, drainFt: Number(drainFt) || 0, feats: fr });
  const results = useMemo(() => {
    return mine.map(st => {
      const cfg = cfgOf(st.partNo);
      const res = splitPart({ ...argsOf(st), cfg });
      res.plots.forEach((q, i) => { q.number = String(i + 1); });
      return { st, cfg, ...res };
    });
  }, [JSON.stringify(mine.map(s => [s.n, s.rect, s.access, s.cuts, s.facing])), JSON.stringify(cfgs), roadFt, drainFt, fr, rwFt]); // eslint-disable-line react-hooks/exhaustive-deps

  const curSt = mine.find(st => st.partNo === pick) || mine[0];
  const curCfg = curSt ? cfgOf(curSt.partNo) : null;
  const options = useMemo(() => (curSt ? sizeOptions(argsOf(curSt), curCfg) : []),
    [JSON.stringify(curSt && [curSt.rect, curSt.access, curSt.cuts, curSt.facing]), curCfg?.facing, roadFt, drainFt, fr, rwFt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!mine.length) return <div className="alert warn">This layout has no area on the project's land yet. Enter its total area on the layout, and the project's total area, first.</div>;
  const cur = results.find(r => r.st.partNo === pick) || results[0];
  const setCfg = (n, patch) => setCfgs(c => ({ ...c, [n]: { ...partConfig(c[n], l.area_unit), ...patch } }));
  const setUnit = (n, unit) => {
    const c = cfgOf(n);
    if (unit === c.unit) return;
    setCfg(n, { unit, size: Math.round(toUnit(fromUnit(c.size, c.unit), unit) * 100) / 100 });
  };
  const applyAll = () => { const c = cfgOf(cur.st.partNo); setCfgs(Object.fromEntries(mine.map(st => [st.partNo, { ...c }]))); toast(`Same split for all ${mine.length} layouts`, 'success'); };

  // the plan drawn on the site plan
  const planOverride = {
    gapFt: Number(roadFt) || DEFAULT_ROAD_FT,
    plan: {
      roads: results.flatMap(r => r.roads), drains: results.flatMap(r => r.drains),
      open: results.flatMap(r => (r.stats.left > 50 ? r.open.map(o => ({ ...o, label: `FREE SPACE · ${fmtU(r.stats.left, r.cfg.unit).toUpperCase()}` })) : [])),
      plots: results.flatMap(r => r.plots.map(q => {
        const area = r.cfg.unit === 'CENT' ? `${number(Math.round(q.sqft / SQFT_PER_CENT * 100) / 100)} c` : `${number(Math.round(q.sqft))} sq.ft`;
        return { x0: q.x0, x1: q.x1, z0: q.z0, z1: q.z1, number: q.number, facing: q.facing, facingShort: FACING_SHORT[q.facing] || '', size: area,
          tint: r.st.partNo !== pick ? '#cfc7b4' : q.second ? '#9fd18b' : null, tintOpacity: r.st.partNo !== pick ? 0.35 : 0.45,
          title: `Plot ${q.number} · ${sizeText(q.front, q.depth)} · ${both(q.sqft, r.cfg.unit)} · ${label(q.facing)} facing${q.corner ? ' · corner' : ''}${q.second ? ' · in the free space' : ''}` };
      })),
    },
    inners: new Map(results.map(r => [r.st.n, r.inner])),
  };

  const sum = k => results.reduce((s, r) => s + r.stats[k], 0);
  const tot = { gross: sum('gross'), sideRoad: sum('sideRoad'), drain: sum('drain'), internalRoad: sum('internalRoad'), park: sum('park'), plottable: sum('plottable'), plotted: sum('plotted'), left: sum('left'), count: sum('count') };

  // park / common area out of the free space: per layout, or for the whole project
  const spaceOf = n => ({ park: Number(space[n]?.park) || 0, common: Number(space[n]?.common) || 0 });
  const setSpaceOf = (n, k, v) => setSpace(s => ({ ...s, [n]: { ...s[n], [k]: v } }));
  const otherLeft = (p.layouts || []).filter(x => !sameId(x.id, l.id) && x.status !== 'ARCHIVED').reduce((s, x) => s + (Number(readJson(x.plot_plan)?.leftSqft) || 0), 0);
  const projLeft = tot.left + otherLeft;
  const projPark = fromUnit(Number(projSpace.park) || 0, projSpace.unit), projCommon = fromUnit(Number(projSpace.common) || 0, projSpace.unit);
  const partSpace = results.map(r => {
    const s = spaceOf(r.st.partNo), park = fromUnit(s.park, r.cfg.unit), common = fromUnit(s.common, r.cfg.unit);
    return { park, common, free: r.stats.left - park - common };
  });
  const share = projLeft > 0 ? tot.left / projLeft : 0;
  const alloc = scope === 'layout'
    ? { park: partSpace.reduce((s, x) => s + x.park, 0), common: partSpace.reduce((s, x) => s + x.common, 0) }
    : { park: projPark * share, common: projCommon * share };
  alloc.free = tot.left - alloc.park - alloc.common;
  const over = scope === 'layout' ? partSpace.some(x => x.free < -1) : projPark + projCommon > projLeft + 1;
  const noPlots = results.some(r => r.stats.count === 0);
  const locked = info.locked || [];

  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const plots = results.flatMap(r => r.plots.map(q => ({
        site_number: q.number, layout_part: r.st.partNo, length_ft: q.depth, width_ft: q.front, facing: q.facing, road_width_ft: Number(roadFt) || DEFAULT_ROAD_FT,
        plot_type: q.corner ? 'CORNER' : 'REGULAR', standard_rate: r.cfg.rate || 0,
      })));
      const plan = { roadFt: Number(roadFt), drainFt: Number(drainFt), parts: Object.fromEntries(results.map(r => [r.st.partNo, r.cfg])), space, scope,
        leftSqft: Math.round(tot.left), stats: Object.fromEntries(results.map(r => [r.st.partNo, Object.fromEntries(Object.entries(r.stats).map(([k, v]) => [k, Math.round(v * 100) / 100]))])) };
      const out = await api.post(`/layouts/${l.id}/plot-split`, {
        plan, plots,
        areas_sqft: { saleable: tot.plotted, road: tot.sideRoad + tot.internalRoad + tot.drain, park: tot.park + Math.max(0, alloc.park), common: Math.max(0, alloc.common) },
        ...(scope === 'project' ? { space_plan: { unit: projSpace.unit, park: Number(projSpace.park) || 0, common: Number(projSpace.common) || 0 } } : {}),
      });
      toast(`${out.created} plots saved${out.replaced ? ` (replaced ${out.replaced})` : ''}`, 'success');
      onSaved();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  const c = cur.cfg, n = cur.st.partNo, s = cur.stats;
  return (
    <>
      {locked.length > 0 && <div className="alert warn">Plots {locked.slice(0, 10).map(x => x.plot_label).join(', ')}{locked.length > 10 ? '…' : ''} of this layout are held, booked or linked to enquiries, visits or documents, so its plots can no longer be split again. The plan below is for viewing only.</div>}
      <div className="card card-pad mb">
        <div className="form-grid cols-4">
          <Field label="Split layout" hint={`${mine.length} layout${mine.length === 1 ? '' : 's'} on the site plan`}>
            <select className="input" value={pick} onChange={e => setPick(Number(e.target.value))}>
              {results.map(r => <option key={r.st.partNo} value={r.st.partNo}>{`Layout ${r.st.n}`}{mine.length > 1 ? ` (part ${r.st.partNo})` : ''} · {fmtU(r.stats.gross, r.cfg.unit)} · {r.stats.count} plots</option>)}
            </select>
          </Field>
          <Field label="Measure in" hint="Plot sizes and areas of this layout">
            <select className="input" value={c.unit} onChange={e => setUnit(n, e.target.value)}>
              {PART_UNITS.map(u => <option key={u.value} value={u.value}>{u.label}</option>)}
            </select>
          </Field>
          <Field label="Split into">
            <select className="input" value={c.mode} onChange={e => setCfg(n, { mode: e.target.value })}>
              <option value="equal">Equal plots (enter how many)</option>
              <option value="dims">Plots of breadth × length (ft)</option>
              <option value="size">Plots of an area I enter</option>
            </select>
          </Field>
          {c.mode === 'dims' ? (<>
            <Field label="Breadth (ft)" hint="Frontage, along the road">
              <input type="number" className="input" min={5} step="any" value={cfgs[n]?.widFt ?? c.widFt} onChange={e => setCfg(n, { widFt: e.target.value })} />
            </Field>
            <Field label="Length (ft)" hint={`Depth · each ${fmtU(c.widFt * c.lenFt, c.unit)}`}>
              <input type="number" className="input" min={5} step="any" value={cfgs[n]?.lenFt ?? c.lenFt} onChange={e => setCfg(n, { lenFt: e.target.value })} />
            </Field>
          </>) : c.mode === 'equal' ? (
            <Field label="No. of plots" hint={s.count < c.count ? `Only ${s.count} fit` : `Each ${sizeText(s.front, s.depth)} · ${fmtU(s.plotSqft, c.unit)}`}>
              <input type="number" className="input" min={1} max={3000} value={cfgs[n]?.count ?? c.count} onChange={e => setCfg(n, { count: e.target.value })} />
            </Field>
          ) : (
            <Field label={`Plot area (${UNIT_WORD[c.unit]})`} hint={c.unit === 'CENT' ? `= ${number(Math.round(fromUnit(c.size, 'CENT')))} sq.ft` : `= ${number(Math.round(toUnit(c.size, 'CENT') * 100) / 100)} cents`}>
              <input type="number" className="input" min={0.01} step="any" value={cfgs[n]?.size ?? c.size} onChange={e => setCfg(n, { size: e.target.value })} />
            </Field>
          )}
          {c.mode === 'size' && (
            <Field label="Frontage (ft)" hint={`Blank: about 3 : 4 · now ${sizeText(s.front, s.depth)}`}>
              <input type="number" className="input" min={5} step="any" value={cfgs[n]?.frontFt ?? ''} placeholder={String(Math.round(s.front * 10) / 10 || '')} onChange={e => setCfg(n, { frontFt: e.target.value })} />
            </Field>
          )}
          <Field label="Fill the free space with" hint={c.fill2 ? (s.extra ? `${s.extra} more plots fit in the free space` : 'None of this size fits in the free space') : 'Smaller plots in what is left over'}>
            <select className="input" value={c.fill2 ? `${c.fill2.w}x${c.fill2.d}` : ''} onChange={e => { const [w, d] = e.target.value.split('x').map(Number); setCfg(n, { fill2: w ? { w, d } : null }); }}>
              <option value="">Nothing (leave it free)</option>
              {STANDARD_SIZES.filter(([w, d]) => w * d < s.plotSqft).map(([w, d]) => <option key={`${w}x${d}`} value={`${w}x${d}`}>{w} × {d} ft plots ({fmtU(w * d, c.unit)})</option>)}
              {c.fill2 && !STANDARD_SIZES.some(([w, d]) => w === c.fill2.w && d === c.fill2.d && w * d < s.plotSqft) && <option value={`${c.fill2.w}x${c.fill2.d}`}>{c.fill2.w} × {c.fill2.d} ft plots</option>}
            </select>
          </Field>
          <Field label="Plots face">
            <select className="input" value={c.facing} onChange={e => setCfg(n, { facing: e.target.value })}>
              <option value="both">Both sides of the road (most plots)</option>
              <option value="N">North facing only</option>
              <option value="E">East facing only</option>
            </select>
          </Field>
          <Field label="Rate (₹ per sq.ft)" hint="Saved on every plot of this layout">
            <input type="number" className="input" min={0} step="any" value={cfgs[n]?.rate ?? ''} placeholder="0" onChange={e => setCfg(n, { rate: e.target.value })} />
          </Field>
          <Field label="Internal road width (ft)" hint={`Roads between layouts: ${number(rwFt)} ft (site plan)`}>
            <input type="number" className="input" min={6} max={200} value={roadFt} onChange={e => setRoadFt(e.target.value)} />
          </Field>
          <Field label="Drain width (ft)" hint={fr.some(f => f.type === 'drain') ? 'Along the roads where drains are placed' : 'No drains placed on the site plan'}>
            <input type="number" className="input" min={0} max={20} step="any" value={drainFt} onChange={e => setDrainFt(e.target.value)} />
          </Field>
        </div>
        {mine.length > 1 && <div className="row mt"><button type="button" className="btn sm" onClick={applyAll}>Use this split for all {mine.length} layouts</button></div>}
      </div>

      <SizeOptions options={options} layoutNo={cur.st.n} unit={c.unit} cfg={c}
        onUse={(o, fill) => setCfg(n, { mode: 'dims', widFt: o.w, lenFt: o.d, fill2: fill && o.fill ? { w: o.fill.w, d: o.fill.d } : null })} />

      <Land3D area={Number(p.total_area)} unit={p.area_unit || 'ACRE'} layouts={layouts} height={420} storageKey={p.id} title={`Plots of ${l.name}`} roadSides={p.road_sides} entrance={p.entrance_side}
        features={p.site_features} splitLocked planOverride={planOverride} pickedN={cur.st.n} hideList landShape={landShapeOf(p)} />

      <div className="kpis mt mb">
        <Kpi label={`Layout ${cur.st.n} plots`} value={s.count} sub={s.count ? `${s.extra ? `${s.main} × ` : ''}${sizeText(s.front, s.depth)} · ${fmtU(s.plotSqft, c.unit)}${s.extra ? ` + ${s.extra} × ${sizeText(c.fill2.w, c.fill2.d)} in the free space` : ''}` : 'none fit'} />
        <Kpi label="Plottable area" value={fmtU(s.plottable, c.unit)} sub={`of ${fmtU(s.gross, c.unit)}`} />
        <Kpi label="In plots" value={fmtU(s.plotted, c.unit)} sub={s.plottable ? `${Math.round((s.plotted / s.gross) * 100)}% of the layout` : null} />
        <Kpi label="Free space left" value={fmtU(s.left, c.unit)} sub={s.left > 50 ? 'Marked FREE SPACE on the plan' : null} />
        <Kpi label="All layouts" value={`${tot.count} plots`} sub={both(tot.plotted, c.unit)} />
      </div>

      <div className="card mb">
        <div className="card-head"><h2>Area split</h2><span className="small muted">Roads, drainage and parks come off each layout's total before it is divided into plots</span></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Layout</th><th className="num">Total area</th><th className="num">− Road along sides</th><th className="num">− Internal roads</th><th className="num">− Drainage</th><th className="num">− Park</th>
              <th className="num">= Plottable</th><th className="num">Plots</th><th className="num">In plots</th><th className="num">Free space</th></tr></thead>
            <tbody>
              {results.map(r => (
                <tr key={r.st.partNo} className="clickable" onClick={() => setPick(r.st.partNo)} style={r.st.partNo === pick ? { background: '#fff4e6' } : undefined}>
                  <td><strong>Layout {r.st.n}</strong><div className="small muted">{r.cfg.mode === 'equal' ? `${r.cfg.count} equal plots` : r.cfg.mode === 'dims' ? `${number(r.cfg.widFt)} × ${number(r.cfg.lenFt)} ft plots` : `${number(r.cfg.size)} ${UNIT_WORD[r.cfg.unit]} plots`}{r.stats.extra ? ` + ${r.stats.extra} in free space` : ''} · {UNIT_WORD[r.cfg.unit]}</div></td>
                  {['gross', 'sideRoad', 'internalRoad', 'drain', 'park', 'plottable'].map(k => <td key={k} className="num">{fmtU(r.stats[k], r.cfg.unit)}</td>)}
                  <td className="num">{r.stats.count}<div className="small muted">{r.stats.count ? sizeText(r.stats.front, r.stats.depth) : ''}</div></td>
                  <td className="num">{fmtU(r.stats.plotted, r.cfg.unit)}</td>
                  <td className="num">{fmtU(r.stats.left, r.cfg.unit)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td>{l.name}</td>
              {['gross', 'sideRoad', 'internalRoad', 'drain', 'park', 'plottable'].map(k => <td key={k} className="num">{number(Math.round(tot[k]))} sq.ft</td>)}
              <td className="num">{tot.count}</td><td className="num">{number(Math.round(tot.plotted))} sq.ft</td><td className="num">{number(Math.round(tot.left))} sq.ft</td></tr></tfoot>
          </table>
        </div>
      </div>

      <div className="card card-pad mb">
        <div className="card-head" style={{ padding: 0, border: 0 }}><h2>Park, common area and free space</h2></div>
        <p className="small muted" style={{ marginTop: 4 }}>The free space left after the plots can become park or common area (OSR, amenities). Whatever you do not assign stays free space.</p>
        <div className="land3d-seg mb" role="group" aria-label="Decide for">
          <button type="button" className={`btn sm ${scope === 'layout' ? 'primary' : ''}`} aria-pressed={scope === 'layout'} onClick={() => setScope('layout')}>For each layout</button>
          <button type="button" className={`btn sm ${scope === 'project' ? 'primary' : ''}`} aria-pressed={scope === 'project'} onClick={() => setScope('project')}>For the entire project</button>
        </div>
        {scope === 'layout' ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Layout</th><th className="num">Free space</th><th>Park area</th><th>Common area</th><th className="num">Stays free</th></tr></thead>
              <tbody>
                {results.map((r, i) => {
                  const u = UNIT_WORD[r.cfg.unit], x = partSpace[i];
                  return (
                    <tr key={r.st.partNo}>
                      <td><strong>Layout {r.st.n}</strong>{r.stats.park > 0 && <div className="small muted">+ {fmtU(r.stats.park, r.cfg.unit)} park on the site plan</div>}</td>
                      <td className="num">{fmtU(r.stats.left, r.cfg.unit)}</td>
                      <td><div className="row"><input type="number" className="input sm" style={{ width: 110 }} min={0} step="any" value={space[r.st.partNo]?.park ?? ''} placeholder="0" onChange={e => setSpaceOf(r.st.partNo, 'park', e.target.value)} /><span className="small muted">{u}</span></div></td>
                      <td><div className="row"><input type="number" className="input sm" style={{ width: 110 }} min={0} step="any" value={space[r.st.partNo]?.common ?? ''} placeholder="0" onChange={e => setSpaceOf(r.st.partNo, 'common', e.target.value)} /><span className="small muted">{u}</span></div></td>
                      <td className="num" style={x.free < -1 ? { color: 'var(--red)' } : undefined}>{x.free < -1 ? `${fmtU(-x.free, r.cfg.unit)} too much` : fmtU(Math.max(0, x.free), r.cfg.unit)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="form-grid cols-4">
            <Field label="Free space in the project" hint={otherLeft > 0 ? `This layout ${number(Math.round(tot.left))} sq.ft + other layouts ${number(Math.round(otherLeft))} sq.ft` : 'Other layouts count once their plots are planned here'}>
              <div className="input" style={{ background: 'var(--surface-2)' }}>{both(projLeft, projSpace.unit)}</div>
            </Field>
            <Field label="Measure in">
              <select className="input" value={projSpace.unit} onChange={e => setProjSpace(v => ({ ...v, unit: e.target.value }))}>{PART_UNITS.map(u => <option key={u.value} value={u.value}>{u.label}</option>)}</select>
            </Field>
            <Field label={`Park area (${UNIT_WORD[projSpace.unit]})`}><input type="number" className="input" min={0} step="any" value={projSpace.park} onChange={e => setProjSpace(v => ({ ...v, park: e.target.value }))} /></Field>
            <Field label={`Common area (${UNIT_WORD[projSpace.unit]})`}><input type="number" className="input" min={0} step="any" value={projSpace.common} onChange={e => setProjSpace(v => ({ ...v, common: e.target.value }))} /></Field>
            <div className="field full small">
              {over ? <span style={{ color: 'var(--red)' }}>Park and common area are more than the free space in the project.</span>
                : <span>Stays free: <strong>{both(Math.max(0, projLeft - projPark - projCommon), projSpace.unit)}</strong>. This layout takes its share ({Math.round(share * 100)}%): park {number(Math.round(alloc.park))} sq.ft, common {number(Math.round(alloc.common))} sq.ft.</span>}
            </div>
          </div>
        )}
      </div>

      <div className="card mb">
        <div className="card-head"><h2>Plots in Layout {cur.st.n}</h2><span className="small muted">{s.count} plots · {UNIT_WORD[c.unit]}</span></div>
        <div className="table-wrap" style={{ maxHeight: 320 }}>
          <table className="table">
            <thead><tr><th>Plot</th><th>Size</th><th className="num">Area</th><th>Facing</th><th>Type</th><th className="num">Value</th></tr></thead>
            <tbody>
              {cur.plots.map(q => (
                <tr key={q.number}><td><strong>{q.number}</strong></td><td>{sizeText(q.front, q.depth)}</td><td className="num">{both(q.sqft, c.unit)}</td><td>{label(q.facing)}</td>
                  <td>{q.corner ? 'Corner' : 'Regular'}{q.second && <span className="small muted"> · free space</span>}</td><td className="num">{c.rate ? money0(c.rate * q.sqft) : '-'}</td></tr>
              ))}
              {!cur.plots.length && <tr><td colSpan={6} className="muted">No plot of this size fits. Try a smaller plot or fewer plots.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <ErrorBox error={err} />
      <div className="row mb">
        {canSave && <button className="btn primary" disabled={busy || locked.length > 0 || over || tot.count === 0} onClick={() => (info.plots_count ? setConfirm(true) : save())}>
          {busy ? <Spinner /> : `Save ${tot.count} plots`}</button>}
        {info.plots_count > 0 && <button className="btn" onClick={onOpen}>Open the layout's plots ({info.plots_count})</button>}
        {noPlots && <span className="small" style={{ color: 'var(--red)' }}>Some layouts get no plots with these sizes.</span>}
        <span className="small muted">Saving makes these the layout's plots and records its saleable, road, park and common area.</span>
      </div>
      {confirm && <ConfirmModal title={`Replace the plots of ${l.name}?`} confirmLabel={`Replace with ${tot.count} plots`} tone="danger"
        message={`This layout already has ${info.plots_count} plots. They will be deleted and replaced by the ${tot.count} plots shown. None of them is held, booked or linked to an enquiry.`}
        onClose={() => setConfirm(false)} onConfirm={save} />}
    </>
  );
}

