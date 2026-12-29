// Dashboard + operational reports. All KPIs are computed from transactional data (spec 3.17).
import { Router } from 'express';
import { db } from '../db.js';
import { ah } from '../utils/errors.js';
import { requirePerm, requireTenant } from '../middleware/auth.js';
import { maybeExport } from '../utils/export.js';
import { scopeFilter } from '../services/scope.js';
import { round2 } from '../utils/money.js';
import { plotLabel } from '../services/plotNumbers.js';

const r = Router();
r.use(requireTenant);

function filters(req) {
  const q = req.query;
  return { t: req.tenantId, p: q.project_id || null, l: q.layout_id || null, f: q.from || null, to: q.to || null, em: q.employee_id || null, br: q.broker_id || null };
}
const dateCond = (col) => `(@f IS NULL OR ${col} >= @f) AND (@to IS NULL OR ${col} < DATEADD(day,1,CAST(@to AS DATE)))`;

r.get('/dashboard/summary', ah(async (req, res) => {
  const p = filters(req);
  const enqScope = scopeFilter(req, { employeeCol: 'e.assigned_employee_id', brokerCol: 'e.broker_id' });
  const bkScope = req.dataScope === 'OWN' ? `EXISTS (SELECT 1 FROM booking_brokers bb WHERE bb.booking_id=b.id AND ${scopeFilter(req, { brokerCol: 'bb.broker_id' })})` : scopeFilter(req, { employeeCol: 'b.employee_id' });
  const bkBroker = '(@br IS NULL OR EXISTS (SELECT 1 FROM booking_brokers bb2 WHERE bb2.booking_id=b.id AND bb2.broker_id=@br))';
  const bkWhere = `b.tenant_id=@t AND (@p IS NULL OR b.project_id=@p) AND (@em IS NULL OR b.employee_id=@em) AND ${bkBroker} AND ${bkScope}`;
  const showFinance = req.perms.has('receipts.view') || req.perms.has('reports.view');
  const k = await db.one(`SELECT
    (SELECT COUNT(*) FROM projects WHERE tenant_id=@t AND is_archived=0 AND (@p IS NULL OR id=@p)) AS projects,
    (SELECT COUNT(*) FROM projects WHERE tenant_id=@t AND is_archived=1) AS archived_projects,
    (SELECT COUNT(*) FROM layouts WHERE tenant_id=@t AND (@p IS NULL OR project_id=@p)) AS layouts,
    (SELECT COUNT(*) FROM plots WHERE tenant_id=@t AND (@p IS NULL OR project_id=@p)) AS plots,
    (SELECT COUNT(*) FROM enquiries e WHERE e.tenant_id=@t AND ${dateCond('e.enquiry_date')} AND (@em IS NULL OR e.assigned_employee_id=@em) AND (@br IS NULL OR e.broker_id=@br) AND ${enqScope}
       AND (@p IS NULL OR EXISTS (SELECT 1 FROM enquiry_interests ei WHERE ei.enquiry_id=e.id AND ei.project_id=@p))) AS enquiries,
    (SELECT COUNT(*) FROM enquiries e WHERE e.tenant_id=@t AND e.status NOT IN ('CONVERTED','LOST','CLOSED') AND ${enqScope} AND (@em IS NULL OR e.assigned_employee_id=@em)) AS open_enquiries,
    (SELECT COUNT(*) FROM followups f JOIN enquiries e ON e.id=f.enquiry_id WHERE f.tenant_id=@t AND f.status='PENDING' AND CAST(f.scheduled_at AS DATE)=CAST(SYSUTCDATETIME() AS DATE) AND ${enqScope} AND (@em IS NULL OR f.employee_id=@em)) AS followups_today,
    (SELECT COUNT(*) FROM followups f JOIN enquiries e ON e.id=f.enquiry_id WHERE f.tenant_id=@t AND f.status='PENDING' AND CAST(f.scheduled_at AS DATE)<CAST(SYSUTCDATETIME() AS DATE) AND ${enqScope} AND (@em IS NULL OR f.employee_id=@em)) AS followups_overdue,
    (SELECT COUNT(*) FROM site_visits sv WHERE sv.tenant_id=@t AND sv.status='SCHEDULED' AND (@p IS NULL OR sv.project_id=@p) AND (@em IS NULL OR sv.employee_id=@em) AND ${scopeFilter(req, { employeeCol: 'sv.employee_id', brokerCol: 'sv.broker_id' })}) AS visits_scheduled,
    (SELECT COUNT(*) FROM site_visits sv WHERE sv.tenant_id=@t AND sv.status='COMPLETED' AND ${dateCond('sv.visit_date')} AND (@p IS NULL OR sv.project_id=@p) AND (@em IS NULL OR sv.employee_id=@em) AND ${scopeFilter(req, { employeeCol: 'sv.employee_id', brokerCol: 'sv.broker_id' })}) AS visits_completed,
    (SELECT COUNT(*) FROM bookings b WHERE ${bkWhere} AND b.status<>'CANCELLED' AND ${dateCond('b.booking_date')}) AS bookings,
    (SELECT COALESCE(SUM(b.final_amount),0) FROM bookings b WHERE ${bkWhere} AND b.status<>'CANCELLED' AND ${dateCond('b.booking_date')}) AS booking_value,
    (SELECT COUNT(*) FROM bookings b WHERE ${bkWhere} AND b.status='CANCELLATION_PENDING') AS cancellations_pending,
    (SELECT COUNT(*) FROM booking_plots bp JOIN bookings b ON b.id=bp.booking_id WHERE ${bkWhere} AND bp.is_active=1 AND b.status IN ('BOOKED','AGREEMENT_COMPLETED','PARTIALLY_REGISTERED')
       AND NOT EXISTS (SELECT 1 FROM registrations rg WHERE rg.booking_plot_id=bp.id)) AS registration_pending
  `, p);
  const plotStatus = await db.query('SELECT status, COUNT(*) AS count FROM plots WHERE tenant_id=@t AND (@p IS NULL OR project_id=@p) AND (@l IS NULL OR layout_id=@l) GROUP BY status', p);
  const pipeline = await db.query(`SELECT e.status, COUNT(*) AS count FROM enquiries e WHERE e.tenant_id=@t AND ${enqScope} AND (@em IS NULL OR e.assigned_employee_id=@em) AND ${dateCond('e.enquiry_date')} GROUP BY e.status`, p);
  let finance = null;
  if (showFinance) {
    finance = await db.one(`SELECT
      (SELECT COALESCE(SUM(ra.allocated_amount),0) FROM receipt_allocations ra JOIN receipts r ON r.id=ra.receipt_id JOIN bookings b ON b.id=ra.booking_id
         WHERE r.status='POSTED' AND ${bkWhere} AND ${dateCond('r.receipt_date')}) AS allocated_collections,
      (SELECT COALESCE(SUM(rf.amount),0) FROM refunds rf JOIN bookings b ON b.id=rf.booking_id WHERE rf.status='PAID' AND ${bkWhere} AND ${dateCond('rf.refund_date')}) AS refunds_paid,
      (SELECT COALESCE(SUM(r.amount),0) FROM receipts r WHERE r.tenant_id=@t AND r.status='POSTED' AND ${dateCond('r.receipt_date')}) AS receipts_total,
      (SELECT COALESCE(SUM(b.final_amount - COALESCE(ca.s,0) + COALESCE(rfa.s,0)),0)
         FROM bookings b
         OUTER APPLY (SELECT SUM(ra.allocated_amount) AS s FROM receipt_allocations ra JOIN receipts r ON r.id=ra.receipt_id WHERE ra.booking_id=b.id AND r.status='POSTED') ca
         OUTER APPLY (SELECT SUM(rf.amount) AS s FROM refunds rf WHERE rf.booking_id=b.id AND rf.status='PAID') rfa
         WHERE ${bkWhere} AND b.status NOT IN ('CANCELLED','CANCELLATION_PENDING')) AS outstanding,
      (SELECT COALESCE(SUM(cp.amount),0) FROM commission_payables cp JOIN bookings b ON b.id=cp.booking_id WHERE ${bkWhere} AND cp.status IN ('APPROVED','PARTIALLY_PAID','PAID')) AS commission_approved,
      (SELECT COALESCE(SUM(cp.amount),0) FROM commission_payables cp JOIN bookings b ON b.id=cp.booking_id WHERE ${bkWhere} AND cp.status='PENDING_APPROVAL') AS commission_pending_approval,
      (SELECT COALESCE(SUM(x.amount),0) FROM commission_payments x JOIN commission_payables cp ON cp.id=x.commission_payable_id JOIN bookings b ON b.id=cp.booking_id WHERE x.status='POSTED' AND ${bkWhere}) AS commission_paid,
      (SELECT COALESCE(SUM(amount),0) FROM expenses WHERE tenant_id=@t AND status='APPROVED' AND (@p IS NULL OR project_id=@p) AND ${dateCond('expense_date')}) AS expenses,
      (SELECT COUNT(*) FROM refunds WHERE tenant_id=@t AND status='REQUESTED') AS refunds_pending_approval,
      (SELECT COUNT(*) FROM expenses WHERE tenant_id=@t AND status='PENDING') AS expenses_pending_approval`, p);
    finance.collections = round2(Number(finance.allocated_collections) - Number(finance.refunds_paid));
    finance.commission_payable = round2(Number(finance.commission_approved) - Number(finance.commission_paid));
  }
  const today = await db.query(`SELECT TOP 10 f.id, f.scheduled_at, e.id AS enquiry_id, e.enquiry_number, e.priority, c.name AS customer_name, c.mobile, em.name AS employee_name
    FROM followups f JOIN enquiries e ON e.id=f.enquiry_id JOIN customers c ON c.id=e.customer_id LEFT JOIN employees em ON em.id=f.employee_id
    WHERE f.tenant_id=@t AND f.status='PENDING' AND CAST(f.scheduled_at AS DATE)<=CAST(SYSUTCDATETIME() AS DATE) AND ${enqScope} AND (@em IS NULL OR f.employee_id=@em)
    ORDER BY f.scheduled_at`, p);
  const visits = await db.query(`SELECT TOP 8 sv.id, sv.visit_number, sv.visit_date, c.name AS customer_name, pr.name AS project_name, em.name AS employee_name FROM site_visits sv
    JOIN customers c ON c.id=sv.customer_id JOIN projects pr ON pr.id=sv.project_id LEFT JOIN employees em ON em.id=sv.employee_id
    WHERE sv.tenant_id=@t AND sv.status='SCHEDULED' AND sv.visit_date >= CAST(SYSUTCDATETIME() AS DATE) AND (@p IS NULL OR sv.project_id=@p)
      AND ${scopeFilter(req, { employeeCol: 'sv.employee_id', brokerCol: 'sv.broker_id' })} ORDER BY sv.visit_date`, p);
  const workload = await db.query(`SELECT em.id, em.name,
      SUM(CASE WHEN f.status='PENDING' AND CAST(f.scheduled_at AS DATE)=CAST(SYSUTCDATETIME() AS DATE) THEN 1 ELSE 0 END) AS due_today,
      SUM(CASE WHEN f.status='PENDING' AND CAST(f.scheduled_at AS DATE)<CAST(SYSUTCDATETIME() AS DATE) THEN 1 ELSE 0 END) AS overdue,
      SUM(CASE WHEN f.status='PENDING' AND CAST(f.scheduled_at AS DATE)>CAST(SYSUTCDATETIME() AS DATE) THEN 1 ELSE 0 END) AS upcoming
    FROM employees em LEFT JOIN followups f ON f.employee_id=em.id AND f.status='PENDING'
    WHERE em.tenant_id=@t AND em.status='ACTIVE' AND ${req.dataScope === 'ASSIGNED' ? scopeFilter(req, { employeeCol: 'em.id' }) : '1=1'} GROUP BY em.id, em.name ORDER BY overdue DESC, due_today DESC`, p);
  const pendingReg = await db.query(`SELECT TOP 8 b.id, b.booking_number, c.name AS customer_name, pln.plot_label AS site_number, bt.expected_registration_date FROM booking_plots bp JOIN bookings b ON b.id=bp.booking_id
    JOIN plots pl ON pl.id=bp.plot_id JOIN customers c ON c.id=b.customer_id LEFT JOIN booking_terms bt ON bt.booking_id=b.id ${plotLabel('pl')}
    WHERE ${bkWhere} AND bp.is_active=1 AND b.status IN ('BOOKED','AGREEMENT_COMPLETED','PARTIALLY_REGISTERED') AND NOT EXISTS (SELECT 1 FROM registrations rg WHERE rg.booking_plot_id=bp.id)
    ORDER BY CASE WHEN bt.expected_registration_date IS NULL THEN 1 ELSE 0 END, bt.expected_registration_date`, p);
  let collectionReminders = [];
  if (showFinance) {
    collectionReminders = await db.query(`SELECT TOP 8 * FROM (SELECT b.id, b.booking_number, c.name AS customer_name, c.mobile, b.final_amount,
        b.final_amount - COALESCE((SELECT SUM(ra.allocated_amount) FROM receipt_allocations ra JOIN receipts r ON r.id=ra.receipt_id WHERE ra.booking_id=b.id AND r.status='POSTED'),0)
          + COALESCE((SELECT SUM(rf.amount) FROM refunds rf WHERE rf.booking_id=b.id AND rf.status='PAID'),0) AS outstanding
      FROM bookings b JOIN customers c ON c.id=b.customer_id WHERE ${bkWhere} AND b.status NOT IN ('CANCELLED','CANCELLATION_PENDING')) x WHERE outstanding > 0 ORDER BY outstanding DESC`, p);
  }
  const trend = await db.query(`SELECT FORMAT(b.booking_date,'yyyy-MM') AS month, COUNT(*) AS bookings, SUM(b.final_amount) AS value FROM bookings b
    WHERE ${bkWhere} AND b.status<>'CANCELLED' AND b.booking_date >= DATEADD(month,-11,DATEFROMPARTS(YEAR(SYSUTCDATETIME()),MONTH(SYSUTCDATETIME()),1))
    GROUP BY FORMAT(b.booking_date,'yyyy-MM') ORDER BY month`, p);
  let collectionTrend = [];
  if (showFinance) {
    collectionTrend = await db.query(`SELECT FORMAT(r.receipt_date,'yyyy-MM') AS month, SUM(r.amount) AS amount FROM receipts r WHERE r.tenant_id=@t AND r.status='POSTED'
      AND r.receipt_date >= DATEADD(month,-11,DATEFROMPARTS(YEAR(SYSUTCDATETIME()),MONTH(SYSUTCDATETIME()),1)) GROUP BY FORMAT(r.receipt_date,'yyyy-MM') ORDER BY month`, p);
  }
  res.json({ kpis: k, plot_status: plotStatus, pipeline, finance, panels: { followups: today, visits, workload, pending_registrations: pendingReg, collection_reminders: collectionReminders }, trend, collection_trend: collectionTrend });
}));

