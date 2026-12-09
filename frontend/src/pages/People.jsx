import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, download, newIdempotencyKey } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import DocumentsPanel from '../components/DocumentsPanel.jsx';
import { EntitySelect, FormModal, clearOptionsCache, useOptions } from '../components/Form.jsx';
import { Badge, ConfirmModal, DL, ErrorBox, Kpi, Loading, Modal, PageHead, SimpleTable, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { BASIS, BASIS_LABEL, PAYMENT_MODES, compactMoney, date, label, money, money0, number, today } from '../lib/format.js';

const basisOptions = BASIS.map(b => ({ value: b, label: BASIS_LABEL[b] }));

/* ---------------- Brokers ---------------- */
const brokerFields = [
  { name: 'broker_code', label: 'Broker code', hint: 'Leave blank to auto-number' }, { name: 'name', label: 'Name', required: true },
  { name: 'mobile', label: 'Mobile', type: 'tel' }, { name: 'email', label: 'Email', type: 'email' },
  { name: 'address', label: 'Address', type: 'textarea' }, { name: 'pan', label: 'PAN' },
  { name: 'bank_name', label: 'Bank' }, { name: 'bank_account', label: 'Account number' }, { name: 'ifsc', label: 'IFSC' },
  { name: 'default_basis', label: 'Default commission basis', type: 'select', options: basisOptions },
  { name: 'default_rate', label: 'Default rate', type: 'number', hint: '% for percentage basis, ₹ for fixed basis' },
  { name: 'status', label: 'Status', type: 'select', options: ['ACTIVE', 'INACTIVE'] },
];

export function Brokers() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const [add, setAdd] = useState(false);
  return (
    <>
      <PageHead title="Brokers" sub="Channel partners and their commission terms. Bank and PAN details are masked for users without edit rights.">
        {!readOnly && can('brokers.create') && <button className="btn primary" onClick={() => setAdd(true)}>New broker</button>}
      </PageHead>
      <DataTable path="/brokers" onRow={r => nav(`/brokers/${r.id}`)} exportName="brokers"
        filters={[{ name: 'status', type: 'select', label: 'Status', options: [{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }] }]}
        columns={[{ header: 'Code', key: 'broker_code', sort: 'code' }, { header: 'Name', sort: 'name', render: r => <strong>{r.name}</strong> }, { header: 'Mobile', key: 'mobile' },
          { header: 'Default commission', render: r => r.default_basis ? `${BASIS_LABEL[r.default_basis]} @ ${number(r.default_rate)}` : '-' },
          { header: 'PAN', key: 'pan_masked', hideSm: true }, { header: 'Bank', hideSm: true, render: r => r.bank_name ? `${r.bank_name} ${r.bank_account_masked || ''}` : '-' },
          { header: 'Status', render: r => <Badge value={r.status} /> }]} />
      {add && <FormModal title="New broker" fields={brokerFields} initial={{ status: 'ACTIVE', default_basis: 'PCT_NET' }} onClose={() => setAdd(false)}
        onSubmit={async v => { const b = await api.post('/brokers', v); clearOptionsCache(); nav(`/brokers/${b.id}`); }} />}
    </>
  );
}

