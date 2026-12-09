import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import { EntitySelect, FormFields, SearchPicker, clean, useOptions } from '../components/Form.jsx';
import { Badge, ConfirmModal, DL, ErrorBox, Field, Loading, Modal, PageHead, SimpleTable, Spinner, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { COMM_MODES, ENQUIRY_STATUS, FACINGS, date, dateTime, label, money0, number, today } from '../lib/format.js';
import { CustomerFormModal } from './Customers.jsx';
import { SiteVisitModal } from './SiteVisits.jsx';

/** Interest rows: project → layout → plot (optional). */
function InterestsEditor({ value = [], onChange }) {
  const projects = useOptions('/projects');
  const set = (i, patch) => onChange(value.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="stack">
      {value.map((it, i) => (
        <div key={i} className="row" style={{ alignItems: 'flex-end' }}>
          <div style={{ flex: 2, minWidth: 160 }}><select className="input" value={it.project_id || ''} onChange={e => set(i, { project_id: e.target.value || null, layout_id: null, plot_id: null })}>
            <option value="">Project…</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
          <div style={{ flex: 2, minWidth: 140 }}><EntitySelect path={it.project_id ? '/layouts' : null} params={{ project_id: it.project_id }} value={it.layout_id} onChange={v => set(i, { layout_id: v, plot_id: null })} placeholder="Any layout" /></div>
          <div style={{ flex: 1, minWidth: 110 }}><EntitySelect path={it.layout_id ? '/plots' : null} params={{ layout_id: it.layout_id }} value={it.plot_id} onChange={v => set(i, { plot_id: v })} placeholder="Any plot"
            labelOf={p => `${p.site_number} · ${number(p.area_sqft)} sq.ft · ${label(p.status)}`} filter={p => ['AVAILABLE', 'UNDER_FOLLOWUP', 'HOLD'].includes(p.status) || p.id === it.plot_id} /></div>
          <button type="button" className="btn ghost icon" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label="Remove">✕</button>
        </div>
      ))}
      <div><button type="button" className="btn sm" onClick={() => onChange([...value, {}])}>+ Add interest</button></div>
    </div>
  );
}

export function EnquiryFormModal({ initial = {}, onClose, onSaved }) {
  const { me } = useAuth();
  const [v, setV] = useState({ priority: 'MEDIUM', enquiry_date: today(), interests: [], assigned_employee_id: me.employee_id, ...initial,
    interests: (initial.interests || []).map(i => ({ project_id: i.project_id, layout_id: i.layout_id, plot_id: i.plot_id })) });
  const [custLabel, setCustLabel] = useState(initial._customer_label || (initial.customer_name ? `${initial.customer_name} · ${initial.customer_mobile || ''}` : ''));
  const [newCust, setNewCust] = useState(false);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const fields = [
    { name: 'customer_id', label: 'Customer', required: true, full: true, type: 'custom', render: (val, set) => (
      <div className="row" style={{ flexWrap: 'nowrap' }}><div style={{ flex: 1 }}><SearchPicker path="/customers" value={val} display={custLabel} onChange={(id, r) => { set(id); setCustLabel(r ? `${r.name} · ${r.mobile}` : ''); }} placeholder="Search by name or mobile" /></div>
        {!initial.id && <button type="button" className="btn" onClick={() => setNewCust(true)}>New</button>}</div>) },
    { name: 'enquiry_date', label: 'Enquiry date', type: 'date' },
    { name: 'source_id', label: 'Lead source', type: 'entity', path: '/masters/lead-sources' },
    { name: 'priority', label: 'Priority', type: 'select', options: ['LOW', 'MEDIUM', 'HIGH', 'HOT'], required: true },
    { name: 'assigned_employee_id', label: 'Assigned to', type: 'entity', path: '/employees', params: () => ({ status: 'ACTIVE' }) },
    { name: 'broker_id', label: 'Referred by broker', type: 'entity', path: '/brokers', params: () => ({ status: 'ACTIVE' }) },
    { name: 'budget', label: 'Budget (₹)', type: 'number' },
    { name: 'required_area', label: 'Required area (sq.ft)', type: 'number' },
    { name: 'preferred_facing', label: 'Preferred facing', type: 'select', options: FACINGS },
    !initial.id && { name: 'first_followup_at', label: 'First follow-up', type: 'datetime' },
    { name: 'interests', label: 'Interested in', full: true, type: 'custom', render: (val, set) => <InterestsEditor value={val} onChange={set} /> },
    { name: 'remarks', label: 'Requirement / remarks', type: 'textarea' },
  ].filter(Boolean);
  const save = async () => {
    if (!v.customer_id) { setErr({ message: 'Select or create the customer' }); return; }
    setBusy(true); setErr(null);
    try {
      const body = clean({ ...v, interests: (v.interests || []).filter(i => i.project_id || i.layout_id || i.plot_id) });
      delete body._customer_label;
      const r = initial.id ? await api.put(`/enquiries/${initial.id}`, body) : await api.post('/enquiries', body);
      onSaved(r || initial); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <>
      <Modal title={initial.id ? `Edit enquiry ${initial.enquiry_number}` : 'New enquiry'} size="wide" onClose={onClose}
        footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? <Spinner /> : 'Save'}</button></>}>
        <ErrorBox error={err} />
        <FormFields fields={fields} values={v} setValues={setV} />
      </Modal>
      {newCust && <CustomerFormModal onClose={() => setNewCust(false)} onSaved={c => { setV(s => ({ ...s, customer_id: c.id })); setCustLabel(`${c.name} · ${c.mobile}`); }} />}
    </>
  );
}

