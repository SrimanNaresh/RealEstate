import { Router } from 'express';
import { db, withTx } from '../db.js';
import { ah, notFound, badRequest, unprocessable, forbidden } from '../utils/errors.js';
import { parse, z, zs } from '../utils/validate.js';
import { requirePerm, requireTenant } from '../middleware/auth.js';
import { audit } from '../utils/audit.js';
import { paginate, sortClause, Where } from '../utils/query.js';
import { maybeExport } from '../utils/export.js';
import { nextNumber, nextCode } from '../utils/numbering.js';
import { ensureOwned, logEnquiryStatus, setPlotStatus } from '../services/common.js';
import { scopeFilter } from '../services/scope.js';
import { plotLabel } from '../services/plotNumbers.js';

const r = Router();
r.use(requireTenant);

// =================== Customers ===================
export const customerSchema = z.object({
  name: zs.reqStr(150), mobile: zs.mobile(), alt_mobile: zs.optMobile(), whatsapp: zs.optMobile(), email: zs.email(),
  address: zs.str(500), city: zs.str(100), state: zs.str(100),
  pincode: z.preprocess(v => (v === '' ? null : v), z.string().regex(/^\d{6}$/, 'must be 6 digits').nullable()).optional(),
  customer_type: zs.str(30), pan: zs.pan(), id_proof_type: zs.str(40), id_proof_number: zs.str(60), notes: zs.str(2000),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(), confirm_duplicate: zs.bool(),
});
const normMobile = m => (m ? String(m).replace(/\D/g, '').slice(-10) : m);
const cParams = b => ({ n: b.name, m: normMobile(b.mobile), am: normMobile(b.alt_mobile), w: normMobile(b.whatsapp), e: b.email, a: b.address, c: b.city, s: b.state,
  p: b.pincode, ct: b.customer_type || 'INDIVIDUAL', pan: b.pan, it: b.id_proof_type, inum: b.id_proof_number, no: b.notes });
const enqScope = req => scopeFilter(req, { employeeCol: 'e.assigned_employee_id', brokerCol: 'e.broker_id' });

export async function findDuplicates(req, b, excludeId) {
  return db.query(`SELECT id, customer_code, name, mobile, email FROM customers WHERE tenant_id=@t AND (@x IS NULL OR id<>@x)
    AND (mobile=@m OR alt_mobile=@m OR (@am IS NOT NULL AND mobile=@am) OR (@e IS NOT NULL AND email=@e) OR (@pan IS NOT NULL AND pan=@pan))`,
  { t: req.tenantId, x: excludeId || null, m: normMobile(b.mobile), am: normMobile(b.alt_mobile) || null, e: b.email || null, pan: b.pan || null });
}

r.get('/customers/check-duplicate', requirePerm('customers.view'), ah(async (req, res) => {
  if (!req.query.mobile && !req.query.email) return res.json([]);
  res.json(await findDuplicates(req, { mobile: req.query.mobile || '0', email: req.query.email || null }, req.query.exclude_id));
}));

r.get('/customers', requirePerm('customers.view'), ah(async (req, res) => {
  const q = req.query;
  const w = new Where('c.tenant_id=@t', { t: req.tenantId }).add('c.status=?', q.status).add('c.city=?', q.city)
    .add('(c.name LIKE ? OR c.mobile LIKE ? OR c.customer_code LIKE ? OR c.email LIKE ?)', q.q ? `%${q.q}%` : null);
  if (req.dataScope !== 'ALL') {
    w.params.me = req.user.id;
    w.raw(`(c.created_by=@me OR EXISTS (SELECT 1 FROM enquiries e WHERE e.customer_id=c.id AND ${enqScope(req)}))`);
  }
  const out = await paginate(db, {
    select: `c.id, c.customer_code, c.name, c.mobile, c.whatsapp, c.email, c.city, c.state, c.customer_type, c.status, c.created_at,
      (SELECT COUNT(*) FROM enquiries e WHERE e.customer_id=c.id) AS enquiries_count,
      (SELECT COUNT(*) FROM bookings b WHERE b.customer_id=c.id AND b.status<>'CANCELLED') AS bookings_count`,
    from: `FROM customers c ${w.sql}`, params: w.params, q, all: q.all === '1',
    order: sortClause(q, { name: 'c.name', code: 'c.customer_code', created: 'c.created_at', city: 'c.city' }, 'c.created_at DESC'),
  });
  if (await maybeExport(req, res, { filename: 'customers', title: 'Customers', rows: out.data, columns: [
    { key: 'customer_code', header: 'Code' }, { key: 'name', header: 'Name', width: 24 }, { key: 'mobile', header: 'Mobile' }, { key: 'email', header: 'Email', width: 22 },
    { key: 'city', header: 'City' }, { key: 'enquiries_count', header: 'Enquiries' }, { key: 'bookings_count', header: 'Bookings' }] })) return;
  res.json(out);
}));

export async function insertCustomer(tx, req, b) {
  const code = await nextCode(tx, req.tenantId, 'CUSTOMER');
  return tx.one(`INSERT INTO customers(tenant_id,customer_code,name,mobile,alt_mobile,whatsapp,email,address,city,state,pincode,customer_type,pan,id_proof_type,id_proof_number,notes,created_by)
    OUTPUT inserted.* VALUES (@t,@code,@n,@m,@am,@w,@e,@a,@c,@s,@p,@ct,@pan,@it,@inum,@no,@u)`, { ...cParams(b), t: req.tenantId, code, u: req.user.id });
}

r.post('/customers', requirePerm('customers.create'), ah(async (req, res) => {
  const b = parse(customerSchema, req.body);
  const dups = await findDuplicates(req, b);
  if (dups.length && !b.confirm_duplicate) return res.status(409).json({ error: { code: 'POSSIBLE_DUPLICATE', message: 'Possible duplicate customer found. Confirm to create anyway.', details: dups } });
  const row = await withTx(tx => insertCustomer(tx, req, b));
  await audit(req, 'CREATE', 'customer', row.id, null, b);
  res.status(201).json(row);
}));

