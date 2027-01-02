import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import DocumentsPanel from '../components/DocumentsPanel.jsx';
import { FormPage, clearOptionsCache } from '../components/Form.jsx';
import { Badge, ConfirmModal, DL, ErrorBox, Loading, PageHead, SimpleTable, Tabs, useAsync, useToast } from '../components/ui.jsx';
import RoadSides from '../components/RoadSides.jsx';
import { Icon } from '../components/Shell.jsx';
import Land3D from '../components/Land3D.jsx';
import { LandShapeView, LandSidesInput } from '../components/LandShape.jsx';
import { SIDE_UNITS, readShape, shapeForSave, solveShape } from '../lib/landShape.js';
import { readFeatures } from '../lib/siteFeatures.js';
import { dateOnly, PLOT_COLORS, PROJECT_STATUS, compactMoney, date, label, number } from '../lib/format.js';

/** The parent deed's date, shown by two fields: Registration year and the registration date. Picking it in either fills both; the year is saved from it. */
function DeedDate({ label, values, setValues, savedYear }) {
  const day = dateOnly(values.parent_registration_date), year = values.parent_registration_year;
  const change = e => { const d = e.target.value || null; setValues(s => ({ ...s, parent_registration_date: d, parent_registration_year: d ? Number(d.slice(0, 4)) : null })); };
  return (
    <>
      <input type="date" className="input" aria-label={label} min="1800-01-01" value={day} onChange={change} />
      {/* a record saved with a year only, or with another year than the date's */}
      {savedYear && year && String(year) !== day.slice(0, 4) && <span className="hint">Saved year: {year}. Pick the full date to replace it.</span>}
    </>
  );
}

const opts = list => list.map(([value, label]) => ({ value, label }));
const SIDES = [['N', 'North'], ['E', 'East'], ['S', 'South'], ['W', 'West']];
const sidesOf = v => String(v || '').split(',').filter(Boolean);

const PROJECT_DATES = [{ name: 'commencement_date', label: 'Commencement date' }, { name: 'expected_completion_date', label: 'Expected completion date' }];

