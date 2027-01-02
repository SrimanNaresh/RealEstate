import { Router } from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { db, withTx } from '../db.js';
import { ah, notFound, badRequest, unprocessable, conflict, forbidden } from '../utils/errors.js';
import { parse, z, zs } from '../utils/validate.js';
import { requirePerm, requireTenant } from '../middleware/auth.js';
import { checkLimit } from '../middleware/tenant.js';
import { audit } from '../utils/audit.js';
import { paginate, sortClause, Where } from '../utils/query.js';
import { maybeExport } from '../utils/export.js';
import { setPlotStatus, getSetting, ensureOwned, saleStatusSql } from '../services/common.js';
import { round4 } from '../utils/money.js';
import { accessOf, addPlannedPlots, removePartPlots, withAccess } from '../services/plotPlan.js';
import { SQFT_PER_UNIT, assertPlotsFitLayout, layoutArea } from '../services/area.js';
import { isSplit, nextPlotNumber, partOf, plotLabel } from '../services/plotNumbers.js';

const r = Router();
r.use(requireTenant);

const FACINGS = ['NORTH', 'SOUTH', 'EAST', 'WEST', 'NORTH_EAST', 'NORTH_WEST', 'SOUTH_EAST', 'SOUTH_WEST'];
const plotSchema = z.object({
  layout_id: zs.reqUuid(), site_number: zs.str(30), survey_reference: zs.str(200), adjacent_plots: zs.str(200),
  length_ft: zs.nonNeg(), width_ft: zs.nonNeg(), area_sqft: zs.nonNeg(), is_irregular: zs.bool(), dimensions_text: zs.str(300),
  facing: zs.enumOpt(FACINGS), road_width_ft: zs.nonNeg(), plot_type: z.enum(['REGULAR', 'CORNER']).default('REGULAR'),
  latitude: zs.num(), longitude: zs.num(), standard_rate: zs.reqNonNeg(), special_rate: zs.nonNeg(), remarks: zs.str(1000),
  area_unit: zs.enumOpt(['SQFT', 'CENT']), // how it was entered: length × width, or no. of cents
  layout_part: z.preprocess(v => (v === '' || v === undefined ? null : v), z.coerce.number().int().min(1).max(50).nullable()).optional(), // which layout of a split layout
  // Only these may be set via edit: blocking / not-for-sale are administrative states. Sales states change via transactions.
  status: z.enum(['AVAILABLE', 'BLOCKED', 'NOT_FOR_SALE', 'UNDER_FOLLOWUP']).optional(),
});

/** Area = L x W unless irregular (then the manually verified area is required). */
function resolveArea(b) {
  if (b.area_unit === 'CENT' && b.area_sqft > 0) return round4(b.area_sqft); // no. of cents × 435.6, exactly
  if (!b.is_irregular && b.length_ft && b.width_ft) return round4(b.length_ft * b.width_ft);
  if (b.area_sqft > 0) return round4(b.area_sqft);
  throw badRequest(b.is_irregular ? 'Irregular plots require a verified area (sq.ft)' : 'Enter length and width, or the area');
}

const LIST_SELECT = `p.*, ${saleStatusSql('p')} AS sale_status, pln.plot_label, l.name AS layout_name, l.layout_code, pr.name AS project_name,
  (SELECT TOP 1 c.name FROM booking_plots bp JOIN bookings b ON b.id=bp.booking_id JOIN customers c ON c.id=b.customer_id WHERE bp.plot_id=p.id AND bp.is_active=1) AS customer_name,
  (SELECT TOP 1 b.booking_number FROM booking_plots bp JOIN bookings b ON b.id=bp.booking_id WHERE bp.plot_id=p.id AND bp.is_active=1) AS booking_number,
  (SELECT TOP 1 h.hold_expiry FROM plot_holds h WHERE h.plot_id=p.id AND h.status='ACTIVE') AS hold_expiry,
  COALESCE(p.special_rate, p.standard_rate) * p.area_sqft AS plot_value`;

r.get('/plots', requirePerm('plots.view'), ah(async (req, res) => {
  const q = req.query;
  const w = new Where('p.tenant_id=@t', { t: req.tenantId })
    .add('p.project_id=?', q.project_id).add('p.layout_id=?', q.layout_id).add('p.status=?', q.status).add('p.facing=?', q.facing)
    .add('p.plot_type=?', q.plot_type).add('p.area_sqft >= ?', q.min_area ? Number(q.min_area) : null).add('p.area_sqft <= ?', q.max_area ? Number(q.max_area) : null)
    .add('(p.site_number LIKE ? OR pln.plot_label LIKE ? OR p.survey_reference LIKE ?)', q.q ? `%${q.q}%` : null);
  if (q.statuses) { const list = String(q.statuses).split(',').filter(s => /^[A-Z_]+$/.test(s)); if (list.length) w.raw(`p.status IN (${list.map(s => `'${s}'`).join(',')})`); }
  const out = await paginate(db, {
    select: LIST_SELECT, from: `FROM plots p JOIN layouts l ON l.id=p.layout_id JOIN projects pr ON pr.id=p.project_id ${plotLabel('p')} ${w.sql}`,
    params: w.params, q, all: q.all === '1',
    order: sortClause(q, { site: 'TRY_CAST(p.site_number AS INT)', area: 'p.area_sqft', rate: 'p.standard_rate', status: 'p.status', layout: 'l.name' }, 'pr.name, l.layout_code, COALESCE(p.layout_part,1), TRY_CAST(p.site_number AS INT), p.site_number'),
  });
  if (await maybeExport(req, res, { filename: 'plots', title: 'Plot inventory', rows: out.data, columns: [
    { key: 'project_name', header: 'Project', width: 18 }, { key: 'layout_name', header: 'Layout', width: 16 }, { key: 'plot_label', header: 'Site No' },
    { key: 'length_ft', header: 'Length' }, { key: 'width_ft', header: 'Width' }, { key: 'area_sqft', header: 'Area (sqft)' }, { key: 'facing', header: 'Facing' },
    { key: 'plot_type', header: 'Type' }, { key: 'standard_rate', header: 'Rate', money: true }, { key: 'plot_value', header: 'Value', money: true },
    { key: 'status', header: 'Status' }, { key: 'customer_name', header: 'Customer', width: 18 }] })) return;
  res.json(out);
}));