async function getCustomer(req, id) {
  const c = await db.one('SELECT * FROM customers WHERE id=@id AND tenant_id=@t', { id, t: req.tenantId });
  if (!c) throw notFound('Customer not found');
  if (req.dataScope !== 'ALL') {
    const ok = c.created_by?.toLowerCase() === req.user.id.toLowerCase()
      || await db.one(`SELECT TOP 1 1 AS x FROM enquiries e WHERE e.customer_id=@c AND ${enqScope(req)}`, { c: c.id });
    if (!ok) throw notFound('Customer not found');
  }
  if (!req.perms.has('customers.edit')) {
    c.pan = c.pan ? c.pan.slice(0, 2) + 'XXXXX' + c.pan.slice(-3) : null;
    c.id_proof_number = c.id_proof_number ? 'XXXX' + c.id_proof_number.slice(-4) : null;
  }
  return c;
}

r.get('/customers/:id', requirePerm('customers.view'), ah(async (req, res) => {
  const c = await getCustomer(req, req.params.id);
  const p = { c: c.id, t: req.tenantId };
  c.enquiries = await db.query(`SELECT e.*, ls.source_name, em.name AS employee_name, br.name AS broker_name FROM enquiries e LEFT JOIN lead_sources ls ON ls.id=e.source_id
    LEFT JOIN employees em ON em.id=e.assigned_employee_id LEFT JOIN brokers br ON br.id=e.broker_id WHERE e.customer_id=@c AND e.tenant_id=@t ORDER BY e.enquiry_date DESC`, p);
  c.interests = await db.query(`SELECT ei.*, e.enquiry_number, pr.name AS project_name, l.name AS layout_name, pln.plot_label AS site_number, pl.status AS plot_status FROM enquiry_interests ei
    JOIN enquiries e ON e.id=ei.enquiry_id LEFT JOIN projects pr ON pr.id=ei.project_id LEFT JOIN layouts l ON l.id=ei.layout_id LEFT JOIN plots pl ON pl.id=ei.plot_id ${plotLabel('pl')}
    WHERE e.customer_id=@c AND e.tenant_id=@t`, p);
  c.followups = await db.query(`SELECT f.*, e.enquiry_number, em.name AS employee_name FROM followups f JOIN enquiries e ON e.id=f.enquiry_id LEFT JOIN employees em ON em.id=f.employee_id
    WHERE e.customer_id=@c AND f.tenant_id=@t ORDER BY COALESCE(f.completed_at, f.scheduled_at) DESC`, p);
  c.site_visits = await db.query(`SELECT sv.*, pr.name AS project_name, em.name AS employee_name FROM site_visits sv JOIN projects pr ON pr.id=sv.project_id LEFT JOIN employees em ON em.id=sv.employee_id
    WHERE sv.customer_id=@c AND sv.tenant_id=@t ORDER BY sv.visit_date DESC`, p);
  c.bookings = await db.query(`SELECT b.id, b.booking_number, b.booking_date, b.status, b.final_amount, pr.name AS project_name, l.name AS layout_name, bc.ownership_share, bc.purchaser_type,
    (SELECT STRING_AGG(pln.plot_label, ', ') FROM booking_plots bp JOIN plots pl ON pl.id=bp.plot_id ${plotLabel('pl')} WHERE bp.booking_id=b.id) AS plots
    FROM booking_customers bc JOIN bookings b ON b.id=bc.booking_id JOIN projects pr ON pr.id=b.project_id JOIN layouts l ON l.id=b.layout_id
    WHERE bc.customer_id=@c AND b.tenant_id=@t ORDER BY b.booking_date DESC`, p);
  c.receipts = await db.query('SELECT id, receipt_number, receipt_date, amount, payment_mode, reference_number, status FROM receipts WHERE customer_id=@c AND tenant_id=@t ORDER BY receipt_date DESC', p);
  c.refunds = await db.query('SELECT id, refund_number, refund_date, amount, status, reason FROM refunds WHERE customer_id=@c AND tenant_id=@t ORDER BY refund_date DESC', p);
  c.registrations = await db.query(`SELECT rg.*, b.booking_number, pln.plot_label AS site_number FROM registrations rg JOIN bookings b ON b.id=rg.booking_id JOIN booking_plots bp ON bp.id=rg.booking_plot_id
    JOIN plots pl ON pl.id=bp.plot_id ${plotLabel('pl')} WHERE b.customer_id=@c AND rg.tenant_id=@t ORDER BY rg.registration_date DESC`, p);
  res.json(c);
}));

r.put('/customers/:id', requirePerm('customers.edit'), ah(async (req, res) => {
  const b = parse(customerSchema, req.body);
  const before = await getCustomer(req, req.params.id);
  const dups = await findDuplicates(req, b, before.id);
  if (dups.length && !b.confirm_duplicate) return res.status(409).json({ error: { code: 'POSSIBLE_DUPLICATE', message: 'Another customer has the same mobile/email/PAN. Confirm to save anyway.', details: dups } });
  await db.exec(`UPDATE customers SET name=@n,mobile=@m,alt_mobile=@am,whatsapp=@w,email=@e,address=@a,city=@c,state=@s,pincode=@p,customer_type=@ct,pan=@pan,
    id_proof_type=@it,id_proof_number=@inum,notes=@no,status=COALESCE(@st,status),updated_at=SYSUTCDATETIME(),updated_by=@u WHERE id=@id AND tenant_id=@t`,
  { ...cParams(b), st: b.status, u: req.user.id, id: before.id, t: req.tenantId });
  await audit(req, 'UPDATE', 'customer', before.id, before, b);
  res.json({ ok: true });
}));

r.get('/customers/:id/history', requirePerm('customers.view'), ah(async (req, res) => {
  const c = await getCustomer(req, req.params.id);
  const p = { c: c.id, t: req.tenantId };
  res.json(await db.query(`
    SELECT 'ENQUIRY' AS type, e.created_at AS at, CONCAT('Enquiry ', e.enquiry_number, ' (', e.status, ')') AS title, e.remarks AS detail, e.id AS ref_id FROM enquiries e WHERE e.customer_id=@c AND e.tenant_id=@t
    UNION ALL SELECT 'FOLLOWUP', COALESCE(f.completed_at, f.scheduled_at), CONCAT('Follow-up ', f.status, COALESCE(' via '+f.communication_mode,'')), f.notes, f.enquiry_id FROM followups f JOIN enquiries e ON e.id=f.enquiry_id WHERE e.customer_id=@c AND f.tenant_id=@t
    UNION ALL SELECT 'VISIT', sv.visit_date, CONCAT('Site visit ', sv.visit_number, ' (', sv.status, ')'), sv.feedback, sv.id FROM site_visits sv WHERE sv.customer_id=@c AND sv.tenant_id=@t
    UNION ALL SELECT 'BOOKING', b.created_at, CONCAT('Booking ', b.booking_number, ' (', b.status, ')'), CONCAT('Value ', FORMAT(b.final_amount,'N2')), b.id FROM bookings b WHERE b.customer_id=@c AND b.tenant_id=@t
    UNION ALL SELECT 'RECEIPT', r.created_at, CONCAT('Receipt ', r.receipt_number, ' (', r.status, ')'), CONCAT(r.payment_mode, ' ', FORMAT(r.amount,'N2')), r.id FROM receipts r WHERE r.customer_id=@c AND r.tenant_id=@t
    UNION ALL SELECT 'REFUND', rf.created_at, CONCAT('Refund ', rf.refund_number, ' (', rf.status, ')'), rf.reason, rf.id FROM refunds rf WHERE rf.customer_id=@c AND rf.tenant_id=@t
    ORDER BY at DESC`, p));
}));