async function report(req, res, { filename, title, columns, sql, params }) {
  const rows = await db.query(sql, params);
  if (await maybeExport(req, res, { filename, title, columns, rows })) return;
  res.json({ columns, rows });
}

r.get('/reports/plot-stock', requirePerm('reports.view'), ah(async (req, res) => report(req, res, {
  filename: 'plot-stock', title: 'Plot stock',
  columns: [{ key: 'project_name', header: 'Project', width: 18 }, { key: 'layout_name', header: 'Layout', width: 16 }, { key: 'total', header: 'Total' },
    { key: 'available', header: 'Available' }, { key: 'under_followup', header: 'Follow-up' }, { key: 'hold', header: 'Hold' }, { key: 'booked', header: 'Booked' },
    { key: 'registered', header: 'Registered' }, { key: 'blocked', header: 'Blocked/NFS' }, { key: 'total_area', header: 'Area (sqft)' }, { key: 'available_area', header: 'Avail. area' },
    { key: 'available_value', header: 'Avail. value', money: true }],
  params: filters(req),
  sql: `SELECT pr.name AS project_name, l.name AS layout_name, COUNT(*) AS total,
    SUM(CASE WHEN p.status='AVAILABLE' THEN 1 ELSE 0 END) AS available, SUM(CASE WHEN p.status='UNDER_FOLLOWUP' THEN 1 ELSE 0 END) AS under_followup,
    SUM(CASE WHEN p.status='HOLD' THEN 1 ELSE 0 END) AS hold, SUM(CASE WHEN p.status='BOOKED' THEN 1 ELSE 0 END) AS booked,
    SUM(CASE WHEN p.status='REGISTERED' THEN 1 ELSE 0 END) AS registered, SUM(CASE WHEN p.status IN ('BLOCKED','NOT_FOR_SALE') THEN 1 ELSE 0 END) AS blocked,
    SUM(p.area_sqft) AS total_area, SUM(CASE WHEN p.status IN ('AVAILABLE','UNDER_FOLLOWUP') THEN p.area_sqft ELSE 0 END) AS available_area,
    SUM(CASE WHEN p.status IN ('AVAILABLE','UNDER_FOLLOWUP') THEN p.area_sqft*COALESCE(p.special_rate,p.standard_rate) ELSE 0 END) AS available_value
    FROM plots p JOIN layouts l ON l.id=p.layout_id JOIN projects pr ON pr.id=p.project_id
    WHERE p.tenant_id=@t AND (@p IS NULL OR p.project_id=@p) AND (@l IS NULL OR p.layout_id=@l) GROUP BY pr.name, l.name ORDER BY pr.name, l.name`,
})));

