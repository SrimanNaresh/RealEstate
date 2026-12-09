import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { FormModal } from '../components/Form.jsx';
import { Badge, DL, ErrorBox, Kpi, Loading, Modal, PageHead, SimpleTable, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { compactMoney, date, dateTime, label, money0 } from '../lib/format.js';

export default function SaasAdmin() {
  const { me } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('tenants');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const [plan, setPlan] = useState(null);
  const metrics = useAsync(() => api.get('/admin/metrics'), []);
  const tenants = useAsync(() => api.get('/admin/tenants', { q: q || undefined }), [q]);
  const plans = useAsync(() => api.get('/admin/plans'), []);
  const subs = useAsync(() => (tab === 'subscriptions' ? api.get('/admin/subscriptions') : Promise.resolve([])), [tab]);
  const settings = useAsync(() => api.get('/admin/settings'), []);
  if (!me.user.is_super_admin) return <div className="empty">Platform administrators only.</div>;
  const m = metrics.data || {};
  return (
    <>
      <PageHead title="SaaS administration" sub="Promoter workspaces, plans, subscriptions and platform settings." />
      <ErrorBox error={metrics.error} />
      <div className="kpis mb">
        <Kpi label="Workspaces" value={m.tenants} sub={`${m.trial || 0} trial · ${m.active || 0} active`} /><Kpi label="Expired / suspended" value={(m.expired || 0) + (m.suspended || 0)} />
        <Kpi label="Users" value={m.users} /><Kpi label="Projects" value={m.projects} /><Kpi label="Plots" value={m.plots} /><Kpi label="Bookings" value={m.bookings} />
        <Kpi label="Active plan value" value={compactMoney(m.mrr)} /><Kpi label="Upgrade requests" value={m.pending_upgrades} />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'tenants', label: 'Workspaces' }, { key: 'plans', label: 'Plans' }, { key: 'subscriptions', label: 'Subscriptions' }, { key: 'settings', label: 'Platform settings' }]} />
      {tab === 'tenants' && <div className="card">
        <div className="filters"><input className="input search" placeholder="Search company or email…" value={q} onChange={e => setQ(e.target.value)} /></div>
        <SimpleTable rows={tenants.data} onRow={r => setOpen(r.id)} columns={[
          { header: 'Company', render: r => <><strong>{r.company_name}</strong><div className="small muted">{r.contact_person} · {r.email}</div></> },
          { header: 'Plan', key: 'plan_name' }, { header: 'Status', render: r => <Badge value={r.status} /> },
          { header: 'Ends', render: r => date(r.status === 'TRIAL' ? r.trial_end : r.period_end) }, { header: 'Users', key: 'users', num: true }, { header: 'Projects', key: 'projects', num: true },
          { header: 'Plots', key: 'plots', num: true }, { header: 'Created', render: r => date(r.created_at) }]} /></div>}
      {tab === 'plans' && <div className="card">
        <div className="card-head"><span className="actions"><button className="btn sm primary" onClick={() => setPlan({ billing_cycle: 'MONTHLY', is_public: true, is_active: true, price: 0 })}>New plan</button></span></div>
        <SimpleTable rows={plans.data} onRow={setPlan} columns={[{ header: 'Code', key: 'code' }, { header: 'Plan', key: 'name' }, { header: 'Price', num: true, render: r => `${money0(r.price)} / ${label(r.billing_cycle)}` },
          { header: 'Limits', render: r => `${r.max_projects ?? '∞'} proj · ${r.max_users ?? '∞'} users · ${r.max_plots ?? '∞'} plots · ${r.max_storage_mb ?? '∞'} MB` },
          { header: 'Public', render: r => (r.is_public ? 'Yes' : 'No') }, { header: 'Active', render: r => <Badge value={r.is_active ? 'ACTIVE' : 'INACTIVE'} /> }]} /></div>}
      {tab === 'subscriptions' && <div className="card"><SimpleTable rows={subs.data} columns={[{ header: 'Company', key: 'company_name' }, { header: 'Plan', key: 'plan_name' },
        { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Start', render: r => date(r.period_start || r.trial_start) }, { header: 'End', render: r => date(r.period_end || r.trial_end) },
        { header: 'Current', render: r => (r.is_current ? '✓' : '') }, { header: 'Created', render: r => dateTime(r.created_at) }]} /></div>}
      {tab === 'settings' && settings.data && <div className="card card-pad"><DL items={Object.entries(settings.data).map(([k, v]) => [label(k), v])} />
        <button className="btn mt" onClick={() => setPlan({ _settings: true, trial_days: Number(settings.data.trial_days) || 14 })}>Edit trial length</button></div>}
      {open && <TenantModal id={open} plans={plans.data || []} onClose={() => setOpen(null)} onChange={() => { tenants.reload(); metrics.reload(); }} />}
      {plan && !plan._settings && <FormModal title={plan.id ? `Edit plan ${plan.code}` : 'New plan'} initial={plan} onClose={() => setPlan(null)}
        fields={[{ name: 'code', label: 'Code', required: true }, { name: 'name', label: 'Name', required: true }, { name: 'price', label: 'Price (₹)', type: 'number', required: true },
          { name: 'billing_cycle', label: 'Billing cycle', type: 'select', options: ['MONTHLY', 'QUARTERLY', 'YEARLY'], required: true },
          { name: 'max_projects', label: 'Max projects', type: 'number', hint: 'Blank = unlimited' }, { name: 'max_users', label: 'Max users', type: 'number' }, { name: 'max_plots', label: 'Max plots', type: 'number' },
          { name: 'max_storage_mb', label: 'Max storage (MB)', type: 'number' }, { name: 'sort_order', label: 'Sort order', type: 'number' },
          { name: 'is_public', label: 'Public', type: 'checkbox', checkLabel: 'Show on pricing / registration' }, { name: 'is_active', label: 'Active', type: 'checkbox', checkLabel: 'Available' },
          { name: 'description', label: 'Description', type: 'textarea' }]}
        onSubmit={async v => { if (plan.id) await api.put(`/admin/plans/${plan.id}`, v); else await api.post('/admin/plans', v); toast('Plan saved', 'success'); plans.reload(); }} />}
      {plan?._settings && <FormModal title="Platform settings" initial={plan} onClose={() => setPlan(null)} fields={[{ name: 'trial_days', label: 'Trial length (days)', type: 'number', required: true }]}
        onSubmit={async v => { await api.put('/admin/settings', { trial_days: v.trial_days }); toast('Saved', 'success'); settings.reload(); }} />}
    </>
  );
}

