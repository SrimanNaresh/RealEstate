import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { db } from '../db.js';
import { unauthorized, forbidden, ApiError } from '../utils/errors.js';

const permCache = new Map(); // key userId:tenantId -> {at, ctx}
const TTL = 30_000;
export const invalidatePermCache = () => permCache.clear();

export function signAccess(user, tenantId) {
  return jwt.sign({ uid: user.id, tid: tenantId || null, sa: !!user.is_super_admin }, config.jwtSecret, { expiresIn: config.accessTtlSec });
}

export async function loadTenantContext(userId, tenantId) {
  const key = `${userId}:${tenantId}`;
  const hit = permCache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.ctx;
  const tu = await db.one(`SELECT tu.status, tu.employee_id, tu.broker_id FROM tenant_users tu WHERE tu.tenant_id=@t AND tu.user_id=@u`, { t: tenantId, u: userId });
  if (!tu || tu.status !== 'ACTIVE') return null;
  const rows = await db.query(`SELECT DISTINCT p.permission_key, r.data_scope, r.role_name FROM user_roles ur
      JOIN roles r ON r.id = ur.role_id AND r.tenant_id = ur.tenant_id
      LEFT JOIN role_permissions rp ON rp.role_id = r.id
      LEFT JOIN permissions p ON p.id = rp.permission_id
      WHERE ur.tenant_id=@t AND ur.user_id=@u`, { t: tenantId, u: userId });
  const scopes = new Set(rows.map(r => r.data_scope));
  const ctx = {
    permissions: new Set(rows.map(r => r.permission_key).filter(Boolean)),
    roles: [...new Set(rows.map(r => r.role_name))],
    dataScope: scopes.has('ALL') ? 'ALL' : scopes.has('ASSIGNED') ? 'ASSIGNED' : scopes.size ? 'OWN' : 'ALL',
    employeeId: tu.employee_id, brokerId: tu.broker_id,
  };
  permCache.set(key, { at: Date.now(), ctx });
  return ctx;
}

/** Verifies the bearer token; derives tenant from the token, never from the browser. */
export async function authenticate(req, _res, next) {
  try {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!token) throw unauthorized();
    let payload;
    try { payload = jwt.verify(token, config.jwtSecret); } catch { throw new ApiError(401, 'TOKEN_EXPIRED', 'Session expired'); }
    const user = await db.one('SELECT id, email, name, mobile, status, is_super_admin FROM users WHERE id=@id', { id: payload.uid });
    if (!user || user.status !== 'ACTIVE') throw unauthorized('Account is inactive');
    req.user = user;
    if (payload.tid) {
      const ctx = await loadTenantContext(user.id, payload.tid);
      if (!ctx) throw unauthorized('No access to this workspace');
      req.tenantId = payload.tid;
      req.perms = ctx.permissions;
      req.roles = ctx.roles;
      req.dataScope = ctx.dataScope;
      req.employeeId = ctx.employeeId;
      req.brokerId = ctx.brokerId;
    }
    next();
  } catch (e) { next(e); }
}

export const can = (req, key) => !!req.perms?.has(key);
export const requirePerm = (...keys) => (req, _res, next) => {
  if (!req.tenantId) return next(forbidden('Workspace context required'));
  if (keys.some(k => req.perms.has(k))) return next();
  next(forbidden(`Missing permission: ${keys.join(' or ')}`));
};
export const requireTenant = (req, _res, next) => (req.tenantId ? next() : next(forbidden('Workspace context required')));
export const superAdminOnly = (req, _res, next) => (req.user?.is_super_admin ? next() : next(forbidden('Super admin only')));