r.get('/reports/bookings', requirePerm('reports.view'), ah(async (req, res) => report(req, res, {
  filename: 'booking-report', title: 'Booking report',
  columns: [{ key: 'booking_number', header: 'Booking', width: 16 }, { key: 'booking_date', header: 'Date' }, { key: 'customer_name', header: 'Customer', width: 20 },
    { key: 'project_name', header: 'Project', width: 16 }, { key: 'plots', header: 'Plots' }, { key: 'area', header: 'Area' }, { key: 'gross_amount', header: 'Gross', money: true },
    { key: 'discount', header: 'Discount', money: true }, { key: 'final_amount', header: 'Net', money: true }, { key: 'employee_name', header: 'Employee' }, { key: 'brokers', header: 'Brokers' }, { key: 'status', header: 'Status' }],
  params: { ...filters(req), s: req.query.status || null },
  sql: `SELECT b.booking_number, b.booking_date, c.name AS customer_name, pr.name AS project_name, b.gross_amount, b.discount, b.final_amount, b.status, em.name AS employee_name,
    (SELECT STRING_AGG(pln.plot_label, ', ') FROM booking_plots bp JOIN plots pl ON pl.id=bp.plot_id ${plotLabel('pl')} WHERE bp.booking_id=b.id) AS plots,
    (SELECT SUM(bp.agreed_area) FROM booking_plots bp WHERE bp.booking_id=b.id) AS area,
    (SELECT STRING_AGG(x.name, ', ') FROM booking_brokers bb JOIN brokers x ON x.id=bb.broker_id WHERE bb.booking_id=b.id) AS brokers
    FROM bookings b JOIN customers c ON c.id=b.customer_id JOIN projects pr ON pr.id=b.project_id LEFT JOIN employees em ON em.id=b.employee_id
    WHERE b.tenant_id=@t AND (@p IS NULL OR b.project_id=@p) AND (@em IS NULL OR b.employee_id=@em) AND (@s IS NULL OR b.status=@s)
      AND (@br IS NULL OR EXISTS (SELECT 1 FROM booking_brokers bb WHERE bb.booking_id=b.id AND bb.broker_id=@br)) AND ${dateCond('b.booking_date')}
    ORDER BY b.booking_date DESC`,
})));

