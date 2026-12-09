// Protected file storage: bytes live outside the web root; the DB stores metadata + storage key.
// Upload & download use short-lived HMAC-signed URLs (spec 3.16).
import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { db } from '../db.js';
import { config } from '../config.js';
import { ah, badRequest, notFound, forbidden, conflict } from '../utils/errors.js';
import { parse, z, zs } from '../utils/validate.js';
import { requirePerm, requireTenant, can } from '../middleware/auth.js';
import { checkLimit } from '../middleware/tenant.js';
import { audit } from '../utils/audit.js';

const ALLOWED = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx' };
const MAGIC = { 'application/pdf': [0x25, 0x50, 0x44, 0x46], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/jpeg': [0xff, 0xd8, 0xff], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': [0x50, 0x4b, 0x03, 0x04] };
const ENTITY_TABLES = { PROJECT: 'projects', LAYOUT: 'layouts', PLOT: 'plots', CUSTOMER: 'customers', BOOKING: 'bookings', REGISTRATION: 'registrations', RECEIPT: 'receipts', BROKER: 'brokers', EXPENSE: 'expenses', EMPLOYEE: 'employees', REFUND: 'refunds' };
const ENTITY_PERM = { PROJECT: 'projects', LAYOUT: 'layouts', PLOT: 'plots', CUSTOMER: 'customers', BOOKING: 'bookings', REGISTRATION: 'registrations', RECEIPT: 'receipts', BROKER: 'brokers', EXPENSE: 'expenses', EMPLOYEE: 'employees', REFUND: 'refunds' };

const sign = (purpose, id, exp) => crypto.createHmac('sha256', config.fileSecret).update(`${purpose}:${id}:${exp}`).digest('base64url');
const verify = (purpose, id, exp, sig) => {
  if (!exp || Number(exp) < Date.now() / 1000) return false;
  const want = Buffer.from(sign(purpose, id, exp)); const got = Buffer.from(String(sig || ''));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
};
export const signedDownloadUrl = (fileId, ttl = 300) => {
  const exp = Math.floor(Date.now() / 1000) + ttl;
  return `/api/v1/files/${fileId}/content?exp=${exp}&sig=${sign('dl', fileId, exp)}`;
};
const absPath = key => {
  const p = path.resolve(config.storageDir, key);
  if (!p.startsWith(path.resolve(config.storageDir))) throw forbidden();
  return p;
};

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 } });

// ---- Public (signature-authorised) endpoints: mounted before auth ----
export const filePublic = Router();
filePublic.put('/files/:id/content', upload.single('file'), ah(async (req, res) => {
  const { exp, sig } = req.query;
  if (!verify('ul', req.params.id, exp, sig)) throw forbidden('Upload link is invalid or expired');
  const f = await db.one('SELECT * FROM files WHERE id=@id', { id: req.params.id });
  if (!f || f.status !== 'PENDING') throw conflict('File is not awaiting upload');
  const buf = req.file?.buffer;
  if (!buf?.length) throw badRequest('No file received');
  const magic = MAGIC[f.mime_type];
  if (magic && !magic.every((b, i) => buf[i] === b)) throw badRequest('File content does not match its declared type');
  if (buf.length > f.file_size + 1024 && f.file_size > 0) throw badRequest('File larger than declared');
  const p = absPath(f.storage_key);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, buf);
  await db.exec("UPDATE files SET status='UPLOADED', file_size=@s WHERE id=@id", { s: buf.length, id: f.id });
  res.json({ ok: true });
}));
filePublic.get('/files/:id/content', ah(async (req, res) => {
  const { exp, sig } = req.query;
  if (!verify('dl', req.params.id, exp, sig)) throw forbidden('Download link is invalid or expired');
  const f = await db.one("SELECT * FROM files WHERE id=@id AND status='COMPLETE'", { id: req.params.id });
  if (!f) throw notFound();
  const p = absPath(f.storage_key);
  if (!fs.existsSync(p)) throw notFound('File content missing');
  res.setHeader('Content-Type', f.mime_type);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(f.filename)}"`);
  fs.createReadStream(p).pipe(res);
}));

// ---- Authenticated endpoints ----
const r = Router();
r.use(requireTenant);

