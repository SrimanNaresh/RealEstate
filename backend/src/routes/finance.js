import { Router } from 'express';
import { db, withTx } from '../db.js';
import { ah, notFound, badRequest, unprocessable, forbidden } from '../utils/errors.js';
import { parse, z, zs } from '../utils/validate.js';
import { requirePerm, requireTenant } from '../middleware/auth.js';
import { audit } from '../utils/audit.js';
import { paginate, sortClause, Where } from '../utils/query.js';
import { maybeExport, startPdf, pdfTable, fmtMoney, sendXlsx } from '../utils/export.js';
import { nextNumber } from '../utils/numbering.js';
import { ensureOwned, bookingBalance, getSetting } from '../services/common.js';
import { resolveRule, calcCommission, BASIS } from '../services/commission.js';
import { scopeFilter } from '../services/scope.js';
import { round2, toPaise, fromPaise } from '../utils/money.js';
import { releasePlots } from './bookings.js';

const r = Router();
r.use(requireTenant);

export const MODES = ['CASH', 'UPI', 'NEFT_RTGS', 'IMPS', 'CHEQUE', 'BANK_TRANSFER', 'OTHER'];
const idemKey = req => req.headers['idempotency-key']?.toString().slice(0, 100) || null;

// =================== Receipts (spec 3.12 / 6.6) ===================
const allocSchema = z.array(z.object({ booking_id: zs.reqUuid(), amount: zs.positive() }));
const receiptSchema = z.object({
  receipt_date: zs.reqDate(), customer_id: zs.reqUuid(), amount: zs.positive(), payment_mode: z.enum(MODES), reference_number: zs.str(100),
  bank_name: zs.str(100), instrument_date: zs.date(), remarks: zs.str(1000), allocations: allocSchema.default([]), replaces_receipt_id: zs.uuid(),
});

async function applyAllocations(tx, req, receipt, allocations) {
  const already = Number((await tx.one('SELECT COALESCE(SUM(allocated_amount),0) AS s FROM receipt_allocations WHERE receipt_id=@r', { r: receipt.id })).s);
  const adding = fromPaise(allocations.reduce((s, a) => s + toPaise(a.amount), 0));
  if (toPaise(already + adding) > toPaise(receipt.amount)) throw unprocessable(`Allocations (${fmtMoney(already + adding)}) cannot exceed the receipt amount (${fmtMoney(receipt.amount)})`);
  const ids = allocations.map(a => a.booking_id.toLowerCase());
  if (new Set(ids).size !== ids.length) throw badRequest('A booking appears more than once in the allocation');
  for (const a of allocations) {
    const bk = await tx.one(`SELECT b.* FROM bookings b WITH (UPDLOCK) WHERE b.id=@b AND b.tenant_id=@t
      AND (b.customer_id=@c OR EXISTS (SELECT 1 FROM booking_customers bc WHERE bc.booking_id=b.id AND bc.customer_id=@c))`, { b: a.booking_id, t: req.tenantId, c: receipt.customer_id });
    if (!bk) throw badRequest('Booking not found for this customer');
    if (['CANCELLED', 'CANCELLATION_PENDING'].includes(bk.status)) throw unprocessable(`Booking ${bk.booking_number} is ${bk.status.toLowerCase().replace('_', ' ')}`);
    const bal = await bookingBalance(tx, req.tenantId, bk.id);
    if (toPaise(a.amount) > toPaise(bal.outstanding)) throw unprocessable(`Allocation to ${bk.booking_number} (${fmtMoney(a.amount)}) exceeds its outstanding (${fmtMoney(bal.outstanding)})`);
    await tx.exec('INSERT INTO receipt_allocations(tenant_id,receipt_id,booking_id,allocated_amount,created_by) VALUES (@t,@r,@b,@a,@u)',
      { t: req.tenantId, r: receipt.id, b: bk.id, a: round2(a.amount), u: req.user.id });
  }
}

/** Every mode but cash needs its reference. */
export function checkReference(b) {
  if (['CHEQUE', 'NEFT_RTGS', 'IMPS', 'UPI', 'BANK_TRANSFER'].includes(b.payment_mode) && !b.reference_number) throw badRequest('Reference / UTR / cheque number is required for this payment mode');
}

/** Post a receipt with its allocations inside a transaction. */
export async function createReceipt(tx, req, b, idem = null) {
  await ensureOwned(tx, 'customers', b.customer_id, req.tenantId, 'Customer');
  if (b.replaces_receipt_id) {
    const old = await ensureOwned(tx, 'receipts', b.replaces_receipt_id, req.tenantId, 'Replaced receipt');
    if (old.status !== 'REVERSED') throw unprocessable('Only a reversed receipt can be replaced');
  }
  const num = await nextNumber(tx, req.tenantId, 'RECEIPT', b.receipt_date);
  const rc = await tx.one(`INSERT INTO receipts(tenant_id,receipt_number,receipt_date,customer_id,amount,payment_mode,reference_number,bank_name,instrument_date,remarks,status,replaces_receipt_id,idempotency_key,created_by)
    OUTPUT inserted.* VALUES (@t,@n,@d,@c,@a,@m,@ref,@bn,@id,@r,'POSTED',@rep,@k,@u)`,
  { t: req.tenantId, n: num, d: b.receipt_date, c: b.customer_id, a: round2(b.amount), m: b.payment_mode, ref: b.reference_number, bn: b.bank_name, id: b.instrument_date, r: b.remarks, rep: b.replaces_receipt_id, k: idem, u: req.user.id });
  await applyAllocations(tx, req, rc, b.allocations);
  await audit(req, 'POST', 'receipt', rc.id, null, { receipt_number: num, ...b }, tx);
  return rc;
}

r.post('/receipts', requirePerm('receipts.create'), ah(async (req, res) => {
  const b = parse(receiptSchema, req.body);
  checkReference(b);
  const idem = idemKey(req);
  if (idem) {
    const prior = await db.one('SELECT id, receipt_number FROM receipts WHERE tenant_id=@t AND idempotency_key=@k', { t: req.tenantId, k: idem });
    if (prior) return res.json({ ...prior, idempotent_replay: true });
  }
  const row = await withTx(tx => createReceipt(tx, req, b, idem));
  res.status(201).json(row);
}));

