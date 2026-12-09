import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import { EntitySelect, FormModal, clearOptionsCache } from '../components/Form.jsx';
import { Badge, ConfirmModal, DL, ErrorBox, Field, Kpi, Loading, Modal, PageHead, SimpleTable, Spinner, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { date, dateTime, label, money0 } from '../lib/format.js';

/* ---------------- Users & roles ---------------- */
export function Users() {
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('users');
  const [m, setM] = useState(null);
  const [key, setKey] = useState(0);
  const roles = useAsync(() => api.get('/roles'), [key]);
  const roleRows = Array.isArray(roles.data) ? roles.data : roles.data?.data || [];
  const bump = () => { setKey(k => k + 1); clearOptionsCache(); };
  const w = !readOnly && can('users.create', 'users.edit');
  const userFields = isNew => [
    { name: 'name', label: 'Name', required: true }, { name: 'email', label: 'Login email', type: 'email', required: true }, { name: 'mobile', label: 'Mobile', type: 'tel' },
    isNew && { name: 'password', label: 'Temporary password', type: 'password', required: true, hint: 'At least 8 characters. Ask the user to change it after first login.' },
    { name: 'role_ids', label: 'Roles', full: true, required: true, type: 'custom', render: (val = [], set) => <div className="row">{roleRows.map(r => (
      <label key={r.id} className="chip check"><input type="checkbox" checked={val.some(x => x.toLowerCase() === r.id.toLowerCase())} onChange={e => set(e.target.checked ? [...val, r.id] : val.filter(x => x.toLowerCase() !== r.id.toLowerCase()))} />{r.role_name} <span className="faint">({label(r.data_scope)})</span></label>))}</div> },
    { name: 'employee_id', label: 'Linked employee', type: 'entity', path: '/employees', hint: 'Needed for "Assigned" data scope' },
    { name: 'broker_id', label: 'Linked broker', type: 'entity', path: '/brokers', hint: 'Needed for the Broker role ("Own" scope)' },
    !isNew && { name: 'status', label: 'Status', type: 'select', options: ['ACTIVE', 'INACTIVE'] },
  ].filter(Boolean);
  return (
    <>
      <PageHead title="Users & roles" sub="Access is controlled per module and action. Data scope limits what a role sees: all records, assigned records, or own (broker) records.">
        {w && tab === 'users' && <button className="btn primary" onClick={() => setM({ t: 'user', r: {} })}>Add user</button>}
        {w && tab === 'roles' && <button className="btn primary" onClick={() => setM({ t: 'role', r: { permissions: [], data_scope: 'ALL' } })}>New role</button>}
      </PageHead>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'users', label: 'Users' }, { key: 'roles', label: 'Roles', count: roleRows.length }]} />
      {tab === 'users' && <DataTable path="/users" reloadKey={key} search={false} columns={[
        { header: 'Name', render: r => <strong>{r.name}</strong> }, { header: 'Email', key: 'email' }, { header: 'Roles', key: 'roles' },
        { header: 'Linked to', hideSm: true, render: r => r.employee_name || r.broker_name || '-' }, { header: 'Last login', hideSm: true, render: r => dateTime(r.last_login_at) },
        { header: 'Status', render: r => <Badge value={r.status} /> },
        { header: '', render: r => w ? <span className="row nowrap"><button className="btn sm" onClick={() => setM({ t: 'user', r })}>Edit</button><button className="btn sm ghost" onClick={() => setM({ t: 'pw', r })}>Reset password</button></span> : null },
      ]} />}
      {tab === 'roles' && <div className="card"><ErrorBox error={roles.error} /><SimpleTable rows={roleRows} onRow={w ? r => setM({ t: 'role', r }) : undefined} columns={[
        { header: 'Role', render: r => <><strong>{r.role_name}</strong>{r.is_system ? <span className="badge" style={{ marginLeft: 6 }}>Template</span> : null}<div className="small muted">{r.description}</div></> },
        { header: 'Data scope', render: r => label(r.data_scope) }, { header: 'Permissions', num: true, render: r => r.permissions.length }, { header: 'Users', key: 'user_count', num: true }]} /></div>}
      {m?.t === 'user' && <FormModal size="wide" title={m.r.id ? `Edit ${m.r.name}` : 'Add user'} fields={userFields(!m.r.id)} initial={m.r.id ? m.r : { role_ids: [] }} onClose={() => setM(null)}
        onSubmit={async v => { if (m.r.id) await api.put(`/users/${m.r.id}`, v); else await api.post('/users', v); toast('Saved', 'success'); bump(); }} />}
      {m?.t === 'pw' && <FormModal title={`Reset password · ${m.r.name}`} fields={[{ name: 'password', label: 'New temporary password', type: 'password', required: true }]} onClose={() => setM(null)}
        onSubmit={async v => { await api.post(`/users/${m.r.id}/reset-password`, v); toast('Password reset. Existing sessions were signed out.', 'success'); }} />}
      {m?.t === 'role' && <RoleModal role={m.r} onClose={() => setM(null)} onDone={() => { toast('Role saved', 'success'); bump(); }} />}
    </>
  );
}

