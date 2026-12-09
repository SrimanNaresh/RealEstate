import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { EntitySelect } from '../components/Form.jsx';
import { Badge, ErrorBox, Kpi, Loading, PageHead, SimpleTable, useAsync } from '../components/ui.jsx';
import { PLOT_COLORS, compactMoney, date, dateTime, label, money0 } from '../lib/format.js';

function Bars({ rows, valueKey, fmt = v => v }) {
  if (!rows?.length) return <div className="empty small">No data for the last 12 months.</div>;
  const max = Math.max(...rows.map(r => Number(r[valueKey]) || 0), 1);
  return (
    <div className="bar-chart" role="img" aria-label="Monthly trend">
      {rows.map(r => (
        <div className="bar" key={r.month} title={`${r.month}: ${fmt(r[valueKey])}`}>
          <small>{fmt(r[valueKey])}</small>
          <i style={{ height: `${(Number(r[valueKey]) / max) * 110}px` }} />
          <small>{r.month.slice(2)}</small>
        </div>
      ))}
    </div>
  );
}

export default function Dashboard() {
  const { me, can } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ project_id: '', from: '', to: '' });
  const { data: d, error, loading, reload } = useAsync(() => api.get('/dashboard/summary', f), [JSON.stringify(f)]);
  const k = d?.kpis || {};
  const fin = d?.finance;
  const plotTotal = (d?.plot_status || []).reduce((s, x) => s + x.count, 0);

  return (
    <>
      <PageHead title={`Welcome, ${me.user.name?.split(' ')[0] || ''}`} sub="Live view computed from your transactions.">
        <EntitySelect path="/projects" value={f.project_id} onChange={v => setF({ ...f, project_id: v || '' })} placeholder="All projects" />
        <input type="date" className="input" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} aria-label="From date" />
        <input type="date" className="input" value={f.to} onChange={e => setF({ ...f, to: e.target.value })} aria-label="To date" />
      </PageHead>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !d ? <Loading /> : d && (
        <div className="stack">
          <div className="kpis">
            <Kpi label="Active projects" value={k.projects} sub={`${k.layouts} layouts`} onClick={() => nav('/projects')} />
            <Kpi label="Total plots" value={k.plots} sub={`${(d.plot_status.find(x => x.status === 'AVAILABLE') || {}).count || 0} available`} onClick={() => nav('/plots')} />
            <Kpi label="Enquiries" value={k.enquiries} sub={`${k.open_enquiries} open`} onClick={() => nav('/enquiries')} />
            <Kpi label="Follow-ups today" value={k.followups_today} sub={`${k.followups_overdue} overdue`} onClick={() => nav('/followups')} />
            <Kpi label="Site visits" value={k.visits_scheduled} sub={`${k.visits_completed} completed in period`} onClick={() => nav('/site-visits')} />
            <Kpi label="Bookings" value={k.bookings} sub={compactMoney(k.booking_value)} onClick={() => nav('/bookings')} />
            <Kpi label="Registration pending" value={k.registration_pending} onClick={() => nav('/registrations')} />
            {k.cancellations_pending > 0 && <Kpi label="Cancellations pending" value={k.cancellations_pending} onClick={() => nav('/bookings?status=CANCELLATION_PENDING')} />}
          </div>
          {fin && (
            <div className="kpis">
              <Kpi label="Collections (net)" value={compactMoney(fin.collections)} sub={`Refunds paid ${compactMoney(fin.refunds_paid)}`} onClick={() => nav('/receipts')} />
              <Kpi label="Outstanding" value={compactMoney(fin.outstanding)} onClick={() => nav('/reports?r=outstanding')} />
              <Kpi label="Commission payable" value={compactMoney(fin.commission_payable)} sub={`${compactMoney(fin.commission_pending_approval)} awaiting approval`} onClick={() => nav('/commissions')} />
              <Kpi label="Expenses" value={compactMoney(fin.expenses)} sub={`${fin.expenses_pending_approval} pending approval`} onClick={() => nav('/expenses')} />
              {fin.refunds_pending_approval > 0 && <Kpi label="Refunds to approve" value={fin.refunds_pending_approval} onClick={() => nav('/refunds')} />}
            </div>
          )}
          <div className="grid g2">
            <div className="card">
              <div className="card-head"><h2>Plot status</h2><span className="actions"><Link to="/plots">View plots</Link></span></div>
              <div className="card-pad">
                {plotTotal === 0 ? <div className="empty small">No plots yet. Create a project and layout to begin.</div> : <>
                  <div className="stackbar">{d.plot_status.map(s => <span key={s.status} title={`${label(s.status)}: ${s.count}`} style={{ width: `${(s.count / plotTotal) * 100}%`, background: PLOT_COLORS[s.status] }} />)}</div>
                  <div className="legend mt">{d.plot_status.map(s => <span key={s.status}><i style={{ background: PLOT_COLORS[s.status] }} />{label(s.status)} <strong>{s.count}</strong></span>)}</div>
                </>}
              </div>
            </div>
            <div className="card">
              <div className="card-head"><h2>Enquiry pipeline</h2><span className="actions"><Link to="/enquiries">View enquiries</Link></span></div>
              <div className="card-pad">
                {!d.pipeline.length ? <div className="empty small">No enquiries in this period.</div> :
                  <div className="row">{d.pipeline.map(p => <span key={p.status} className="chip"><Badge value={p.status} /> <strong>{p.count}</strong></span>)}</div>}
              </div>
            </div>
            <div className="card">
              <div className="card-head"><h2>Bookings – last 12 months</h2></div>
              <div className="card-pad"><Bars rows={d.trend} valueKey="bookings" /></div>
            </div>
            {fin && <div className="card">
              <div className="card-head"><h2>Collections – last 12 months</h2></div>
              <div className="card-pad"><Bars rows={d.collection_trend} valueKey="amount" fmt={compactMoney} /></div>
            </div>}
          </div>
          <div className="grid g2">
            <div className="card">
              <div className="card-head"><h2>Follow-ups due &amp; overdue</h2><span className="actions"><Link to="/followups">All follow-ups</Link></span></div>
              <SimpleTable rows={d.panels.followups} empty="No follow-ups due. 🎉" onRow={r => nav(`/enquiries/${r.enquiry_id}`)} columns={[
                { header: 'When', render: r => <span className={new Date(r.scheduled_at) < new Date(new Date().toDateString()) ? 'badge red' : ''}>{dateTime(r.scheduled_at)}</span> },
                { header: 'Customer', render: r => <>{r.customer_name}<div className="small muted">{r.mobile}</div></> },
                { header: 'Priority', render: r => <Badge value={r.priority} /> },
                { header: 'Owner', key: 'employee_name' },
              ]} />
            </div>
            <div className="card">
              <div className="card-head"><h2>Upcoming site visits</h2><span className="actions"><Link to="/site-visits">All visits</Link></span></div>
              <SimpleTable rows={d.panels.visits} empty="No visits scheduled." columns={[
                { header: 'Date', render: r => dateTime(r.visit_date) }, { header: 'Customer', key: 'customer_name' }, { header: 'Project', key: 'project_name' }, { header: 'Staff', key: 'employee_name' },
              ]} />
            </div>
            <div className="card">
              <div className="card-head"><h2>Pending registrations</h2><span className="actions"><Link to="/registrations">Registrations</Link></span></div>
              <SimpleTable rows={d.panels.pending_registrations} empty="Nothing pending." onRow={r => nav(`/bookings/${r.id}`)} columns={[
                { header: 'Booking', key: 'booking_number' }, { header: 'Customer', key: 'customer_name' }, { header: 'Plot', key: 'site_number' },
                { header: 'Expected', render: r => r.expected_registration_date ? <span className={new Date(r.expected_registration_date) < new Date() ? 'badge red' : ''}>{date(r.expected_registration_date)}</span> : '-' },
              ]} />
            </div>
            {fin && <div className="card">
              <div className="card-head"><h2>Collection reminders</h2><span className="actions">{can('reports.view') && <Link to="/reports?r=outstanding">Outstanding report</Link>}</span></div>
              <SimpleTable rows={d.panels.collection_reminders} empty="No outstanding balances." onRow={r => nav(`/bookings/${r.id}`)} columns={[
                { header: 'Booking', key: 'booking_number' }, { header: 'Customer', render: r => <>{r.customer_name}<div className="small muted">{r.mobile}</div></> },
                { header: 'Outstanding', num: true, render: r => money0(r.outstanding) },
              ]} />
            </div>}
          </div>
          {d.panels.workload?.length > 0 && (
            <div className="card">
              <div className="card-head"><h2>Team workload</h2></div>
              <SimpleTable rows={d.panels.workload} columns={[
                { header: 'Employee', key: 'name' }, { header: 'Due today', key: 'due_today', num: true },
                { header: 'Overdue', num: true, render: r => r.overdue ? <span className="badge red">{r.overdue}</span> : 0 }, { header: 'Upcoming', key: 'upcoming', num: true },
              ]} />
            </div>
          )}
        </div>
      )}
    </>
  );
}
