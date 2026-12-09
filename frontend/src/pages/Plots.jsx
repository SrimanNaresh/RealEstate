import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import DocumentsPanel from '../components/DocumentsPanel.jsx';
import { EntitySelect, FormModal, SearchPicker } from '../components/Form.jsx';
import { Badge, ConfirmModal, DL, ErrorBox, Field, Loading, Modal, PageHead, SimpleTable, Spinner, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { FACINGS, PLOT_STATUS, date, dateTime, label, money, money0, number } from '../lib/format.js';

export const plotFields = [
  { name: 'layout_id', label: 'Layout', type: 'entity', path: '/layouts', labelOf: l => `${l.project_name} · ${l.name}`, required: true },
  { name: 'site_number', label: 'Plot / site number', required: true, max: 30 },
  { name: 'survey_reference', label: 'Survey reference' },
  { name: 'length_ft', label: 'Length (ft)', type: 'number' }, { name: 'width_ft', label: 'Width (ft)', type: 'number' },
  { name: 'is_irregular', label: 'Irregular shape', type: 'checkbox', checkLabel: 'Irregular — enter verified area manually' },
  { name: 'area_sqft', label: 'Area (sq.ft)', type: 'number', hint: 'Calculated from L × W unless irregular' },
  { name: 'dimensions_text', label: 'Dimensions (as per plan)', placeholder: 'e.g. N 30, S 32, E 40, W 41', show: v => v.is_irregular },
  { name: 'facing', label: 'Facing', type: 'select', options: FACINGS },
  { name: 'road_width_ft', label: 'Road width (ft)', type: 'number' },
  { name: 'plot_type', label: 'Plot type', type: 'select', options: ['REGULAR', 'CORNER'], required: true },
  { name: 'standard_rate', label: 'Standard rate (₹/sq.ft)', type: 'number', required: true },
  { name: 'special_rate', label: 'Special rate (₹/sq.ft)', type: 'number', hint: 'Overrides the standard rate (corner/premium)' },
  { name: 'adjacent_plots', label: 'Adjacent plots' },
  { name: 'latitude', label: 'Latitude', type: 'number', min: -90 }, { name: 'longitude', label: 'Longitude', type: 'number', min: -180 },
  { name: 'remarks', label: 'Remarks', type: 'textarea' },
];

export function HoldModal({ plot, onClose, onDone, extend }) {
  const [customer, setCustomer] = useState(null);
  const [hours, setHours] = useState(extend ? 24 : '');
  const [remarks, setRemarks] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr(null);
    try {
      if (extend) await api.post(`/plots/${plot.id}/extend-hold`, { hours: Number(hours), remarks });
      else await api.post(`/plots/${plot.id}/hold`, { customer_id: customer, hours: hours ? Number(hours) : undefined, remarks });
      onDone(); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title={`${extend ? 'Extend hold on' : 'Hold'} plot ${plot.site_number}`} size="narrow" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={go}>{busy ? <Spinner /> : extend ? 'Extend' : 'Place hold'}</button></>}>
      <ErrorBox error={err} />
      <div className="stack">
        {!extend && <Field label="Customer" hint="Optional, but recommended"><SearchPicker path="/customers" value={customer} onChange={setCustomer} placeholder="Search customer by name or mobile" /></Field>}
        <Field label={extend ? 'Extend by (hours)' : 'Hold duration (hours)'} hint={extend ? null : 'Leave blank for the company default'}>
          <input type="number" className="input" min={1} max={720} value={hours} onChange={e => setHours(e.target.value)} /></Field>
        <Field label="Remarks"><textarea className="input" value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

/** Actions available on a plot from map/detail. */
export function PlotQuickActions({ plot, layoutPublished = true, onChange }) {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [hold, setHold] = useState(null);
  const [release, setRelease] = useState(false);
  if (readOnly) return null;
  const s = plot.status;
  return (
    <div className="row">
      <Link className="btn sm" to={`/plots/${plot.id}`}>Open plot</Link>
      {['AVAILABLE', 'UNDER_FOLLOWUP'].includes(s) && can('plots.edit', 'bookings.create') && <button className="btn sm" onClick={() => setHold('hold')}>Hold</button>}
      {s === 'HOLD' && can('plots.approve') && <button className="btn sm" onClick={() => setHold('extend')}>Extend hold</button>}
      {s === 'HOLD' && can('plots.edit', 'bookings.create') && <button className="btn sm" onClick={() => setRelease(true)}>Release hold</button>}
      {['AVAILABLE', 'UNDER_FOLLOWUP', 'HOLD'].includes(s) && layoutPublished && can('bookings.create') &&
        <button className="btn sm primary" onClick={() => nav(`/bookings/new?project_id=${plot.project_id}&layout_id=${plot.layout_id}&plot_id=${plot.id}`)}>Book</button>}
      {hold && <HoldModal plot={plot} extend={hold === 'extend'} onClose={() => setHold(null)} onDone={() => { toast(hold === 'extend' ? 'Hold extended' : 'Plot on hold', 'success'); onChange?.(); }} />}
      {release && <ConfirmModal title={`Release hold on ${plot.site_number}`} remarks="Reason" confirmLabel="Release" onClose={() => setRelease(false)}
        onConfirm={async remarks => { await api.post(`/plots/${plot.id}/release-hold`, { remarks }); toast('Hold released', 'success'); onChange?.(); }} />}
    </div>
  );
}

export default function Plots() {
  const nav = useNavigate();
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [add, setAdd] = useState(false);
  const [key, setKey] = useState(0);
  const [project, setProject] = useState('');
  return (
    <>
      <PageHead title="Plots" sub="Inventory across all layouts. Use filters to find available plots by size, facing or status.">
        {!readOnly && can('plots.create') && <button className="btn primary" onClick={() => setAdd(true)}>Add plot</button>}
      </PageHead>
      <DataTable path="/plots" reloadKey={key} onRow={r => nav(`/plots/${r.id}`)} exportName="plots"
        filters={[
          { name: 'project_id', render: (v, set) => <EntitySelect path="/projects" value={v} onChange={x => { set(x); setProject(x || ''); }} placeholder="All projects" /> },
          { name: 'layout_id', render: (v, set) => <EntitySelect path="/layouts" params={project ? { project_id: project } : undefined} value={v} onChange={set} placeholder="All layouts" /> },
          { name: 'status', type: 'select', label: 'Status', options: PLOT_STATUS.map(s => ({ value: s, label: label(s) })) },
          { name: 'facing', type: 'select', label: 'Facing', options: FACINGS.map(s => ({ value: s, label: label(s) })) },
          { name: 'min_area', render: (v, set) => <input className="input" style={{ width: 110 }} type="number" placeholder="Min sq.ft" value={v || ''} onChange={e => set(e.target.value)} /> },
          { name: 'max_area', render: (v, set) => <input className="input" style={{ width: 110 }} type="number" placeholder="Max sq.ft" value={v || ''} onChange={e => set(e.target.value)} /> },
        ]}
        columns={[
          { header: 'Project / layout', render: r => <>{r.project_name}<div className="small muted">{r.layout_name}</div></> },
          { header: 'Plot', key: 'site_number', sort: 'site' },
          { header: 'Area (sq.ft)', num: true, sort: 'area', render: r => number(r.area_sqft) },
          { header: 'Facing', render: r => label(r.facing) },
          { header: 'Rate', num: true, render: r => money0(r.special_rate || r.standard_rate) },
          { header: 'Value', num: true, sort: 'rate', render: r => money0(r.plot_value) },
          { header: 'Status', render: r => <>{<Badge value={r.status} />}{r.hold_expiry && <div className="small muted">until {dateTime(r.hold_expiry)}</div>}</> },
          { header: 'Customer', hideSm: true, render: r => r.customer_name ? <>{r.customer_name}<div className="small muted">{r.booking_number}</div></> : '-' },
        ]} />
      {add && <FormModal title="Add plot" fields={plotFields} initial={{ plot_type: 'REGULAR' }} onClose={() => setAdd(false)}
        onSubmit={async v => { await api.post('/plots', v); toast('Plot added', 'success'); setKey(k => k + 1); }} />}
    </>
  );
}

export function PlotDetail() {
  const { id } = useParams();
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('overview');
  const [edit, setEdit] = useState(false);
  const { data: p, error, loading, reload } = useAsync(() => api.get(`/plots/${id}`), [id]);
  const hist = useAsync(() => (tab === 'history' ? api.get(`/plots/${id}/history`) : Promise.resolve(null)), [id, tab]);
  const bks = useAsync(() => (tab === 'bookings' ? api.get(`/plots/${id}/bookings`) : Promise.resolve(null)), [id, tab]);
  if (loading && !p) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const rate = p.special_rate || p.standard_rate;
  const editableFields = plotFields.filter(f => f.name !== 'layout_id').concat([{ name: 'status', label: 'Administrative status', type: 'select', options: ['AVAILABLE', 'UNDER_FOLLOWUP', 'BLOCKED', 'NOT_FOR_SALE'], hint: 'Hold, booked and registered are set by transactions' }]);
  const histRows = hist.data ? (Array.isArray(hist.data) ? hist.data : hist.data.status_history || hist.data.data || []) : [];
  return (
    <>
      <PageHead crumb={<><Link to="/plots">Plots</Link> / <Link to={`/layouts/${p.layout_id}`}>{p.project_name} · {p.layout_name}</Link></>} title={`Plot ${p.site_number}`} sub={<Badge value={p.status} />}>
        {!readOnly && can('plots.edit') && !['BOOKED', 'REGISTERED'].includes(p.status) && <button className="btn" onClick={() => setEdit(true)}>Edit</button>}
      </PageHead>
      <div className="card card-pad mb"><PlotQuickActions plot={p} onChange={reload} /></div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Overview' }, { key: 'interest', label: 'Interest & visits', count: p.interests.length + p.visits.length },
        { key: 'bookings', label: 'Bookings' }, { key: 'history', label: 'History' }, { key: 'documents', label: 'Documents' }]} />
      {tab === 'overview' && (
        <div className="grid g2">
          <div className="card card-pad"><DL items={[
            ['Area', `${number(p.area_sqft)} sq.ft`], ['Dimensions', p.length_ft ? `${number(p.length_ft)} × ${number(p.width_ft)} ft` : p.dimensions_text], ['Irregular', p.is_irregular ? 'Yes' : 'No'],
            ['Facing', label(p.facing)], ['Road width', p.road_width_ft ? `${number(p.road_width_ft)} ft` : null], ['Type', label(p.plot_type)], ['Survey ref.', p.survey_reference],
            ['Adjacent', p.adjacent_plots], ['Standard rate', money(p.standard_rate)], ['Special rate', p.special_rate ? money(p.special_rate) : null], ['Plot value', money0(rate * p.area_sqft)],
            ['Location', p.latitude ? <a href={`https://maps.google.com/?q=${p.latitude},${p.longitude}`} target="_blank" rel="noreferrer">Open map</a> : null], ['Remarks', p.remarks],
          ]} /></div>
          <div className="card card-pad stack">
            {p.customer_name && <DL items={[['Customer', p.customer_name], ['Booking', p.booking_number]]} />}
            {p.active_hold && <div className="alert warn">On hold{p.active_hold.customer_name ? ` for ${p.active_hold.customer_name}` : ''} until {dateTime(p.active_hold.hold_expiry)}</div>}
            {p.registration && <DL items={[['Registration no.', p.registration.registration_number], ['Date', date(p.registration.registration_date)], ['SRO', p.registration.sro_name]]} />}
            <h3>Price history</h3>
            <SimpleTable rows={p.price_history} empty="No price changes." columns={[{ header: 'Effective', render: r => date(r.effective_date) }, { header: 'Old', num: true, render: r => money(r.old_rate) },
              { header: 'New', num: true, render: r => money(r.new_rate) }, { header: 'Special', num: true, render: r => money(r.new_special_rate) }, { header: 'By', key: 'changed_by_name' }]} />
          </div>
        </div>
      )}
      {tab === 'interest' && (
        <div className="grid g2">
          <div className="card"><div className="card-head"><h2>Interested enquiries</h2></div>
            <SimpleTable rows={p.interests} empty="No enquiries for this plot." columns={[{ header: 'Enquiry', render: r => <Link to={`/enquiries/${r.enquiry_id}`}>{r.enquiry_number}</Link> },
              { header: 'Customer', render: r => <>{r.customer_name}<div className="small muted">{r.mobile}</div></> }, { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Date', render: r => date(r.enquiry_date) }]} /></div>
          <div className="card"><div className="card-head"><h2>Site visits</h2></div>
            <SimpleTable rows={p.visits} empty="No visits." columns={[{ header: 'Visit', key: 'visit_number' }, { header: 'Date', render: r => dateTime(r.visit_date) }, { header: 'Customer', key: 'customer_name' },
              { header: 'Status', render: r => <Badge value={r.status} /> }, { header: 'Outcome', render: r => label(r.outcome) }]} /></div>
        </div>
      )}
      {tab === 'bookings' && <div className="card"><ErrorBox error={bks.error} />
        <SimpleTable rows={Array.isArray(bks.data) ? bks.data : bks.data?.data || []} empty="No bookings for this plot." columns={[
          { header: 'Booking', render: r => <Link to={`/bookings/${r.booking_id || r.id}`}>{r.booking_number}</Link> }, { header: 'Date', render: r => date(r.booking_date) },
          { header: 'Customer', key: 'customer_name' }, { header: 'Amount', num: true, render: r => money0(r.amount ?? r.final_amount) }, { header: 'Status', render: r => <Badge value={r.status} /> },
          { header: 'Active', render: r => (r.is_active ? 'Yes' : `Released ${date(r.released_at)}`) }]} /></div>}
      {tab === 'history' && <div className="card"><ErrorBox error={hist.error} />
        <SimpleTable rows={histRows} empty="No history." columns={[{ header: 'When', render: r => dateTime(r.changed_at || r.created_at) }, { header: 'From', render: r => r.old_status ? <Badge value={r.old_status} /> : '-' },
          { header: 'To', render: r => <Badge value={r.new_status} /> }, { header: 'Reason', key: 'reason' }, { header: 'By', key: 'changed_by_name' }]} /></div>}
      {tab === 'documents' && <div className="card card-pad"><DocumentsPanel entityType="PLOT" entityId={id} /></div>}
      {edit && <FormModal title={`Edit plot ${p.site_number}`} fields={editableFields} initial={p} onClose={() => setEdit(false)}
        onSubmit={async v => { await api.put(`/plots/${id}`, { ...v, layout_id: p.layout_id }); toast('Saved', 'success'); reload(); }} />}
    </>
  );
}