export const projectFields = [
  { type: 'heading', name: '_basic', icon: 'building', label: 'Project', hint: 'identity, category, land extent and project lifecycle' },
  { name: 'project_code', label: 'Project code', required: true, max: 30 },
  { name: 'name', label: 'Project name', required: true, max: 200, placeholder: 'Enter a clear project name' },
  { name: 'project_type', label: 'Project type', type: 'select', required: true,
    options: opts([['Residential plots', 'Residential plots'], ['Villa plots', 'Villa plots'], ['Farm land', 'Farm land'], ['Commercial plots', 'Commercial plots'], ['Mixed', 'Mixed use']]) },
  { name: 'status', label: 'Project status', type: 'select', options: PROJECT_STATUS, required: true },
  { name: 'land_shape', label: 'Land measurement', type: 'custom', wide: true, ownLabel: true, row: 'land',
    render: (v, set, values, setValues) => <LandSidesInput value={v} onChange={set} values={values} setValues={setValues} dates={PROJECT_DATES} /> },
  // picked beside the land measurement buttons
  { name: 'area_unit', label: 'Area unit', type: 'custom', hidden: true, required: v => !readShape(v.land_shape) },
  { name: 'total_area', label: 'Total land area', type: 'number', row: 'land', required: true, min: 0.0001, step: '0.0001',
    hint: 'Required when “Total area only” is selected.', show: v => !readShape(v.land_shape) },
  ...PROJECT_DATES.map(f => ({ ...f, type: 'date', row: 'land', show: v => !readShape(v.land_shape) })),
  { name: 'description', label: 'Project description / notes', type: 'textarea', max: 1000 },

  { type: 'heading', name: '_location', icon: 'place', label: 'Location', hint: 'physical site address and road access' },
  { name: 'location', label: 'Site address / location', required: true, max: 300,
    placeholder: 'Door / street / locality or a clear site address' },
  { name: 'landmark', label: 'Nearby landmark', max: 200, placeholder: 'Nearby bus stop, road or landmark' },
  { name: 'pincode', label: 'PIN code', max: 6, placeholder: '6-digit PIN code' },
  { name: 'entrance_side', label: 'Main entrance / gate side', type: 'select',
    options: [{ value: 'AUTO', label: 'Automatic – use the first road side' }, ...SIDES.map(([value, name]) => ({ value, label: `${name} side` }))] },
  { name: 'road_sides', label: 'Roads touching the land', type: 'custom', full: true,
    render: (v, set) => <RoadSides value={v} onChange={set} /> },

  { type: 'heading', name: '_revenue', icon: 'file', label: 'Revenue details', hint: 'Tamil Nadu revenue-record details as shown in Patta, Chitta and survey records' },
  { name: 'state', label: 'State', required: true, max: 100, placeholder: 'Tamil Nadu' },
  { name: 'district', label: 'Revenue district', required: true, max: 100 },
  { name: 'town', label: 'Taluk', required: true, max: 100 },
  { name: 'firka', label: 'Firka', max: 100 },
  { name: 'village', label: 'Revenue village', required: true, max: 100 },
  { name: 'survey_type', label: 'Survey number type', type: 'select', required: true,
    options: opts([['SF', 'S.F. No. – rural survey'], ['TS', 'T.S. No. – town survey']]) },
  { name: 'ward_block', label: 'Ward / Block', max: 100, placeholder: 'e.g. Ward B, Block 12',
    hint: 'Applicable mainly to town survey records.', show: v => v.survey_type === 'TS' },
  { name: 'land_classification', label: 'Land classification', type: 'select',
    options: opts([['DRY', 'Dry (Punjai)'], ['WET', 'Wet (Nanjai)'], ['MANAVARI', 'Rain-fed (Manavari)'], ['NATHAM', 'Natham'], ['OTHER', 'Other']]) },
  { name: 'survey_numbers', label: 'Survey / sub-division numbers', required: true, max: 500,
    placeholder: 'e.g. 241/3, 241/4A, 242/1B' },
  { name: 'patta_numbers', label: 'Patta number(s)', max: 500,
    placeholder: 'e.g. 1123, 1456' },

  { type: 'heading', name: '_approval', icon: 'stamp', label: 'Approvals', hint: 'planning permission, land conversion and RERA applicability' },
  { name: 'approval_status', label: 'Layout / planning approval status', type: 'select', required: true,
    options: opts([['NOT_APPLIED', 'Not applied'], ['SUBMITTED', 'Application submitted'], ['UNDER_REVIEW', 'Under review'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected'], ['RETURNED', 'Returned for correction'], ['EXPIRED', 'Expired']]) },
  { name: 'approval_authority', label: 'Approval authority', type: 'select', required: v => !!v.approval_status && v.approval_status !== 'NOT_APPLIED',
    options: opts([['DTCP', 'DTCP'], ['CMDA', 'CMDA'], ['LPA', 'Local Planning Authority'], ['Village Panchayat', 'Village Panchayat'], ['Town Panchayat', 'Town Panchayat'], ['Municipality', 'Municipality'], ['Corporation', 'Corporation'], ['Other', 'Other']]) },
  { name: 'approval_number', label: 'Approval / application number', max: 100, placeholder: 'e.g. DTCP L.P. No.', required: v => ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED'].includes(v.approval_status) },
  { name: 'approval_date', label: 'Approval date', type: 'date', required: v => v.approval_status === 'APPROVED' },
  { name: 'conversion_status', label: 'Land conversion status', type: 'select',
    options: opts([['NOT_REQUIRED', 'Not required / not applicable'], ['NOT_APPLIED', 'Not applied'], ['SUBMITTED', 'Application submitted'], ['UNDER_REVIEW', 'Under review'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected']]) },
  { name: 'conversion_order_number', label: 'Land conversion order number', max: 100, required: v => v.conversion_status === 'APPROVED' },
  { name: 'conversion_order_date', label: 'Land conversion order date', type: 'date', required: v => v.conversion_status === 'APPROVED' },
  { name: 'rera_applicability', label: 'TNRERA applicability', type: 'select', required: true,
    options: opts([['TO_BE_VERIFIED', 'To be verified'], ['APPLICABLE', 'Applicable'], ['NOT_APPLICABLE', 'Not applicable']]) },
  { name: 'rera_status', label: 'TNRERA registration status', type: 'select', required: true,
    show: v => v.rera_applicability === 'APPLICABLE',
    options: opts([['NOT_APPLIED', 'Not applied'], ['SUBMITTED', 'Application submitted'], ['UNDER_REVIEW', 'Under review'], ['REGISTERED', 'Registered'], ['REJECTED', 'Rejected'], ['EXPIRED', 'Expired']]) },
  { name: 'rera_number', label: 'TNRERA registration number', required: v => v.rera_applicability === 'APPLICABLE' && v.rera_status === 'REGISTERED', show: v => v.rera_applicability === 'APPLICABLE' },
  { name: 'rera_date', label: 'TNRERA registration date', type: 'date', required: v => v.rera_applicability === 'APPLICABLE' && v.rera_status === 'REGISTERED', show: v => v.rera_applicability === 'APPLICABLE' },
  { name: 'rera_valid_until', label: 'TNRERA validity / completion date', type: 'date', show: v => v.rera_applicability === 'APPLICABLE' },

  { type: 'heading', name: '_registration', icon: 'shield', label: 'Registration', hint: 'primary parent land deed and title-verification details; plot sale deeds are recorded under individual sales' },
  { name: 'parent_document_type', label: 'Parent document type', type: 'select',
    options: opts([['SALE_DEED', 'Sale deed'], ['GIFT_DEED', 'Gift deed'], ['PARTITION_DEED', 'Partition deed'], ['SETTLEMENT_DEED', 'Settlement deed'], ['RELEASE_DEED', 'Release deed'], ['POWER_OF_ATTORNEY', 'Power of attorney'], ['OTHER', 'Other']]) },
  { name: 'parent_document_number', label: 'Parent document number', max: 100 },
  { name: 'parent_registration_year', label: 'Registration year', type: 'custom', render: (v, set, values, setValues) => <DeedDate label="Registration year" values={values} setValues={setValues} savedYear /> },
  { name: 'parent_registration_date', label: 'Parent deed registration date', type: 'custom', render: (v, set, values, setValues) => <DeedDate label="Parent deed registration date" values={values} setValues={setValues} /> },
  { name: 'sro_office', label: 'Sub-Registrar Office (SRO)', max: 150 },
  { name: 'registration_district', label: 'Registration district', max: 100 },
  { name: 'registered_extent', label: 'Extent in parent deed', type: 'number', min: 0, step: '0.0001' },
  { name: 'registered_extent_unit', label: 'Registered extent unit', type: 'select',
    options: opts([['SQFT', 'Square feet'], ['SQM', 'Square metres'], ['CENT', 'Cent'], ['ACRE', 'Acre'], ['GROUND', 'Ground'], ['HECTARE', 'Hectare'], ['ARE', 'Are']]) },
  { name: 'registered_consideration_value', label: 'Registered consideration value (₹)', type: 'number', min: 0, step: '0.01' },
  { name: 'guideline_value', label: 'Guideline value (₹ per sq.ft)', type: 'number', min: 0, step: '0.01' },
  { name: 'ec_status', label: 'Encumbrance Certificate (EC) status', type: 'select',
    options: opts([['NOT_AVAILABLE', 'Not available'], ['REQUESTED', 'Requested'], ['RECEIVED', 'Received'], ['VERIFIED_CLEAR', 'Verified – no adverse entry'], ['VERIFIED_WITH_ENTRIES', 'Verified – entries found'], ['REVIEW_REQUIRED', 'Legal review required']]) },
  { name: 'ec_period_from', label: 'EC period from', type: 'date', required: v => ['RECEIVED', 'VERIFIED_CLEAR', 'VERIFIED_WITH_ENTRIES'].includes(v.ec_status) },
  { name: 'ec_period_to', label: 'EC period to', type: 'date', required: v => ['RECEIVED', 'VERIFIED_CLEAR', 'VERIFIED_WITH_ENTRIES'].includes(v.ec_status) },
  { name: 'legal_verification_status', label: 'Title / legal verification status', type: 'select',
    options: opts([['NOT_STARTED', 'Not started'], ['IN_PROGRESS', 'In progress'], ['CLEARED', 'Cleared'], ['ISSUES_FOUND', 'Issues found'], ['REVIEW_REQUIRED', 'Further review required']]) },
];

/** Read-only project code: on New project the next code (PRJ-001 …), which the server assigns on save; on Edit the saved code. */
function NewProjectCode() {
  const { data } = useAsync(() => api.get('/projects/next-code'), []);
  return <input className="input" value={data?.code || ''} readOnly tabIndex={-1} placeholder="Generated on save" aria-readonly="true" />;
}
const codeField = (f, render, hint) => ({ ...f, required: false, type: 'custom', hint, render });
// every dropdown starts on “Select” until a value is picked
const formFields = projectFields.map(f => (f.type === 'select' ? { ...f, placeholder: 'Select' } : f));
const newProjectFields = formFields.map(f => (f.name === 'project_code'
  ? codeField(f, () => <NewProjectCode />) : f));
const editProjectFields = formFields.map(f => (f.name === 'project_code'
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
  ? <div className="mt"><LandShapeView shape={v.land_shape} area={v.total_area} unit={v.area_unit} roadSides={v.road_sides} entrance={entranceOf(v)} /></div>
  : Number(v.total_area) > 0 && v.area_unit
  ? <div className="mt"><Land3D area={Number(v.total_area)} unit={v.area_unit || 'ACRE'} roadSides={v.road_sides} entrance={entranceOf(v)} title="Preview of the land" height={320} /></div>
  : <div className="alert info mt">Enter <strong>Total area</strong> and <strong>Area unit</strong> to see a preview of the land.</div>);

function ProjectPreview({ values: v }) {
  const shape = readShape(v.land_shape);
  const sideText = shape
    ? `North ${number(shape.n)}, East ${number(shape.e)}, South ${number(shape.s)}, West ${number(shape.w)} ${SIDE_UNITS[shape.unit].short}${shape.d ? ` · Diagonal ${number(shape.d)} ${SIDE_UNITS[shape.unit].short}` : ''}`
    : 'Total area entered directly';
  const roads = sidesOf(v.road_sides).map(k => SIDES.find(s => s[0] === k)?.[1]).filter(Boolean).join(', ');
  const surveyType = v.survey_type === 'TS' ? 'Town Survey (T.S. No.)' : v.survey_type === 'SF' ? 'Rural Survey (S.F. No.)' : null;
  return (
    <div className="project-preview">
      {landPreview(v)}
      <details className="card card-pad mt summary-card">
        <summary>
          <span className="summary-card-text">
            <h2>Project information summary</h2>
            <span className="small muted">Click to review the information before creating or updating this project. Use Previous to correct any section.</span>
          </span>
          {v.status && <Badge value={v.status} />}
          <span className="summary-card-caret" aria-hidden="true"><Icon name="chevron" size={20} /></span>
        </summary>

        <h3 className="mt">1. Project</h3>
        <DL items={[
          ['Project code', v.project_code || 'Generated automatically on save'],
          ['Project name', v.name],
          ['Project type', label(v.project_type)],
          ['Project status', label(v.status)],
          ['Total land extent', v.total_area != null ? `${number(v.total_area)} ${v.area_unit ? label(v.area_unit) : '(area unit not selected)'}` : null],
          ['Boundary measurements', sideText],
          ['Commencement date', date(v.commencement_date)],
          ['Expected completion date', date(v.expected_completion_date)],
          ['Description / notes', v.description],
        ]} />

        <h3 className="mt">2. Location & access</h3>
        <DL items={[
          ['Site address / location', v.location],
          ['Nearby landmark', v.landmark],
          ['PIN code', v.pincode],
          ['Roads touching the land', roads || 'Not specified'],
          ['Main entrance side', v.entrance_side === 'AUTO' || !v.entrance_side ? 'Automatic' : `${SIDES.find(s => s[0] === v.entrance_side)?.[1] || v.entrance_side} side`],
        ]} />

        <h3 className="mt">3. Revenue records</h3>
        <DL items={[
          ['State', v.state],
          ['Revenue district', v.district],
          ['Taluk', v.town],
          ['Firka', v.firka],
          ['Revenue village', v.village],
          ['Survey number type', surveyType],
          ['Ward / Block', v.ward_block],
          ['Land classification', label(v.land_classification)],
          ['Survey / subdivision numbers', v.survey_numbers],
          ['Patta number(s)', v.patta_numbers],
        ]} />

        <h3 className="mt">4. Approvals</h3>
        <DL items={[
          ['Planning approval status', label(v.approval_status)],
          ['Approval authority', v.approval_authority],
          ['Approval / application number', v.approval_number],
          ['Approval date', date(v.approval_date)],
          ['Land conversion status', label(v.conversion_status)],
          ['Land conversion order number', v.conversion_order_number],
          ['Land conversion order date', date(v.conversion_order_date)],
          ['TNRERA applicability', label(v.rera_applicability)],
          ['TNRERA registration status', v.rera_applicability === 'APPLICABLE' ? label(v.rera_status) : '-'],
          ['TNRERA registration number', v.rera_applicability === 'APPLICABLE' ? v.rera_number : '-'],
          ['TNRERA registration date', v.rera_applicability === 'APPLICABLE' ? date(v.rera_date) : '-'],
          ['TNRERA validity / completion date', v.rera_applicability === 'APPLICABLE' ? date(v.rera_valid_until) : '-'],
        ]} />

        <h3 className="mt">5. Parent land registration & title</h3>
        <DL items={[
          ['Parent document type', label(v.parent_document_type)],
          ['Parent document number', v.parent_document_number],
          ['Registration year', v.parent_registration_year],
          ['Parent deed registration date', date(v.parent_registration_date)],
          ['Sub-Registrar Office', v.sro_office],
          ['Registration district', v.registration_district],
          ['Extent in parent deed', v.registered_extent != null ? `${number(v.registered_extent)} ${label(v.registered_extent_unit)}` : null],
          ['Registered consideration value', v.registered_consideration_value != null ? compactMoney(v.registered_consideration_value) : null],
          ['Guideline value', v.guideline_value != null ? `₹${number(v.guideline_value)} per sq.ft` : null],
          ['EC status', label(v.ec_status)],
          ['EC period', v.ec_period_from || v.ec_period_to ? `${date(v.ec_period_from)} to ${date(v.ec_period_to)}` : null],
          ['Title / legal verification', label(v.legal_verification_status)],
        ]} />
      </details>
    </div>
  );
}

const previewTab = [{
  key: 'preview',
  icon: 'search',
  label: 'Preview',
  hint: 'review all project, location, revenue-record, approval and registration information before saving',
  render: (values) => <ProjectPreview values={values} />,
}];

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
      <DataTable evenColumns path="/projects" onRow={r => nav(`/projects/${r.id}`)} exportName="projects"
        filters={[{ name: 'status', type: 'select', label: 'Status', options: PROJECT_STATUS.map(s => ({ value: s, label: label(s) })) },
          { name: 'archived', type: 'select', label: 'Archived', options: [{ value: '1', label: 'Include archived' }] }]}
        columns={[
          { header: 'Code', key: 'project_code', sort: 'code' },
          { header: 'Project', sort: 'name', render: r => <div className="cell-name"><strong>{r.name}</strong><div className="small muted">{[r.location, r.district].filter(Boolean).join(', ')}</div></div> },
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
      <PageHead crumb={<Link to="/projects">Projects</Link>} title="New project" sub="Add the project details. You can add layouts and plots after saving.">
        <ProjectListButton />
      </PageHead>
      <FormPage fields={newProjectFields} initial={{}} submitLabel="Create project" onCancel={() => nav('/projects')} tabs extraTabs={previewTab}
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
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Overview' }, { key: 'layouts', label: 'Layouts', count: p.layouts.length }, { key: 'plots', label: 'Plots' }, { key: 'documents', label: 'Documents' }]} />
      {tab === 'overview' && Number(p.total_area) > 0 && (
        <div className="card card-pad mb">
          {/* the land only: its size, roads and main entrance (layouts and plots are planned on their own screens) */}
          {readShape(p.land_shape) && solveShape(p.land_shape).ok
            ? <LandShapeView shape={p.land_shape} area={p.total_area} unit={p.area_unit} roadSides={p.road_sides} entrance={p.entrance_side} title="The land" />
            : <Land3D area={Number(p.total_area)} unit={p.area_unit || 'ACRE'} roadSides={p.road_sides} entrance={p.entrance_side} features={{ arch: readFeatures(p.site_features).arch }} title="The land" height={380} />}
        </div>
      )}
      {tab === 'overview' && (
        <details className="card card-pad summary-card">
          <summary>
            <span className="summary-card-text">
              <h2>Project details</h2>
              <span className="small muted">Location, revenue details, approvals and registration</span>
            </span>
            <span className="summary-card-caret" aria-hidden="true"><Icon name="chevron" size={20} /></span>
          </summary>
          <div className="mt" />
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
            ['Planning approval status', label(p.approval_status)], ['Approval authority', p.approval_authority],
            ['Approval no.', p.approval_number], ['Approval date', date(p.approval_date)],
            ['Land conversion status', label(p.conversion_status)],
            ['Conversion order', [p.conversion_order_number, date(p.conversion_order_date)].filter(x => x && x !== '-').join(' · ') || null],
            ['TNRERA applicability', label(p.rera_applicability)], ['TNRERA status', label(p.rera_status)],
            ['TNRERA no.', p.rera_number], ['TNRERA date', date(p.rera_date)], ['TNRERA valid until', date(p.rera_valid_until)],
            ['Parent document type', label(p.parent_document_type)], ['Parent document number', p.parent_document_number],
            ['Parent registration year', p.parent_registration_year], ['Parent deed date', date(p.parent_registration_date)],
            ['Sub-Registrar Office', p.sro_office], ['Registration district', p.registration_district],
            ['Registered extent', p.registered_extent != null ? `${number(p.registered_extent)} ${label(p.registered_extent_unit)}` : null],
            ['Registered consideration', p.registered_consideration_value != null ? compactMoney(p.registered_consideration_value) : null],
            ['EC status', label(p.ec_status)], ['EC period', p.ec_period_from || p.ec_period_to ? `${date(p.ec_period_from)} to ${date(p.ec_period_to)}` : null],
            ['Title / legal verification', label(p.legal_verification_status)],
            ['Guideline value', p.guideline_value != null ? `₹${number(p.guideline_value)} / sq.ft` : null],
          ]} />
          {p.description && <p className="mt">{p.description}</p>}
          {total > 0 && <div className="mt"><div className="stackbar">{p.plot_summary.map(s => <span key={s.status} style={{ width: `${(s.count / total) * 100}%`, background: PLOT_COLORS[s.status] }} />)}</div></div>}
        </details>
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
    { header: 'Layout', key: 'layout_name' }, { header: 'Plot', key: 'plot_label' }, { header: 'Area (sq.ft)', num: true, render: r => number(r.area_sqft) },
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
      <PageHead crumb={<><Link to="/projects">Projects</Link> / <Link to={back}>{p.name}</Link></>} title="Edit project" sub={p.project_code}>
        <ProjectListButton />
      </PageHead>
      <FormPage fields={editProjectFields} initial={p} submitLabel="Save changes" onCancel={() => nav(back)} tabs extraTabs={previewTab}
        onSubmit={async v => { await api.put(`/projects/${id}`, forSave(v)); clearOptionsCache(); toast('Saved', 'success'); nav(back, { replace: true }); }} />
    </>
  );
}