// =================== Enquiries ===================
const ENQ_STATUS = ['NEW', 'CONTACTED', 'INTERESTED', 'SITE_VISIT', 'NEGOTIATION', 'CONVERTED', 'LOST', 'CLOSED'];
const interestSchema = z.object({ project_id: zs.uuid(), layout_id: zs.uuid(), plot_id: zs.uuid(), budget: zs.nonNeg(), remarks: zs.str(500) });
const enquirySchema = z.object({
  customer_id: zs.reqUuid(), enquiry_date: zs.date(), source_id: zs.uuid(), budget: zs.nonNeg(), preferred_facing: zs.str(20), required_area: zs.nonNeg(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'HOT']).default('MEDIUM'), assigned_employee_id: zs.uuid(), broker_id: zs.uuid(), remarks: zs.str(2000),
  interests: z.array(interestSchema).default([]), first_followup_at: zs.datetime(),
});

async function saveInterests(tx, req, enquiryId, list) {
  await tx.exec('DELETE FROM enquiry_interests WHERE enquiry_id=@e AND tenant_id=@t', { e: enquiryId, t: req.tenantId });
  for (const i of list) {
    let { project_id, layout_id } = i;
    if (i.plot_id) {
      const p = await ensureOwned(tx, 'plots', i.plot_id, req.tenantId, 'Plot');
      project_id = p.project_id; layout_id = p.layout_id;
      if (p.status === 'AVAILABLE') await setPlotStatus(tx, req, p, 'UNDER_FOLLOWUP', 'Customer interest recorded', 'ENQUIRY', enquiryId);
    } else if (layout_id) {
      const l = await ensureOwned(tx, 'layouts', layout_id, req.tenantId, 'Layout'); project_id = l.project_id;
    } else if (project_id) await ensureOwned(tx, 'projects', project_id, req.tenantId, 'Project');
    if (!project_id) continue;
    await tx.exec('INSERT INTO enquiry_interests(tenant_id,enquiry_id,project_id,layout_id,plot_id,budget,remarks) VALUES (@t,@e,@p,@l,@pl,@b,@r)',
      { t: req.tenantId, e: enquiryId, p: project_id, l: layout_id || null, pl: i.plot_id || null, b: i.budget, r: i.remarks });
  }
}

r.get('/enquiries', requirePerm('enquiries.view'), ah(async (req, res) => {
  const q = req.query;
  const w = new Where('e.tenant_id=@t', { t: req.tenantId }).add('e.status=?', q.status).add('e.assigned_employee_id=?', q.employee_id)
    .add('e.broker_id=?', q.broker_id).add('e.source_id=?', q.source_id).add('e.priority=?', q.priority).add('e.customer_id=?', q.customer_id)
    .add('e.enquiry_date >= ?', q.from).add('e.enquiry_date <= ?', q.to)
    .add('EXISTS (SELECT 1 FROM enquiry_interests ei WHERE ei.enquiry_id=e.id AND ei.project_id=?)', q.project_id)
    .add('(c.name LIKE ? OR c.mobile LIKE ? OR e.enquiry_number LIKE ?)', q.q ? `%${q.q}%` : null)
    .raw(enqScope(req));
  if (q.open === '1') w.raw("e.status NOT IN ('CONVERTED','LOST','CLOSED')");
  const out = await paginate(db, {
    select: `e.*, c.name AS customer_name, c.mobile AS customer_mobile, ls.source_name, em.name AS employee_name, br.name AS broker_name,
      (SELECT STRING_AGG(CONCAT(pr.name, COALESCE(' #'+pln.plot_label,'')), ', ') FROM enquiry_interests ei JOIN projects pr ON pr.id=ei.project_id LEFT JOIN plots pl ON pl.id=ei.plot_id ${plotLabel('pl')} WHERE ei.enquiry_id=e.id) AS interests,
      (SELECT MIN(f.scheduled_at) FROM followups f WHERE f.enquiry_id=e.id AND f.status='PENDING') AS next_followup_at`,
    from: `FROM enquiries e JOIN customers c ON c.id=e.customer_id LEFT JOIN lead_sources ls ON ls.id=e.source_id LEFT JOIN employees em ON em.id=e.assigned_employee_id
      LEFT JOIN brokers br ON br.id=e.broker_id ${w.sql}`, params: w.params, q, all: q.all === '1',
    order: sortClause(q, { date: 'e.enquiry_date', number: 'e.enquiry_number', customer: 'c.name', status: 'e.status', priority: 'e.priority' }, 'e.enquiry_date DESC, e.created_at DESC'),
  });
  if (await maybeExport(req, res, { filename: 'enquiries', title: 'Enquiry register', rows: out.data, columns: [
    { key: 'enquiry_number', header: 'Enquiry No', width: 16 }, { key: 'enquiry_date', header: 'Date' }, { key: 'customer_name', header: 'Customer', width: 20 },
    { key: 'customer_mobile', header: 'Mobile' }, { key: 'source_name', header: 'Source' }, { key: 'interests', header: 'Interests', width: 24 },
    { key: 'budget', header: 'Budget', money: true }, { key: 'priority', header: 'Priority' }, { key: 'employee_name', header: 'Assigned' }, { key: 'status', header: 'Status' }] })) return;
  res.json(out);
}));