r.get('/plots/availability', requirePerm('plots.view'), ah(async (req, res) => {
  const p = { t: req.tenantId, pr: req.query.project_id || null, l: req.query.layout_id || null };
  const where = 'WHERE p.tenant_id=@t AND (@pr IS NULL OR p.project_id=@pr) AND (@l IS NULL OR p.layout_id=@l)';
  res.json({
    by_status: await db.query(`SELECT status, COUNT(*) AS count, SUM(area_sqft) AS area FROM plots p ${where} GROUP BY status`, p),
    by_facing: await db.query(`SELECT COALESCE(facing,'UNSPECIFIED') AS facing, status, COUNT(*) AS count FROM plots p ${where} GROUP BY facing, status`, p),
    by_size: await db.query(`SELECT CASE WHEN area_sqft < 1000 THEN '< 1000' WHEN area_sqft < 1500 THEN '1000-1499' WHEN area_sqft < 2400 THEN '1500-2399' WHEN area_sqft < 4000 THEN '2400-3999' ELSE '4000+' END AS size_band,
      status, COUNT(*) AS count FROM plots p ${where} GROUP BY CASE WHEN area_sqft < 1000 THEN '< 1000' WHEN area_sqft < 1500 THEN '1000-1499' WHEN area_sqft < 2400 THEN '1500-2399' WHEN area_sqft < 4000 THEN '2400-3999' ELSE '4000+' END, status`, p),
    by_layout: await db.query(`SELECT l.id, l.name AS layout_name, pr.name AS project_name, p.status, COUNT(*) AS count FROM plots p JOIN layouts l ON l.id=p.layout_id
      JOIN projects pr ON pr.id=p.project_id ${where} GROUP BY l.id, l.name, pr.name, p.status`, p),
  });
}));

/** Every plot number of a layout with its part, locked until the transaction ends. */
const layoutNumbers = (tx, layoutId) => tx.query('SELECT id, site_number, layout_part FROM plots WITH (UPDLOCK, HOLDLOCK) WHERE layout_id=@l', { l: layoutId });

r.post('/plots', requirePerm('plots.create'), ah(async (req, res) => {
  const b = parse(plotSchema, req.body);
  const l = await ensureOwned(db, 'layouts', b.layout_id, req.tenantId, 'Layout');
  await checkLimit(req, 'plots');
  const area = resolveArea(b);
  const row = await withTx(async tx => {
    await assertPlotsFitLayout(tx, l.id, area);
    if (!b.site_number) b.site_number = nextPlotNumber(await layoutNumbers(tx, l.id), partOf(b), l); // not entered: the next one free in its part
    const p = await tx.one(`INSERT INTO plots(tenant_id,project_id,layout_id,site_number,survey_reference,adjacent_plots,length_ft,width_ft,area_sqft,is_irregular,
      dimensions_text,facing,road_width_ft,plot_type,latitude,longitude,standard_rate,special_rate,status,remarks,layout_part,area_unit,created_by) OUTPUT inserted.*
      VALUES (@t,@pr,@l,@sn,@sr,@ap,@len,@wid,@area,@irr,@dt,@f,@rw,@pt,@lat,@lng,@rate,@sp,COALESCE(@s,'AVAILABLE'),@rm,@lp,@au,@u)`,
    { t: req.tenantId, pr: l.project_id, l: l.id, sn: b.site_number, sr: b.survey_reference, ap: b.adjacent_plots, len: b.length_ft, wid: b.width_ft, area,
      irr: !!b.is_irregular, dt: b.dimensions_text, f: b.facing, rw: b.road_width_ft, pt: b.plot_type, lat: b.latitude, lng: b.longitude, rate: b.standard_rate,
      sp: b.special_rate, s: b.status, rm: b.remarks, lp: b.layout_part ?? null, au: b.area_unit ?? null, u: req.user.id });
    await tx.exec(`INSERT INTO plot_status_history(tenant_id,plot_id,old_status,new_status,reason,changed_by) VALUES (@t,@p,NULL,@s,'Created',@u)`, { t: req.tenantId, p: p.id, s: p.status, u: req.user.id });
    await tx.exec('INSERT INTO plot_price_history(tenant_id,plot_id,old_rate,new_rate,new_special_rate,effective_date,changed_by) VALUES (@t,@p,NULL,@r,@sp,CAST(SYSUTCDATETIME() AS DATE),@u)',
      { t: req.tenantId, p: p.id, r: b.standard_rate, sp: b.special_rate, u: req.user.id });
    return p;
  });
  await audit(req, 'CREATE', 'plot', row.id, null, b);
  res.status(201).json(row);
}));

