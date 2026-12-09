import { Router } from 'express';
import { db, withTx } from '../db.js';
import { ah, badRequest, notFound, conflict } from '../utils/errors.js';
import { parse, z, zs } from '../utils/validate.js';
import { requirePerm, requireTenant, superAdminOnly } from '../middleware/auth.js';
import { audit } from '../utils/audit.js';

export const publicRouter = Router();
publicRouter.get('/public/plans', ah(async (_req, res) => {
  res.json(await db.query(`SELECT id, code, name, description, price, billing_cycle, max_projects, max_users, max_plots, max_storage_mb
    FROM subscription_plans WHERE is_public=1 AND is_active=1 ORDER BY sort_order`));
}));

const r = Router();
r.use('/subscriptions', requireTenant);

r.get('/subscriptions/current', requirePerm('subscription.view'), ah(async (req, res) => {
  res.json(await db.one(`SELECT s.*, p.code AS plan_code, p.name AS plan_name, p.price, p.billing_cycle, p.max_projects, p.max_users, p.max_plots, p.max_storage_mb, t.status AS tenant_status
    FROM subscriptions s JOIN subscription_plans p ON p.id=s.plan_id JOIN tenants t ON t.id=s.tenant_id WHERE s.tenant_id=@t AND s.is_current=1`, { t: req.tenantId }));
}));

r.get('/subscriptions/history', requirePerm('subscription.view'), ah(async (req, res) => {
  res.json(await db.query(`SELECT s.*, p.name AS plan_name FROM subscriptions s JOIN subscription_plans p ON p.id=s.plan_id WHERE s.tenant_id=@t ORDER BY s.created_at DESC`, { t: req.tenantId }));
}));

r.get('/subscriptions/usage', requirePerm('subscription.view'), ah(async (req, res) => {
  const u = await db.one(`SELECT
    (SELECT COUNT(*) FROM projects WHERE tenant_id=@t AND is_archived=0) AS projects,
    (SELECT COUNT(*) FROM tenant_users WHERE tenant_id=@t AND status='ACTIVE') AS users,
    (SELECT COUNT(*) FROM plots WHERE tenant_id=@t) AS plots,
    (SELECT CAST(COALESCE(SUM(file_size),0)/1048576.0 AS DECIMAL(18,2)) FROM files WHERE tenant_id=@t AND status<>'DELETED') AS storage_mb`, { t: req.tenantId });
  const t = req.tenant;
  res.json({ usage: u, limits: { projects: t.max_projects, users: t.max_users, plots: t.max_plots, storage_mb: t.max_storage_mb } });
}));

r.get('/subscriptions/invoices', requirePerm('subscription.view'), ah(async (req, res) => {
  res.json(await db.query('SELECT * FROM subscription_invoices WHERE tenant_id=@t ORDER BY due_date DESC', { t: req.tenantId }));
}));

r.post('/subscriptions/start-trial', requirePerm('subscription.admin'), ah(async (req, res) => {
  const existing = await db.one("SELECT COUNT(*) AS n FROM subscriptions WHERE tenant_id=@t AND trial_start IS NOT NULL", { t: req.tenantId });
  if (existing.n > 0) throw conflict('A trial has already been used for this workspace');
  const days = parseInt((await db.one("SELECT setting_value FROM platform_settings WHERE setting_key='trial_days'"))?.setting_value || '14', 10);
  const plan = await db.one("SELECT id FROM subscription_plans WHERE code='TRIAL'");
  await withTx(async tx => {
    await tx.exec('UPDATE subscriptions SET is_current=0 WHERE tenant_id=@t', { t: req.tenantId });
    await tx.exec(`INSERT INTO subscriptions(tenant_id,plan_id,trial_start,trial_end,status,is_current,created_by) VALUES (@t,@p,SYSUTCDATETIME(),DATEADD(day,@d,SYSUTCDATETIME()),'TRIAL',1,@u)`, { t: req.tenantId, p: plan.id, d: days, u: req.user.id });
    await tx.exec("UPDATE tenants SET status='TRIAL' WHERE id=@t", { t: req.tenantId });
  });
  res.json({ ok: true });
}));