r.post('/enquiries', requirePerm('enquiries.create'), ah(async (req, res) => {
  const b = parse(enquirySchema, req.body);
  const employeeId = b.assigned_employee_id || (req.dataScope === 'ASSIGNED' ? req.employeeId : null);
  const brokerId = b.broker_id || (req.dataScope === 'OWN' ? req.brokerId : null);
  const row = await withTx(async tx => {
    await ensureOwned(tx, 'customers', b.customer_id, req.tenantId, 'Customer');
    if (employeeId) await ensureOwned(tx, 'employees', employeeId, req.tenantId, 'Employee');
    if (brokerId) await ensureOwned(tx, 'brokers', brokerId, req.tenantId, 'Broker');
    if (b.source_id) await ensureOwned(tx, 'lead_sources', b.source_id, req.tenantId, 'Lead source');
    const date = b.enquiry_date || new Date().toISOString().slice(0, 10);
    const num = await nextNumber(tx, req.tenantId, 'ENQUIRY', date);
    const e = await tx.one(`INSERT INTO enquiries(tenant_id,enquiry_number,enquiry_date,customer_id,source_id,budget,preferred_facing,required_area,priority,assigned_employee_id,broker_id,remarks,created_by)
      OUTPUT inserted.* VALUES (@t,@n,@d,@c,@s,@b,@pf,@ra,@p,@em,@br,@r,@u)`,
    { t: req.tenantId, n: num, d: date, c: b.customer_id, s: b.source_id, b: b.budget, pf: b.preferred_facing, ra: b.required_area, p: b.priority, em: employeeId, br: brokerId, r: b.remarks, u: req.user.id });
    await saveInterests(tx, req, e.id, b.interests);
    await tx.exec(`INSERT INTO enquiry_status_history(tenant_id,enquiry_id,old_status,new_status,remarks,changed_by) VALUES (@t,@e,NULL,'NEW','Created',@u)`, { t: req.tenantId, e: e.id, u: req.user.id });
    if (employeeId) await tx.exec(`INSERT INTO enquiry_assignments(tenant_id,enquiry_id,employee_id,assigned_by,remarks) VALUES (@t,@e,@em,@u,'Initial assignment')`, { t: req.tenantId, e: e.id, em: employeeId, u: req.user.id });
    if (b.first_followup_at) await tx.exec(`INSERT INTO followups(tenant_id,enquiry_id,employee_id,scheduled_at,status,created_by) VALUES (@t,@e,@em,@s,'PENDING',@u)`,
      { t: req.tenantId, e: e.id, em: employeeId, s: new Date(b.first_followup_at), u: req.user.id });
    return e;
  });
  await audit(req, 'CREATE', 'enquiry', row.id, null, b);
  res.status(201).json(row);
}));

async function getEnquiry(req, id, runner = db) {
  const e = await runner.one(`SELECT e.*, c.name AS customer_name, c.mobile AS customer_mobile, c.whatsapp AS customer_whatsapp, c.email AS customer_email,
      ls.source_name, em.name AS employee_name, br.name AS broker_name
    FROM enquiries e JOIN customers c ON c.id=e.customer_id LEFT JOIN lead_sources ls ON ls.id=e.source_id LEFT JOIN employees em ON em.id=e.assigned_employee_id
    LEFT JOIN brokers br ON br.id=e.broker_id WHERE e.id=@id AND e.tenant_id=@t AND ${enqScope(req)}`, { id, t: req.tenantId });
  if (!e) throw notFound('Enquiry not found');
  return e;
}

r.get('/enquiries/:id', requirePerm('enquiries.view'), ah(async (req, res) => {
  const e = await getEnquiry(req, req.params.id);
  const p = { e: e.id, t: req.tenantId };
  e.interests = await db.query(`SELECT ei.*, pr.name AS project_name, l.name AS layout_name, pln.plot_label AS site_number, pl.status AS plot_status, pl.area_sqft
    FROM enquiry_interests ei LEFT JOIN projects pr ON pr.id=ei.project_id LEFT JOIN layouts l ON l.id=ei.layout_id LEFT JOIN plots pl ON pl.id=ei.plot_id ${plotLabel('pl')} WHERE ei.enquiry_id=@e`, p);
  e.followups = await db.query(`SELECT f.*, em.name AS employee_name, u.name AS created_by_name FROM followups f LEFT JOIN employees em ON em.id=f.employee_id LEFT JOIN users u ON u.id=f.created_by
    WHERE f.enquiry_id=@e ORDER BY COALESCE(f.completed_at, f.scheduled_at) DESC`, p);
  e.assignments = await db.query(`SELECT a.*, em.name AS employee_name, pe.name AS previous_employee_name, u.name AS assigned_by_name FROM enquiry_assignments a
    JOIN employees em ON em.id=a.employee_id LEFT JOIN employees pe ON pe.id=a.previous_employee_id LEFT JOIN users u ON u.id=a.assigned_by WHERE a.enquiry_id=@e ORDER BY a.assigned_from DESC`, p);
  e.status_history = await db.query(`SELECT h.*, u.name AS changed_by_name FROM enquiry_status_history h LEFT JOIN users u ON u.id=h.changed_by WHERE h.enquiry_id=@e ORDER BY h.changed_at DESC`, p);
  e.site_visits = await db.query(`SELECT sv.*, pr.name AS project_name, em.name AS employee_name FROM site_visits sv JOIN projects pr ON pr.id=sv.project_id
    LEFT JOIN employees em ON em.id=sv.employee_id WHERE sv.enquiry_id=@e ORDER BY sv.visit_date DESC`, p);
  e.bookings = await db.query('SELECT id, booking_number, booking_date, status, final_amount FROM bookings WHERE enquiry_id=@e', p);
  res.json(e);
}));

// Status transitions are validated; CONVERTED is only set by the booking workflow.
const TRANSITIONS = {
  NEW: ['CONTACTED', 'INTERESTED', 'SITE_VISIT', 'NEGOTIATION', 'LOST', 'CLOSED'],
  CONTACTED: ['INTERESTED', 'SITE_VISIT', 'NEGOTIATION', 'LOST', 'CLOSED'],
  INTERESTED: ['CONTACTED', 'SITE_VISIT', 'NEGOTIATION', 'LOST', 'CLOSED'],
  SITE_VISIT: ['INTERESTED', 'NEGOTIATION', 'LOST', 'CLOSED'],
  NEGOTIATION: ['INTERESTED', 'SITE_VISIT', 'LOST', 'CLOSED'],
  LOST: ['CONTACTED', 'INTERESTED'], CLOSED: ['CONTACTED'], CONVERTED: [],
};

