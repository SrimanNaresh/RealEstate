import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import DocumentsPanel from '../components/DocumentsPanel.jsx';
import { FormPage, clearOptionsCache } from '../components/Form.jsx';
import { Badge, ConfirmModal, DL, ErrorBox, Kpi, Loading, PageHead, SimpleTable, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { ProjectAreaCard } from '../components/AreaCapacity.jsx';
import RoadSides from '../components/RoadSides.jsx';
import { Icon } from '../components/Shell.jsx';
import Land3D from '../components/Land3D.jsx';
import { LandShapeView, LandSidesInput } from '../components/LandShape.jsx';
import { SIDE_UNITS, readShape, shapeForSave, solveShape } from '../lib/landShape.js';
import { readFeatures } from '../lib/siteFeatures.js';
import { PLOT_COLORS, PROJECT_STATUS, compactMoney, date, label, number } from '../lib/format.js';

const opts = list => list.map(([value, label]) => ({ value, label }));
const SIDES = [['N', 'North'], ['E', 'East'], ['S', 'South'], ['W', 'West']];
const sidesOf = v => String(v || '').split(',').filter(Boolean);

export const projectFields = [
  { type: 'heading', name: '_basic', label: 'Project' },
  { name: 'project_code', label: 'Project code', required: true, max: 30 },
  { name: 'name', label: 'Project name', required: true },
  { name: 'project_type', label: 'Type', type: 'select', options: ['Residential plots', 'Villa plots', 'Farm land', 'Commercial plots', 'Mixed'].map(x => ({ value: x, label: x })) },
  { name: 'status', label: 'Status', type: 'select', options: PROJECT_STATUS, required: true },
  // hidden when the land is measured by its four sides: the area is then worked out from them (and still saved)
  { name: 'total_area', label: 'Total area', type: 'number', show: v => !readShape(v.land_shape) },
  { name: 'area_unit', label: 'Area unit', show: v => !readShape(v.land_shape), type: 'select', options: opts([['ACRE', 'Acre'], ['CENT', 'Cent'], ['GROUND', 'Ground (2,400 sq.ft)'], ['SQFT', 'Sq.ft'], ['SQM', 'Sq.m'], ['HECTARE', 'Hectare']]) },
  { name: 'commencement_date', label: 'Commencement date', type: 'date' },
  { name: 'expected_completion_date', label: 'Expected completion date', type: 'date' },
  // the land by its four sides (feet or metres) and, if known, the North-West to South-East diagonal: fills Total area and is drawn to scale
  { name: 'land_shape', label: 'Land measurement', type: 'custom', wide: true,
    render: (v, set, values, setValues) => <LandSidesInput value={v} onChange={set} values={values} setValues={setValues} /> },
  { name: 'description', label: 'Description / notes', type: 'textarea' },

  { type: 'heading', name: '_location', label: 'Location' },
  { name: 'location', label: 'Address / location', full: true },
  { name: 'road_sides', label: 'Roads on sides', type: 'custom', full: true, hint: 'Pick every side of the land that touches a road. Choose the main gate under Main entrance.',
    render: (v, set) => <RoadSides value={v} onChange={set} /> },
  // 'AUTO' (saved as no side): the first side with a road, in the order South, East, West, North
  { name: 'entrance_side', label: 'Main entrance', type: 'select', options: [{ value: 'AUTO', label: 'Auto (first road side)' }, ...SIDES.map(([value, label]) => ({ value, label: `${label} side` }))],
    placeholder: 'Select…', hint: 'Side of the land with the main gate; a road is drawn there if it has none. Auto (or none selected) uses the first road side: South, East, West, North.' },
  { name: 'landmark', label: 'Landmark', max: 200 }, { name: 'pincode', label: 'Pincode', max: 10, placeholder: '6 digits' },

  { type: 'heading', name: '_revenue', label: 'Revenue details', hint: 'as in the patta / chitta' },
  { name: 'district', label: 'District' }, { name: 'town', label: 'Taluk' },
  { name: 'firka', label: 'Firka', max: 100 }, { name: 'village', label: 'Revenue village' },
  { name: 'state', label: 'State' },
  { name: 'survey_type', label: 'Survey type', type: 'select', options: opts([['SF', 'S.F. No. (rural survey)'], ['TS', 'T.S. No. (town survey)']]) },
  { name: 'ward_block', label: 'Ward / Block', max: 100, placeholder: 'For T.S. No., e.g. Ward B, Block 12', show: v => v.survey_type === 'TS' },
  { name: 'land_classification', label: 'Land classification', type: 'select',
    options: opts([['DRY', 'Dry (Punjai)'], ['WET', 'Wet (Nanjai)'], ['MANAVARI', 'Rain-fed (Manavari)'], ['NATHAM', 'Natham'], ['OTHER', 'Other']]) },
  { name: 'survey_numbers', label: 'Survey / sub-division numbers', full: true, placeholder: 'Comma separated, e.g. 241/3, 241/4A, 242/1B' },
  { name: 'patta_numbers', label: 'Patta numbers', full: true, max: 500, placeholder: 'Comma separated, e.g. 1123, 1456' },

  { type: 'heading', name: '_approval', label: 'Approvals' },
  { name: 'conversion_order_number', label: 'Land conversion (NOC) order no.', max: 100 },
  { name: 'conversion_order_date', label: 'Conversion order date', type: 'date' },
  { name: 'approval_authority', label: 'Approval authority', type: 'select',
    options: opts([['DTCP', 'DTCP'], ['CMDA', 'CMDA'], ['Village Panchayat', 'Village Panchayat'], ['Town Panchayat', 'Town Panchayat'], ['Municipality', 'Municipality'], ['Corporation', 'Corporation'], ['Other', 'Other']]) },
  { name: 'approval_number', label: 'Approval no.', placeholder: 'e.g. DTCP L.P. No.' }, { name: 'approval_date', label: 'Approval date', type: 'date' },
  { name: 'rera_number', label: 'TNRERA registration no.' }, { name: 'rera_date', label: 'TNRERA registration date', type: 'date' },
  { name: 'rera_valid_until', label: 'TNRERA valid until', type: 'date' },

  { type: 'heading', name: '_registration', label: 'Registration', hint: 'where plot sale deeds are registered' },
  { name: 'sro_office', label: 'Sub-Registrar Office (SRO)', max: 150 }, { name: 'registration_district', label: 'Registration district', max: 100 },
  { name: 'guideline_value', label: 'Guideline value (₹ per sq.ft)', type: 'number', step: '0.01' },

];

/** Read-only project code: on New project the next code (PRJ-001 …), which the server assigns on save; on Edit the saved code. */
function NewProjectCode() {
  const { data } = useAsync(() => api.get('/projects/next-code'), []);
  return <input className="input" value={data?.code || ''} readOnly tabIndex={-1} placeholder="Generated on save" aria-readonly="true" />;
}
const codeField = (f, render, hint) => ({ ...f, required: false, type: 'custom', hint, render });
const newProjectFields = projectFields.map(f => (f.name === 'project_code'
  ? codeField(f, () => <NewProjectCode />, 'Generated automatically on save.') : f));
const editProjectFields = projectFields.map(f => (f.name === 'project_code'
  ? codeField(f, v => <input className="input" value={v ?? ''} readOnly tabIndex={-1} aria-readonly="true" />, 'Cannot be changed.') : f));

/** Main entrance as saved: Auto and Select… are both no side (the plan picks the first road side). */
const entranceOf = v => (v.entrance_side === 'AUTO' ? null : v.entrance_side || null);
const forSave = v => {
  const shape = shapeForSave(v.land_shape);
  if (shape) { const r = solveShape(shape); if (!r.ok) throw { message: `Land measurement: ${r.error || 'enter the four sides'} Or choose “Total area only”.` }; }
  return { ...v, entrance_side: entranceOf(v), land_shape: shape };
};

/** Live preview under the project form: the land only (size, road sides, main entrance). Layouts are planned on the layout screen. */
export const landPreview = v => (readShape(v.land_shape)
  ? <div className="mt"><LandShapeView shape={v.land_shape} roadSides={v.road_sides} entrance={entranceOf(v)} /></div>
  : Number(v.total_area) > 0
  ? <div className="mt"><Land3D area={Number(v.total_area)} unit={v.area_unit || 'ACRE'} roadSides={v.road_sides} entrance={entranceOf(v)} title="Preview of the land" height={320} /></div>
  : <div className="alert info mt">Enter <strong>Total area</strong> and <strong>Area unit</strong> to see a preview of the land.</div>);

const previewTab = [{ key: 'preview', label: 'Preview', hint: 'check the land, its road sides and main entrance, then save', render: landPreview }];

/** Top-right button on New / Edit project: back to the list of all projects. */
const ProjectListButton = () => <Link className="btn" to="/projects"><Icon name="list" size={16} />Project list</Link>;

export default function Projects() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  return (
    <>
      <PageHead title="Projects" sub="Each project holds layouts, plots and its own sales and finance.">
        {!readOnly && can('projects.create') && <Link className="btn primary" to="/projects/new">New project</Link>}
      </PageHead>
      <DataTable path="/projects" onRow={r => nav(`/projects/${r.id}`)} exportName="projects"
        filters={[{ name: 'status', type: 'select', label: 'Status', options: PROJECT_STATUS.map(s => ({ value: s, label: label(s) })) },
          { name: 'archived', type: 'select', label: 'Archived', options: [{ value: '1', label: 'Include archived' }] }]}
        columns={[
          { header: 'Code', key: 'project_code', sort: 'code' },
          { header: 'Project', sort: 'name', render: r => <><strong>{r.name}</strong><div className="small muted">{[r.location, r.district].filter(Boolean).join(', ')}</div></> },
          { header: 'Status', render: r => <>{<Badge value={r.status} />} {r.is_archived ? <Badge value="ARCHIVED" /> : null}</> },
          { header: 'Layouts', key: 'layouts_count', num: true },
          { header: 'Plots', key: 'plots_count', num: true },
          { header: 'Available', key: 'available_count', num: true },
          { header: 'Sold', key: 'sold_count', num: true },
          { header: 'Approval', hideSm: true, render: r => r.approval_number ? `${r.approval_authority || ''} ${r.approval_number}` : '-' },
        ]} />
    </>
  );
}

