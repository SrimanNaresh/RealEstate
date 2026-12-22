import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import { EntitySelect, FormPage, clearOptionsCache } from '../components/Form.jsx';
import { Badge, ErrorBox, Loading, PageHead, useAsync, useToast } from '../components/ui.jsx';
import { LayoutFormCheck } from '../components/AreaCapacity.jsx';
import { LayoutFormLand3D, layoutRoads } from '../components/Land3D.jsx';
import RoadSides from '../components/RoadSides.jsx';
import { DEFAULT_ROAD_FT, FT_PER_M, readFeatures } from '../lib/siteFeatures.js';
import { savedWalkSqft } from '../lib/plotSplit.js';
import { SQFT_PER_UNIT, date, label, number } from '../lib/format.js';

const toM = ft => Number((ft / FT_PER_M).toFixed(3));
/**
 * Road width in metres, kept with the project's site plan (projects.site_features.roadWidthFt, in feet) like the rest of its roads.
 * value: the form's site_features, undefined until something on the plan is changed here.
 */
function RoadWidthM({ value, projectId, setValues }) {
  const { data: p } = useAsync(() => (projectId ? api.get(`/projects/${projectId}`) : Promise.resolve(null)), [projectId]);
  const ready = p && String(p.id).toLowerCase() === String(projectId).toLowerCase();
  const ft = readFeatures(value !== undefined ? value : ready ? p.site_features : null).roadWidthFt;
  const [text, setText] = useState('');
  const typed = useRef(null); // the width last typed here, so the box keeps what the user is typing
  useEffect(() => { if (ft !== typed.current) { typed.current = ft; setText(ft ? String(toM(ft)) : ''); } }, [ft]);
  // another project has its own site plan: drop changes made for the one before
  const of = useRef(projectId);
  useEffect(() => { if (of.current !== projectId) { of.current = projectId; setValues(s => ({ ...s, site_features: undefined })); } }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = t => {
    const next = Number(t) > 0 ? Number((Number(t) * FT_PER_M).toFixed(6)) : null;
    setText(t); typed.current = next;
    setValues(s => ({ ...s, site_features: { ...readFeatures(s.site_features !== undefined ? s.site_features : p.site_features), roadWidthFt: next } }));
  };
  return <input type="number" inputMode="decimal" className="input" aria-label="Road width in metres" value={text} min={1.8} max={60.96} step="any" disabled={!ready}
    placeholder={projectId ? `${toM(DEFAULT_ROAD_FT)} (30 ft)` : 'Choose a project first'} onChange={e => change(e.target.value)} />;
}

export const layoutFields = [
  { name: 'project_id', label: 'Project', type: 'entity', path: '/projects', required: true },
  { name: 'layout_code', label: 'Layout code', required: true, max: 30 },
  { name: 'name', label: 'Layout name', required: true },
  { name: 'area_unit', label: 'Area unit', type: 'select', options: ['SQFT', 'SQM', 'ACRE', 'CENT', 'GROUND'] },
  { name: 'total_area', label: 'Total area', type: 'number' },
  // No. of layouts: how many equal layouts the total area is split into on the land view (saved with the layout)
  { name: 'layouts_count', label: 'No. of layouts', type: 'number', min: 1, max: 50, step: 1, placeholder: 'Not split (1)', hint: 'Splits the total area into this many layouts on the land view. Saved with the layout.' },
  // kept in the form's site_features (with the parks, drains … on the plan), so it is saved and checked with them
  { name: 'site_features', label: 'Road width (m)', type: 'custom', hint: "Same for all roads in the project. The road area is taken off the total area; the rest is split into plots.",
    render: (v, set, values, setValues) => <RoadWidthM value={v} projectId={values.project_id} setValues={setValues} /> },
  { name: 'facing', label: 'Facing', type: 'select', options: [['N', 'North'], ['E', 'East'], ['S', 'South'], ['W', 'West']].map(([value, label]) => ({ value, label })),
    placeholder: 'Auto (from where it sits)', hint: 'Leave blank to work it out from where the layout sits on the land.', show: v => !(Number(v.layouts_count) > 1) },
  { name: 'road_sides', label: 'Roads on sides', type: 'custom', hint: 'Sides of this layout a road connects to. Leave all off to work them out from where it sits.',
    render: (v, set) => <RoadSides value={v} onChange={set} label="Roads on sides of this layout" />, show: v => !(Number(v.layouts_count) > 1) },
];

/** Layout code box on the New layout form: optional, shows the code the server will generate for the chosen project. */
function AutoLayoutCode({ value, onChange, projectId }) {
  const { data } = useAsync(() => (projectId ? api.get(`/projects/${projectId}/next-layout-code`) : Promise.resolve(null)), [projectId]);
  return (
    <input className="input" value={value ?? ''} maxLength={30} autoComplete="off" onChange={e => onChange(e.target.value)}
      placeholder={data?.code || (projectId ? 'Generated on save' : 'Choose a project first')} />
  );
}

/**
 * Total area box on the New layout form: filled from the area the project still has free (its whole area for the
 * first layout), in the chosen unit. It follows project / unit changes until the user types their own value.
 */
function ProjectTotalArea({ value, onChange, projectId, unit }) {
  const { data: p } = useAsync(() => (projectId ? api.get(`/projects/${projectId}`) : Promise.resolve(null)), [projectId]);
  const auto = useRef(null); // the value we filled in last
  useEffect(() => {
    const free = p?.area?.remaining_sqft;
    if (!(free > 0)) return;
    const isAuto = value === null || value === undefined || value === '' || value === auto.current;
    if (!isAuto) return;
    const v = Number((free / (SQFT_PER_UNIT[String(unit || 'SQFT').toUpperCase()] ?? 1)).toFixed(4));
    auto.current = v;
    onChange(v);
  }, [p, unit]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input type="number" inputMode="decimal" className="input" value={value ?? ''} min={0} step="any"
      onChange={e => onChange(e.target.value === '' ? null : Number(e.target.value))} />
  );
}

const newLayoutFields = layoutFields.map(f => {
  if (f.name === 'layout_code') return {
    ...f, required: false, type: 'custom', hint: 'Leave blank to generate it automatically.',
    render: (v, set, values) => <AutoLayoutCode value={v} onChange={set} projectId={values.project_id} />,
  };
  if (f.name === 'total_area') return {
    ...f, type: 'custom', hint: "Filled from the project's free area; you can change it.",
    render: (v, set, values) => <ProjectTotalArea value={v} onChange={set} projectId={values.project_id} unit={values.area_unit} />,
  };
  return f;
});

/**
 * The saleable / road / park / common fields were removed from the form. Saleable area still limits plots, so it follows
 * the total area less the roads on the land view: always for a new layout, and on edit unless it was set some other way
 * (by Plan plots, or entered before). The internal walkways saved with its plots (common area) stay taken off. Saved plots that already use more than that keep the whole area saleable.
 */
const perOf = l => SQFT_PER_UNIT[String(l.area_unit || 'SQFT').toUpperCase()] ?? 1;
async function withSaleable(v, before) {
  const out = { ...v }, n = x => Number(x) || 0, total = n(v.total_area);
  const synced = !before || before.saleable_area === null || before.saleable_area === undefined
    || (!n(before.park_area) && Math.abs(n(before.common_area) - savedWalkSqft(before.plot_plan) / perOf(before)) < 0.01 && Math.abs(n(before.saleable_area) + n(before.road_area) + n(before.common_area) - n(before.total_area)) < 0.01);
  if (!synced) return out;
  const per = perOf(v), common = total ? savedWalkSqft(before?.plot_plan) / per : 0;
  const roads = total ? layoutRoads(v, await api.get(`/projects/${v.project_id}`), before?.id) : null;
  const fits = roads && roads.net - common * per + 0.5 >= n(before?.area?.plotted_sqft);
  out.road_area = fits ? Number((roads.road / per).toFixed(4)) : null;
  out.common_area = common ? Number(common.toFixed(4)) : null;
  out.saleable_area = total ? Number((total - n(out.road_area) - n(out.common_area)).toFixed(4)) : null;
  return out;
}

export default function Layouts() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  return (
    <>
      <PageHead title="Layouts" sub="Upload the approved plan, map plot boundaries, then publish for sales.">
        {!readOnly && can('layouts.create') && <Link className="btn primary" to="/layouts/new">New layout</Link>}
      </PageHead>
      <DataTable path="/layouts" onRow={r => nav(`/layouts/${r.id}`)}
        filters={[{ name: 'project_id', label: 'Project', render: (v, set) => <EntitySelect path="/projects" value={v} onChange={set} placeholder="All projects" /> },
          { name: 'status', type: 'select', label: 'Status', options: ['DRAFT', 'PUBLISHED', 'ARCHIVED'].map(s => ({ value: s, label: label(s) })) }]}
        columns={[
          { header: 'Project', render: r => <>{r.project_name}<div className="small muted">{r.project_code}</div></> },
          { header: 'Code', key: 'layout_code' }, { header: 'Layout', key: 'name' },
          { header: 'Status', render: r => <Badge value={r.status} /> },
          { header: 'Total area', num: true, hideSm: true, render: r => r.total_area ? `${number(r.total_area)} ${label(r.area_unit)}` : '-' },
          { header: 'Plan', render: r => r.latest_version ? `v${r.latest_version}` : <span className="badge amber">Not uploaded</span> },
          { header: 'Plots', key: 'plots_count', num: true }, { header: 'Available', key: 'available_count', num: true },
          { header: 'Saleable', num: true, hideSm: true, render: r => r.saleable_area ? `${number(r.saleable_area)} ${label(r.area_unit)}` : '-' },
          { header: 'Published', hideSm: true, render: r => date(r.published_at) },
        ]} />
    </>
  );
}