/** Return UNDER_FOLLOWUP plots to AVAILABLE when no other open enquiry is interested. */
async function releaseFollowupPlots(tx, req, enquiryId) {
  const plots = await tx.query(`SELECT p.* FROM enquiry_interests ei JOIN plots p ON p.id=ei.plot_id WHERE ei.enquiry_id=@e AND p.status='UNDER_FOLLOWUP'
    AND NOT EXISTS (SELECT 1 FROM enquiry_interests ei2 JOIN enquiries e2 ON e2.id=ei2.enquiry_id WHERE ei2.plot_id=p.id AND e2.id<>@e
      AND e2.status NOT IN ('CONVERTED','LOST','CLOSED'))`, { e: enquiryId });
  for (const p of plots) await setPlotStatus(tx, req, p, 'AVAILABLE', 'No open enquiries', 'ENQUIRY', enquiryId);
}

r.put('/enquiries/:id', requirePerm('enquiries.edit'), ah(async (req, res) => {
  const b = parse(enquirySchema.omit({ customer_id: true, assigned_employee_id: true, first_followup_at: true }).extend({
    status: z.enum(ENQ_STATUS).optional(), lost_reason: zs.str(500),
  }), req.body);
  const before = await getEnquiry(req, req.params.id);
  if (b.status && b.status !== before.status) {
    if (b.status === 'CONVERTED') throw unprocessable('Enquiries are converted by creating a booking');
    if (!TRANSITIONS[before.status]?.includes(b.status)) throw unprocessable(`Cannot change status from ${before.status} to ${b.status}`);
    if (['LOST', 'CLOSED'].includes(b.status) && !b.lost_reason) throw badRequest('Reason is required when marking an enquiry lost/closed');
  }
  await withTx(async tx => {
    if (b.broker_id) await ensureOwned(tx, 'brokers', b.broker_id, req.tenantId, 'Broker');
    if (b.source_id) await ensureOwned(tx, 'lead_sources', b.source_id, req.tenantId, 'Lead source');
    await tx.exec(`UPDATE enquiries SET source_id=@s,budget=@b,preferred_facing=@pf,required_area=@ra,priority=@p,broker_id=@br,remarks=@r,
      status=COALESCE(@st,status), lost_reason=COALESCE(@lr,lost_reason), updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id AND tenant_id=@t`,
    { s: b.source_id, b: b.budget, pf: b.preferred_facing, ra: b.required_area, p: b.priority, br: b.broker_id, r: b.remarks, st: b.status || null, lr: b.lost_reason, u: req.user.id, id: before.id, t: req.tenantId });
    if (req.body.interests) await saveInterests(tx, req, before.id, b.interests);
    if (b.status && b.status !== before.status) {
      await logEnquiryStatus(tx, req, before.id, before.status, b.status, b.lost_reason);
      if (['LOST', 'CLOSED'].includes(b.status)) {
        await tx.exec("UPDATE followups SET status='CANCELLED', notes=CONCAT(COALESCE(notes+' ',''), '[auto-cancelled: enquiry closed]') WHERE enquiry_id=@e AND status='PENDING'", { e: before.id });
        await releaseFollowupPlots(tx, req, before.id);
      }
    }
  });
  await audit(req, 'UPDATE', 'enquiry', before.id, before, b);
  res.json({ ok: true });
}));

r.post('/enquiries/:id/assign', requirePerm('enquiries.edit'), ah(async (req, res) => {
  const b = parse(z.object({ employee_id: zs.reqUuid(), remarks: zs.str(500), move_pending_followups: zs.bool() }), req.body);
  const e = await getEnquiry(req, req.params.id);
  if (req.dataScope !== 'ALL' && !req.perms.has('enquiries.approve')) throw forbidden('Reassignment requires manager permission');
  await withTx(async tx => {
    await ensureOwned(tx, 'employees', b.employee_id, req.tenantId, 'Employee');
    await tx.exec('UPDATE enquiry_assignments SET assigned_to=SYSUTCDATETIME() WHERE enquiry_id=@e AND assigned_to IS NULL', { e: e.id });
    await tx.exec('INSERT INTO enquiry_assignments(tenant_id,enquiry_id,employee_id,previous_employee_id,assigned_by,remarks) VALUES (@t,@e,@em,@pe,@u,@r)',
      { t: req.tenantId, e: e.id, em: b.employee_id, pe: e.assigned_employee_id, u: req.user.id, r: b.remarks });
    await tx.exec('UPDATE enquiries SET assigned_employee_id=@em, updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@e', { em: b.employee_id, u: req.user.id, e: e.id });
    if (b.move_pending_followups !== false) await tx.exec("UPDATE followups SET employee_id=@em WHERE enquiry_id=@e AND status='PENDING'", { em: b.employee_id, e: e.id });
  });
  await audit(req, 'ASSIGN', 'enquiry', e.id, { employee_id: e.assigned_employee_id }, b);
  res.json({ ok: true });
}));

