import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import nodemailer from 'nodemailer';
import { db, withTx } from '../db.js';
import { config, isProd } from '../config.js';
import { ah, unauthorized, conflict, badRequest } from '../utils/errors.js';
import { parse, z, zs } from '../utils/validate.js';
import { authenticate, signAccess, loadTenantContext } from '../middleware/auth.js';
import { seedTenant } from '../services/tenantSetup.js';
import { audit } from '../utils/audit.js';

const r = Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, please try again later.' } } });
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const COOKIE = 'rd_rt';
const cookieOpts = () => ({ httpOnly: true, secure: isProd, sameSite: 'strict', path: '/api/v1/auth', maxAge: config.refreshTtlDays * 86400 * 1000 });
const passwordRule = z.string().min(8, 'must be at least 8 characters').max(100)
  .regex(/[A-Za-z]/, 'must contain a letter').regex(/[0-9]/, 'must contain a number');

async function issueSession(req, res, user, tenantId) {
  const raw = crypto.randomBytes(48).toString('base64url');
  await db.exec(`INSERT INTO refresh_tokens(user_id, tenant_id, token_hash, expires_at) VALUES (@u,@t,@h, DATEADD(day, @d, SYSUTCDATETIME()))`,
    { u: user.id, t: tenantId || null, h: sha(raw), d: config.refreshTtlDays });
  res.cookie(COOKIE, raw, cookieOpts());
  return signAccess(user, tenantId);
}

async function userTenants(userId) {
  return db.query(`SELECT t.id, t.company_name, t.status FROM tenant_users tu JOIN tenants t ON t.id = tu.tenant_id
    WHERE tu.user_id=@u AND tu.status='ACTIVE' ORDER BY t.company_name`, { u: userId });
}

// POST /auth/register - create promoter workspace + initial admin (SCR-002)
r.post('/register', limiter, ah(async (req, res) => {
  const b = parse(z.object({
    company_name: zs.reqStr(200), contact_person: zs.reqStr(150), email: z.string().trim().toLowerCase().email(),
    mobile: zs.mobile(), address: zs.str(500), city: zs.str(100), state: zs.str(100), pincode: zs.str(10),
    password: passwordRule,
  }), req.body);
  const existing = await db.one('SELECT id FROM users WHERE email=@e', { e: b.email });
  if (existing) throw conflict('An account with this email already exists. Please sign in.');
  const trialDays = parseInt((await db.one("SELECT setting_value FROM platform_settings WHERE setting_key='trial_days'"))?.setting_value || '14', 10);
  const plan = await db.one("SELECT id FROM subscription_plans WHERE code='TRIAL'");
  const hash = await bcrypt.hash(b.password, 12);
  const out = await withTx(async tx => {
    const t = await tx.one(`INSERT INTO tenants(company_name, contact_person, email, mobile, address, city, state, pincode, status)
      OUTPUT inserted.id VALUES (@cn,@cp,@e,@m,@a,@c,@s,@p,'TRIAL')`,
      { cn: b.company_name, cp: b.contact_person, e: b.email, m: b.mobile, a: b.address, c: b.city, s: b.state, p: b.pincode });
    await tx.exec(`INSERT INTO subscriptions(tenant_id, plan_id, trial_start, trial_end, status, is_current, remarks)
      VALUES (@t,@p,SYSUTCDATETIME(),DATEADD(day,@d,SYSUTCDATETIME()),'TRIAL',1,'Self-service registration trial')`, { t: t.id, p: plan.id, d: trialDays });
    const u = await tx.one(`INSERT INTO users(email,password_hash,name,mobile) OUTPUT inserted.id, inserted.email, inserted.name, inserted.is_super_admin
      VALUES (@e,@h,@n,@m)`, { e: b.email, h: hash, n: b.contact_person, m: b.mobile });
    const roleIds = await seedTenant(tx, t.id);
    const emp = await tx.one(`INSERT INTO employees(tenant_id, employee_code, name, mobile, email, designation, joining_date)
      OUTPUT inserted.id VALUES (@t,'EMP0001',@n,@m,@e,'Promoter',CAST(SYSUTCDATETIME() AS DATE))`, { t: t.id, n: b.contact_person, m: b.mobile, e: b.email });
    await tx.exec(`INSERT INTO document_sequences(tenant_id, document_type, financial_year, next_number) VALUES (@t,'EMPLOYEE','ALL',2)`, { t: t.id });
    await tx.exec('INSERT INTO tenant_users(tenant_id,user_id,employee_id) VALUES (@t,@u,@e)', { t: t.id, u: u.id, e: emp.id });
    await tx.exec('INSERT INTO user_roles(tenant_id,user_id,role_id) VALUES (@t,@u,@r)', { t: t.id, u: u.id, r: roleIds['Company Admin'] });
    return { tenantId: t.id, user: u };
  });
  req.tenantId = out.tenantId; req.user = out.user;
  await audit(req, 'REGISTER', 'tenant', out.tenantId, null, { company_name: b.company_name, email: b.email });
  const access_token = await issueSession(req, res, out.user, out.tenantId);
  res.status(201).json({ access_token, tenant_id: out.tenantId });
}));