// Upgrade request: payment gateway is a later enhancement, so the request is
// recorded and the SaaS admin activates manually (spec 3.1).
r.post('/subscriptions/upgrade', requirePerm('subscription.admin'), ah(async (req, res) => {
  const b = parse(z.object({ plan_id: zs.reqUuid(), remarks: zs.str(500) }), req.body);
  const plan = await db.one('SELECT * FROM subscription_plans WHERE id=@p AND is_active=1', { p: b.plan_id });
  if (!plan) throw notFound('Plan not found');
  await db.exec(`INSERT INTO notification_logs(tenant_id,user_id,notification_type,channel,subject,status)
    VALUES (@t,@u,'UPGRADE_REQUEST','SYSTEM',@s,'QUEUED')`, { t: req.tenantId, u: req.user.id, s: `Upgrade to ${plan.name}${b.remarks ? ': ' + b.remarks : ''}` });
  await audit(req, 'UPGRADE_REQUEST', 'subscription', null, null, { plan: plan.code });
  res.json({ ok: true, message: `Upgrade to ${plan.name} requested. The platform team will activate it after payment confirmation.` });
}));

r.post('/subscriptions/cancel', requirePerm('subscription.admin'), ah(async (req, res) => {
  const b = parse(z.object({ reason: zs.reqStr(500) }), req.body);
  await withTx(async tx => {
    await tx.exec("UPDATE subscriptions SET status='CANCELLED', remarks=@r WHERE tenant_id=@t AND is_current=1", { r: b.reason, t: req.tenantId });
    await tx.exec("UPDATE tenants SET status='CANCELLED', updated_at=SYSUTCDATETIME() WHERE id=@t", { t: req.tenantId });
  });
  await audit(req, 'CANCEL', 'subscription', null, null, b);
  res.json({ ok: true });
}));

// ----------------- SaaS Super Admin -----------------
export const adminRouter = Router();
adminRouter.use('/admin', superAdminOnly);

adminRouter.get('/admin/metrics', ah(async (_req, res) => {
  res.json(await db.one(`SELECT
    (SELECT COUNT(*) FROM tenants) AS tenants,
    (SELECT COUNT(*) FROM tenants WHERE status='TRIAL') AS trial,
    (SELECT COUNT(*) FROM tenants WHERE status='ACTIVE') AS active,
    (SELECT COUNT(*) FROM tenants WHERE status='EXPIRED') AS expired,
    (SELECT COUNT(*) FROM tenants WHERE status='SUSPENDED') AS suspended,
    (SELECT COUNT(*) FROM tenants WHERE status='CANCELLED') AS cancelled,
    (SELECT COUNT(*) FROM users WHERE is_super_admin=0) AS users,
    (SELECT COUNT(*) FROM projects) AS projects, (SELECT COUNT(*) FROM plots) AS plots, (SELECT COUNT(*) FROM bookings) AS bookings,
    (SELECT COALESCE(SUM(p.price),0) FROM subscriptions s JOIN subscription_plans p ON p.id=s.plan_id WHERE s.is_current=1 AND s.status='ACTIVE') AS mrr,
    (SELECT COUNT(*) FROM notification_logs WHERE notification_type='UPGRADE_REQUEST' AND status='QUEUED') AS pending_upgrades`));
}));

adminRouter.get('/admin/tenants', ah(async (req, res) => {
  const q = req.query.q ? `%${req.query.q}%` : null;
  res.json(await db.query(`SELECT t.id, t.company_name, t.contact_person, t.email, t.mobile, t.status, t.created_at,
      s.trial_end, s.period_end, p.name AS plan_name,
      (SELECT COUNT(*) FROM tenant_users tu WHERE tu.tenant_id=t.id AND tu.status='ACTIVE') AS users,
      (SELECT COUNT(*) FROM projects pr WHERE pr.tenant_id=t.id) AS projects,
      (SELECT COUNT(*) FROM plots pl WHERE pl.tenant_id=t.id) AS plots
    FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id=t.id AND s.is_current=1 LEFT JOIN subscription_plans p ON p.id=s.plan_id
    WHERE (@q IS NULL OR t.company_name LIKE @q OR t.email LIKE @q) ORDER BY t.created_at DESC`, { q }));
}));