function RoleModal({ role, onClose, onDone }) {
  const cat = useAsync(() => api.get('/permissions/catalogue'), []);
  const [v, setV] = useState({ role_name: role.role_name || '', description: role.description || '', data_scope: role.data_scope || 'ALL', permissions: new Set(role.permissions || []) });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  if (!cat.data) return <Modal title="Role" onClose={onClose}><Loading /></Modal>;
  const { modules, actions } = cat.data;
  const toggle = k => setV(s => { const p = new Set(s.permissions); if (p.has(k)) p.delete(k); else p.add(k); return { ...s, permissions: p }; });
  const row = (m, on) => setV(s => { const p = new Set(s.permissions); actions.forEach(a => (on ? p.add(`${m}.${a}`) : p.delete(`${m}.${a}`))); return { ...s, permissions: p }; });
  const save = async () => {
    setBusy(true); setErr(null);
    try { const body = { ...v, permissions: [...v.permissions] }; if (role.id) await api.put(`/roles/${role.id}`, body); else await api.post('/roles', body); onDone(); onClose(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title={role.id ? `Role · ${role.role_name}` : 'New role'} size="wide" onClose={onClose} footer={<>
      {role.id && !role.is_system && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => setDel(true)}>Delete</button>}
      <button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? <Spinner /> : 'Save role'}</button></>}>
      <ErrorBox error={err} />
      <div className="form-grid">
        <Field label="Role name" required><input className="input" value={v.role_name} onChange={e => setV({ ...v, role_name: e.target.value })} /></Field>
        <Field label="Data scope" hint="Assigned = only records assigned to the user's employee; Own = broker's own records">
          <select className="input" value={v.data_scope} onChange={e => setV({ ...v, data_scope: e.target.value })}>{['ALL', 'ASSIGNED', 'OWN'].map(s => <option key={s} value={s}>{label(s)}</option>)}</select></Field>
        <Field label="Description" full><input className="input" value={v.description} onChange={e => setV({ ...v, description: e.target.value })} /></Field>
      </div>
      <div className="table-wrap mt" style={{ maxHeight: 420, overflowY: 'auto' }}>
        <table className="table matrix"><thead><tr><th>Module</th>{actions.map(a => <th key={a}>{label(a)}</th>)}<th>All</th></tr></thead>
          <tbody>{Object.entries(modules).map(([m, name]) => (
            <tr key={m}><td>{name}</td>{actions.map(a => <td key={a}><input type="checkbox" aria-label={`${name} ${a}`} checked={v.permissions.has(`${m}.${a}`)} onChange={() => toggle(`${m}.${a}`)} /></td>)}
              <td><input type="checkbox" aria-label={`All ${name}`} checked={actions.every(a => v.permissions.has(`${m}.${a}`))} onChange={e => row(m, e.target.checked)} /></td></tr>))}</tbody></table>
      </div>
      {del && <ConfirmModal title="Delete role" tone="danger" confirmLabel="Delete" message="Users must be moved to another role first." onClose={() => setDel(false)}
        onConfirm={async () => { await api.del(`/roles/${role.id}`); onDone(); onClose(); }} />}
    </Modal>
  );
}

