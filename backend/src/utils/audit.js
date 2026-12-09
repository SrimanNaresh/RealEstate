import { db } from '../db.js';

const SENSITIVE = /password|token|secret|pan|bank_account|id_proof_number/i;
function scrub(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? [] : {};
  for (const [k, v] of Object.entries(obj)) out[k] = SENSITIVE.test(k) ? (v ? '***' : v) : (v && typeof v === 'object' && !(v instanceof Date) ? scrub(v) : v);
  return out;
}

/** Write an audit record. Pass `runner` to include it in the caller's transaction. */
export async function audit(req, action, entityType, entityId, before, after, runner = db) {
  try {
    await runner.exec(`INSERT INTO audit_logs(tenant_id,user_id,action,entity_type,entity_id,before_json,after_json,ip_address,request_id)
      VALUES (@t,@u,@a,@et,@eid,@b,@af,@ip,@rid)`, {
      t: req.tenantId || null, u: req.user?.id || null, a: action, et: entityType, eid: entityId || null,
      b: before ? JSON.stringify(scrub(before)) : null, af: after ? JSON.stringify(scrub(after)) : null,
      ip: req.ip || null, rid: req.id || null,
    });
  } catch (e) {
    if (runner !== db) throw e;
    console.error(JSON.stringify({ level: 'error', msg: 'audit write failed', err: e.message, request_id: req.id }));
  }
}