r.get('/reports/collections', requirePerm('reports.view', 'receipts.view'), ah(async (req, res) => report(req, res, {
  filename: 'collection-report', title: 'Collection report (posted receipts net of refunds)',
  columns: [{ key: 'project_name', header: 'Project', width: 20 }, { key: 'receipts', header: 'Receipts' }, { key: 'allocated', header: 'Allocated', money: true },
    { key: 'refunds', header: 'Refunds paid', money: true }, { key: 'net', header: 'Net collection', money: true }],
  params: filters(req),
  sql: `SELECT pr.name AS project_name, COUNT(DISTINCT x.receipt_id) AS receipts, SUM(x.allocated) AS allocated, SUM(x.refunds) AS refunds, SUM(x.allocated) - SUM(x.refunds) AS net FROM (
      SELECT b.project_id, ra.receipt_id, ra.allocated_amount AS allocated, 0 AS refunds FROM receipt_allocations ra JOIN receipts r ON r.id=ra.receipt_id JOIN bookings b ON b.id=ra.booking_id
        WHERE r.tenant_id=@t AND r.status='POSTED' AND ${dateCond('r.receipt_date')}
      UNION ALL SELECT b.project_id, NULL, 0, rf.amount FROM refunds rf JOIN bookings b ON b.id=rf.booking_id WHERE rf.tenant_id=@t AND rf.status='PAID' AND ${dateCond('rf.refund_date')}
    ) x JOIN projects pr ON pr.id=x.project_id WHERE (@p IS NULL OR x.project_id=@p) GROUP BY pr.name ORDER BY pr.name`,
})));