/* ---------------- Subscription ---------------- */
export function Subscription() {
  const { can, me, reload: reloadMe } = useAuth();
  const toast = useToast();
  const cur = useAsync(() => api.get('/subscriptions/current'), []);
  const usage = useAsync(() => api.get('/subscriptions/usage'), []);
  const plans = useAsync(() => api.get('/public/plans'), []);
  const inv = useAsync(() => api.get('/subscriptions/invoices'), []);
  const hist = useAsync(() => api.get('/subscriptions/history'), []);
  const [up, setUp] = useState(null);
  const [cancel, setCancel] = useState(false);
  const s = cur.data;
  const u = usage.data;
  const manage = can('subscription.edit', 'subscription.admin');
  return (
    <>
      <PageHead title="Subscription" sub="Plan, limits and billing for this workspace." />
      <ErrorBox error={cur.error} />
      {s && <div className="kpis mb">
        <Kpi label="Plan" value={s.plan_name} sub={s.price > 0 ? `${money0(s.price)} / ${label(s.billing_cycle)}` : 'Free trial'} />
        <Kpi label="Status" value={<Badge value={me.tenant.status} />} sub={s.status === 'TRIAL' ? `Trial ends ${date(s.trial_end)}` : s.period_end ? `Renews ${date(s.period_end)}` : null} />
        {u && ['projects', 'users', 'plots', 'storage_mb'].map(k => (
          <Kpi key={k} label={label(k === 'storage_mb' ? 'storage (MB)' : k)} value={`${Math.round(u.usage[k] * 10) / 10}${u.limits[k] ? ` / ${u.limits[k]}` : ''}`}
            sub={u.limits[k] ? <div className="stackbar" style={{ height: 6, marginTop: 6 }}><span style={{ width: `${Math.min(100, (u.usage[k] / u.limits[k]) * 100)}%`, background: u.usage[k] >= u.limits[k] ? 'var(--red)' : 'var(--brand-2)' }} /></div> : 'Unlimited'} />))}
      </div>}
      <h2 className="mb">Plans</h2>
      <div className="grid g3 mb">{(plans.data || []).filter(p => p.code !== 'TRIAL').map(p => (
        <div key={p.id} className="card card-pad stack">
          <div className="row"><h3 style={{ flex: 1 }}>{p.name}</h3>{s?.plan_code === p.code && <Badge tone="green">Current</Badge>}</div>
          <div style={{ fontSize: 22, fontWeight: 650 }}>{money0(p.price)}<span className="small muted"> / {label(p.billing_cycle)}</span></div>
          <div className="small muted">{p.description}</div>
          <div className="small">{p.max_projects ?? 'Unlimited'} projects · {p.max_users ?? 'Unlimited'} users · {p.max_plots ?? 'Unlimited'} plots · {p.max_storage_mb ? `${p.max_storage_mb} MB` : 'Unlimited storage'}</div>
          {manage && s?.plan_code !== p.code && <button className="btn primary" onClick={() => setUp(p)}>Request {s?.price > 0 && p.price < s.price ? 'change' : 'upgrade'}</button>}
        </div>))}</div>
      <div className="grid g2">
        <div className="card"><div className="card-head"><h2>Invoices</h2></div><SimpleTable rows={inv.data} empty="No invoices yet." columns={[
          { header: 'Invoice', key: 'invoice_number' }, { header: 'Amount', num: true, render: r => money0(r.amount) }, { header: 'Due', render: r => date(r.due_date) },
          { header: 'Paid', render: r => date(r.paid_date) }, { header: 'Status', render: r => <Badge value={r.status === 'DUE' ? 'PENDING' : r.status} /> }]} /></div>
        <div className="card"><div className="card-head"><h2>History</h2>{manage && me.tenant.status !== 'CANCELLED' && <span className="actions"><button className="btn sm danger" onClick={() => setCancel(true)}>Cancel subscription</button></span>}</div>
          <SimpleTable rows={hist.data} columns={[{ header: 'Plan', key: 'plan_name' }, { header: 'Status', render: r => <Badge value={r.status} /> },
            { header: 'Period', render: r => r.status === 'TRIAL' ? `${date(r.trial_start)} – ${date(r.trial_end)}` : `${date(r.period_start)} – ${date(r.period_end)}` }, { header: 'Current', render: r => (r.is_current ? '✓' : '') }]} /></div>
      </div>
      {up && <ConfirmModal title={`Request ${up.name}`} confirmLabel="Send request" remarks="Message (optional)" message={`Our team will confirm payment of ${money0(up.price)} / ${label(up.billing_cycle)} and activate ${up.name}. Your data stays as is.`}
        onClose={() => setUp(null)} onConfirm={async remarks => { const r = await api.post('/subscriptions/upgrade', { plan_id: up.id, remarks }); toast(r.message, 'success'); }} />}
      {cancel && <ConfirmModal title="Cancel subscription" tone="danger" confirmLabel="Cancel subscription" remarks="Reason" remarksRequired
        message="The workspace becomes read-only. Your data is kept and can be exported; contact us to reactivate." onClose={() => setCancel(false)}
        onConfirm={async reason => { await api.post('/subscriptions/cancel', { reason }); await reloadMe(); cur.reload(); }} />}
    </>
  );
}