// POST /files/upload-url - register a pending file and return a signed upload URL
r.post('/files/upload-url', ah(async (req, res) => {
  const b = parse(z.object({ filename: zs.reqStr(300), mime_type: z.enum(Object.keys(ALLOWED)), file_size: z.coerce.number().int().positive().max(config.maxUploadMb * 1024 * 1024) }), req.body);
  if (!req.perms.size) throw forbidden();
  await checkLimit(req, 'storage', b.file_size / 1048576);
  const safeName = b.filename.replace(/[^\w.\- ()]/g, '_').slice(0, 200);
  const key = `${req.tenantId}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}${ALLOWED[b.mime_type]}`;
  const f = await db.one(`INSERT INTO files(tenant_id,storage_key,filename,mime_type,file_size,status,uploaded_by) OUTPUT inserted.id VALUES (@t,@k,@n,@m,@s,'PENDING',@u)`,
    { t: req.tenantId, k: key, n: safeName, m: b.mime_type, s: b.file_size, u: req.user.id });
  const exp = Math.floor(Date.now() / 1000) + 600;
  res.status(201).json({ file_id: f.id, upload_url: `/api/v1/files/${f.id}/content?exp=${exp}&sig=${sign('ul', f.id, exp)}`, method: 'PUT', field: 'file', expires_in: 600 });
}));

// POST /files/complete - confirm upload
r.post('/files/complete', ah(async (req, res) => {
  const b = parse(z.object({ file_id: zs.reqUuid() }), req.body);
  const f = await db.one('SELECT * FROM files WHERE id=@id AND tenant_id=@t', { id: b.file_id, t: req.tenantId });
  if (!f) throw notFound();
  if (f.status === 'COMPLETE') return res.json({ ok: true, file: f });
  if (f.status !== 'UPLOADED' || !fs.existsSync(absPath(f.storage_key))) throw badRequest('File content has not been uploaded');
  await db.exec("UPDATE files SET status='COMPLETE' WHERE id=@id", { id: f.id });
  res.json({ ok: true, file: { ...f, status: 'COMPLETE' } });
}));

r.get('/files/:id/download-url', ah(async (req, res) => {
  const f = await db.one("SELECT id FROM files WHERE id=@id AND tenant_id=@t AND status='COMPLETE'", { id: req.params.id, t: req.tenantId });
  if (!f) throw notFound();
  if (!req.perms.size) throw forbidden();
  res.json({ url: signedDownloadUrl(f.id), expires_in: 300 });
}));