r.get('/reports/collections-detail', requirePerm('reports.view', 'receipts.view'), ah(async (req, res) => report(req, res, {
  filename: 'collections-detail', title: 'Collections - receipt detail',
  columns: [{ key: 'receipt_date', header: 'Date' }, { key: 'receipt_number', header: 'Receipt', width: 16 }, { key: 'customer_name', header: 'Customer', width: 20 },
    { key: 'payment_mode', header: 'Mode' }, { key: 'reference_number', header: 'Reference' }, { key: 'booking_number', header: 'Booking' }, { key: 'project_name', header: 'Project' },
    { key: 'allocated_amount', header: 'Amount', money: true }],
  params: filters(req),
  sql: `SELECT r.receipt_date, r.receipt_number, c.name AS customer_name, r.payment_mode, r.reference_number, b.booking_number, pr.name AS project_name, ra.allocated_amount
    FROM receipt_allocations ra JOIN receipts r ON r.id=ra.receipt_id JOIN bookings b ON b.id=ra.booking_id JOIN customers c ON c.id=r.customer_id JOIN projects pr ON pr.id=b.project_id
    WHERE r.tenant_id=@t AND r.status='POSTED' AND (@p IS NULL OR b.project_id=@p) AND ${dateCond('r.receipt_date')} ORDER BY r.receipt_date DESC`,
})));