export function BrokerDetail() {
  const { id } = useParams();
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('commissions');
  const [m, setM] = useState(null);
  const [key, setKey] = useState(0);
  const { data: b, error, loading, reload } = useAsync(() => api.get(`/brokers/${id}`), [id, key]);
  const st = useAsync(() => api.get(`/brokers/${id}/statement`), [id, key]);
  if (loading && !b) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const s = st.data?.summary || {};
  const bump = () => setKey(k => k + 1);
  return (
    <>
      <PageHead crumb={<Link to="/brokers">Brokers</Link>} title={b.name} sub={<>{b.broker_code} · {b.mobile} · <Badge value={b.status} /></>}>
        <button className="btn" onClick={() => download(`/brokers/${id}/statement`, { format: 'pdf' }, { open: true }).catch(e => toast(e.message, 'error'))}>Statement PDF</button>
        {!readOnly && can('brokers.edit') && <button className="btn" onClick={() => setM('edit')}>Edit</button>}
        {!readOnly && can('commissions.create', 'commissions.edit') && <button className="btn primary" onClick={() => setM('pay')}>Record payment</button>}
      </PageHead>
      <div className="kpis mb">
        <Kpi label="Approved commission" value={compactMoney(s.approved)} /><Kpi label="Pending approval" value={compactMoney(s.pending_approval)} />
        <Kpi label="Paid" value={compactMoney(s.paid)} /><Kpi label="Balance payable" value={compactMoney(s.balance)} />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'commissions', label: 'Commissions' }, { key: 'statement', label: 'Statement' }, { key: 'rules', label: 'Rules', count: b.rules.length }, { key: 'profile', label: 'Profile' }, { key: 'documents', label: 'Documents' }]} />
      {tab === 'commissions' && <CommissionTable params={{ broker_id: id }} reloadKey={key} onChange={bump} />}
      {tab === 'statement' && <div className="card"><SimpleTable rows={st.data?.lines} empty="No transactions." columns={[
        { header: 'Date', render: l => date(l.date) }, { header: 'Type', render: l => label(l.type) }, { header: 'Ref', key: 'ref' }, { header: 'Particulars', key: 'particulars' },
        { header: 'Payable', num: true, render: l => (Number(l.credit) ? money(l.credit) : '') }, { header: 'Paid', num: true, render: l => (Number(l.debit) ? money(l.debit) : '') }, { header: 'Balance', num: true, render: l => money(l.balance) }]} /></div>}
      {tab === 'rules' && <RulesTable brokerId={id} rules={b.rules} onChange={reload} />}
      {tab === 'profile' && <div className="card card-pad"><DL items={[['Mobile', b.mobile], ['Email', b.email], ['Address', b.address], ['PAN', b.pan], ['Bank', b.bank_name], ['Account', b.bank_account], ['IFSC', b.ifsc],
        ['Default basis', BASIS_LABEL[b.default_basis]], ['Default rate', number(b.default_rate)]]} /></div>}
      {tab === 'documents' && <div className="card card-pad"><DocumentsPanel entityType="BROKER" entityId={id} /></div>}
      {m === 'edit' && <FormModal title="Edit broker" fields={brokerFields} initial={b} onClose={() => setM(null)} onSubmit={async v => { await api.put(`/brokers/${id}`, v); clearOptionsCache(); toast('Saved', 'success'); bump(); }} />}
      {m === 'pay' && <PayCommissionModal brokerId={id} onClose={() => setM(null)} onDone={() => { toast('Payment recorded', 'success'); bump(); }} />}
    </>
  );
}

function RulesTable({ brokerId, rules, onChange }) {
  const { can, readOnly } = useAuth();
  const [edit, setEdit] = useState(null);
  const fields = [{ name: 'project_id', label: 'Project', type: 'entity', path: '/projects', placeholder: 'All projects' },
    !brokerId && { name: 'broker_id', label: 'Broker', type: 'entity', path: '/brokers', placeholder: 'All brokers' },
    { name: 'calculation_type', label: 'Basis', type: 'select', options: basisOptions, required: true }, { name: 'rate', label: 'Rate', type: 'number', required: true },
    { name: 'is_active', label: 'Active', type: 'checkbox', checkLabel: 'Rule is active' }].filter(Boolean);
  return (
    <div className="card">
      <div className="card-head"><span className="small muted">Priority: rate entered on the booking → broker + project rule → broker rule → project rule → broker default.</span>
        {!readOnly && can('brokers.edit', 'commissions.edit') && <span className="actions"><button className="btn sm primary" onClick={() => setEdit({ is_active: true, broker_id: brokerId })}>Add rule</button></span>}</div>
      <SimpleTable rows={rules} empty="No rules — the broker default applies." onRow={!readOnly && can('brokers.edit', 'commissions.edit') ? r => setEdit(r) : undefined} columns={[
        { header: 'Project', render: r => r.project_name || 'All projects' }, !brokerId && { header: 'Broker', render: r => r.broker_name || 'All brokers' },
        { header: 'Basis', render: r => BASIS_LABEL[r.calculation_type] }, { header: 'Rate', num: true, render: r => number(r.rate) }, { header: 'Active', render: r => (r.is_active ? <Badge value="ACTIVE" /> : <Badge value="INACTIVE" />) }].filter(Boolean)} />
      {edit && <FormModal title={edit.id ? 'Edit rule' : 'New commission rule'} fields={fields} initial={edit} onClose={() => setEdit(null)}
        onSubmit={async v => { const body = { ...v, broker_id: brokerId || v.broker_id }; if (edit.id) await api.put(`/commission-rules/${edit.id}`, body); else await api.post('/commission-rules', body); onChange(); }} />}
    </div>
  );
}

