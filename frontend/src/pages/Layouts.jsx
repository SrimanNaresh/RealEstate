import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import { EntitySelect, FormModal, clearOptionsCache } from '../components/Form.jsx';
import { Badge, PageHead } from '../components/ui.jsx';
import { date, label, number } from '../lib/format.js';

export const layoutFields = [
  { name: 'project_id', label: 'Project', type: 'entity', path: '/projects', required: true },
  { name: 'layout_code', label: 'Layout code', required: true, max: 30 },
  { name: 'name', label: 'Layout name', required: true },
  { name: 'area_unit', label: 'Area unit', type: 'select', options: ['SQFT', 'SQM', 'ACRE', 'CENT'] },
  { name: 'total_area', label: 'Total area', type: 'number' },
  { name: 'saleable_area', label: 'Saleable area', type: 'number' },
  { name: 'road_area', label: 'Road area', type: 'number' },
  { name: 'park_area', label: 'Park / OSR area', type: 'number' },
  { name: 'common_area', label: 'Common area', type: 'number' },
  { name: 'remarks', label: 'Remarks', type: 'textarea' },
];

export default function Layouts() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHead title="Layouts" sub="Upload the approved plan, map plot boundaries, then publish for sales.">
        {!readOnly && can('layouts.create') && <button className="btn primary" onClick={() => setCreating(true)}>New layout</button>}
      </PageHead>
      <DataTable path="/layouts" onRow={r => nav(`/layouts/${r.id}`)}
        filters={[{ name: 'project_id', label: 'Project', render: (v, set) => <EntitySelect path="/projects" value={v} onChange={set} placeholder="All projects" /> },
          { name: 'status', type: 'select', label: 'Status', options: ['DRAFT', 'PUBLISHED', 'ARCHIVED'].map(s => ({ value: s, label: label(s) })) }]}
        columns={[
          { header: 'Project', render: r => <>{r.project_name}<div className="small muted">{r.project_code}</div></> },
          { header: 'Code', key: 'layout_code' }, { header: 'Layout', key: 'name' },
          { header: 'Status', render: r => <Badge value={r.status} /> },
          { header: 'Plan', render: r => r.latest_version ? `v${r.latest_version}` : <span className="badge amber">Not uploaded</span> },
          { header: 'Plots', key: 'plots_count', num: true }, { header: 'Available', key: 'available_count', num: true },
          { header: 'Saleable', num: true, hideSm: true, render: r => r.saleable_area ? `${number(r.saleable_area)} ${label(r.area_unit)}` : '-' },
          { header: 'Published', hideSm: true, render: r => date(r.published_at) },
        ]} />
      {creating && <FormModal title="New layout" fields={layoutFields} initial={{ area_unit: 'SQFT' }} onClose={() => setCreating(false)}
        onSubmit={async v => { const l = await api.post('/layouts', v); clearOptionsCache(); nav(`/layouts/${l.id}`); }} />}
    </>
  );
}