r.get('/reports/outstanding', requirePerm('reports.view', 'receipts.view'), ah(async (req, res) => report(req, res, {
  filename: 'outstanding-report', title: 'Outstanding report',
  columns: [{ key: 'booking_number', header: 'Booking', width: 16 }, { key: 'booking_date', header: 'Date' }, { key: 'customer_name', header: 'Customer', width: 20 },
    { key: 'mobile', header: 'Mobile' }, { key: 'project_name', header: 'Project' }, { key: 'final_amount', header: 'Value', money: true },
    { key: 'collected', header: 'Collected', money: true }, { key: 'refunded', header: 'Refunded', money: true }, { key: 'outstanding', header: 'Outstanding', money: true }, { key: 'status', header: 'Status' }],
  params: filters(req),
  sql: `SELECT * FROM (SELECT b.booking_number, b.booking_date, b.status, c.name AS customer_name, c.mobile, pr.name AS project_name, b.final_amount,
      COALESCE((SELECT SUM(ra.allocated_amount) FROM receipt_allocations ra JOIN receipts r ON r.id=ra.receipt_id WHERE ra.booking_id=b.id AND r.status='POSTED'),0) AS collected,
      COALESCE((SELECT SUM(rf.amount) FROM refunds rf WHERE rf.booking_id=b.id AND rf.status='PAID'),0) AS refunded
    FROM bookings b JOIN customers c ON c.id=b.customer_id JOIN projects pr ON pr.id=b.project_id
    WHERE b.tenant_id=@t AND b.status NOT IN ('CANCELLED','CANCELLATION_PENDING') AND (@p IS NULL OR b.project_id=@p) AND (@em IS NULL OR b.employee_id=@em)) x
    CROSS APPLY (SELECT x.final_amount - x.collected + x.refunded AS outstanding) o
    WHERE o.outstanding <> 0 ORDER BY o.outstanding DESC`,
})));

r.get('/reports/followups', requirePerm('reports.view', 'followups.view'), ah(async (req, res) => report(req, res, {
  filename: 'followup-report', title: 'Follow-up report by employee',
  columns: [{ key: 'employee_name', header: 'Employee', width: 20 }, { key: 'due_today', header: 'Due today' }, { key: 'overdue', header: 'Overdue' }, { key: 'upcoming', header: 'Upcoming' },
    { key: 'completed', header: 'Completed (period)' }, { key: 'cancelled', header: 'Cancelled (period)' }],
  params: filters(req),
  sql: `SELECT COALESCE(em.name,'Unassigned') AS employee_name,
    SUM(CASE WHEN f.status='PENDING' AND CAST(f.scheduled_at AS DATE)=CAST(SYSUTCDATETIME() AS DATE) THEN 1 ELSE 0 END) AS due_today,
    SUM(CASE WHEN f.status='PENDING' AND CAST(f.scheduled_at AS DATE)<CAST(SYSUTCDATETIME() AS DATE) THEN 1 ELSE 0 END) AS overdue,
    SUM(CASE WHEN f.status='PENDING' AND CAST(f.scheduled_at AS DATE)>CAST(SYSUTCDATETIME() AS DATE) THEN 1 ELSE 0 END) AS upcoming,
    SUM(CASE WHEN f.status='COMPLETED' AND ${dateCond('f.completed_at')} THEN 1 ELSE 0 END) AS completed,
    SUM(CASE WHEN f.status='CANCELLED' AND ${dateCond('f.created_at')} THEN 1 ELSE 0 END) AS cancelled
    FROM followups f LEFT JOIN employees em ON em.id=f.employee_id WHERE f.tenant_id=@t AND (@em IS NULL OR f.employee_id=@em)
    GROUP BY em.name ORDER BY overdue DESC`,
})));

r.get('/reports/commissions', requirePerm('reports.view', 'commissions.view'), ah(async (req, res) => report(req, res, {
  filename: 'commission-report', title: 'Commission report by broker',
  columns: [{ key: 'broker_code', header: 'Code' }, { key: 'broker_name', header: 'Broker', width: 20 }, { key: 'bookings', header: 'Bookings' }, { key: 'sale_value', header: 'Sale value', money: true },
    { key: 'pending_approval', header: 'Pending approval', money: true }, { key: 'approved', header: 'Approved', money: true }, { key: 'paid', header: 'Paid', money: true }, { key: 'balance', header: 'Balance', money: true }],
  params: filters(req),
  sql: `SELECT br.broker_code, br.name AS broker_name, COUNT(DISTINCT cp.booking_id) AS bookings, SUM(b.final_amount) AS sale_value,
    SUM(CASE WHEN cp.status IN ('DRAFT','PENDING_APPROVAL') THEN cp.amount ELSE 0 END) AS pending_approval,
    SUM(CASE WHEN cp.status IN ('APPROVED','PARTIALLY_PAID','PAID') THEN cp.amount ELSE 0 END) AS approved,
    SUM(COALESCE(px.paid,0)) AS paid,
    SUM(CASE WHEN cp.status IN ('APPROVED','PARTIALLY_PAID','PAID') THEN cp.amount ELSE 0 END) - SUM(COALESCE(px.paid,0)) AS balance
    FROM commission_payables cp JOIN brokers br ON br.id=cp.broker_id JOIN bookings b ON b.id=cp.booking_id
    OUTER APPLY (SELECT SUM(x.amount) AS paid FROM commission_payments x WHERE x.commission_payable_id=cp.id AND x.status='POSTED') px
    WHERE cp.tenant_id=@t AND (@p IS NULL OR b.project_id=@p) AND (@br IS NULL OR cp.broker_id=@br) AND ${dateCond('b.booking_date')}
    GROUP BY br.broker_code, br.name ORDER BY balance DESC`,
})));

