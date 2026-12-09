import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db, withTx } from '../db.js';
import { ah, badRequest, notFound, conflict } from '../utils/errors.js';
import { parse, z, zs } from '../utils/validate.js';
import { requirePerm, requireTenant, invalidatePermCache } from '../middleware/auth.js';
import { checkLimit } from '../middleware/tenant.js';
import { audit } from '../utils/audit.js';
import { MODULES, ACTIONS } from '../permissions.js';

const r = Router();
r.use(requireTenant);

r.get('/users', requirePerm('users.view'), ah(async (req, res) => {
  const rows = await db.query(`SELECT u.id, u.name, u.email, u.mobile, u.last_login_at, tu.status, tu.employee_id, tu.broker_id,
      e.name AS employee_name, b.name AS broker_name,
      (SELECT STRING_AGG(r.role_name, ', ') FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND ur.tenant_id=@t) AS roles,
      (SELECT STRING_AGG(CAST(ur.role_id AS NVARCHAR(40)), ',') FROM user_roles ur WHERE ur.user_id=u.id AND ur.tenant_id=@t) AS role_ids
    FROM tenant_users tu JOIN users u ON u.id=tu.user_id
    LEFT JOIN employees e ON e.id=tu.employee_id LEFT JOIN brokers b ON b.id=tu.broker_id
    WHERE tu.tenant_id=@t ORDER BY u.name`, { t: req.tenantId });
  res.json(rows.map(x => ({ ...x, role_ids: x.role_ids ? x.role_ids.split(',') : [] })));
}));