/** /layouts/new — optional ?project_id= preselects the project (used from the project page). */
export function LayoutNew() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [sp] = useSearchParams();
  const projectId = sp.get('project_id');
  const back = projectId ? `/projects/${projectId}` : '/layouts';
  if (readOnly || !can('layouts.create')) return <ErrorBox error={{ message: 'You do not have permission to create layouts.' }} />;
  return (
    <>
      <PageHead crumb={projectId ? <Link to={back}>Project</Link> : <Link to="/layouts">Layouts</Link>} title="New layout"
        sub="After saving, upload the approved plan and create plots." />
      <FormPage fields={newLayoutFields} initial={{ area_unit: 'SQFT', ...(projectId ? { project_id: projectId } : {}) }} submitLabel="Create layout" onCancel={() => nav(back)} summary={v => <LayoutFormCheck values={v} quiet />}
        side={(v, setValues) => <LayoutFormLand3D values={v} setValues={setValues} compact />}
        onSubmit={async v => { const l = await api.post('/layouts', await withSaleable(v)); clearOptionsCache(); toast('Layout created', 'success'); nav(`/layouts/${l.id}`, { replace: true }); }} />
    </>
  );
}

export function LayoutEdit() {
  const { id } = useParams();
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const { data: l, error, loading } = useAsync(() => api.get(`/layouts/${id}`), [id]);
  if (readOnly || !can('layouts.edit')) return <ErrorBox error={{ message: 'You do not have permission to edit layouts.' }} />;
  if (loading && !l) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const back = `/layouts/${id}`;
  return (
    <>
      <PageHead crumb={<><Link to="/layouts">Layouts</Link> / <Link to={back}>{l.name}</Link></>} title="Edit layout" sub={`${l.layout_code} · ${l.project_name}`} inline />
      <FormPage fields={layoutFields} initial={l} submitLabel="Save changes" onCancel={() => nav(back)} summary={v => <LayoutFormCheck values={v} layoutId={id} quiet />}
        side={(v, setValues) => <LayoutFormLand3D values={v} layoutId={id} setValues={setValues} compact />}
        onSubmit={async v => { await api.put(`/layouts/${id}`, await withSaleable(v, l)); clearOptionsCache(); toast('Saved', 'success'); nav(back, { replace: true }); }} />
    </>
  );
}
