import { Router } from 'express';
import { db, withTx } from '../db.js';
import { ah, notFound, badRequest, unprocessable, conflict, forbidden } from '../utils/errors.js';
import { parse, z, zs } from '../utils/validate.js';
import { requirePerm, requireTenant } from '../middleware/auth.js';
import { audit } from '../utils/audit.js';
import { paginate, sortClause, Where } from '../utils/query.js';
import { maybeExport, startPdf, pdfTable, fmtMoney } from '../utils/export.js';
import { nextNumber } from '../utils/numbering.js';
import { ensureOwned, setPlotStatus, logBookingStatus, logEnquiryStatus, bookingBalance } from '../services/common.js';
import { resolveRule, calcCommission, BASIS } from '../services/commission.js';
import { scopeFilter } from '../services/scope.js';
import { mul, round2, toPaise, fromPaise } from '../utils/money.js';
import { plotLabel } from '../services/plotNumbers.js';

const r = Router();
r.use(requireTenant);

const bookingScope = req => {
  if (req.dataScope === 'OWN') return req.brokerId ? `EXISTS (SELECT 1 FROM booking_brokers bb WHERE bb.booking_id=b.id AND ${scopeFilter(req, { brokerCol: 'bb.broker_id' })})` : '1=0';
  return scopeFilter(req, { employeeCol: 'b.employee_id' });
};

const bookingSchema = z.object({
  project_id: zs.reqUuid(), layout_id: zs.reqUuid(), enquiry_id: zs.uuid(), booking_date: zs.date(), employee_id: zs.uuid(),
  plots: z.array(z.object({ plot_id: zs.reqUuid(), rate: zs.reqNonNeg(), agreed_area: zs.nonNeg() })).min(1, 'select at least one plot'),
  customers: z.array(z.object({ customer_id: zs.reqUuid(), ownership_share: zs.positive() })).min(1, 'select the purchaser'),
  discount: zs.nonNeg(), payment_terms: zs.str(2000), advance_amount: zs.nonNeg(), expected_registration_date: zs.date(), remarks: zs.str(2000),
  brokers: z.array(z.object({ broker_id: zs.reqUuid(), share_percentage: zs.positive().optional(), commission_basis: zs.enumOpt(BASIS), commission_rate: zs.nonNeg() })).default([]),
});

/** Compute booking values + commission snapshot. Does not write. */
async function computeBooking(runner, req, b, { lock = false, allowDraft = false } = {}) {
  const layout = await ensureOwned(runner, 'layouts', b.layout_id, req.tenantId, 'Layout');
  if (layout.project_id.toLowerCase() !== b.project_id.toLowerCase()) throw badRequest('Layout does not belong to the selected project');
  if (allowDraft ? layout.status === 'ARCHIVED' : layout.status !== 'PUBLISHED') throw unprocessable(allowDraft ? 'This layout is archived, so its plots cannot be sold' : 'Layout must be published before plots can be booked');
  const ids = b.plots.map(p => p.plot_id.toLowerCase());
  if (new Set(ids).size !== ids.length) throw badRequest('A plot is selected more than once');
  const plots = [];
  for (const sel of b.plots) {
    const p = await runner.one(`SELECT p.*, pln.plot_label FROM plots p ${lock ? 'WITH (UPDLOCK, HOLDLOCK, ROWLOCK)' : ''} ${plotLabel('p')} WHERE p.id=@id AND p.tenant_id=@t`, { id: sel.plot_id, t: req.tenantId });
    if (!p) throw badRequest('Plot not found');
    if (p.layout_id.toLowerCase() !== layout.id.toLowerCase()) throw badRequest(`Plot ${p.plot_label} is not in the selected layout`);
    const hold = p.status === 'HOLD' ? await runner.one("SELECT * FROM plot_holds WHERE plot_id=@p AND status='ACTIVE'", { p: p.id }) : null;
    const customerIds = b.customers.map(c => c.customer_id.toLowerCase());
    const holdOk = hold && ((hold.customer_id && customerIds.includes(hold.customer_id.toLowerCase())) || (b.enquiry_id && hold.enquiry_id?.toLowerCase() === b.enquiry_id.toLowerCase())
      || hold.created_by?.toLowerCase() === req.user.id.toLowerCase() || req.perms.has('bookings.approve'));
    const available = ['AVAILABLE', 'UNDER_FOLLOWUP'].includes(p.status) || (p.status === 'HOLD' && holdOk);
    const active = await runner.one('SELECT TOP 1 b.booking_number FROM booking_plots bp JOIN bookings b ON b.id=bp.booking_id WHERE bp.plot_id=@p AND bp.is_active=1', { p: p.id });
    const area = sel.agreed_area > 0 ? sel.agreed_area : Number(p.area_sqft);
    plots.push({
      plot: p, hold, available: available && !active, reason: active ? `already allocated to ${active.booking_number}` : !available ? `is ${p.status.toLowerCase().replace(/_/g, ' ')}` : null,
      plot_id: p.id, site_number: p.plot_label, agreed_area: area, rate: sel.rate, amount: mul(area, sel.rate),
      standard_rate: Number(p.standard_rate), special_rate: p.special_rate == null ? null : Number(p.special_rate),
    });
  }
  const gross = fromPaise(plots.reduce((s, p) => s + toPaise(p.amount), 0));
  const discount = round2(b.discount || 0);
  if (discount > gross) throw badRequest('Discount cannot exceed the gross amount');
  const net = round2(gross - discount);
  const shareTotal = b.customers.reduce((s, c) => s + c.ownership_share, 0);
  if (Math.abs(shareTotal - 100) > 0.001) throw badRequest(`Joint purchaser ownership shares must total 100% (currently ${round2(shareTotal)}%)`);
  const custIds = b.customers.map(c => c.customer_id.toLowerCase());
  if (new Set(custIds).size !== custIds.length) throw badRequest('A purchaser is listed more than once');
  const customers = [];
  for (const c of b.customers) customers.push({ ...(await ensureOwned(runner, 'customers', c.customer_id, req.tenantId, 'Customer')), ownership_share: c.ownership_share });
  const brokerShare = b.brokers.reduce((s, x) => s + (x.share_percentage ?? 100 / b.brokers.length), 0);
  if (b.brokers.length && brokerShare > 100.001) throw badRequest('Broker commission shares cannot exceed 100%');
  const area = plots.reduce((s, p) => s + p.agreed_area, 0);
  const brokers = [];
  for (const br of b.brokers) {
    const broker = await ensureOwned(runner, 'brokers', br.broker_id, req.tenantId, 'Broker');
    if (broker.status !== 'ACTIVE') throw badRequest(`Broker ${broker.name} is inactive`);
    const rule = await resolveRule(runner, req.tenantId, broker.id, b.project_id, br);
    const share = br.share_percentage ?? round2(100 / b.brokers.length);
    const calc = calcCommission(rule, { gross, net, agreed: gross, plotCount: plots.length, area }, share);
    brokers.push({ broker_id: broker.id, broker_name: broker.name, commission_basis: rule.basis, commission_rate: rule.rate, rule_source: rule.source, share_percentage: share, ...calc });
  }
  return { layout, plots, customers, brokers, gross_amount: gross, discount, final_amount: net, total_area: area, all_available: plots.every(p => p.available) };
}