function PayCommissionModal({ brokerId, payable, onClose, onDone }) {
  const rows = useOptions('/commissions', { broker_id: brokerId, status: undefined });
  const open = rows.filter(r => ['APPROVED', 'PARTIALLY_PAID'].includes(r.status) && Number(r.balance) > 0);
  return <FormModal title="Record commission payment" onClose={onClose} submitLabel="Post payment"
    fields={[{ name: 'commission_payable_id', label: 'Commission (approved)', type: 'select', required: true, options: open.map(r => ({ value: r.id, label: `${r.booking_number} · ${r.customer_name} · balance ${money0(r.balance)}` })) },
      { name: 'amount', label: 'Amount (₹)', type: 'number', required: true }, { name: 'payment_date', label: 'Payment date', type: 'date', required: true },
      { name: 'payment_mode', label: 'Mode', type: 'select', options: PAYMENT_MODES }, { name: 'reference', label: 'Reference / UTR' }, { name: 'remarks', label: 'Remarks', type: 'textarea' }]}
    initial={{ commission_payable_id: payable?.id, amount: payable ? Number(payable.balance) : '', payment_date: today(), payment_mode: 'NEFT_RTGS' }}
    intro={!open.length && !payable ? <div className="alert warn">No approved commission with a balance. Approve commission first.</div> : null}
    onSubmit={async v => { await api.post('/commission-payments', v, { headers: { 'Idempotency-Key': newIdempotencyKey() } }); onDone(); }} />;
}

