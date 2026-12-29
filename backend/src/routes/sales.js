// Sell plot: one step that takes the customer's basic details, books the plot and records the initial amount.
// It writes an ordinary customer, booking and receipt, so the sale shows up in all their lists, reports and PDFs.
import { Router } from 'express';
import { db, withTx } from '../db.js';
import { ah, badRequest, forbidden } from '../utils/errors.js';
import { parse, z, zs } from '../utils/validate.js';
import { requirePerm, requireTenant } from '../middleware/auth.js';
import { audit } from '../utils/audit.js';
import { ensureOwned, paidSql, saleStatusSql } from '../services/common.js';
import { plotLabel } from '../services/plotNumbers.js';
import { round2 } from '../utils/money.js';
import { createBooking, sameMomentBooking } from './bookings.js';
import { customerSchema, findDuplicates, insertCustomer } from './crm.js';
import { MODES, checkReference, createReceipt } from './finance.js';

const r = Router();
r.use(requireTenant);

const saleSchema = z.object({
  plot_id: zs.reqUuid(), booking_date: zs.reqDate(), rate: zs.positive(), discount: zs.nonNeg(),
  customer_id: zs.uuid(), customer: customerSchema.nullable().optional(), // one saved before, or a new one
  initial_amount: zs.nonNeg(), payment_mode: zs.enumOpt(MODES), reference_number: zs.str(100), bank_name: zs.str(100), instrument_date: zs.date(),
  payment_terms: zs.str(2000), remarks: zs.str(1000),
});

r.post('/sales', requirePerm('bookings.create'), ah(async (req, res) => {
  const b = parse(saleSchema, req.body);
  const paid = round2(b.initial_amount || 0);
  if (!b.customer_id && !b.customer) throw badRequest('Choose the customer, or enter their name and mobile number');
  if (!b.customer_id && !req.perms.has('customers.create')) throw forbidden('You do not have permission to add customers. Choose one already saved.');
  if (paid > 0) {
    if (!req.perms.has('receipts.create')) throw forbidden('You do not have permission to record a payment. Leave the initial amount blank to book the plot only.');
    if (!b.payment_mode) throw badRequest('Choose the mode of payment');
    checkReference(b);
  }
  const idem = req.headers['idempotency-key']?.toString().slice(0, 100) || null;
  const replay = async () => {
    const prior = idem && await db.one('SELECT id, booking_number FROM bookings WHERE tenant_id=@t AND idempotency_key=@k', { t: req.tenantId, k: idem });
    return prior ? { ...prior, idempotent_replay: true } : null;
  };
  const before = await replay();
  if (before) return res.json(before);
  if (!b.customer_id && !b.customer.confirm_duplicate) {
    const dups = await findDuplicates(req, b.customer);
    if (dups.length) return res.status(409).json({ error: { code: 'POSSIBLE_DUPLICATE', message: 'A customer with this mobile number, email or PAN is already saved.', details: dups } });
  }
  let out;
  try {
    out = await withTx(async tx => {
      const plot = await ensureOwned(tx, 'plots', b.plot_id, req.tenantId, 'Plot');
      let customerId = b.customer_id;
      if (!customerId) {
        const c = await insertCustomer(tx, req, b.customer);
        await audit(req, 'CREATE', 'customer', c.id, null, b.customer, tx);
        customerId = c.id;
      }
      // a plot can be sold as soon as its layout is split into plots: the layout need not be published
      const bk = await createBooking(tx, req, {
        project_id: plot.project_id, layout_id: plot.layout_id, booking_date: b.booking_date, plots: [{ plot_id: plot.id, rate: b.rate }], customers: [{ customer_id: customerId, ownership_share: 100 }],
        discount: b.discount, payment_terms: b.payment_terms, advance_amount: paid || null, remarks: b.remarks, brokers: [],
      }, { idem, allowDraft: true });
      const total = Number(bk.final_amount);
      if (paid > total) throw badRequest('The initial amount cannot be more than the sale value');
      const rc = paid > 0 ? await createReceipt(tx, req, { receipt_date: b.booking_date, customer_id: customerId, amount: paid, payment_mode: b.payment_mode, reference_number: b.reference_number,
        bank_name: b.bank_name, instrument_date: b.instrument_date, remarks: `Initial amount for ${bk.booking_number}`, allocations: [{ booking_id: bk.id, amount: paid }] }, idem) : null;
      return { id: bk.id, booking_number: bk.booking_number, customer_id: customerId, receipt_id: rc?.id || null, receipt_number: rc?.receipt_number || null, final_amount: total, initial_amount: paid, balance: round2(total - paid) };
    });
  } catch (e) {
    const again = await sameMomentBooking(e, replay);
    if (again) return res.json(again);
    throw e;
  }
  res.status(201).json(out);
}));

// The booked and sold plots, newest booking first. Amounts are for the whole booking (plots: how many it has), for those who see all payments.
r.get('/sales/plots', requirePerm('plots.view'), ah(async (req, res) => {
  const rows = await db.query(`SELECT p.id, p.project_id, p.layout_id, p.area_sqft, p.length_ft, p.width_ft, p.status, ${saleStatusSql('p')} AS sale_status, pln.plot_label, l.name AS layout_name, pr.name AS project_name,
      b.id AS booking_id, b.booking_number, b.booking_date, c.name AS customer_name, c.mobile AS customer_mobile, b.final_amount, ${paidSql('b')} AS paid,
      (SELECT COUNT(*) FROM booking_plots x WHERE x.booking_id=b.id AND x.is_active=1) AS plots
    FROM plots p JOIN layouts l ON l.id=p.layout_id JOIN projects pr ON pr.id=p.project_id ${plotLabel('p')}
      JOIN booking_plots bp ON bp.plot_id=p.id AND bp.is_active=1 JOIN bookings b ON b.id=bp.booking_id JOIN customers c ON c.id=b.customer_id
    WHERE p.tenant_id=@t AND p.status IN ('BOOKED','REGISTERED') AND (@p IS NULL OR p.project_id=@p) ORDER BY b.booking_date DESC, b.created_at DESC, pln.plot_label`, { t: req.tenantId, p: parse(z.object({ project_id: zs.uuid() }), req.query).project_id || null });
  const amounts = req.perms.has('receipts.view') && req.dataScope === 'ALL';
  res.json(rows.map(({ final_amount, paid, customer_mobile, ...x }) => ({ ...x, ...(amounts ? { customer_mobile, final_amount: Number(final_amount), paid: Number(paid), balance: round2(Number(final_amount) - Number(paid)) } : {}) })));
}));

export default r;