r.get('/reports/employee-performance', requirePerm('reports.view'), ah(async (req, res) => report(req, res, {
  filename: 'employee-performance', title: 'Employee performance',
  columns: [{ key: 'employee_code', header: 'Code' }, { key: 'name', header: 'Employee', width: 20 }, { key: 'enquiries', header: 'Enquiries' }, { key: 'followups', header: 'Follow-ups done' },
    { key: 'visits', header: 'Visits' }, { key: 'bookings', header: 'Bookings' }, { key: 'sale_value', header: 'Sale value', money: true }, { key: 'registrations', header: 'Registrations' },
    { key: 'conversion', header: 'Enq->Booking %' }],
  params: filters(req),
  sql: `SELECT em.employee_code, em.name,
    (SELECT COUNT(*) FROM enquiries e WHERE e.assigned_employee_id=em.id AND ${dateCond('e.enquiry_date')}) AS enquiries,
    (SELECT COUNT(*) FROM followups f WHERE f.employee_id=em.id AND f.status='COMPLETED' AND ${dateCond('f.completed_at')}) AS followups,
    (SELECT COUNT(*) FROM site_visits sv WHERE sv.employee_id=em.id AND sv.status='COMPLETED' AND ${dateCond('sv.visit_date')} AND (@p IS NULL OR sv.project_id=@p)) AS visits,
    (SELECT COUNT(*) FROM bookings b WHERE b.employee_id=em.id AND b.status<>'CANCELLED' AND ${dateCond('b.booking_date')} AND (@p IS NULL OR b.project_id=@p)) AS bookings,
    (SELECT COALESCE(SUM(b.final_amount),0) FROM bookings b WHERE b.employee_id=em.id AND b.status<>'CANCELLED' AND ${dateCond('b.booking_date')} AND (@p IS NULL OR b.project_id=@p)) AS sale_value,
    (SELECT COUNT(*) FROM registrations rg JOIN bookings b ON b.id=rg.booking_id WHERE b.employee_id=em.id AND ${dateCond('rg.registration_date')}) AS registrations,
    CAST(CASE WHEN (SELECT COUNT(*) FROM enquiries e WHERE e.assigned_employee_id=em.id AND ${dateCond('e.enquiry_date')})=0 THEN 0 ELSE
      100.0*(SELECT COUNT(*) FROM enquiries e WHERE e.assigned_employee_id=em.id AND e.status='CONVERTED' AND ${dateCond('e.enquiry_date')})/(SELECT COUNT(*) FROM enquiries e WHERE e.assigned_employee_id=em.id AND ${dateCond('e.enquiry_date')}) END AS DECIMAL(5,1)) AS conversion
    FROM employees em WHERE em.tenant_id=@t AND (@em IS NULL OR em.id=@em) ORDER BY sale_value DESC`,
})));

