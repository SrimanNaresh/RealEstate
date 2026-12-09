import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import DocumentsPanel from '../components/DocumentsPanel.jsx';
import { FormFields, clean } from '../components/Form.jsx';
import { Badge, DL, ErrorBox, Loading, Modal, PageHead, SimpleTable, Spinner, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { date, dateTime, label, money0 } from '../lib/format.js';
import { EnquiryFormModal } from './Enquiries.jsx';

export const customerFields = [
  { name: 'name', label: 'Customer name', required: true },
  { name: 'mobile', label: 'Mobile', type: 'tel', required: true },
  { name: 'alt_mobile', label: 'Alternate mobile', type: 'tel' }, { name: 'whatsapp', label: 'WhatsApp', type: 'tel' },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'customer_type', label: 'Customer type', type: 'select', options: ['INDIVIDUAL', 'JOINT', 'COMPANY', 'NRI', 'INVESTOR'] },
  { name: 'address', label: 'Address', type: 'textarea' },
  { name: 'city', label: 'City' }, { name: 'state', label: 'State' }, { name: 'pincode', label: 'Pincode' },
  { name: 'pan', label: 'PAN', placeholder: 'ABCDE1234F' },
  { name: 'id_proof_type', label: 'ID proof type', type: 'select', options: ['AADHAAR', 'PASSPORT', 'VOTER_ID', 'DRIVING_LICENCE', 'OTHER'] },
  { name: 'id_proof_number', label: 'ID proof number' },
  { name: 'notes', label: 'Notes', type: 'textarea' },
];

/** Create/edit customer with duplicate warning (SCR-020). */
export function CustomerFormModal({ initial = {}, onClose, onSaved }) {
  const [values, setValues] = useState({ customer_type: 'INDIVIDUAL', ...initial });
  const [err, setErr] = useState(null);
  const [dups, setDups] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async confirm => {
    setBusy(true); setErr(null);
    try {
      const body = { ...clean(values), confirm_duplicate: !!confirm };
      const r = initial.id ? await api.put(`/customers/${initial.id}`, body) : await api.post('/customers', body);
      onSaved(initial.id ? { ...initial, ...values } : r); onClose();
    } catch (e) { if (e.code === 'POSSIBLE_DUPLICATE') setDups(e.details); else setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title={initial.id ? 'Edit customer' : 'New customer'} size="wide" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      {dups ? <button className="btn danger" disabled={busy} onClick={() => save(true)}>Save anyway</button> : <button className="btn primary" disabled={busy} onClick={() => save(false)}>{busy ? <Spinner /> : 'Save'}</button>}
    </>}>
      <ErrorBox error={err} />
      {dups && <div className="alert warn"><strong>Possible duplicate.</strong> These customers share the mobile, email or PAN:
        <ul>{dups.map(d => <li key={d.id}><Link to={`/customers/${d.id}`} onClick={onClose}>{d.customer_code} · {d.name}</Link> · {d.mobile} {d.email}</li>)}</ul>
        Use the existing record where possible, or choose “Save anyway”.</div>}
      <FormFields fields={customerFields} values={values} setValues={v => { setDups(null); setValues(v); }} />
    </Modal>
  );
}

export default function Customers() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const [add, setAdd] = useState(false);
  return (
    <>
      <PageHead title="Customers" sub="One customer record, many enquiries and bookings.">
        {!readOnly && can('customers.create') && <button className="btn primary" onClick={() => setAdd(true)}>New customer</button>}
      </PageHead>
      <DataTable path="/customers" onRow={r => nav(`/customers/${r.id}`)} exportName="customers"
        filters={[{ name: 'status', type: 'select', label: 'Status', options: [{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }] }]}
        columns={[
          { header: 'Code', key: 'customer_code', sort: 'code' },
          { header: 'Name', sort: 'name', render: r => <strong>{r.name}</strong> },
          { header: 'Mobile', render: r => <a href={`tel:${r.mobile}`}>{r.mobile}</a> },
          { header: 'Email', key: 'email', hideSm: true }, { header: 'City', key: 'city', sort: 'city', hideSm: true },
          { header: 'Type', render: r => label(r.customer_type), hideSm: true },
          { header: 'Enquiries', key: 'enquiries_count', num: true }, { header: 'Bookings', key: 'bookings_count', num: true },
          { header: 'Status', render: r => <Badge value={r.status} /> },
        ]} />
      {add && <CustomerFormModal onClose={() => setAdd(false)} onSaved={c => nav(`/customers/${c.id}`)} />}
    </>
  );
}