const userSchema = z.object({
  name: zs.reqStr(150), email: z.string().trim().toLowerCase().email(), mobile: zs.optMobile(),
  password: z.string().min(8).max(100).optional(), role_ids: z.array(z.string().uuid()).min(1, 'select at least one role'),
  employee_id: zs.uuid(), broker_id: zs.uuid(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});

async function validateRefs(tx, req, b) {
  for (const rid of b.role_ids) {
    if (!(await tx.one('SELECT id FROM roles WHERE id=@r AND tenant_id=@t', { r: rid, t: req.tenantId }))) throw badRequest('Role not found');
  }
  if (b.employee_id && !(await tx.one('SELECT id FROM employees WHERE id=@e AND tenant_id=@t', { e: b.employee_id, t: req.tenantId }))) throw badRequest('Employee not found');
  if (b.broker_id && !(await tx.one('SELECT id FROM brokers WHERE id=@e AND tenant_id=@t', { e: b.broker_id, t: req.tenantId }))) throw badRequest('Broker not found');
}

// Create / invite a user into this tenant
r.post('/users', requirePerm('users.create'), ah(async (req, res) => {
  const b = parse(userSchema, req.body);
  await checkLimit(req, 'users');
  const out = await withTx(async tx => {
    await validateRefs(tx, req, b);
    let user = await tx.one('SELECT id FROM users WHERE email=@e', { e: b.email });
    if (user) {
      if (await tx.one('SELECT id FROM tenant_users WHERE tenant_id=@t AND user_id=@u', { t: req.tenantId, u: user.id })) throw conflict('User already belongs to this workspace');
    } else {
      if (!b.password) throw badRequest('Password is required for a new user');
      user = await tx.one('INSERT INTO users(email,password_hash,name,mobile) OUTPUT inserted.id VALUES (@e,@h,@n,@m)',
        { e: b.email, h: await bcrypt.hash(b.password, 12), n: b.name, m: b.mobile });
    }
    await tx.exec('INSERT INTO tenant_users(tenant_id,user_id,employee_id,broker_id) VALUES (@t,@u,@e,@b)', { t: req.tenantId, u: user.id, e: b.employee_id, b: b.broker_id });
    for (const rid of b.role_ids) await tx.exec('INSERT INTO user_roles(tenant_id,user_id,role_id) VALUES (@t,@u,@r)', { t: req.tenantId, u: user.id, r: rid });
    return user;
  });
  await audit(req, 'CREATE', 'user', out.id, null, { ...b, password: undefined });
  invalidatePermCache();
  res.status(201).json(out);
}));

r.put('/users/:id', requirePerm('users.edit'), ah(async (req, res) => {
  const b = parse(userSchema.extend({ email: z.string().optional() }), req.body);
  const tu = await db.one('SELECT * FROM tenant_users WHERE tenant_id=@t AND user_id=@u', { t: req.tenantId, u: req.params.id });
  if (!tu) throw notFound('User not found');
  if (req.params.id.toLowerCase() === req.user.id.toLowerCase() && b.status === 'INACTIVE') throw badRequest('You cannot deactivate yourself');
  await withTx(async tx => {
    await validateRefs(tx, req, b);
    await tx.exec('UPDATE users SET name=@n, mobile=@m, updated_at=SYSUTCDATETIME() WHERE id=@u', { n: b.name, m: b.mobile, u: req.params.id });
    await tx.exec('UPDATE tenant_users SET employee_id=@e, broker_id=@b, status=COALESCE(@s,status) WHERE tenant_id=@t AND user_id=@u',
      { e: b.employee_id, b: b.broker_id, s: b.status, t: req.tenantId, u: req.params.id });
    await tx.exec('DELETE FROM user_roles WHERE tenant_id=@t AND user_id=@u', { t: req.tenantId, u: req.params.id });
    for (const rid of b.role_ids) await tx.exec('INSERT INTO user_roles(tenant_id,user_id,role_id) VALUES (@t,@u,@r)', { t: req.tenantId, u: req.params.id, r: rid });
    if (b.status === 'INACTIVE') await tx.exec('UPDATE refresh_tokens SET revoked_at=SYSUTCDATETIME() WHERE user_id=@u AND tenant_id=@t AND revoked_at IS NULL', { u: req.params.id, t: req.tenantId });
  });
  await audit(req, 'UPDATE', 'user', req.params.id, tu, { ...b, password: undefined });
  invalidatePermCache();
  res.json({ ok: true });
}));

r.post('/users/:id/reset-password', requirePerm('users.admin'), ah(async (req, res) => {
  const b = parse(z.object({ password: z.string().min(8).max(100) }), req.body);
  const tu = await db.one('SELECT id FROM tenant_users WHERE tenant_id=@t AND user_id=@u', { t: req.tenantId, u: req.params.id });
  if (!tu) throw notFound('User not found');
  const owners = await db.one('SELECT COUNT(*) AS n FROM tenant_users WHERE user_id=@u', { u: req.params.id });
  if (owners.n > 1) throw badRequest('This user belongs to multiple workspaces; they must reset their own password.');
  await db.exec('UPDATE users SET password_hash=@h WHERE id=@u; UPDATE refresh_tokens SET revoked_at=SYSUTCDATETIME() WHERE user_id=@u AND revoked_at IS NULL',
    { h: await bcrypt.hash(b.password, 12), u: req.params.id });
  await audit(req, 'RESET_PASSWORD', 'user', req.params.id);
  res.json({ ok: true });
}));

// ----- Roles & permissions -----
r.get('/permissions/catalogue', requirePerm('users.view'), ah(async (_req, res) => { res.json({ modules: MODULES, actions: ACTIONS }); }));

r.get('/roles', requirePerm('users.view'), ah(async (req, res) => {
  const roles = await db.query(`SELECT r.*, (SELECT COUNT(*) FROM user_roles ur WHERE ur.role_id=r.id) AS user_count FROM roles r WHERE r.tenant_id=@t ORDER BY r.is_system DESC, r.role_name`, { t: req.tenantId });
  const perms = await db.query(`SELECT rp.role_id, p.permission_key FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id JOIN roles r ON r.id=rp.role_id WHERE r.tenant_id=@t`, { t: req.tenantId });
  res.json(roles.map(x => ({ ...x, permissions: perms.filter(p => p.role_id === x.id).map(p => p.permission_key) })));
}));

const roleSchema = z.object({ role_name: zs.reqStr(100), description: zs.str(300), data_scope: z.enum(['ALL', 'ASSIGNED', 'OWN']).default('ALL'), permissions: z.array(z.string().max(100)) });
async function setRolePerms(tx, roleId, keys) {
  await tx.exec('DELETE FROM role_permissions WHERE role_id=@r', { r: roleId });
  if (!keys.length) return;
  await tx.exec(`INSERT INTO role_permissions(role_id, permission_id) SELECT @r, p.id FROM permissions p WHERE p.permission_key IN (SELECT value FROM OPENJSON(@k))`,
    { r: roleId, k: JSON.stringify([...new Set(keys)]) });
}
r.post('/roles', requirePerm('users.admin'), ah(async (req, res) => {
  const b = parse(roleSchema, req.body);
  const role = await withTx(async tx => {
    const row = await tx.one('INSERT INTO roles(tenant_id, role_name, description, data_scope) OUTPUT inserted.id VALUES (@t,@n,@d,@s)', { t: req.tenantId, n: b.role_name, d: b.description, s: b.data_scope });
    await setRolePerms(tx, row.id, b.permissions);
    return row;
  });
  await audit(req, 'CREATE', 'role', role.id, null, b);
  invalidatePermCache();
  res.status(201).json(role);
}));
r.put('/roles/:id', requirePerm('users.admin'), ah(async (req, res) => {
  const b = parse(roleSchema, req.body);
  const role = await db.one('SELECT * FROM roles WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
  if (!role) throw notFound();
  if (role.is_system && role.role_name === 'Company Admin' && !b.permissions.includes('users.admin')) throw badRequest('Company Admin must keep users.admin permission');
  const before = await db.query('SELECT p.permission_key FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.role_id=@r', { r: role.id });
  await withTx(async tx => {
    await tx.exec('UPDATE roles SET role_name=@n, description=@d, data_scope=@s WHERE id=@id', { n: role.is_system ? role.role_name : b.role_name, d: b.description, s: b.data_scope, id: role.id });
    await setRolePerms(tx, role.id, b.permissions);
  });
  await audit(req, 'UPDATE_PERMISSIONS', 'role', role.id, { permissions: before.map(p => p.permission_key) }, b);
  invalidatePermCache();
  res.json({ ok: true });
}));
r.delete('/roles/:id', requirePerm('users.admin'), ah(async (req, res) => {
  const role = await db.one('SELECT * FROM roles WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
  if (!role) throw notFound();
  if (role.is_system) throw badRequest('System roles cannot be deleted');
  const used = await db.one('SELECT COUNT(*) AS n FROM user_roles WHERE role_id=@r', { r: role.id });
  if (used.n) throw badRequest('Role is assigned to users');
  await db.exec('DELETE FROM role_permissions WHERE role_id=@r; DELETE FROM roles WHERE id=@r', { r: role.id });
  await audit(req, 'DELETE', 'role', role.id, role, null);
  res.json({ ok: true });
}));

// ----- Audit history (restricted) -----
r.get('/audit-logs', requirePerm('audit.view'), ah(async (req, res) => {
  const { entity_type, entity_id, user_id, from, to } = req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1), size = Math.min(200, parseInt(req.query.page_size, 10) || 50);
  const where = `WHERE a.tenant_id=@t AND (@et IS NULL OR a.entity_type=@et) AND (@eid IS NULL OR a.entity_id=@eid) AND (@u IS NULL OR a.user_id=@u)
    AND (@f IS NULL OR a.created_at >= @f) AND (@to IS NULL OR a.created_at < DATEADD(day,1,CAST(@to AS DATE)))`;
  const p = { t: req.tenantId, et: entity_type || null, eid: entity_id || null, u: user_id || null, f: from || null, to: to || null };
  const total = await db.one(`SELECT COUNT(*) AS n FROM audit_logs a ${where}`, p);
  const data = await db.query(`SELECT a.*, u.name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ${where}
    ORDER BY a.created_at DESC OFFSET ${(page - 1) * size} ROWS FETCH NEXT ${size} ROWS ONLY`, p);
  res.json({ data, page, page_size: size, total: total.n });
}));
r.get('/login-logs', requirePerm('audit.view'), ah(async (req, res) => {
  res.json(await db.query(`SELECT TOP 200 l.*, u.name FROM login_logs l LEFT JOIN users u ON u.id=l.user_id WHERE l.tenant_id=@t
    OR l.user_id IN (SELECT user_id FROM tenant_users WHERE tenant_id=@t) ORDER BY l.login_at DESC`, { t: req.tenantId }));
}));

export default r;