// POST /auth/login
r.post('/login', limiter, ah(async (req, res) => {
  const b = parse(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1), tenant_id: zs.uuid() }), req.body);
  const user = await db.one('SELECT * FROM users WHERE email=@e', { e: b.email });
  const ok = user && user.status === 'ACTIVE' && await bcrypt.compare(b.password, user.password_hash);
  await db.exec('INSERT INTO login_logs(user_id, tenant_id, email, success, ip_address, user_agent) VALUES (@u,@t,@e,@s,@ip,@ua)',
    { u: user?.id || null, t: b.tenant_id || null, e: b.email, s: !!ok, ip: req.ip, ua: String(req.headers['user-agent'] || '').slice(0, 400) });
  if (!ok) throw unauthorized('Invalid email or password');
  const tenants = await userTenants(user.id);
  let tenantId = b.tenant_id || null;
  if (tenantId && !tenants.some(t => t.id.toLowerCase() === tenantId.toLowerCase())) throw unauthorized('No access to this workspace');
  if (!tenantId && tenants.length === 1) tenantId = tenants[0].id;
  if (!tenantId && tenants.length > 1) return res.json({ select_tenant: true, tenants });
  if (!tenantId && !user.is_super_admin) throw unauthorized('Your account is not linked to an active workspace');
  await db.exec('UPDATE users SET last_login_at=SYSUTCDATETIME() WHERE id=@u', { u: user.id });
  const access_token = await issueSession(req, res, user, tenantId);
  res.json({ access_token, tenant_id: tenantId });
}));

// POST /auth/refresh - rotate refresh token (cookie)
r.post('/refresh', ah(async (req, res) => {
  const raw = req.cookies?.[COOKIE];
  if (!raw) throw unauthorized('No session');
  const row = await db.one(`SELECT rt.*, u.status, u.is_super_admin, u.email, u.name FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id
    WHERE rt.token_hash=@h`, { h: sha(raw) });
  if (!row || row.revoked_at || new Date(row.expires_at) < new Date() || row.status !== 'ACTIVE') {
    if (row && row.revoked_at) await db.exec('UPDATE refresh_tokens SET revoked_at=SYSUTCDATETIME() WHERE user_id=@u AND revoked_at IS NULL', { u: row.user_id }); // reuse detection
    res.clearCookie(COOKIE, { path: '/api/v1/auth' });
    throw unauthorized('Session expired');
  }
  if (row.tenant_id && !(await loadTenantContext(row.user_id, row.tenant_id))) throw unauthorized('No access to this workspace');
  await db.exec('UPDATE refresh_tokens SET revoked_at=SYSUTCDATETIME() WHERE id=@id', { id: row.id });
  const access_token = await issueSession(req, res, { id: row.user_id, is_super_admin: row.is_super_admin }, row.tenant_id);
  res.json({ access_token, tenant_id: row.tenant_id });
}));

r.post('/logout', ah(async (req, res) => {
  const raw = req.cookies?.[COOKIE];
  if (raw) await db.exec('UPDATE refresh_tokens SET revoked_at=SYSUTCDATETIME() WHERE token_hash=@h AND revoked_at IS NULL', { h: sha(raw) });
  res.clearCookie(COOKIE, { path: '/api/v1/auth' });
  res.json({ ok: true });
}));

// POST /auth/switch-tenant
r.post('/switch-tenant', authenticate, ah(async (req, res) => {
  const b = parse(z.object({ tenant_id: zs.reqUuid() }), req.body);
  const tenants = await userTenants(req.user.id);
  if (!tenants.some(t => t.id.toLowerCase() === b.tenant_id.toLowerCase())) throw unauthorized('No access to this workspace');
  const raw = req.cookies?.[COOKIE];
  if (raw) await db.exec('UPDATE refresh_tokens SET revoked_at=SYSUTCDATETIME() WHERE token_hash=@h', { h: sha(raw) });
  const access_token = await issueSession(req, res, req.user, b.tenant_id);
  res.json({ access_token, tenant_id: b.tenant_id });
}));

