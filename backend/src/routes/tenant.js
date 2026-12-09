import { Router } from 'express';
import { db } from '../db.js';
import { ah, badRequest, notFound } from '../utils/errors.js';
import { parse, z, zs } from '../utils/validate.js';
import { requirePerm, requireTenant } from '../middleware/auth.js';
import { audit } from '../utils/audit.js';
import { DEFAULT_SETTINGS } from '../permissions.js';

const r = Router();
r.use(requireTenant);

r.get('/tenant/profile', ah(async (req, res) => {
  res.json(await db.one(`SELECT id, company_name, contact_person, email, mobile, address, city, state, pincode, gstin, logo_file_id,
    timezone, currency, fy_start_month, status, created_at FROM tenants WHERE id=@t`, { t: req.tenantId }));
}));

r.put('/tenant/profile', requirePerm('settings.edit'), ah(async (req, res) => {
  const b = parse(z.object({
    company_name: zs.reqStr(200), contact_person: zs.str(150), email: z.string().email(), mobile: zs.optMobile(),
    address: zs.str(500), city: zs.str(100), state: zs.str(100), pincode: zs.str(10), gstin: zs.str(20),
    logo_file_id: zs.uuid(), timezone: zs.str(60), fy_start_month: z.coerce.number().int().min(1).max(12).optional(),
  }), req.body);
  const before = await db.one('SELECT * FROM tenants WHERE id=@t', { t: req.tenantId });
  if (b.logo_file_id) {
    const f = await db.one('SELECT id FROM files WHERE id=@f AND tenant_id=@t', { f: b.logo_file_id, t: req.tenantId });
    if (!f) throw badRequest('Logo file not found');
  }
  await db.exec(`UPDATE tenants SET company_name=@cn, contact_person=@cp, email=@e, mobile=@m, address=@a, city=@c, state=@s, pincode=@p,
    gstin=@g, logo_file_id=@l, timezone=COALESCE(@tz, timezone), fy_start_month=COALESCE(@fy, fy_start_month), updated_at=SYSUTCDATETIME() WHERE id=@t`,
  { cn: b.company_name, cp: b.contact_person, e: b.email, m: b.mobile, a: b.address, c: b.city, s: b.state, p: b.pincode, g: b.gstin,
    l: b.logo_file_id, tz: b.timezone, fy: b.fy_start_month, t: req.tenantId });
  await audit(req, 'UPDATE', 'tenant', req.tenantId, before, b);
  res.json({ ok: true });
}));

r.get('/tenant/settings', ah(async (req, res) => {
  const rows = await db.query('SELECT setting_key, setting_value FROM tenant_settings WHERE tenant_id=@t', { t: req.tenantId });
  res.json({ ...DEFAULT_SETTINGS, ...Object.fromEntries(rows.map(x => [x.setting_key, x.setting_value])) });
}));

r.put('/tenant/settings', requirePerm('settings.edit'), ah(async (req, res) => {
  const b = parse(z.record(z.string().regex(/^[a-z_A-Z0-9]{1,100}$/), z.union([z.string().max(500), z.number(), z.boolean()])), req.body);
  const allowed = new Set(Object.keys(DEFAULT_SETTINGS));
  for (const [k, v] of Object.entries(b)) {
    if (!allowed.has(k)) throw badRequest(`Unknown setting ${k}`);
    if (k === 'hold_duration_hours' && !(Number(v) > 0 && Number(v) <= 720)) throw badRequest('Hold duration must be between 1 and 720 hours');
    await db.exec(`MERGE tenant_settings AS t USING (SELECT @t AS tenant_id, @k AS setting_key) s
      ON t.tenant_id=s.tenant_id AND t.setting_key=s.setting_key
      WHEN MATCHED THEN UPDATE SET setting_value=@v WHEN NOT MATCHED THEN INSERT(tenant_id,setting_key,setting_value) VALUES (@t,@k,@v);`,
    { t: req.tenantId, k, v: String(v) });
  }
  await audit(req, 'UPDATE', 'tenant_settings', req.tenantId, null, b);
  res.json({ ok: true });
}));

