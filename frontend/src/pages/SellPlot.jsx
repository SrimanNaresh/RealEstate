// Sell plot: pick a plot, take the customer's basic details, and record the booking date, initial amount and mode of payment.
// Saves a customer, a booking and a receipt together (POST /sales), so the sale is in all their lists.
import { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, newIdempotencyKey } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { EntitySelect, SearchPicker } from '../components/Form.jsx';
import PlotLocation from '../components/PlotLocation.jsx';
import { ErrorBox, Field, Loading, PageHead, Spinner, useAsync, useToast } from '../components/ui.jsx';
import { PAYMENT_MODES, label, money, number, today } from '../lib/format.js';

const NEW_CUSTOMER = { name: '', mobile: '', email: '', address: '', city: '', pan: '' };
const PAYMENT = { initial_amount: '', payment_mode: 'CASH', reference_number: '', bank_name: '', instrument_date: '' };
const round2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

export default function SellPlot() {
  const [sp] = useSearchParams();
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const idem = useRef(newIdempotencyKey());
  const canAdd = can('customers.create'), canPay = can('receipts.create');
  // a plot in the link: its project first
  const start = sp.get('plot_id');
  const linked = useAsync(() => (start ? api.get(`/plots/${start}`) : Promise.resolve(null)), [start]);
  const [projectSel, setProject] = useState(undefined);
  const projectId = projectSel === undefined ? linked.data?.project_id || '' : projectSel;
  const [plotSel, setPlotSel] = useState(start || '');
  const plotsRes = useAsync(() => (projectId ? api.get('/plots', { project_id: projectId, statuses: 'AVAILABLE,UNDER_FOLLOWUP,HOLD', all: '1' }) : Promise.resolve(null)), [projectId]);
  const plots = Array.isArray(plotsRes.data) ? plotsRes.data : plotsRes.data?.data || [];
  const plot = plots.find(p => same(p.id, plotSel));
  const [price, setPrice] = useState({ rate: null, discount: '' }); // rate null: the plot's own; discount: % of the plot value
  const [isNew, setIsNew] = useState(canAdd);
  const [customer, setCustomer] = useState(NEW_CUSTOMER);
  const [picked, setPicked] = useState({ id: null, text: '' });
  const [pay, setPay] = useState(PAYMENT);
  const [more, setMore] = useState({ booking_date: today(), payment_terms: '', remarks: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  if (readOnly || !can('bookings.create')) return <ErrorBox error={{ message: 'You do not have permission to sell plots.' }} />;
  if (start && linked.loading) return <Loading />;

  const rate = price.rate ?? (plot ? Number(plot.special_rate || plot.standard_rate) : '');
  const gross = plot ? round2(Number(plot.area_sqft) * (Number(rate) || 0)) : 0;
  const pct = Number(price.discount) || 0, discount = round2((gross * pct) / 100); // saved in ₹, like every booking
  const total = round2(gross - discount);
  const paid = round2(Number(pay.initial_amount) || 0), balance = round2(total - paid);
  const needsRef = paid > 0 && !['CASH', 'OTHER'].includes(pay.payment_mode);
  const byLayout = new Map();
  plots.forEach(p => byLayout.set(p.layout_id, { name: p.layout_name, plots: [...(byLayout.get(p.layout_id)?.plots || []), p] }));
  const dups = err?.code === 'POSSIBLE_DUPLICATE' && Array.isArray(err.details) ? err.details : null;

  // what still stops the sale, said before it is sent
  const problem = !plot ? 'Choose the plot to sell.'
    : !(Number(rate) > 0) ? 'Enter the rate per sq.ft.'
      : pct < 0 || pct > 100 ? 'The discount must be between 0 and 100%.'
        : isNew ? (!customer.name.trim() ? 'Enter the customer name.' : !/^(\+91[-\s]?)?[6-9]\d{9}$/.test(customer.mobile.trim()) ? 'Enter a valid 10-digit mobile number.' : null)
          : !picked.id ? 'Choose the customer.' : null;
  const payProblem = !more.booking_date ? 'Enter the booking date.' : paid < 0 ? 'The initial amount cannot be negative.' : balance < 0 ? 'The initial amount is more than the sale value.'
    : needsRef && !pay.reference_number.trim() ? `Enter the ${pay.payment_mode === 'CHEQUE' ? 'cheque number' : 'reference / UTR number'}.` : null;

  const sell = async (over = {}) => {
    const stop = problem || payProblem;
    if (stop && !over.customer_id) { setErr({ message: stop }); return; }
    setBusy(true); setErr(null);
    try {
      const r = await api.post('/sales', {
        plot_id: plot.id, booking_date: more.booking_date, rate: Number(rate), discount,
        ...(isNew ? { customer } : { customer_id: picked.id }),
        initial_amount: paid || null, ...(paid > 0 ? { payment_mode: pay.payment_mode, reference_number: pay.reference_number.trim() || null, bank_name: pay.bank_name.trim() || null, instrument_date: pay.payment_mode === 'CHEQUE' ? pay.instrument_date || null : null } : {}),
        payment_terms: more.payment_terms.trim() || null, remarks: more.remarks.trim() || null, ...over,
      }, { headers: { 'Idempotency-Key': idem.current } });
      toast(`Plot ${plot.plot_label} sold · ${r.booking_number}${r.receipt_number ? ` · receipt ${r.receipt_number}` : ''}`, 'success');
      nav(`/bookings/${r.id}`, { replace: true });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const input = (obj, set, name, props = {}) => <input className="input" value={obj[name]} onChange={e => set(o => ({ ...o, [name]: e.target.value }))} {...props} />;
  const row = (l, v, big) => <div className="row" style={{ justifyContent: 'space-between', ...(big ? { fontSize: 18, fontWeight: 650 } : {}) }}><span>{l}</span><span className="num">{v}</span></div>;

  return (
    <>
      <PageHead title="Sell plot" sub="Choose the plot, enter the customer and the initial amount. The booking and the receipt are made together." />
      <form className="sell-grid" onSubmit={e => { e.preventDefault(); sell(); }}>
        <div className="stack">
          <section className="card card-pad">
            <h2>1 · Plot</h2>
            <div className="form-grid mt">
              <Field label="Project" required><EntitySelect path="/projects" value={projectId} onChange={v => { setProject(v || ''); setPlotSel(''); setPrice({ rate: null, discount: '' }); }} /></Field>
              <Field label="Plot" required hint={projectId && !plotsRes.loading && !plots.length ? 'No plots free to sell in this project' : 'Plots not yet sold'}>
                <select className="input" value={plot?.id || ''} disabled={!projectId || plotsRes.loading} onChange={e => { setPlotSel(e.target.value); setPrice({ rate: null, discount: '' }); }}>
                  <option value="">{plotsRes.loading && projectId ? 'Loading…' : 'Select…'}</option>
                  {[...byLayout.entries()].map(([id, g]) => <optgroup key={id} label={g.name}>
                    {g.plots.map(p => <option key={p.id} value={p.id}>{p.plot_label} · {number(p.area_sqft)} sq.ft{p.facing ? ` · ${label(p.facing)}` : ''}{p.status !== 'AVAILABLE' ? ` · ${label(p.status)}` : ''}</option>)}
                  </optgroup>)}
                </select></Field>
              <Field label="Rate (₹ per sq.ft)" required><input type="number" min="0" step="any" className="input" value={rate} disabled={!plot} onChange={e => setPrice(x => ({ ...x, rate: e.target.value }))} /></Field>
              <Field label="Discount (%)" hint={plot && pct > 0 && pct <= 100 ? `${money(discount)} off ${money(gross)}` : undefined}>{input(price, setPrice, 'discount', { type: 'number', min: 0, max: 100, step: 'any', placeholder: '0', disabled: !plot })}</Field>
            </div>
            {start && !plot && !plotsRes.loading && plotsRes.data && same(plotSel, start) && <div className="alert warn mt" style={{ marginBottom: 0 }}>Plot {linked.data?.plot_label} is not free to sell.</div>}
          </section>

          <section className="card card-pad">
            <h2>2 · Customer</h2>
            {canAdd && <div className="land3d-seg mt" role="group" aria-label="Customer">
              <button type="button" className={`btn sm ${isNew ? 'primary' : ''}`} aria-pressed={isNew} onClick={() => { setIsNew(true); setErr(null); }}>New customer</button>
              <button type="button" className={`btn sm ${isNew ? '' : 'primary'}`} aria-pressed={!isNew} onClick={() => { setIsNew(false); setErr(null); }}>Already saved</button>
            </div>}
            {isNew ? <div className="form-grid mt">
              <Field label="Customer name" required>{input(customer, setCustomer, 'name', { maxLength: 150 })}</Field>
              <Field label="Mobile number" required>{input(customer, setCustomer, 'mobile', { type: 'tel', placeholder: '10-digit mobile' })}</Field>
              <Field label="Email">{input(customer, setCustomer, 'email', { type: 'email' })}</Field>
              <Field label="PAN">{input(customer, setCustomer, 'pan', { maxLength: 10, placeholder: 'e.g. ABCDE1234F' })}</Field>
              <Field label="Address">{input(customer, setCustomer, 'address', { maxLength: 500 })}</Field>
              <Field label="City">{input(customer, setCustomer, 'city', { maxLength: 100 })}</Field>
            </div> : <div className="mt"><Field label="Customer" required><SearchPicker path="/customers" value={picked.id} display={picked.text} placeholder="Search by name or mobile"
              onChange={(id, r) => setPicked({ id, text: r ? `${r.name} · ${r.mobile}` : '' })} /></Field></div>}
          </section>

          <section className="card card-pad">
            <h2>3 · Booking &amp; payment</h2>
            <div className="form-grid mt">
              <Field label="Booking date" required>{input(more, setMore, 'booking_date', { type: 'date' })}</Field>
              <Field label="Initial amount (₹)" hint={canPay ? 'Leave blank if nothing is paid yet' : 'You do not have permission to record payments'}>{input(pay, setPay, 'initial_amount', { type: 'number', min: 0, step: 'any', disabled: !canPay })}</Field>
              <Field label="Balance (₹)" hint="Sale value less the initial amount"><input className="input" readOnly tabIndex={-1} value={plot ? number(balance) : ''} style={{ background: 'var(--bg)' }} /></Field>
              {paid > 0 && <>
                <Field label="Mode of payment" required><select className="input" value={pay.payment_mode} onChange={e => setPay(x => ({ ...x, payment_mode: e.target.value }))}>{PAYMENT_MODES.map(m => <option key={m} value={m}>{label(m)}</option>)}</select></Field>
                {pay.payment_mode !== 'CASH' && <Field label={pay.payment_mode === 'CHEQUE' ? 'Cheque number' : 'Reference / UTR number'} required={needsRef}>{input(pay, setPay, 'reference_number', { maxLength: 100 })}</Field>}
                {pay.payment_mode !== 'CASH' && <Field label="Bank">{input(pay, setPay, 'bank_name', { maxLength: 100 })}</Field>}
                {pay.payment_mode === 'CHEQUE' && <Field label="Cheque date">{input(pay, setPay, 'instrument_date', { type: 'date' })}</Field>}
              </>}
              <Field label="Balance payment terms" full>{input(more, setMore, 'payment_terms', { maxLength: 2000, placeholder: 'e.g. Balance within 60 days' })}</Field>
              <Field label="Remarks" full>{input(more, setMore, 'remarks', { maxLength: 1000 })}</Field>
            </div>
          </section>
        </div>

        <aside className="card card-pad sell-summary">
          <h2>Summary</h2>
          {!plot ? <p className="muted">Choose a plot to see its price.</p> : <div className="stack mt">
            {row(<>Plot {plot.plot_label}<div className="small muted">{plot.layout_name} · {number(plot.area_sqft)} sq.ft × {money(rate)}</div></>, money(gross))}
            {pct > 0 && row(`Discount (${number(pct)}%)`, `− ${money(discount)}`)}
            {row('Sale value', money(total), true)}
            {row(<>Initial amount{paid > 0 && <div className="small muted">{label(pay.payment_mode)}</div>}</>, money(paid))}
            {row('Balance', money(balance), true)}
          </div>}
          <div className="mt">
            {dups ? <div className="alert warn">
              <strong>{err.message}</strong>
              {dups.slice(0, 5).map(d => <div key={d.id} className="row mt" style={{ justifyContent: 'space-between' }}><span>{d.name}<div className="small">{d.mobile}{d.customer_code ? ` · ${d.customer_code}` : ''}</div></span>
                <button type="button" className="btn sm" disabled={busy} onClick={() => { setIsNew(false); setPicked({ id: d.id, text: `${d.name} · ${d.mobile}` }); setErr(null); }}>Use this one</button></div>)}
              <button type="button" className="btn sm mt" disabled={busy} onClick={() => sell({ customer: { ...customer, confirm_duplicate: true } })}>Save as a new customer</button>
            </div> : <ErrorBox error={err} />}
            <button className="btn primary" style={{ height: 42, width: '100%' }} disabled={busy}>{busy ? <Spinner /> : 'Sell plot'}</button>
            <p className="small muted" style={{ marginBottom: 0 }}>The plot is marked Booked. Collect the balance later from the booking. For several plots, joint buyers or a broker, use <Link to="/bookings/new">New booking</Link>.</p>
          </div>
        </aside>
      </form>
      {/* outside the form: its own buttons must not send the sale */}
      {plot && <PlotLocation plotIds={[plot.id]} planOnly />}
    </>
  );
}