/* ---------------- Settings ---------------- */
const SETTING_META = [
  { key: 'hold_duration_hours', label: 'Default plot hold (hours)', type: 'number' },
  { key: 'hold_extension_requires_approval', label: 'Hold extension needs approval', type: 'bool' },
  { key: 'refund_requires_approval', label: 'Refunds need approval', type: 'bool' },
  { key: 'expense_requires_approval', label: 'Expenses need approval', type: 'bool' },
  { key: 'number_padding', label: 'Document number digits', type: 'number' },
];
export function Settings() {
  const { can, readOnly, reload: reloadMe } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('company');
  const prof = useAsync(() => api.get('/tenant/profile'), []);
  const st = useAsync(() => api.get('/tenant/settings'), []);
  const [s, setS] = useState(null);
  useEffect(() => { if (st.data) setS(st.data); }, [st.data]);
  const w = !readOnly && can('settings.edit');
  const masterCfg = (path, title) => ({ path, title });
  return (
    <>
      <PageHead title="Settings" sub="Company profile, numbering, approvals and master data." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'company', label: 'Company' }, { key: 'rules', label: 'Rules & numbering' }, { key: 'sources', label: 'Lead sources' },
        { key: 'categories', label: 'Expense categories' }, { key: 'landowners', label: 'Landowners' }]} />
      {tab === 'company' && (prof.data ? <CompanyForm p={prof.data} w={w} onSaved={() => { toast('Saved', 'success'); prof.reload(); reloadMe(); }} /> : <Loading />)}
      {tab === 'rules' && s && <div className="card card-pad">
        <div className="form-grid">
          {SETTING_META.map(m => <Field key={m.key} label={m.label}>{m.type === 'bool'
            ? <label className="check"><input type="checkbox" disabled={!w} checked={String(s[m.key]) === 'true'} onChange={e => setS({ ...s, [m.key]: String(e.target.checked) })} /> Enabled</label>
            : <input type="number" className="input" disabled={!w} value={s[m.key] ?? ''} onChange={e => setS({ ...s, [m.key]: e.target.value })} />}</Field>)}
        </div>
        <h3 className="mt">Document number prefixes</h3>
        <p className="small muted">Numbers are generated per financial year, e.g. BK/2026-27/0001.</p>
        <div className="form-grid">{Object.keys(s).filter(k => k.startsWith('prefix_')).map(k => (
          <Field key={k} label={label(k.replace('prefix_', ''))}><input className="input" disabled={!w} value={s[k] ?? ''} maxLength={10} onChange={e => setS({ ...s, [k]: e.target.value.toUpperCase() })} /></Field>))}</div>
        {w && <button className="btn primary mt" onClick={async () => { try { await api.put('/tenant/settings', s); toast('Settings saved', 'success'); st.reload(); } catch (e) { toast(e.message, 'error'); } }}>Save settings</button>}
      </div>}
      {tab === 'sources' && <MasterList {...masterCfg('/masters/lead-sources', 'Lead source')} w={!readOnly && can('settings.edit', 'enquiries.admin')} />}
      {tab === 'categories' && <MasterList {...masterCfg('/masters/expense-categories', 'Expense category')} w={!readOnly && can('settings.edit', 'expenses.admin')} />}
      {tab === 'landowners' && <Landowners />}
    </>
  );
}