function TenantModal({ id, plans, onClose, onChange }) {
  const toast = useToast();
  const { data, error, loading, reload } = useAsync(() => api.get(`/admin/tenants/${id}`), [id]);
  const [act, setAct] = useState(null);
  const done = msg => { toast(msg, 'success'); reload(); onChange(); };
  return (
    <Modal title={data?.tenant?.company_name || 'Workspace'} size="wide" onClose={onClose}>
      {loading && !data ? <Loading /> : error ? <ErrorBox error={error} /> : <>
        <div className="row mb">
          <Badge value={data.tenant.status} />
          <span style={{ flex: 1 }} />
          <button className="btn sm primary" onClick={() => setAct('activate')}>Activate plan</button>
          <button className="btn sm" onClick={() => setAct('status')}>Change status</button>
        </div>
        <DL items={[['Contact', data.tenant.contact_person], ['Email', data.tenant.email], ['Mobile', data.tenant.mobile], ['City', data.tenant.city], ['Created', dateTime(data.tenant.created_at)]]} />
        {data.upgrade_requests.length > 0 && <><h3 className="mt">Upgrade requests</h3><SimpleTable rows={data.upgrade_requests} columns={[{ header: 'When', render: r => dateTime(r.created_at) },
          { header: 'Request', render: r => <span className="small">{r.message || r.payload || r.subject}</span> }, { header: 'Status', render: r => <Badge value={r.status === 'QUEUED' ? 'PENDING' : r.status} /> }]} /></>}
        <h3 className="mt">Subscriptions</h3>
        <SimpleTable rows={data.subscriptions} columns={[{ header: 'Plan', key: 'plan_name' }, { header: 'Status', render: r => <Badge value={r.status} /> },
          { header: 'Period', render: r => r.status === 'TRIAL' ? `${date(r.trial_start)} – ${date(r.trial_end)}` : `${date(r.period_start)} – ${date(r.period_end)}` }, { header: 'Current', render: r => (r.is_current ? '✓' : '') }]} />
        <h3 className="mt">Users</h3>
        <SimpleTable rows={data.users} columns={[{ header: 'Name', key: 'name' }, { header: 'Email', key: 'email' }, { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Last login', render: r => dateTime(r.last_login_at) }]} />
      </>}
      {act === 'activate' && <FormModal title="Activate subscription" submitLabel="Activate" intro={<p className="muted" style={{ marginTop: 0 }}>Records the payment, raises a paid invoice and starts the plan period.</p>} onClose={() => setAct(null)}
        fields={[{ name: 'plan_id', label: 'Plan', type: 'select', required: true, options: plans.filter(p => p.code !== 'TRIAL').map(p => ({ value: p.id, label: `${p.name} · ${money0(p.price)}/${label(p.billing_cycle)}` })) },
          { name: 'months', label: 'Months', type: 'number', required: true }, { name: 'amount', label: 'Amount received (₹)', type: 'number' }, { name: 'remarks', label: 'Remarks / payment ref.', type: 'textarea' }]}
        initial={{ months: 12 }} onSubmit={async v => { await api.post(`/admin/tenants/${id}/activate`, v); done('Subscription activated'); }} />}
      {act === 'status' && <FormModal title="Change workspace status" onClose={() => setAct(null)} initial={{ status: data.tenant.status }}
        fields={[{ name: 'status', label: 'Status', type: 'select', required: true, options: ['TRIAL', 'ACTIVE', 'EXPIRED', 'SUSPENDED', 'CANCELLED'] }, { name: 'remarks', label: 'Remarks', type: 'textarea' }]}
        onSubmit={async v => { await api.patch(`/admin/tenants/${id}/status`, v); done('Status updated'); }} />}
    </Modal>
  );
}