// POST /bookings/preview
r.post('/bookings/preview', requirePerm('bookings.create'), ah(async (req, res) => {
  const b = parse(bookingSchema, req.body);
  const c = await computeBooking(db, req, b);
  res.json({
    gross_amount: c.gross_amount, discount: c.discount, final_amount: c.final_amount, total_area: c.total_area, all_available: c.all_available,
    plots: c.plots.map(({ plot, hold, ...rest }) => rest), brokers: c.brokers, customers: c.customers.map(x => ({ id: x.id, name: x.name, mobile: x.mobile, ownership_share: x.ownership_share })),
    total_commission: round2(c.brokers.reduce((s, x) => s + x.commission_amount, 0)),
  });
}));

/** Book plots inside a transaction: the bookings row. idem: idempotency key; allowDraft: the layout need not be published (Sell plot). */
export async function createBooking(tx, req, b, { idem = null, allowDraft = false } = {}) {
  const employeeId = b.employee_id || req.employeeId || null;
  const bookingDate = b.booking_date || new Date().toISOString().slice(0, 10);
  const c = await computeBooking(tx, req, b, { lock: true, allowDraft });
  const bad = c.plots.filter(p => !p.available);
  if (bad.length) throw conflict(`Booking not created - plot ${bad.map(p => `${p.site_number} ${p.reason}`).join('; ')}`);
  if (employeeId) await ensureOwned(tx, 'employees', employeeId, req.tenantId, 'Employee');
  let enquiry = null;
  if (b.enquiry_id) enquiry = await ensureOwned(tx, 'enquiries', b.enquiry_id, req.tenantId, 'Enquiry');
  const primary = [...b.customers].sort((x, y) => y.ownership_share - x.ownership_share)[0];
  const num = await nextNumber(tx, req.tenantId, 'BOOKING', bookingDate);
  const bk = await tx.one(`INSERT INTO bookings(tenant_id,booking_number,booking_date,customer_id,project_id,layout_id,enquiry_id,employee_id,gross_amount,discount,final_amount,status,remarks,idempotency_key,created_by)
    OUTPUT inserted.* VALUES (@t,@n,@d,@c,@p,@l,@e,@em,@g,@di,@f,'BOOKED',@r,@k,@u)`,
  { t: req.tenantId, n: num, d: bookingDate, c: primary.customer_id, p: b.project_id, l: b.layout_id, e: b.enquiry_id, em: employeeId, g: c.gross_amount, di: c.discount, f: c.final_amount, r: b.remarks, k: idem, u: req.user.id });
  for (const p of c.plots) {
    await tx.exec('INSERT INTO booking_plots(tenant_id,booking_id,plot_id,agreed_area,rate,amount,is_active) VALUES (@t,@b,@p,@a,@r,@am,1)',
      { t: req.tenantId, b: bk.id, p: p.plot_id, a: p.agreed_area, r: p.rate, am: p.amount });
    if (p.hold) await tx.exec("UPDATE plot_holds SET status='CONVERTED', released_at=SYSUTCDATETIME(), released_by=@u WHERE id=@h", { h: p.hold.id, u: req.user.id });
    await setPlotStatus(tx, req, p.plot, 'BOOKED', `Booked under ${num}`, 'BOOKING', bk.id);
  }
  for (const cu of c.customers) {
    await tx.exec('INSERT INTO booking_customers(tenant_id,booking_id,customer_id,ownership_share,purchaser_type) VALUES (@t,@b,@c,@s,@pt)',
      { t: req.tenantId, b: bk.id, c: cu.id, s: cu.ownership_share, pt: cu.id.toLowerCase() === primary.customer_id.toLowerCase() ? 'PRIMARY' : 'JOINT' });
  }
  for (const br of c.brokers) {
    const bb = await tx.one(`INSERT INTO booking_brokers(tenant_id,booking_id,broker_id,commission_basis,commission_rate,share_percentage,base_amount,commission_amount)
      OUTPUT inserted.id VALUES (@t,@b,@br,@cb,@cr,@sp,@ba,@ca)`,
    { t: req.tenantId, b: bk.id, br: br.broker_id, cb: br.commission_basis, cr: br.commission_rate, sp: br.share_percentage, ba: br.base_amount, ca: br.commission_amount });
    await tx.exec(`INSERT INTO commission_payables(tenant_id,booking_broker_id,booking_id,broker_id,amount,status,created_by) VALUES (@t,@bb,@b,@br,@a,'PENDING_APPROVAL',@u)`,
      { t: req.tenantId, bb: bb.id, b: bk.id, br: br.broker_id, a: br.commission_amount, u: req.user.id });
  }
  await tx.exec('INSERT INTO booking_terms(tenant_id,booking_id,payment_terms,advance_amount,expected_registration_date) VALUES (@t,@b,@pt,@aa,@er)',
    { t: req.tenantId, b: bk.id, pt: b.payment_terms, aa: b.advance_amount, er: b.expected_registration_date });
  await tx.exec('INSERT INTO booking_price_history(tenant_id,booking_id,old_amount,new_amount,new_discount,reason,approved_by) VALUES (@t,@b,NULL,@f,@d,@r,@u)',
    { t: req.tenantId, b: bk.id, f: c.final_amount, d: c.discount, r: 'Initial booking value', u: req.user.id });
  await logBookingStatus(tx, req, bk.id, null, 'BOOKED', 'Booking confirmed');
  if (enquiry && enquiry.status !== 'CONVERTED') {
    await tx.exec("UPDATE enquiries SET status='CONVERTED', updated_at=SYSUTCDATETIME() WHERE id=@e", { e: enquiry.id });
    await logEnquiryStatus(tx, req, enquiry.id, enquiry.status, 'CONVERTED', `Booking ${num}`);
    await tx.exec("UPDATE followups SET status='COMPLETED', completed_at=SYSUTCDATETIME(), notes=CONCAT(COALESCE(notes+' ',''),'[closed: converted to booking]') WHERE enquiry_id=@e AND status='PENDING'", { e: enquiry.id });
  }
  await audit(req, 'CREATE', 'booking', bk.id, null, { booking_number: num, ...b }, tx);
  return bk;
}