r.get('/receipts', requirePerm('receipts.view'), ah(async (req, res) => {
  const q = req.query;
  const w = new Where('r.tenant_id=@t', { t: req.tenantId }).add('r.customer_id=?', q.customer_id).add('r.status=?', q.status).add('r.payment_mode=?', q.payment_mode)
    .add('r.receipt_date >= ?', q.from).add('r.receipt_date <= ?', q.to)
    .add('EXISTS (SELECT 1 FROM receipt_allocations ra JOIN bookings b ON b.id=ra.booking_id WHERE ra.receipt_id=r.id AND b.project_id=?)', q.project_id)
    .add('EXISTS (SELECT 1 FROM receipt_allocations ra WHERE ra.receipt_id=r.id AND ra.booking_id=?)', q.booking_id)
    .add('(r.receipt_number LIKE ? OR c.name LIKE ? OR r.reference_number LIKE ?)', q.q ? `%${q.q}%` : null);
  const out = await paginate(db, {
    select: `r.*, c.name AS customer_name, c.mobile AS customer_mobile,
      COALESCE((SELECT SUM(allocated_amount) FROM receipt_allocations ra WHERE ra.receipt_id=r.id),0) AS allocated,
      (SELECT STRING_AGG(b.booking_number, ', ') FROM receipt_allocations ra JOIN bookings b ON b.id=ra.booking_id WHERE ra.receipt_id=r.id) AS bookings`,
    from: `FROM receipts r JOIN customers c ON c.id=r.customer_id ${w.sql}`, params: w.params, q, all: q.all === '1',
    order: sortClause(q, { date: 'r.receipt_date', number: 'r.receipt_number', amount: 'r.amount', customer: 'c.name' }, 'r.receipt_date DESC, r.created_at DESC'),
  });
  out.data = out.data.map(x => ({ ...x, unallocated: round2(Number(x.amount) - Number(x.allocated)) }));
  if (await maybeExport(req, res, { filename: 'receipts', title: 'Receipt register', rows: out.data, columns: [
    { key: 'receipt_number', header: 'Receipt No', width: 16 }, { key: 'receipt_date', header: 'Date' }, { key: 'customer_name', header: 'Customer', width: 20 },
    { key: 'payment_mode', header: 'Mode' }, { key: 'reference_number', header: 'Reference' }, { key: 'amount', header: 'Amount', money: true },
    { key: 'allocated', header: 'Allocated', money: true }, { key: 'bookings', header: 'Bookings', width: 20 }, { key: 'status', header: 'Status' }] })) return;
  res.json(out);
}));

async function getReceipt(req, id) {
  const rc = await db.one(`SELECT r.*, c.name AS customer_name, c.mobile AS customer_mobile, c.address AS customer_address, u.name AS created_by_name, rv.name AS reversed_by_name
    FROM receipts r JOIN customers c ON c.id=r.customer_id LEFT JOIN users u ON u.id=r.created_by LEFT JOIN users rv ON rv.id=r.reversed_by WHERE r.id=@id AND r.tenant_id=@t`, { id, t: req.tenantId });
  if (!rc) throw notFound('Receipt not found');
  rc.allocations = await db.query(`SELECT ra.*, b.booking_number, b.final_amount, pr.name AS project_name FROM receipt_allocations ra JOIN bookings b ON b.id=ra.booking_id
    JOIN projects pr ON pr.id=b.project_id WHERE ra.receipt_id=@r`, { r: rc.id });
  rc.allocated = round2(rc.allocations.reduce((s, a) => s + Number(a.allocated_amount), 0));
  rc.unallocated = round2(Number(rc.amount) - rc.allocated);
  rc.refunds = await db.query('SELECT * FROM refunds WHERE receipt_id=@r', { r: rc.id });
  return rc;
}
r.get('/receipts/:id', requirePerm('receipts.view'), ah(async (req, res) => { res.json(await getReceipt(req, req.params.id)); }));

