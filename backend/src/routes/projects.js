import { Router } from 'express';
import { db, withTx } from '../db.js';
import { ah, notFound, badRequest, unprocessable } from '../utils/errors.js';
import { parse, z, zs } from '../utils/validate.js';
import { requirePerm, requireTenant } from '../middleware/auth.js';
import { checkLimit } from '../middleware/tenant.js';
import { audit } from '../utils/audit.js';
import { paginate, sortClause, Where } from '../utils/query.js';
import { maybeExport } from '../utils/export.js';
import { signedDownloadUrl } from './files.js';
import { SQFT_PER_UNIT, toSqft, assertLayoutFitsProject, assertLayoutParts, assertProjectCoversLayouts, assertSaleableCoversPlots, layoutArea, projectArea } from '../services/area.js';
import { withAccess } from '../services/plotPlan.js';
import { plotLabel } from '../services/plotNumbers.js';
import { saleStatusSql } from '../services/common.js';

const r = Router();
r.use(requireTenant);

const optEnum = vals => z.preprocess(v => (v === '' || v === undefined ? null : v), z.enum(vals).nullable()).optional();
// Planned layouts of the land, each with its own area and unit (saved as JSON; a JSON string is accepted too, as GET returns it).
const LAYOUT_UNITS = ['SQFT', 'SQM', 'CENT', 'ACRE', 'GROUND', 'HECTARE', 'ARE'];
const layoutPlan = z.preprocess(v => {
  if (v === '' || v === undefined || v === null) return null;
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { return v; } }
  return v;
}, z.array(z.object({
  name: z.string().trim().max(100).optional().nullable(),
  area: z.coerce.number().positive().max(1e9),
  unit: z.enum(LAYOUT_UNITS),
  dir: z.enum(['horizontal', 'vertical']).default('vertical'),
  facing: z.enum(['N', 'E', 'S', 'W']).optional().nullable(),
  roads: z.string().max(20).optional().nullable(),
})).max(50).nullable()).optional();
/** The planned layouts may not add up to more than the project's total area. */
function assertLayoutPlanFits(b) {
  if (!b.layout_plan?.length) return;
  const total = toSqft(b.total_area, b.area_unit || 'ACRE');
  if (!(total > 0)) throw unprocessable('Enter the total area before planning layouts.');
  const used = b.layout_plan.reduce((s, x) => s + x.area * SQFT_PER_UNIT[x.unit], 0);
  if (used > total * 1.0001) throw unprocessable(`The planned layouts add up to ${Math.round(used).toLocaleString('en-IN')} sq.ft, more than the project's ${Math.round(total).toLocaleString('en-IN')} sq.ft.`);
}
const PROJECT_STATUS = ['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CLOSED'];
const projectSchema = z.object({
  project_code: zs.reqStr(30), name: zs.reqStr(200), project_type: zs.str(50), location: zs.str(300), village: zs.str(100), town: zs.str(100),
  district: zs.str(100), state: zs.str(100), survey_numbers: zs.str(500), total_area: zs.nonNeg(), area_unit: zs.str(20),
  commencement_date: zs.date(), approval_authority: zs.str(150), approval_number: zs.str(100), approval_date: zs.date(),
  rera_number: zs.str(100), rera_date: zs.date(), description: zs.str(1000), status: z.enum(PROJECT_STATUS).default('PLANNING'),
  // Tamil Nadu land record, approval and registration details
  landmark: zs.str(200), pincode: zs.str(10), map_url: zs.str(500), firka: zs.str(100),
  survey_type: optEnum(['SF', 'TS']), ward_block: zs.str(100), patta_numbers: zs.str(500),
  land_classification: optEnum(['DRY', 'WET', 'NATHAM', 'MANAVARI', 'OTHER']),
  conversion_order_number: zs.str(100), conversion_order_date: zs.date(), rera_valid_until: zs.date(),
  approval_status: optEnum(['NOT_APPLIED', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'RETURNED', 'EXPIRED']),
  conversion_status: optEnum(['NOT_REQUIRED', 'NOT_APPLIED', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED']),
  rera_applicability: optEnum(['TO_BE_VERIFIED', 'APPLICABLE', 'NOT_APPLICABLE']),
  rera_status: optEnum(['NOT_APPLIED', 'SUBMITTED', 'UNDER_REVIEW', 'REGISTERED', 'REJECTED', 'EXPIRED']),
  parent_document_type: optEnum(['SALE_DEED', 'GIFT_DEED', 'PARTITION_DEED', 'SETTLEMENT_DEED', 'RELEASE_DEED', 'POWER_OF_ATTORNEY', 'OTHER']),
  parent_document_number: zs.str(100), parent_registration_year: z.preprocess(v => (v === '' || v === null || v === undefined ? null : Number(v)), z.number().int().min(1800).max(2200).nullable()).optional(),
  parent_registration_date: zs.date(), registered_extent: zs.nonNeg(),
  registered_extent_unit: optEnum(['SQFT', 'SQM', 'CENT', 'ACRE', 'GROUND', 'HECTARE', 'ARE']),
  registered_consideration_value: zs.nonNeg(),
  ec_status: optEnum(['NOT_AVAILABLE', 'REQUESTED', 'RECEIVED', 'VERIFIED_CLEAR', 'VERIFIED_WITH_ENTRIES', 'REVIEW_REQUIRED']),
  ec_period_from: zs.date(), ec_period_to: zs.date(),
  legal_verification_status: optEnum(['NOT_STARTED', 'IN_PROGRESS', 'CLEARED', 'ISSUES_FOUND', 'REVIEW_REQUIRED']),
  sro_office: zs.str(150), registration_district: zs.str(100), guideline_value: zs.nonNeg(), expected_completion_date: zs.date(),
  road_sides: zs.str(20), entrance_side: optEnum(['N', 'E', 'S', 'W']),
  layout_plan: layoutPlan,
  // the land by its four sides (and the North-West to South-East diagonal when known); null = total area only
  land_shape: z.object({ unit: z.enum(['FT', 'M']), n: z.number().positive(), e: z.number().positive(), s: z.number().positive(), w: z.number().positive(),
    d: z.number().positive().optional() }).nullable().optional(),
  landowners: z.array(z.object({ landowner_id: zs.reqUuid(), ownership_share: zs.nonNeg() })).optional(),
});
const pParams = b => ({ c: b.project_code, n: b.name, pt: b.project_type, l: b.location, v: b.village, tw: b.town, d: b.district, st: b.state,
  sn: b.survey_numbers, ta: b.total_area, au: b.area_unit || 'ACRE', cd: b.commencement_date, aa: b.approval_authority, an: b.approval_number,
  ad: b.approval_date, rn: b.rera_number, rd: b.rera_date, de: b.description, s: b.status,
  lm: b.landmark, pin: b.pincode, mu: b.map_url, fk: b.firka, sty: b.survey_type || null, wb: b.ward_block, pat: b.patta_numbers,
  lc: b.land_classification || null, con: b.conversion_order_number, cod: b.conversion_order_date, rvu: b.rera_valid_until,
  aps: b.approval_status || null, cos: b.conversion_status || null, rapp: b.rera_applicability || null, rstat: b.rera_status || null,
  pdt: b.parent_document_type || null, pdn: b.parent_document_number, pry: b.parent_registration_year, prd: b.parent_registration_date,
  re: b.registered_extent, reu: b.registered_extent_unit || null, rcv: b.registered_consideration_value,
  ecs: b.ec_status || null, ecf: b.ec_period_from, ect: b.ec_period_to, lvs: b.legal_verification_status || null,
  sro: b.sro_office, rgd: b.registration_district, gv: b.guideline_value, ecd: b.expected_completion_date, rs: roadSides(b.road_sides), ent: b.entrance_side || null, ls: b.land_shape ? JSON.stringify(b.land_shape) : null,
  lp: b.layout_plan?.length ? JSON.stringify(b.layout_plan.map(x => ({ name: x.name || null, area: x.area, unit: x.unit, dir: x.dir, facing: x.facing || null, roads: x.roads == null ? null : (roadSides(x.roads) || '') }))) : null });
/** 'n, s ,x' → 'N,S' (only N E S W, each once, in that order); null when none. */
function roadSides(v) { const set = new Set(String(v || '').toUpperCase().split(/[^NESW]+/).filter(Boolean)); return ['N', 'E', 'S', 'W'].filter(x => set.has(x)).join(',') || null; }
const TN_COLS = 'landmark,pincode,map_url,firka,survey_type,ward_block,patta_numbers,land_classification,conversion_order_number,conversion_order_date,rera_valid_until,approval_status,conversion_status,rera_applicability,rera_status,parent_document_type,parent_document_number,parent_registration_year,parent_registration_date,registered_extent,registered_extent_unit,registered_consideration_value,ec_status,ec_period_from,ec_period_to,legal_verification_status,sro_office,registration_district,guideline_value,expected_completion_date,road_sides,layout_plan,entrance_side';
const TN_VALS = '@lm,@pin,@mu,@fk,@sty,@wb,@pat,@lc,@con,@cod,@rvu,@aps,@cos,@rapp,@rstat,@pdt,@pdn,@pry,@prd,@re,@reu,@rcv,@ecs,@ecf,@ect,@lvs,@sro,@rgd,@gv,@ecd,@rs,@lp,@ent';
const TN_SET = TN_COLS.split(',').map((c, i) => `${c}=${TN_VALS.split(',')[i]}`).join(',');
// projects.land_shape comes with migration 011: until it is applied the four sides are simply not saved (projects still save)
let landShapeReady = false;
async function landShapeCol() {
  if (!landShapeReady) landShapeReady = (await db.one("SELECT COL_LENGTH('projects','land_shape') AS n")).n != null;
  return landShapeReady;
}
const pCols = async () => ((await landShapeCol()) ? { cols: `${TN_COLS},land_shape`, vals: `${TN_VALS},@ls`, set: `${TN_SET},land_shape=@ls` } : { cols: TN_COLS, vals: TN_VALS, set: TN_SET });

// Create: the code may be left blank and is then generated (see nextProjectCode).
// The code is read-only: always generated on create, never changed on edit.
const projectCreateSchema = projectSchema.extend({ project_code: zs.str(30) });
const projectUpdateSchema = projectSchema.extend({ project_code: zs.str(30) });

/** Next free project code for a tenant: PRJ-001, PRJ-002, … (prefix from the tenant setting prefix_PROJECT if set). */
async function nextProjectCode(runner, tenantId) {
  const set = await runner.one("SELECT setting_value FROM tenant_settings WHERE tenant_id=@t AND setting_key='prefix_PROJECT'", { t: tenantId });
  const prefix = `${String(set?.setting_value || 'PRJ').trim().toUpperCase().slice(0, 20)}-`;
  const rows = await runner.query('SELECT project_code FROM projects WHERE tenant_id=@t', { t: tenantId });
  const taken = new Set(rows.map(r => String(r.project_code).toUpperCase()));
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`);
  let n = rows.reduce((mx, r) => { const m = re.exec(String(r.project_code).toUpperCase()); return m ? Math.max(mx, Number(m[1])) : mx; }, 0) + 1;
  let code;
  do { code = `${prefix}${String(n++).padStart(3, '0')}`; } while (taken.has(code));
  return code;
}

async function saveLandowners(tx, req, projectId, list) {
  if (!list) return;
  const total = list.reduce((s, l) => s + (l.ownership_share || 0), 0);
  if (total > 100.0001) throw badRequest('Landowner ownership shares cannot exceed 100%');
  await tx.exec('DELETE FROM project_landowners WHERE project_id=@p AND tenant_id=@t', { p: projectId, t: req.tenantId });
  for (const l of list) {
    if (!(await tx.one('SELECT id FROM landowners WHERE id=@l AND tenant_id=@t', { l: l.landowner_id, t: req.tenantId }))) throw badRequest('Landowner not found');
    await tx.exec('INSERT INTO project_landowners(tenant_id,project_id,landowner_id,ownership_share) VALUES (@t,@p,@l,@s)',
      { t: req.tenantId, p: projectId, l: l.landowner_id, s: l.ownership_share || null });
  }
}

/** Projects visible to the user: data scope ASSIGNED limits to employee's assigned projects. */
export function projectScope(req, alias = 'p') {
  if (req.dataScope === 'ASSIGNED' && req.employeeId && /^[0-9a-f-]{36}$/i.test(req.employeeId)) {
    return `AND (NOT EXISTS (SELECT 1 FROM employee_projects x WHERE x.employee_id='${req.employeeId}') OR ${alias}.id IN (SELECT project_id FROM employee_projects WHERE employee_id='${req.employeeId}'))`;
  }
  return '';
}

r.get('/projects', requirePerm('projects.view'), ah(async (req, res) => {
  const w = new Where('p.tenant_id=@t', { t: req.tenantId }).add('p.status=?', req.query.status)
    .add('(p.name LIKE ? OR p.project_code LIKE ? OR p.location LIKE ?)', req.query.q ? `%${req.query.q}%` : null);
  if (req.query.archived !== '1') w.raw('p.is_archived=0');
  w.raw('1=1 ' + projectScope(req));
  const out = await paginate(db, {
    select: `p.*, (SELECT COUNT(*) FROM layouts l WHERE l.project_id=p.id) AS layouts_count,
      (SELECT COUNT(*) FROM plots pl WHERE pl.project_id=p.id) AS plots_count,
      (SELECT COUNT(*) FROM plots pl WHERE pl.project_id=p.id AND pl.status='AVAILABLE') AS available_count,
      (SELECT COUNT(*) FROM plots pl WHERE pl.project_id=p.id AND pl.status IN ('BOOKED','REGISTERED')) AS sold_count`,
    from: `FROM projects p ${w.sql}`, params: w.params, q: req.query, all: req.query.all === '1',
    order: sortClause(req.query, { name: 'p.name', code: 'p.project_code', status: 'p.status', created: 'p.created_at' }, 'p.created_at DESC'),
  });
  if (await maybeExport(req, res, { filename: 'projects', title: 'Projects', rows: out.data, columns: [
    { key: 'project_code', header: 'Code' }, { key: 'name', header: 'Project', width: 26 }, { key: 'location', header: 'Location', width: 22 },
    { key: 'status', header: 'Status' }, { key: 'layouts_count', header: 'Layouts' }, { key: 'plots_count', header: 'Plots' },
    { key: 'available_count', header: 'Available' }, { key: 'sold_count', header: 'Sold' }] })) return;
  res.json(out);
}));

r.post('/projects', requirePerm('projects.create'), ah(async (req, res) => {
  const b = parse(projectCreateSchema, req.body);
  assertLayoutPlanFits(b);
  await checkLimit(req, 'projects');
  const pc = await pCols();
  const row = await withTx(async tx => {
    // lock the tenant row so two creates cannot take the same code
    await tx.one('SELECT id FROM tenants WITH (UPDLOCK, HOLDLOCK) WHERE id=@t', { t: req.tenantId });
    b.project_code = await nextProjectCode(tx, req.tenantId);
    const p = await tx.one(`INSERT INTO projects(tenant_id,project_code,name,project_type,location,village,town,district,state,survey_numbers,total_area,area_unit,
      commencement_date,approval_authority,approval_number,approval_date,rera_number,rera_date,description,status,created_by,${pc.cols}) OUTPUT inserted.*
      VALUES (@t,@c,@n,@pt,@l,@v,@tw,@d,@st,@sn,@ta,@au,@cd,@aa,@an,@ad,@rn,@rd,@de,@s,@u,${pc.vals})`, { ...pParams(b), t: req.tenantId, u: req.user.id });
    await saveLandowners(tx, req, p.id, b.landowners);
    return p;
  });
  await audit(req, 'CREATE', 'project', row.id, null, b);
  res.status(201).json(row);
}));

r.get('/projects/next-code', requirePerm('projects.create'), ah(async (req, res) => {
  res.json({ code: await nextProjectCode(db, req.tenantId) });
}));

r.get('/projects/:id', requirePerm('projects.view'), ah(async (req, res) => {
  const p = await db.one(`SELECT * FROM projects p WHERE p.id=@id AND p.tenant_id=@t ${projectScope(req)}`, { id: req.params.id, t: req.tenantId });
  if (!p) throw notFound();
  p.landowners = await db.query(`SELECT pl.landowner_id, pl.ownership_share, l.name, l.mobile, l.address FROM project_landowners pl JOIN landowners l ON l.id=pl.landowner_id WHERE pl.project_id=@p`, { p: p.id });
  p.layouts = await db.query(`SELECT l.*, (SELECT COUNT(*) FROM plots x WHERE x.layout_id=l.id) AS plots_count FROM layouts l WHERE l.project_id=@p ORDER BY l.layout_code`, { p: p.id });
  p.plot_summary = await db.query('SELECT status, COUNT(*) AS count, SUM(area_sqft) AS area FROM plots WHERE project_id=@p GROUP BY status', { p: p.id });
  p.area = await projectArea(db, p.id);
  p.finance = await db.one(`SELECT
    (SELECT COALESCE(SUM(final_amount),0) FROM bookings WHERE project_id=@p AND status<>'CANCELLED') AS booking_value,
    (SELECT COALESCE(SUM(ra.allocated_amount),0) FROM receipt_allocations ra JOIN receipts r ON r.id=ra.receipt_id JOIN bookings b ON b.id=ra.booking_id WHERE b.project_id=@p AND r.status='POSTED') AS collected,
    (SELECT COALESCE(SUM(amount),0) FROM expenses WHERE project_id=@p AND status='APPROVED') AS expenses`, { p: p.id });
  res.json(p);
}));

r.put('/projects/:id', requirePerm('projects.edit'), ah(async (req, res) => {
  const b = parse(projectUpdateSchema, req.body);
  assertLayoutPlanFits(b);
  const before = await db.one('SELECT * FROM projects WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
  if (!before) throw notFound();
  b.project_code = before.project_code; // read-only after creation
  await assertProjectCoversLayouts(db, before.id, b);
  const pc = await pCols();
  await withTx(async tx => {
    await tx.exec(`UPDATE projects SET project_code=@c,name=@n,project_type=@pt,location=@l,village=@v,town=@tw,district=@d,state=@st,survey_numbers=@sn,
      total_area=@ta,area_unit=@au,commencement_date=@cd,approval_authority=@aa,approval_number=@an,approval_date=@ad,rera_number=@rn,rera_date=@rd,
      description=@de,status=@s,${pc.set},updated_at=SYSUTCDATETIME(),updated_by=@u WHERE id=@id AND tenant_id=@t`, { ...pParams(b), id: before.id, t: req.tenantId, u: req.user.id });
    await saveLandowners(tx, req, before.id, b.landowners);
  });
  await audit(req, 'UPDATE', 'project', before.id, before, b);
  res.json({ ok: true });
}));

// DELETE /projects/:id - archive (never hard delete)
r.delete('/projects/:id', requirePerm('projects.cancel', 'projects.admin'), ah(async (req, res) => {
  const p = await db.one('SELECT * FROM projects WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
  if (!p) throw notFound();
  const active = await db.one("SELECT COUNT(*) AS n FROM bookings WHERE project_id=@p AND status NOT IN ('CANCELLED','REGISTERED')", { p: p.id });
  if (active.n) throw unprocessable('Project has active bookings and cannot be archived');
  await db.exec("UPDATE projects SET is_archived=1, status=CASE WHEN status IN ('COMPLETED','CLOSED') THEN status ELSE 'CLOSED' END, updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id",
    { id: p.id, u: req.user.id });
  await audit(req, 'ARCHIVE', 'project', p.id, p, null);
  res.json({ ok: true });
}));
r.post('/projects/:id/restore', requirePerm('projects.admin'), ah(async (req, res) => {
  await db.exec('UPDATE projects SET is_archived=0 WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
  await audit(req, 'RESTORE', 'project', req.params.id);
  res.json({ ok: true });
}));

r.get('/projects/:id/layouts', requirePerm('layouts.view'), ah(async (req, res) => {
  res.json(await db.query(`SELECT l.*, (SELECT COUNT(*) FROM plots x WHERE x.layout_id=l.id) AS plots_count FROM layouts l WHERE l.project_id=@p AND l.tenant_id=@t ORDER BY l.layout_code`,
    { p: req.params.id, t: req.tenantId }));
}));

// ======================= Layouts =======================
// Decorations on the project's site plan (park, drainage, street lights, entrance arch, road width), set on the layout screen
// and saved with the layout onto its project (projects.site_features). Left out = unchanged.
const frac = z.coerce.number().min(0).max(1);
const optNum = (min, max) => z.preprocess(v => (v === '' || v === undefined ? null : v), z.coerce.number().min(min).max(max).nullable()).optional();
const siteFeatures = z.preprocess(v => {
  if (v === '' || v === null) return null;
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { return v; } }
  return v;
}, z.object({
  roadWidthFt: optNum(5.9, 200), // 1.8 m up to 60.96 m on the form
  // blank size = the default (30 × 25 ft); no x / z = over the main entrance, else where it was dropped (dir: spans west–east 'h' or north–south 'v')
  arch: z.object({ widthFt: optNum(5, 300), heightFt: optNum(5, 150), x: frac.nullable().optional(), z: frac.nullable().optional(), dir: z.enum(['h', 'v']).optional() }).nullable().optional(),
  items: z.array(z.object({
    id: z.string().max(40), type: z.enum(['park', 'drain', 'light']), x: frac, z: frac,
    area: optNum(0.01, 1e8), unit: z.enum(['SQFT', 'CENT']).optional(),
    lenFt: optNum(1, 100000), dir: z.enum(['h', 'v']).optional(),
    auto: z.boolean().optional(), // laid along all roads: laid again when the layouts are split another way
  })).max(1000).default([]),
  along: z.string().max(40).nullable().optional(), // the roads the auto items were laid along
}).nullable()).optional();
const saveSiteFeatures = (tx, b, tenantId) => (b.site_features === undefined ? null
  : tx.exec('UPDATE projects SET site_features=@sf, updated_at=SYSUTCDATETIME() WHERE id=@p AND tenant_id=@t',
    { sf: b.site_features ? JSON.stringify(b.site_features) : null, p: b.project_id, t: tenantId }));
const layoutSchema = z.object({
  project_id: zs.reqUuid(), layout_code: zs.reqStr(30), name: zs.reqStr(200), total_area: zs.nonNeg(), saleable_area: zs.nonNeg(),
  road_area: zs.nonNeg(), park_area: zs.nonNeg(), common_area: zs.nonNeg(), area_unit: zs.str(20), remarks: zs.str(1000),
  facing: optEnum(['N', 'E', 'S', 'W']), road_sides: zs.str(20),
  layouts_count: z.preprocess(v => (v === '' || v === undefined ? null : v), z.coerce.number().int().min(1).max(50).nullable()).optional(),
  site_features: siteFeatures,
  // each part's split, facing and road sides as chosen under the plan, kept in layouts.plot_plan.access. Left out = unchanged.
  layout_access: z.array(z.object({ dir: optEnum(['horizontal', 'vertical']), facing: optEnum(['N', 'E', 'S', 'W']),
    roads: z.string().max(20).nullable().optional().transform(v => (v === null || v === undefined ? null : roadSides(v) || '')) })).max(50).optional(),
});
// Create: the code may be left blank and is then generated (see nextLayoutCode).
const layoutCreateSchema = layoutSchema.extend({ layout_code: zs.str(30) });

/** Next free layout code for a project: <PROJECTCODE>-L01, -L02, … (just L01… if the project code is too long). */
async function nextLayoutCode(runner, projectId) {
  const p = await runner.one('SELECT project_code FROM projects WHERE id=@p', { p: projectId });
  const rows = await runner.query('SELECT layout_code FROM layouts WHERE project_id=@p', { p: projectId });
  const taken = new Set(rows.map(r => String(r.layout_code).toUpperCase()));
  const base = String(p?.project_code || '').trim().toUpperCase();
  const prefix = base && base.length <= 25 ? `${base}-L` : 'L';
  const esc = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${esc}(\\d+)$`);
  let n = rows.reduce((mx, r) => { const m = re.exec(String(r.layout_code).toUpperCase()); return m ? Math.max(mx, Number(m[1])) : mx; }, 0) + 1;
  let code;
  do { code = `${prefix}${String(n++).padStart(2, '0')}`; } while (taken.has(code));
  return code;
}

const lParams = b => ({ p: b.project_id, c: b.layout_code, n: b.name, ta: b.total_area, sa: b.saleable_area, ra: b.road_area, pa: b.park_area, ca: b.common_area, au: b.area_unit || 'SQFT', rm: b.remarks, fc: b.facing || null, rs: roadSides(b.road_sides), lc: b.layouts_count > 1 ? b.layouts_count : null });

r.get('/layouts', requirePerm('layouts.view'), ah(async (req, res) => {
  const w = new Where('l.tenant_id=@t', { t: req.tenantId }).add('l.project_id=?', req.query.project_id).add('l.status=?', req.query.status)
    .add('(l.name LIKE ? OR l.layout_code LIKE ?)', req.query.q ? `%${req.query.q}%` : null);
  const out = await paginate(db, {
    select: `l.*, p.name AS project_name, p.project_code, (SELECT COUNT(*) FROM plots x WHERE x.layout_id=l.id) AS plots_count,
      (SELECT COUNT(*) FROM plots x WHERE x.layout_id=l.id AND x.status='AVAILABLE') AS available_count,
      (SELECT MAX(version_no) FROM layout_versions v WHERE v.layout_id=l.id) AS latest_version`,
    from: `FROM layouts l JOIN projects p ON p.id=l.project_id ${w.sql} ${projectScope(req)}`, params: w.params, q: req.query, all: req.query.all === '1',
    order: sortClause(req.query, { name: 'l.name', code: 'l.layout_code', project: 'p.name', created: 'l.created_at' }, 'p.name, l.layout_code'),
  });
  res.json(out);
}));

r.get('/projects/:id/next-layout-code', requirePerm('layouts.create'), ah(async (req, res) => {
  if (!(await db.one('SELECT id FROM projects WHERE id=@p AND tenant_id=@t', { p: req.params.id, t: req.tenantId }))) throw notFound('Project not found');
  res.json({ code: await nextLayoutCode(db, req.params.id) });
}));

r.post('/layouts', requirePerm('layouts.create'), ah(async (req, res) => {
  const b = parse(layoutCreateSchema, req.body);
  if (!(await db.one('SELECT id FROM projects WHERE id=@p AND tenant_id=@t', { p: b.project_id, t: req.tenantId }))) throw badRequest('Project not found');
  assertLayoutParts(b);
  const row = await withTx(async tx => {
    await assertLayoutFitsProject(tx, b); // also locks the project row, so two creates cannot take the same code
    if (!b.layout_code) b.layout_code = await nextLayoutCode(tx, b.project_id);
    await saveSiteFeatures(tx, b, req.tenantId);
    return tx.one(`INSERT INTO layouts(tenant_id,project_id,layout_code,name,total_area,saleable_area,road_area,park_area,common_area,area_unit,remarks,facing,road_sides,layouts_count,plot_plan,created_by)
      OUTPUT inserted.* VALUES (@t,@p,@c,@n,@ta,@sa,@ra,@pa,@ca,@au,@rm,@fc,@rs,@lc,@pp,@u)`, { ...lParams(b), pp: withAccess(null, b.layout_access), t: req.tenantId, u: req.user.id });
  });
  await audit(req, 'CREATE', 'layout', row.id, null, b);
  res.status(201).json(row);
}));

async function getLayout(req, id) {
  const l = await db.one(`SELECT l.*, p.name AS project_name, p.project_code FROM layouts l JOIN projects p ON p.id=l.project_id WHERE l.id=@id AND l.tenant_id=@t`, { id, t: req.tenantId });
  if (!l) throw notFound('Layout not found');
  return l;
}

r.get('/layouts/:id', requirePerm('layouts.view'), ah(async (req, res) => {
  const l = await getLayout(req, req.params.id);
  l.versions = await db.query(`SELECT v.*, f.filename, f.mime_type, u.name AS created_by_name,
    (SELECT COUNT(*) FROM plot_boundaries b WHERE b.layout_version_id=v.id) AS mapped_count
    FROM layout_versions v JOIN files f ON f.id=v.file_id LEFT JOIN users u ON u.id=v.created_by WHERE v.layout_id=@l ORDER BY v.version_no DESC`, { l: l.id });
  l.plot_summary = await db.query('SELECT status, COUNT(*) AS count FROM plots WHERE layout_id=@l GROUP BY status', { l: l.id });
  l.area = await layoutArea(db, l.id);
  l.project_area = await projectArea(db, l.project_id, { excludeLayoutId: l.id }); // what the rest of the project leaves for this layout
  res.json(l);
}));

r.put('/layouts/:id', requirePerm('layouts.edit'), ah(async (req, res) => {
  const b = parse(layoutSchema, req.body);
  const before = await getLayout(req, req.params.id);
  if (before.project_id.toLowerCase() !== b.project_id.toLowerCase()) {
    const plots = await db.one('SELECT COUNT(*) AS n FROM plots WHERE layout_id=@l', { l: before.id });
    if (plots.n) throw unprocessable('Cannot move a layout that already has plots to another project');
    if (!(await db.one('SELECT id FROM projects WHERE id=@p AND tenant_id=@t', { p: b.project_id, t: req.tenantId }))) throw badRequest('Project not found');
  }
  assertLayoutParts(b);
  const count = b.layouts_count > 1 ? b.layouts_count : 1;
  await withTx(async tx => {
    // fewer parts: none that goes may still have plots (their numbers are only unique within a part)
    if (count < (before.layouts_count || 1)) {
      const { n } = await tx.one('SELECT MAX(COALESCE(layout_part,1)) AS n FROM plots WHERE layout_id=@l', { l: before.id });
      if (n > count) throw unprocessable(`No. of layouts cannot be reduced to ${count}: plots are already saved in no. ${n} of the ${before.layouts_count} it is split into.`);
    }
    await assertLayoutFitsProject(tx, b, before.id);
    await assertSaleableCoversPlots(tx, before.id, b);
    await saveSiteFeatures(tx, b, req.tenantId);
    const now = await tx.one('SELECT plot_plan FROM layouts WITH (UPDLOCK, ROWLOCK) WHERE id=@l', { l: before.id });
    await tx.exec(`UPDATE layouts SET project_id=@p, layout_code=@c, name=@n, total_area=@ta, saleable_area=@sa, road_area=@ra, park_area=@pa, common_area=@ca,
      area_unit=@au, remarks=@rm, facing=@fc, road_sides=@rs, layouts_count=@lc, plot_plan=@pp, updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id AND tenant_id=@t`, { ...lParams(b), pp: b.layout_access === undefined ? now?.plot_plan ?? null : withAccess(now?.plot_plan, b.layout_access), id: before.id, t: req.tenantId, u: req.user.id });
  });
  await audit(req, 'UPDATE', 'layout', before.id, before, b);
  res.json({ ok: true });
}));

r.post('/layouts/:id/archive', requirePerm('layouts.admin', 'layouts.cancel'), ah(async (req, res) => {
  const l = await getLayout(req, req.params.id);
  await db.exec("UPDATE layouts SET status='ARCHIVED', updated_at=SYSUTCDATETIME() WHERE id=@id", { id: l.id });
  await audit(req, 'ARCHIVE', 'layout', l.id, l, null);
  res.json({ ok: true });
}));

// POST /layouts/:id/upload  (and /versions) - register a new drawing version.
// The original upload (PDF/JPG/PNG) is preserved; for PDFs the browser renders the chosen page to PNG and uploads it as render_file_id.
const versionSchema = z.object({
  file_id: zs.reqUuid(), render_file_id: zs.uuid(), pdf_page: z.coerce.number().int().min(1).optional(),
  image_width: z.coerce.number().int().positive(), image_height: z.coerce.number().int().positive(),
  remarks: zs.str(500), copy_mappings_from: zs.uuid(),
});
async function createVersion(req, res) {
  const b = parse(versionSchema, req.body);
  const l = await getLayout(req, req.params.id);
  const f = await db.one("SELECT * FROM files WHERE id=@f AND tenant_id=@t AND status='COMPLETE'", { f: b.file_id, t: req.tenantId });
  if (!f) throw badRequest('Uploaded drawing not found');
  if (!['application/pdf', 'image/png', 'image/jpeg'].includes(f.mime_type)) throw badRequest('Layout plan must be a PDF, JPG or PNG');
  if (f.mime_type === 'application/pdf') {
    if (!b.render_file_id) throw badRequest('A rendered page image is required for PDF layouts');
    const rf = await db.one("SELECT mime_type FROM files WHERE id=@f AND tenant_id=@t AND status='COMPLETE'", { f: b.render_file_id, t: req.tenantId });
    if (!rf || !rf.mime_type.startsWith('image/')) throw badRequest('Rendered page image not found');
  }
  const v = await withTx(async tx => {
    const n = await tx.one('SELECT COALESCE(MAX(version_no),0)+1 AS n FROM layout_versions WITH (UPDLOCK, HOLDLOCK) WHERE layout_id=@l', { l: l.id });
    const row = await tx.one(`INSERT INTO layout_versions(tenant_id,layout_id,version_no,file_id,render_file_id,pdf_page,image_width,image_height,status,remarks,created_by)
      OUTPUT inserted.* VALUES (@t,@l,@n,@f,@rf,@pg,@w,@h,'DRAFT',@rm,@u)`,
    { t: req.tenantId, l: l.id, n: n.n, f: f.id, rf: b.render_file_id, pg: b.pdf_page || null, w: b.image_width, h: b.image_height, rm: b.remarks, u: req.user.id });
    if (b.copy_mappings_from) {
      const src = await tx.one('SELECT id FROM layout_versions WHERE id=@v AND layout_id=@l', { v: b.copy_mappings_from, l: l.id });
      if (!src) throw badRequest('Source version not found');
      await tx.exec(`INSERT INTO plot_boundaries(tenant_id,plot_id,layout_version_id,polygon_json,created_by)
        SELECT tenant_id, plot_id, @nv, polygon_json, @u FROM plot_boundaries WHERE layout_version_id=@sv`, { nv: row.id, sv: src.id, u: req.user.id });
    }
    return row;
  });
  await audit(req, 'UPLOAD_VERSION', 'layout', l.id, null, { version_no: v.version_no, file: f.filename });
  res.status(201).json(v);
}
r.post('/layouts/:id/upload', requirePerm('layouts.edit', 'layouts.create'), ah(createVersion));
r.post('/layouts/:id/versions', requirePerm('layouts.edit', 'layouts.create'), ah(createVersion));

async function pickVersion(req, l) {
  const vid = req.query.version_id || req.body?.version_id || l.current_version_id;
  let v = vid ? await db.one('SELECT * FROM layout_versions WHERE id=@v AND layout_id=@l', { v: vid, l: l.id }) : null;
  if (!v) v = await db.one('SELECT TOP 1 * FROM layout_versions WHERE layout_id=@l ORDER BY version_no DESC', { l: l.id });
  return v;
}

// GET /layouts/:id/map - drawing + mapped plot regions with live status
r.get('/layouts/:id/map', requirePerm('layouts.view', 'plots.view'), ah(async (req, res) => {
  const l = await getLayout(req, req.params.id);
  const v = await pickVersion(req, l);
  const plots = await db.query(`SELECT p.id, p.site_number, pln.plot_label, p.area_sqft, p.length_ft, p.width_ft, p.facing, p.road_width_ft, p.plot_type, p.standard_rate, p.special_rate, p.status, ${saleStatusSql('p')} AS sale_status,
      (SELECT TOP 1 c.name FROM booking_plots bp JOIN bookings b ON b.id=bp.booking_id JOIN customers c ON c.id=b.customer_id WHERE bp.plot_id=p.id AND bp.is_active=1) AS customer_name,
      (SELECT TOP 1 h.hold_expiry FROM plot_holds h WHERE h.plot_id=p.id AND h.status='ACTIVE') AS hold_expiry
    FROM plots p ${plotLabel('p')} WHERE p.layout_id=@l ORDER BY COALESCE(p.layout_part,1), TRY_CAST(p.site_number AS INT), p.site_number`, { l: l.id });
  if (!v) return res.json({ layout: l, version: null, regions: [], plots, unmapped: plots.map(p => p.id) });
  const regions = await db.query('SELECT plot_id, polygon_json FROM plot_boundaries WHERE layout_version_id=@v', { v: v.id });
  const imageFile = v.render_file_id || v.file_id;
  const mapped = new Set(regions.map(x => x.plot_id.toLowerCase()));
  res.json({
    layout: l, version: { ...v, image_url: signedDownloadUrl(imageFile, 3600), source_url: signedDownloadUrl(v.file_id, 3600) },
    regions: regions.map(x => ({ plot_id: x.plot_id, polygon: JSON.parse(x.polygon_json) })),
    plots, unmapped: plots.filter(p => !mapped.has(p.id.toLowerCase())).map(p => p.id),
  });
}));

function segIntersect(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}
export function polygonProblem(poly) {
  if (!Array.isArray(poly) || poly.length < 3) return 'needs at least 3 points';
  if (poly.length > 200) return 'has too many points';
  for (const pt of poly) if (!Array.isArray(pt) || pt.length !== 2 || pt.some(v => typeof v !== 'number' || v < 0 || v > 1)) return 'has coordinates outside the drawing';
  let area = 0;
  for (let i = 0; i < poly.length; i++) { const [x1, y1] = poly[i]; const [x2, y2] = poly[(i + 1) % poly.length]; area += x1 * y2 - x2 * y1; }
  if (Math.abs(area) / 2 < 1e-7) return 'has zero area';
  const n = poly.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (segIntersect(poly[i], poly[(i + 1) % n], poly[j], poly[(j + 1) % n])) return 'edges cross each other';
  }
  return null;
}

