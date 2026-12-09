import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, download, newIdempotencyKey } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import { EntitySelect, FormModal, SearchPicker } from '../components/Form.jsx';
import { Badge, ConfirmModal, ErrorBox, Field, Loading, Modal, PageHead, SimpleTable, Spinner, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { PAYMENT_MODES, date, dateTime, label, money, money0, today } from '../lib/format.js';

const pdfOpen = (path, toast) => download(path, null, { open: true }).catch(e => toast(e.message, 'error'));

/* ---------------- Receipts ---------------- */
export function ReceiptModal({ customerId, customerLabel, bookingId, suggested, onClose, onDone }) {
  const idem = useRef(newIdempotencyKey());
  const [cust, setCust] = useState(customerId || null);
  const [cl, setCl] = useState(customerLabel || '');
  const [v, setV] = useState({ receipt_date: today(), amount: suggested > 0 ? '' : '', payment_mode: 'UPI', reference_number: '', bank_name: '', instrument_date: '', remarks: '' });
  const [alloc, setAlloc] = useState({});
  const [bookings, setBookings] = useState([]);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!cust) { setBookings([]); return; }
    api.get('/bookings', { customer_id: cust, active: 1, page_size: 100 }).then(d => setBookings((d.data || []).filter(b => b.status !== 'CANCELLATION_PENDING'))).catch(() => setBookings([]));
  }, [cust]);
  useEffect(() => {
    // auto-allocate the amount to the chosen booking (or oldest outstanding first)
    const amt = Number(v.amount) || 0;
    const order = [...bookings].sort((a, b) => (a.id === bookingId ? -1 : b.id === bookingId ? 1 : 0));
    let left = amt; const next = {};
    for (const b of order) { const take = Math.min(left, Math.max(0, Number(b.outstanding))); if (take > 0) { next[b.id] = Math.round(take * 100) / 100; left -= take; } }
    setAlloc(next);
  }, [v.amount, bookings, bookingId]);
  const allocated = Object.values(alloc).reduce((s, x) => s + (Number(x) || 0), 0);
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const body = { ...v, customer_id: cust, amount: Number(v.amount), instrument_date: v.instrument_date || null,
        allocations: Object.entries(alloc).filter(([, a]) => Number(a) > 0).map(([booking_id, amount]) => ({ booking_id, amount: Number(amount) })) };
      const r = await api.post('/receipts', body, { headers: { 'Idempotency-Key': idem.current } });
      onDone(r); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const needsRef = ['CHEQUE', 'NEFT_RTGS', 'IMPS', 'UPI', 'BANK_TRANSFER'].includes(v.payment_mode);
  return (
    <Modal title="Record payment receipt" size="wide" onClose={onClose}
      footer={<><span className="small muted" style={{ marginRight: 'auto' }}>Allocated {money(allocated)} of {money(Number(v.amount) || 0)}{Number(v.amount) > allocated ? ` · ${money(Number(v.amount) - allocated)} kept as advance` : ''}</span>
        <button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !cust || !(Number(v.amount) > 0)} onClick={save}>{busy ? <Spinner /> : 'Post receipt'}</button></>}>
      <ErrorBox error={err} />
      <div className="form-grid">
        <Field label="Customer" required full>{customerId ? <input className="input" value={cl} disabled /> : <SearchPicker path="/customers" value={cust} display={cl} onChange={(id, r) => { setCust(id); setCl(r ? `${r.name} · ${r.mobile}` : ''); }} />}</Field>
        <Field label="Receipt date" required><input type="date" className="input" value={v.receipt_date} onChange={e => setV({ ...v, receipt_date: e.target.value })} /></Field>
        <Field label="Amount (₹)" required hint={suggested > 0 ? `Outstanding on this booking: ${money0(suggested)}` : null}><input type="number" className="input" value={v.amount} onChange={e => setV({ ...v, amount: e.target.value })} autoFocus /></Field>
        <Field label="Payment mode" required><select className="input" value={v.payment_mode} onChange={e => setV({ ...v, payment_mode: e.target.value })}>{PAYMENT_MODES.map(m => <option key={m} value={m}>{label(m)}</option>)}</select></Field>
        <Field label={v.payment_mode === 'CHEQUE' ? 'Cheque number' : 'Reference / UTR'} hint={needsRef ? 'Recommended for reconciliation' : null}><input className="input" value={v.reference_number} onChange={e => setV({ ...v, reference_number: e.target.value })} /></Field>
        {v.payment_mode !== 'CASH' && <Field label="Bank"><input className="input" value={v.bank_name} onChange={e => setV({ ...v, bank_name: e.target.value })} /></Field>}
        {v.payment_mode === 'CHEQUE' && <Field label="Cheque date"><input type="date" className="input" value={v.instrument_date} onChange={e => setV({ ...v, instrument_date: e.target.value })} /></Field>}
        <Field label="Remarks" full><input className="input" value={v.remarks} onChange={e => setV({ ...v, remarks: e.target.value })} /></Field>
      </div>
      {cust && <>
        <h3 className="mt">Allocate to bookings</h3>
        <SimpleTable rows={bookings} empty="This customer has no open bookings. The receipt will be kept as an advance." columns={[
          { header: 'Booking', key: 'booking_number' }, { header: 'Plots', render: b => `${b.project_name} · ${b.plots}` }, { header: 'Value', num: true, render: b => money0(b.final_amount) },
          { header: 'Outstanding', num: true, render: b => money0(b.outstanding) },
          { header: 'Allocate (₹)', render: b => <input type="number" className="input" style={{ width: 130 }} value={alloc[b.id] ?? ''} onChange={e => setAlloc({ ...alloc, [b.id]: e.target.value })} /> },
        ]} />
      </>}
    </Modal>
  );
}