/** A booking that failed because another one was saved at the same moment: a clear error for a taken plot, or what replay() finds when the same request was sent twice. */
export async function sameMomentBooking(e, replay) {
  if (e.number !== 2601 && e.number !== 2627) return null;
  if (/ux_booking_plots_active/.test(e.message)) throw conflict('Another booking for one of these plots was confirmed at the same moment. Please refresh and try again.');
  return /ux_bookings_idem/.test(e.message) ? replay() : null;
}

// POST /bookings - atomic confirmation (spec 6.5)
r.post('/bookings', requirePerm('bookings.create'), ah(async (req, res) => {
  const b = parse(bookingSchema, req.body);
  const idem = req.headers['idempotency-key']?.toString().slice(0, 100) || null;
  if (idem) {
    const prior = await db.one('SELECT id, booking_number FROM bookings WHERE tenant_id=@t AND idempotency_key=@k', { t: req.tenantId, k: idem });
    if (prior) return res.status(200).json({ ...prior, idempotent_replay: true });
  }
  let result;
  try {
    result = await withTx(tx => createBooking(tx, req, b, { idem }));
  } catch (e) {
    const prior = await sameMomentBooking(e, () => db.one('SELECT id, booking_number FROM bookings WHERE tenant_id=@t AND idempotency_key=@k', { t: req.tenantId, k: idem }));
    if (prior) return res.status(200).json({ ...prior, idempotent_replay: true });
    throw e;
  }
  res.status(201).json(result);
}));

r.get('/bookings', requirePerm('bookings.view'), ah(async (req, res) => {
  const q = req.query;
  const w = new Where('b.tenant_id=@t', { t: req.tenantId }).add('b.project_id=?', q.project_id).add('b.layout_id=?', q.layout_id)
    .add('b.status=?', q.status).add('b.employee_id=?', q.employee_id).add('b.booking_date >= ?', q.from).add('b.booking_date <= ?', q.to)
    .add('EXISTS (SELECT 1 FROM booking_customers bc WHERE bc.booking_id=b.id AND bc.customer_id=?)', q.customer_id)
    .add('EXISTS (SELECT 1 FROM booking_brokers bb WHERE bb.booking_id=b.id AND bb.broker_id=?)', q.broker_id)
    .add('(b.booking_number LIKE ? OR c.name LIKE ? OR c.mobile LIKE ?)', q.q ? `%${q.q}%` : null).raw(bookingScope(req));
  if (q.active === '1') w.raw("b.status NOT IN ('CANCELLED')");
  const out = await paginate(db, {
    select: `b.*, c.name AS customer_name, c.mobile AS customer_mobile, pr.name AS project_name, l.name AS layout_name, em.name AS employee_name,
      (SELECT STRING_AGG(pln.plot_label, ', ') FROM booking_plots bp JOIN plots pl ON pl.id=bp.plot_id ${plotLabel('pl')} WHERE bp.booking_id=b.id) AS plots,
      (SELECT STRING_AGG(x.name, ', ') FROM booking_brokers bb JOIN brokers x ON x.id=bb.broker_id WHERE bb.booking_id=b.id) AS brokers,
      COALESCE((SELECT SUM(ra.allocated_amount) FROM receipt_allocations ra JOIN receipts r ON r.id=ra.receipt_id WHERE ra.booking_id=b.id AND r.status='POSTED'),0)
        - COALESCE((SELECT SUM(rf.amount) FROM refunds rf WHERE rf.booking_id=b.id AND rf.status='PAID'),0) AS net_collected`,
    from: `FROM bookings b JOIN customers c ON c.id=b.customer_id JOIN projects pr ON pr.id=b.project_id JOIN layouts l ON l.id=b.layout_id LEFT JOIN employees em ON em.id=b.employee_id ${w.sql}`,
    params: w.params, q, all: q.all === '1',
    order: sortClause(q, { date: 'b.booking_date', number: 'b.booking_number', amount: 'b.final_amount', customer: 'c.name', status: 'b.status' }, 'b.booking_date DESC, b.created_at DESC'),
  });
  out.data = out.data.map(x => ({ ...x, outstanding: x.status === 'CANCELLED' ? 0 : round2(Number(x.final_amount) - Number(x.net_collected)) }));
  if (await maybeExport(req, res, { filename: 'bookings', title: 'Booking register', rows: out.data, columns: [
    { key: 'booking_number', header: 'Booking No', width: 16 }, { key: 'booking_date', header: 'Date' }, { key: 'customer_name', header: 'Customer', width: 20 },
    { key: 'project_name', header: 'Project', width: 18 }, { key: 'layout_name', header: 'Layout' }, { key: 'plots', header: 'Plots' },
    { key: 'final_amount', header: 'Value', money: true }, { key: 'net_collected', header: 'Collected', money: true }, { key: 'outstanding', header: 'Outstanding', money: true },
    { key: 'employee_name', header: 'Employee' }, { key: 'brokers', header: 'Brokers' }, { key: 'status', header: 'Status' }] })) return;
  res.json(out);
}));

async function getBooking(req, id, runner = db) {
  const b = await runner.one(`SELECT b.*, c.name AS customer_name, c.mobile AS customer_mobile, c.address AS customer_address, c.email AS customer_email,
      pr.name AS project_name, pr.project_code, pr.location AS project_location, l.name AS layout_name, l.layout_code, em.name AS employee_name, e.enquiry_number
    FROM bookings b JOIN customers c ON c.id=b.customer_id JOIN projects pr ON pr.id=b.project_id JOIN layouts l ON l.id=b.layout_id
    LEFT JOIN employees em ON em.id=b.employee_id LEFT JOIN enquiries e ON e.id=b.enquiry_id WHERE b.id=@id AND b.tenant_id=@t AND ${bookingScope(req)}`, { id, t: req.tenantId });
  if (!b) throw notFound('Booking not found');
  return b;
}