adminRouter.get('/admin/tenants/:id', ah(async (req, res) => {
  const t = await db.one('SELECT * FROM tenants WHERE id=@id', { id: req.params.id });
  if (!t) throw notFound();
  const subs = await db.query('SELECT s.*, p.name AS plan_name FROM subscriptions s JOIN subscription_plans p ON p.id=s.plan_id WHERE s.tenant_id=@id ORDER BY s.created_at DESC', { id: t.id });
  const users = await db.query(`SELECT u.id, u.name, u.email, tu.status, u.last_login_at FROM tenant_users tu JOIN users u ON u.id=tu.user_id WHERE tu.tenant_id=@id`, { id: t.id });
  const requests = await db.query("SELECT * FROM notification_logs WHERE tenant_id=@id AND notification_type='UPGRADE_REQUEST' ORDER BY created_at DESC", { id: t.id });
  res.json({ tenant: t, subscriptions: subs, users, upgrade_requests: requests });
}));

adminRouter.patch('/admin/tenants/:id/status', ah(async (req, res) => {
  const b = parse(z.object({ status: z.enum(['TRIAL', 'ACTIVE', 'EXPIRED', 'SUSPENDED', 'CANCELLED']), remarks: zs.str(500) }), req.body);
  const t = await db.one('SELECT * FROM tenants WHERE id=@id', { id: req.params.id });
  if (!t) throw notFound();
  await withTx(async tx => {
    await tx.exec('UPDATE tenants SET status=@s, updated_at=SYSUTCDATETIME() WHERE id=@id', { s: b.status, id: t.id });
    await tx.exec('UPDATE subscriptions SET status=@s, remarks=COALESCE(@r, remarks) WHERE tenant_id=@id AND is_current=1', { s: b.status, r: b.remarks, id: t.id });
  });
  await audit({ ...req, tenantId: t.id }, 'STATUS_CHANGE', 'tenant', t.id, { status: t.status }, b);
  res.json({ ok: true });
}));

// Manual activation / plan change (pilot launch without payment gateway)
adminRouter.post('/admin/tenants/:id/activate', ah(async (req, res) => {
  const b = parse(z.object({ plan_id: zs.reqUuid(), months: z.coerce.number().int().min(1).max(60).default(1),
    trial_days: z.coerce.number().int().min(0).max(365).optional(), amount: zs.nonNeg(), remarks: zs.str(500) }), req.body);
  const t = await db.one('SELECT * FROM tenants WHERE id=@id', { id: req.params.id });
  if (!t) throw notFound();
  const plan = await db.one('SELECT * FROM subscription_plans WHERE id=@p', { p: b.plan_id });
  if (!plan) throw badRequest('Plan not found');
  await withTx(async tx => {
    await tx.exec('UPDATE subscriptions SET is_current=0 WHERE tenant_id=@t', { t: t.id });
    let sub;
    if (plan.code === 'TRIAL') {
      sub = await tx.one(`INSERT INTO subscriptions(tenant_id,plan_id,trial_start,trial_end,status,is_current,remarks,created_by) OUTPUT inserted.id
        VALUES (@t,@p,SYSUTCDATETIME(),DATEADD(day,@d,SYSUTCDATETIME()),'TRIAL',1,@r,@u)`, { t: t.id, p: plan.id, d: b.trial_days ?? 14, r: b.remarks, u: req.user.id });
      await tx.exec("UPDATE tenants SET status='TRIAL', updated_at=SYSUTCDATETIME() WHERE id=@t", { t: t.id });
    } else {
      sub = await tx.one(`INSERT INTO subscriptions(tenant_id,plan_id,period_start,period_end,status,is_current,remarks,created_by) OUTPUT inserted.id
        VALUES (@t,@p,SYSUTCDATETIME(),DATEADD(month,@m,SYSUTCDATETIME()),'ACTIVE',1,@r,@u)`, { t: t.id, p: plan.id, m: b.months, r: b.remarks, u: req.user.id });
      await tx.exec("UPDATE tenants SET status='ACTIVE', updated_at=SYSUTCDATETIME() WHERE id=@t", { t: t.id });
      const amount = b.amount ?? Number(plan.price) * b.months;
      const cnt = await tx.one('SELECT COUNT(*)+1 AS n FROM subscription_invoices', {});
      await tx.exec(`INSERT INTO subscription_invoices(tenant_id,subscription_id,invoice_number,amount,due_date,paid_date,status)
        VALUES (@t,@s,@n,@a,CAST(SYSUTCDATETIME() AS DATE),CAST(SYSUTCDATETIME() AS DATE),'PAID')`, { t: t.id, s: sub.id, n: `INV-${String(cnt.n).padStart(6, '0')}`, a: amount });
    }
    await tx.exec("UPDATE notification_logs SET status='DONE' WHERE tenant_id=@t AND notification_type='UPGRADE_REQUEST' AND status='QUEUED'", { t: t.id });
  });
  await audit({ ...req, tenantId: t.id }, 'ACTIVATE', 'subscription', t.id, null, { plan: plan.code, months: b.months });
  res.json({ ok: true });
}));