r.get('/reports/project-summary', requirePerm('reports.view'), ah(async (req, res) => report(req, res, {
  filename: 'project-summary', title: 'Basic project summary',
  columns: [{ key: 'project_name', header: 'Project', width: 20 }, { key: 'plots', header: 'Plots' }, { key: 'sold', header: 'Sold' }, { key: 'available', header: 'Available' },
    { key: 'booking_value', header: 'Booking value', money: true }, { key: 'collected', header: 'Collected (net)', money: true }, { key: 'outstanding', header: 'Outstanding', money: true },
    { key: 'expenses', header: 'Expenses', money: true }, { key: 'commission', header: 'Commission (approved)', money: true }, { key: 'net_position', header: 'Collected - Exp - Comm', money: true }],
  params: filters(req),
  sql: `SELECT x.*, x.booking_value - x.collected AS outstanding, x.collected - x.expenses - x.commission AS net_position FROM (SELECT pr.name AS project_name,
    (SELECT COUNT(*) FROM plots p WHERE p.project_id=pr.id) AS plots,
    (SELECT COUNT(*) FROM plots p WHERE p.project_id=pr.id AND p.status IN ('BOOKED','REGISTERED')) AS sold,
    (SELECT COUNT(*) FROM plots p WHERE p.project_id=pr.id AND p.status IN ('AVAILABLE','UNDER_FOLLOWUP')) AS available,
    (SELECT COALESCE(SUM(b.final_amount),0) FROM bookings b WHERE b.project_id=pr.id AND b.status NOT IN ('CANCELLED','CANCELLATION_PENDING')) AS booking_value,
    (SELECT COALESCE(SUM(ra.allocated_amount),0) FROM receipt_allocations ra JOIN receipts r ON r.id=ra.receipt_id JOIN bookings b ON b.id=ra.booking_id WHERE b.project_id=pr.id AND r.status='POSTED' AND b.status NOT IN ('CANCELLED','CANCELLATION_PENDING'))
      - (SELECT COALESCE(SUM(rf.amount),0) FROM refunds rf JOIN bookings b ON b.id=rf.booking_id WHERE b.project_id=pr.id AND rf.status='PAID' AND b.status NOT IN ('CANCELLED','CANCELLATION_PENDING')) AS collected,
    (SELECT COALESCE(SUM(amount),0) FROM expenses e WHERE e.project_id=pr.id AND e.status='APPROVED') AS expenses,
    (SELECT COALESCE(SUM(cp.amount),0) FROM commission_payables cp JOIN bookings b ON b.id=cp.booking_id WHERE b.project_id=pr.id AND cp.status IN ('APPROVED','PARTIALLY_PAID','PAID')) AS commission
    FROM projects pr WHERE pr.tenant_id=@t AND (@p IS NULL OR pr.id=@p)) x ORDER BY x.project_name`,
})));

r.get('/reports/expenses', requirePerm('reports.view', 'expenses.view'), ah(async (req, res) => report(req, res, {
  filename: 'expense-report', title: 'Expense report (approved)',
  columns: [{ key: 'project_name', header: 'Project', width: 20 }, { key: 'category_name', header: 'Category', width: 20 }, { key: 'count', header: 'Entries' }, { key: 'amount', header: 'Amount', money: true }],
  params: filters(req),
  sql: `SELECT COALESCE(pr.name,'(General / office)') AS project_name, ec.category_name, COUNT(*) AS count, SUM(x.amount) AS amount FROM expenses x
    JOIN expense_categories ec ON ec.id=x.category_id LEFT JOIN projects pr ON pr.id=x.project_id
    WHERE x.tenant_id=@t AND x.status='APPROVED' AND (@p IS NULL OR x.project_id=@p) AND ${dateCond('x.expense_date')}
    GROUP BY pr.name, ec.category_name ORDER BY pr.name, amount DESC`,
})));

r.get('/reports/site-visits', requirePerm('reports.view', 'site_visits.view'), ah(async (req, res) => report(req, res, {
  filename: 'visit-conversion', title: 'Site visit to booking conversion',
  columns: [{ key: 'project_name', header: 'Project', width: 20 }, { key: 'scheduled', header: 'Scheduled' }, { key: 'completed', header: 'Completed' }, { key: 'cancelled', header: 'Cancelled' },
    { key: 'converted', header: 'Converted' }, { key: 'conversion', header: 'Conversion %' }],
  params: filters(req),
  sql: `SELECT pr.name AS project_name, SUM(CASE WHEN sv.status='SCHEDULED' THEN 1 ELSE 0 END) AS scheduled, SUM(CASE WHEN sv.status='COMPLETED' THEN 1 ELSE 0 END) AS completed,
    SUM(CASE WHEN sv.status='CANCELLED' THEN 1 ELSE 0 END) AS cancelled,
    SUM(CASE WHEN sv.status='COMPLETED' THEN cv.flag ELSE 0 END) AS converted,
    CAST(CASE WHEN SUM(CASE WHEN sv.status='COMPLETED' THEN 1 ELSE 0 END)=0 THEN 0 ELSE 100.0*SUM(CASE WHEN sv.status='COMPLETED' THEN cv.flag ELSE 0 END)/SUM(CASE WHEN sv.status='COMPLETED' THEN 1 ELSE 0 END) END AS DECIMAL(5,1)) AS conversion
    FROM site_visits sv JOIN projects pr ON pr.id=sv.project_id
    OUTER APPLY (SELECT CASE WHEN EXISTS (SELECT 1 FROM bookings b WHERE b.customer_id=sv.customer_id AND b.project_id=sv.project_id AND b.booking_date>=CAST(sv.visit_date AS DATE) AND b.status<>'CANCELLED') THEN 1 ELSE 0 END AS flag) cv
    WHERE sv.tenant_id=@t AND (@p IS NULL OR sv.project_id=@p) AND (@em IS NULL OR sv.employee_id=@em) AND ${dateCond('sv.visit_date')}
    GROUP BY pr.name ORDER BY pr.name`,
})));

export default r;