// =================== Follow-ups ===================
// A PENDING follow-up is a scheduled task. Recording a contact closes due pending tasks and inserts its own
// COMPLETED record (prior notes are never overwritten), and optionally schedules the next PENDING follow-up.
const MODES = ['CALL', 'WHATSAPP', 'MEETING', 'VISIT', 'EMAIL', 'SMS', 'OTHER'];
r.post('/enquiries/:id/followups', requirePerm('followups.create'), ah(async (req, res) => {
  const b = parse(z.object({
    communication_mode: z.enum(MODES), notes: zs.reqStr(2000), customer_response: zs.str(1000), contacted_at: zs.datetime(),
    next_followup_at: zs.datetime(), new_status: zs.enumOpt(['CONTACTED', 'INTERESTED', 'SITE_VISIT', 'NEGOTIATION']), employee_id: zs.uuid(),
  }), req.body);
  const e = await getEnquiry(req, req.params.id);
  if (['CONVERTED', 'LOST', 'CLOSED'].includes(e.status) && b.next_followup_at) throw unprocessable('Enquiry is closed; reopen it before scheduling follow-ups');
  const employeeId = b.employee_id || req.employeeId || e.assigned_employee_id;
  const at = b.contacted_at ? new Date(b.contacted_at) : new Date();
  if (b.next_followup_at && new Date(b.next_followup_at) <= at) throw badRequest('Next follow-up must be after the contact time');
  const row = await withTx(async tx => {
    if (employeeId) await ensureOwned(tx, 'employees', employeeId, req.tenantId, 'Employee');
    await tx.exec("UPDATE followups SET status='COMPLETED', completed_at=@at WHERE enquiry_id=@e AND status='PENDING' AND scheduled_at <= DATEADD(day,1,@at)", { e: e.id, at });
    const f = await tx.one(`INSERT INTO followups(tenant_id,enquiry_id,employee_id,scheduled_at,communication_mode,notes,customer_response,next_followup_at,status,completed_at,created_by)
      OUTPUT inserted.* VALUES (@t,@e,@em,@at,@m,@n,@cr,@nf,'COMPLETED',@at,@u)`,
    { t: req.tenantId, e: e.id, em: employeeId, at, m: b.communication_mode, n: b.notes, cr: b.customer_response, nf: b.next_followup_at ? new Date(b.next_followup_at) : null, u: req.user.id });
    if (b.next_followup_at) {
      await tx.exec(`INSERT INTO followups(tenant_id,enquiry_id,employee_id,scheduled_at,status,created_by) VALUES (@t,@e,@em,@s,'PENDING',@u)`,
        { t: req.tenantId, e: e.id, em: e.assigned_employee_id || employeeId, s: new Date(b.next_followup_at), u: req.user.id });
    }
    const newStatus = b.new_status || (e.status === 'NEW' ? 'CONTACTED' : null);
    if (newStatus && newStatus !== e.status && TRANSITIONS[e.status]?.includes(newStatus)) {
      await tx.exec('UPDATE enquiries SET status=@s, updated_at=SYSUTCDATETIME() WHERE id=@e', { s: newStatus, e: e.id });
      await logEnquiryStatus(tx, req, e.id, e.status, newStatus, 'Updated via follow-up');
    }
    return f;
  });
  await audit(req, 'FOLLOWUP', 'enquiry', e.id, null, b);
  res.status(201).json(row);
}));

r.get('/enquiries/:id/followups', requirePerm('followups.view', 'enquiries.view'), ah(async (req, res) => {
  const e = await getEnquiry(req, req.params.id);
  res.json(await db.query(`SELECT f.*, em.name AS employee_name FROM followups f LEFT JOIN employees em ON em.id=f.employee_id WHERE f.enquiry_id=@e ORDER BY COALESCE(f.completed_at, f.scheduled_at) DESC`, { e: e.id }));
}));

const WIN_TZ = { 'Asia/Kolkata': 'India Standard Time', UTC: 'UTC', 'Asia/Dubai': 'Arabian Standard Time', 'Asia/Singapore': 'Singapore Standard Time' };
function followupView(req, view) {
  const tz = WIN_TZ[req.tenant?.timezone] || 'India Standard Time';
  const today = `CAST(SYSDATETIMEOFFSET() AT TIME ZONE '${tz}' AS DATE)`;
  const sched = `CAST(f.scheduled_at AT TIME ZONE 'UTC' AT TIME ZONE '${tz}' AS DATE)`;
  const views = {
    due: `f.status='PENDING' AND ${sched} = ${today}`,
    overdue: `f.status='PENDING' AND ${sched} < ${today}`,
    upcoming: `f.status='PENDING' AND ${sched} > ${today}`,
    completed: "f.status='COMPLETED'",
    pending: "f.status='PENDING'",
    all: '1=1',
  };
  return views[view] || views.all;
}

async function listFollowups(req, res, view) {
  const q = req.query;
  const w = new Where('f.tenant_id=@t', { t: req.tenantId }).raw(followupView(req, view)).raw(enqScope(req))
    .add('f.employee_id=?', q.employee_id).add('(c.name LIKE ? OR c.mobile LIKE ? OR e.enquiry_number LIKE ?)', q.q ? `%${q.q}%` : null)
    .add('f.scheduled_at >= ?', q.from).add('f.scheduled_at < DATEADD(day,1,CAST(? AS DATE))', q.to);
  const out = await paginate(db, {
    select: `f.*, e.enquiry_number, e.status AS enquiry_status, e.priority, c.id AS customer_id, c.name AS customer_name, c.mobile AS customer_mobile, c.whatsapp AS customer_whatsapp, em.name AS employee_name`,
    from: `FROM followups f JOIN enquiries e ON e.id=f.enquiry_id JOIN customers c ON c.id=e.customer_id LEFT JOIN employees em ON em.id=f.employee_id ${w.sql}`,
    params: w.params, q, all: q.all === '1',
    order: view === 'completed' ? 'ORDER BY f.completed_at DESC' : 'ORDER BY f.scheduled_at ASC',
  });
  if (await maybeExport(req, res, { filename: `followups-${view}`, title: `Follow-ups (${view})`, rows: out.data, columns: [
    { key: 'scheduled_at', header: 'Scheduled' }, { key: 'enquiry_number', header: 'Enquiry' }, { key: 'customer_name', header: 'Customer', width: 20 },
    { key: 'customer_mobile', header: 'Mobile' }, { key: 'employee_name', header: 'Employee' }, { key: 'communication_mode', header: 'Mode' },
    { key: 'notes', header: 'Notes', width: 30 }, { key: 'status', header: 'Status' }] })) return;
  res.json(out);
}
for (const view of ['due', 'overdue', 'upcoming', 'completed', 'pending', 'all']) {
  r.get(`/followups/${view}`, requirePerm('followups.view'), ah((req, res) => listFollowups(req, res, view)));
}
r.get('/followups', requirePerm('followups.view'), ah((req, res) => listFollowups(req, res, req.query.view || 'all')));

async function getFollowup(req, id) {
  const f = await db.one(`SELECT f.* FROM followups f JOIN enquiries e ON e.id=f.enquiry_id WHERE f.id=@id AND f.tenant_id=@t AND ${enqScope(req)}`, { id, t: req.tenantId });
  if (!f) throw notFound('Follow-up not found');
  return f;
}
r.post('/followups/:id/cancel', requirePerm('followups.edit'), ah(async (req, res) => {
  const b = parse(z.object({ reason: zs.reqStr(500) }), req.body);
  const f = await getFollowup(req, req.params.id);
  if (f.status !== 'PENDING') throw unprocessable('Only pending follow-ups can be cancelled');
  await db.exec("UPDATE followups SET status='CANCELLED', notes=CONCAT(COALESCE(notes+' | ',''), 'Cancelled: ', @r) WHERE id=@id", { r: b.reason, id: f.id });
  await audit(req, 'CANCEL', 'followup', f.id, f, b);
  res.json({ ok: true });
}));
r.post('/followups/:id/reschedule', requirePerm('followups.edit'), ah(async (req, res) => {
  const b = parse(z.object({ scheduled_at: z.string().min(10), reason: zs.str(500) }), req.body);
  const f = await getFollowup(req, req.params.id);
  if (f.status !== 'PENDING') throw unprocessable('Only pending follow-ups can be rescheduled');
  await withTx(async tx => {
    await tx.exec("UPDATE followups SET status='CANCELLED', notes=CONCAT(COALESCE(notes+' | ',''), 'Rescheduled', COALESCE(': '+@r,'')) WHERE id=@id", { r: b.reason, id: f.id });
    await tx.exec("INSERT INTO followups(tenant_id,enquiry_id,employee_id,scheduled_at,status,created_by) VALUES (@t,@e,@em,@s,'PENDING',@u)",
      { t: req.tenantId, e: f.enquiry_id, em: f.employee_id, s: new Date(b.scheduled_at), u: req.user.id });
  });
  await audit(req, 'RESCHEDULE', 'followup', f.id, f, b);
  res.json({ ok: true });
}));