export function FollowupModal({ enquiry, onClose, onDone }) {
  const [v, setV] = useState({ communication_mode: 'CALL', notes: '', customer_response: '', next_followup_at: null, new_status: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr(null);
    try { await api.post(`/enquiries/${enquiry.id}/followups`, clean(v)); onDone(); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Log follow-up · ${enquiry.customer_name || enquiry.enquiry_number}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? <Spinner /> : 'Save follow-up'}</button></>}>
      <ErrorBox error={err} />
      <FormFields values={v} setValues={setV} fields={[
        { name: 'communication_mode', label: 'Mode', type: 'select', options: COMM_MODES, required: true },
        { name: 'new_status', label: 'Update enquiry status', type: 'select', options: ['CONTACTED', 'INTERESTED', 'SITE_VISIT', 'NEGOTIATION'], placeholder: 'Keep current' },
        { name: 'notes', label: 'Discussion notes', type: 'textarea', required: true },
        { name: 'customer_response', label: 'Customer response', full: true },
        { name: 'next_followup_at', label: 'Next follow-up', type: 'datetime', hint: 'Completing this follow-up closes any pending one; set the next to keep the lead active' },
      ]} />
    </Modal>
  );
}

export default function Enquiries() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [add, setAdd] = useState(false);
  return (
    <>
      <PageHead title="Enquiries" sub="Leads from every source, with owner, priority and next follow-up.">
        {!readOnly && can('enquiries.create') && <button className="btn primary" onClick={() => setAdd(true)}>New enquiry</button>}
      </PageHead>
      <DataTable path="/enquiries" onRow={r => nav(`/enquiries/${r.id}`)} exportName="enquiries" initialFilters={{ status: sp.get('status') || undefined }}
        filters={[
          { name: 'status', type: 'select', label: 'Status', options: ENQUIRY_STATUS.map(s => ({ value: s, label: label(s) })) },
          { name: 'priority', type: 'select', label: 'Priority', options: ['HOT', 'HIGH', 'MEDIUM', 'LOW'].map(s => ({ value: s, label: label(s) })) },
          { name: 'project_id', render: (val, set) => <EntitySelect path="/projects" value={val} onChange={set} placeholder="All projects" /> },
          { name: 'employee_id', render: (val, set) => <EntitySelect path="/employees" value={val} onChange={set} placeholder="All staff" /> },
          { name: 'source_id', render: (val, set) => <EntitySelect path="/masters/lead-sources" value={val} onChange={set} placeholder="All sources" /> },
        ]}
        columns={[
          { header: 'Enquiry', key: 'enquiry_number', sort: 'number' },
          { header: 'Date', sort: 'date', render: r => date(r.enquiry_date) },
          { header: 'Customer', sort: 'customer', render: r => <><strong>{r.customer_name}</strong><div className="small muted">{r.customer_mobile}</div></> },
          { header: 'Interest', hideSm: true, render: r => r.interests || '-' },
          { header: 'Source', key: 'source_name', hideSm: true },
          { header: 'Priority', sort: 'priority', render: r => <Badge value={r.priority} /> },
          { header: 'Status', sort: 'status', render: r => <Badge value={r.status} /> },
          { header: 'Owner', key: 'employee_name' },
          { header: 'Next follow-up', render: r => r.next_followup_at ? <span className={new Date(r.next_followup_at) < new Date() ? 'badge red' : ''}>{dateTime(r.next_followup_at)}</span> : <span className="faint">none</span> },
        ]} />
      {add && <EnquiryFormModal onClose={() => setAdd(false)} onSaved={e => nav(`/enquiries/${e.id}`)} />}
    </>
  );
}