r.post('/forgot-password', limiter, ah(async (req, res) => {
  const b = parse(z.object({ email: z.string().trim().toLowerCase().email() }), req.body);
  const user = await db.one("SELECT id, email, name FROM users WHERE email=@e AND status='ACTIVE'", { e: b.email });
  if (user) {
    const token = crypto.randomBytes(32).toString('base64url');
    await db.exec('UPDATE users SET reset_token_hash=@h, reset_token_expiry=DATEADD(minute,30,SYSUTCDATETIME()) WHERE id=@u', { h: sha(token), u: user.id });
    const link = `${config.appUrl}/reset-password?token=${token}`;
    let status = 'SKIPPED', error = null;
    if (config.smtp) {
      try {
        await nodemailer.createTransport(config.smtp).sendMail({ from: config.smtp.from, to: user.email, subject: `${config.appName} password reset`,
          text: `Hello ${user.name},\n\nUse this link within 30 minutes to reset your password:\n${link}\n\nIf you did not request this, ignore this email.` });
        status = 'SENT';
      } catch (e) { status = 'FAILED'; error = e.message.slice(0, 900); }
    } else if (!isProd) {
      console.log(`[dev] password reset link for ${user.email}: ${link}`);
    }
    await db.exec(`INSERT INTO notification_logs(user_id, notification_type, channel, recipient, subject, status, error)
      VALUES (@u,'PASSWORD_RESET','EMAIL',@r,'Password reset',@s,@er)`, { u: user.id, r: user.email, s: status, er: error });
  }
  res.json({ ok: true, message: 'If the email is registered, a reset link has been sent.' });
}));

r.post('/reset-password', limiter, ah(async (req, res) => {
  const b = parse(z.object({ token: z.string().min(20), password: passwordRule }), req.body);
  const user = await db.one('SELECT id FROM users WHERE reset_token_hash=@h AND reset_token_expiry > SYSUTCDATETIME()', { h: sha(b.token) });
  if (!user) throw badRequest('Reset link is invalid or has expired');
  await db.exec(`UPDATE users SET password_hash=@p, reset_token_hash=NULL, reset_token_expiry=NULL, updated_at=SYSUTCDATETIME() WHERE id=@u;
    UPDATE refresh_tokens SET revoked_at=SYSUTCDATETIME() WHERE user_id=@u AND revoked_at IS NULL`, { p: await bcrypt.hash(b.password, 12), u: user.id });
  res.json({ ok: true });
}));

r.post('/change-password', authenticate, ah(async (req, res) => {
  const b = parse(z.object({ current_password: z.string().min(1), new_password: passwordRule }), req.body);
  const u = await db.one('SELECT password_hash FROM users WHERE id=@u', { u: req.user.id });
  if (!(await bcrypt.compare(b.current_password, u.password_hash))) throw badRequest('Current password is incorrect');
  await db.exec('UPDATE users SET password_hash=@p, updated_at=SYSUTCDATETIME() WHERE id=@u', { p: await bcrypt.hash(b.new_password, 12), u: req.user.id });
  await audit(req, 'CHANGE_PASSWORD', 'user', req.user.id);
  res.json({ ok: true });
}));

// GET /auth/me
r.get('/me', authenticate, ah(async (req, res) => {
  const tenants = await userTenants(req.user.id);
  let tenant = null;
  if (req.tenantId) {
    const t = await db.one(`SELECT t.id, t.company_name, t.status, t.timezone, t.currency, t.logo_file_id, s.trial_end, s.period_end, p.name AS plan_name, p.code AS plan_code
      FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id=t.id AND s.is_current=1 LEFT JOIN subscription_plans p ON p.id=s.plan_id WHERE t.id=@t`, { t: req.tenantId });
    let status = t.status;
    if (status === 'TRIAL' && t.trial_end && new Date(t.trial_end) < new Date()) status = 'EXPIRED';
    tenant = { ...t, status, read_only: !['TRIAL', 'ACTIVE'].includes(status) };
  }
  res.json({
    user: { id: req.user.id, email: req.user.email, name: req.user.name, mobile: req.user.mobile, is_super_admin: !!req.user.is_super_admin },
    tenant, tenants, permissions: req.perms ? [...req.perms] : [], roles: req.roles || [], data_scope: req.dataScope || null,
    employee_id: req.employeeId || null, broker_id: req.brokerId || null,
  });
}));

export default r;