export function ProjectNew() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  if (readOnly || !can('projects.create')) return <ErrorBox error={{ message: 'You do not have permission to create projects.' }} />;
  return (
    <>
      <PageHead crumb={<Link to="/projects">Projects</Link>} title="New project" sub="Add the project details. You can add layouts and plots after saving." inline>
        <ProjectListButton />
      </PageHead>
      <FormPage fields={newProjectFields} initial={{ status: 'PLANNING', area_unit: 'ACRE' }} submitLabel="Create project" onCancel={() => nav('/projects')} tabs extraTabs={previewTab}
        onSubmit={async v => { const p = await api.post('/projects', forSave(v)); clearOptionsCache(); toast('Project created', 'success'); nav(`/projects/${p.id}`, { replace: true }); }} />
    </>
  );
}

export function ProjectDetail() {
  const { id } = useParams();
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [tab, setTab] = useState('overview');
  const [archive, setArchive] = useState(false);
  const { data: p, error, loading, reload } = useAsync(() => api.get(`/projects/${id}`), [id]);
  if (loading && !p) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const total = p.plot_summary.reduce((s, x) => s + x.count, 0);
  const writable = !readOnly && can('projects.edit');
  return (
    <>
      <PageHead crumb={<Link to="/projects">Projects</Link>} title={p.name} sub={<>{p.project_code} · <Badge value={p.status} /> {p.is_archived ? <Badge value="ARCHIVED" /> : null}</>}>
        {writable && <Link className="btn" to={`/projects/${id}/edit`}>Edit</Link>}
        {!readOnly && can('layouts.create') && !p.is_archived && <Link className="btn primary" to={`/layouts/new?project_id=${id}`}>Add layout</Link>}
        {!readOnly && can('projects.admin', 'projects.cancel') && (p.is_archived
          ? <button className="btn" onClick={async () => { await api.post(`/projects/${id}/restore`); toast('Project restored', 'success'); reload(); }}>Restore</button>
          : <button className="btn danger" onClick={() => setArchive(true)}>Archive</button>)}
      </PageHead>
      <div className="kpis mb">
        <Kpi label="Layouts" value={p.layouts.length} />
        <Kpi label="Plots" value={total} />
        {p.plot_summary.map(s => <Kpi key={s.status} label={label(s.status)} value={s.count} sub={`${number(s.area)} sq.ft`} />)}
        {p.finance && <Kpi label="Booking value" value={compactMoney(p.finance.booking_value)} sub={`Collected ${compactMoney(p.finance.collected)}`} />}
        {p.finance && <Kpi label="Expenses" value={compactMoney(p.finance.expenses)} />}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Overview' }, { key: 'layouts', label: 'Layouts', count: p.layouts.length }, { key: 'plots', label: 'Plots' }, { key: 'documents', label: 'Documents' }]} />
      {tab === 'overview' && <ProjectAreaCard area={p.area} />}
      {tab === 'overview' && Number(p.total_area) > 0 && (
        <div className="card card-pad mb">
          {/* the land only: its size, roads and main entrance (layouts and plots are planned on their own screens) */}
          {readShape(p.land_shape) && solveShape(p.land_shape).ok
            ? <LandShapeView shape={p.land_shape} roadSides={p.road_sides} entrance={p.entrance_side} title="The land" />
            : <Land3D area={Number(p.total_area)} unit={p.area_unit || 'ACRE'} roadSides={p.road_sides} entrance={p.entrance_side} features={{ arch: readFeatures(p.site_features).arch }} title="The land" height={380} />}
        </div>
      )}
      {tab === 'overview' && (
        <div className="card card-pad">
          <DL items={[
            ['Type', p.project_type], ['Total area', p.total_area ? `${number(p.total_area)} ${label(p.area_unit)}` : null],
            ['Land sides', (x => x && `North ${number(x.n)}, East ${number(x.e)}, South ${number(x.s)}, West ${number(x.w)} ${SIDE_UNITS[x.unit].short}${x.d ? `, diagonal ${number(x.d)} ${SIDE_UNITS[x.unit].short}` : ''}`)(readShape(p.land_shape))],
            ['Commencement', date(p.commencement_date)], ['Expected completion', date(p.expected_completion_date)],
            ['Address', p.location], ['Landmark', p.landmark], ['Pincode', p.pincode],
            ['Roads on sides', sidesOf(p.road_sides).map(k => SIDES.find(s => s[0] === k)?.[1]).join(', ') || null],
            ['Main entrance', p.entrance_side ? `${SIDES.find(s => s[0] === p.entrance_side)?.[1]} side` : null],
          ]} />
          <h3 className="mt">Revenue details</h3>
          <DL items={[
            ['District', p.district], ['Taluk', p.town], ['Firka', p.firka], ['Revenue village', p.village], ['State', p.state],
            ['Survey type', p.survey_type === 'TS' ? 'T.S. No. (town survey)' : p.survey_type === 'SF' ? 'S.F. No. (rural survey)' : null],
            ['Ward / Block', p.ward_block], ['Survey numbers', p.survey_numbers], ['Patta numbers', p.patta_numbers],
            ['Land classification', { DRY: 'Dry (Punjai)', WET: 'Wet (Nanjai)', MANAVARI: 'Rain-fed (Manavari)', NATHAM: 'Natham', OTHER: 'Other' }[p.land_classification]],
          ]} />
          <h3 className="mt">Approvals &amp; registration</h3>
          <DL items={[
            ['Conversion order', [p.conversion_order_number, date(p.conversion_order_date)].filter(x => x && x !== '-').join(' · ') || null],
            ['Approval authority', p.approval_authority], ['Approval no.', p.approval_number], ['Approval date', date(p.approval_date)],
            ['TNRERA no.', p.rera_number], ['TNRERA date', date(p.rera_date)], ['TNRERA valid until', date(p.rera_valid_until)],
            ['Sub-Registrar Office', p.sro_office], ['Registration district', p.registration_district],
            ['Guideline value', p.guideline_value != null ? `₹${number(p.guideline_value)} / sq.ft` : null],
          ]} />
          {p.description && <p className="mt">{p.description}</p>}
          {total > 0 && <div className="mt"><div className="stackbar">{p.plot_summary.map(s => <span key={s.status} style={{ width: `${(s.count / total) * 100}%`, background: PLOT_COLORS[s.status] }} />)}</div></div>}
        </div>
      )}
      {tab === 'layouts' && (
        <div className="card">
          <SimpleTable rows={p.layouts} empty="No layouts yet. Add a layout, upload the approved plan and create plots." onRow={r => nav(`/layouts/${r.id}`)} columns={[
            { header: 'Code', key: 'layout_code' }, { header: 'Layout', key: 'name' }, { header: 'Status', render: r => <Badge value={r.status} /> },
            { header: 'Plots', key: 'plots_count', num: true },
            { header: 'Total area', num: true, render: r => r.total_area ? `${number(r.total_area)} ${label(r.area_unit)}` : '-' }, { header: 'Saleable area', num: true, render: r => r.saleable_area ? `${number(r.saleable_area)} ${label(r.area_unit)}` : '-' },
            { header: 'Published', render: r => date(r.published_at) },
          ]} />
        </div>
      )}
      {tab === 'plots' && <PlotsEmbed projectId={id} />}
      {tab === 'documents' && <div className="card card-pad"><DocumentsPanel entityType="PROJECT" entityId={id} /></div>}
      {archive && <ConfirmModal title="Archive project" tone="danger" confirmLabel="Archive" onClose={() => setArchive(false)}
        message="Archived projects are hidden from selection lists but all history is kept. You can restore it later."
        onConfirm={async () => { await api.del(`/projects/${id}`); toast('Project archived', 'success'); reload(); }} />}
    </>
  );
}

