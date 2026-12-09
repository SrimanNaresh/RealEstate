import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import DocumentsPanel from '../components/DocumentsPanel.jsx';
import { FormModal, clearOptionsCache } from '../components/Form.jsx';
import { Badge, ConfirmModal, DL, ErrorBox, Kpi, Loading, PageHead, SimpleTable, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { PLOT_COLORS, PROJECT_STATUS, compactMoney, date, label, number } from '../lib/format.js';
import { layoutFields } from './Layouts.jsx';

export const projectFields = [
  { name: 'project_code', label: 'Project code', required: true, max: 30 },
  { name: 'name', label: 'Project name', required: true },
  { name: 'project_type', label: 'Type', type: 'select', options: ['Residential plots', 'Villa plots', 'Farm land', 'Commercial plots', 'Mixed'].map(x => ({ value: x, label: x })) },
  { name: 'status', label: 'Status', type: 'select', options: PROJECT_STATUS, required: true },
  { name: 'location', label: 'Location', full: true },
  { name: 'village', label: 'Village' }, { name: 'town', label: 'Town / Taluk' },
  { name: 'district', label: 'District' }, { name: 'state', label: 'State' },
  { name: 'survey_numbers', label: 'Survey numbers', full: true },
  { name: 'total_area', label: 'Total area', type: 'number' },
  { name: 'area_unit', label: 'Area unit', type: 'select', options: ['ACRE', 'SQFT', 'SQM', 'HECTARE', 'CENT'] },
  { name: 'commencement_date', label: 'Commencement date', type: 'date' },
  { name: 'approval_authority', label: 'Approval authority', placeholder: 'DTCP / CMDA / Panchayat' },
  { name: 'approval_number', label: 'Approval number' }, { name: 'approval_date', label: 'Approval date', type: 'date' },
  { name: 'rera_number', label: 'RERA number' }, { name: 'rera_date', label: 'RERA date', type: 'date' },
  { name: 'description', label: 'Description', type: 'textarea' },
];

export default function Projects() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHead title="Projects" sub="Each project holds layouts, plots and its own sales and finance.">
        {!readOnly && can('projects.create') && <button className="btn primary" onClick={() => setCreating(true)}>New project</button>}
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
      {creating && <FormModal title="New project" size="wide" fields={projectFields} initial={{ status: 'PLANNING', area_unit: 'ACRE' }} onClose={() => setCreating(false)}
        onSubmit={async v => { const p = await api.post('/projects', v); clearOptionsCache(); toast('Project created', 'success'); nav(`/projects/${p.id}`); }} />}
    </>
  );
}

export function ProjectDetail() {
  const { id } = useParams();
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [tab, setTab] = useState('overview');
  const [edit, setEdit] = useState(false);
  const [newLayout, setNewLayout] = useState(false);
  const [archive, setArchive] = useState(false);
  const { data: p, error, loading, reload } = useAsync(() => api.get(`/projects/${id}`), [id]);
  if (loading && !p) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const total = p.plot_summary.reduce((s, x) => s + x.count, 0);
  const writable = !readOnly && can('projects.edit');
  return (
    <>
      <PageHead crumb={<Link to="/projects">Projects</Link>} title={p.name} sub={<>{p.project_code} · <Badge value={p.status} /> {p.is_archived ? <Badge value="ARCHIVED" /> : null}</>}>
        {writable && <button className="btn" onClick={() => setEdit(true)}>Edit</button>}
        {!readOnly && can('layouts.create') && !p.is_archived && <button className="btn primary" onClick={() => setNewLayout(true)}>Add layout</button>}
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
      {tab === 'overview' && (
        <div className="card card-pad">
          <DL items={[
            ['Type', p.project_type], ['Location', p.location], ['Village', p.village], ['Town', p.town], ['District', p.district], ['State', p.state],
            ['Survey numbers', p.survey_numbers], ['Total area', p.total_area ? `${number(p.total_area)} ${label(p.area_unit)}` : null], ['Commencement', date(p.commencement_date)],
            ['Approval authority', p.approval_authority], ['Approval no.', p.approval_number], ['Approval date', date(p.approval_date)], ['RERA no.', p.rera_number], ['RERA date', date(p.rera_date)],
          ]} />
          {p.description && <p className="mt">{p.description}</p>}
          {total > 0 && <div className="mt"><div className="stackbar">{p.plot_summary.map(s => <span key={s.status} style={{ width: `${(s.count / total) * 100}%`, background: PLOT_COLORS[s.status] }} />)}</div></div>}
        </div>
      )}
      {tab === 'layouts' && (
        <div className="card">
          <SimpleTable rows={p.layouts} empty="No layouts yet. Add a layout, upload the approved plan and create plots." onRow={r => nav(`/layouts/${r.id}`)} columns={[
            { header: 'Code', key: 'layout_code' }, { header: 'Layout', key: 'name' }, { header: 'Status', render: r => <Badge value={r.status} /> },
            { header: 'Plots', key: 'plots_count', num: true }, { header: 'Saleable area', num: true, render: r => r.saleable_area ? `${number(r.saleable_area)} ${label(r.area_unit)}` : '-' },
            { header: 'Published', render: r => date(r.published_at) },
          ]} />
        </div>
      )}
      {tab === 'plots' && <PlotsEmbed projectId={id} />}
      {tab === 'documents' && <div className="card card-pad"><DocumentsPanel entityType="PROJECT" entityId={id} /></div>}
      {edit && <FormModal title="Edit project" size="wide" fields={projectFields} initial={p} onClose={() => setEdit(false)}
        onSubmit={async v => { await api.put(`/projects/${id}`, v); clearOptionsCache(); toast('Saved', 'success'); reload(); }} />}
      {newLayout && <FormModal title="Add layout" fields={layoutFields.filter(f => f.name !== 'project_id')} initial={{ area_unit: 'SQFT' }} onClose={() => setNewLayout(false)}
        onSubmit={async v => { const l = await api.post('/layouts', { ...v, project_id: id }); clearOptionsCache(); nav(`/layouts/${l.id}`); }} />}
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