// DELETE /files/:id - only unlinked files
r.delete('/files/:id', requirePerm('documents.cancel', 'documents.admin'), ah(async (req, res) => {
  const f = await db.one('SELECT * FROM files WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
  if (!f) throw notFound();
  const linked = await db.one(`SELECT
    (SELECT COUNT(*) FROM documents WHERE file_id=@id AND is_deleted=0) + (SELECT COUNT(*) FROM layout_versions WHERE file_id=@id OR render_file_id=@id)
    + (SELECT COUNT(*) FROM tenants WHERE logo_file_id=@id) AS n`, { id: f.id });
  if (linked.n) throw conflict('File is linked to records and cannot be deleted');
  await db.exec("UPDATE files SET status='DELETED' WHERE id=@id", { id: f.id });
  try { fs.unlinkSync(absPath(f.storage_key)); } catch { /* already gone */ }
  await audit(req, 'DELETE', 'file', f.id, f, null);
  res.json({ ok: true });
}));

// ---- Document centre ----
async function assertEntity(req, type, id) {
  const table = ENTITY_TABLES[type];
  if (!table) throw badRequest('Unsupported entity type');
  const row = await db.one(`SELECT id FROM ${table} WHERE id=@id AND tenant_id=@t`, { id, t: req.tenantId });
  if (!row) throw badRequest(`${type.toLowerCase()} not found`);
}

r.post('/documents', requirePerm('documents.create'), ah(async (req, res) => {
  const b = parse(z.object({ file_id: zs.reqUuid(), document_type: zs.reqStr(60), title: zs.str(300), remarks: zs.str(500),
    links: z.array(z.object({ entity_type: z.enum(Object.keys(ENTITY_TABLES)), entity_id: zs.reqUuid() })).default([]) }), req.body);
  const f = await db.one("SELECT * FROM files WHERE id=@id AND tenant_id=@t AND status='COMPLETE'", { id: b.file_id, t: req.tenantId });
  if (!f) throw badRequest('Uploaded file not found or not completed');
  for (const l of b.links) await assertEntity(req, l.entity_type, l.entity_id);
  const doc = await db.one(`INSERT INTO documents(tenant_id,file_id,document_type,title,remarks,uploaded_by) OUTPUT inserted.* VALUES (@t,@f,@d,@ti,@r,@u)`,
    { t: req.tenantId, f: f.id, d: b.document_type, ti: b.title || f.filename, r: b.remarks, u: req.user.id });
  for (const l of b.links) await db.exec('INSERT INTO document_links(tenant_id,document_id,entity_type,entity_id) VALUES (@t,@d,@e,@i)', { t: req.tenantId, d: doc.id, e: l.entity_type, i: l.entity_id });
  await audit(req, 'UPLOAD', 'document', doc.id, null, { ...b, filename: f.filename });
  res.status(201).json(doc);
}));

r.get('/documents', ah(async (req, res) => {
  const { entity_type, entity_id, q, document_type } = req.query;
  if (entity_type) {
    if (!ENTITY_PERM[entity_type]) throw badRequest('Unsupported entity type');
    if (!can(req, `${ENTITY_PERM[entity_type]}.view`) && !can(req, 'documents.view')) throw forbidden();
  } else if (!can(req, 'documents.view')) throw forbidden();
  const rows = await db.query(`SELECT d.id, d.document_type, d.title, d.remarks, d.created_at, f.id AS file_id, f.filename, f.mime_type, f.file_size,
      u.name AS uploaded_by_name,
      (SELECT STRING_AGG(CONCAT(dl.entity_type, ':', CAST(dl.entity_id AS NVARCHAR(40))), ',') FROM document_links dl WHERE dl.document_id=d.id) AS links
    FROM documents d JOIN files f ON f.id=d.file_id LEFT JOIN users u ON u.id=d.uploaded_by
    WHERE d.tenant_id=@t AND d.is_deleted=0
      AND (@et IS NULL OR EXISTS (SELECT 1 FROM document_links dl WHERE dl.document_id=d.id AND dl.entity_type=@et AND (@eid IS NULL OR dl.entity_id=@eid)))
      AND (@q IS NULL OR d.title LIKE @q OR f.filename LIKE @q OR d.document_type LIKE @q)
      AND (@dt IS NULL OR d.document_type=@dt)
    ORDER BY d.created_at DESC`, { t: req.tenantId, et: entity_type || null, eid: entity_id || null, q: q ? `%${q}%` : null, dt: document_type || null });
  res.json(rows);
}));

r.get('/documents/checklist', ah(async (req, res) => {
  const { entity_type, entity_id } = req.query;
  if (!entity_type || !entity_id) throw badRequest('entity_type and entity_id are required');
  res.json(await db.query(`SELECT c.category_name, c.is_required,
      CASE WHEN EXISTS (SELECT 1 FROM documents d JOIN document_links dl ON dl.document_id=d.id
        WHERE d.tenant_id=@t AND d.is_deleted=0 AND d.document_type=c.category_name AND dl.entity_type=@et AND dl.entity_id=@eid) THEN 1 ELSE 0 END AS uploaded
    FROM document_categories c WHERE c.tenant_id=@t AND c.entity_type=@et ORDER BY c.is_required DESC, c.category_name`, { t: req.tenantId, et: entity_type, eid: entity_id }));
}));

r.delete('/documents/:id', requirePerm('documents.cancel', 'documents.admin'), ah(async (req, res) => {
  const d = await db.one('SELECT * FROM documents WHERE id=@id AND tenant_id=@t', { id: req.params.id, t: req.tenantId });
  if (!d) throw notFound();
  await db.exec('UPDATE documents SET is_deleted=1 WHERE id=@id', { id: d.id });
  await audit(req, 'ARCHIVE', 'document', d.id, d, null);
  res.json({ ok: true });
}));

export default r;
