// Employees and brokers (masters) + statements / performance
import { Router } from 'express';
import { db, withTx } from '../db.js';
import { ah, notFound, badRequest } from '../utils/errors.js';
import { parse, z, zs } from '../utils/validate.js';
import { requirePerm, requireTenant } from '../middleware/auth.js';
import { audit } from '../utils/audit.js';
import { nextCode } from '../utils/numbering.js';
import { paginate, sortClause, Where } from '../utils/query.js';
import { maybeExport } from '../utils/export.js';

const r = Router();
r.use(requireTenant);

const BASIS = ['PCT_GROSS', 'PCT_NET', 'PCT_AGREED', 'FIXED_PER_PLOT', 'FIXED_PER_SQFT'];
const empSchema = z.object({
  employee_code: zs.str(30), name: zs.reqStr(150), mobile: zs.optMobile(), email: zs.email(), designation: zs.str(100),
  joining_date: zs.date(), address: zs.str(500), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), project_ids: z.array(z.string().uuid()).optional(),
});

r.get('/employees', requirePerm('employees.view', 'enquiries.view', 'bookings.view'), ah(async (req, res) => {
  const w = new Where('e.tenant_id=@t', { t: req.tenantId }).add('e.status=?', req.query.status)
    .add('(e.name LIKE ? OR e.employee_code LIKE ? OR e.mobile LIKE ?)', req.query.q ? `%${req.query.q}%` : null);
  const out = await paginate(db, {
    select: `e.*, (SELECT STRING_AGG(p.name, ', ') FROM employee_projects ep JOIN projects p ON p.id=ep.project_id WHERE ep.employee_id=e.id) AS projects,
      (SELECT STRING_AGG(CAST(ep.project_id AS NVARCHAR(40)), ',') FROM employee_projects ep WHERE ep.employee_id=e.id) AS project_ids,
      (SELECT TOP 1 u.email FROM tenant_users tu JOIN users u ON u.id=tu.user_id WHERE tu.employee_id=e.id AND tu.tenant_id=e.tenant_id) AS login_email`,
    from: `FROM employees e ${w.sql}`, params: w.params, q: req.query, all: req.query.all === '1',
    order: sortClause(req.query, { name: 'e.name', code: 'e.employee_code', joining_date: 'e.joining_date' }, 'e.name'),
  });
  out.data = out.data.map(x => ({ ...x, project_ids: x.project_ids ? x.project_ids.split(',') : [] }));
  if (await maybeExport(req, res, { filename: 'employees', title: 'Employees', rows: out.data, columns: [
    { key: 'employee_code', header: 'Code' }, { key: 'name', header: 'Name', width: 24 }, { key: 'mobile', header: 'Mobile' },
    { key: 'designation', header: 'Designation' }, { key: 'joining_date', header: 'Joined' }, { key: 'projects', header: 'Projects', width: 30 }, { key: 'status', header: 'Status' }] })) return;
  res.json(out);
}));

async function saveEmpProjects(tx, req, empId, ids) {
  if (!ids) return;
  await tx.exec('DELETE FROM employee_projects WHERE employee_id=@e AND tenant_id=@t', { e: empId, t: req.tenantId });
  for (const p of ids) {
    if (!(await tx.one('SELECT id FROM projects WHERE id=@p AND tenant_id=@t', { p, t: req.tenantId }))) throw badRequest('Project not found');
    await tx.exec('INSERT INTO employee_projects(tenant_id, employee_id, project_id) VALUES (@t,@e,@p)', { t: req.tenantId, e: empId, p });
  }
}

r.post('/employees', requirePerm('employees.create'), ah(async (req, res) => {
  const b = parse(empSchema, req.body);
  const row = await withTx(async tx => {
    const code = b.employee_code || await nextCode(tx, req.tenantId, 'EMPLOYEE');
    const e = await tx.one(`INSERT INTO employees(tenant_id,employee_code,name,mobile,email,designation,joining_date,address,status,created_by)
      OUTPUT inserted.* VALUES (@t,@c,@n,@m,@e,@d,@j,@a,COALESCE(@s,'ACTIVE'),@u)`,
    { t: req.tenantId, c: code, n: b.name, m: b.mobile, e: b.email, d: b.designation, j: b.joining_date, a: b.address, s: b.status, u: req.user.id });
    await saveEmpProjects(tx, req, e.id, b.project_ids);
    return e;
  });
  await audit(req, 'CREATE', 'employee', row.id, null, b);
  res.status(201).json(row);
}));