r.get('/plots/:id', requirePerm('plots.view'), ah(async (req, res) => {
  const p = await db.one(`SELECT ${LIST_SELECT} FROM plots p JOIN layouts l ON l.id=p.layout_id JOIN projects pr ON pr.id=p.project_id ${plotLabel('p')} WHERE p.id=@id AND p.tenant_id=@t`, { id: req.params.id, t: req.tenantId });
  if (!p) throw notFound();
  p.active_hold = await db.one(`SELECT h.*, c.name AS customer_name, e.enquiry_number, u.name AS created_by_name FROM plot_holds h LEFT JOIN customers c ON c.id=h.customer_id
    LEFT JOIN enquiries e ON e.id=h.enquiry_id LEFT JOIN users u ON u.id=h.created_by WHERE h.plot_id=@p AND h.status='ACTIVE'`, { p: p.id });
  p.holds = await db.query(`SELECT TOP 20 h.*, c.name AS customer_name FROM plot_holds h LEFT JOIN customers c ON c.id=h.customer_id WHERE h.plot_id=@p ORDER BY h.hold_start DESC`, { p: p.id });
  p.price_history = await db.query(`SELECT ph.*, u.name AS changed_by_name FROM plot_price_history ph LEFT JOIN users u ON u.id=ph.changed_by WHERE ph.plot_id=@p ORDER BY ph.created_at DESC`, { p: p.id });
  p.interests = await db.query(`SELECT e.id AS enquiry_id, e.enquiry_number, e.status, e.enquiry_date, c.name AS customer_name, c.mobile FROM enquiry_interests ei
    JOIN enquiries e ON e.id=ei.enquiry_id JOIN customers c ON c.id=e.customer_id WHERE ei.plot_id=@p ORDER BY e.enquiry_date DESC`, { p: p.id });
  p.visits = await db.query(`SELECT sv.id, sv.visit_number, sv.visit_date, sv.status, sv.outcome, c.name AS customer_name FROM site_visit_plots svp JOIN site_visits sv ON sv.id=svp.site_visit_id
    JOIN customers c ON c.id=sv.customer_id WHERE svp.plot_id=@p ORDER BY sv.visit_date DESC`, { p: p.id });
  p.registration = await db.one(`SELECT rg.* FROM registrations rg JOIN booking_plots bp ON bp.id=rg.booking_plot_id WHERE bp.plot_id=@p AND bp.is_active=1`, { p: p.id });
  res.json(p);
}));

r.put('/plots/:id', requirePerm('plots.edit'), ah(async (req, res) => {
  const b = parse(plotSchema, req.body);
  const before = await ensureOwned(db, 'plots', req.params.id, req.tenantId);
  if (!b.site_number) b.site_number = before.site_number;
  if (before.layout_id.toLowerCase() !== b.layout_id.toLowerCase()) throw unprocessable('A plot cannot be moved to another layout');
  const locked = ['BOOKED', 'REGISTERED', 'HOLD'].includes(before.status);
  const area = resolveArea(b);
  if (locked && (area !== Number(before.area_sqft) || b.site_number !== before.site_number)) throw unprocessable('Site number and area cannot change while the plot is held, booked or registered');
  if (b.status && b.status !== before.status) {
    if (locked) throw unprocessable(`Plot is ${before.status.toLowerCase()} - status changes only through hold/booking/cancellation transactions`);
    if (['BLOCKED', 'NOT_FOR_SALE'].includes(b.status) || ['BLOCKED', 'NOT_FOR_SALE'].includes(before.status)) {
      if (!req.perms.has('plots.approve') && !req.perms.has('plots.admin')) throw unprocessable('Blocking or releasing plots requires plot approval permission');
    }
  }
  const rateChanged = Number(before.standard_rate) !== b.standard_rate || Number(before.special_rate ?? -1) !== (b.special_rate ?? -1);
  await withTx(async tx => {
    // moved to another part of its layout where its number is taken: it gets the next one free there
    if (partOf({ layout_part: b.layout_part ?? before.layout_part }) !== partOf(before)) {
      const part = partOf(b), rows = (await layoutNumbers(tx, before.layout_id)).filter(p => p.id !== before.id);
      if (rows.some(p => partOf(p) === part && p.site_number.toLowerCase() === b.site_number.toLowerCase())) {
        if (locked) throw unprocessable(`Plot ${b.site_number} already exists in the layout chosen, and the number cannot change while the plot is held, booked or registered`);
        b.site_number = nextPlotNumber(rows, part, { layouts_count: 2 });
      }
    }
    if (area > Number(before.area_sqft)) await assertPlotsFitLayout(tx, before.layout_id, area, before.id);
    await tx.exec(`UPDATE plots SET site_number=@sn,survey_reference=@sr,adjacent_plots=@ap,length_ft=@len,width_ft=@wid,area_sqft=@area,is_irregular=@irr,dimensions_text=@dt,
      facing=@f,road_width_ft=@rw,plot_type=@pt,latitude=@lat,longitude=@lng,standard_rate=@rate,special_rate=@sp,remarks=@rm,layout_part=COALESCE(@lp,layout_part),area_unit=COALESCE(@au,area_unit),updated_at=SYSUTCDATETIME(),updated_by=@u
      WHERE id=@id AND tenant_id=@t`,
    { sn: b.site_number, sr: b.survey_reference, ap: b.adjacent_plots, len: b.length_ft, wid: b.width_ft, area, irr: !!b.is_irregular, dt: b.dimensions_text,
      f: b.facing, rw: b.road_width_ft, pt: b.plot_type, lat: b.latitude, lng: b.longitude, rate: b.standard_rate, sp: b.special_rate, rm: b.remarks, lp: b.layout_part ?? null, au: b.area_unit ?? null, u: req.user.id, id: before.id, t: req.tenantId });
    if (rateChanged) await tx.exec(`INSERT INTO plot_price_history(tenant_id,plot_id,old_rate,new_rate,old_special_rate,new_special_rate,effective_date,changed_by)
      VALUES (@t,@p,@or,@nr,@os,@ns,CAST(SYSUTCDATETIME() AS DATE),@u)`, { t: req.tenantId, p: before.id, or: before.standard_rate, nr: b.standard_rate, os: before.special_rate, ns: b.special_rate, u: req.user.id });
    if (b.status && b.status !== before.status) await setPlotStatus(tx, req, before, b.status, 'Manual status update');
  });
  await audit(req, 'UPDATE', 'plot', before.id, before, b);
  res.json({ ok: true });
}));

