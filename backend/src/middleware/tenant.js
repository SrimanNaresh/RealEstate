import { db } from '../db.js';
import { ApiError } from '../utils/errors.js';

const ALLOW_WHEN_INACTIVE = [/^\/auth\//, /^\/subscriptions\//, /^\/public\//];

/**
 * Loads the tenant + current subscription. After trial expiry or suspension the
 * workspace becomes read-only (GET allowed, data export allowed), and new
 * operational transactions are blocked until activation (spec 3.1).
 */
export async function tenantContext(req, _res, next) {
  try {
    if (!req.tenantId) return next();
    const t = await db.one(`SELECT t.*, s.id AS subscription_id, s.status AS sub_status, s.trial_end, s.period_end, s.plan_id,
        p.code AS plan_code, p.name AS plan_name, p.max_projects, p.max_users, p.max_plots, p.max_storage_mb
      FROM tenants t
      LEFT JOIN subscriptions s ON s.tenant_id = t.id AND s.is_current = 1
      LEFT JOIN subscription_plans p ON p.id = s.plan_id
      WHERE t.id=@t`, { t: req.tenantId });
    if (!t) throw new ApiError(401, 'UNAUTHORIZED', 'Workspace not found');
    const now = new Date();
    let status = t.status;
    if (status === 'TRIAL' && t.trial_end && new Date(t.trial_end) < now) status = 'EXPIRED';
    if (status === 'ACTIVE' && t.period_end && new Date(t.period_end) < now) status = 'EXPIRED';
    if (status !== t.status) {
      await db.exec(`UPDATE tenants SET status=@s, updated_at=SYSUTCDATETIME() WHERE id=@t;
        UPDATE subscriptions SET status=@s WHERE tenant_id=@t AND is_current=1`, { s: status, t: t.id });
    }
    req.tenant = { ...t, status };
    req.readOnly = !['TRIAL', 'ACTIVE'].includes(status);
    if (status === 'CANCELLED' && !ALLOW_WHEN_INACTIVE.some(r => r.test(req.path))) {
      throw new ApiError(402, 'SUBSCRIPTION_CANCELLED', 'This workspace subscription has been cancelled.');
    }
    if (req.readOnly && req.method !== 'GET' && !ALLOW_WHEN_INACTIVE.some(r => r.test(req.path))) {
      throw new ApiError(402, 'SUBSCRIPTION_INACTIVE', `Workspace is ${status.toLowerCase()} - read-only access until the subscription is activated.`);
    }
    next();
  } catch (e) { next(e); }
}

/** Enforce plan limits (projects, users, plots, storage). */
export async function checkLimit(req, kind, adding = 1, runner = db) {
  const t = req.tenant;
  if (!t) return;
  const map = {
    projects: [t.max_projects, 'SELECT COUNT(*) AS n FROM projects WHERE tenant_id=@t AND is_archived=0'],
    users: [t.max_users, "SELECT COUNT(*) AS n FROM tenant_users WHERE tenant_id=@t AND status='ACTIVE'"],
    plots: [t.max_plots, 'SELECT COUNT(*) AS n FROM plots WHERE tenant_id=@t'],
    storage: [t.max_storage_mb, "SELECT CAST(COALESCE(SUM(file_size),0)/1048576.0 AS DECIMAL(18,2)) AS n FROM files WHERE tenant_id=@t AND status<>'DELETED'"],
  };
  const [limit, q] = map[kind];
  if (limit == null) return;
  const { n } = await runner.one(q, { t: req.tenantId });
  if (Number(n) + adding > limit) {
    throw new ApiError(403, 'PLAN_LIMIT', `Your ${t.plan_name || 'current'} plan allows ${limit} ${kind === 'storage' ? 'MB of storage' : kind}. Upgrade to add more.`);
  }
}