function CommissionTable({ params, reloadKey, onChange }) {
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [m, setM] = useState(null);
  return (
    <>
      <DataTable path="/commissions" params={params} reloadKey={reloadKey} exportName="commissions"
        filters={[{ name: 'status', type: 'select', label: 'Status', options: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_PAID', 'PAID', 'REVERSED'].map(s => ({ value: s, label: label(s) })) },
          !params?.broker_id && { name: 'broker_id', render: (v, set) => <EntitySelect path="/brokers" value={v} onChange={set} placeholder="All brokers" /> }].filter(Boolean)}
        columns={[
          { header: 'Booking', render: r => <Link to={`/bookings/${r.booking_id}`}>{r.booking_number}</Link> }, { header: 'Date', sort: 'date', render: r => date(r.booking_date) },
          !params?.broker_id && { header: 'Broker', sort: 'broker', key: 'broker_name' }, { header: 'Customer', key: 'customer_name' }, { header: 'Project', key: 'project_name', hideSm: true },
          { header: 'Basis', hideSm: true, render: r => <span className="small">{BASIS_LABEL[r.commission_basis]} @ {number(r.commission_rate)}{Number(r.share_percentage) < 100 ? ` · ${Number(r.share_percentage)}%` : ''}</span> },
          { header: 'Amount', num: true, sort: 'amount', render: r => money(r.amount) }, { header: 'Paid', num: true, render: r => money(r.paid) },
          { header: 'Status', render: r => <>{<Badge value={r.status} />}{['CANCELLED', 'CANCELLATION_PENDING'].includes(r.booking_status) && <div><Badge value={r.booking_status} /></div>}</> },
          { header: '', render: r => readOnly ? null : <span className="row nowrap">
            {['DRAFT', 'PENDING_APPROVAL'].includes(r.status) && can('commissions.approve') && <button className="btn sm success" onClick={() => setM({ t: 'approve', r })}>Approve</button>}
            {['APPROVED', 'PARTIALLY_PAID'].includes(r.status) && can('commissions.create', 'commissions.edit') && <button className="btn sm primary" onClick={() => setM({ t: 'pay', r })}>Pay</button>}
          </span> },
        ].filter(Boolean)} />
      {m?.t === 'approve' && <ConfirmModal title={`Approve commission ${money(m.r.amount)}`} confirmLabel="Approve" remarks="Remarks" message={`${m.r.broker_name} for ${m.r.booking_number}`} onClose={() => setM(null)}
        onConfirm={async remarks => { await api.post(`/commissions/${m.r.id}/approve`, { remarks }); toast('Commission approved', 'success'); onChange(); }} />}
      {m?.t === 'pay' && <PayCommissionModal brokerId={m.r.broker_id} payable={m.r} onClose={() => setM(null)} onDone={() => { toast('Payment recorded', 'success'); onChange(); }} />}
    </>
  );
}

export function Commissions() {
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('payables');
  const [key, setKey] = useState(0);
  const [rev, setRev] = useState(null);
  const rules = useAsync(() => (tab === 'rules' ? api.get('/commission-rules') : Promise.resolve([])), [tab, key]);
  const bump = () => setKey(k => k + 1);
  return (
    <>
      <PageHead title="Commissions" sub="Payables are snapshotted at booking. Approve, then pay — partial payments are supported." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'payables', label: 'Commission payable' }, { key: 'payments', label: 'Payments' }, { key: 'rules', label: 'Rules' }, { key: 'calc', label: 'Calculator' }]} />
      {tab === 'payables' && <CommissionTable reloadKey={key} onChange={bump} />}
      {tab === 'payments' && <DataTable path="/commission-payments" reloadKey={key} exportName="commission-payments" search={false}
        filters={[{ name: 'broker_id', render: (v, set) => <EntitySelect path="/brokers" value={v} onChange={set} placeholder="All brokers" /> }, { name: 'from', type: 'date', label: 'From' }, { name: 'to', type: 'date', label: 'To' }]}
        columns={[{ header: 'No.', key: 'payment_number' }, { header: 'Date', render: r => date(r.payment_date) }, { header: 'Broker', key: 'broker_name' }, { header: 'Booking', key: 'booking_number' },
          { header: 'Mode', render: r => <>{label(r.payment_mode)}<div className="small muted">{r.reference}</div></> }, { header: 'Amount', num: true, render: r => money(r.amount) },
          { header: 'Status', render: r => <Badge value={r.status} /> },
          { header: '', render: r => r.status === 'POSTED' && !readOnly && can('commissions.cancel') ? <button className="btn sm danger" onClick={() => setRev(r)}>Reverse</button> : null }]} />}
      {tab === 'rules' && <RulesTable rules={Array.isArray(rules.data) ? rules.data : []} onChange={bump} />}
      {tab === 'calc' && <Calculator />}
      {rev && <ConfirmModal title={`Reverse payment ${rev.payment_number}`} tone="danger" confirmLabel="Reverse" remarks="Reason" remarksRequired onClose={() => setRev(null)}
        onConfirm={async reason => { await api.post(`/commission-payments/${rev.id}/reverse`, { reason }); toast('Payment reversed', 'success'); bump(); }} />}
    </>
  );
}