// ----- Simple masters: lead sources, expense categories, document categories, landowners -----
const MASTERS = {
  'lead-sources': { table: 'lead_sources', col: 'source_name', perm: 'enquiries' },
  'expense-categories': { table: 'expense_categories', col: 'category_name', perm: 'expenses' },
};
for (const [path, m] of Object.entries(MASTERS)) {
  r.get(`/masters/${path}`, ah(async (req, res) => {
    res.json(await db.query(`SELECT id, ${m.col} AS name, is_active FROM ${m.table} WHERE tenant_id=@t ORDER BY ${m.col}`, { t: req.tenantId }));
  }));
  r.post(`/masters/${path}`, requirePerm('settings.edit', `${m.perm}.admin`), ah(async (req, res) => {
    const b = parse(z.object({ name: zs.reqStr(100) }), req.body);
    const row = await db.one(`INSERT INTO ${m.table}(tenant_id, ${m.col}) OUTPUT inserted.id VALUES (@t,@n)`, { t: req.tenantId, n: b.name });
    res.status(201).json(row);
  }));
  r.put(`/masters/${path}/:id`, requirePerm('settings.edit', `${m.perm}.admin`), ah(async (req, res) => {
    const b = parse(z.object({ name: zs.reqStr(100), is_active: zs.bool() }), req.body);
    const n = await db.exec(`UPDATE ${m.table} SET ${m.col}=@n, is_active=COALESCE(@a, is_active) WHERE id=@id AND tenant_id=@t`,
      { n: b.name, a: b.is_active ?? null, id: req.params.id, t: req.tenantId });
    if (!n[0]) throw notFound();
    res.json({ ok: true });
  }));
}

r.get('/masters/document-categories', ah(async (req, res) => {
  res.json(await db.query('SELECT id, entity_type, category_name, is_required FROM document_categories WHERE tenant_id=@t ORDER BY entity_type, category_name', { t: req.tenantId }));
}));
r.post('/masters/document-categories', requirePerm('settings.edit'), ah(async (req, res) => {
  const b = parse(z.object({ entity_type: zs.reqStr(40), category_name: zs.reqStr(100), is_required: zs.bool() }), req.body);
  res.status(201).json(await db.one(`INSERT INTO document_categories(tenant_id, entity_type, category_name, is_required) OUTPUT inserted.id VALUES (@t,@e,@c,@r)`,
    { t: req.tenantId, e: b.entity_type.toUpperCase(), c: b.category_name, r: !!b.is_required }));
}));
r.put('/masters/document-categories/:id', requirePerm('settings.edit'), ah(async (req, res) => {
  const b = parse(z.object({ category_name: zs.reqStr(100), is_required: zs.bool() }), req.body);
  await db.exec('UPDATE document_categories SET category_name=@c, is_required=@r WHERE id=@id AND tenant_id=@t', { c: b.category_name, r: !!b.is_required, id: req.params.id, t: req.tenantId });
  res.json({ ok: true });
}));

const landownerSchema = z.object({ name: zs.reqStr(150), mobile: zs.optMobile(), address: zs.str(500), pan: zs.pan() });
r.get('/landowners', requirePerm('projects.view'), ah(async (req, res) => {
  res.json(await db.query('SELECT * FROM landowners WHERE tenant_id=@t ORDER BY name', { t: req.tenantId }));
}));
r.post('/landowners', requirePerm('projects.create', 'projects.edit'), ah(async (req, res) => {
  const b = parse(landownerSchema, req.body);
  const row = await db.one('INSERT INTO landowners(tenant_id,name,mobile,address,pan,created_by) OUTPUT inserted.* VALUES (@t,@n,@m,@a,@p,@u)',
    { t: req.tenantId, n: b.name, m: b.mobile, a: b.address, p: b.pan, u: req.user.id });
  res.status(201).json(row);
}));
r.put('/landowners/:id', requirePerm('projects.edit'), ah(async (req, res) => {
  const b = parse(landownerSchema, req.body);
  const n = await db.exec('UPDATE landowners SET name=@n, mobile=@m, address=@a, pan=@p WHERE id=@id AND tenant_id=@t',
    { n: b.name, m: b.mobile, a: b.address, p: b.pan, id: req.params.id, t: req.tenantId });
  if (!n[0]) throw notFound();
  res.json({ ok: true });
}));

export default r;