function PlotsEmbed({ projectId }) {
  const nav = useNavigate();
  return <DataTable path="/plots" params={{ project_id: projectId }} onRow={r => nav(`/plots/${r.id}`)} columns={[
    { header: 'Layout', key: 'layout_name' }, { header: 'Plot', key: 'site_number' }, { header: 'Area (sq.ft)', num: true, render: r => number(r.area_sqft) },
    { header: 'Facing', render: r => label(r.facing) }, { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Customer', key: 'customer_name' },
  ]} />;
}

export function ProjectEdit() {
  const { id } = useParams();
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const { data: p, error, loading } = useAsync(() => api.get(`/projects/${id}`), [id]);
  if (readOnly || !can('projects.edit')) return <ErrorBox error={{ message: 'You do not have permission to edit projects.' }} />;
  if (loading && !p) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const back = `/projects/${id}`;
  return (
    <>
      <PageHead crumb={<><Link to="/projects">Projects</Link> / <Link to={back}>{p.name}</Link></>} title="Edit project" sub={p.project_code} inline>
        <ProjectListButton />
      </PageHead>
      <FormPage fields={editProjectFields} initial={p} submitLabel="Save changes" onCancel={() => nav(back)} tabs extraTabs={previewTab}
        onSubmit={async v => { await api.put(`/projects/${id}`, forSave(v)); clearOptionsCache(); toast('Saved', 'success'); nav(back, { replace: true }); }} />
    </>
  );
}
