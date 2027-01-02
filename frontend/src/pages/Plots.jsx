import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import DocumentsPanel from '../components/DocumentsPanel.jsx';
import { EntitySelect, FormPage, SearchPicker } from '../components/Form.jsx';
import { Badge, ConfirmModal, DL, ErrorBox, Field, Loading, Modal, PageHead, SimpleTable, Spinner, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { PlotFormCheck } from '../components/AreaCapacity.jsx';
import PlotPlan, { MIN_SIDE_FT, LayoutPartSelect, LayoutPartsSelect, PlotSlotSelect } from '../components/PlotPlan.jsx';
import { PlotLocationView } from '../components/PlotLocation.jsx';
import { FACINGS, PLOT_STATUS, date, dateTime, label, money, money0, number } from '../lib/format.js';
import { SQFT_PER_CENT } from '../lib/siteFeatures.js';

/** Area box: shows length × width (read-only) for a regular plot, or takes the verified area for an irregular one. */
function PlotAreaInput({ value, onChange, values }) {
  const L = Number(values.length_ft), W = Number(values.width_ft);
  const calc = values.area_unit === 'CENT' ? (Number(values.cents) > 0 ? Math.round(Number(values.cents) * SQFT_PER_CENT * 10000) / 10000 : null)
    : !values.is_irregular && L > 0 && W > 0 ? Math.round(L * W * 10000) / 10000 : null;
  useEffect(() => { if (calc !== null && Number(value) !== calc) onChange(calc); }, [calc]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input type="number" inputMode="decimal" className="input" min={0} step="any" readOnly={calc !== null} value={calc ?? value ?? ''}
      onChange={e => onChange(e.target.value === '' ? null : Number(e.target.value))} />
  );
}

/**
 * A plot of `cents` drawn the usual way, frontage : depth = 3 : 4 (like 30 × 40 ft for 1200 sq.ft):
 * breadth (frontage) = √(area × 3/4), length (depth) = area ÷ breadth.
 */
export function centDims(cents) {
  const A = Number(cents) * SQFT_PER_CENT;
  if (!(A > 0)) return null;
  const breadth = Math.round(Math.sqrt(A * 0.75) * 100) / 100;
  return { sqft: A, breadth, length: Math.round((A / breadth) * 100) / 100 };
}

/** No. of cents: also fills length and width with the calculated size, so the plot's area and plan follow. */
function CentsInput({ value, setValues }) {
  return (
    <input type="number" inputMode="decimal" className="input" min={0} step="any" value={value ?? ''} placeholder="e.g. 2.5"
      onChange={e => {
        const c = e.target.value === '' ? null : Number(e.target.value), d = centDims(c);
        setValues(s => ({ ...s, cents: c, is_irregular: false, length_ft: d ? d.length : null, width_ft: d ? d.breadth : null }));
      }} />
  );
}

function CentSize({ values }) {
  const d = centDims(values.cents);
  if (!d) return <div className="input" style={{ background: 'var(--surface-2)', color: 'var(--muted)' }}>Enter the no. of cents</div>;
  return (
    <div className="input" style={{ background: 'var(--surface-2)', height: 'auto' }}>
      <strong>{number(d.length)} ft × {number(d.breadth)} ft</strong>
      <div className="small muted">Length × breadth · {number(Math.round(d.sqft * 100) / 100)} sq.ft ({number(Number(values.cents))} cents)</div>
    </div>
  );
}

export const plotFields = [
  { name: 'layout_id', label: 'Project · layout', type: 'entity', path: '/layouts', labelOf: l => `${l.project_name} · ${l.name}`, required: true },
  { name: 'layout_part', label: 'Layout', type: 'custom', hint: 'The layouts it was split into on the layout screen. The plot number is given on save.', render: (v, set, values, setValues) => <LayoutPartSelect layoutId={values.layout_id} value={v} onChange={n => setValues(st => ({ ...st, layout_part: n, ...(st.id ? {} : { site_number: null }) }))} /> },
  { name: 'area_unit', label: 'Area unit', type: 'select', required: true, options: [{ value: 'SQFT', label: 'sq.ft' }, { value: 'CENT', label: 'Cent' }],
    hint: 'sq.ft: enter length and width · Cent: enter the no. of cents' },
  { name: 'length_ft', label: 'Length (ft)', type: 'number', show: v => v.area_unit !== 'CENT' }, { name: 'width_ft', label: 'Width (ft)', type: 'number', show: v => v.area_unit !== 'CENT' },
  { name: 'cents', label: 'No. of cents', type: 'custom', required: true, show: v => v.area_unit === 'CENT', hint: `1 cent = ${SQFT_PER_CENT} sq.ft`,
    render: (v, set, values, setValues) => <CentsInput value={v} setValues={setValues} /> },
  { name: 'cent_size', label: 'Length × breadth (calculated)', type: 'custom', show: v => v.area_unit === 'CENT', render: (_v, _s, values) => <CentSize values={values} /> },
  { name: 'is_irregular', label: 'Irregular shape', type: 'checkbox', checkLabel: 'Irregular — enter verified area manually', show: v => v.area_unit !== 'CENT' },
  { name: 'area_sqft', label: 'Area (sq.ft)', type: 'custom', hint: 'Calculated from L × W (or the no. of cents) unless irregular', render: (v, set, values) => <PlotAreaInput value={v} onChange={set} values={values} /> },
  { name: 'dimensions_text', label: 'Dimensions (as per plan)', placeholder: 'e.g. N 30, S 32, E 40, W 41', show: v => v.is_irregular },
  { name: 'facing', label: 'Facing', type: 'select', options: FACINGS },
  { name: 'site_number', label: 'Plot', type: 'custom', show: v => !v.id, hint: 'The free plots of this layout on the plan, numbered as shown there',
    render: (v, set, values) => <PlotSlotSelect values={values} value={v} onChange={set} /> },
  { name: 'road_width_ft', label: 'Road width (ft)', type: 'number' },
  { name: 'plot_type', label: 'Plot type', type: 'select', options: ['REGULAR', 'CORNER'], required: true },
  { name: 'standard_rate', label: 'Standard rate (₹/sq.ft)', type: 'number', required: true },
  { name: 'special_rate', label: 'Special rate (₹/sq.ft)', type: 'number' },
  { name: 'adjacent_plots', label: 'Adjacent plots' },
  { name: 'remarks', label: 'Remarks', type: 'textarea' },
];

export function HoldModal({ plot, onClose, onDone, extend }) {
  const [customer, setCustomer] = useState(null);
  const [hours, setHours] = useState(extend ? 24 : '');
  const [remarks, setRemarks] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr(null);
    try {
      if (extend) await api.post(`/plots/${plot.id}/extend-hold`, { hours: Number(hours), remarks });
      else await api.post(`/plots/${plot.id}/hold`, { customer_id: customer, hours: hours ? Number(hours) : undefined, remarks });
      onDone(); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title={`${extend ? 'Extend hold on' : 'Hold'} plot ${plot.plot_label || plot.site_number}`} size="narrow" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={go}>{busy ? <Spinner /> : extend ? 'Extend' : 'Place hold'}</button></>}>
      <ErrorBox error={err} />
      <div className="stack">
        {!extend && <Field label="Customer" hint="Optional, but recommended"><SearchPicker path="/customers" value={customer} onChange={setCustomer} placeholder="Search customer by name or mobile" /></Field>}
        <Field label={extend ? 'Extend by (hours)' : 'Hold duration (hours)'} hint={extend ? null : 'Leave blank for the company default'}>
          <input type="number" className="input" min={1} max={720} value={hours} onChange={e => setHours(e.target.value)} /></Field>
        <Field label="Remarks"><textarea className="input" value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

/** Actions available on a plot from map/detail. */
export function PlotQuickActions({ plot, layoutPublished = true, onChange }) {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [hold, setHold] = useState(null);
  const [release, setRelease] = useState(false);
  if (readOnly) return null;
  const s = plot.status;
  return (
    <div className="row">
      <Link className="btn sm" to={`/plots/${plot.id}`}>Open plot</Link>
      {['AVAILABLE', 'UNDER_FOLLOWUP'].includes(s) && can('plots.edit', 'bookings.create') && <button className="btn sm" onClick={() => setHold('hold')}>Hold</button>}
      {s === 'HOLD' && can('plots.approve') && <button className="btn sm" onClick={() => setHold('extend')}>Extend hold</button>}
      {s === 'HOLD' && can('plots.edit', 'bookings.create') && <button className="btn sm" onClick={() => setRelease(true)}>Release hold</button>}
      {['AVAILABLE', 'UNDER_FOLLOWUP', 'HOLD'].includes(s) && can('bookings.create') && <Link className="btn sm primary" to={`/sell?plot_id=${plot.id}`}>Sell</Link>}
      {['AVAILABLE', 'UNDER_FOLLOWUP', 'HOLD'].includes(s) && layoutPublished && can('bookings.create') &&
        <button className="btn sm" onClick={() => nav(`/bookings/new?project_id=${plot.project_id}&layout_id=${plot.layout_id}&plot_id=${plot.id}`)}>Book</button>}
      {hold && <HoldModal plot={plot} extend={hold === 'extend'} onClose={() => setHold(null)} onDone={() => { toast(hold === 'extend' ? 'Hold extended' : 'Plot on hold', 'success'); onChange?.(); }} />}
      {release && <ConfirmModal title={`Release hold on ${plot.plot_label || plot.site_number}`} remarks="Reason" confirmLabel="Release" onClose={() => setRelease(false)}
        onConfirm={async remarks => { await api.post(`/plots/${plot.id}/release-hold`, { remarks }); toast('Hold released', 'success'); onChange?.(); }} />}
    </div>
  );
}

export default function Plots() {
  const nav = useNavigate();
  const { can, readOnly } = useAuth();
  const [project, setProject] = useState('');
  return (
    <>
      <PageHead title="Plots" sub="Inventory across all layouts. Use filters to find available plots by size, facing or status.">
        <Link className="btn" to="/plots/plan">Plan plots from the layout</Link>
        {!readOnly && can('plots.create') && <Link className="btn primary" to="/plots/new">Add plot</Link>}
      </PageHead>
      <DataTable path="/plots" onRow={r => nav(`/plots/${r.id}`)} exportName="plots"
        filters={[
          { name: 'project_id', render: (v, set) => <EntitySelect path="/projects" value={v} onChange={x => { set(x); setProject(x || ''); }} placeholder="All projects" /> },
          { name: 'layout_id', render: (v, set) => <EntitySelect path="/layouts" params={project ? { project_id: project } : undefined} value={v} onChange={set} placeholder="All layouts" /> },
          { name: 'status', type: 'select', label: 'Status', options: PLOT_STATUS.map(s => ({ value: s, label: label(s) })) },
          { name: 'facing', type: 'select', label: 'Facing', options: FACINGS.map(s => ({ value: s, label: label(s) })) },
          { name: 'min_area', render: (v, set) => <input className="input" style={{ width: 110 }} type="number" placeholder="Min sq.ft" value={v || ''} onChange={e => set(e.target.value)} /> },
          { name: 'max_area', render: (v, set) => <input className="input" style={{ width: 110 }} type="number" placeholder="Max sq.ft" value={v || ''} onChange={e => set(e.target.value)} /> },
        ]}
        columns={[
          { header: 'Project / layout', render: r => <>{r.project_name}<div className="small muted">{r.layout_name}</div></> },
          { header: 'Plot', key: 'plot_label', sort: 'site' },
          { header: 'Area (sq.ft)', num: true, sort: 'area', render: r => number(r.area_sqft) },
          { header: 'Facing', render: r => label(r.facing) },
          { header: 'Rate', num: true, render: r => money0(r.special_rate || r.standard_rate) },
          { header: 'Value', num: true, sort: 'rate', render: r => money0(r.plot_value) },
          { header: 'Status', render: r => <>{<Badge value={r.sale_status || r.status} />}{r.hold_expiry && <div className="small muted">until {dateTime(r.hold_expiry)}</div>}</> },
          { header: 'Customer', hideSm: true, render: r => r.customer_name ? <>{r.customer_name}<div className="small muted">{r.booking_number}</div></> : '-' },
        ]} />
    </>
  );
}

/** Asks before saving every plot drawn on the Add plot plan: how many of each size, at what rate. */
function SaveAllModal({ all, onClose, onConfirm }) {
  const sizes = new Map();
  const plots = all.parts.flatMap(x => x.plots);
  plots.forEach(p => { const k = `${number(p.width_ft)} × ${number(p.length_ft)} ft`; sizes.set(k, (sizes.get(k) || 0) + 1); });
  const nos = plots.map(p => p.site_number), rate = all.body.parts[0]?.plots[0]?.standard_rate, rs = all.resize, gone = all.resplit || [], nGone = gone.reduce((n, x) => n + x.nos.length, 0);
  const ft = v => number(Math.round(v * 100) / 100);
  return (
    <ConfirmModal title={nGone ? `Replace ${nGone} saved plot${nGone === 1 ? '' : 's'} with ${nos.length} new one${nos.length === 1 ? '' : 's'}?` : nos.length ? `Save ${nos.length} plots in ${all.label}?` : rs.length ? `Change saved plots in ${all.label}?` : `Save the internal walkway in ${all.label}?`} confirmLabel={nGone ? 'Delete and re-split' : nos.length ? `Save ${nos.length} plots` : rs.length ? 'Save new size' : 'Save walkway'} onClose={onClose} onConfirm={onConfirm}>
      <ul style={{ margin: '0 0 12px', paddingLeft: 18 }}>{[...sizes].map(([k, n]) => <li key={k}><strong>{n}</strong> plot{n === 1 ? "" : "s"} of {k}</li>)}</ul>
      {all.parts.length > 1 && <ul style={{ margin: '0 0 12px', paddingLeft: 18 }}>{all.parts.map(x => <li key={x.label}>{x.label}: {x.plots.length ? <><strong>{x.plots.length}</strong> plots, {x.plots[0].site_number} to {x.plots.at(-1).site_number}</> : 'no new plots'}</li>)}</ul>}
      {nGone > 0 && <div className="alert warn"><strong>These saved plots will be deleted. This cannot be undone:</strong>
        {gone.map(x => <div key={x.label}>{x.label}: plot{x.nos.length === 1 ? '' : 's'} {x.nos.slice(0, 20).join(', ')}{x.nos.length > 20 ? ` and ${x.nos.length - 20} more` : ''}</div>)}
        <div>Their rates, remarks and history go with them.</div></div>}
      {rs.length > 0 && <div className="alert warn"><strong>{rs.length === 1 ? 'This saved plot changes size:' : `These ${rs.length} saved plots change size:`}</strong>
        {rs.slice(0, 8).map(p => <div key={p.id}>Plot {p.site_number}: {ft(p.from.w)} × {ft(p.from.d)} ft → {ft(p.width_ft)} × {ft(p.length_ft)} ft</div>)}{rs.length > 8 && <div>and {rs.length - 8} more</div>}</div>}
      <p>{nos.length > 0 && <>{all.parts.length > 1 ? 'Numbered from 1 in each layout' : `Plots ${nos[0]} to ${nos[nos.length - 1]}`}, all Available at {money(rate)} per sq.ft. </>}{all.kept ? `The ${all.kept} plot${all.kept === 1 ? '' : 's'} already saved ${all.moved ? `keep${all.kept === 1 ? 's its' : ' their'} number and size, and move on the plan to make room for the walkway` : `stay${all.kept === 1 ? 's' : ''} as ${all.kept === 1 ? 'it is' : 'they are'}`}. ` : ''}{number(Math.round(all.openSqft))} sq.ft stays open.{all.walkSqft > 0 && ` The internal walkway takes ${number(Math.round(all.walkSqft))} sq.ft and is saved with the plots.`}</p>
      <p className="small muted" style={{ marginBottom: 0 }}>{all.walkSqft > 0 ? '' : all.allOnRoad ? 'Every new plot faces a road. ' : 'No internal roads or walkway are included, so plots in the middle rows have no road access. '}Special rate and remarks on the form are not copied.</p>
    </ConfirmModal>
  );
}

// Add plot: length × breadth is used for every ticked layout, the number is the next free one; the rest can be set on the plot's edit page
const ADD_LEFT_OUT = ['facing', 'area_unit', 'cents', 'cent_size', 'site_number', 'road_width_ft', 'adjacent_plots', 'is_irregular', 'area_sqft', 'plot_type', 'remarks']; // facing: chosen plot by plot under the plan; area: length × breadth, worked out on save; type: Regular (Corner set on the edit page)
const ADD_BLANK = { plot_type: 'REGULAR', area_unit: 'SQFT', plot_selection: 'auto' }; // the form before anything is entered
// Plot selection and No. of plots come right after Layout: Auto splits each layout ticked into that many equal plots, Manual uses the length and breadth entered
const manual = v => v.plot_selection === 'manual';
const countField = { name: 'plots_count', label: 'No. of plots', type: 'number', min: 1, step: 1, placeholder: 'e.g. 10' };
const selectField = { name: 'plot_selection', label: 'Plot selection', type: 'select', required: true,
  options: [{ value: 'auto', label: 'Auto (equal plots by area)' }, { value: 'manual', label: 'Manual (enter length and breadth)' }] };
const plotAddFields = plotFields.filter(f => !ADD_LEFT_OUT.includes(f.name)).flatMap(f => (f.name === 'layout_part' ? [f, selectField, countField] : [f]))
  .map(f => (f.name === 'area_sqft' ? { ...f, hint: 'Length × breadth, unless irregular' }
    : f.name === 'is_irregular' ? { ...f, show: manual }
    : f.name === 'length_ft' ? { ...f, required: true, min: MIN_SIDE_FT, placeholder: 'e.g. 40', hint: 'Depth, from the road to the back of the plot', show: v => manual(v) && !v.is_irregular }
    : f.name === 'width_ft' ? { ...f, label: 'Breadth (ft)', required: true, min: MIN_SIDE_FT, placeholder: 'e.g. 30', hint: 'Frontage, along the road. Used in every layout ticked', show: v => manual(v) && !v.is_irregular }
    : f.name === 'layout_part' ? { ...f, required: true, hint: null,
      render: (v, set, values, setValues) => <LayoutPartsSelect layoutId={values.layout_id} values={values} onChange={nos => setValues(st => ({ ...(st.layout_parts_of === values.layout_id && st.layout_parts?.some(n => !nos.includes(n)) ? { ...ADD_BLANK, layout_id: st.layout_id, saved_n: st.saved_n } : st), // a layout unticked: start again
        layout_parts: nos, resplit: undefined, layout_parts_of: values.layout_id, layout_part: nos[0] ?? null, site_number: null }))} /> } : f));

/** /plots/new — optional ?layout_id= preselects the layout and returns to that layout's Plots tab. */
export function PlotNew() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [sp] = useSearchParams();
  const layoutId = sp.get('layout_id');
  const back = layoutId ? `/layouts/${layoutId}?tab=plots` : '/plots';
  const [saved, setSaved] = useState(0); // reloads the plot plan after each save
  const [all, setAll] = useState(null); // every plot drawn on the plan, waiting for a yes
  const planRef = useRef(null); // the plots drawn on the plan now (set by PlotPlan), for saving a set of them
  // no layout in the link: start with the latest layout created (still changeable on the form)
  const latest = useAsync(() => (layoutId ? Promise.resolve(null)
    : api.get('/layouts', { sort: 'created', order: 'desc', page_size: 10 }).then(r => (Array.isArray(r) ? r : r?.data || []).find(x => x.status !== 'ARCHIVED') || null).catch(() => null)), [layoutId]);
  if (readOnly || !can('plots.create')) return <ErrorBox error={{ message: 'You do not have permission to add plots.' }} />;
  if (!layoutId && latest.loading) return <Loading />;
  const startLayout = layoutId || latest.data?.id || null;
  return (
    <>
      <PageHead crumb={layoutId ? <Link to={back}>Layout</Link> : <Link to="/plots">Plots</Link>} title="Add plot"
        sub="Choose the layouts and the no. of plots: Auto splits each layout into that many equal plots, Manual uses the length and breadth you enter." />
      <FormPage fields={plotAddFields} initial={{ ...ADD_BLANK, ...(startLayout ? { layout_id: startLayout } : {}) }}
        submitLabel="Save plot" addAnotherLabel="Save & add another" onCancel={() => nav(back)} summary={v => <PlotFormCheck values={v} quiet />}
        side={(v, set) => <PlotPlan values={v} setValues={set} refreshKey={saved} onSaveAll={setAll} planRef={planRef} compact />}
        // add another: keep the layouts ticked, the selection, facing and rate, so the plan shows the plots just saved
        // Save plot with nothing new entered after plots were saved here: done, show the layout's plots
        finish={v => {
          const empty = x => x === undefined || x === null || x === '';
          const nothing = v.plot_selection === 'manual' ? empty(v.length_ft) && empty(v.width_ft) : empty(v.plots_count);
          if (!saved || !nothing || !v.layout_id) return false;
          nav(layoutId ? back : `/layouts/${v.layout_id}?tab=plots`, { replace: true });
          return true;
        }}
        againValues={v => ({ plot_type: 'REGULAR', area_unit: 'SQFT', layout_id: v.layout_id, layout_parts: v.layout_parts, layout_parts_of: v.layout_parts_of, layout_part: v.layout_part,
          plot_selection: v.plot_selection, plot_split: v.plot_split, standard_rate: v.standard_rate, saved_n: (v.saved_n || 0) + 1 })}
        onSubmit={async ({ layout_parts: ticked, layout_parts_of: _of, resize_saved: _, walkway_ft: _w, walkway_mode: _m, plots_count: count, plot_selection: how, plot_split: _ps, resplit: _rs, kept_manual: _k, plot_facings: _pf, saved_n: _n, ...v }, again) => {
          // more than one plot (No. of plots, or several layouts ticked): save the whole set drawn on the plan
          const set = planRef.current;
          if (Number(count) > 1 || ticked?.length > 1 || set?.resplit) {
            if (how === 'manual' && !(Number(v.length_ft) > 0 && Number(v.width_ft) > 0)) throw { message: 'Enter the length and breadth.' };
            if (!set?.count) throw { message: how === 'manual' ? 'No plot of this length and breadth fits in the free area left. Try a smaller size or fewer plots.' : 'Nothing new to save: the layouts ticked already have that many plots.' };
            const one = set.payload();
            // saved plots change size or are replaced: ask first (No: back to the form as it was)
            if (one.resize.length || one.resplit.length) await new Promise((yes, no) => { setAll({ ...one, yes, no }); });
            const out = await api.post(`/layouts/${one.layout.id}/planned-plots`, one.body);
            const nos = one.parts.flatMap(x => x.plots.map(p => p.site_number));
            toast(`${nos.length || out.created} plot${(nos.length || out.created) === 1 ? '' : 's'} added${nos.length ? ` (${one.parts.filter(x => x.plots.length).map(x => `${one.parts.length > 1 ? `${x.label}: ` : ''}${x.plots[0].site_number} to ${x.plots.at(-1).site_number}`).join(', ')})` : ''}`, 'success');
            setSaved(n => n + 1);
            if (!again) nav(`/layouts/${one.layout.id}?tab=plots`, { replace: true });
            return;
          }
          if (how === 'auto' && !(Number(v.length_ft) > 0 && Number(v.width_ft) > 0)) throw { message: count ? 'No plot size was found for this No. of plots. Try another number, or choose Manual.' : 'Enter the No. of plots, or choose Manual and enter the length and breadth.' };
          // one new plot: its facing on the plan, and the breadth along that side
          if (set?.one) v = { ...v, facing: set.one.facing, width_ft: set.one.width_ft, length_ft: set.one.length_ft };
          // an irregular plot has its own area, not the length and breadth
          const p = await api.post('/plots', v.is_irregular ? { ...v, length_ft: null, width_ft: null } : v);
          toast(`Plot ${p?.site_number || v.site_number} added`, 'success');
          setSaved(n => n + 1);
          if (!again) nav(layoutId ? back : `/plots/${p.id}`, { replace: true });
        }} />
      {all && <SaveAllModal all={all} onClose={() => { all.no?.(null); setAll(null); }} onConfirm={async () => {
        if (all.yes) { all.yes(); setAll(null); return; } // asked by Save plot, which saves it
        const out = await api.post(`/layouts/${all.layout.id}/planned-plots`, all.body);
        toast([out.created && `${out.created} plots added to ${all.layout.name}`, out.resized && `${out.resized} saved plot${out.resized === 1 ? '' : 's'} resized`].filter(Boolean).join(' · ') || 'Internal walkway saved', 'success');
        nav(`/layouts/${all.layout.id}?tab=plots`);
      }} />}
    </>
  );
}

export function PlotDetail() {
  const { id } = useParams();
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('overview');
  const { data: p, error, loading, reload } = useAsync(() => api.get(`/plots/${id}`), [id]);
  const hist = useAsync(() => (tab === 'history' ? api.get(`/plots/${id}/history`) : Promise.resolve(null)), [id, tab]);
  const bks = useAsync(() => (tab === 'bookings' ? api.get(`/plots/${id}/bookings`) : Promise.resolve(null)), [id, tab]);
  if (loading && !p) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const rate = p.special_rate || p.standard_rate;
  const histRows = hist.data ? (Array.isArray(hist.data) ? hist.data : hist.data.status_history || hist.data.data || []) : [];
  return (
    <>
      <PageHead crumb={<><Link to="/plots">Plots</Link> / <Link to={`/layouts/${p.layout_id}`}>{p.project_name} · {p.layout_name}</Link></>} title={`Plot ${p.plot_label}`} sub={<Badge value={p.sale_status || p.status} />}>
        {!readOnly && can('plots.edit') && !['BOOKED', 'REGISTERED'].includes(p.status) && <Link className="btn" to={`/plots/${id}/edit`}>Edit</Link>}
      </PageHead>
      <div className="card card-pad mb"><PlotQuickActions plot={p} onChange={reload} /></div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Overview' }, { key: 'interest', label: 'Interest & visits', count: p.interests.length + p.visits.length },
        { key: 'bookings', label: 'Bookings' }, { key: 'history', label: 'History' }, { key: 'documents', label: 'Documents' }]} />
      {tab === 'overview' && (<>
        <div className="grid g2">
          <div className="card card-pad"><DL items={[
            ['Area', p.area_unit === 'CENT' ? `${number(Math.round((Number(p.area_sqft) / SQFT_PER_CENT) * 100) / 100)} cents · ${number(p.area_sqft)} sq.ft` : `${number(p.area_sqft)} sq.ft`], ['Dimensions', p.length_ft ? `${number(p.length_ft)} × ${number(p.width_ft)} ft` : p.dimensions_text], ['Irregular', p.is_irregular ? 'Yes' : 'No'],
            ['Facing', label(p.facing)], ['Road width', p.road_width_ft ? `${number(p.road_width_ft)} ft` : null], ['Type', label(p.plot_type)],
            ['Adjacent', p.adjacent_plots], ['Standard rate', money(p.standard_rate)], ['Special rate', p.special_rate ? money(p.special_rate) : null], ['Plot value', money0(rate * p.area_sqft)], ['Remarks', p.remarks],
          ]} /></div>
          <div className="card card-pad stack">
            {p.customer_name && <DL items={[['Customer', p.customer_name], ['Booking', p.booking_number]]} />}
            {p.active_hold && <div className="alert warn">On hold{p.active_hold.customer_name ? ` for ${p.active_hold.customer_name}` : ''} until {dateTime(p.active_hold.hold_expiry)}</div>}
            {p.registration && <DL items={[['Registration no.', p.registration.registration_number], ['Date', date(p.registration.registration_date)], ['SRO', p.registration.sro_name]]} />}
            <h3>Price history</h3>
            <SimpleTable rows={p.price_history} empty="No price changes." columns={[{ header: 'Effective', render: r => date(r.effective_date) }, { header: 'Old', num: true, render: r => money(r.old_rate) },
              { header: 'New', num: true, render: r => money(r.new_rate) }, { header: 'Special', num: true, render: r => money(r.new_special_rate) }, { header: 'By', key: 'changed_by_name' }]} />
          </div>
        </div>
        <PlotLocationView plots={[p]} />
      </>)}
      {tab === 'interest' && (
        <div className="grid g2">
          <div className="card"><div className="card-head"><h2>Interested enquiries</h2></div>
            <SimpleTable rows={p.interests} empty="No enquiries for this plot." columns={[{ header: 'Enquiry', render: r => <Link to={`/enquiries/${r.enquiry_id}`}>{r.enquiry_number}</Link> },
              { header: 'Customer', render: r => <>{r.customer_name}<div className="small muted">{r.mobile}</div></> }, { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Date', render: r => date(r.enquiry_date) }]} /></div>
          <div className="card"><div className="card-head"><h2>Site visits</h2></div>
            <SimpleTable rows={p.visits} empty="No visits." columns={[{ header: 'Visit', key: 'visit_number' }, { header: 'Date', render: r => dateTime(r.visit_date) }, { header: 'Customer', key: 'customer_name' },
              { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Outcome', render: r => label(r.outcome) }]} /></div>
        </div>
      )}
      {tab === 'bookings' && <div className="card"><ErrorBox error={bks.error} />
        <SimpleTable rows={Array.isArray(bks.data) ? bks.data : bks.data?.data || []} empty="No bookings for this plot." columns={[
          { header: 'Booking', render: r => <Link to={`/bookings/${r.booking_id || r.id}`}>{r.booking_number}</Link> }, { header: 'Date', render: r => date(r.booking_date) },
          { header: 'Customer', key: 'customer_name' }, { header: 'Amount', num: true, render: r => money0(r.amount ?? r.final_amount) }, { header: 'Status', render: r => <Badge value={r.status} /> },
          { header: 'Active', render: r => (r.is_active ? 'Yes' : `Released ${date(r.released_at)}`) }]} /></div>}
      {tab === 'history' && <div className="card"><ErrorBox error={hist.error} />
        <SimpleTable rows={histRows} empty="No history." columns={[{ header: 'When', render: r => dateTime(r.changed_at || r.created_at) }, { header: 'From', render: r => r.old_status ? <Badge value={r.old_status} /> : '-' },
          { header: 'To', render: r => <Badge value={r.new_status} /> }, { header: 'Reason', key: 'reason' }, { header: 'By', key: 'changed_by_name' }]} /></div>}
      {tab === 'documents' && <div className="card card-pad"><DocumentsPanel entityType="PLOT" entityId={id} /></div>}
    </>
  );
}

// Edit plot: laid out like Add plot, its fields first and in the same order, then what only a saved plot has
const EDIT_ORDER = ['layout_id', 'layout_part', 'area_unit', 'length_ft', 'width_ft', 'cents', 'cent_size', 'is_irregular', 'area_sqft', 'dimensions_text', 'standard_rate', 'special_rate', 'facing', 'plot_type', 'status', 'road_width_ft', 'adjacent_plots', 'remarks'];
const plotEditFields = [...plotFields, { name: 'status', label: 'Administrative status', type: 'select', options: ['AVAILABLE', 'UNDER_FOLLOWUP', 'BLOCKED', 'NOT_FOR_SALE'], hint: 'Hold, booked and registered are set by transactions' }]
  .filter(f => EDIT_ORDER.includes(f.name)).sort((a, b) => EDIT_ORDER.indexOf(a.name) - EDIT_ORDER.indexOf(b.name))
  .map(f => (f.name === 'layout_id' ? { ...f, type: 'custom', required: false, render: (_v, _s, values) => <input className="input" readOnly disabled aria-label="Project and layout" value={`${values.project_name} · ${values.layout_name}`} /> }
    : f.name === 'layout_part' ? { ...f, hint: null }
    : f.name === 'width_ft' ? { ...f, label: 'Breadth (ft)' } : f));

export function PlotEdit() {
  const { id } = useParams();
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const { data: p, error, loading } = useAsync(() => api.get(`/plots/${id}`), [id]);
  if (readOnly || !can('plots.edit')) return <ErrorBox error={{ message: 'You do not have permission to edit plots.' }} />;
  if (loading && !p) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const back = `/plots/${id}`;
  if (['BOOKED', 'REGISTERED'].includes(p.status)) return <ErrorBox error={{ message: `Plot ${p.plot_label} is ${p.status.toLowerCase()} and can no longer be edited.` }} />;
  return (
    <>
      <PageHead crumb={<><Link to="/plots">Plots</Link> / <Link to={back}>Plot {p.plot_label}</Link></>} title={`Edit plot ${p.plot_label}`} sub={`${p.project_name} · ${p.layout_name}`} />
      <FormPage fields={plotEditFields} initial={{ ...p, area_unit: p.area_unit || 'SQFT', cents: p.area_unit === 'CENT' ? Math.round((Number(p.area_sqft) / SQFT_PER_CENT) * 10000) / 10000 : null }} submitLabel="Save changes" onCancel={() => nav(back)} summary={v => <PlotFormCheck values={v} plotId={id} originalArea={p.area_sqft} quiet />}
        side={(v, set) => <PlotPlan values={v} setValues={set} plotId={id} compact />}
        onSubmit={async v => { await api.put(`/plots/${id}`, { ...v, layout_id: p.layout_id }); toast('Saved', 'success'); nav(back, { replace: true }); }} />
    </>
  );
}