// =================== Site visits ===================
const visitSchema = z.object({
  enquiry_id: zs.uuid(), customer_id: zs.uuid(), project_id: zs.reqUuid(), visit_date: z.string().min(10), employee_id: zs.uuid(), broker_id: zs.uuid(),
  plot_ids: z.array(z.string().uuid()).default([]), next_action: zs.str(500),
});
const visitScope = req => scopeFilter(req, { employeeCol: 'sv.employee_id', brokerCol: 'sv.broker_id' });

async function saveVisitPlots(tx, req, visitId, projectId, ids) {
  await tx.exec('DELETE FROM site_visit_plots WHERE site_visit_id=@v', { v: visitId });
  for (const pid of [...new Set(ids)]) {
    const p = await ensureOwned(tx, 'plots', pid, req.tenantId, 'Plot');
    if (p.project_id.toLowerCase() !== projectId.toLowerCase()) throw badRequest(`Plot ${p.site_number} is not in the selected project`);
    await tx.exec('INSERT INTO site_visit_plots(tenant_id,site_visit_id,plot_id) VALUES (@t,@v,@p)', { t: req.tenantId, v: visitId, p: pid });
  }
}

r.get('/site-visits', requirePerm('site_visits.view'), ah(async (req, res) => {
  const q = req.query;
  const w = new Where('sv.tenant_id=@t', { t: req.tenantId }).add('sv.status=?', q.status).add('sv.project_id=?', q.project_id)
    .add('sv.employee_id=?', q.employee_id).add('sv.broker_id=?', q.broker_id).add('sv.customer_id=?', q.customer_id)
    .add('sv.visit_date >= ?', q.from).add('sv.visit_date < DATEADD(day,1,CAST(? AS DATE))', q.to)
    .add('(c.name LIKE ? OR c.mobile LIKE ? OR sv.visit_number LIKE ?)', q.q ? `%${q.q}%` : null).raw(visitScope(req));
  if (q.view === 'upcoming') w.raw("sv.status='SCHEDULED' AND sv.visit_date >= CAST(SYSUTCDATETIME() AS DATE)");
  if (q.view === 'missed') w.raw("sv.status='SCHEDULED' AND sv.visit_date < CAST(SYSUTCDATETIME() AS DATE)");
  const out = await paginate(db, {
    select: `sv.*, c.name AS customer_name, c.mobile AS customer_mobile, pr.name AS project_name, em.name AS employee_name, br.name AS broker_name, e.enquiry_number,
      (SELECT STRING_AGG(pln.plot_label, ', ') FROM site_visit_plots svp JOIN plots pl ON pl.id=svp.plot_id ${plotLabel('pl')} WHERE svp.site_visit_id=sv.id) AS plots,
      (SELECT STRING_AGG(CAST(svp.plot_id AS NVARCHAR(40)), ',') FROM site_visit_plots svp WHERE svp.site_visit_id=sv.id) AS plot_ids,
      CASE WHEN EXISTS (SELECT 1 FROM bookings b WHERE b.customer_id=sv.customer_id AND b.project_id=sv.project_id AND b.booking_date >= CAST(sv.visit_date AS DATE) AND b.status<>'CANCELLED') THEN 1 ELSE 0 END AS converted`,
    from: `FROM site_visits sv JOIN customers c ON c.id=sv.customer_id JOIN projects pr ON pr.id=sv.project_id LEFT JOIN employees em ON em.id=sv.employee_id
      LEFT JOIN brokers br ON br.id=sv.broker_id LEFT JOIN enquiries e ON e.id=sv.enquiry_id ${w.sql}`, params: w.params, q, all: q.all === '1',
    order: sortClause(q, { date: 'sv.visit_date', customer: 'c.name', status: 'sv.status' }, q.view === 'upcoming' ? 'sv.visit_date ASC' : 'sv.visit_date DESC'),
  });
  out.data = out.data.map(x => ({ ...x, plot_ids: x.plot_ids ? x.plot_ids.split(',') : [] }));
  if (await maybeExport(req, res, { filename: 'site-visits', title: 'Site visits', rows: out.data, columns: [
    { key: 'visit_number', header: 'Visit No' }, { key: 'visit_date', header: 'Date' }, { key: 'customer_name', header: 'Customer', width: 20 },
    { key: 'project_name', header: 'Project', width: 18 }, { key: 'plots', header: 'Plots' }, { key: 'employee_name', header: 'Employee' },
    { key: 'broker_name', header: 'Broker' }, { key: 'status', header: 'Status' }, { key: 'outcome', header: 'Outcome' }, { key: 'quoted_price', header: 'Quoted', money: true }] })) return;
  res.json(out);
}));

