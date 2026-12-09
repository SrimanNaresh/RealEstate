import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import { EntitySelect } from '../components/Form.jsx';
import { Badge, PageHead } from '../components/ui.jsx';
import { BOOKING_STATUS, date, label, money0 } from '../lib/format.js';

export default function Bookings() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  return (
    <>
      <PageHead title="Bookings" sub="Confirmed plot allocations with live collection status.">
        {!readOnly && can('bookings.create') && <button className="btn primary" onClick={() => nav('/bookings/new')}>New booking</button>}
      </PageHead>
      <DataTable path="/bookings" onRow={r => nav(`/bookings/${r.id}`)} exportName="bookings" initialFilters={{ status: sp.get('status') || undefined }}
        filters={[
          { name: 'status', type: 'select', label: 'Status', options: BOOKING_STATUS.map(s => ({ value: s, label: label(s) })) },
          { name: 'project_id', render: (v, set) => <EntitySelect path="/projects" value={v} onChange={set} placeholder="All projects" /> },
          { name: 'employee_id', render: (v, set) => <EntitySelect path="/employees" value={v} onChange={set} placeholder="All staff" /> },
          { name: 'from', type: 'date', label: 'From' }, { name: 'to', type: 'date', label: 'To' },
        ]}
        columns={[
          { header: 'Booking', key: 'booking_number', sort: 'number' },
          { header: 'Date', sort: 'date', render: r => date(r.booking_date) },
          { header: 'Customer', sort: 'customer', render: r => <><strong>{r.customer_name}</strong><div className="small muted">{r.customer_mobile}</div></> },
          { header: 'Project / plots', render: r => <>{r.project_name} · {r.layout_name}<div className="small muted">Plot {r.plots}</div></> },
          { header: 'Net value', num: true, sort: 'amount', render: r => money0(r.final_amount) },
          can('receipts.view') && { header: 'Collected', num: true, render: r => money0(r.net_collected) },
          can('receipts.view') && { header: 'Outstanding', num: true, render: r => Number(r.outstanding) > 0 ? <strong>{money0(r.outstanding)}</strong> : <span className="badge green">Paid</span> },
          { header: 'Broker', key: 'brokers', hideSm: true },
          { header: 'Staff', key: 'employee_name', hideSm: true },
          { header: 'Status', sort: 'status', render: r => <Badge value={r.status} /> },
        ].filter(Boolean)} />
    </>
  );
}