export function CustomerDetail() {
  const { id } = useParams();
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [tab, setTab] = useState('profile');
  const [edit, setEdit] = useState(false);
  const [enq, setEnq] = useState(false);
  const { data: c, error, loading, reload } = useAsync(() => api.get(`/customers/${id}`), [id]);
  const hist = useAsync(() => (tab === 'timeline' ? api.get(`/customers/${id}/history`) : Promise.resolve(null)), [id, tab]);
  const timeline = useMemo(() => (Array.isArray(hist.data) ? hist.data : hist.data?.data || []), [hist.data]);
  if (loading && !c) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const w = !readOnly;
  return (
    <>
      <PageHead crumb={<Link to="/customers">Customers</Link>} title={c.name} sub={<>{c.customer_code} · <a href={`tel:${c.mobile}`}>{c.mobile}</a> {c.whatsapp && <> · <a href={`https://wa.me/91${c.whatsapp}`} target="_blank" rel="noreferrer">WhatsApp</a></>} · <Badge value={c.status} /></>}>
        {w && can('customers.edit') && <button className="btn" onClick={() => setEdit(true)}>Edit</button>}
        {can('receipts.view') && <Link className="btn" to={`/customers/${id}/statement`}>Statement</Link>}
        {w && can('enquiries.create') && <button className="btn" onClick={() => setEnq(true)}>New enquiry</button>}
        {w && can('bookings.create') && <Link className="btn primary" to={`/bookings/new?customer_id=${id}`}>New booking</Link>}
      </PageHead>
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'profile', label: 'Profile' }, { key: 'enquiries', label: 'Enquiries', count: c.enquiries.length }, { key: 'followups', label: 'Follow-ups', count: c.followups.length },
        { key: 'visits', label: 'Site visits', count: c.site_visits.length }, { key: 'bookings', label: 'Bookings', count: c.bookings.length },
        can('receipts.view') && { key: 'payments', label: 'Payments', count: c.receipts.length }, { key: 'registrations', label: 'Registrations', count: c.registrations.length },
        { key: 'documents', label: 'Documents' }, { key: 'timeline', label: 'Timeline' },
      ]} />
      {tab === 'profile' && <div className="card card-pad"><DL items={[
        ['Mobile', c.mobile], ['Alternate', c.alt_mobile], ['WhatsApp', c.whatsapp], ['Email', c.email], ['Type', label(c.customer_type)], ['Address', c.address],
        ['City', c.city], ['State', c.state], ['Pincode', c.pincode], ['PAN', c.pan], ['ID proof', c.id_proof_type ? `${label(c.id_proof_type)} ${c.id_proof_number || ''}` : null], ['Created', dateTime(c.created_at)], ['Notes', c.notes],
      ]} />
        {c.interests.length > 0 && <><h3 className="mt">Interested in</h3><div className="mt">{c.interests.map(i => <span key={i.id} className="chip">{i.project_name}{i.layout_name ? ` · ${i.layout_name}` : ''}{i.site_number ? ` · Plot ${i.site_number}` : ''} {i.plot_status && <Badge value={i.plot_status} />}</span>)}</div></>}
      </div>}
      {tab === 'enquiries' && <div className="card"><SimpleTable rows={c.enquiries} onRow={r => nav(`/enquiries/${r.id}`)} columns={[
        { header: 'Enquiry', key: 'enquiry_number' }, { header: 'Date', render: r => date(r.enquiry_date) }, { header: 'Source', key: 'source_name' },
        { header: 'Priority', render: r => <Badge value={r.priority} /> }, { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Owner', key: 'employee_name' }]} /></div>}
      {tab === 'followups' && <div className="card"><SimpleTable rows={c.followups} columns={[
        { header: 'Scheduled', render: r => dateTime(r.scheduled_at) }, { header: 'Mode', render: r => label(r.communication_mode) }, { header: 'Notes', key: 'notes' },
        { header: 'Response', key: 'customer_response' }, { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'By', key: 'employee_name' }]} /></div>}
      {tab === 'visits' && <div className="card"><SimpleTable rows={c.site_visits} columns={[
        { header: 'Visit', key: 'visit_number' }, { header: 'Date', render: r => dateTime(r.visit_date) }, { header: 'Project', key: 'project_name' },
        { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Outcome', render: r => label(r.outcome) }, { header: 'Feedback', key: 'feedback' }]} /></div>}
      {tab === 'bookings' && <div className="card"><SimpleTable rows={c.bookings} onRow={r => nav(`/bookings/${r.id}`)} columns={[
        { header: 'Booking', key: 'booking_number' }, { header: 'Date', render: r => date(r.booking_date) }, { header: 'Project', render: r => `${r.project_name} · ${r.layout_name}` },
        { header: 'Plots', key: 'plots' }, { header: 'Share', render: r => `${Number(r.ownership_share)}% ${label(r.purchaser_type)}` }, { header: 'Value', num: true, render: r => money0(r.final_amount) },
        { header: 'Status', render: r => <Badge value={r.status} /> }]} /></div>}
      {tab === 'payments' && <div className="card"><SimpleTable rows={c.receipts} columns={[
        { header: 'Receipt', key: 'receipt_number' }, { header: 'Date', render: r => date(r.receipt_date) }, { header: 'Mode', render: r => label(r.payment_mode) },
        { header: 'Reference', key: 'reference_number' }, { header: 'Amount', num: true, render: r => money0(r.amount) }, { header: 'Status', render: r => <Badge value={r.status} /> }]} />
        {c.refunds.length > 0 && <><div className="card-head"><h3>Refunds</h3></div><SimpleTable rows={c.refunds} columns={[
          { header: 'Refund', key: 'refund_number' }, { header: 'Date', render: r => date(r.refund_date) }, { header: 'Amount', num: true, render: r => money0(r.amount) }, { header: 'Status', render: r => <Badge value={r.status} /> }]} /></>}</div>}
      {tab === 'registrations' && <div className="card"><SimpleTable rows={c.registrations} columns={[
        { header: 'Reg. no.', key: 'registration_number' }, { header: 'Date', render: r => date(r.registration_date) }, { header: 'Booking', key: 'booking_number' },
        { header: 'Plot', key: 'site_number' }, { header: 'SRO', key: 'sro_name' }]} /></div>}
      {tab === 'documents' && <div className="card card-pad"><DocumentsPanel entityType="CUSTOMER" entityId={id} /></div>}
      {tab === 'timeline' && <div className="card card-pad">
        <ErrorBox error={hist.error} />
        {!timeline.length ? <div className="muted">No activity yet.</div> : <ul className="timeline">{timeline.map((t, i) => (
          <li key={i}><div className="small muted">{dateTime(t.at)} · {label(t.type)}</div><div><strong>{t.title}</strong></div>{t.detail && <div className="small muted">{t.detail}</div>}</li>))}</ul>}
      </div>}
      {edit && <CustomerFormModal initial={c} onClose={() => setEdit(false)} onSaved={() => { toast('Saved', 'success'); reload(); }} />}
      {enq && <EnquiryFormModal initial={{ customer_id: id, _customer_label: `${c.name} · ${c.mobile}` }} onClose={() => setEnq(false)} onSaved={e => nav(`/enquiries/${e.id}`)} />}
    </>
  );
}
