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

const r = Router();
r.use(requireTenant);

const PROJECT_STATUS = ['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CLOSED'];
const projectSchema = z.object({
  project_code: zs.reqStr(30), name: zs.reqStr(200), project_type: zs.str(50), location: zs.str(300), village: zs.str(100), town: zs.str(100),
  district: zs.str(100), state: zs.str(100), survey_numbers: zs.str(500), total_area: zs.nonNeg(), area_unit: zs.str(20),
  commencement_date: zs.date(), approval_authority: zs.str(150), approval_number: zs.str(100), approval_date: zs.date(),
  rera_number: zs.str(100), rera_date: zs.date(), description: zs.str(1000), status: z.enum(PROJECT_STATUS).default('PLANNING'),
  landowners: z.array(z.object({ landowner_id: zs.reqUuid(), ownership_share: zs.nonNeg() })).optional(),
});
const pParams = b => ({ c: b.project_code, n: b.name, pt: b.project_type, l: b.location, v: b.village, tw: b.town, d: b.district, st: b.state,
  sn: b.survey_numbers, ta: b.total_area, au: b.area_unit || 'ACRE', cd: b.commencement_date, aa: b.approval_authority, an: b.approval_number,
  ad: b.approval_date, rn: b.rera_number, rd: b.rera_date, de: b.description, s: b.status });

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
  const b = parse(projectSchema, req.body);
  await checkLimit(req, 'projects');
  const row = await withTx(async tx => {
    const p = await tx.one(`INSERT INTO projects(tenant_id,project_code,name,project_type,location,village,town,district,state,survey_numbers,total_area,area_unit,
      commencement_date,approval_authority,approval_number,approval_date,rera_number,rera_date,description,status,created_by) OUTPUT inserted.*
      VALUES (@t,@c,@n,@pt,@l,@v,@tw,@d,@st,@sn,@ta,@au,@cd,@aa,@an,@ad,@rn,@rd,@de,@s,@u)`, { ...pParams(b), t: req.tenantId, u: req.user.id });
    await saveLandowners(tx, req, p.id, b.landowners);
    return p;
  });
  await audit(req, 'CREATE', 'project', row.id, null, b);
  res.status(201).json(row);
}));

r.get('/projects/:id', requirePerm('projects.view'), ah(async (req, res) => {
  const p = await db.one(`SELECT * FROM projects p WHERE p.id=@id AND p.tenant_id=@t ${projectScope(req)}`, { id: req.params.id, t: req.tenantId });
  if (!p) throw notFound();
  p.landowners = await db.query(`SELECT pl.landowner_id, pl.ownership_share, l.name, l.mobile, l.address FROM project_landowners pl JOIN landowners l ON l.id=pl.landowner_id WHERE pl.project_id=@p`, { p: p.id });
  p.layouts = await db.query(`SELECT l.*, (SELECT COUNT(*) FROM plots x WHERE x.layout_id=l.id) AS plots_count FROM layouts l WHERE l.project_id=@p ORDER BY l.layout_code`, { p: p.id });
  p.plot_summary = await db.query('SELECT status, COUNT(*) AS count, SUM(area_sqft) AS area FROM plots WHERE project_id=@p GROUP BY status', { p: p.id });
  p.finance = await db.one(`SELECT
    (SELECT COALESCE(SUM(final_amount),0) FROM bookings WHERE project_id=@p AND status<>'CANCELLED') AS booking_value,
    (SELECT COALESCE(SUM(ra.allocated_amount),0) FROM receipt_allocations ra JOIN receipts r ON r.id=ra.receipt_id JOIN bookings b ON b.id=ra.booking_id WHERE b.project_id=@p AND r.status='POSTED') AS collected,
    (SELECT COALESCE(SUM(amount),0) FROM expenses WHERE project_id=@p AND status='APPROVED') AS expenses`, { p: p.id });
  res.json(p);
}));