r.get('/bookings/:id', requirePerm('bookings.view'), ah(async (req, res) => {
  const b = await getBooking(req, req.params.id);
  const p = { b: b.id, t: req.tenantId };
  b.plots = await db.query(`SELECT bp.*, pln.plot_label AS site_number, pl.area_sqft, pl.facing, pl.length_ft, pl.width_ft, pl.status AS plot_status, pl.road_width_ft, pl.plot_type,
    rg.id AS registration_id, rg.registration_number, rg.registration_date FROM booking_plots bp JOIN plots pl ON pl.id=bp.plot_id ${plotLabel('pl')}
    LEFT JOIN registrations rg ON rg.booking_plot_id=bp.id WHERE bp.booking_id=@b`, p);
  b.customers = await db.query(`SELECT bc.*, c.name, c.mobile, c.customer_code, c.address, c.email FROM booking_customers bc JOIN customers c ON c.id=bc.customer_id WHERE bc.booking_id=@b ORDER BY bc.purchaser_type DESC, bc.ownership_share DESC`, p);
  b.brokers = await db.query(`SELECT bb.*, br.name AS broker_name, br.broker_code, cp.id AS payable_id, cp.status AS payable_status, cp.amount AS payable_amount,
    COALESCE((SELECT SUM(amount) FROM commission_payments x WHERE x.commission_payable_id=cp.id AND x.status='POSTED'),0) AS paid
    FROM booking_brokers bb JOIN brokers br ON br.id=bb.broker_id LEFT JOIN commission_payables cp ON cp.booking_broker_id=bb.id WHERE bb.booking_id=@b`, p);
  b.terms = await db.one('SELECT * FROM booking_terms WHERE booking_id=@b', p);
  b.status_history = await db.query('SELECT h.*, u.name AS changed_by_name FROM booking_status_history h LEFT JOIN users u ON u.id=h.changed_by WHERE h.booking_id=@b ORDER BY h.changed_at DESC', p);
  b.price_history = await db.query('SELECT h.*, u.name AS approved_by_name FROM booking_price_history h LEFT JOIN users u ON u.id=h.approved_by WHERE h.booking_id=@b ORDER BY h.created_at DESC', p);
  b.cancellations = await db.query(`SELECT bc.*, ru.name AS requested_by_name, au.name AS approved_by_name FROM booking_cancellations bc LEFT JOIN users ru ON ru.id=bc.requested_by
    LEFT JOIN users au ON au.id=bc.approved_by WHERE bc.booking_id=@b ORDER BY bc.requested_at DESC`, p);
  b.allocations = await db.query(`SELECT ra.*, r.receipt_number, r.receipt_date, r.payment_mode, r.status AS receipt_status FROM receipt_allocations ra JOIN receipts r ON r.id=ra.receipt_id
    WHERE ra.booking_id=@b ORDER BY r.receipt_date`, p);
  b.refunds = await db.query('SELECT * FROM refunds WHERE booking_id=@b ORDER BY refund_date', p);
  b.agreements = await db.query('SELECT * FROM agreements WHERE booking_id=@b ORDER BY agreement_date DESC', p);
  b.registrations = await db.query(`SELECT rg.*, pln.plot_label AS site_number FROM registrations rg JOIN booking_plots bp ON bp.id=rg.booking_plot_id JOIN plots pl ON pl.id=bp.plot_id ${plotLabel('pl')} WHERE rg.booking_id=@b`, p);
  b.balance = await bookingBalance(db, req.tenantId, b.id);
  res.json(b);
}));

r.get('/bookings/:id/history', requirePerm('bookings.view'), ah(async (req, res) => {
  const b = await getBooking(req, req.params.id);
  res.json({
    status: await db.query('SELECT h.*, u.name AS changed_by_name FROM booking_status_history h LEFT JOIN users u ON u.id=h.changed_by WHERE h.booking_id=@b ORDER BY h.changed_at DESC', { b: b.id }),
    price: await db.query('SELECT * FROM booking_price_history WHERE booking_id=@b ORDER BY created_at DESC', { b: b.id }),
    audit: await db.query("SELECT a.action, a.created_at, a.after_json, u.name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id WHERE a.tenant_id=@t AND a.entity_type='booking' AND a.entity_id=@b ORDER BY a.created_at DESC", { t: req.tenantId, b: b.id }),
  });
}));

r.get('/bookings/:id/outstanding', requirePerm('bookings.view', 'receipts.view'), ah(async (req, res) => {
  const b = await getBooking(req, req.params.id);
  res.json({ booking_id: b.id, booking_number: b.booking_number, status: b.status, ...(await bookingBalance(db, req.tenantId, b.id)) });
}));