r.post('/receipts/:id/allocations', requirePerm('receipts.create', 'receipts.edit'), ah(async (req, res) => {
  const b = parse(z.object({ allocations: allocSchema.min(1) }), req.body);
  await withTx(async tx => {
    const rc = await tx.one('SELECT * FROM receipts WITH (UPDLOCK) WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
    if (!rc) throw notFound();
    if (rc.status !== 'POSTED') throw unprocessable('Only posted receipts can be allocated');
    await applyAllocations(tx, req, rc, b.allocations);
    await audit(req, 'ALLOCATE', 'receipt', rc.id, null, b, tx);
  });
  res.json({ ok: true });
}));

// Posted receipts are immutable; corrections = reversal + replacement.
r.post('/receipts/:id/reverse', requirePerm('receipts.cancel'), ah(async (req, res) => {
  const b = parse(z.object({ reason: zs.reqStr(500) }), req.body);
  await withTx(async tx => {
    const rc = await tx.one('SELECT * FROM receipts WITH (UPDLOCK) WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
    if (!rc) throw notFound();
    if (rc.status !== 'POSTED') throw unprocessable('Receipt is not posted');
    const refunds = await tx.one("SELECT COUNT(*) AS n FROM refunds WHERE receipt_id=@r AND status IN ('APPROVED','PAID')", { r: rc.id });
    if (refunds.n) throw unprocessable('Receipt has approved/paid refunds; reverse those first');
    await tx.exec("UPDATE receipts SET status='REVERSED', reversal_reason=@r, reversed_at=SYSUTCDATETIME(), reversed_by=@u WHERE id=@id", { r: b.reason, u: req.user.id, id: rc.id });
    await audit(req, 'REVERSE', 'receipt', rc.id, { status: 'POSTED' }, b, tx);
  });
  res.json({ ok: true });
}));

r.get('/receipts/:id/pdf', requirePerm('receipts.view'), ah(async (req, res) => {
  const rc = await getReceipt(req, req.params.id);
  const company = await db.one('SELECT * FROM tenants WHERE id=@t', { t: req.tenantId });
  const doc = startPdf(res, `receipt-${rc.receipt_number.replace(/\//g, '-')}`, { company, title: rc.status === 'REVERSED' ? 'PAYMENT RECEIPT (REVERSED)' : 'PAYMENT RECEIPT' });
  doc.font('Helvetica').fontSize(10);
  doc.text(`Receipt No: ${rc.receipt_number}`, { continued: true }).text(`Date: ${new Date(rc.receipt_date).toLocaleDateString('en-IN')}`, { align: 'right' });
  doc.moveDown(0.5);
  doc.text(`Received with thanks from ${rc.customer_name}${rc.customer_mobile ? ` (${rc.customer_mobile})` : ''} the sum of`);
  doc.font('Helvetica-Bold').fontSize(14).text(`Rs. ${fmtMoney(rc.amount)}`).font('Helvetica').fontSize(10);
  doc.text(`(${amountInWords(Number(rc.amount))})`);
  doc.text(`by ${rc.payment_mode.replace('_', '/')}${rc.reference_number ? `, reference ${rc.reference_number}` : ''}${rc.bank_name ? `, ${rc.bank_name}` : ''}${rc.instrument_date ? ` dated ${new Date(rc.instrument_date).toLocaleDateString('en-IN')}` : ''}.`);
  doc.moveDown(0.6);
  if (rc.allocations.length) {
    doc.font('Helvetica-Bold').text('Allocated towards').font('Helvetica');
    pdfTable(doc, [{ key: 'booking_number', header: 'Booking', width: 20 }, { key: 'project_name', header: 'Project', width: 30 }, { key: 'allocated_amount', header: 'Amount', width: 18, money: true }], rc.allocations);
  }
  if (rc.unallocated > 0) doc.text(`Unallocated advance: Rs. ${fmtMoney(rc.unallocated)}`);
  if (rc.status === 'REVERSED') doc.fillColor('#b00020').text(`REVERSED: ${rc.reversal_reason}`).fillColor('#000000');
  doc.moveDown(1.5);
  doc.text(`For ${company.company_name}`, { align: 'right' }).moveDown(1.5).text('Authorised signatory', { align: 'right' });
  doc.fontSize(7).fillColor('#666666').text('Cheque / instrument receipts are subject to realisation.', 36, doc.page.height - 60);
  doc.end();
}));

function amountInWords(n) {
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const t = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = x => (x < 20 ? a[x] : `${t[Math.floor(x / 10)]}${x % 10 ? ' ' + a[x % 10] : ''}`);
  const three = x => (x >= 100 ? `${a[Math.floor(x / 100)]} Hundred${x % 100 ? ' ' + two(x % 100) : ''}` : two(x));
  const words = x => {
    if (x === 0) return 'Zero';
    const parts = [];
    const cr = Math.floor(x / 1e7); x %= 1e7; const lk = Math.floor(x / 1e5); x %= 1e5; const th = Math.floor(x / 1e3); x %= 1e3;
    if (cr) parts.push(`${words(cr)} Crore`); if (lk) parts.push(`${two(lk)} Lakh`); if (th) parts.push(`${two(th)} Thousand`); if (x) parts.push(three(x));
    return parts.join(' ');
  };
  const rupees = Math.floor(n); const paise = Math.round((n - rupees) * 100);
  return `Rupees ${words(rupees)}${paise ? ` and ${two(paise)} Paise` : ''} Only`;
}

// GET /customers/:id/statement - ledger with running balance
r.get('/customers/:id/statement', requirePerm('receipts.view', 'customers.view'), ah(async (req, res) => {
  const c = await ensureOwned(db, 'customers', req.params.id, req.tenantId);
  const p = { c: c.id, t: req.tenantId };
  const lines = await db.query(`
    SELECT b.booking_date AS date, b.created_at AS ts, 'BOOKING' AS type, b.booking_number AS ref, CONCAT('Booking - ', pr.name) AS particulars, b.final_amount AS debit, 0 AS credit
      FROM bookings b JOIN projects pr ON pr.id=b.project_id WHERE b.tenant_id=@t AND b.customer_id=@c
    UNION ALL SELECT bc2.cancellation_date, bc2.approved_at, 'CANCELLATION', b.booking_number, CONCAT('Cancellation (deduction ', FORMAT(bc2.deduction_amount,'N2'), ')'), 0, b.final_amount - bc2.deduction_amount
      FROM booking_cancellations bc2 JOIN bookings b ON b.id=bc2.booking_id WHERE bc2.tenant_id=@t AND b.customer_id=@c AND bc2.status='APPROVED'
    UNION ALL SELECT r.receipt_date, r.created_at, 'RECEIPT', r.receipt_number, CONCAT('Receipt - ', r.payment_mode, COALESCE(' '+r.reference_number,'')), 0, r.amount
      FROM receipts r WHERE r.tenant_id=@t AND r.customer_id=@c AND r.status IN ('POSTED','REVERSED')
    UNION ALL SELECT CAST(r.reversed_at AS DATE), r.reversed_at, 'REVERSAL', r.receipt_number, CONCAT('Reversal - ', r.reversal_reason), r.amount, 0
      FROM receipts r WHERE r.tenant_id=@t AND r.customer_id=@c AND r.status='REVERSED'
    UNION ALL SELECT rf.refund_date, rf.paid_at, 'REFUND', rf.refund_number, CONCAT('Refund paid - ', rf.reason), rf.amount, 0
      FROM refunds rf WHERE rf.tenant_id=@t AND rf.customer_id=@c AND rf.status='PAID'
    ORDER BY date, ts`, p);
  let bal = 0;
  const rows = lines.map(l => { bal = round2(bal + Number(l.debit) - Number(l.credit)); return { ...l, balance: bal }; });
  const bookings = await db.query("SELECT id, booking_number FROM bookings WHERE tenant_id=@t AND customer_id=@c AND status<>'CANCELLED'", p);
  const outstanding = [];
  for (const b of bookings) outstanding.push({ ...b, ...(await bookingBalance(db, req.tenantId, b.id)) });
  const unallocated = await db.one(`SELECT COALESCE(SUM(r.amount - COALESCE(a.s,0)),0) AS u
    FROM receipts r OUTER APPLY (SELECT SUM(allocated_amount) AS s FROM receipt_allocations ra WHERE ra.receipt_id=r.id) a WHERE r.tenant_id=@t AND r.customer_id=@c AND r.status='POSTED'`, p);
  const out = { customer: { id: c.id, name: c.name, customer_code: c.customer_code, mobile: c.mobile, address: c.address }, lines: rows, closing_balance: bal, bookings: outstanding, unallocated_receipts: Number(unallocated.u) };
  const cols = [{ key: 'date', header: 'Date', width: 10 }, { key: 'type', header: 'Type', width: 10 }, { key: 'ref', header: 'Ref', width: 14 }, { key: 'particulars', header: 'Particulars', width: 30 },
    { key: 'debit', header: 'Debit', width: 12, money: true }, { key: 'credit', header: 'Credit', width: 12, money: true }, { key: 'balance', header: 'Balance', width: 12, money: true }];
  if (req.query.format === 'xlsx') return sendXlsx(res, `statement-${c.customer_code}`, 'Statement', cols, rows);
  if (req.query.format === 'pdf') {
    const company = await db.one('SELECT * FROM tenants WHERE id=@t', { t: req.tenantId });
    const doc = startPdf(res, `statement-${c.customer_code}`, { company, title: 'CUSTOMER STATEMENT', subtitle: `${c.name} (${c.customer_code}) - ${c.mobile}` });
    pdfTable(doc, cols, rows);
    doc.font('Helvetica-Bold').fontSize(9).text(`Closing balance: Rs. ${fmtMoney(bal)}`);
    if (outstanding.length) { doc.moveDown(0.5).text('Booking-wise outstanding').font('Helvetica'); pdfTable(doc, [{ key: 'booking_number', header: 'Booking', width: 16 }, { key: 'final_amount', header: 'Value', money: true }, { key: 'net_collected', header: 'Collected', money: true }, { key: 'outstanding', header: 'Outstanding', money: true }], outstanding); }
    doc.end();
    return;
  }
  res.json(out);
}));

// =================== Refunds ===================
r.get('/refunds', requirePerm('refunds.view'), ah(async (req, res) => {
  const q = req.query;
  const w = new Where('rf.tenant_id=@t', { t: req.tenantId }).add('rf.status=?', q.status).add('rf.customer_id=?', q.customer_id).add('rf.booking_id=?', q.booking_id)
    .add('rf.refund_date >= ?', q.from).add('rf.refund_date <= ?', q.to).add('(rf.refund_number LIKE ? OR c.name LIKE ?)', q.q ? `%${q.q}%` : null);
  const out = await paginate(db, {
    select: 'rf.*, c.name AS customer_name, b.booking_number, r.receipt_number, au.name AS approved_by_name',
    from: `FROM refunds rf JOIN customers c ON c.id=rf.customer_id LEFT JOIN bookings b ON b.id=rf.booking_id LEFT JOIN receipts r ON r.id=rf.receipt_id LEFT JOIN users au ON au.id=rf.approved_by ${w.sql}`,
    params: w.params, q, all: q.all === '1', order: 'ORDER BY rf.refund_date DESC, rf.created_at DESC',
  });
  if (await maybeExport(req, res, { filename: 'refunds', title: 'Refund register', rows: out.data, columns: [
    { key: 'refund_number', header: 'Refund No', width: 16 }, { key: 'refund_date', header: 'Date' }, { key: 'customer_name', header: 'Customer', width: 20 },
    { key: 'booking_number', header: 'Booking' }, { key: 'receipt_number', header: 'Receipt' }, { key: 'amount', header: 'Amount', money: true }, { key: 'reason', header: 'Reason', width: 24 }, { key: 'status', header: 'Status' }] })) return;
  res.json(out);
}));

async function refundableForBooking(tx, tenantId, bookingId, excludeRefundId) {
  const bal = await bookingBalance(tx, tenantId, bookingId);
  const pending = await tx.one("SELECT COALESCE(SUM(amount),0) AS s FROM refunds WHERE booking_id=@b AND status IN ('REQUESTED','APPROVED') AND (@x IS NULL OR id<>@x)", { b: bookingId, x: excludeRefundId || null });
  return round2(bal.net_collected - Number(pending.s));
}

r.post('/refunds', requirePerm('refunds.create'), ah(async (req, res) => {
  const b = parse(z.object({ refund_date: zs.reqDate(), customer_id: zs.reqUuid(), booking_id: zs.uuid(), receipt_id: zs.uuid(), amount: zs.positive(), reason: zs.reqStr(1000),
    payment_mode: zs.enumOpt(MODES), reference_number: zs.str(100) }), req.body);
  if (!b.booking_id && !b.receipt_id) throw badRequest('Link the refund to a booking or a receipt');
  const needApproval = (await getSetting(db, req.tenantId, 'refund_requires_approval', 'true')) === 'true';
  const row = await withTx(async tx => {
    await ensureOwned(tx, 'customers', b.customer_id, req.tenantId, 'Customer');
    if (b.booking_id) {
      const bk = await ensureOwned(tx, 'bookings', b.booking_id, req.tenantId, 'Booking');
      const isBuyer = await tx.one('SELECT 1 AS x FROM booking_customers WHERE booking_id=@b AND customer_id=@c', { b: bk.id, c: b.customer_id });
      if (!isBuyer) throw badRequest('Customer is not a purchaser on this booking');
      const max = await refundableForBooking(tx, req.tenantId, bk.id);
      if (toPaise(b.amount) > toPaise(max)) throw unprocessable(`Refund exceeds the refundable amount for ${bk.booking_number} (${fmtMoney(max)})`);
    }
    if (b.receipt_id) {
      const rc = await ensureOwned(tx, 'receipts', b.receipt_id, req.tenantId, 'Receipt');
      if (rc.status !== 'POSTED') throw unprocessable('Receipt is not posted');
      if (rc.customer_id.toLowerCase() !== b.customer_id.toLowerCase()) throw badRequest('Receipt belongs to a different customer');
      const used = await tx.one("SELECT COALESCE(SUM(amount),0) AS s FROM refunds WHERE receipt_id=@r AND status IN ('REQUESTED','APPROVED','PAID')", { r: rc.id });
      if (toPaise(Number(used.s) + b.amount) > toPaise(rc.amount)) throw unprocessable('Refund exceeds the receipt amount');
    }
    const num = await nextNumber(tx, req.tenantId, 'REFUND', b.refund_date);
    const rf = await tx.one(`INSERT INTO refunds(tenant_id,refund_number,refund_date,customer_id,receipt_id,booking_id,amount,payment_mode,reference_number,reason,status,approved_by,approved_at,idempotency_key,created_by)
      OUTPUT inserted.* VALUES (@t,@n,@d,@c,@r,@b,@a,@m,@ref,@re,@s,@ab,@aa,@k,@u)`,
    { t: req.tenantId, n: num, d: b.refund_date, c: b.customer_id, r: b.receipt_id, b: b.booking_id, a: round2(b.amount), m: b.payment_mode, ref: b.reference_number, re: b.reason,
      s: needApproval ? 'REQUESTED' : 'APPROVED', ab: needApproval ? null : req.user.id, aa: needApproval ? null : new Date(), k: idemKey(req), u: req.user.id });
    await audit(req, 'CREATE', 'refund', rf.id, null, b, tx);
    return rf;
  });
  res.status(201).json(row);
}));

async function refundAction(req, action, body) {
  return withTx(async tx => {
    const rf = await tx.one('SELECT * FROM refunds WITH (UPDLOCK) WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
    if (!rf) throw notFound();
    if (action === 'approve') {
      if (rf.status !== 'REQUESTED') throw unprocessable('Only requested refunds can be approved');
      if (rf.created_by?.toLowerCase() === req.user.id.toLowerCase() && !req.perms.has('refunds.admin')) throw forbidden('A different user must approve this refund');
      if (rf.booking_id) {
        const max = await refundableForBooking(tx, req.tenantId, rf.booking_id, rf.id);
        if (toPaise(rf.amount) > toPaise(max)) throw unprocessable(`Refund exceeds refundable amount (${fmtMoney(max)})`);
      }
      await tx.exec("UPDATE refunds SET status='APPROVED', approved_by=@u, approved_at=SYSUTCDATETIME(), decision_remarks=@r WHERE id=@id", { u: req.user.id, r: body.remarks, id: rf.id });
    } else if (action === 'reject') {
      if (!['REQUESTED', 'APPROVED'].includes(rf.status)) throw unprocessable('Refund cannot be rejected now');
      await tx.exec("UPDATE refunds SET status='REJECTED', approved_by=@u, approved_at=SYSUTCDATETIME(), decision_remarks=@r WHERE id=@id", { u: req.user.id, r: body.remarks, id: rf.id });
    } else if (action === 'pay') {
      if (rf.status !== 'APPROVED') throw unprocessable('Refund must be approved before payment');
      await tx.exec(`UPDATE refunds SET status='PAID', paid_by=@u, paid_at=SYSUTCDATETIME(), payment_mode=COALESCE(@m,payment_mode), reference_number=COALESCE(@ref,reference_number),
        refund_date=COALESCE(@d,refund_date) WHERE id=@id`, { u: req.user.id, m: body.payment_mode, ref: body.reference_number, d: body.paid_date, id: rf.id });
      // Settlement complete -> release plots of the cancelled booking if requested.
      if (rf.cancellation_id) {
        const c = await tx.one('SELECT bc.*, b.status AS booking_status FROM booking_cancellations bc JOIN bookings b ON b.id=bc.booking_id WHERE bc.id=@c', { c: rf.cancellation_id });
        const open = await tx.one("SELECT COUNT(*) AS n FROM refunds WHERE cancellation_id=@c AND status IN ('REQUESTED','APPROVED')", { c: c.id });
        if (c.release_plots && c.booking_status === 'CANCELLED' && !open.n) {
          const bk = await tx.one('SELECT * FROM bookings WHERE id=@b', { b: c.booking_id });
          await releasePlots(tx, req, bk, `Released after refund ${rf.refund_number} paid`);
        }
      }
    } else if (action === 'reverse') {
      if (rf.status !== 'PAID') throw unprocessable('Only paid refunds can be reversed');
      await tx.exec("UPDATE refunds SET status='REVERSED', decision_remarks=CONCAT(COALESCE(decision_remarks+' | ',''),'Reversed: ',@r) WHERE id=@id", { r: body.remarks, id: rf.id });
    }
    await audit(req, action.toUpperCase(), 'refund', rf.id, { status: rf.status }, body, tx);
  });
}
r.post('/refunds/:id/approve', requirePerm('refunds.approve'), ah(async (req, res) => { await refundAction(req, 'approve', parse(z.object({ remarks: zs.str(500) }), req.body)); res.json({ ok: true }); }));
r.post('/refunds/:id/reject', requirePerm('refunds.approve'), ah(async (req, res) => { await refundAction(req, 'reject', parse(z.object({ remarks: zs.reqStr(500) }), req.body)); res.json({ ok: true }); }));
r.post('/refunds/:id/pay', requirePerm('refunds.create', 'refunds.edit'), ah(async (req, res) => {
  await refundAction(req, 'pay', parse(z.object({ payment_mode: z.enum(MODES), reference_number: zs.str(100), paid_date: zs.date() }), req.body)); res.json({ ok: true });
}));
r.post('/refunds/:id/reverse', requirePerm('refunds.cancel'), ah(async (req, res) => { await refundAction(req, 'reverse', parse(z.object({ remarks: zs.reqStr(500) }), req.body)); res.json({ ok: true }); }));

// =================== Expenses (spec 3.15) ===================
const expenseSchema = z.object({
  expense_date: zs.reqDate(), project_id: zs.uuid(), category_id: zs.reqUuid(), payee: zs.reqStr(200), amount: zs.positive(),
  payment_mode: zs.enumOpt(MODES), reference_number: zs.str(100), remarks: zs.str(1000),
});
r.get('/expenses', requirePerm('expenses.view'), ah(async (req, res) => {
  const q = req.query;
  const w = new Where('x.tenant_id=@t', { t: req.tenantId }).add('x.project_id=?', q.project_id).add('x.category_id=?', q.category_id).add('x.status=?', q.status)
    .add('x.expense_date >= ?', q.from).add('x.expense_date <= ?', q.to).add('(x.expense_number LIKE ? OR x.payee LIKE ? OR x.remarks LIKE ?)', q.q ? `%${q.q}%` : null);
  const out = await paginate(db, {
    select: 'x.*, p.name AS project_name, ec.category_name, au.name AS approved_by_name, cu.name AS created_by_name',
    from: `FROM expenses x LEFT JOIN projects p ON p.id=x.project_id JOIN expense_categories ec ON ec.id=x.category_id LEFT JOIN users au ON au.id=x.approved_by LEFT JOIN users cu ON cu.id=x.created_by ${w.sql}`,
    params: w.params, q, all: q.all === '1',
    order: sortClause(q, { date: 'x.expense_date', amount: 'x.amount', category: 'ec.category_name' }, 'x.expense_date DESC, x.created_at DESC'),
  });
  if (await maybeExport(req, res, { filename: 'expenses', title: 'Expense register', rows: out.data, columns: [
    { key: 'expense_number', header: 'Expense No', width: 16 }, { key: 'expense_date', header: 'Date' }, { key: 'project_name', header: 'Project', width: 18 },
    { key: 'category_name', header: 'Category', width: 16 }, { key: 'payee', header: 'Payee', width: 18 }, { key: 'payment_mode', header: 'Mode' },
    { key: 'amount', header: 'Amount', money: true }, { key: 'status', header: 'Status' }] })) return;
  res.json(out);
}));
r.post('/expenses', requirePerm('expenses.create'), ah(async (req, res) => {
  const b = parse(expenseSchema, req.body);
  const needApproval = (await getSetting(db, req.tenantId, 'expense_requires_approval', 'true')) === 'true';
  const row = await withTx(async tx => {
    if (b.project_id) await ensureOwned(tx, 'projects', b.project_id, req.tenantId, 'Project');
    await ensureOwned(tx, 'expense_categories', b.category_id, req.tenantId, 'Category');
    const num = await nextNumber(tx, req.tenantId, 'EXPENSE', b.expense_date);
    const auto = !needApproval || req.perms.has('expenses.approve');
    const x = await tx.one(`INSERT INTO expenses(tenant_id,expense_number,expense_date,project_id,category_id,payee,amount,payment_mode,reference_number,remarks,status,approved_by,approved_at,created_by)
      OUTPUT inserted.* VALUES (@t,@n,@d,@p,@c,@py,@a,@m,@ref,@r,@s,@ab,@aa,@u)`,
    { t: req.tenantId, n: num, d: b.expense_date, p: b.project_id, c: b.category_id, py: b.payee, a: round2(b.amount), m: b.payment_mode, ref: b.reference_number, r: b.remarks,
      s: auto ? 'APPROVED' : 'PENDING', ab: auto ? req.user.id : null, aa: auto ? new Date() : null, u: req.user.id });
    await audit(req, 'CREATE', 'expense', x.id, null, b, tx);
    return x;
  });
  res.status(201).json(row);
}));
r.put('/expenses/:id', requirePerm('expenses.edit'), ah(async (req, res) => {
  const b = parse(expenseSchema, req.body);
  const before = await ensureOwned(db, 'expenses', req.params.id, req.tenantId);
  if (before.status !== 'PENDING') throw unprocessable('Only pending expenses can be edited; reverse an approved expense instead');
  if (b.project_id) await ensureOwned(db, 'projects', b.project_id, req.tenantId, 'Project');
  await ensureOwned(db, 'expense_categories', b.category_id, req.tenantId, 'Category');
  await db.exec(`UPDATE expenses SET expense_date=@d, project_id=@p, category_id=@c, payee=@py, amount=@a, payment_mode=@m, reference_number=@ref, remarks=@r,
    updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id`, { d: b.expense_date, p: b.project_id, c: b.category_id, py: b.payee, a: round2(b.amount), m: b.payment_mode, ref: b.reference_number, r: b.remarks, u: req.user.id, id: before.id });
  await audit(req, 'UPDATE', 'expense', before.id, before, b);
  res.json({ ok: true });
}));
for (const [action, from, to, perm] of [['approve', ['PENDING'], 'APPROVED', 'expenses.approve'], ['reject', ['PENDING'], 'REJECTED', 'expenses.approve'], ['reverse', ['APPROVED'], 'REVERSED', 'expenses.cancel']]) {
  r.post(`/expenses/:id/${action}`, requirePerm(perm), ah(async (req, res) => {
    const b = parse(z.object({ remarks: action === 'approve' ? zs.str(500) : zs.reqStr(500) }), req.body);
    const x = await ensureOwned(db, 'expenses', req.params.id, req.tenantId);
    if (!from.includes(x.status)) throw unprocessable(`Expense is ${x.status.toLowerCase()}`);
    await db.exec(`UPDATE expenses SET status=@s, approved_by=CASE WHEN @s IN ('APPROVED','REJECTED') THEN @u ELSE approved_by END, approved_at=CASE WHEN @s IN ('APPROVED','REJECTED') THEN SYSUTCDATETIME() ELSE approved_at END,
      remarks=CASE WHEN @r IS NULL THEN remarks ELSE CONCAT(COALESCE(remarks+' | ',''), @act, ': ', @r) END, updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id`,
    { s: to, u: req.user.id, r: b.remarks || null, act: action, id: x.id });
    await audit(req, action.toUpperCase(), 'expense', x.id, { status: x.status }, b);
    res.json({ ok: true });
  }));
}

// =================== Commissions (spec 3.13 / 6.3) ===================
const commissionScope = req => scopeFilter(req, { brokerCol: 'cp.broker_id', employeeCol: null }).replace('1=0', req.dataScope === 'ASSIGNED' ? '1=1' : '1=0');
r.get('/commissions', requirePerm('commissions.view'), ah(async (req, res) => {
  const q = req.query;
  const w = new Where('cp.tenant_id=@t', { t: req.tenantId }).add('cp.broker_id=?', q.broker_id).add('cp.status=?', q.status).add('b.project_id=?', q.project_id)
    .add('b.booking_date >= ?', q.from).add('b.booking_date <= ?', q.to).add('(b.booking_number LIKE ? OR br.name LIKE ?)', q.q ? `%${q.q}%` : null).raw(commissionScope(req));
  const out = await paginate(db, {
    select: `cp.*, b.booking_number, b.booking_date, b.final_amount, b.status AS booking_status, br.name AS broker_name, br.broker_code, pr.name AS project_name, c.name AS customer_name,
      bb.commission_basis, bb.commission_rate, bb.share_percentage, bb.base_amount,
      COALESCE((SELECT SUM(amount) FROM commission_payments x WHERE x.commission_payable_id=cp.id AND x.status='POSTED'),0) AS paid`,
    from: `FROM commission_payables cp JOIN bookings b ON b.id=cp.booking_id JOIN brokers br ON br.id=cp.broker_id JOIN booking_brokers bb ON bb.id=cp.booking_broker_id
      JOIN projects pr ON pr.id=b.project_id JOIN customers c ON c.id=b.customer_id ${w.sql}`,
    params: w.params, q, all: q.all === '1', order: sortClause(q, { date: 'b.booking_date', broker: 'br.name', amount: 'cp.amount' }, 'b.booking_date DESC'),
  });
  out.data = out.data.map(x => ({ ...x, balance: ['REVERSED'].includes(x.status) ? 0 : round2(Number(x.amount) - Number(x.paid)) }));
  if (await maybeExport(req, res, { filename: 'commissions', title: 'Commission register', rows: out.data, columns: [
    { key: 'booking_number', header: 'Booking', width: 16 }, { key: 'booking_date', header: 'Date' }, { key: 'broker_name', header: 'Broker', width: 18 },
    { key: 'project_name', header: 'Project' }, { key: 'commission_basis', header: 'Basis' }, { key: 'commission_rate', header: 'Rate' }, { key: 'share_percentage', header: 'Share %' },
    { key: 'amount', header: 'Payable', money: true }, { key: 'paid', header: 'Paid', money: true }, { key: 'balance', header: 'Balance', money: true }, { key: 'status', header: 'Status' }] })) return;
  res.json(out);
}));

r.post('/commissions/calculate', requirePerm('commissions.view', 'bookings.create'), ah(async (req, res) => {
  const b = parse(z.object({ broker_id: zs.reqUuid(), project_id: zs.reqUuid(), gross_amount: zs.reqNonNeg(), final_amount: zs.reqNonNeg(), plot_count: z.coerce.number().int().min(1).default(1),
    total_area: zs.reqNonNeg(), share_percentage: zs.positive().optional(), commission_basis: zs.enumOpt(BASIS), commission_rate: zs.nonNeg() }), req.body);
  await ensureOwned(db, 'brokers', b.broker_id, req.tenantId, 'Broker');
  const rule = await resolveRule(db, req.tenantId, b.broker_id, b.project_id, b);
  res.json({ ...rule, ...calcCommission(rule, { gross: b.gross_amount, net: b.final_amount, agreed: b.gross_amount, plotCount: b.plot_count, area: b.total_area }, b.share_percentage ?? 100) });
}));

r.post('/commissions/:id/approve', requirePerm('commissions.approve'), ah(async (req, res) => {
  const b = parse(z.object({ remarks: zs.str(500) }), req.body);
  await withTx(async tx => {
    const cp = await tx.one('SELECT cp.*, b.status AS booking_status FROM commission_payables cp WITH (UPDLOCK) JOIN bookings b ON b.id=cp.booking_id WHERE cp.id=@id AND cp.tenant_id=@t', { id: req.params.id, t: req.tenantId });
    if (!cp) throw notFound();
    if (!['DRAFT', 'PENDING_APPROVAL'].includes(cp.status)) throw unprocessable(`Commission is already ${cp.status.toLowerCase()}`);
    if (['CANCELLED', 'CANCELLATION_PENDING'].includes(cp.booking_status)) throw unprocessable('Booking is cancelled or pending cancellation');
    await tx.exec("UPDATE commission_payables SET status='APPROVED', approved_by=@u, approved_at=SYSUTCDATETIME(), remarks=COALESCE(@r,remarks) WHERE id=@id", { u: req.user.id, r: b.remarks, id: cp.id });
    await audit(req, 'APPROVE', 'commission', cp.id, { status: cp.status }, b, tx);
  });
  res.json({ ok: true });
}));

r.get('/commission-payments', requirePerm('commissions.view'), ah(async (req, res) => {
  const q = req.query;
  const w = new Where('x.tenant_id=@t', { t: req.tenantId }).add('x.broker_id=?', q.broker_id).add('x.payment_date >= ?', q.from).add('x.payment_date <= ?', q.to)
    .raw(scopeFilter(req, { brokerCol: 'x.broker_id' }).replace('1=0', req.dataScope === 'ASSIGNED' ? '1=1' : '1=0'));
  const out = await paginate(db, {
    select: 'x.*, br.name AS broker_name, b.booking_number',
    from: `FROM commission_payments x JOIN brokers br ON br.id=x.broker_id JOIN commission_payables cp ON cp.id=x.commission_payable_id JOIN bookings b ON b.id=cp.booking_id ${w.sql}`,
    params: w.params, q, all: q.all === '1', order: 'ORDER BY x.payment_date DESC, x.created_at DESC',
  });
  res.json(out);
}));

r.post('/commission-payments', requirePerm('commissions.create'), ah(async (req, res) => {
  const b = parse(z.object({ commission_payable_id: zs.reqUuid(), amount: zs.positive(), payment_date: zs.reqDate(), payment_mode: zs.enumOpt(MODES), reference: zs.str(100), remarks: zs.str(500) }), req.body);
  const idem = idemKey(req);
  if (idem) {
    const prior = await db.one('SELECT id, payment_number FROM commission_payments WHERE tenant_id=@t AND idempotency_key=@k', { t: req.tenantId, k: idem });
    if (prior) return res.json({ ...prior, idempotent_replay: true });
  }
  const row = await withTx(async tx => {
    const cp = await tx.one('SELECT * FROM commission_payables WITH (UPDLOCK) WHERE id=@id AND tenant_id=@t', { id: b.commission_payable_id, t: req.tenantId });
    if (!cp) throw notFound('Commission payable not found');
    if (!['APPROVED', 'PARTIALLY_PAID'].includes(cp.status)) throw unprocessable('Commission must be approved before payment');
    const paid = Number((await tx.one("SELECT COALESCE(SUM(amount),0) AS s FROM commission_payments WHERE commission_payable_id=@c AND status='POSTED'", { c: cp.id })).s);
    const balance = round2(Number(cp.amount) - paid);
    if (toPaise(b.amount) > toPaise(balance)) throw unprocessable(`Payment exceeds the approved balance (${fmtMoney(balance)})`);
    const num = await nextNumber(tx, req.tenantId, 'COMMISSION_PAYMENT', b.payment_date);
    const p = await tx.one(`INSERT INTO commission_payments(tenant_id,payment_number,commission_payable_id,broker_id,amount,payment_date,payment_mode,reference,remarks,status,idempotency_key,created_by)
      OUTPUT inserted.* VALUES (@t,@n,@c,@b,@a,@d,@m,@ref,@r,'POSTED',@k,@u)`,
    { t: req.tenantId, n: num, c: cp.id, b: cp.broker_id, a: round2(b.amount), d: b.payment_date, m: b.payment_mode, ref: b.reference, r: b.remarks, k: idem, u: req.user.id });
    const newPaid = round2(paid + b.amount);
    await tx.exec('UPDATE commission_payables SET status=@s WHERE id=@id', { s: toPaise(newPaid) >= toPaise(cp.amount) ? 'PAID' : 'PARTIALLY_PAID', id: cp.id });
    await audit(req, 'POST', 'commission_payment', p.id, null, b, tx);
    return p;
  });
  res.status(201).json(row);
}));

r.post('/commission-payments/:id/reverse', requirePerm('commissions.cancel'), ah(async (req, res) => {
  const b = parse(z.object({ reason: zs.reqStr(500) }), req.body);
  await withTx(async tx => {
    const p = await tx.one('SELECT * FROM commission_payments WITH (UPDLOCK) WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
    if (!p) throw notFound();
    if (p.status !== 'POSTED') throw unprocessable('Payment already reversed');
    await tx.exec("UPDATE commission_payments SET status='REVERSED', reversal_reason=@r, reversed_at=SYSUTCDATETIME(), reversed_by=@u WHERE id=@id", { r: b.reason, u: req.user.id, id: p.id });
    const cp = await tx.one('SELECT * FROM commission_payables WHERE id=@c', { c: p.commission_payable_id });
    const paid = Number((await tx.one("SELECT COALESCE(SUM(amount),0) AS s FROM commission_payments WHERE commission_payable_id=@c AND status='POSTED'", { c: cp.id })).s);
    if (cp.status !== 'REVERSED') await tx.exec('UPDATE commission_payables SET status=@s WHERE id=@id', { s: paid <= 0 ? 'APPROVED' : toPaise(paid) >= toPaise(cp.amount) ? 'PAID' : 'PARTIALLY_PAID', id: cp.id });
    await audit(req, 'REVERSE', 'commission_payment', p.id, { status: 'POSTED' }, b, tx);
  });
  res.json({ ok: true });
}));

r.get('/brokers/:id/statement', requirePerm('commissions.view', 'brokers.view'), ah(async (req, res) => {
  const br = await ensureOwned(db, 'brokers', req.params.id, req.tenantId);
  if (req.dataScope === 'OWN' && req.brokerId?.toLowerCase() !== br.id.toLowerCase()) throw notFound();
  const p = { b: br.id, t: req.tenantId };
  const lines = await db.query(`
    SELECT b.booking_date AS date, cp.created_at AS ts, 'PAYABLE' AS type, b.booking_number AS ref,
      CONCAT('Commission ', bb.commission_basis, ' @ ', FORMAT(bb.commission_rate,'N2'), ' x ', FORMAT(bb.share_percentage,'N0'), '% - ', cp.status) AS particulars,
      CASE WHEN cp.status IN ('APPROVED','PARTIALLY_PAID','PAID') THEN cp.amount ELSE 0 END AS credit, 0 AS debit, cp.amount AS gross, cp.status
      FROM commission_payables cp JOIN bookings b ON b.id=cp.booking_id JOIN booking_brokers bb ON bb.id=cp.booking_broker_id WHERE cp.tenant_id=@t AND cp.broker_id=@b
    UNION ALL SELECT x.payment_date, x.created_at, 'PAYMENT', x.payment_number, CONCAT('Payment ', COALESCE(x.payment_mode,''), COALESCE(' '+x.reference,'')), 0, x.amount, x.amount, x.status
      FROM commission_payments x WHERE x.tenant_id=@t AND x.broker_id=@b AND x.status IN ('POSTED','REVERSED')
    UNION ALL SELECT CAST(x.reversed_at AS DATE), x.reversed_at, 'REVERSAL', x.payment_number, CONCAT('Payment reversed: ', x.reversal_reason), x.amount, 0, x.amount, x.status
      FROM commission_payments x WHERE x.tenant_id=@t AND x.broker_id=@b AND x.status='REVERSED'
    ORDER BY date, ts`, p);
  let bal = 0;
  const rows = lines.map(l => { bal = round2(bal + Number(l.credit) - Number(l.debit)); return { ...l, balance: bal }; });
  const summary = await db.one(`SELECT
    COALESCE(SUM(CASE WHEN cp.status IN ('APPROVED','PARTIALLY_PAID','PAID') THEN cp.amount END),0) AS approved,
    COALESCE(SUM(CASE WHEN cp.status IN ('PENDING_APPROVAL','DRAFT') THEN cp.amount END),0) AS pending_approval,
    (SELECT COALESCE(SUM(amount),0) FROM commission_payments WHERE broker_id=@b AND status='POSTED') AS paid
    FROM commission_payables cp WHERE cp.tenant_id=@t AND cp.broker_id=@b`, p);
  summary.balance = round2(Number(summary.approved) - Number(summary.paid));
  const cols = [{ key: 'date', header: 'Date', width: 10 }, { key: 'type', header: 'Type', width: 10 }, { key: 'ref', header: 'Ref', width: 14 }, { key: 'particulars', header: 'Particulars', width: 34 },
    { key: 'credit', header: 'Payable', width: 12, money: true }, { key: 'debit', header: 'Paid', width: 12, money: true }, { key: 'balance', header: 'Balance', width: 12, money: true }];
  if (req.query.format === 'xlsx') return sendXlsx(res, `broker-statement-${br.broker_code}`, 'Statement', cols, rows);
  if (req.query.format === 'pdf') {
    const company = await db.one('SELECT * FROM tenants WHERE id=@t', { t: req.tenantId });
    const doc = startPdf(res, `broker-statement-${br.broker_code}`, { company, title: 'BROKER COMMISSION STATEMENT', subtitle: `${br.name} (${br.broker_code})` });
    pdfTable(doc, cols, rows);
    doc.font('Helvetica-Bold').fontSize(9).text(`Approved: Rs. ${fmtMoney(summary.approved)}   Paid: Rs. ${fmtMoney(summary.paid)}   Balance: Rs. ${fmtMoney(summary.balance)}   Pending approval: Rs. ${fmtMoney(summary.pending_approval)}`);
    doc.end();
    return;
  }
  res.json({ broker: { id: br.id, name: br.name, broker_code: br.broker_code, mobile: br.mobile }, lines: rows, summary });
}));

export default r;
