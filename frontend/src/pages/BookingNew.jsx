import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, newIdempotencyKey } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { EntitySelect, SearchPicker, useOptions } from '../components/Form.jsx';
import { Badge, ErrorBox, Field, PageHead, Spinner, useToast } from '../components/ui.jsx';
import { BASIS, BASIS_LABEL, label, money, money0, number, today } from '../lib/format.js';

export default function BookingNew() {
  const [sp] = useSearchParams();
  const { me } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const idem = useRef(newIdempotencyKey());
  const [projectId, setProjectId] = useState(sp.get('project_id') || '');
  const [layoutId, setLayoutId] = useState(sp.get('layout_id') || '');
  const [sel, setSel] = useState({}); // plot_id -> {rate, agreed_area}
  const [customers, setCustomers] = useState([]); // {customer_id, label, ownership_share}
  const [brokers, setBrokers] = useState([]); // {broker_id, share_percentage, commission_basis, commission_rate}
  const [f, setF] = useState({ booking_date: today(), discount: 0, advance_amount: '', payment_terms: '', expected_registration_date: '', remarks: '', employee_id: me.employee_id || '' });
  const [preview, setPreview] = useState(null);
  const [pErr, setPErr] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [plotQ, setPlotQ] = useState('');
  const enquiryId = sp.get('enquiry_id');
  const plots = useOptions(layoutId ? '/plots' : null, { layout_id: layoutId });
  const layouts = useOptions(projectId ? '/layouts' : null, { project_id: projectId });
  const layout = layouts.find(l => l.id === layoutId);

  // prefill customer + plot from query
  useEffect(() => {
    const cid = sp.get('customer_id');
    if (cid) api.get(`/customers/${cid}`).then(c => setCustomers([{ customer_id: c.id, label: `${c.name} · ${c.mobile}`, ownership_share: 100 }])).catch(() => {});
    if (enquiryId) api.get(`/enquiries/${enquiryId}`).then(e => { if (e.broker_id) setBrokers(b => b.length ? b : [{ broker_id: e.broker_id }]); }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const pid = sp.get('plot_id');
    if (pid && plots.length && !Object.keys(sel).length) {
      const p = plots.find(x => x.id === pid);
      if (p) setSel({ [p.id]: { rate: Number(p.special_rate || p.standard_rate), agreed_area: '' } });
    }
  }, [plots]); // eslint-disable-line react-hooks/exhaustive-deps

  const body = useMemo(() => ({
    project_id: projectId, layout_id: layoutId, enquiry_id: enquiryId || null, booking_date: f.booking_date, employee_id: f.employee_id || null,
    plots: Object.entries(sel).map(([plot_id, x]) => ({ plot_id, rate: Number(x.rate), agreed_area: x.agreed_area ? Number(x.agreed_area) : null })),
    customers: customers.filter(c => c.customer_id).map(c => ({ customer_id: c.customer_id, ownership_share: Number(c.ownership_share) })),
    discount: Number(f.discount) || 0, payment_terms: f.payment_terms || null, advance_amount: f.advance_amount === '' ? null : Number(f.advance_amount),
    expected_registration_date: f.expected_registration_date || null, remarks: f.remarks || null,
    brokers: brokers.filter(b => b.broker_id).map(b => ({ broker_id: b.broker_id, share_percentage: b.share_percentage ? Number(b.share_percentage) : undefined,
      commission_basis: b.commission_basis || null, commission_rate: b.commission_rate === '' || b.commission_rate == null ? null : Number(b.commission_rate) })),
  }), [projectId, layoutId, enquiryId, f, sel, customers, brokers]);
  const ready = projectId && layoutId && body.plots.length && body.customers.length;

  useEffect(() => {
    if (!ready) { setPreview(null); return; }
    const t = setTimeout(() => {
      api.post('/bookings/preview', body).then(p => { setPreview(p); setPErr(null); }).catch(e => { setPreview(null); setPErr(e); });
    }, 350);
    return () => clearTimeout(t);
  }, [JSON.stringify(body), ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const confirm = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.post('/bookings', body, { headers: { 'Idempotency-Key': idem.current } });
      toast(`Booking ${r.booking_number} confirmed`, 'success'); nav(`/bookings/${r.id}`, { replace: true });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const shareTotal = customers.reduce((s, c) => s + (Number(c.ownership_share) || 0), 0);
  const visiblePlots = plots.filter(p => (['AVAILABLE', 'UNDER_FOLLOWUP', 'HOLD'].includes(p.status) || sel[p.id]) && (!plotQ || p.site_number.toLowerCase().includes(plotQ.toLowerCase())));

  return (
    <>
      <PageHead crumb={<Link to="/bookings">Bookings</Link>} title="New booking" sub="Plots are locked and re-checked at the moment you confirm — two people cannot book the same plot." />
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) 360px', alignItems: 'start' }}>
        <div className="stack">
          <section className="card card-pad">
            <h2>1 · Project &amp; plots</h2>
            <div className="form-grid mt">
              <Field label="Project" required><EntitySelect path="/projects" value={projectId} onChange={v => { setProjectId(v || ''); setLayoutId(''); setSel({}); }} /></Field>
              <Field label="Layout" required error={layout && layout.status !== 'PUBLISHED' ? 'Layout is not published' : null}>
                <select className="input" value={layoutId} onChange={e => { setLayoutId(e.target.value); setSel({}); }} disabled={!projectId}>
                  <option value="">Select…</option>{layouts.map(l => <option key={l.id} value={l.id}>{l.name} {l.status !== 'PUBLISHED' ? '(not published)' : ''}</option>)}
                </select></Field>
            </div>
            {layoutId && <>
              <div className="row mt"><input className="input" style={{ maxWidth: 220 }} placeholder="Find plot number…" value={plotQ} onChange={e => setPlotQ(e.target.value)} />
                <span className="small muted">{Object.keys(sel).length} selected · showing available / follow-up / hold plots</span></div>
              <div className="table-wrap mt" style={{ maxHeight: 320, overflowY: 'auto' }}>
                <table className="table"><thead><tr><th></th><th>Plot</th><th className="right">Area</th><th>Facing</th><th>Status</th><th className="right">List rate</th><th>Agreed rate ₹/sq.ft</th><th>Agreed area</th></tr></thead>
                  <tbody>{visiblePlots.map(p => {
                    const s = sel[p.id];
                    return (
                      <tr key={p.id}>
                        <td><input type="checkbox" checked={!!s} aria-label={`Select plot ${p.site_number}`} onChange={e => setSel(x => { const n = { ...x }; if (e.target.checked) n[p.id] = { rate: Number(p.special_rate || p.standard_rate), agreed_area: '' }; else delete n[p.id]; return n; })} /></td>
                        <td><strong>{p.site_number}</strong></td><td className="num">{number(p.area_sqft)}</td><td>{label(p.facing)}</td><td><Badge value={p.status} /></td>
                        <td className="num">{money0(p.special_rate || p.standard_rate)}</td>
                        <td>{s && <input type="number" className="input" style={{ width: 110 }} value={s.rate} onChange={e => setSel(x => ({ ...x, [p.id]: { ...s, rate: e.target.value } }))} />}</td>
                        <td>{s && <input type="number" className="input" style={{ width: 100 }} placeholder={number(p.area_sqft)} value={s.agreed_area} onChange={e => setSel(x => ({ ...x, [p.id]: { ...s, agreed_area: e.target.value } }))} />}</td>
                      </tr>);
                  })}</tbody></table>
                {!visiblePlots.length && <div className="empty small">No bookable plots in this layout.</div>}
              </div>
            </>}
          </section>

          <section className="card card-pad">
            <h2>2 · Purchaser(s)</h2>
            <div className="stack mt">
              {customers.map((c, i) => (
                <div key={i} className="row" style={{ flexWrap: 'nowrap' }}>
                  <div style={{ flex: 1 }}><SearchPicker path="/customers" value={c.customer_id} display={c.label} onChange={(id, r) => setCustomers(cs => cs.map((x, j) => j === i ? { ...x, customer_id: id, label: r ? `${r.name} · ${r.mobile}` : '' } : x))} /></div>
                  <input type="number" className="input" style={{ width: 90 }} value={c.ownership_share} onChange={e => setCustomers(cs => cs.map((x, j) => j === i ? { ...x, ownership_share: e.target.value } : x))} aria-label="Ownership share %" />
                  <span className="muted">%</span>
                  <span className="small muted" style={{ width: 70 }}>{i === 0 ? 'Primary' : 'Joint'}</span>
                  <button className="btn ghost icon" onClick={() => setCustomers(cs => cs.filter((_, j) => j !== i))} aria-label="Remove purchaser">✕</button>
                </div>))}
              <div className="row">
                <button className="btn sm" onClick={() => setCustomers(cs => [...cs, { customer_id: null, label: '', ownership_share: cs.length ? '' : 100 }])}>+ {customers.length ? 'Add joint purchaser' : 'Add purchaser'}</button>
                {customers.length > 1 && <span className={`small ${Math.abs(shareTotal - 100) > 0.001 ? 'badge red' : 'muted'}`}>Total share {shareTotal}%</span>}
                <Link className="small" to="/customers" target="_blank">Create a new customer ↗</Link>
              </div>
            </div>
          </section>

          <section className="card card-pad">
            <h2>3 · Price &amp; terms</h2>
            <div className="form-grid mt">
              <Field label="Booking date"><input type="date" className="input" value={f.booking_date} onChange={e => setF({ ...f, booking_date: e.target.value })} /></Field>
              <Field label="Sales executive"><EntitySelect path="/employees" params={{ status: 'ACTIVE' }} value={f.employee_id} onChange={v => setF({ ...f, employee_id: v || '' })} /></Field>
              <Field label="Discount (₹)"><input type="number" className="input" value={f.discount} onChange={e => setF({ ...f, discount: e.target.value })} /></Field>
              <Field label="Advance / booking amount (₹)" hint="Recorded as a term; collect it with a receipt"><input type="number" className="input" value={f.advance_amount} onChange={e => setF({ ...f, advance_amount: e.target.value })} /></Field>
              <Field label="Expected registration date"><input type="date" className="input" value={f.expected_registration_date} onChange={e => setF({ ...f, expected_registration_date: e.target.value })} /></Field>
              <Field label="Payment terms" full><textarea className="input" value={f.payment_terms} onChange={e => setF({ ...f, payment_terms: e.target.value })} placeholder="e.g. 10% on booking, balance within 60 days before registration" /></Field>
              <Field label="Remarks" full><textarea className="input" value={f.remarks} onChange={e => setF({ ...f, remarks: e.target.value })} /></Field>
            </div>
          </section>

          <section className="card card-pad">
            <h2>4 · Broker commission</h2>
            <p className="small muted">Leave basis/rate blank to apply the broker's rule for this project (or their default).</p>
            <div className="stack">
              {brokers.map((b, i) => (
                <div key={i} className="row">
                  <div style={{ flex: 2, minWidth: 180 }}><EntitySelect path="/brokers" params={{ status: 'ACTIVE' }} value={b.broker_id} onChange={v => setBrokers(bs => bs.map((x, j) => j === i ? { ...x, broker_id: v } : x))} /></div>
                  <select className="input" style={{ flex: 1, minWidth: 150 }} value={b.commission_basis || ''} onChange={e => setBrokers(bs => bs.map((x, j) => j === i ? { ...x, commission_basis: e.target.value || null } : x))}>
                    <option value="">Rule / default</option>{BASIS.map(x => <option key={x} value={x}>{BASIS_LABEL[x]}</option>)}</select>
                  <input type="number" className="input" style={{ width: 100 }} placeholder="Rate" value={b.commission_rate ?? ''} onChange={e => setBrokers(bs => bs.map((x, j) => j === i ? { ...x, commission_rate: e.target.value } : x))} />
                  {brokers.length > 1 && <input type="number" className="input" style={{ width: 90 }} placeholder="Share %" value={b.share_percentage ?? ''} onChange={e => setBrokers(bs => bs.map((x, j) => j === i ? { ...x, share_percentage: e.target.value } : x))} />}
                  <button className="btn ghost icon" onClick={() => setBrokers(bs => bs.filter((_, j) => j !== i))} aria-label="Remove broker">✕</button>
                </div>))}
              <div><button className="btn sm" onClick={() => setBrokers(bs => [...bs, { broker_id: null }])}>+ Add broker</button></div>
            </div>
          </section>
        </div>

        <aside className="card card-pad" style={{ position: 'sticky', top: 70 }}>
          <h2>Summary</h2>
          {!ready && <p className="muted">Select the layout, at least one plot and the purchaser to see the calculation.</p>}
          <ErrorBox error={pErr} />
          {preview && <div className="stack mt">
            {preview.plots.map(p => (
              <div key={p.plot_id} className="row" style={{ justifyContent: 'space-between' }}>
                <span>Plot {p.site_number} <span className="small muted">{number(p.agreed_area)} × {money(p.rate)}</span>{!p.available && <div className="small" style={{ color: 'var(--red)' }}>Plot {p.reason}</div>}</span>
                <span className="num">{money0(p.amount)}</span></div>))}
            <hr style={{ border: 0, borderTop: '1px solid var(--border)', width: '100%' }} />
            <div className="row" style={{ justifyContent: 'space-between' }}><span>Gross ({number(preview.total_area)} sq.ft)</span><span className="num">{money(preview.gross_amount)}</span></div>
            <div className="row" style={{ justifyContent: 'space-between' }}><span>Discount</span><span className="num">− {money(preview.discount)}</span></div>
            <div className="row" style={{ justifyContent: 'space-between', fontSize: 18, fontWeight: 650 }}><span>Net value</span><span className="num">{money(preview.final_amount)}</span></div>
            {preview.brokers.length > 0 && <>
              <h3 className="mt">Commission</h3>
              {preview.brokers.map(b => <div key={b.broker_id} className="row small" style={{ justifyContent: 'space-between' }}>
                <span>{b.broker_name}<div className="muted">{BASIS_LABEL[b.commission_basis] || b.commission_basis} @ {number(b.commission_rate)} · {b.rule_source}{b.share_percentage < 100 ? ` · ${b.share_percentage}% share` : ''}</div></span>
                <span className="num">{money(b.commission_amount)}</span></div>)}
            </>}
            <ErrorBox error={err} />
            <button className="btn primary" style={{ height: 42 }} disabled={busy || !preview.all_available || (layout && layout.status !== 'PUBLISHED')} onClick={confirm}>{busy ? <Spinner /> : 'Confirm booking'}</button>
            {!preview.all_available && <div className="small" style={{ color: 'var(--red)' }}>One or more plots cannot be booked.</div>}
          </div>}
        </aside>
      </div>
    </>
  );
}