// PUT /bookings/:id - permitted fields only; price changes need approval permission and are recorded
r.put('/bookings/:id', requirePerm('bookings.edit'), ah(async (req, res) => {
  const b = parse(z.object({
    employee_id: zs.uuid(), remarks: zs.str(2000), payment_terms: zs.str(2000), expected_registration_date: zs.date(), advance_amount: zs.nonNeg(),
    discount: zs.nonNeg(), plot_rates: z.array(z.object({ booking_plot_id: zs.reqUuid(), rate: zs.reqNonNeg() })).optional(), price_change_reason: zs.str(500),
  }), req.body);
  const bk = await getBooking(req, req.params.id);
  if (['CANCELLED', 'CANCELLATION_PENDING'].includes(bk.status)) throw unprocessable('Cancelled bookings cannot be edited');
  const priceChange = (b.discount != null && Number(b.discount) !== Number(bk.discount)) || (b.plot_rates && b.plot_rates.length);
  if (priceChange && !req.perms.has('bookings.approve')) throw forbidden('Changing booking price requires approval permission');
  if (priceChange && !b.price_change_reason) throw badRequest('Reason is required for a price change');
  await withTx(async tx => {
    if (b.employee_id) await ensureOwned(tx, 'employees', b.employee_id, req.tenantId, 'Employee');
    await tx.exec('UPDATE bookings SET employee_id=COALESCE(@em,employee_id), remarks=@r, updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id', { em: b.employee_id, r: b.remarks, u: req.user.id, id: bk.id });
    await tx.exec(`UPDATE booking_terms SET payment_terms=@pt, expected_registration_date=@er, advance_amount=@aa WHERE booking_id=@id`,
      { pt: b.payment_terms, er: b.expected_registration_date, aa: b.advance_amount, id: bk.id });
    if (priceChange) {
      for (const pr of b.plot_rates || []) {
        const bp = await tx.one('SELECT * FROM booking_plots WHERE id=@id AND booking_id=@b', { id: pr.booking_plot_id, b: bk.id });
        if (!bp) throw badRequest('Booking plot not found');
        await tx.exec('UPDATE booking_plots SET rate=@r, amount=@a WHERE id=@id', { r: pr.rate, a: mul(bp.agreed_area, pr.rate), id: bp.id });
      }
      const g = await tx.one('SELECT SUM(amount) AS g FROM booking_plots WHERE booking_id=@b', { b: bk.id });
      const gross = round2(g.g);
      const discount = round2(b.discount ?? bk.discount);
      if (discount > gross) throw badRequest('Discount cannot exceed the gross amount');
      const final = round2(gross - discount);
      const paid = await bookingBalance(tx, req.tenantId, bk.id);
      if (final < paid.net_collected) throw unprocessable('New booking value is below the amount already collected');
      await tx.exec('UPDATE bookings SET gross_amount=@g, discount=@d, final_amount=@f WHERE id=@id', { g: gross, d: discount, f: final, id: bk.id });
      await tx.exec('INSERT INTO booking_price_history(tenant_id,booking_id,old_amount,new_amount,old_discount,new_discount,reason,approved_by) VALUES (@t,@b,@oa,@na,@od,@nd,@r,@u)',
        { t: req.tenantId, b: bk.id, oa: bk.final_amount, na: final, od: bk.discount, nd: discount, r: b.price_change_reason, u: req.user.id });
      // Commission snapshots are frozen once approved; unapproved payables follow the new price.
      const area = (await tx.one('SELECT SUM(agreed_area) AS a, COUNT(*) AS n FROM booking_plots WHERE booking_id=@b', { b: bk.id }));
      const bbs = await tx.query(`SELECT bb.*, cp.id AS cp_id FROM booking_brokers bb JOIN commission_payables cp ON cp.booking_broker_id=bb.id WHERE bb.booking_id=@b AND cp.status IN ('DRAFT','PENDING_APPROVAL')`, { b: bk.id });
      for (const x of bbs) {
        const calc = calcCommission({ basis: x.commission_basis, rate: Number(x.commission_rate) }, { gross, net: final, agreed: gross, plotCount: area.n, area: Number(area.a) }, Number(x.share_percentage));
        await tx.exec('UPDATE booking_brokers SET base_amount=@b, commission_amount=@c WHERE id=@id', { b: calc.base_amount, c: calc.commission_amount, id: x.id });
        await tx.exec('UPDATE commission_payables SET amount=@a WHERE id=@id', { a: calc.commission_amount, id: x.cp_id });
      }
    }
  });
  await audit(req, priceChange ? 'PRICE_CHANGE' : 'UPDATE', 'booking', bk.id, { discount: bk.discount, final_amount: bk.final_amount }, b);
  res.json({ ok: true });
}));

// POST /bookings/:id/agreement
r.post('/bookings/:id/agreement', requirePerm('bookings.edit'), ah(async (req, res) => {
  const b = parse(z.object({ agreement_number: zs.reqStr(60), agreement_date: zs.reqDate(), document_id: zs.uuid(), remarks: zs.str(500) }), req.body);
  const bk = await getBooking(req, req.params.id);
  if (bk.status !== 'BOOKED') throw unprocessable(`Agreement can be recorded only for BOOKED bookings (current: ${bk.status})`);
  await withTx(async tx => {
    if (b.document_id) await ensureOwned(tx, 'documents', b.document_id, req.tenantId, 'Document');
    await tx.exec('INSERT INTO agreements(tenant_id,booking_id,agreement_number,agreement_date,document_id,remarks,created_by) VALUES (@t,@b,@n,@d,@doc,@r,@u)',
      { t: req.tenantId, b: bk.id, n: b.agreement_number, d: b.agreement_date, doc: b.document_id, r: b.remarks, u: req.user.id });
    await tx.exec("UPDATE bookings SET status='AGREEMENT_COMPLETED', updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id", { u: req.user.id, id: bk.id });
    await logBookingStatus(tx, req, bk.id, bk.status, 'AGREEMENT_COMPLETED', `Agreement ${b.agreement_number}`);
  });
  await audit(req, 'AGREEMENT', 'booking', bk.id, null, b);
  res.json({ ok: true });
}));

// ---------- Cancellation workflow (spec 3.10) ----------
r.post('/bookings/:id/cancel-request', requirePerm('bookings.cancel', 'bookings.edit'), ah(async (req, res) => {
  const b = parse(z.object({ reason: zs.reqStr(1000), cancellation_date: zs.reqDate(), deduction_amount: zs.nonNeg(), refund_amount: zs.nonNeg(), release_plots: zs.bool(), notes: zs.str(2000) }), req.body);
  const bk = await getBooking(req, req.params.id);
  if (!['BOOKED', 'AGREEMENT_COMPLETED'].includes(bk.status)) throw unprocessable(`Booking in status ${bk.status} cannot be cancelled`);
  const reg = await db.one('SELECT COUNT(*) AS n FROM registrations WHERE booking_id=@b', { b: bk.id });
  if (reg.n) throw unprocessable('Registered bookings cannot be cancelled');
  const bal = await bookingBalance(db, req.tenantId, bk.id);
  const deduction = b.deduction_amount || 0;
  const refund = b.refund_amount ?? Math.max(0, round2(bal.net_collected - deduction));
  if (round2(refund + deduction) > round2(bal.net_collected) + 0.001) throw badRequest(`Refund + deduction (${fmtMoney(refund + deduction)}) cannot exceed net collected (${fmtMoney(bal.net_collected)})`);
  await withTx(async tx => {
    await tx.exec(`INSERT INTO booking_cancellations(tenant_id,booking_id,reason,cancellation_date,deduction_amount,refund_amount,release_plots,notes,status,requested_by)
      VALUES (@t,@b,@r,@d,@de,@rf,@rp,@n,'PENDING',@u)`,
    { t: req.tenantId, b: bk.id, r: b.reason, d: b.cancellation_date, de: deduction, rf: refund, rp: b.release_plots !== false, n: b.notes, u: req.user.id });
    await tx.exec("UPDATE bookings SET status='CANCELLATION_PENDING', updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id", { u: req.user.id, id: bk.id });
    await logBookingStatus(tx, req, bk.id, bk.status, 'CANCELLATION_PENDING', b.reason);
  });
  await audit(req, 'CANCEL_REQUEST', 'booking', bk.id, { status: bk.status }, b);
  res.json({ ok: true });
}));