// POST /layouts/:id/map - save normalised polygons (0..1 of original image dimensions)
r.post('/layouts/:id/map', requirePerm('layouts.edit'), ah(async (req, res) => {
  const b = parse(z.object({ version_id: zs.reqUuid(), mappings: z.array(z.object({ plot_id: zs.reqUuid(), polygon: z.array(z.array(z.number())) })) }), req.body);
  const l = await getLayout(req, req.params.id);
  const v = await db.one('SELECT * FROM layout_versions WHERE id=@v AND layout_id=@l', { v: b.version_id, l: l.id });
  if (!v) throw badRequest('Layout version not found');
  if (v.status !== 'DRAFT') throw unprocessable('Published versions are locked. Upload a new version to change the mapping.');
  const plotIds = new Set((await db.query('SELECT id FROM plots WHERE layout_id=@l', { l: l.id })).map(p => p.id.toLowerCase()));
  const seen = new Set(); const errors = [];
  for (const m of b.mappings) {
    const pid = m.plot_id.toLowerCase();
    if (!plotIds.has(pid)) errors.push({ plot_id: m.plot_id, message: 'Plot does not belong to this layout' });
    if (seen.has(pid)) errors.push({ plot_id: m.plot_id, message: 'Plot is mapped more than once' });
    seen.add(pid);
    const prob = polygonProblem(m.polygon);
    if (prob) errors.push({ plot_id: m.plot_id, message: `Polygon ${prob}` });
  }
  if (errors.length) throw badRequest('Mapping validation failed', errors);
  await withTx(async tx => {
    await tx.exec('DELETE FROM plot_boundaries WHERE layout_version_id=@v', { v: v.id });
    for (const m of b.mappings) {
      await tx.exec('INSERT INTO plot_boundaries(tenant_id,plot_id,layout_version_id,polygon_json,created_by) VALUES (@t,@p,@v,@j,@u)',
        { t: req.tenantId, p: m.plot_id, v: v.id, j: JSON.stringify(m.polygon.map(([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6])), u: req.user.id });
    }
  });
  await audit(req, 'SAVE_MAPPING', 'layout', l.id, null, { version_no: v.version_no, regions: b.mappings.length });
  res.json({ ok: true, mapped: b.mappings.length, unmapped: plotIds.size - seen.size });
}));

// POST /layouts/:id/publish - validate then publish version
r.post('/layouts/:id/publish', requirePerm('layouts.approve', 'layouts.admin'), ah(async (req, res) => {
  const b = parse(z.object({ version_id: zs.reqUuid(), allow_unmapped: zs.bool() }), req.body);
  const l = await getLayout(req, req.params.id);
  const v = await db.one('SELECT * FROM layout_versions WHERE id=@v AND layout_id=@l', { v: b.version_id, l: l.id });
  if (!v) throw badRequest('Layout version not found');
  const plots = await db.query(`SELECT p.id, pln.plot_label FROM plots p ${plotLabel('p')} WHERE p.layout_id=@l`, { l: l.id });
  if (!plots.length) throw unprocessable('Create plot records before publishing the layout');
  const regions = await db.query('SELECT plot_id, polygon_json FROM plot_boundaries WHERE layout_version_id=@v', { v: v.id });
  const mapped = new Set(regions.map(x => x.plot_id.toLowerCase()));
  const unmapped = plots.filter(p => !mapped.has(p.id.toLowerCase())).map(p => p.plot_label);
  const invalid = regions.filter(x => polygonProblem(JSON.parse(x.polygon_json))).map(x => x.plot_id);
  if (invalid.length) throw unprocessable('Some mapped regions have invalid geometry', invalid);
  if (unmapped.length && !b.allow_unmapped) throw unprocessable(`${unmapped.length} plot(s) are not mapped: ${unmapped.slice(0, 20).join(', ')}${unmapped.length > 20 ? '...' : ''}`, { unmapped });
  await withTx(async tx => {
    await tx.exec("UPDATE layout_versions SET status='SUPERSEDED' WHERE layout_id=@l AND status='PUBLISHED' AND id<>@v", { l: l.id, v: v.id });
    await tx.exec("UPDATE layout_versions SET status='PUBLISHED' WHERE id=@v", { v: v.id });
    await tx.exec("UPDATE layouts SET status='PUBLISHED', current_version_id=@v, published_at=SYSUTCDATETIME(), updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@l", { v: v.id, l: l.id, u: req.user.id });
  });
  await audit(req, 'PUBLISH', 'layout', l.id, { status: l.status }, { version_no: v.version_no, unmapped: unmapped.length });
  res.json({ ok: true, unmapped });
}));

export default r;
