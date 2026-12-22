import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DocumentsPanel from '../components/DocumentsPanel.jsx';
import PlotLocation from '../components/PlotLocation.jsx';
import { EntitySelect, FormModal } from '../components/Form.jsx';
import { Badge, ConfirmModal, DL, ErrorBox, Field, Kpi, Loading, Modal, PageHead, SimpleTable, Spinner, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { BASIS_LABEL, PAYMENT_MODES, date, dateTime, label, money, money0, number, today } from '../lib/format.js';
import { ReceiptModal, RefundModal } from './Finance.jsx';

export default function BookingDetail() {
  const { id } = useParams();
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('overview');
  const [m, setM] = useState(null);
  const { data: b, error, loading, reload } = useAsync(() => api.get(`/bookings/${id}`), [id]);
  if (loading && !b) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const bal = b.balance || {};
  const w = !readOnly;
  const live = !['CANCELLED', 'CANCELLATION_PENDING'].includes(b.status);
  const pendingCancel = b.cancellations.find(c => c.status === 'PENDING');
  const unregistered = b.plots.filter(p => p.is_active && !p.registration_id);
  const primary = b.customers[0];
  const pdf = type => download(`/bookings/${id}/pdf`, { type }, { open: true }).catch(e => toast(e.message, 'error'));
  const done = msg => () => { toast(msg, 'success'); reload(); };
  return (
    <>
      <PageHead crumb={<Link to="/bookings">Bookings</Link>} title={<>{b.booking_number} <span className="muted" style={{ fontWeight: 400 }}>· {b.customer_name}</span></>}
        sub={<><Badge value={b.status} /> · {date(b.booking_date)} · {b.project_name} / {b.layout_name}{b.enquiry_number && <> · from enquiry {b.enquiry_number}</>}</>}>
        <button className="btn" onClick={() => pdf('booking')}>Booking form</button>
        <button className="btn" onClick={() => pdf('allotment')}>Allotment letter</button>
        {w && live && can('receipts.create') && <button className="btn primary" onClick={() => setM('receipt')}>Record payment</button>}
        {w && live && can('bookings.edit') && <button className="btn" onClick={() => setM('edit')}>Edit</button>}
        {w && live && can('bookings.edit') && <button className="btn" onClick={() => setM('agreement')}>Agreement</button>}
        {w && live && unregistered.length > 0 && can('registrations.create') && <button className="btn" onClick={() => setM('register')}>Record registration</button>}
        {w && live && can('bookings.cancel') && <button className="btn danger" onClick={() => setM('cancel')}>Request cancellation</button>}
      </PageHead>
      {pendingCancel && <div className="alert warn">
        <strong>Cancellation requested</strong> on {date(pendingCancel.cancellation_date)}: {pendingCancel.reason}. Deduction {money0(pendingCancel.deduction_amount)}, refund {money0(pendingCancel.refund_amount)}, {pendingCancel.release_plots ? 'release plots' : 'keep plots blocked'}.
        {w && can('bookings.approve') && <div className="row mt"><button className="btn sm success" onClick={() => setM('approveCancel')}>Approve</button><button className="btn sm danger" onClick={() => setM('rejectCancel')}>Reject</button></div>}
      </div>}
      {b.status === 'CANCELLED' && b.plots.some(p => p.is_active) && w && can('bookings.approve') &&
        <div className="alert info">Plots are still held by this cancelled booking (refund settlement pending). <button className="btn sm" onClick={() => setM('release')}>Release plots</button></div>}
      <div className="kpis mb">
        <Kpi label="Net value" value={money0(b.final_amount)} sub={b.discount > 0 ? `Gross ${money0(b.gross_amount)} − discount ${money0(b.discount)}` : null} />
        {can('receipts.view') && <>
          <Kpi label="Collected" value={money0(bal.collected)} />
          {Number(bal.refunded) > 0 && <Kpi label="Refunded" value={money0(bal.refunded)} />}
          <Kpi label="Outstanding" value={money0(bal.outstanding)} sub={bal.final_amount ? `${Math.round((Number(bal.net_collected) / Number(bal.final_amount)) * 100)}% received` : null} />
        </>}
        <Kpi label="Plots" value={b.plots.filter(p => p.is_active).length} sub={`${number(b.plots.reduce((s, p) => s + Number(p.agreed_area), 0))} sq.ft`} />
        <Kpi label="Registered" value={`${b.plots.filter(p => p.registration_id).length}/${b.plots.filter(p => p.is_active).length}`} />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Overview' }, can('receipts.view') && { key: 'payments', label: 'Payments', count: b.allocations.length },
        { key: 'registrations', label: 'Registration', count: b.registrations.length }, b.brokers.length && { key: 'commission', label: 'Commission' },
        { key: 'cancellation', label: 'Cancellation', count: b.cancellations.length || undefined }, { key: 'history', label: 'History' }, { key: 'documents', label: 'Documents' }]} />
      {tab === 'overview' && <div className="stack">
        <div className="card"><div className="card-head"><h2>Plots</h2></div>
          <SimpleTable rows={b.plots} columns={[
            { header: 'Plot', render: p => <Link to={`/plots/${p.plot_id}`}>{p.site_number}</Link> }, { header: 'Size', render: p => p.length_ft ? `${number(p.length_ft)} × ${number(p.width_ft)}` : '-' },
            { header: 'Facing', render: p => label(p.facing) }, { header: 'Agreed area', num: true, render: p => number(p.agreed_area) }, { header: 'Rate', num: true, render: p => money(p.rate) },
            { header: 'Amount', num: true, render: p => money(p.amount) }, { header: 'Plot status', render: p => <Badge value={p.plot_status} /> },
            { header: 'Registration', render: p => p.registration_number ? `${p.registration_number} · ${date(p.registration_date)}` : p.is_active ? <span className="badge amber">Pending</span> : `Released ${date(p.released_at)}` },
          ]} foot={<><td colSpan={5}>Gross</td><td className="num">{money(b.gross_amount)}</td><td colSpan={2} /></>} /></div>
        {(() => { const active = b.plots.filter(p => p.is_active); const ids = (active.length ? active : b.plots).map(p => p.plot_id); return <PlotLocation plotIds={ids} />; })()}
        <div className="grid g2">
          <div className="card"><div className="card-head"><h2>Purchasers</h2></div>
            <SimpleTable rows={b.customers} columns={[{ header: 'Name', render: c => <Link to={`/customers/${c.customer_id}`}>{c.name}</Link> }, { header: 'Mobile', key: 'mobile' },
              { header: 'Type', render: c => label(c.purchaser_type) }, { header: 'Share', num: true, render: c => `${Number(c.ownership_share)}%` }]} /></div>
          <div className="card card-pad"><h2>Terms</h2><div className="mt"><DL items={[
            ['Advance', b.terms?.advance_amount ? money0(b.terms.advance_amount) : null], ['Expected registration', date(b.terms?.expected_registration_date)],
            ['Sales executive', b.employee_name], ['Payment terms', b.terms?.payment_terms], ['Remarks', b.remarks],
            ...b.agreements.map(a => ['Agreement', `${a.agreement_number} · ${date(a.agreement_date)}`]),
          ]} /></div></div>
        </div>
      </div>}
      {tab === 'payments' && <div className="stack">
        <div className="card"><div className="card-head"><h2>Receipts allocated</h2></div>
          <SimpleTable rows={b.allocations} empty="No payments yet." columns={[
            { header: 'Receipt', key: 'receipt_number' }, { header: 'Date', render: r => date(r.receipt_date) }, { header: 'Mode', render: r => label(r.payment_mode) },
            { header: 'Amount', num: true, render: r => money(r.allocated_amount) }, { header: 'Status', render: r => <Badge value={r.receipt_status} /> },
            { header: '', render: r => <button className="btn sm" onClick={() => download(`/receipts/${r.receipt_id}/pdf`, null, { open: true }).catch(e => toast(e.message, 'error'))}>PDF</button> }]} /></div>
        <div className="card"><div className="card-head"><h2>Refunds</h2>{w && can('refunds.create') && Number(bal.net_collected) > 0 && <span className="actions"><button className="btn sm" onClick={() => setM('refund')}>New refund</button></span>}</div>
          <SimpleTable rows={b.refunds} empty="No refunds." columns={[{ header: 'Refund', key: 'refund_number' }, { header: 'Date', render: r => date(r.refund_date) },
            { header: 'Amount', num: true, render: r => money(r.amount) }, { header: 'Reason', key: 'reason' }, { header: 'Status', render: r => <Badge value={r.status} /> }]} /></div>
      </div>}
      {tab === 'registrations' && <div className="card"><SimpleTable rows={b.registrations} empty="No plots registered yet." columns={[
        { header: 'Plot', render: r => b.plots.find(p => p.id === r.booking_plot_id)?.site_number || '-' }, { header: 'Reg. number', key: 'registration_number' },
        { header: 'Date', render: r => date(r.registration_date) }, { header: 'SRO', key: 'sro_name' }, { header: 'Deed ref.', key: 'deed_reference' }, { header: 'Value', num: true, render: r => money0(r.registration_value) }]} /></div>}
      {tab === 'commission' && <div className="card"><SimpleTable rows={b.brokers} columns={[
        { header: 'Broker', render: r => <Link to={`/brokers/${r.broker_id}`}>{r.broker_name}</Link> }, { header: 'Basis', render: r => BASIS_LABEL[r.commission_basis] || r.commission_basis },
        { header: 'Rate', num: true, render: r => number(r.commission_rate) }, { header: 'Share', num: true, render: r => `${Number(r.share_percentage)}%` },
        { header: 'Commission', num: true, render: r => money(r.payable_amount ?? r.commission_amount) }, { header: 'Paid', num: true, render: r => money(r.paid) },
        { header: 'Status', render: r => r.payable_status ? <Badge value={r.payable_status} /> : '-' }]} /></div>}
      {tab === 'cancellation' && <div className="card"><SimpleTable rows={b.cancellations} empty="No cancellation requests." columns={[
        { header: 'Requested', render: r => dateTime(r.requested_at) }, { header: 'Date', render: r => date(r.cancellation_date) }, { header: 'Reason', key: 'reason' },
        { header: 'Deduction', num: true, render: r => money(r.deduction_amount) }, { header: 'Refund', num: true, render: r => money(r.refund_amount) },
        { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Decision', key: 'decision_remarks' }]} /></div>}
      {tab === 'history' && <div className="grid g2">
        <div className="card"><div className="card-head"><h2>Status</h2></div><SimpleTable rows={b.status_history} columns={[
          { header: 'When', render: r => dateTime(r.changed_at) }, { header: 'Status', render: r => <>{r.old_status && <><Badge value={r.old_status} /> → </>}<Badge value={r.new_status} /></> },
          { header: 'Remarks', key: 'remarks' }, { header: 'By', key: 'changed_by_name' }]} /></div>
        <div className="card"><div className="card-head"><h2>Price changes</h2></div><SimpleTable rows={b.price_history} empty="No price changes." columns={[
          { header: 'When', render: r => dateTime(r.created_at) }, { header: 'Old', num: true, render: r => money0(r.old_amount) }, { header: 'New', num: true, render: r => money0(r.new_amount) },
          { header: 'Reason', key: 'reason' }, { header: 'Approved by', key: 'approved_by_name' }]} /></div>
      </div>}
      {tab === 'documents' && <div className="card card-pad"><DocumentsPanel entityType="BOOKING" entityId={id} /></div>}

      {m === 'receipt' && <ReceiptModal customerId={b.customer_id} customerLabel={`${b.customer_name} · ${b.customer_mobile}`} bookingId={id} suggested={bal.outstanding} onClose={() => setM(null)} onDone={done('Payment recorded')} />}
      {m === 'refund' && <RefundModal booking={b} onClose={() => setM(null)} onDone={done('Refund requested')} />}
      {m === 'edit' && <EditBookingModal b={b} canPrice={can('bookings.approve')} onClose={() => setM(null)} onDone={done('Booking updated')} />}
      {m === 'agreement' && <FormModal title="Record sale agreement" fields={[{ name: 'agreement_number', label: 'Agreement number', required: true }, { name: 'agreement_date', label: 'Agreement date', type: 'date', required: true }, { name: 'remarks', label: 'Remarks', type: 'textarea' }]}
        initial={{ agreement_date: today() }} onClose={() => setM(null)} onSubmit={async v => { await api.post(`/bookings/${id}/agreement`, v); done('Agreement recorded')(); }} />}
      {m === 'register' && <FormModal title="Record registration" intro={<p className="muted" style={{ marginTop: 0 }}>Register one plot at a time. The booking moves to Registered when all plots are done.</p>}
        fields={[{ name: 'booking_plot_id', label: 'Plot', type: 'select', required: true, options: unregistered.map(p => ({ value: p.id, label: `Plot ${p.site_number}` })) },
          { name: 'registration_number', label: 'Registration / document number', required: true }, { name: 'registration_date', label: 'Registration date', type: 'date', required: true },
          { name: 'sro_name', label: 'Sub-registrar office', required: true }, { name: 'deed_reference', label: 'Deed reference' }, { name: 'registration_value', label: 'Guideline / registration value (₹)', type: 'number' },
          { name: 'remarks', label: 'Remarks', type: 'textarea' }]}
        initial={{ booking_plot_id: unregistered[0]?.id, registration_date: today() }} onClose={() => setM(null)}
        onSubmit={async v => { await api.post('/registrations', { ...v, booking_id: id }); done('Registration recorded')(); }} />}
      {m === 'cancel' && <FormModal title="Request cancellation" submitLabel="Submit request" intro={<div className="alert warn">Cancellation needs approval. On approval a refund is raised for the refund amount, unpaid commission is reversed and plots are released (immediately if there is no refund, otherwise after settlement).</div>}
        fields={[{ name: 'reason', label: 'Reason', type: 'textarea', required: true }, { name: 'cancellation_date', label: 'Cancellation date', type: 'date', required: true },
          { name: 'deduction_amount', label: 'Deduction / forfeiture (₹)', type: 'number', hint: `Collected so far: ${money0(bal.net_collected)}` },
          { name: 'refund_amount', label: 'Refund to customer (₹)', type: 'number' }, { name: 'release_plots', label: 'Release plots', type: 'checkbox', checkLabel: 'Make plots available again' }, { name: 'notes', label: 'Notes', type: 'textarea' }]}
        initial={{ cancellation_date: today(), deduction_amount: 0, refund_amount: Number(bal.net_collected) || 0, release_plots: true }} onClose={() => setM(null)}
        onSubmit={async v => { await api.post(`/bookings/${id}/cancel-request`, v); done('Cancellation requested')(); }} />}
      {m === 'approveCancel' && <ConfirmModal title="Approve cancellation" confirmLabel="Approve" tone="primary" remarks="Remarks" message="This cancels the booking. It cannot be undone." onClose={() => setM(null)}
        onConfirm={async remarks => { await api.post(`/bookings/${id}/approve-cancellation`, { remarks }); done('Cancellation approved')(); }} />}
      {m === 'rejectCancel' && <ConfirmModal title="Reject cancellation" confirmLabel="Reject" tone="danger" remarks="Reason" remarksRequired onClose={() => setM(null)}
        onConfirm={async remarks => { await api.post(`/bookings/${id}/reject-cancellation`, { remarks }); done('Cancellation rejected')(); }} />}
      {m === 'release' && <ConfirmModal title="Release plots" confirmLabel="Release" remarks="Remarks" remarksRequired message="Plots become available for sale again." onClose={() => setM(null)}
        onConfirm={async remarks => { await api.post(`/bookings/${id}/release-plots`, { remarks, override: can('bookings.admin') }); done('Plots released')(); }} />}
    </>
  );
}

function EditBookingModal({ b, canPrice, onClose, onDone }) {
  const [v, setV] = useState({ employee_id: b.employee_id, remarks: b.remarks || '', payment_terms: b.terms?.payment_terms || '', expected_registration_date: b.terms?.expected_registration_date?.slice(0, 10) || '',
    advance_amount: b.terms?.advance_amount ?? '', discount: Number(b.discount), rates: Object.fromEntries(b.plots.filter(p => p.is_active).map(p => [p.id, Number(p.rate)])), price_change_reason: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const changed = Number(v.discount) !== Number(b.discount) || b.plots.some(p => p.is_active && Number(v.rates[p.id]) !== Number(p.rate));
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const body = { employee_id: v.employee_id || null, remarks: v.remarks || null, payment_terms: v.payment_terms || null, expected_registration_date: v.expected_registration_date || null,
        advance_amount: v.advance_amount === '' ? null : Number(v.advance_amount) };
      if (changed) Object.assign(body, { discount: Number(v.discount), plot_rates: Object.entries(v.rates).map(([booking_plot_id, rate]) => ({ booking_plot_id, rate: Number(rate) })), price_change_reason: v.price_change_reason });
      await api.put(`/bookings/${b.id}`, body); onDone(); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Edit ${b.booking_number}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || (changed && !v.price_change_reason)} onClick={save}>{busy ? <Spinner /> : 'Save'}</button></>}>
      <ErrorBox error={err} />
      <div className="form-grid">
        <Field label="Sales executive"><EntitySelect path="/employees" value={v.employee_id} onChange={x => setV({ ...v, employee_id: x })} /></Field>
        <Field label="Expected registration"><input type="date" className="input" value={v.expected_registration_date} onChange={e => setV({ ...v, expected_registration_date: e.target.value })} /></Field>
        <Field label="Advance (₹)"><input type="number" className="input" value={v.advance_amount} onChange={e => setV({ ...v, advance_amount: e.target.value })} /></Field>
        <Field label="Payment terms" full><textarea className="input" value={v.payment_terms} onChange={e => setV({ ...v, payment_terms: e.target.value })} /></Field>
        <Field label="Remarks" full><textarea className="input" value={v.remarks} onChange={e => setV({ ...v, remarks: e.target.value })} /></Field>
      </div>
      {canPrice ? <>
        <h3 className="mt">Price (approval permission)</h3>
        <div className="form-grid mt">
          {b.plots.filter(p => p.is_active).map(p => <Field key={p.id} label={`Plot ${p.site_number} rate (₹/sq.ft)`}><input type="number" className="input" value={v.rates[p.id]} onChange={e => setV({ ...v, rates: { ...v.rates, [p.id]: e.target.value } })} /></Field>)}
          <Field label="Discount (₹)"><input type="number" className="input" value={v.discount} onChange={e => setV({ ...v, discount: e.target.value })} /></Field>
          {changed && <Field label="Reason for price change" required full><input className="input" value={v.price_change_reason} onChange={e => setV({ ...v, price_change_reason: e.target.value })} /></Field>}
        </div>
        {changed && <div className="alert warn mt">Unapproved broker commissions are recalculated. Approved/paid commissions are not changed.</div>}
      </> : <p className="small muted mt">Price changes require approval permission.</p>}
    </Modal>
  );
}

export { PAYMENT_MODES };