function Calculator() {
  const [res, setRes] = useState(null);
  return (
    <div className="grid g2">
      <div className="card card-pad">
        <p className="muted" style={{ marginTop: 0 }}>Preview the commission a broker would earn on a sale, using the configured rules.</p>
        <CalcForm onCalc={setRes} />
      </div>
      <div className="card card-pad">{res ? <DL items={[['Rule source', label(res.source)], ['Basis', BASIS_LABEL[res.basis]], ['Rate', number(res.rate)], ['Base amount', money(res.base_amount)], ['Commission', <strong key="c">{money(res.commission_amount)}</strong>]]} /> : <span className="muted">Result appears here.</span>}</div>
    </div>
  );
}
function CalcForm({ onCalc }) {
  const [v, setV] = useState({ broker_id: '', project_id: '', gross_amount: '', final_amount: '', plot_count: 1, total_area: '' });
  const [err, setErr] = useState(null);
  const go = async () => { setErr(null); try { onCalc(await api.post('/commissions/calculate', { ...v, gross_amount: Number(v.gross_amount), final_amount: Number(v.final_amount || v.gross_amount), total_area: Number(v.total_area) || 0 })); } catch (e) { setErr(e); } };
  return (
    <div className="stack">
      <ErrorBox error={err} />
      <EntitySelect path="/brokers" value={v.broker_id} onChange={x => setV({ ...v, broker_id: x })} placeholder="Broker…" />
      <EntitySelect path="/projects" value={v.project_id} onChange={x => setV({ ...v, project_id: x })} placeholder="Project…" />
      <input className="input" type="number" placeholder="Gross amount ₹" value={v.gross_amount} onChange={e => setV({ ...v, gross_amount: e.target.value })} />
      <input className="input" type="number" placeholder="Net amount after discount ₹" value={v.final_amount} onChange={e => setV({ ...v, final_amount: e.target.value })} />
      <div className="row"><input className="input" style={{ width: 120 }} type="number" placeholder="Plots" value={v.plot_count} onChange={e => setV({ ...v, plot_count: e.target.value })} />
        <input className="input" style={{ width: 160 }} type="number" placeholder="Area sq.ft" value={v.total_area} onChange={e => setV({ ...v, total_area: e.target.value })} /></div>
      <button className="btn primary" disabled={!v.broker_id || !v.project_id || !v.gross_amount} onClick={go}>Calculate</button>
    </div>
  );
}

/* ---------------- Employees ---------------- */
const empFields = [
  { name: 'employee_code', label: 'Employee code', hint: 'Leave blank to auto-number' }, { name: 'name', label: 'Name', required: true },
  { name: 'mobile', label: 'Mobile', type: 'tel' }, { name: 'email', label: 'Email', type: 'email' }, { name: 'designation', label: 'Designation' },
  { name: 'joining_date', label: 'Joining date', type: 'date' }, { name: 'address', label: 'Address', type: 'textarea' },
  { name: 'project_ids', label: 'Assigned projects', full: true, type: 'custom', render: (val, set) => <ProjectChecks value={val || []} onChange={set} /> },
  { name: 'status', label: 'Status', type: 'select', options: ['ACTIVE', 'INACTIVE'] },
];
function ProjectChecks({ value, onChange }) {
  const projects = useOptions('/projects');
  return <div className="row">{projects.map(p => <label key={p.id} className="chip check"><input type="checkbox" checked={value.some(x => x.toLowerCase() === p.id.toLowerCase())}
    onChange={e => onChange(e.target.checked ? [...value, p.id] : value.filter(x => x.toLowerCase() !== p.id.toLowerCase()))} />{p.name}</label>)}{!projects.length && <span className="small muted">No projects yet.</span>}</div>;
}