function CompanyForm({ p, w, onSaved }) {
  const [edit, setEdit] = useState(false);
  return (
    <div className="card card-pad">
      <DL items={[['Company', p.company_name], ['Contact', p.contact_person], ['Email', p.email], ['Mobile', p.mobile], ['Address', p.address], ['City', p.city], ['State', p.state],
        ['Pincode', p.pincode], ['GSTIN', p.gstin], ['Timezone', p.timezone], ['Currency', p.currency], ['Financial year starts', p.fy_start_month ? new Date(2000, p.fy_start_month - 1, 1).toLocaleString('en', { month: 'long' }) : null]]} />
      {w && <button className="btn mt" onClick={() => setEdit(true)}>Edit company profile</button>}
      {edit && <FormModal title="Company profile" size="wide" initial={p} onClose={() => setEdit(false)} onSubmit={async v => { await api.put('/tenant/profile', v); onSaved(); }}
        fields={[{ name: 'company_name', label: 'Company name', required: true, full: true }, { name: 'contact_person', label: 'Contact person' }, { name: 'email', label: 'Email', type: 'email', required: true },
          { name: 'mobile', label: 'Mobile', type: 'tel' }, { name: 'gstin', label: 'GSTIN' }, { name: 'address', label: 'Address', type: 'textarea' }, { name: 'city', label: 'City' }, { name: 'state', label: 'State' },
          { name: 'pincode', label: 'Pincode' }, { name: 'fy_start_month', label: 'Financial year start month', type: 'select', options: Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: new Date(2000, i, 1).toLocaleString('en', { month: 'long' }) })) }]} />}
    </div>
  );
}

function MasterList({ path, title, w }) {
  const toast = useToast();
  const [edit, setEdit] = useState(null);
  const { data, reload } = useAsync(() => api.get(path), [path]);
  const rows = Array.isArray(data) ? data : data?.data || [];
  return (
    <div className="card">
      {w && <div className="card-head"><span className="actions"><button className="btn sm primary" onClick={() => setEdit({ is_active: true })}>Add {title.toLowerCase()}</button></span></div>}
      <SimpleTable rows={rows} onRow={w ? r => setEdit(r) : undefined} columns={[{ header: title, key: 'name' }, { header: 'Active', render: r => <Badge value={r.is_active ? 'ACTIVE' : 'INACTIVE'} /> }]} />
      {edit && <FormModal title={edit.id ? `Edit ${title.toLowerCase()}` : `New ${title.toLowerCase()}`} initial={edit} onClose={() => setEdit(null)}
        fields={[{ name: 'name', label: 'Name', required: true }, edit.id && { name: 'is_active', label: 'Active', type: 'checkbox', checkLabel: 'Show in selection lists' }].filter(Boolean)}
        onSubmit={async v => { if (edit.id) await api.put(`${path}/${edit.id}`, v); else await api.post(path, v); clearOptionsCache(); toast('Saved', 'success'); reload(); }} />}
    </div>
  );
}

function Landowners() {
  const { can, readOnly } = useAuth();
  const [edit, setEdit] = useState(null);
  const { data, reload } = useAsync(() => api.get('/landowners'), []);
  const w = !readOnly && can('projects.edit', 'projects.create');
  return (
    <div className="card">
      {w && <div className="card-head"><span className="actions"><button className="btn sm primary" onClick={() => setEdit({})}>Add landowner</button></span></div>}
      <SimpleTable rows={data} empty="No landowners recorded." onRow={w ? r => setEdit(r) : undefined} columns={[{ header: 'Name', key: 'name' }, { header: 'Mobile', key: 'mobile' }, { header: 'PAN', key: 'pan' }, { header: 'Address', key: 'address' }]} />
      {edit && <FormModal title={edit.id ? 'Edit landowner' : 'New landowner'} initial={edit} onClose={() => setEdit(null)}
        fields={[{ name: 'name', label: 'Name', required: true }, { name: 'mobile', label: 'Mobile', type: 'tel' }, { name: 'pan', label: 'PAN' }, { name: 'address', label: 'Address', type: 'textarea' }]}
        onSubmit={async v => { if (edit.id) await api.put(`/landowners/${edit.id}`, v); else await api.post('/landowners', v); reload(); }} />}
    </div>
  );
}