export function Receipts() {
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [m, setM] = useState(null);
  const [key, setKey] = useState(0);
  const bump = () => setKey(k => k + 1);
  return (
    <>
      <PageHead title="Receipts" sub="Posted receipts are never edited. Correct mistakes by reversing and re-posting.">
        {!readOnly && can('receipts.create') && <button className="btn primary" onClick={() => setM({ t: 'new' })}>Record payment</button>}
      </PageHead>
      <DataTable path="/receipts" reloadKey={key} exportName="receipts"
        filters={[{ name: 'payment_mode', type: 'select', label: 'Mode', options: PAYMENT_MODES.map(s => ({ value: s, label: label(s) })) },
          { name: 'status', type: 'select', label: 'Status', options: ['POSTED', 'REVERSED'].map(s => ({ value: s, label: label(s) })) },
          { name: 'from', type: 'date', label: 'From' }, { name: 'to', type: 'date', label: 'To' }]}
        columns={[
          { header: 'Receipt', key: 'receipt_number', sort: 'number' }, { header: 'Date', sort: 'date', render: r => date(r.receipt_date) },
          { header: 'Customer', sort: 'customer', render: r => <Link to={`/customers/${r.customer_id}`}>{r.customer_name}</Link> },
          { header: 'Mode', render: r => <>{label(r.payment_mode)}{r.reference_number && <div className="small muted">{r.reference_number}</div>}</> },
          { header: 'Amount', num: true, sort: 'amount', render: r => money(r.amount) },
          { header: 'Allocated to', hideSm: true, render: r => r.bookings || <span className="badge amber">Advance {money0(r.unallocated)}</span> },
          { header: 'Status', render: r => <Badge value={r.status} /> },
          { header: '', render: r => <span className="row nowrap">
            <button className="btn sm" onClick={() => pdfOpen(`/receipts/${r.id}/pdf`, toast)}>PDF</button>
            {r.status === 'POSTED' && !readOnly && Number(r.unallocated) > 0 && can('receipts.edit', 'receipts.create') && <button className="btn sm" onClick={() => setM({ t: 'alloc', r })}>Allocate</button>}
            {r.status === 'POSTED' && !readOnly && can('receipts.cancel') && <button className="btn sm danger" onClick={() => setM({ t: 'reverse', r })}>Reverse</button>}
          </span> },
        ]} />
      {m?.t === 'new' && <ReceiptModal onClose={() => setM(null)} onDone={r => { toast(`Receipt ${r.receipt_number || ''} posted`, 'success'); bump(); }} />}
      {m?.t === 'reverse' && <ConfirmModal title={`Reverse receipt ${m.r.receipt_number}`} tone="danger" confirmLabel="Reverse" remarks="Reason" remarksRequired
        message="The receipt and its allocations will be reversed. The record stays for audit." onClose={() => setM(null)}
        onConfirm={async reason => { await api.post(`/receipts/${m.r.id}/reverse`, { reason }); toast('Receipt reversed', 'success'); bump(); }} />}
      {m?.t === 'alloc' && <AllocateModal receipt={m.r} onClose={() => setM(null)} onDone={() => { toast('Allocated', 'success'); bump(); }} />}
    </>
  );
}