export function Employees() {
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('list');
  const [m, setM] = useState(null);
  const [key, setKey] = useState(0);
  const inc = useAsync(() => (tab === 'incentives' ? api.get('/incentives') : Promise.resolve([])), [tab, key]);
  const bump = () => setKey(k => k + 1);
  return (
    <>
      <PageHead title="Employees" sub="Sales and office staff. Link an employee to a user login under Users & roles.">
        {!readOnly && can('employees.create') && tab === 'list' && <button className="btn primary" onClick={() => setM({ t: 'edit', r: {} })}>New employee</button>}
        {!readOnly && can('employees.edit') && tab === 'incentives' && <button className="btn primary" onClick={() => setM({ t: 'inc' })}>New incentive</button>}
      </PageHead>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'list', label: 'Employees' }, { key: 'incentives', label: 'Incentives' }]} />
      {tab === 'list' && <DataTable path="/employees" reloadKey={key} exportName="employees" onRow={r => setM({ t: 'perf', r })}
        filters={[{ name: 'status', type: 'select', label: 'Status', options: [{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }] }]}
        columns={[{ header: 'Code', key: 'employee_code', sort: 'code' }, { header: 'Name', sort: 'name', render: r => <strong>{r.name}</strong> }, { header: 'Designation', key: 'designation' },
          { header: 'Mobile', key: 'mobile' }, { header: 'Projects', key: 'projects', hideSm: true }, { header: 'Login', key: 'login_email', hideSm: true },
          { header: 'Joined', hideSm: true, render: r => date(r.joining_date) }, { header: 'Status', render: r => <Badge value={r.status} /> },
          { header: '', render: r => !readOnly && can('employees.edit') ? <button className="btn sm" onClick={() => setM({ t: 'edit', r })}>Edit</button> : null }]} />}
      {tab === 'incentives' && <div className="card"><SimpleTable rows={Array.isArray(inc.data) ? inc.data : []} empty="No incentives recorded." columns={[
        { header: 'Employee', key: 'employee_name' }, { header: 'Booking', key: 'booking_number' }, { header: 'Amount', num: true, render: r => money(r.amount) },
        { header: 'Paid', num: true, render: r => money(r.paid) }, { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Remarks', key: 'remarks' },
        { header: '', render: r => !readOnly && can('employees.edit') && Number(r.paid) < Number(r.amount) ? <button className="btn sm" onClick={() => setM({ t: 'incpay', r })}>Pay</button> : null }]} /></div>}
      {m?.t === 'edit' && <FormModal title={m.r.id ? `Edit ${m.r.name}` : 'New employee'} fields={empFields} initial={m.r.id ? m.r : { status: 'ACTIVE', project_ids: [] }} onClose={() => setM(null)}
        onSubmit={async v => { if (m.r.id) await api.put(`/employees/${m.r.id}`, v); else await api.post('/employees', v); clearOptionsCache(); toast('Saved', 'success'); bump(); }} />}
      {m?.t === 'perf' && <PerformanceModal emp={m.r} onClose={() => setM(null)} />}
      {m?.t === 'inc' && <FormModal title="New incentive" fields={[{ name: 'employee_id', label: 'Employee', type: 'entity', path: '/employees', required: true },
        { name: 'booking_id', label: 'Booking', type: 'entity', path: '/bookings', labelOf: b => `${b.booking_number} · ${b.customer_name}` }, { name: 'amount', label: 'Amount (₹)', type: 'number', required: true }, { name: 'remarks', label: 'Remarks', type: 'textarea' }]}
        onClose={() => setM(null)} onSubmit={async v => { await api.post('/incentives', v); toast('Incentive recorded', 'success'); bump(); }} />}
      {m?.t === 'incpay' && <FormModal title={`Pay incentive · ${m.r.employee_name}`} fields={[{ name: 'amount', label: 'Amount (₹)', type: 'number', required: true }, { name: 'payment_date', label: 'Date', type: 'date', required: true }, { name: 'reference', label: 'Reference' }]}
        initial={{ amount: Number(m.r.amount) - Number(m.r.paid), payment_date: today() }} onClose={() => setM(null)}
        onSubmit={async v => { await api.post(`/incentives/${m.r.id}/payments`, v); toast('Payment recorded', 'success'); bump(); }} />}
    </>
  );
}

function PerformanceModal({ emp, onClose }) {
  const [range, setRange] = useState({ from: '', to: '' });
  const { data, error } = useAsync(() => api.get(`/employees/${emp.id}/performance`, range), [emp.id, range.from, range.to]);
  return (
    <Modal title={`${emp.name} · performance`} onClose={onClose}>
      <div className="row mb"><input type="date" className="input" style={{ width: 160 }} value={range.from} onChange={e => setRange({ ...range, from: e.target.value })} />
        <span className="muted">to</span><input type="date" className="input" style={{ width: 160 }} value={range.to} onChange={e => setRange({ ...range, to: e.target.value })} /></div>
      <ErrorBox error={error} />
      {data && <div className="kpis">
        <Kpi label="Enquiries" value={data.enquiries} /><Kpi label="Follow-ups done" value={data.followups_done} sub={`${data.followups_overdue} overdue now`} />
        <Kpi label="Site visits" value={data.visits} /><Kpi label="Bookings" value={data.bookings} sub={compactMoney(data.sale_value)} /><Kpi label="Registrations" value={data.registrations} />
      </div>}
    </Modal>
  );
}
