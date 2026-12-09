import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import { EntitySelect } from '../components/Form.jsx';
import { Badge, PageHead, Tabs, useToast } from '../components/ui.jsx';
import { dateTime, label } from '../lib/format.js';
import { FollowupModal, FollowupRowActions } from './Enquiries.jsx';

const VIEWS = [
  { key: 'due', label: 'Due today' }, { key: 'overdue', label: 'Overdue' }, { key: 'upcoming', label: 'Upcoming' },
  { key: 'pending', label: 'All pending' }, { key: 'completed', label: 'Completed' }, { key: 'all', label: 'All' },
];

export default function Followups() {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [view, setView] = useState('due');
  const [log, setLog] = useState(null);
  const [key, setKey] = useState(0);
  return (
    <>
      <PageHead title="Follow-ups" sub="Daily call list. Logging a follow-up completes the pending one and schedules the next." />
      <Tabs tabs={VIEWS} value={view} onChange={setView} />
      <DataTable path={`/followups/${view}`} reloadKey={key} exportName={`followups-${view}`}
        filters={[{ name: 'employee_id', render: (v, set) => <EntitySelect path="/employees" value={v} onChange={set} placeholder="All staff" /> },
          { name: 'from', type: 'date', label: 'From' }, { name: 'to', type: 'date', label: 'To' }]}
        onRow={r => nav(`/enquiries/${r.enquiry_id}`)}
        columns={[
          { header: 'Scheduled', render: r => <span className={r.status === 'PENDING' && new Date(r.scheduled_at) < new Date(new Date().toDateString()) ? 'badge red' : ''}>{dateTime(r.scheduled_at)}</span> },
          { header: 'Customer', render: r => <><strong>{r.customer_name}</strong><div className="small"><a href={`tel:${r.customer_mobile}`}>{r.customer_mobile}</a>
            {r.customer_whatsapp && <> · <a href={`https://wa.me/91${r.customer_whatsapp}`} target="_blank" rel="noreferrer">WA</a></>}</div></> },
          { header: 'Enquiry', render: r => <>{r.enquiry_number}<div><Badge value={r.enquiry_status} /></div></> },
          { header: 'Priority', render: r => <Badge value={r.priority} /> },
          { header: 'Status', render: r => <Badge value={r.status} /> },
          { header: 'Notes', hideSm: true, render: r => r.notes ? <span className="small">{r.notes}</span> : <span className="faint">-</span> },
          { header: 'Mode', hideSm: true, render: r => label(r.communication_mode) },
          { header: 'Owner', key: 'employee_name' },
          { header: '', render: r => r.status === 'PENDING' && !readOnly ? <span className="row nowrap">
            {can('followups.create') && <button className="btn sm primary" onClick={() => setLog({ id: r.enquiry_id, customer_name: r.customer_name, enquiry_number: r.enquiry_number })}>Log</button>}
            {can('followups.edit') && <FollowupRowActions f={r} onChange={() => setKey(k => k + 1)} />}</span> : null },
        ]} />
      {log && <FollowupModal enquiry={log} onClose={() => setLog(null)} onDone={() => { toast('Follow-up saved', 'success'); setKey(k => k + 1); }} />}
    </>
  );
}