adminRouter.get('/admin/subscriptions', ah(async (_req, res) => {
  res.json(await db.query(`SELECT s.*, t.company_name, p.name AS plan_name, p.price FROM subscriptions s JOIN tenants t ON t.id=s.tenant_id
    JOIN subscription_plans p ON p.id=s.plan_id ORDER BY s.created_at DESC`));
}));

adminRouter.get('/admin/plans', ah(async (_req, res) => { res.json(await db.query('SELECT * FROM subscription_plans ORDER BY sort_order')); }));
const planSchema = z.object({ code: zs.reqStr(40), name: zs.reqStr(100), description: zs.str(500), price: zs.reqNonNeg(), billing_cycle: z.enum(['MONTHLY', 'QUARTERLY', 'YEARLY']),
  max_projects: zs.nonNeg(), max_users: zs.nonNeg(), max_plots: zs.nonNeg(), max_storage_mb: zs.nonNeg(), is_public: zs.bool(), is_active: zs.bool(), sort_order: zs.nonNeg() });
const planParams = b => ({ c: b.code.toUpperCase(), n: b.name, d: b.description, p: b.price, bc: b.billing_cycle, mp: b.max_projects, mu: b.max_users, mpl: b.max_plots, ms: b.max_storage_mb, pub: b.is_public ?? true, act: b.is_active ?? true, so: b.sort_order ?? 0 });
adminRouter.post('/admin/plans', ah(async (req, res) => {
  const b = parse(planSchema, req.body);
  res.status(201).json(await db.one(`INSERT INTO subscription_plans(code,name,description,price,billing_cycle,max_projects,max_users,max_plots,max_storage_mb,is_public,is_active,sort_order)
    OUTPUT inserted.* VALUES (@c,@n,@d,@p,@bc,@mp,@mu,@mpl,@ms,@pub,@act,@so)`, planParams(b)));
}));
adminRouter.put('/admin/plans/:id', ah(async (req, res) => {
  const b = parse(planSchema, req.body);
  await db.exec(`UPDATE subscription_plans SET code=@c,name=@n,description=@d,price=@p,billing_cycle=@bc,max_projects=@mp,max_users=@mu,max_plots=@mpl,
    max_storage_mb=@ms,is_public=@pub,is_active=@act,sort_order=@so WHERE id=@id`, { ...planParams(b), id: req.params.id });
  res.json({ ok: true });
}));
adminRouter.get('/admin/settings', ah(async (_req, res) => {
  res.json(Object.fromEntries((await db.query('SELECT * FROM platform_settings')).map(s => [s.setting_key, s.setting_value])));
}));
adminRouter.put('/admin/settings', ah(async (req, res) => {
  const b = parse(z.object({ trial_days: z.coerce.number().int().min(1).max(365) }), req.body);
  await db.exec("UPDATE platform_settings SET setting_value=@v WHERE setting_key='trial_days'", { v: String(b.trial_days) });
  res.json({ ok: true });
}));

export default r;