r.get('/plots/:id/history', requirePerm('plots.view'), ah(async (req, res) => {
  await ensureOwned(db, 'plots', req.params.id, req.tenantId);
  res.json(await db.query(`SELECT h.*, u.name AS changed_by_name FROM plot_status_history h LEFT JOIN users u ON u.id=h.changed_by WHERE h.plot_id=@p ORDER BY h.changed_at DESC`, { p: req.params.id }));
}));

r.get('/plots/:id/bookings', requirePerm('plots.view'), ah(async (req, res) => {
  await ensureOwned(db, 'plots', req.params.id, req.tenantId);
  res.json(await db.query(`SELECT b.id, b.booking_number, b.booking_date, b.status, b.final_amount, bp.agreed_area, bp.rate, bp.amount, bp.is_active, bp.released_at, c.name AS customer_name
    FROM booking_plots bp JOIN bookings b ON b.id=bp.booking_id JOIN customers c ON c.id=b.customer_id WHERE bp.plot_id=@p ORDER BY b.booking_date DESC, b.created_at DESC`, { p: req.params.id }));
}));

// ---------- Holds (spec 6.4) ----------
r.post('/plots/:id/hold', requirePerm('plots.edit', 'bookings.create'), ah(async (req, res) => {
  const b = parse(z.object({ enquiry_id: zs.uuid(), customer_id: zs.uuid(), hours: z.coerce.number().positive().max(720).optional(), remarks: zs.str(500) }), req.body);
  const defHours = Number(await getSetting(db, req.tenantId, 'hold_duration_hours', '24'));
  const needApproval = (await getSetting(db, req.tenantId, 'hold_extension_requires_approval', 'true')) === 'true';
  const hours = b.hours || defHours;
  if (hours > defHours && needApproval && !req.perms.has('plots.approve')) throw unprocessable(`Holds longer than ${defHours} hours require manager approval`);
  const hold = await withTx(async tx => {
    const plot = await tx.one('SELECT * FROM plots WITH (UPDLOCK, ROWLOCK) WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
    if (!plot) throw notFound();
    if (!['AVAILABLE', 'UNDER_FOLLOWUP'].includes(plot.status)) throw conflict(`Plot is ${plot.status.toLowerCase().replace('_', ' ')} and cannot be held`);
    if (b.enquiry_id) await ensureOwned(tx, 'enquiries', b.enquiry_id, req.tenantId, 'Enquiry');
    let customerId = b.customer_id;
    if (b.enquiry_id && !customerId) customerId = (await tx.one('SELECT customer_id FROM enquiries WHERE id=@e', { e: b.enquiry_id })).customer_id;
    if (customerId) await ensureOwned(tx, 'customers', customerId, req.tenantId, 'Customer');
    const h = await tx.one(`INSERT INTO plot_holds(tenant_id,plot_id,enquiry_id,customer_id,hold_expiry,status,previous_plot_status,remarks,created_by) OUTPUT inserted.*
      VALUES (@t,@p,@e,@c,DATEADD(minute,@m,SYSUTCDATETIME()),'ACTIVE',@ps,@r,@u)`,
    { t: req.tenantId, p: plot.id, e: b.enquiry_id, c: customerId, m: Math.round(hours * 60), ps: plot.status, r: b.remarks, u: req.user.id });
    await setPlotStatus(tx, req, plot, 'HOLD', `Hold for ${hours}h`, 'HOLD', h.id);
    return h;
  });
  await audit(req, 'HOLD', 'plot', req.params.id, null, { hours, ...b });
  res.status(201).json(hold);
}));

r.post('/plots/:id/extend-hold', requirePerm('plots.approve'), ah(async (req, res) => {
  const b = parse(z.object({ hours: z.coerce.number().positive().max(720), remarks: zs.str(500) }), req.body);
  const h = await db.one("SELECT * FROM plot_holds WHERE plot_id=@p AND tenant_id=@t AND status='ACTIVE'", { p: req.params.id, t: req.tenantId });
  if (!h) throw notFound('No active hold');
  await db.exec('UPDATE plot_holds SET hold_expiry=DATEADD(minute,@m,hold_expiry), remarks=CONCAT(remarks, @r) WHERE id=@id', { m: Math.round(b.hours * 60), r: b.remarks ? ` | Extended: ${b.remarks}` : ' | Extended', id: h.id });
  await audit(req, 'EXTEND_HOLD', 'plot', req.params.id, { hold_expiry: h.hold_expiry }, b);
  res.json({ ok: true });
}));

r.post('/plots/:id/release-hold', requirePerm('plots.edit', 'bookings.create'), ah(async (req, res) => {
  const b = parse(z.object({ remarks: zs.str(500) }), req.body);
  await withTx(async tx => {
    const plot = await tx.one('SELECT * FROM plots WITH (UPDLOCK) WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
    if (!plot) throw notFound();
    const h = await tx.one("SELECT * FROM plot_holds WHERE plot_id=@p AND status='ACTIVE'", { p: plot.id });
    if (!h) throw notFound('No active hold');
    await tx.exec("UPDATE plot_holds SET status='RELEASED', released_by=@u, released_at=SYSUTCDATETIME(), remarks=COALESCE(@r, remarks) WHERE id=@id", { u: req.user.id, r: b.remarks, id: h.id });
    if (plot.status === 'HOLD') await setPlotStatus(tx, req, plot, h.previous_plot_status === 'UNDER_FOLLOWUP' ? 'UNDER_FOLLOWUP' : 'AVAILABLE', b.remarks || 'Hold released', 'HOLD', h.id);
  });
  await audit(req, 'RELEASE_HOLD', 'plot', req.params.id, null, b);
  res.json({ ok: true });
}));

/** Scheduled job: release expired holds, retaining history. */
export async function releaseExpiredHolds() {
  const expired = await db.query(`SELECT h.id, h.tenant_id, h.plot_id, h.previous_plot_status, p.status FROM plot_holds h JOIN plots p ON p.id=h.plot_id
    WHERE h.status='ACTIVE' AND h.hold_expiry < SYSUTCDATETIME()`);
  for (const h of expired) {
    await withTx(async tx => {
      await tx.exec("UPDATE plot_holds SET status='EXPIRED', released_at=SYSUTCDATETIME() WHERE id=@id AND status='ACTIVE'", { id: h.id });
      if (h.status === 'HOLD') {
        const to = h.previous_plot_status === 'UNDER_FOLLOWUP' ? 'UNDER_FOLLOWUP' : 'AVAILABLE';
        await tx.exec("UPDATE plots SET status=@s, updated_at=SYSUTCDATETIME() WHERE id=@p AND status='HOLD'", { s: to, p: h.plot_id });
        await tx.exec(`INSERT INTO plot_status_history(tenant_id,plot_id,old_status,new_status,reason,reference_type,reference_id) VALUES (@t,@p,'HOLD',@s,'Hold expired (scheduled job)','HOLD',@h)`,
          { t: h.tenant_id, p: h.plot_id, s: to, h: h.id });
      }
    });
  }
  return expired.length;
}

// ---------- Excel import (preview -> commit) ----------
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const IMPORT_COLS = ['site_number', 'length_ft', 'width_ft', 'area_sqft', 'facing', 'road_width_ft', 'plot_type', 'is_irregular', 'dimensions_text', 'survey_reference', 'standard_rate', 'special_rate', 'remarks'];

r.get('/plots/import/template', requirePerm('plots.create'), ah(async (_req, res) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Plots');
  ws.columns = IMPORT_COLS.map(k => ({ header: k, key: k, width: 16 }));
  ws.getRow(1).font = { bold: true };
  ws.addRow({ site_number: '1', length_ft: 30, width_ft: 40, facing: 'EAST', road_width_ft: 30, plot_type: 'REGULAR', is_irregular: 'NO', standard_rate: 1500 });
  ws.addRow({ site_number: '2', area_sqft: 1325.5, facing: 'NORTH_EAST', road_width_ft: 40, plot_type: 'CORNER', is_irregular: 'YES', dimensions_text: '30+32 x 40+44', standard_rate: 1650, special_rate: 1600 });
  const notes = wb.addWorksheet('Instructions');
  notes.addRow(['facing: ' + FACINGS.join(', ')]); notes.addRow(['plot_type: REGULAR or CORNER']); notes.addRow(['is_irregular: YES/NO - irregular plots need area_sqft']);
  notes.addRow(['Area is calculated as length x width for regular plots when area_sqft is blank.']);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="plot-import-template.xlsx"');
  await wb.xlsx.write(res); res.end();
}));

async function parseImport(req) {
  const layoutId = req.body.layout_id;
  if (!layoutId) throw badRequest('layout_id is required');
  const layout = await ensureOwned(db, 'layouts', layoutId, req.tenantId, 'Layout');
  if (!req.file) throw badRequest('Upload the Excel file');
  if (req.file.buffer.slice(0, 4).toString('hex') !== '504b0304') throw badRequest('File must be an .xlsx workbook');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(req.file.buffer);
  const ws = wb.worksheets[0];
  if (!ws) throw badRequest('Workbook has no sheets');
  const header = (ws.getRow(1).values || []).slice(1).map(h => String(h?.text ?? h ?? '').trim().toLowerCase());
  if (!header.includes('site_number')) throw badRequest('Header row must include site_number (use the template)');
  const existing = new Set((await db.query(`SELECT site_number FROM plots WHERE layout_id=@l${isSplit(layout) ? ' AND COALESCE(layout_part,1)=1' : ''}`, { l: layout.id })).map(p => p.site_number.toLowerCase()));
  const seen = new Set(); const rows = [];
  ws.eachRow((row, idx) => {
    if (idx === 1) return;
    const raw = {};
    header.forEach((h, i) => { const c = row.getCell(i + 1).value; raw[h] = c && typeof c === 'object' ? (c.result ?? c.text ?? '') : c; });
    if (Object.values(raw).every(v => v === null || v === undefined || v === '')) return;
    const errors = [];
    const s = v => (v === null || v === undefined ? '' : String(v).trim());
    const n = v => (s(v) === '' ? null : Number(v));
    const rec = {
      site_number: s(raw.site_number), length_ft: n(raw.length_ft), width_ft: n(raw.width_ft), area_sqft: n(raw.area_sqft),
      facing: s(raw.facing).toUpperCase().replace(/[\s-]+/g, '_') || null, road_width_ft: n(raw.road_width_ft),
      plot_type: (s(raw.plot_type).toUpperCase() || 'REGULAR'), is_irregular: /^(y|yes|true|1)$/i.test(s(raw.is_irregular)),
      dimensions_text: s(raw.dimensions_text) || null, survey_reference: s(raw.survey_reference) || null,
      standard_rate: n(raw.standard_rate), special_rate: n(raw.special_rate), remarks: s(raw.remarks) || null,
    };
    if (!rec.site_number) errors.push('site_number is required');
    else if (rec.site_number.length > 30) errors.push('site_number too long');
    const key = rec.site_number.toLowerCase();
    if (rec.site_number && existing.has(key)) errors.push('site_number already exists in this layout');
    if (rec.site_number && seen.has(key)) errors.push('duplicate site_number in file');
    seen.add(key);
    for (const f of ['length_ft', 'width_ft', 'area_sqft', 'road_width_ft', 'standard_rate', 'special_rate']) if (rec[f] !== null && (Number.isNaN(rec[f]) || rec[f] < 0)) errors.push(`${f} must be a non-negative number`);
    if (rec.facing && !FACINGS.includes(rec.facing)) errors.push(`facing must be one of ${FACINGS.join('/')}`);
    if (!['REGULAR', 'CORNER'].includes(rec.plot_type)) errors.push('plot_type must be REGULAR or CORNER');
    if (rec.standard_rate === null) errors.push('standard_rate is required');
    if (!errors.length) {
      try { rec.area_sqft = resolveArea(rec); } catch (e) { errors.push(e.message); }
    }
    rows.push({ row: idx, ...rec, errors });
  });
  const cap = await layoutArea(db, layout.id);
  if (cap.saleable_sqft !== null) {
    let left = cap.remaining_sqft;
    for (const x of rows) {
      if (x.errors.length) continue;
      if (x.area_sqft > left + 0.5) x.errors.push(`Exceeds the layout's remaining saleable area (${Math.max(Math.round(left), 0).toLocaleString('en-IN')} sq.ft left)`);
      else left -= x.area_sqft;
    }
  }
  return { layout, rows };
}

r.post('/plots/import/preview', requirePerm('plots.create'), upload.single('file'), ah(async (req, res) => {
  const { layout, rows } = await parseImport(req);
  res.json({ layout_id: layout.id, total: rows.length, valid: rows.filter(x => !x.errors.length).length, invalid: rows.filter(x => x.errors.length).length, rows });
}));

r.post('/plots/import/commit', requirePerm('plots.create'), upload.single('file'), ah(async (req, res) => {
  const { layout, rows } = await parseImport(req);
  const valid = rows.filter(x => !x.errors.length);
  if (!valid.length) throw unprocessable('No valid rows to import');
  await checkLimit(req, 'plots', valid.length);
  await withTx(async tx => {
    await assertPlotsFitLayout(tx, layout.id, valid.reduce((s, p) => s + p.area_sqft, 0));
    for (const p of valid) {
      const row = await tx.one(`INSERT INTO plots(tenant_id,project_id,layout_id,site_number,survey_reference,length_ft,width_ft,area_sqft,is_irregular,dimensions_text,facing,
        road_width_ft,plot_type,standard_rate,special_rate,remarks,created_by) OUTPUT inserted.id
        VALUES (@t,@pr,@l,@sn,@sr,@len,@wid,@area,@irr,@dt,@f,@rw,@pt,@rate,@sp,@rm,@u)`,
      { t: req.tenantId, pr: layout.project_id, l: layout.id, sn: p.site_number, sr: p.survey_reference, len: p.length_ft, wid: p.width_ft, area: p.area_sqft,
        irr: p.is_irregular, dt: p.dimensions_text, f: p.facing, rw: p.road_width_ft, pt: p.plot_type, rate: p.standard_rate, sp: p.special_rate, rm: p.remarks, u: req.user.id });
      await tx.exec(`INSERT INTO plot_status_history(tenant_id,plot_id,old_status,new_status,reason,changed_by) VALUES (@t,@p,NULL,'AVAILABLE','Excel import',@u)`, { t: req.tenantId, p: row.id, u: req.user.id });
      await tx.exec('INSERT INTO plot_price_history(tenant_id,plot_id,new_rate,new_special_rate,effective_date,changed_by) VALUES (@t,@p,@r,@sp,CAST(SYSUTCDATETIME() AS DATE),@u)',
        { t: req.tenantId, p: row.id, r: p.standard_rate, sp: p.special_rate, u: req.user.id });
    }
  });
  await audit(req, 'IMPORT', 'plots', layout.id, null, { imported: valid.length, skipped: rows.length - valid.length });
  res.json({ imported: valid.length, skipped: rows.length - valid.length, errors: rows.filter(x => x.errors.length) });
}));

/* ---------- Plots split from the final site plan (Plan plots screen) ---------- */
const splitPlot = z.object({
  site_number: zs.reqStr(30), layout_part: z.coerce.number().int().min(1).max(50),
  length_ft: zs.positive(), width_ft: zs.positive(), facing: zs.enumOpt(FACINGS), road_width_ft: zs.nonNeg(),
  plot_type: z.enum(['REGULAR', 'CORNER']).default('REGULAR'), standard_rate: zs.nonNeg(),
});
const jsonObj = z.preprocess(v => (typeof v === 'string' ? (() => { try { return JSON.parse(v); } catch { return v; } })() : v), z.record(z.any()).nullable()).optional();
const splitSchema = z.object({
  plan: jsonObj,
  plots: z.array(splitPlot).max(5000),
  // what the split leaves, in sq.ft: saleable = all plots; road = roads + drainage; park; common (common + free space)
  areas_sqft: z.object({ saleable: zs.nonNeg(), road: zs.nonNeg(), park: zs.nonNeg(), common: zs.nonNeg() }).optional(),
  space_plan: jsonObj, // park / common area for the whole project
});

/** Existing plots of a layout that may not be replaced: held, booked, registered, or used by an enquiry, visit, booking, map or document. */
async function lockedPlots(runner, layoutId) {
  return runner.query(`SELECT p.id, p.site_number, pln.plot_label, p.status FROM plots p ${plotLabel('p')} WHERE p.layout_id=@l AND (p.status IN ('HOLD','BOOKED','REGISTERED')
    OR EXISTS (SELECT 1 FROM booking_plots x WHERE x.plot_id=p.id) OR EXISTS (SELECT 1 FROM plot_holds x WHERE x.plot_id=p.id)
    OR EXISTS (SELECT 1 FROM enquiry_interests x WHERE x.plot_id=p.id) OR EXISTS (SELECT 1 FROM site_visit_plots x WHERE x.plot_id=p.id)
    OR EXISTS (SELECT 1 FROM plot_boundaries x WHERE x.plot_id=p.id) OR EXISTS (SELECT 1 FROM document_links x WHERE x.entity_type='PLOT' AND x.entity_id=p.id))
    ORDER BY COALESCE(p.layout_part,1), TRY_CAST(p.site_number AS INT), p.site_number`, { l: layoutId });
}

r.get('/layouts/:id/plot-split', requirePerm('plots.view'), ah(async (req, res) => {
  const l = await ensureOwned(db, 'layouts', req.params.id, req.tenantId, 'Layout');
  const n = await db.one('SELECT COUNT(*) AS n FROM plots WHERE layout_id=@l', { l: l.id });
  res.json({ plot_plan: l.plot_plan, plots_count: Number(n.n) || 0, locked: await lockedPlots(db, l.id) });
}));

/** Save a layout's split: replaces all its plots with the ones given and records the plan and the areas it leaves. */
r.post('/layouts/:id/plot-split', requirePerm('plots.create'), ah(async (req, res) => {
  const b = parse(splitSchema, req.body);
  const l = await ensureOwned(db, 'layouts', req.params.id, req.tenantId, 'Layout');
  const seen = new Set();
  b.plots.forEach(p => { const k = `${p.layout_part}|${p.site_number.toLowerCase()}`; if (seen.has(k)) throw badRequest(`Plot number ${p.site_number} is used twice in the same layout`); seen.add(k); });
  const existing = await db.one('SELECT COUNT(*) AS n FROM plots WHERE layout_id=@l', { l: l.id });
  await checkLimit(req, 'plots', b.plots.length - (Number(existing.n) || 0));
  const per = SQFT_PER_UNIT[String(l.area_unit || 'SQFT').toUpperCase()] || 1;
  const inUnit = v => (v === null || v === undefined ? null : round4(v / per));
  const a = b.areas_sqft || {};
  const out = await withTx(async tx => {
    const locked = await lockedPlots(tx, l.id);
    if (locked.length) {
      throw unprocessable(`This layout already has plots that are held, booked, registered or linked to enquiries, visits or documents (${locked.slice(0, 12).map(x => x.plot_label).join(', ')}${locked.length > 12 ? '…' : ''}). `
        + 'Plots cannot be split again once they are in use.');
    }
    // the old plots go, with their own history
    await tx.exec(`DELETE FROM plot_status_history WHERE plot_id IN (SELECT id FROM plots WHERE layout_id=@l);
      DELETE FROM plot_price_history WHERE plot_id IN (SELECT id FROM plots WHERE layout_id=@l);
      DELETE FROM plots WHERE layout_id=@l AND tenant_id=@t`, { l: l.id, t: req.tenantId });
    const total = Number(l.total_area) || 0;
    const parts = { sa: inUnit(a.saleable), ra: inUnit(a.road), pa: inUnit(a.park), ca: inUnit(a.common) };
    const sum = ['sa', 'ra', 'pa', 'ca'].reduce((s, k) => s + (parts[k] || 0), 0);
    if (total && sum > total * 1.001 + 0.01) {
      throw unprocessable(`Plots, roads, park and common area (${Math.round(sum)} ${String(l.area_unit).toLowerCase()}) add up to more than the layout (${Math.round(total)}).`);
    }
    const now = await tx.one('SELECT plot_plan FROM layouts WITH (UPDLOCK, ROWLOCK) WHERE id=@l', { l: l.id }); // its road sides stay
    await tx.exec(`UPDATE layouts SET plot_plan=@pp, saleable_area=@sa, road_area=@ra, park_area=@pa, common_area=@ca, updated_at=SYSUTCDATETIME(), updated_by=@u
      WHERE id=@l AND tenant_id=@t`, { pp: withAccess(b.plan || null, accessOf(now?.plot_plan)), ...parts, u: req.user.id, l: l.id, t: req.tenantId });
    if (b.space_plan !== undefined) {
      await tx.exec('UPDATE projects SET space_plan=@sp, updated_at=SYSUTCDATETIME() WHERE id=@p AND tenant_id=@t',
        { sp: b.space_plan ? JSON.stringify(b.space_plan) : null, p: l.project_id, t: req.tenantId });
    }
    // new plots, a batch at a time (SQL Server takes at most 2100 parameters per statement)
    for (let i = 0; i < b.plots.length; i += 150) {
      const chunk = b.plots.slice(i, i + 150), params = { t: req.tenantId, pr: l.project_id, l: l.id, u: req.user.id };
      const rows = chunk.map((p, j) => {
        Object.assign(params, { [`sn${j}`]: p.site_number, [`lp${j}`]: p.layout_part, [`ln${j}`]: round4(p.length_ft), [`wd${j}`]: round4(p.width_ft),
          [`ar${j}`]: round4(p.length_ft * p.width_ft), [`fc${j}`]: p.facing, [`rw${j}`]: p.road_width_ft, [`pt${j}`]: p.plot_type, [`rt${j}`]: p.standard_rate || 0 });
        return `(@t,@pr,@l,@sn${j},@lp${j},@ln${j},@wd${j},@ar${j},0,@fc${j},@rw${j},@pt${j},@rt${j},'AVAILABLE',@u)`;
      });
      await tx.exec(`INSERT INTO plots(tenant_id,project_id,layout_id,site_number,layout_part,length_ft,width_ft,area_sqft,is_irregular,facing,road_width_ft,plot_type,standard_rate,status,created_by)
        VALUES ${rows.join(',')}`, params);
    }
    await tx.exec(`INSERT INTO plot_status_history(tenant_id,plot_id,old_status,new_status,reason,changed_by) SELECT tenant_id,id,NULL,status,'Created by plot split',@u FROM plots WHERE layout_id=@l;
      INSERT INTO plot_price_history(tenant_id,plot_id,old_rate,new_rate,new_special_rate,effective_date,changed_by) SELECT tenant_id,id,NULL,standard_rate,NULL,CAST(SYSUTCDATETIME() AS DATE),@u FROM plots WHERE layout_id=@l`,
    { l: l.id, u: req.user.id });
    return { created: b.plots.length, replaced: Number(existing.n) || 0 };
  });
  await audit(req, 'SPLIT', 'layout', l.id, null, { plots: out.created, replaced: out.replaced, areas_sqft: a });
  res.json(out);
}));

// Add plot: save every plot drawn on the plan of one or more parts of a layout, next to the ones already saved; all of them or none
const ft = z.number().finite().min(0).max(100000);
const plannedPart = z.object({
  layout_part: z.number().int().min(1).max(50),
  area: z.object({ w: ft, d: ft }),
  placed: z.record(z.string().min(1).max(30), z.tuple([ft, ft, ft, ft, z.enum(FACINGS)])),
  walk: z.object({ ft: z.number().min(1).max(200), mode: z.enum(['all', 'rows', 'front']).default('front'), at: z.array(z.tuple([ft, ft, ft, ft])).min(1).max(3000) }).nullable().optional(), // internal walkway: its width and strips [x, z, w, d]
  replan: z.boolean().optional(), // saved plots put in other places around a new walkway, with or without new plots
  plots: z.array(z.object({
    site_number: z.string().trim().min(1).max(30), length_ft: ft.positive(), width_ft: ft.positive(), area_sqft: zs.nonNeg(), area_unit: zs.enumOpt(['SQFT', 'CENT']),
    facing: zs.enumOpt(FACINGS), road_width_ft: zs.nonNeg(), standard_rate: zs.reqNonNeg(),
  })).max(1000),
  resplit: z.array(zs.reqUuid()).min(1).max(5000).optional(), // the saved plots of this part, all replaced by `plots`
  // saved plots that take a new size
  resize: z.array(z.object({ id: zs.reqUuid(), length_ft: ft.positive(), width_ft: ft.positive(), area_sqft: zs.nonNeg(), area_unit: zs.enumOpt(['SQFT', 'CENT']) })).max(1000).default([]),
});
const plannedSchema = z.object({ parts: z.array(plannedPart).min(1, 'There are no plots to save').max(50) });

r.post('/layouts/:id/planned-plots', requirePerm('plots.create'), ah(async (req, res) => {
  const b = parse(plannedSchema, req.body);
  const l = await ensureOwned(db, 'layouts', req.params.id, req.tenantId, 'Layout');
  const twice = list => { const seen = new Set(); return list.find(x => { const k = String(x).toLowerCase(); if (seen.has(k)) return true; seen.add(k); return false; }); };
  const allPlots = b.parts.flatMap(x => x.plots), allResize = b.parts.flatMap(x => x.resize);
  for (const x of b.parts) {
    const dup = twice(x.plots.map(p => p.site_number));
    if (dup !== undefined) throw badRequest(`Plot number ${dup} is used twice in the same layout`);
  }
  if (twice(b.parts.map(x => x.layout_part)) !== undefined) throw badRequest('A layout is listed twice');
  const replan = b.parts.some(x => x.replan), resplit = b.parts.flatMap(x => x.resplit || []);
  if (b.parts.some(x => x.resplit && (!x.plots.length || x.resize.length))) throw badRequest('Splitting a layout again needs its new plots, and cannot resize the ones it replaces');
  if (!allPlots.length && !allResize.length && !replan) throw badRequest('There are no plots to save');
  if (allPlots.length > 5000) throw badRequest('At most 5,000 plots can be saved at once');
  if (twice(allResize.map(p => p.id)) !== undefined) throw badRequest('A saved plot is listed twice');
  if ((allResize.length || replan || resplit.length) && !req.perms.has('plots.edit') && !req.perms.has('plots.admin')) throw forbidden('You do not have permission to change saved plots');
  if (allPlots.length > resplit.length) await checkLimit(req, 'plots', allPlots.length - resplit.length);
  const parts = b.parts.map(x => ({ ...x, plots: x.plots.map(p => ({ ...p, area_sqft: resolveArea(p) })), resize: x.resize.map(p => ({ ...p, area_sqft: resolveArea(p) })) }));
  const done = await withTx(async tx => {
    const locked = allResize.length ? (await lockedPlots(tx, l.id)).map(x => x.id) : [], res = [], removed = [];
    // every part's old plots go before any new ones come, so their area is free
    for (const x of parts) removed.push(x.resplit ? await removePartPlots(tx, { tenantId: req.tenantId, layout: l, part: x.layout_part, ids: x.resplit, findLocked: () => lockedPlots(tx, l.id) }) : []);
    for (const x of parts) res.push(await addPlannedPlots(tx, { tenantId: req.tenantId, userId: req.user.id, layout: l, part: x.layout_part, area: x.area, placed: x.placed, walk: x.walk || null, plots: x.plots, resize: x.resize, locked }));
    return res.map((x, i) => ({ ...x, removed: removed[i] }));
  });
  for (const [i, x] of parts.entries()) {
    await audit(req, x.resplit ? 'RESPLIT' : 'CREATE_PLOTS', 'layout', l.id, x.resplit ? { plots: done[i].removed } : null, { plots: x.plots.map(p => p.site_number), layout_part: x.layout_part, resized: x.resize, ...(x.walk ? { walkway_ft: x.walk.ft } : {}) });
    for (const p of done[i].before) await audit(req, 'UPDATE', 'plot', p.id, p, x.resize.find(y => y.id.toLowerCase() === p.id.toLowerCase()));
  }
  const out = { created: allPlots.length, resized: allResize.length, replaced: resplit.length };
  res.status(201).json(out);
}));

export default r;