/* ---------------- Audit ---------------- */
export function Audit() {
  const [tab, setTab] = useState('audit');
  const [open, setOpen] = useState(null);
  return (
    <>
      <PageHead title="Audit log" sub="Every create, update, approval, cancellation and reversal is recorded with before/after values." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'audit', label: 'Activity' }, { key: 'logins', label: 'Sign-ins' }]} />
      {tab === 'audit' && <DataTable path="/audit-logs" search={false} pageSize={50} onRow={setOpen}
        filters={[{ name: 'entity_type', type: 'select', label: 'Entity', options: ['project', 'layout', 'plot', 'customer', 'enquiry', 'booking', 'receipt', 'refund', 'expense', 'commission', 'user', 'role', 'settings', 'subscription'].map(x => ({ value: x, label: label(x) })) },
          { name: 'from', type: 'date', label: 'From' }, { name: 'to', type: 'date', label: 'To' }]}
        columns={[{ header: 'When', render: r => dateTime(r.created_at) }, { header: 'User', key: 'user_name' }, { header: 'Action', render: r => <Badge tone="blue">{label(r.action)}</Badge> },
          { header: 'Entity', render: r => label(r.entity_type) }, { header: 'IP', key: 'ip_address', hideSm: true }]} />}
      {tab === 'logins' && <DataTable path="/login-logs" search={false} pageSize={50} columns={[
        { header: 'When', render: r => dateTime(r.login_at) }, { header: 'Email', key: 'email' }, { header: 'Result', render: r => r.success ? <Badge tone="green">Success</Badge> : <Badge tone="red">Failed</Badge> },
        { header: 'IP', key: 'ip_address' }, { header: 'Device', hideSm: true, render: r => <span className="small muted">{(r.user_agent || '').slice(0, 70)}</span> }]} />}
      {open && <Modal title={`${label(open.action)} · ${label(open.entity_type)}`} size="wide" onClose={() => setOpen(null)}>
        <DL items={[['When', dateTime(open.created_at)], ['User', open.user_name], ['Entity id', open.entity_id], ['Request', open.request_id]]} />
        <div className="grid g2 mt">
          <div><h3>Before</h3><pre className="card card-pad small" style={{ overflow: 'auto', maxHeight: 360, whiteSpace: 'pre-wrap' }}>{pretty(open.before_json)}</pre></div>
          <div><h3>After</h3><pre className="card card-pad small" style={{ overflow: 'auto', maxHeight: 360, whiteSpace: 'pre-wrap' }}>{pretty(open.after_json)}</pre></div>
        </div>
      </Modal>}
    </>
  );
}
const pretty = j => { if (!j) return '—'; try { return JSON.stringify(JSON.parse(j), null, 2); } catch { return j; } };

/* ---------------- My profile ---------------- */
export function Profile() {
  const { me } = useAuth();
  const toast = useToast();
  const [v, setV] = useState({ current_password: '', new_password: '', confirm: '' });
  const [err, setErr] = useState(null);
  const save = async e => {
    e.preventDefault(); setErr(null);
    if (v.new_password !== v.confirm) { setErr({ message: 'Passwords do not match' }); return; }
    try { await api.post('/auth/change-password', { current_password: v.current_password, new_password: v.new_password }); toast('Password changed', 'success'); setV({ current_password: '', new_password: '', confirm: '' }); } catch (x) { setErr(x); }
  };
  return (
    <>
      <PageHead title="My profile" />
      <div className="grid g2">
        <div className="card card-pad"><DL items={[['Name', me.user.name], ['Email', me.user.email], ['Mobile', me.user.mobile], ['Roles', (me.roles || []).map(r => r.role_name || r).join(', ')], ['Data scope', label(me.data_scope)], ['Workspace', me.tenant?.company_name]]} /></div>
        <form className="card card-pad stack" onSubmit={save}>
          <h2>Change password</h2>
          <ErrorBox error={err} />
          <Field label="Current password"><input type="password" className="input" autoComplete="current-password" value={v.current_password} onChange={e => setV({ ...v, current_password: e.target.value })} required /></Field>
          <Field label="New password" hint="At least 8 characters with a letter and a number"><input type="password" className="input" autoComplete="new-password" value={v.new_password} onChange={e => setV({ ...v, new_password: e.target.value })} required /></Field>
          <Field label="Confirm new password"><input type="password" className="input" autoComplete="new-password" value={v.confirm} onChange={e => setV({ ...v, confirm: e.target.value })} required /></Field>
          <div><button className="btn primary">Update password</button></div>
        </form>
      </div>
    </>
  );
}

export { EntitySelect };