export function EnquiryDetail() {
  const { id } = useParams();
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [tab, setTab] = useState('followups');
  const [modal, setModal] = useState(null);
  const { data: e, error, loading, reload } = useAsync(() => api.get(`/enquiries/${id}`), [id]);
  if (loading && !e) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const closed = ['CONVERTED', 'LOST', 'CLOSED'].includes(e.status);
  const w = !readOnly;
  const firstPlot = e.interests.find(i => i.plot_id);
  const setStatus = async (status, lost_reason) => { await api.put(`/enquiries/${id}`, { ...pickEnquiry(e), status, lost_reason }); toast('Status updated', 'success'); reload(); };
  return (
    <>
      <PageHead crumb={<Link to="/enquiries">Enquiries</Link>} title={<>{e.customer_name} <span className="muted" style={{ fontWeight: 400 }}>· {e.enquiry_number}</span></>}
        sub={<><Badge value={e.status} /> <Badge value={e.priority} /> · <a href={`tel:${e.customer_mobile}`}>{e.customer_mobile}</a>
          {e.customer_whatsapp && <> · <a href={`https://wa.me/91${e.customer_whatsapp}`} target="_blank" rel="noreferrer">WhatsApp</a></>} · <Link to={`/customers/${e.customer_id}`}>Customer profile</Link></>}>
        {w && can('followups.create') && !closed && <button className="btn primary" onClick={() => setModal('followup')}>Log follow-up</button>}
        {w && can('site_visits.create') && !closed && <button className="btn" onClick={() => setModal('visit')}>Schedule visit</button>}
        {w && can('enquiries.edit') && <button className="btn" onClick={() => setModal('edit')}>Edit</button>}
        {w && can('enquiries.edit') && <button className="btn" onClick={() => setModal('assign')}>Assign</button>}
        {w && can('bookings.create') && !closed && <Link className="btn success" to={`/bookings/new?enquiry_id=${id}&customer_id=${e.customer_id}${firstPlot ? `&project_id=${firstPlot.project_id}&layout_id=${firstPlot.layout_id}&plot_id=${firstPlot.plot_id}` : ''}`}>Convert to booking</Link>}
        {w && can('enquiries.edit') && !closed && <button className="btn danger" onClick={() => setModal('lost')}>Mark lost</button>}
        {w && can('enquiries.edit') && closed && e.status !== 'CONVERTED' && <button className="btn" onClick={() => setStatus('CONTACTED')}>Reopen</button>}
      </PageHead>
      <div className="grid g2 mb">
        <div className="card card-pad"><DL items={[
          ['Enquiry date', date(e.enquiry_date)], ['Source', e.source_name], ['Assigned to', e.employee_name], ['Broker', e.broker_name], ['Budget', e.budget ? money0(e.budget) : null],
          ['Required area', e.required_area ? `${number(e.required_area)} sq.ft` : null], ['Preferred facing', label(e.preferred_facing)], ['Lost reason', e.lost_reason], ['Remarks', e.remarks],
        ]} /></div>
        <div className="card card-pad"><h3>Interested in</h3>
          {!e.interests.length ? <p className="muted">No project or plot recorded.</p> : <div className="mt">{e.interests.map(i => (
            <div key={i.id} className="plot-item" onClick={() => i.plot_id && nav(`/plots/${i.plot_id}`)}>
              <span style={{ flex: 1 }}>{i.project_name}{i.layout_name ? ` · ${i.layout_name}` : ''}{i.site_number ? ` · Plot ${i.site_number} (${number(i.area_sqft)} sq.ft)` : ''}</span>
              {i.plot_status && <Badge value={i.plot_status} />}</div>))}</div>}
        </div>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'followups', label: 'Follow-ups', count: e.followups.length }, { key: 'visits', label: 'Site visits', count: e.site_visits.length },
        { key: 'bookings', label: 'Bookings', count: e.bookings.length }, { key: 'history', label: 'Status history' }]} />
      {tab === 'followups' && <div className="card"><SimpleTable rows={e.followups} empty="No follow-ups yet." columns={[
        { header: 'Scheduled', render: r => dateTime(r.scheduled_at) }, { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Mode', render: r => label(r.communication_mode) },
        { header: 'Notes', render: r => <>{r.notes || '-'}{r.customer_response && <div className="small muted">Response: {r.customer_response}</div>}</> },
        { header: 'Done', render: r => dateTime(r.completed_at) }, { header: 'By', key: 'employee_name' },
        { header: '', render: r => r.status === 'PENDING' && w && can('followups.edit') ? <FollowupRowActions f={r} onChange={reload} /> : null }]} /></div>}
      {tab === 'visits' && <div className="card"><SimpleTable rows={e.site_visits} empty="No site visits." columns={[
        { header: 'Visit', key: 'visit_number' }, { header: 'Date', render: r => dateTime(r.visit_date) }, { header: 'Project', key: 'project_name' },
        { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Outcome', render: r => label(r.outcome) }, { header: 'Feedback', key: 'feedback' }]} /></div>}
      {tab === 'bookings' && <div className="card"><SimpleTable rows={e.bookings} onRow={r => nav(`/bookings/${r.id}`)} columns={[
        { header: 'Booking', key: 'booking_number' }, { header: 'Date', render: r => date(r.booking_date) }, { header: 'Value', num: true, render: r => money0(r.final_amount) }, { header: 'Status', render: r => <Badge value={r.status} /> }]} /></div>}
      {tab === 'history' && <div className="card"><SimpleTable rows={e.status_history} columns={[
        { header: 'When', render: r => dateTime(r.changed_at) }, { header: 'From', render: r => r.old_status ? <Badge value={r.old_status} /> : '-' }, { header: 'To', render: r => <Badge value={r.new_status} /> },
        { header: 'Remarks', key: 'remarks' }, { header: 'By', key: 'changed_by_name' }]} /></div>}
      {modal === 'followup' && <FollowupModal enquiry={e} onClose={() => setModal(null)} onDone={() => { toast('Follow-up saved', 'success'); reload(); }} />}
      {modal === 'visit' && <SiteVisitModal initial={{ enquiry_id: id, customer_id: e.customer_id, project_id: e.interests[0]?.project_id, employee_id: e.assigned_employee_id, broker_id: e.broker_id, plot_ids: e.interests.filter(i => i.plot_id).map(i => i.plot_id) }}
        customerLabel={`${e.customer_name} · ${e.customer_mobile}`} onClose={() => setModal(null)} onSaved={() => { toast('Visit scheduled', 'success'); reload(); }} />}
      {modal === 'edit' && <EnquiryFormModal initial={e} onClose={() => setModal(null)} onSaved={() => { toast('Saved', 'success'); reload(); }} />}
      {modal === 'assign' && <AssignModal enquiry={e} onClose={() => setModal(null)} onDone={() => { toast('Reassigned', 'success'); reload(); }} />}
      {modal === 'lost' && <ConfirmModal title="Mark enquiry as lost" tone="danger" confirmLabel="Mark lost" remarks="Lost reason" remarksRequired onClose={() => setModal(null)} onConfirm={r => setStatus('LOST', r)} />}
    </>
  );
}

const pickEnquiry = e => ({
  customer_id: e.customer_id, enquiry_date: e.enquiry_date?.slice(0, 10), source_id: e.source_id, budget: e.budget, preferred_facing: e.preferred_facing, required_area: e.required_area,
  priority: e.priority, assigned_employee_id: e.assigned_employee_id, broker_id: e.broker_id, remarks: e.remarks,
  interests: e.interests.map(i => ({ project_id: i.project_id, layout_id: i.layout_id, plot_id: i.plot_id })),
});

function AssignModal({ enquiry, onClose, onDone }) {
  const [emp, setEmp] = useState(enquiry.assigned_employee_id);
  const [move, setMove] = useState(true);
  const [remarks, setRemarks] = useState('');
  const [err, setErr] = useState(null);
  const go = async () => { setErr(null); try { await api.post(`/enquiries/${enquiry.id}/assign`, { employee_id: emp, remarks, move_pending_followups: move }); onDone(); onClose(); } catch (e) { setErr(e); } };
  return (
    <Modal title="Assign enquiry" size="narrow" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={go}>Assign</button></>}>
      <ErrorBox error={err} />
      <div className="stack">
        <Field label="Employee" required><EntitySelect path="/employees" params={{ status: 'ACTIVE' }} value={emp} onChange={setEmp} /></Field>
        <label className="check"><input type="checkbox" checked={move} onChange={e => setMove(e.target.checked)} /> Move pending follow-ups to the new owner</label>
        <Field label="Remarks"><input className="input" value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

export function FollowupRowActions({ f, onChange }) {
  const toast = useToast();
  const [m, setM] = useState(null);
  const [at, setAt] = useState('');
  return (
    <span className="row nowrap">
      <button className="btn sm" onClick={() => setM('res')}>Reschedule</button>
      <button className="btn sm ghost" onClick={() => setM('cancel')}>Cancel</button>
      {m === 'res' && <ConfirmModal title="Reschedule follow-up" remarks="Reason" confirmLabel="Reschedule" onClose={() => setM(null)}
        onConfirm={async reason => { if (!at) throw new Error('Choose the new date and time'); await api.post(`/followups/${f.id}/reschedule`, { scheduled_at: new Date(at).toISOString(), reason }); toast('Rescheduled', 'success'); onChange(); }}>
        <Field label="New date & time" required><input type="datetime-local" className="input" value={at} onChange={e => setAt(e.target.value)} /></Field>
      </ConfirmModal>}
      {m === 'cancel' && <ConfirmModal title="Cancel follow-up" tone="danger" remarks="Reason" remarksRequired confirmLabel="Cancel follow-up" onClose={() => setM(null)}
        onConfirm={async reason => { await api.post(`/followups/${f.id}/cancel`, { reason }); toast('Follow-up cancelled', 'success'); onChange(); }} />}
    </span>
  );
}
