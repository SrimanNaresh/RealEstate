import { notFound, badRequest } from '../utils/errors.js';

const TENANT_TABLES = new Set(['projects', 'layouts', 'plots', 'customers', 'enquiries', 'employees', 'brokers', 'bookings', 'receipts',
  'refunds', 'expenses', 'expense_categories', 'lead_sources', 'site_visits', 'registrations', 'documents', 'files', 'landowners',
  'layout_versions', 'commission_payables', 'commission_payments', 'booking_plots', 'roles', 'followups', 'booking_cancellations', 'employee_incentives']);

/** Guarantee a referenced record belongs to the caller's tenant (prevents cross-tenant references / IDOR). */
export async function ensureOwned(runner, table, id, tenantId, label) {
  if (!id) return null;
  if (!TENANT_TABLES.has(table)) throw new Error('ensureOwned: table not allowed');
  const row = await runner.one(`SELECT * FROM ${table} WHERE id=@id AND tenant_id=@t`, { id, t: tenantId });
  if (!row) throw (label ? badRequest(`${label} not found in this workspace`) : notFound());
  return row;
}

export async function setPlotStatus(runner, req, plot, newStatus, reason, refType, refId) {
  if (plot.status === newStatus) return;
  await runner.exec(`UPDATE plots SET status=@s, updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id AND tenant_id=@t`,
    { s: newStatus, u: req.user.id, id: plot.id, t: req.tenantId });
  await runner.exec(`INSERT INTO plot_status_history(tenant_id,plot_id,old_status,new_status,reason,reference_type,reference_id,changed_by)
    VALUES (@t,@p,@o,@n,@r,@rt,@rid,@u)`, { t: req.tenantId, p: plot.id, o: plot.status, n: newStatus, r: reason || null, rt: refType || null, rid: refId || null, u: req.user.id });
}

export async function getSetting(runner, tenantId, key, fallback) {
  const r = await runner.one('SELECT setting_value FROM tenant_settings WHERE tenant_id=@t AND setting_key=@k', { t: tenantId, k: key });
  return r?.setting_value ?? fallback;
}

export async function logBookingStatus(runner, req, bookingId, oldS, newS, remarks) {
  await runner.exec(`INSERT INTO booking_status_history(tenant_id,booking_id,old_status,new_status,remarks,changed_by) VALUES (@t,@b,@o,@n,@r,@u)`,
    { t: req.tenantId, b: bookingId, o: oldS, n: newS, r: remarks || null, u: req.user.id });
}

export async function logEnquiryStatus(runner, req, enquiryId, oldS, newS, remarks) {
  if (oldS === newS) return;
  await runner.exec(`INSERT INTO enquiry_status_history(tenant_id,enquiry_id,old_status,new_status,remarks,changed_by) VALUES (@t,@e,@o,@n,@r,@u)`,
    { t: req.tenantId, e: enquiryId, o: oldS, n: newS, r: remarks || null, u: req.user.id });
}

/** Outstanding per booking = final_amount - (posted allocations - paid refunds linked to booking). */
export const OUTSTANDING_SQL = `
  SELECT b.id AS booking_id, b.final_amount,
    COALESCE((SELECT SUM(ra.allocated_amount) FROM receipt_allocations ra JOIN receipts r ON r.id = ra.receipt_id
              WHERE ra.booking_id = b.id AND r.status = 'POSTED'), 0) AS collected,
    COALESCE((SELECT SUM(rf.amount) FROM refunds rf WHERE rf.booking_id = b.id AND rf.status = 'PAID'), 0) AS refunded
  FROM bookings b`;

/** SQL: net amount received for a booking (posted receipts less paid refunds). a: alias of `bookings`. */
export const paidSql = a => `(COALESCE((SELECT SUM(ra.allocated_amount) FROM receipt_allocations ra JOIN receipts rc ON rc.id=ra.receipt_id WHERE ra.booking_id=${a}.id AND rc.status='POSTED'),0)
    - COALESCE((SELECT SUM(rf.amount) FROM refunds rf WHERE rf.booking_id=${a}.id AND rf.status='PAID'),0))`;

/** SQL: a plot's status for display: SOLD when it is booked and its booking is fully paid, else its own status. a: alias of `plots`. */
export const saleStatusSql = a => `CASE WHEN ${a}.status='BOOKED' AND EXISTS (SELECT 1 FROM booking_plots sbp JOIN bookings sb ON sb.id=sbp.booking_id
    WHERE sbp.plot_id=${a}.id AND sbp.is_active=1 AND sb.status NOT IN ('CANCELLED','CANCELLATION_PENDING') AND ${paidSql('sb')} >= sb.final_amount) THEN 'SOLD' ELSE ${a}.status END`;

export async function bookingBalance(runner, tenantId, bookingId) {
  const r = await runner.one(`${OUTSTANDING_SQL} WHERE b.id=@b AND b.tenant_id=@t`, { b: bookingId, t: tenantId });
  if (!r) throw notFound('Booking not found');
  const net = Number(r.collected) - Number(r.refunded);
  return { final_amount: Number(r.final_amount), collected: Number(r.collected), refunded: Number(r.refunded), net_collected: net, outstanding: Number(r.final_amount) - net };
}