r.post('/site-visits', requirePerm('site_visits.create'), ah(async (req, res) => {
  const b = parse(visitSchema, req.body);
  const row = await withTx(async tx => {
    let customerId = b.customer_id;
    if (b.enquiry_id) {
      const e = await getEnquiry(req, b.enquiry_id, tx);
      customerId = customerId || e.customer_id;
      if (customerId.toLowerCase() !== e.customer_id.toLowerCase()) throw badRequest('Customer does not match the enquiry');
    }
    if (!customerId) throw badRequest('Customer or enquiry is required');
    await ensureOwned(tx, 'customers', customerId, req.tenantId, 'Customer');
    await ensureOwned(tx, 'projects', b.project_id, req.tenantId, 'Project');
    const emp = b.employee_id || req.employeeId;
    if (emp) await ensureOwned(tx, 'employees', emp, req.tenantId, 'Employee');
    if (b.broker_id) await ensureOwned(tx, 'brokers', b.broker_id, req.tenantId, 'Broker');
    const num = await nextNumber(tx, req.tenantId, 'VISIT', b.visit_date);
    const v = await tx.one(`INSERT INTO site_visits(tenant_id,visit_number,enquiry_id,customer_id,project_id,visit_date,employee_id,broker_id,next_action,status,created_by)
      OUTPUT inserted.* VALUES (@t,@n,@e,@c,@p,@d,@em,@br,@na,'SCHEDULED',@u)`,
    { t: req.tenantId, n: num, e: b.enquiry_id, c: customerId, p: b.project_id, d: new Date(b.visit_date), em: emp, br: b.broker_id, na: b.next_action, u: req.user.id });
    await saveVisitPlots(tx, req, v.id, b.project_id, b.plot_ids);
    if (b.enquiry_id) {
      const e = await tx.one('SELECT status FROM enquiries WHERE id=@e', { e: b.enquiry_id });
      if (['NEW', 'CONTACTED', 'INTERESTED'].includes(e.status)) {
        await tx.exec("UPDATE enquiries SET status='SITE_VISIT' WHERE id=@e", { e: b.enquiry_id });
        await logEnquiryStatus(tx, req, b.enquiry_id, e.status, 'SITE_VISIT', `Visit ${num} scheduled`);
      }
    }
    return v;
  });
  await audit(req, 'CREATE', 'site_visit', row.id, null, b);
  res.status(201).json(row);
}));

async function getVisit(req, id, runner = db) {
  const v = await runner.one(`SELECT sv.* FROM site_visits sv WHERE sv.id=@id AND sv.tenant_id=@t AND ${visitScope(req)}`, { id, t: req.tenantId });
  if (!v) throw notFound('Site visit not found');
  return v;
}

r.put('/site-visits/:id', requirePerm('site_visits.edit'), ah(async (req, res) => {
  const b = parse(visitSchema.extend({ status: z.enum(['SCHEDULED', 'CANCELLED']).optional(), cancel_reason: zs.str(500) }), req.body);
  const before = await getVisit(req, req.params.id);
  if (before.status !== 'SCHEDULED') throw unprocessable('Only scheduled visits can be edited');
  if (b.status === 'CANCELLED' && !b.cancel_reason) throw badRequest('Cancellation reason is required');
  await withTx(async tx => {
    await ensureOwned(tx, 'projects', b.project_id, req.tenantId, 'Project');
    if (b.employee_id) await ensureOwned(tx, 'employees', b.employee_id, req.tenantId, 'Employee');
    if (b.broker_id) await ensureOwned(tx, 'brokers', b.broker_id, req.tenantId, 'Broker');
    await tx.exec(`UPDATE site_visits SET project_id=@p, visit_date=@d, employee_id=@em, broker_id=@br, next_action=@na, status=COALESCE(@s,status), cancel_reason=@cr,
      updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id`,
    { p: b.project_id, d: new Date(b.visit_date), em: b.employee_id, br: b.broker_id, na: b.next_action, s: b.status || null, cr: b.cancel_reason, u: req.user.id, id: before.id });
    await saveVisitPlots(tx, req, before.id, b.project_id, b.plot_ids);
  });
  await audit(req, b.status === 'CANCELLED' ? 'CANCEL' : 'UPDATE', 'site_visit', before.id, before, b);
  res.json({ ok: true });
}));

r.post('/site-visits/:id/complete', requirePerm('site_visits.edit'), ah(async (req, res) => {
  const b = parse(z.object({
    feedback: zs.reqStr(2000), outcome: z.enum(['INTERESTED', 'NEGOTIATION', 'NOT_INTERESTED', 'BOOKED', 'THINKING', 'OTHER']),
    quoted_price: zs.nonNeg(), next_action: zs.str(500), next_followup_at: zs.datetime(), plot_ids: z.array(z.string().uuid()).optional(),
  }), req.body);
  const v = await getVisit(req, req.params.id);
  if (v.status !== 'SCHEDULED') throw unprocessable('Visit is already completed or cancelled');
  await withTx(async tx => {
    if (b.plot_ids) await saveVisitPlots(tx, req, v.id, v.project_id, b.plot_ids);
    await tx.exec(`UPDATE site_visits SET status='COMPLETED', feedback=@f, outcome=@o, quoted_price=@qp, next_action=@na, updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id`,
      { f: b.feedback, o: b.outcome, qp: b.quoted_price, na: b.next_action, u: req.user.id, id: v.id });
    if (v.enquiry_id) {
      const e = await tx.one('SELECT * FROM enquiries WHERE id=@e', { e: v.enquiry_id });
      await tx.exec(`INSERT INTO followups(tenant_id,enquiry_id,employee_id,scheduled_at,communication_mode,notes,customer_response,next_followup_at,status,completed_at,created_by)
        VALUES (@t,@e,@em,SYSUTCDATETIME(),'VISIT',@n,@cr,@nf,'COMPLETED',SYSUTCDATETIME(),@u)`,
      { t: req.tenantId, e: e.id, em: v.employee_id, n: `Site visit ${v.visit_number}: ${b.feedback}`, cr: b.outcome, nf: b.next_followup_at ? new Date(b.next_followup_at) : null, u: req.user.id });
      if (b.next_followup_at) {
        await tx.exec("INSERT INTO followups(tenant_id,enquiry_id,employee_id,scheduled_at,status,created_by) VALUES (@t,@e,@em,@s,'PENDING',@u)",
          { t: req.tenantId, e: e.id, em: e.assigned_employee_id || v.employee_id, s: new Date(b.next_followup_at), u: req.user.id });
      }
      const ns = { NEGOTIATION: 'NEGOTIATION', INTERESTED: 'INTERESTED', THINKING: 'INTERESTED' }[b.outcome];
      if (ns && ns !== e.status && TRANSITIONS[e.status]?.includes(ns)) {
        await tx.exec('UPDATE enquiries SET status=@s WHERE id=@e', { s: ns, e: e.id });
        await logEnquiryStatus(tx, req, e.id, e.status, ns, `Visit ${v.visit_number} outcome`);
      }
    }
  });
  await audit(req, 'COMPLETE', 'site_visit', v.id, null, b);
  res.json({ ok: true });
}));

export default r;