async function releasePlots(tx, req, bk, reason) {
  const bps = await tx.query('SELECT bp.*, p.status AS plot_status FROM booking_plots bp JOIN plots p ON p.id=bp.plot_id WHERE bp.booking_id=@b AND bp.is_active=1', { b: bk.id });
  for (const bp of bps) {
    await tx.exec('UPDATE booking_plots SET is_active=0, released_at=SYSUTCDATETIME() WHERE id=@id', { id: bp.id });
    const plot = await tx.one('SELECT * FROM plots WITH (UPDLOCK) WHERE id=@p', { p: bp.plot_id });
    await setPlotStatus(tx, req, plot, 'AVAILABLE', reason, 'BOOKING', bk.id);
  }
  return bps.length;
}

r.post('/bookings/:id/approve-cancellation', requirePerm('bookings.approve'), ah(async (req, res) => {
  const b = parse(z.object({ remarks: zs.str(1000) }), req.body);
  const bk = await getBooking(req, req.params.id);
  if (bk.status !== 'CANCELLATION_PENDING') throw unprocessable('No pending cancellation for this booking');
  const out = await withTx(async tx => {
    const c = await tx.one("SELECT * FROM booking_cancellations WITH (UPDLOCK) WHERE booking_id=@b AND status='PENDING'", { b: bk.id });
    if (!c) throw unprocessable('No pending cancellation request');
    if (c.requested_by?.toLowerCase() === req.user.id.toLowerCase() && !req.perms.has('bookings.admin')) throw forbidden('A different user must approve this cancellation (maker-checker)');
    await tx.exec("UPDATE booking_cancellations SET status='APPROVED', approved_by=@u, approved_at=SYSUTCDATETIME(), decision_remarks=@r WHERE id=@id", { u: req.user.id, r: b.remarks, id: c.id });
    await tx.exec("UPDATE bookings SET status='CANCELLED', updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id", { u: req.user.id, id: bk.id });
    await logBookingStatus(tx, req, bk.id, 'CANCELLATION_PENDING', 'CANCELLED', b.remarks || c.reason);
    // Unpaid commission is reversed; paid amounts remain for manual adjustment.
    await tx.exec(`UPDATE commission_payables SET status='REVERSED', remarks=CONCAT(COALESCE(remarks+' | ',''),'Booking cancelled')
      WHERE booking_id=@b AND status IN ('DRAFT','PENDING_APPROVAL','APPROVED') AND NOT EXISTS (SELECT 1 FROM commission_payments x WHERE x.commission_payable_id=commission_payables.id AND x.status='POSTED')`, { b: bk.id });
    let refundId = null;
    if (Number(c.refund_amount) > 0) {
      const num = await nextNumber(tx, req.tenantId, 'REFUND', c.cancellation_date);
      const rf = await tx.one(`INSERT INTO refunds(tenant_id,refund_number,refund_date,customer_id,booking_id,cancellation_id,amount,reason,status,created_by) OUTPUT inserted.id
        VALUES (@t,@n,@d,@c,@b,@cid,@a,@r,'REQUESTED',@u)`,
      { t: req.tenantId, n: num, d: c.cancellation_date, c: bk.customer_id, b: bk.id, cid: c.id, a: c.refund_amount, r: `Cancellation: ${c.reason}`, u: req.user.id });
      refundId = rf.id;
    }
    // Settlement condition: plots are released now if nothing is to be refunded, otherwise when the refund is paid.
    let released = 0;
    if (c.release_plots && Number(c.refund_amount) === 0) released = await releasePlots(tx, req, bk, `Booking ${bk.booking_number} cancelled`);
    await audit(req, 'APPROVE_CANCELLATION', 'booking', bk.id, { status: 'CANCELLATION_PENDING' }, { remarks: b.remarks, refund_id: refundId, plots_released: released }, tx);
    return { refund_id: refundId, plots_released: released };
  });
  res.json({ ok: true, ...out });
}));

r.post('/bookings/:id/reject-cancellation', requirePerm('bookings.approve'), ah(async (req, res) => {
  const b = parse(z.object({ remarks: zs.reqStr(1000) }), req.body);
  const bk = await getBooking(req, req.params.id);
  if (bk.status !== 'CANCELLATION_PENDING') throw unprocessable('No pending cancellation for this booking');
  await withTx(async tx => {
    const prev = await tx.one("SELECT TOP 1 old_status FROM booking_status_history WHERE booking_id=@b AND new_status='CANCELLATION_PENDING' ORDER BY changed_at DESC", { b: bk.id });
    const back = prev?.old_status || 'BOOKED';
    await tx.exec("UPDATE booking_cancellations SET status='REJECTED', approved_by=@u, approved_at=SYSUTCDATETIME(), decision_remarks=@r WHERE booking_id=@b AND status='PENDING'", { u: req.user.id, r: b.remarks, b: bk.id });
    await tx.exec('UPDATE bookings SET status=@s, updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id', { s: back, u: req.user.id, id: bk.id });
    await logBookingStatus(tx, req, bk.id, 'CANCELLATION_PENDING', back, `Cancellation rejected: ${b.remarks}`);
  });
  await audit(req, 'REJECT_CANCELLATION', 'booking', bk.id, null, b);
  res.json({ ok: true });
}));

// Release plots of a cancelled booking once settlement is complete (or by an authorised override).
r.post('/bookings/:id/release-plots', requirePerm('bookings.approve'), ah(async (req, res) => {
  const b = parse(z.object({ remarks: zs.reqStr(500), override: zs.bool() }), req.body);
  const bk = await getBooking(req, req.params.id);
  if (bk.status !== 'CANCELLED') throw unprocessable('Plots can be released only for cancelled bookings');
  const pending = await db.one("SELECT COUNT(*) AS n FROM refunds WHERE booking_id=@b AND status IN ('REQUESTED','APPROVED')", { b: bk.id });
  if (pending.n && !(b.override && req.perms.has('bookings.admin'))) throw unprocessable('Refund settlement is pending. Pay or reject the refund first (or use an admin override).');
  const n = await withTx(tx => releasePlots(tx, req, bk, `Released after cancellation: ${b.remarks}`));
  await audit(req, 'RELEASE_PLOTS', 'booking', bk.id, null, { ...b, released: n });
  res.json({ ok: true, released: n });
}));