r.put('/employees/:id', requirePerm('employees.edit'), ah(async (req, res) => {
  const b = parse(empSchema, req.body);
  const before = await db.one('SELECT * FROM employees WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
  if (!before) throw notFound();
  await withTx(async tx => {
    await tx.exec(`UPDATE employees SET employee_code=COALESCE(@c,employee_code), name=@n, mobile=@m, email=@e, designation=@d, joining_date=@j, address=@a,
      status=COALESCE(@s,status), updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id AND tenant_id=@t`,
    { c: b.employee_code, n: b.name, m: b.mobile, e: b.email, d: b.designation, j: b.joining_date, a: b.address, s: b.status, u: req.user.id, id: before.id, t: req.tenantId });
    await saveEmpProjects(tx, req, before.id, b.project_ids);
  });
  await audit(req, 'UPDATE', 'employee', before.id, before, b);
  res.json({ ok: true });
}));

// GET /employees/:id/performance
r.get('/employees/:id/performance', requirePerm('employees.view', 'reports.view'), ah(async (req, res) => {
  const e = await db.one('SELECT * FROM employees WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
  if (!e) throw notFound();
  const p = { t: req.tenantId, e: e.id, f: req.query.from || null, to: req.query.to || null };
  const dr = col => `(@f IS NULL OR ${col} >= @f) AND (@to IS NULL OR ${col} < DATEADD(day,1,CAST(@to AS DATE)))`;
  const stats = await db.one(`SELECT
    (SELECT COUNT(*) FROM enquiries WHERE tenant_id=@t AND assigned_employee_id=@e AND ${dr('enquiry_date')}) AS enquiries,
    (SELECT COUNT(*) FROM followups WHERE tenant_id=@t AND employee_id=@e AND status='COMPLETED' AND ${dr('completed_at')}) AS followups_done,
    (SELECT COUNT(*) FROM followups WHERE tenant_id=@t AND employee_id=@e AND status='PENDING' AND scheduled_at < CAST(SYSUTCDATETIME() AS DATE)) AS followups_overdue,
    (SELECT COUNT(*) FROM site_visits WHERE tenant_id=@t AND employee_id=@e AND status='COMPLETED' AND ${dr('visit_date')}) AS visits,
    (SELECT COUNT(*) FROM bookings WHERE tenant_id=@t AND employee_id=@e AND status<>'CANCELLED' AND ${dr('booking_date')}) AS bookings,
    (SELECT COALESCE(SUM(final_amount),0) FROM bookings WHERE tenant_id=@t AND employee_id=@e AND status<>'CANCELLED' AND ${dr('booking_date')}) AS sale_value,
    (SELECT COUNT(*) FROM registrations rg JOIN bookings b ON b.id=rg.booking_id WHERE rg.tenant_id=@t AND b.employee_id=@e AND ${dr('rg.registration_date')}) AS registrations`, p);
  res.json({ employee: e, ...stats });
}));

// ----- Incentives (optional, P1) -----
r.get('/incentives', requirePerm('employees.view'), ah(async (req, res) => {
  res.json(await db.query(`SELECT i.*, e.name AS employee_name, b.booking_number,
    COALESCE((SELECT SUM(amount) FROM incentive_payments ip WHERE ip.incentive_id=i.id),0) AS paid
    FROM employee_incentives i JOIN employees e ON e.id=i.employee_id LEFT JOIN bookings b ON b.id=i.booking_id WHERE i.tenant_id=@t ORDER BY i.created_at DESC`, { t: req.tenantId }));
}));
r.post('/incentives', requirePerm('employees.edit'), ah(async (req, res) => {
  const b = parse(z.object({ employee_id: zs.reqUuid(), booking_id: zs.uuid(), amount: zs.positive(), remarks: zs.str(500) }), req.body);
  if (!(await db.one('SELECT id FROM employees WHERE id=@e AND tenant_id=@t', { e: b.employee_id, t: req.tenantId }))) throw badRequest('Employee not found');
  if (b.booking_id && !(await db.one('SELECT id FROM bookings WHERE id=@e AND tenant_id=@t', { e: b.booking_id, t: req.tenantId }))) throw badRequest('Booking not found');
  const row = await db.one(`INSERT INTO employee_incentives(tenant_id,employee_id,booking_id,amount,remarks,status,created_by) OUTPUT inserted.* VALUES (@t,@e,@b,@a,@r,'APPROVED',@u)`,
    { t: req.tenantId, e: b.employee_id, b: b.booking_id, a: b.amount, r: b.remarks, u: req.user.id });
  await audit(req, 'CREATE', 'incentive', row.id, null, b);
  res.status(201).json(row);
}));
r.post('/incentives/:id/payments', requirePerm('commissions.create'), ah(async (req, res) => {
  const b = parse(z.object({ amount: zs.positive(), payment_date: zs.reqDate(), reference: zs.str(100) }), req.body);
  await withTx(async tx => {
    const inc = await tx.one('SELECT * FROM employee_incentives WITH (UPDLOCK) WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
    if (!inc) throw notFound();
    const paid = Number((await tx.one('SELECT COALESCE(SUM(amount),0) AS s FROM incentive_payments WHERE incentive_id=@i', { i: inc.id })).s);
    if (paid + b.amount > Number(inc.amount) + 0.001) throw badRequest('Payment exceeds incentive balance');
    await tx.exec('INSERT INTO incentive_payments(tenant_id,incentive_id,amount,payment_date,reference,created_by) VALUES (@t,@i,@a,@d,@r,@u)',
      { t: req.tenantId, i: inc.id, a: b.amount, d: b.payment_date, r: b.reference, u: req.user.id });
    await tx.exec('UPDATE employee_incentives SET status=@s WHERE id=@i', { s: paid + b.amount >= Number(inc.amount) - 0.001 ? 'PAID' : 'PARTIALLY_PAID', i: inc.id });
  });
  await audit(req, 'PAYMENT', 'incentive', req.params.id, null, b);
  res.json({ ok: true });
}));

// ----- Brokers -----
const brokerSchema = z.object({
  broker_code: zs.str(30), name: zs.reqStr(150), mobile: zs.optMobile(), email: zs.email(), address: zs.str(500), pan: zs.pan(),
  bank_name: zs.str(100), bank_account: zs.str(40), ifsc: zs.str(20), default_basis: zs.enumOpt(BASIS), default_rate: zs.nonNeg(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});
r.get('/brokers', requirePerm('brokers.view', 'enquiries.view', 'bookings.view'), ah(async (req, res) => {
  const w = new Where('b.tenant_id=@t', { t: req.tenantId }).add('b.status=?', req.query.status)
    .add('(b.name LIKE ? OR b.broker_code LIKE ? OR b.mobile LIKE ?)', req.query.q ? `%${req.query.q}%` : null);
  if (req.dataScope === 'OWN' && req.brokerId) w.add('b.id=?', req.brokerId);
  const out = await paginate(db, {
    select: `b.id, b.broker_code, b.name, b.mobile, b.email, b.address, b.default_basis, b.default_rate, b.status, b.created_at, b.bank_name, b.ifsc,
      CASE WHEN b.pan IS NULL THEN NULL ELSE CONCAT(LEFT(b.pan,2),'XXXXX',RIGHT(b.pan,3)) END AS pan_masked,
      CASE WHEN b.bank_account IS NULL THEN NULL ELSE CONCAT('XXXX',RIGHT(b.bank_account,4)) END AS bank_account_masked`,
    from: `FROM brokers b ${w.sql}`, params: w.params, q: req.query, all: req.query.all === '1',
    order: sortClause(req.query, { name: 'b.name', code: 'b.broker_code' }, 'b.name'),
  });
  if (await maybeExport(req, res, { filename: 'brokers', title: 'Brokers', rows: out.data, columns: [
    { key: 'broker_code', header: 'Code' }, { key: 'name', header: 'Name', width: 24 }, { key: 'mobile', header: 'Mobile' },
    { key: 'default_basis', header: 'Basis' }, { key: 'default_rate', header: 'Rate' }, { key: 'status', header: 'Status' }] })) return;
  res.json(out);
}));
r.get('/brokers/:id', requirePerm('brokers.view'), ah(async (req, res) => {
  const b = await db.one('SELECT * FROM brokers WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
  if (!b) throw notFound();
  if (!req.perms.has('brokers.edit')) { b.pan = b.pan ? b.pan.slice(0, 2) + 'XXXXX' + b.pan.slice(-3) : null; b.bank_account = b.bank_account ? 'XXXX' + b.bank_account.slice(-4) : null; }
  b.rules = await db.query('SELECT cr.*, p.name AS project_name FROM commission_rules cr LEFT JOIN projects p ON p.id=cr.project_id WHERE cr.tenant_id=@t AND cr.broker_id=@b', { t: req.tenantId, b: b.id });
  res.json(b);
}));
const brokerParams = (req, b) => ({ t: req.tenantId, n: b.name, m: b.mobile, e: b.email, a: b.address, p: b.pan, bn: b.bank_name, ba: b.bank_account, i: b.ifsc, db: b.default_basis, dr: b.default_rate, s: b.status, u: req.user.id });
r.post('/brokers', requirePerm('brokers.create'), ah(async (req, res) => {
  const b = parse(brokerSchema, req.body);
  const row = await withTx(async tx => {
    const code = b.broker_code || await nextCode(tx, req.tenantId, 'BROKER');
    return tx.one(`INSERT INTO brokers(tenant_id,broker_code,name,mobile,email,address,pan,bank_name,bank_account,ifsc,default_basis,default_rate,status,created_by)
      OUTPUT inserted.id, inserted.broker_code VALUES (@t,@c,@n,@m,@e,@a,@p,@bn,@ba,@i,@db,@dr,COALESCE(@s,'ACTIVE'),@u)`, { ...brokerParams(req, b), c: code });
  });
  await audit(req, 'CREATE', 'broker', row.id, null, b);
  res.status(201).json(row);
}));
r.put('/brokers/:id', requirePerm('brokers.edit'), ah(async (req, res) => {
  const b = parse(brokerSchema, req.body);
  const before = await db.one('SELECT * FROM brokers WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
  if (!before) throw notFound();
  await db.exec(`UPDATE brokers SET broker_code=COALESCE(@c,broker_code), name=@n, mobile=@m, email=@e, address=@a, pan=@p, bank_name=@bn, bank_account=@ba, ifsc=@i,
    default_basis=@db, default_rate=@dr, status=COALESCE(@s,status), updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id AND tenant_id=@t`,
  { ...brokerParams(req, b), c: b.broker_code, id: before.id });
  await audit(req, 'UPDATE', 'broker', before.id, before, b);
  res.json({ ok: true });
}));

// ----- Commission rules -----
r.get('/commission-rules', requirePerm('brokers.view', 'commissions.view'), ah(async (req, res) => {
  res.json(await db.query(`SELECT cr.*, p.name AS project_name, b.name AS broker_name FROM commission_rules cr
    LEFT JOIN projects p ON p.id=cr.project_id LEFT JOIN brokers b ON b.id=cr.broker_id WHERE cr.tenant_id=@t ORDER BY cr.created_at DESC`, { t: req.tenantId }));
}));
const ruleSchema = z.object({ project_id: zs.uuid(), broker_id: zs.uuid(), calculation_type: z.enum(BASIS), rate: zs.reqNonNeg(), is_active: zs.bool() });
r.post('/commission-rules', requirePerm('brokers.edit', 'commissions.admin'), ah(async (req, res) => {
  const b = parse(ruleSchema, req.body);
  if (b.project_id && !(await db.one('SELECT id FROM projects WHERE id=@p AND tenant_id=@t', { p: b.project_id, t: req.tenantId }))) throw badRequest('Project not found');
  if (b.broker_id && !(await db.one('SELECT id FROM brokers WHERE id=@p AND tenant_id=@t', { p: b.broker_id, t: req.tenantId }))) throw badRequest('Broker not found');
  const row = await db.one(`INSERT INTO commission_rules(tenant_id,project_id,broker_id,calculation_type,rate,is_active,created_by) OUTPUT inserted.*
    VALUES (@t,@p,@b,@c,@r,COALESCE(@a,1),@u)`, { t: req.tenantId, p: b.project_id, b: b.broker_id, c: b.calculation_type, r: b.rate, a: b.is_active ?? null, u: req.user.id });
  await audit(req, 'CREATE', 'commission_rule', row.id, null, b);
  res.status(201).json(row);
}));
r.put('/commission-rules/:id', requirePerm('brokers.edit', 'commissions.admin'), ah(async (req, res) => {
  const b = parse(ruleSchema, req.body);
  const n = await db.exec('UPDATE commission_rules SET calculation_type=@c, rate=@r, is_active=COALESCE(@a,is_active) WHERE id=@id AND tenant_id=@t',
    { c: b.calculation_type, r: b.rate, a: b.is_active ?? null, id: req.params.id, t: req.tenantId });
  if (!n[0]) throw notFound();
  await audit(req, 'UPDATE', 'commission_rule', req.params.id, null, b);
  res.json({ ok: true });
}));

export default r;
