// Sold & booked plots: a project's layouts with every plot coloured by its sale, and who has each one with what is paid and due.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { EntitySelect } from '../components/Form.jsx';
import { ProjectLand3D } from '../components/Land3D.jsx';
import { Badge, ErrorBox, Field, Kpi, Loading, PageHead, SimpleTable, useAsync } from '../components/ui.jsx';
import { PLOT_COLORS, date, label, money0, number, saleStatus } from '../lib/format.js';

const isSold = p => ['SOLD', 'REGISTERED'].includes(saleStatus(p));
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

export default function PlotSales() {
  const [sp, setSp] = useSearchParams();
  const { can, readOnly } = useAuth();
  const [show, setShow] = useState('all');
  const salesRes = useAsync(() => api.get('/sales/plots'), []);
  const all = salesRes.data || [];
  const projectId = sp.get('project_id') || all[0]?.project_id || ''; // opens on the project of the newest booking
  const project = useAsync(() => (projectId ? api.get(`/projects/${projectId}`) : Promise.resolve(null)), [projectId]);
  const plotsRes = useAsync(() => (projectId ? api.get('/plots', { project_id: projectId, all: '1' }) : Promise.resolve(null)), [projectId]);
  if (salesRes.loading) return <Loading />;
  if (salesRes.error) return <ErrorBox error={salesRes.error} />;

  const rows = all.filter(p => same(p.project_id, projectId));
  const plots = Array.isArray(plotsRes.data) ? plotsRes.data : plotsRes.data?.data || [];
  const sold = rows.filter(isSold), booked = rows.filter(p => !isSold(p));
  const shown = show === 'sold' ? sold : show === 'booked' ? booked : rows;
  const amounts = rows.some(p => p.balance !== undefined);
  const due = [...new Map(rows.map(p => [p.booking_id, p.balance])).values()].reduce((s, v) => s + (v || 0), 0); // once per booking
  const shared = p => p.plots > 1 && <div className="small muted">for {p.plots} plots</div>;

  return (
    <>
      <PageHead title="Sold & booked plots" sub="Booked: a customer has the plot and a balance is due. Sold: fully paid or registered.">
        {!readOnly && can('bookings.create') && <Link className="btn primary" to="/sell">Sell a plot</Link>}
      </PageHead>
      <div className="card card-pad mb" style={{ maxWidth: 420 }}>
        <Field label="Project"><EntitySelect path="/projects" value={projectId} onChange={v => setSp(v ? { project_id: v } : {}, { replace: true })} /></Field>
      </div>
      {!projectId ? <div className="empty">No plots are booked or sold yet. Choose a project to see its layouts.</div> : <>
        <ErrorBox error={project.error || plotsRes.error} />
        <div className="kpis mb">
          <Kpi label="Plots" value={number(plots.length)} />
          <Kpi label="Available" value={number(plots.filter(p => p.status === 'AVAILABLE').length)} />
          <Kpi label="Booked" value={number(booked.length)} />
          <Kpi label="Sold" value={number(sold.length)} />
          {amounts && <Kpi label="Balance to collect" value={money0(due)} />}
        </div>
        {project.data && <div className="card card-pad mb"><ProjectLand3D key={project.data.id} project={project.data} title={`Layouts and plots of ${project.data.name}`} height={420} /></div>}
        <div className="card">
          <div className="card-head"><h2>Plots</h2>
            <span className="actions land3d-seg" role="group" aria-label="Plots to list">
              {[['all', 'All', rows], ['booked', 'Booked', booked], ['sold', 'Sold', sold]].map(([k, text, list]) => (
                <button key={k} type="button" className={`btn sm ${show === k ? 'primary' : ''}`} aria-pressed={show === k} onClick={() => setShow(k)}>
                  {k !== 'all' && <i style={{ width: 10, height: 10, borderRadius: 3, display: 'inline-block', background: PLOT_COLORS[k.toUpperCase()], border: '1px solid #fff' }} />} {text} ({list.length})</button>))}
            </span></div>
          <SimpleTable rows={shown} empty={show === 'sold' ? 'No plots sold yet.' : show === 'booked' ? 'No plots booked.' : 'No plots booked or sold in this project yet.'} columns={[
            { header: 'Plot', render: p => <><Link to={`/plots/${p.id}`}>{p.plot_label}</Link><div className="small muted">{p.layout_name}</div></> },
            { header: 'Size', render: p => <>{p.length_ft ? `${number(p.length_ft)} × ${number(p.width_ft)}` : '-'}<div className="small muted">{number(p.area_sqft)} sq.ft</div></> },
            { header: 'Status', render: p => <Badge value={saleStatus(p)}>{label(saleStatus(p))}{p.paid === 0 && !isSold(p) ? ' · nothing paid' : ''}</Badge> },
            { header: 'Customer', render: p => <>{p.customer_name}{p.customer_mobile && <div className="small muted">{p.customer_mobile}</div>}</> },
            { header: 'Booking', render: p => <>{can('bookings.view') ? <Link to={`/bookings/${p.booking_id}`}>{p.booking_number}</Link> : p.booking_number}<div className="small muted">{date(p.booking_date)}</div></> },
            ...(amounts ? [{ header: 'Sale value', num: true, render: p => <>{money0(p.final_amount)}{shared(p)}</> }, { header: 'Paid', num: true, render: p => money0(p.paid) }, { header: 'Balance', num: true, render: p => money0(p.balance) }] : []),
          ]} />
        </div>
      </>}
    </>
  );
}