export { releasePlots };

// ---------- Booking form / allotment letter PDF ----------
r.get('/bookings/:id/pdf', requirePerm('bookings.view'), ah(async (req, res) => {
  const bk = await getBooking(req, req.params.id);
  const type = req.query.type === 'allotment' ? 'allotment' : 'booking';
  const company = await db.one('SELECT * FROM tenants WHERE id=@t', { t: req.tenantId });
  const plots = await db.query(`SELECT bp.*, pln.plot_label AS site_number, pl.facing, pl.length_ft, pl.width_ft FROM booking_plots bp JOIN plots pl ON pl.id=bp.plot_id ${plotLabel('pl')} WHERE bp.booking_id=@b`, { b: bk.id });
  const buyers = await db.query('SELECT bc.*, c.name, c.mobile, c.address FROM booking_customers bc JOIN customers c ON c.id=bc.customer_id WHERE bc.booking_id=@b ORDER BY bc.purchaser_type DESC', { b: bk.id });
  const terms = await db.one('SELECT * FROM booking_terms WHERE booking_id=@b', { b: bk.id });
  const bal = await bookingBalance(db, req.tenantId, bk.id);
  const doc = startPdf(res, `${type}-${bk.booking_number.replace(/\//g, '-')}`, { company, title: type === 'allotment' ? 'ALLOTMENT LETTER' : 'BOOKING FORM' });
  doc.font('Helvetica').fontSize(9);
  doc.text(`Booking No: ${bk.booking_number}        Date: ${new Date(bk.booking_date).toLocaleDateString('en-IN')}        Status: ${bk.status}`);
  doc.text(`Project: ${bk.project_name} (${bk.project_code})        Layout: ${bk.layout_name}`);
  if (bk.project_location) doc.text(`Location: ${bk.project_location}`);
  doc.moveDown(0.5);
  if (type === 'allotment') {
    doc.text(`Dear ${buyers.map(x => x.name).join(' & ')},`).moveDown(0.3);
    doc.text(`We are pleased to confirm the allotment of the following plot(s) in ${bk.project_name} to you, subject to the payment terms and conditions agreed at the time of booking.`, { align: 'justify' });
    doc.moveDown(0.5);
  }
  doc.font('Helvetica-Bold').text('Purchaser(s)').font('Helvetica');
  pdfTable(doc, [{ key: 'name', header: 'Name', width: 22 }, { key: 'mobile', header: 'Mobile', width: 12 }, { key: 'address', header: 'Address', width: 34 }, { key: 'purchaser_type', header: 'Type', width: 9 }, { key: 'ownership_share', header: 'Share %', width: 8 }], buyers);
  doc.font('Helvetica-Bold').text('Plot(s)').font('Helvetica');
  pdfTable(doc, [{ key: 'site_number', header: 'Site No', width: 10 }, { key: 'facing', header: 'Facing', width: 12 }, { key: 'length_ft', header: 'L (ft)', width: 8 }, { key: 'width_ft', header: 'W (ft)', width: 8 },
    { key: 'agreed_area', header: 'Area (sqft)', width: 12 }, { key: 'rate', header: 'Rate', width: 12, money: true }, { key: 'amount', header: 'Amount', width: 16, money: true }], plots);
  doc.font('Helvetica').fontSize(9);
  doc.text(`Gross value: Rs. ${fmtMoney(bk.gross_amount)}    Discount: Rs. ${fmtMoney(bk.discount)}    Net sale value: Rs. ${fmtMoney(bk.final_amount)}`);
  doc.text(`Received to date: Rs. ${fmtMoney(bal.net_collected)}    Balance: Rs. ${fmtMoney(bal.outstanding)}`);
  if (terms?.payment_terms) { doc.moveDown(0.4).font('Helvetica-Bold').text('Payment terms').font('Helvetica').text(terms.payment_terms); }
  if (terms?.expected_registration_date) doc.text(`Expected registration date: ${new Date(terms.expected_registration_date).toLocaleDateString('en-IN')}`);
  doc.moveDown(2.5);
  doc.text('Purchaser signature', 40, doc.y, { continued: false });
  doc.text(`For ${company.company_name}`, 380, doc.y - 11);
  doc.end();
}));