function AllocateModal({ receipt, onClose, onDone }) {
  const [rows, setRows] = useState([]);
  const [alloc, setAlloc] = useState({});
  const [err, setErr] = useState(null);
  useEffect(() => { api.get('/bookings', { customer_id: receipt.customer_id, active: 1, page_size: 100 }).then(d => setRows(d.data || [])); }, [receipt.customer_id]);
  const go = async () => {
    setErr(null);
    try { await api.post(`/receipts/${receipt.id}/allocations`, { allocations: Object.entries(alloc).filter(([, a]) => Number(a) > 0).map(([booking_id, amount]) => ({ booking_id, amount: Number(amount) })) }); onDone(); onClose(); }
    catch (e) { setErr(e); }
  };
  return (
    <Modal title={`Allocate advance from ${receipt.receipt_number}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={go}>Allocate</button></>}>
      <p className="muted" style={{ marginTop: 0 }}>Unallocated: {money(receipt.unallocated)}</p>
      <ErrorBox error={err} />
      <SimpleTable rows={rows} empty="No open bookings for this customer." columns={[{ header: 'Booking', key: 'booking_number' }, { header: 'Outstanding', num: true, render: b => money0(b.outstanding) },
        { header: 'Allocate', render: b => <input type="number" className="input" style={{ width: 130 }} value={alloc[b.id] ?? ''} onChange={e => setAlloc({ ...alloc, [b.id]: e.target.value })} /> }]} />
    </Modal>
  );
}

/* ---------------- Statement ---------------- */
export function Statement() {
  const { id } = useParams();
  const toast = useToast();
  const { data, error, loading } = useAsync(() => api.get(`/customers/${id}/statement`), [id]);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const c = data.customer;
  return (
    <>
      <PageHead crumb={<><Link to="/customers">Customers</Link> / <Link to={`/customers/${id}`}>{c.name}</Link></>} title="Customer statement" sub={`${c.customer_code} · ${c.mobile}`}>
        <button className="btn" onClick={() => download(`/customers/${id}/statement`, { format: 'xlsx' }).catch(e => toast(e.message, 'error'))}>Excel</button>
        <button className="btn" onClick={() => download(`/customers/${id}/statement`, { format: 'pdf' }, { open: true }).catch(e => toast(e.message, 'error'))}>PDF</button>
      </PageHead>
      <div className="card mb"><SimpleTable rows={data.bookings} empty="No bookings." columns={[{ header: 'Booking', render: b => <Link to={`/bookings/${b.id}`}>{b.booking_number}</Link> },
        { header: 'Value', num: true, render: b => money(b.final_amount) }, { header: 'Collected', num: true, render: b => money(b.collected) }, { header: 'Refunded', num: true, render: b => money(b.refunded) },
        { header: 'Outstanding', num: true, render: b => <strong>{money(b.outstanding)}</strong> }]} /></div>
      {data.unallocated_receipts > 0 && <div className="alert info">Unallocated advance: {money(data.unallocated_receipts)}</div>}
      <div className="card"><SimpleTable rows={data.lines} empty="No transactions." columns={[
        { header: 'Date', render: l => date(l.date) }, { header: 'Type', render: l => label(l.type) }, { header: 'Ref', key: 'ref' }, { header: 'Particulars', key: 'particulars' },
        { header: 'Debit', num: true, render: l => (Number(l.debit) ? money(l.debit) : '') }, { header: 'Credit', num: true, render: l => (Number(l.credit) ? money(l.credit) : '') },
        { header: 'Balance', num: true, render: l => money(l.balance) }]}
        foot={<><td colSpan={6}>Closing balance (receivable)</td><td className="num">{money(data.closing_balance)}</td></>} /></div>
    </>
  );
}

/* ---------------- Refunds ---------------- */
export function RefundModal({ booking, onClose, onDone }) {
  return <FormModal title={`Refund for ${booking.booking_number}`} onClose={onClose} submitLabel="Request refund"
    fields={[{ name: 'refund_date', label: 'Refund date', type: 'date', required: true }, { name: 'amount', label: 'Amount (₹)', type: 'number', required: true, hint: `Net collected: ${money0(booking.balance?.net_collected)}` },
      { name: 'payment_mode', label: 'Mode', type: 'select', options: PAYMENT_MODES }, { name: 'reference_number', label: 'Reference' }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }]}
    initial={{ refund_date: today(), payment_mode: 'NEFT_RTGS' }}
    onSubmit={async v => { await api.post('/refunds', { ...v, customer_id: booking.customer_id, booking_id: booking.id }, { headers: { 'Idempotency-Key': newIdempotencyKey() } }); onDone(); }} />;
}

export function Refunds() {
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [m, setM] = useState(null);
  const [key, setKey] = useState(0);
  const bump = () => setKey(k => k + 1);
  const act = (r, action, body) => api.post(`/refunds/${r.id}/${action}`, body).then(() => { toast(`Refund ${action === 'pay' ? 'paid' : action + 'd'}`, 'success'); bump(); });
  return (
    <>
      <PageHead title="Refunds" sub="Requested → Approved → Paid. Paying a cancellation refund releases the plots." />
      <DataTable path="/refunds" reloadKey={key} exportName="refunds"
        filters={[{ name: 'status', type: 'select', label: 'Status', options: ['REQUESTED', 'APPROVED', 'PAID', 'REJECTED', 'REVERSED'].map(s => ({ value: s, label: label(s) })) },
          { name: 'from', type: 'date', label: 'From' }, { name: 'to', type: 'date', label: 'To' }]}
        onRow={r => r.booking_id && nav(`/bookings/${r.booking_id}`)}
        columns={[
          { header: 'Refund', key: 'refund_number' }, { header: 'Date', render: r => date(r.refund_date) }, { header: 'Customer', key: 'customer_name' },
          { header: 'Booking', render: r => r.booking_number || r.receipt_number || '-' }, { header: 'Amount', num: true, render: r => money(r.amount) },
          { header: 'Reason', key: 'reason', hideSm: true }, { header: 'Status', render: r => <Badge value={r.status} /> },
          { header: '', render: r => readOnly ? null : <span className="row nowrap">
            {r.status === 'REQUESTED' && can('refunds.approve') && <><button className="btn sm success" onClick={() => setM({ t: 'approve', r })}>Approve</button><button className="btn sm danger" onClick={() => setM({ t: 'reject', r })}>Reject</button></>}
            {r.status === 'APPROVED' && can('refunds.edit', 'refunds.approve') && <button className="btn sm primary" onClick={() => setM({ t: 'pay', r })}>Mark paid</button>}
            {r.status === 'PAID' && can('refunds.cancel') && <button className="btn sm danger" onClick={() => setM({ t: 'reverse', r })}>Reverse</button>}
          </span> },
        ]} />
      {m?.t === 'approve' && <ConfirmModal title={`Approve refund ${m.r.refund_number}`} confirmLabel="Approve" remarks="Remarks" message={`Approve refund of ${money(m.r.amount)} to ${m.r.customer_name}? Another user must have requested it.`} onClose={() => setM(null)} onConfirm={remarks => act(m.r, 'approve', { remarks })} />}
      {m?.t === 'reject' && <ConfirmModal title="Reject refund" tone="danger" confirmLabel="Reject" remarks="Reason" remarksRequired onClose={() => setM(null)} onConfirm={remarks => act(m.r, 'reject', { remarks })} />}
      {m?.t === 'reverse' && <ConfirmModal title="Reverse paid refund" tone="danger" confirmLabel="Reverse" remarks="Reason" remarksRequired onClose={() => setM(null)} onConfirm={remarks => act(m.r, 'reverse', { remarks })} />}
      {m?.t === 'pay' && <FormModal title={`Pay refund ${m.r.refund_number}`} submitLabel="Mark paid" onClose={() => setM(null)} initial={{ paid_date: today(), payment_mode: m.r.payment_mode || 'NEFT_RTGS', reference_number: m.r.reference_number }}
        fields={[{ name: 'paid_date', label: 'Paid on', type: 'date' }, { name: 'payment_mode', label: 'Mode', type: 'select', options: PAYMENT_MODES, required: true }, { name: 'reference_number', label: 'Reference / UTR' }]}
        onSubmit={v => act(m.r, 'pay', v)} />}
    </>
  );
}

/* ---------------- Expenses ---------------- */
const expenseFields = [
  { name: 'expense_date', label: 'Date', type: 'date', required: true },
  { name: 'category_id', label: 'Category', type: 'entity', path: '/masters/expense-categories', required: true },
  { name: 'project_id', label: 'Project', type: 'entity', path: '/projects', placeholder: 'General / office' },
  { name: 'payee', label: 'Paid to', required: true },
  { name: 'amount', label: 'Amount (₹)', type: 'number', required: true },
  { name: 'payment_mode', label: 'Mode', type: 'select', options: PAYMENT_MODES },
  { name: 'reference_number', label: 'Reference / bill no.' },
  { name: 'remarks', label: 'Description', type: 'textarea' },
];
export function Expenses() {
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [m, setM] = useState(null);
  const [key, setKey] = useState(0);
  const bump = () => setKey(k => k + 1);
  return (
    <>
      <PageHead title="Expenses" sub="Project and office expenses with approval.">
        {!readOnly && can('expenses.create') && <button className="btn primary" onClick={() => setM({ t: 'edit', r: {} })}>New expense</button>}
      </PageHead>
      <DataTable path="/expenses" reloadKey={key} exportName="expenses"
        filters={[{ name: 'project_id', render: (v, set) => <EntitySelect path="/projects" value={v} onChange={set} placeholder="All projects" /> },
          { name: 'category_id', render: (v, set) => <EntitySelect path="/masters/expense-categories" value={v} onChange={set} placeholder="All categories" /> },
          { name: 'status', type: 'select', label: 'Status', options: ['PENDING', 'APPROVED', 'REJECTED', 'REVERSED'].map(s => ({ value: s, label: label(s) })) },
          { name: 'from', type: 'date', label: 'From' }, { name: 'to', type: 'date', label: 'To' }]}
        columns={[
          { header: 'No.', key: 'expense_number' }, { header: 'Date', sort: 'date', render: r => date(r.expense_date) }, { header: 'Category', sort: 'category', key: 'category_name' },
          { header: 'Project', render: r => r.project_name || <span className="muted">General</span> }, { header: 'Paid to', key: 'payee' },
          { header: 'Amount', num: true, sort: 'amount', render: r => money(r.amount) }, { header: 'Status', render: r => <Badge value={r.status} /> },
          { header: 'By', hideSm: true, render: r => <>{r.created_by_name}{r.approved_by_name && <div className="small muted">✓ {r.approved_by_name}</div>}</> },
          { header: '', render: r => readOnly ? null : <span className="row nowrap">
            {r.status === 'PENDING' && can('expenses.edit') && <button className="btn sm" onClick={() => setM({ t: 'edit', r })}>Edit</button>}
            {r.status === 'PENDING' && can('expenses.approve') && <><button className="btn sm success" onClick={() => setM({ t: 'approve', r })}>Approve</button><button className="btn sm danger" onClick={() => setM({ t: 'reject', r })}>Reject</button></>}
            {r.status === 'APPROVED' && can('expenses.cancel') && <button className="btn sm danger" onClick={() => setM({ t: 'reverse', r })}>Reverse</button>}
          </span> },
        ]} />
      {m?.t === 'edit' && <FormModal title={m.r.id ? `Edit ${m.r.expense_number}` : 'New expense'} fields={expenseFields} initial={m.r.id ? m.r : { expense_date: today(), payment_mode: 'CASH' }} onClose={() => setM(null)}
        onSubmit={async v => { if (m.r.id) await api.put(`/expenses/${m.r.id}`, v); else await api.post('/expenses', v, { headers: { 'Idempotency-Key': newIdempotencyKey() } }); toast('Saved', 'success'); bump(); }} />}
      {['approve', 'reject', 'reverse'].includes(m?.t) && <ConfirmModal title={`${label(m.t)} expense ${m.r.expense_number}`} tone={m.t === 'approve' ? 'success' : 'danger'} confirmLabel={label(m.t)}
        remarks={m.t === 'approve' ? 'Remarks' : 'Reason'} remarksRequired={m.t !== 'approve'} message={`${m.r.payee} · ${money(m.r.amount)}`} onClose={() => setM(null)}
        onConfirm={async remarks => { await api.post(`/expenses/${m.r.id}/${m.t}`, { remarks }); toast(`Expense ${m.t === 'approve' ? 'approved' : m.t + 'ed'}`, 'success'); bump(); }} />}
    </>
  );
}

/* ---------------- Registrations ---------------- */
export function Registrations() {
  const nav = useNavigate();
  const [view, setView] = useState('pending');
  return (
    <>
      <PageHead title="Registrations" sub="Track plots booked but not yet registered, and completed registrations." />
      <Tabs value={view} onChange={setView} tabs={[{ key: 'pending', label: 'Pending' }, { key: 'overdue', label: 'Overdue' }, { key: 'done', label: 'Registered' }]} />
      {view === 'done' ? (
        <DataTable path="/registrations" exportName="registrations" onRow={r => nav(`/bookings/${r.booking_id}`)}
          filters={[{ name: 'project_id', render: (v, set) => <EntitySelect path="/projects" value={v} onChange={set} placeholder="All projects" /> }, { name: 'from', type: 'date', label: 'From' }, { name: 'to', type: 'date', label: 'To' }]}
          columns={[{ header: 'Reg. no.', key: 'registration_number' }, { header: 'Date', render: r => date(r.registration_date) }, { header: 'Booking', key: 'booking_number' },
            { header: 'Customer', key: 'customer_name' }, { header: 'Project / plot', render: r => `${r.project_name} · ${r.layout_name} · ${r.site_number}` }, { header: 'SRO', key: 'sro_name' },
            { header: 'Value', num: true, render: r => money0(r.registration_value) }]} />
      ) : (
        <DataTable path="/registrations" params={{ view }} search={false} exportName={`registrations-${view}`} rowKey="booking_plot_id" onRow={r => nav(`/bookings/${r.booking_id}`)}
          filters={[{ name: 'project_id', render: (v, set) => <EntitySelect path="/projects" value={v} onChange={set} placeholder="All projects" /> }]}
          columns={[{ header: 'Booking', key: 'booking_number' }, { header: 'Booked on', render: r => date(r.booking_date) }, { header: 'Customer', render: r => <>{r.customer_name}<div className="small muted">{r.mobile}</div></> },
            { header: 'Project / plot', render: r => `${r.project_name} · ${r.layout_name} · ${r.site_number}` }, { header: 'Amount', num: true, render: r => money0(r.amount) },
            { header: 'Expected', render: r => r.expected_registration_date ? <span className={r.overdue ? 'badge red' : ''}>{date(r.expected_registration_date)}</span> : '-' },
            { header: 'Status', render: r => <Badge value={r.status} /> }]} />
      )}
    </>
  );
}

export { dateTime };
