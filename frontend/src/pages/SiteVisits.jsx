import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import { EntitySelect, FormFields, SearchPicker, clean, useOptions } from '../components/Form.jsx';
import { Badge, ConfirmModal, ErrorBox, Modal, PageHead, Spinner, Tabs, useToast } from '../components/ui.jsx';
import { dateTime, label, money0, number } from '../lib/format.js';

function PlotMulti({ layoutPath, params, value = [], onChange }) {
  const rows = useOptions(layoutPath, params);
  if (!layoutPath) return <div className="small muted">Choose a project to pick plots.</div>;
  return (
    <div className="row" style={{ maxHeight: 150, overflowY: 'auto' }}>
      {rows.filter(p => ['AVAILABLE', 'UNDER_FOLLOWUP', 'HOLD'].includes(p.status) || value.includes(p.id)).map(p => (
        <label key={p.id} className="chip check" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={value.includes(p.id)} onChange={e => onChange(e.target.checked ? [...value, p.id] : value.filter(x => x !== p.id))} />
          {p.layout_name ? `${p.layout_name} · ` : ''}{p.site_number} ({number(p.area_sqft)})
        </label>))}
      {!rows.length && <span className="small muted">No plots.</span>}
    </div>
  );
}

export function SiteVisitModal({ initial = {}, customerLabel, onClose, onSaved }) {
  const [v, setV] = useState({ plot_ids: [], ...initial, visit_date: initial.visit_date || null });
  const [cl, setCl] = useState(customerLabel || '');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const body = clean(v);
      const r = initial.id ? await api.put(`/site-visits/${initial.id}`, body) : await api.post('/site-visits', body);
      onSaved(r); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title={initial.id ? 'Reschedule site visit' : 'Schedule site visit'} size="wide" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? <Spinner /> : 'Save'}</button></>}>
      <ErrorBox error={err} />
      <FormFields values={v} setValues={setV} fields={[
        !initial.enquiry_id && { name: 'customer_id', label: 'Customer', required: true, full: true, type: 'custom', render: (val, set) =>
          <SearchPicker path="/customers" value={val} display={cl} onChange={(id, r) => { set(id); setCl(r ? `${r.name} · ${r.mobile}` : ''); }} /> },
        { name: 'project_id', label: 'Project', type: 'entity', path: '/projects', required: true },
        { name: 'visit_date', label: 'Visit date & time', type: 'datetime', required: true },
        { name: 'employee_id', label: 'Accompanying staff', type: 'entity', path: '/employees', params: () => ({ status: 'ACTIVE' }) },
        { name: 'broker_id', label: 'Broker', type: 'entity', path: '/brokers', params: () => ({ status: 'ACTIVE' }) },
        { name: 'plot_ids', label: 'Plots to show', full: true, type: 'custom', render: (val, set, vals) => <PlotMulti layoutPath={vals.project_id ? '/plots' : null} params={{ project_id: vals.project_id }} value={val} onChange={set} /> },
        { name: 'next_action', label: 'Notes / pickup details', type: 'textarea' },
      ].filter(Boolean)} />
    </Modal>
  );
}