// =================== Registrations (spec 3.11) ===================
r.get('/registrations', requirePerm('registrations.view'), ah(async (req, res) => {
  const q = req.query;
  if (q.view === 'pending' || q.view === 'overdue') {
    const rows = await db.query(`SELECT b.id AS booking_id, b.booking_number, b.booking_date, b.status, c.name AS customer_name, c.mobile, pr.name AS project_name, l.name AS layout_name,
        pln.plot_label AS site_number, bp.id AS booking_plot_id, bp.amount, bt.expected_registration_date,
        CASE WHEN bt.expected_registration_date < CAST(SYSUTCDATETIME() AS DATE) THEN 1 ELSE 0 END AS overdue
      FROM booking_plots bp JOIN bookings b ON b.id=bp.booking_id JOIN plots pl ON pl.id=bp.plot_id JOIN customers c ON c.id=b.customer_id
      JOIN projects pr ON pr.id=b.project_id JOIN layouts l ON l.id=b.layout_id LEFT JOIN booking_terms bt ON bt.booking_id=b.id ${plotLabel('pl')}
      WHERE b.tenant_id=@t AND bp.is_active=1 AND b.status IN ('BOOKED','AGREEMENT_COMPLETED','PARTIALLY_REGISTERED')
        AND NOT EXISTS (SELECT 1 FROM registrations rg WHERE rg.booking_plot_id=bp.id)
        AND (@p IS NULL OR b.project_id=@p) AND ${bookingScope(req)}
        ${q.view === 'overdue' ? 'AND bt.expected_registration_date < CAST(SYSUTCDATETIME() AS DATE)' : ''}
      ORDER BY bt.expected_registration_date, b.booking_date`, { t: req.tenantId, p: q.project_id || null });
    if (await maybeExport(req, res, { filename: `registrations-${q.view}`, title: q.view === 'overdue' ? 'Registration overdue' : 'Booked but not registered', rows, columns: [
      { key: 'booking_number', header: 'Booking', width: 16 }, { key: 'booking_date', header: 'Booked on' }, { key: 'customer_name', header: 'Customer', width: 20 },
      { key: 'project_name', header: 'Project' }, { key: 'site_number', header: 'Site' }, { key: 'amount', header: 'Amount', money: true }, { key: 'expected_registration_date', header: 'Expected' }] })) return;
    return res.json({ data: rows, total: rows.length, page: 1, page_size: rows.length });
  }
  const w = new Where('rg.tenant_id=@t', { t: req.tenantId }).add('b.project_id=?', q.project_id).add('rg.registration_date >= ?', q.from).add('rg.registration_date <= ?', q.to)
    .add('(rg.registration_number LIKE ? OR b.booking_number LIKE ? OR c.name LIKE ?)', q.q ? `%${q.q}%` : null).raw(bookingScope(req));
  const out = await paginate(db, {
    select: `rg.*, b.booking_number, c.name AS customer_name, pr.name AS project_name, l.name AS layout_name, pln.plot_label AS site_number`,
    from: `FROM registrations rg JOIN bookings b ON b.id=rg.booking_id JOIN booking_plots bp ON bp.id=rg.booking_plot_id JOIN plots pl ON pl.id=bp.plot_id
      JOIN customers c ON c.id=b.customer_id JOIN projects pr ON pr.id=b.project_id JOIN layouts l ON l.id=b.layout_id ${plotLabel('pl')} ${w.sql}`,
    params: w.params, q, all: q.all === '1', order: 'ORDER BY rg.registration_date DESC',
  });
  if (await maybeExport(req, res, { filename: 'registrations', title: 'Completed registrations', rows: out.data, columns: [
    { key: 'registration_number', header: 'Reg. No', width: 16 }, { key: 'registration_date', header: 'Date' }, { key: 'sro_name', header: 'SRO', width: 16 },
    { key: 'booking_number', header: 'Booking' }, { key: 'customer_name', header: 'Customer', width: 20 }, { key: 'project_name', header: 'Project' },
    { key: 'site_number', header: 'Site' }, { key: 'registration_value', header: 'Value', money: true }] })) return;
  res.json(out);
}));

const regSchema = z.object({
  booking_id: zs.reqUuid(), booking_plot_id: zs.reqUuid(), registration_number: zs.reqStr(60), registration_date: zs.reqDate(), sro_name: zs.reqStr(150),
  deed_reference: zs.str(100), registration_value: zs.nonNeg(), deed_document_id: zs.uuid(), remarks: zs.str(1000),
});
async function syncBookingRegStatus(tx, req, bk) {
  const s = await tx.one('SELECT COUNT(*) AS total, SUM(CASE WHEN rg.id IS NULL THEN 0 ELSE 1 END) AS done FROM booking_plots bp LEFT JOIN registrations rg ON rg.booking_plot_id=bp.id WHERE bp.booking_id=@b AND bp.is_active=1', { b: bk.id });
  const ns = s.done >= s.total ? 'REGISTERED' : 'PARTIALLY_REGISTERED';
  if (ns !== bk.status) {
    await tx.exec('UPDATE bookings SET status=@s, updated_at=SYSUTCDATETIME() WHERE id=@b', { s: ns, b: bk.id });
    await logBookingStatus(tx, req, bk.id, bk.status, ns, 'Registration recorded');
  }
}
r.post('/registrations', requirePerm('registrations.create'), ah(async (req, res) => {
  const b = parse(regSchema, req.body);
  const bk = await getBooking(req, b.booking_id);
  if (!['BOOKED', 'AGREEMENT_COMPLETED', 'PARTIALLY_REGISTERED'].includes(bk.status)) throw unprocessable(`Cannot register a booking in status ${bk.status}`);
  const row = await withTx(async tx => {
    const bp = await tx.one('SELECT * FROM booking_plots WHERE id=@id AND booking_id=@b AND is_active=1', { id: b.booking_plot_id, b: bk.id });
    if (!bp) throw badRequest('Plot allocation not found on this booking');
    if (b.deed_document_id) await ensureOwned(tx, 'documents', b.deed_document_id, req.tenantId, 'Deed document');
    const rg = await tx.one(`INSERT INTO registrations(tenant_id,booking_id,booking_plot_id,registration_number,registration_date,sro_name,deed_reference,registration_value,deed_document_id,remarks,created_by)
      OUTPUT inserted.* VALUES (@t,@b,@bp,@n,@d,@s,@dr,@v,@doc,@r,@u)`,
    { t: req.tenantId, b: bk.id, bp: bp.id, n: b.registration_number, d: b.registration_date, s: b.sro_name, dr: b.deed_reference, v: b.registration_value, doc: b.deed_document_id, r: b.remarks, u: req.user.id });
    const plot = await tx.one('SELECT * FROM plots WITH (UPDLOCK) WHERE id=@p', { p: bp.plot_id });
    await setPlotStatus(tx, req, plot, 'REGISTERED', `Registered ${b.registration_number}`, 'REGISTRATION', rg.id);
    await syncBookingRegStatus(tx, req, bk);
    return rg;
  });
  await audit(req, 'CREATE', 'registration', row.id, null, b);
  res.status(201).json(row);
}));
r.put('/registrations/:id', requirePerm('registrations.edit'), ah(async (req, res) => {
  const b = parse(regSchema.omit({ booking_id: true, booking_plot_id: true }), req.body);
  const before = await ensureOwned(db, 'registrations', req.params.id, req.tenantId);
  if (b.deed_document_id) await ensureOwned(db, 'documents', b.deed_document_id, req.tenantId, 'Deed document');
  await db.exec(`UPDATE registrations SET registration_number=@n, registration_date=@d, sro_name=@s, deed_reference=@dr, registration_value=@v, deed_document_id=@doc, remarks=@r,
    updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id`, { n: b.registration_number, d: b.registration_date, s: b.sro_name, dr: b.deed_reference, v: b.registration_value, doc: b.deed_document_id, r: b.remarks, u: req.user.id, id: before.id });
  await audit(req, 'UPDATE', 'registration', before.id, before, b);
  res.json({ ok: true });
}));

export default r;