r.put('/projects/:id', requirePerm('projects.edit'), ah(async (req, res) => {
  const b = parse(projectSchema, req.body);
  const before = await db.one('SELECT * FROM projects WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
  if (!before) throw notFound();
  await withTx(async tx => {
    await tx.exec(`UPDATE projects SET project_code=@c,name=@n,project_type=@pt,location=@l,village=@v,town=@tw,district=@d,state=@st,survey_numbers=@sn,
      total_area=@ta,area_unit=@au,commencement_date=@cd,approval_authority=@aa,approval_number=@an,approval_date=@ad,rera_number=@rn,rera_date=@rd,
      description=@de,status=@s,updated_at=SYSUTCDATETIME(),updated_by=@u WHERE id=@id AND tenant_id=@t`, { ...pParams(b), id: before.id, t: req.tenantId, u: req.user.id });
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
const layoutSchema = z.object({
  project_id: zs.reqUuid(), layout_code: zs.reqStr(30), name: zs.reqStr(200), total_area: zs.nonNeg(), saleable_area: zs.nonNeg(),
  road_area: zs.nonNeg(), park_area: zs.nonNeg(), common_area: zs.nonNeg(), area_unit: zs.str(20), remarks: zs.str(1000),
});
const lParams = b => ({ p: b.project_id, c: b.layout_code, n: b.name, ta: b.total_area, sa: b.saleable_area, ra: b.road_area, pa: b.park_area, ca: b.common_area, au: b.area_unit || 'SQFT', rm: b.remarks });

r.get('/layouts', requirePerm('layouts.view'), ah(async (req, res) => {
  const w = new Where('l.tenant_id=@t', { t: req.tenantId }).add('l.project_id=?', req.query.project_id).add('l.status=?', req.query.status)
    .add('(l.name LIKE ? OR l.layout_code LIKE ?)', req.query.q ? `%${req.query.q}%` : null);
  const out = await paginate(db, {
    select: `l.*, p.name AS project_name, p.project_code, (SELECT COUNT(*) FROM plots x WHERE x.layout_id=l.id) AS plots_count,
      (SELECT COUNT(*) FROM plots x WHERE x.layout_id=l.id AND x.status='AVAILABLE') AS available_count,
      (SELECT MAX(version_no) FROM layout_versions v WHERE v.layout_id=l.id) AS latest_version`,
    from: `FROM layouts l JOIN projects p ON p.id=l.project_id ${w.sql} ${projectScope(req)}`, params: w.params, q: req.query, all: req.query.all === '1',
    order: sortClause(req.query, { name: 'l.name', code: 'l.layout_code', project: 'p.name' }, 'p.name, l.layout_code'),
  });
  res.json(out);
}));

r.post('/layouts', requirePerm('layouts.create'), ah(async (req, res) => {
  const b = parse(layoutSchema, req.body);
  if (!(await db.one('SELECT id FROM projects WHERE id=@p AND tenant_id=@t', { p: b.project_id, t: req.tenantId }))) throw badRequest('Project not found');
  const row = await db.one(`INSERT INTO layouts(tenant_id,project_id,layout_code,name,total_area,saleable_area,road_area,park_area,common_area,area_unit,remarks,created_by)
    OUTPUT inserted.* VALUES (@t,@p,@c,@n,@ta,@sa,@ra,@pa,@ca,@au,@rm,@u)`, { ...lParams(b), t: req.tenantId, u: req.user.id });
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
  await db.exec(`UPDATE layouts SET project_id=@p, layout_code=@c, name=@n, total_area=@ta, saleable_area=@sa, road_area=@ra, park_area=@pa, common_area=@ca,
    area_unit=@au, remarks=@rm, updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id AND tenant_id=@t`, { ...lParams(b), id: before.id, t: req.tenantId, u: req.user.id });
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
  const plots = await db.query(`SELECT p.id, p.site_number, p.area_sqft, p.length_ft, p.width_ft, p.facing, p.road_width_ft, p.plot_type, p.standard_rate, p.special_rate, p.status,
      (SELECT TOP 1 c.name FROM booking_plots bp JOIN bookings b ON b.id=bp.booking_id JOIN customers c ON c.id=b.customer_id WHERE bp.plot_id=p.id AND bp.is_active=1) AS customer_name,
      (SELECT TOP 1 h.hold_expiry FROM plot_holds h WHERE h.plot_id=p.id AND h.status='ACTIVE') AS hold_expiry
    FROM plots p WHERE p.layout_id=@l ORDER BY TRY_CAST(p.site_number AS INT), p.site_number`, { l: l.id });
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
  const plots = await db.query('SELECT id, site_number FROM plots WHERE layout_id=@l', { l: l.id });
  if (!plots.length) throw unprocessable('Create plot records before publishing the layout');
  const regions = await db.query('SELECT plot_id, polygon_json FROM plot_boundaries WHERE layout_version_id=@v', { v: v.id });
  const mapped = new Set(regions.map(x => x.plot_id.toLowerCase()));
  const unmapped = plots.filter(p => !mapped.has(p.id.toLowerCase())).map(p => p.site_number);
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
