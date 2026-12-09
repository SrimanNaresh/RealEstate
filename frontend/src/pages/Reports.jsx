import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { EntitySelect } from '../components/Form.jsx';
import { ErrorBox, Loading, PageHead, useAsync, useToast } from '../components/ui.jsx';
import { date, money, number } from '../lib/format.js';

const REPORTS = [
  { key: 'plot-stock', label: 'Plot stock', perm: 'reports.view', filters: ['project', 'layout'] },
  { key: 'bookings', label: 'Bookings', perm: 'reports.view', filters: ['project', 'employee', 'broker', 'dates'] },
  { key: 'collections', label: 'Collections (by project)', perm: 'receipts.view', filters: ['project', 'dates'] },
  { key: 'collections-detail', label: 'Collections (receipt detail)', perm: 'receipts.view', filters: ['project', 'dates'] },
  { key: 'outstanding', label: 'Outstanding', perm: 'receipts.view', filters: ['project', 'employee'] },
  { key: 'followups', label: 'Follow-ups by employee', perm: 'followups.view', filters: ['employee', 'dates'] },
  { key: 'site-visits', label: 'Visit → booking conversion', perm: 'site_visits.view', filters: ['project', 'employee', 'dates'] },
  { key: 'commissions', label: 'Broker commissions', perm: 'commissions.view', filters: ['project', 'broker', 'dates'] },
  { key: 'employee-performance', label: 'Employee performance', perm: 'reports.view', filters: ['project', 'employee', 'dates'] },
  { key: 'project-summary', label: 'Project summary', perm: 'reports.view', filters: ['project'] },
  { key: 'expenses', label: 'Expenses', perm: 'expenses.view', filters: ['project', 'dates'] },
];

const fmt = (col, v) => {
  if (v === null || v === undefined || v === '') return '-';
  if (col.money) return money(v);
  if (/date/i.test(col.key)) return date(v);
  if (typeof v === 'number') return number(v);
  return String(v);
};

export default function Reports() {
  const { can } = useAuth();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const list = REPORTS.filter(r => can(r.perm) && can('reports.view'));
  const active = list.find(r => r.key === sp.get('r')) || list[0];
  const [f, setF] = useState({});
  const { data, error, loading } = useAsync(() => (active ? api.get(`/reports/${active.key}`, f) : Promise.resolve(null)), [active?.key, JSON.stringify(f)]);
  if (!active) return <div className="empty">You do not have access to reports.</div>;
  const has = k => active.filters.includes(k);
  const cols = data?.columns || [];
  const rows = data?.rows || [];
  const totals = cols.map(c => (c.money || ['total', 'available', 'booked', 'registered', 'count', 'bookings', 'receipts', 'plots', 'sold'].includes(c.key)) && rows.length && typeof rows[0][c.key] !== 'string'
    ? rows.reduce((s, r) => s + (Number(r[c.key]) || 0), 0) : null);
  const exp = format => download(`/reports/${active.key}`, { ...f, format }, { open: format === 'pdf' }).catch(e => toast(e.message, 'error'));
  return (
    <>
      <PageHead title="Reports" sub="All figures are computed live from posted transactions.">
        <button className="btn" onClick={() => exp('xlsx')}>Export Excel</button>
        <button className="btn" onClick={() => exp('pdf')}>Export PDF</button>
      </PageHead>
      <div className="grid" style={{ gridTemplateColumns: '230px minmax(0,1fr)', alignItems: 'start' }}>
        <div className="card">{list.map(r => (
          <div key={r.key} className={`plot-item ${r.key === active.key ? 'sel' : ''}`} onClick={() => { setSp({ r: r.key }); }}>{r.label}</div>))}</div>
        <div className="card">
          <div className="filters">
            <strong style={{ marginRight: 8 }}>{active.label}</strong>
            {has('project') && <EntitySelect path="/projects" value={f.project_id} onChange={v => setF({ ...f, project_id: v || undefined, layout_id: undefined })} placeholder="All projects" />}
            {has('layout') && <EntitySelect path={f.project_id ? '/layouts' : null} params={{ project_id: f.project_id }} value={f.layout_id} onChange={v => setF({ ...f, layout_id: v || undefined })} placeholder="All layouts" />}
            {has('employee') && <EntitySelect path="/employees" value={f.employee_id} onChange={v => setF({ ...f, employee_id: v || undefined })} placeholder="All staff" />}
            {has('broker') && <EntitySelect path="/brokers" value={f.broker_id} onChange={v => setF({ ...f, broker_id: v || undefined })} placeholder="All brokers" />}
            {has('dates') && <><input type="date" className="input" value={f.from || ''} onChange={e => setF({ ...f, from: e.target.value || undefined })} aria-label="From" />
              <input type="date" className="input" value={f.to || ''} onChange={e => setF({ ...f, to: e.target.value || undefined })} aria-label="To" /></>}
          </div>
          <ErrorBox error={error} />
          {loading && !data ? <Loading /> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr>{cols.map(c => <th key={c.key} className={c.money || typeof rows[0]?.[c.key] === 'number' ? 'right' : ''}>{c.header}</th>)}</tr></thead>
                <tbody>{rows.map((r, i) => <tr key={i}>{cols.map(c => <td key={c.key} className={c.money || typeof r[c.key] === 'number' ? 'num' : ''}>{fmt(c, r[c.key])}</td>)}</tr>)}</tbody>
                {rows.length > 1 && totals.some(t => t !== null) && <tfoot><tr>{cols.map((c, i) => <td key={c.key} className="num">{i === 0 ? 'Total' : totals[i] === null ? '' : c.money ? money(totals[i]) : number(totals[i])}</td>)}</tr></tfoot>}
              </table>
              {!rows.length && <div className="empty">No data for the selected filters.</div>}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