function CompleteModal({ visit, onClose, onDone }) {
  const [v, setV] = useState({ outcome: 'INTERESTED', feedback: '', plot_ids: visit.plot_ids || [] });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); setErr(null); try { await api.post(`/site-visits/${visit.id}/complete`, clean(v)); onDone(); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  return (
    <Modal title={`Complete visit ${visit.visit_number}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? <Spinner /> : 'Save'}</button></>}>
      <ErrorBox error={err} />
      <FormFields values={v} setValues={setV} fields={[
        { name: 'outcome', label: 'Outcome', type: 'select', required: true, options: ['INTERESTED', 'NEGOTIATION', 'THINKING', 'NOT_INTERESTED', 'BOOKED', 'OTHER'] },
        { name: 'quoted_price', label: 'Quoted price (₹)', type: 'number' },
        { name: 'feedback', label: 'Customer feedback', type: 'textarea', required: true },
        { name: 'plot_ids', label: 'Plots actually shown', full: true, type: 'custom', render: (val, set) => <PlotMulti layoutPath="/plots" params={{ project_id: visit.project_id }} value={val} onChange={set} /> },
        { name: 'next_action', label: 'Next action', full: true },
        { name: 'next_followup_at', label: 'Next follow-up', type: 'datetime' },
      ]} />
    </Modal>
  );
}

export default function SiteVisits() {
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [view, setView] = useState('upcoming');
  const [m, setM] = useState(null);
  const [key, setKey] = useState(0);
  const bump = () => setKey(k => k + 1);
  return (
    <>
      <PageHead title="Site visits" sub="Schedule, track and record outcomes of customer site visits.">
        {!readOnly && can('site_visits.create') && <button className="btn primary" onClick={() => setM({ type: 'new' })}>Schedule visit</button>}
      </PageHead>
      <Tabs value={view} onChange={setView} tabs={[{ key: 'upcoming', label: 'Upcoming' }, { key: 'missed', label: 'Missed' }, { key: 'all', label: 'All' }]} />
      <DataTable path="/site-visits" params={{ view: view === 'all' ? undefined : view }} reloadKey={key} exportName="site-visits"
        filters={[{ name: 'project_id', render: (v, set) => <EntitySelect path="/projects" value={v} onChange={set} placeholder="All projects" /> },
          { name: 'employee_id', render: (v, set) => <EntitySelect path="/employees" value={v} onChange={set} placeholder="All staff" /> },
          view === 'all' && { name: 'status', type: 'select', label: 'Status', options: ['SCHEDULED', 'COMPLETED', 'CANCELLED'].map(s => ({ value: s, label: label(s) })) }].filter(Boolean)}
        columns={[
          { header: 'Visit', key: 'visit_number' }, { header: 'Date', sort: 'date', render: r => dateTime(r.visit_date) },
          { header: 'Customer', sort: 'customer', render: r => <><strong>{r.customer_name}</strong><div className="small muted">{r.customer_mobile}</div></> },
          { header: 'Project', key: 'project_name' }, { header: 'Plots', key: 'plots', hideSm: true },
          { header: 'Staff', key: 'employee_name', hideSm: true }, { header: 'Broker', key: 'broker_name', hideSm: true },
          { header: 'Status', render: r => <>{<Badge value={r.status} />}{r.converted ? <div><span className="badge green">Booked</span></div> : null}</> },
          { header: 'Outcome', render: r => r.outcome ? <>{label(r.outcome)}{r.quoted_price ? <div className="small muted">Quoted {money0(r.quoted_price)}</div> : null}</> : '-' },
          { header: '', render: r => <span className="row nowrap">
            {r.enquiry_id && <Link className="btn sm ghost" to={`/enquiries/${r.enquiry_id}`}>Enquiry</Link>}
            {r.status === 'SCHEDULED' && !readOnly && can('site_visits.edit') && <>
              <button className="btn sm primary" onClick={() => setM({ type: 'complete', r })}>Complete</button>
              <button className="btn sm" onClick={() => setM({ type: 'edit', r })}>Reschedule</button>
              <button className="btn sm ghost" onClick={() => setM({ type: 'cancel', r })}>Cancel</button></>}
          </span> },
        ]} />
      {m?.type === 'new' && <SiteVisitModal onClose={() => setM(null)} onSaved={() => { toast('Visit scheduled', 'success'); bump(); }} />}
      {m?.type === 'edit' && <SiteVisitModal initial={{ id: m.r.id, enquiry_id: m.r.enquiry_id, customer_id: m.r.customer_id, project_id: m.r.project_id, visit_date: m.r.visit_date, employee_id: m.r.employee_id, broker_id: m.r.broker_id, plot_ids: m.r.plot_ids || [], next_action: m.r.next_action }}
        customerLabel={m.r.customer_name} onClose={() => setM(null)} onSaved={() => { toast('Visit updated', 'success'); bump(); }} />}
      {m?.type === 'complete' && <CompleteModal visit={m.r} onClose={() => setM(null)} onDone={() => { toast('Visit completed', 'success'); bump(); }} />}
      {m?.type === 'cancel' && <ConfirmModal title="Cancel site visit" tone="danger" remarks="Reason" remarksRequired confirmLabel="Cancel visit" onClose={() => setM(null)}
        onConfirm={async reason => { await api.put(`/site-visits/${m.r.id}`, { enquiry_id: m.r.enquiry_id, customer_id: m.r.customer_id, project_id: m.r.project_id, visit_date: m.r.visit_date, employee_id: m.r.employee_id, broker_id: m.r.broker_id, plot_ids: m.r.plot_ids || [], next_action: m.r.next_action, status: 'CANCELLED', cancel_reason: reason }); toast('Visit cancelled', 'success'); bump(); }} />}
    </>
  );
}
