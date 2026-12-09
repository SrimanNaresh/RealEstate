import crypto from 'node:crypto';
import { ApiError } from '../utils/errors.js';
import { isProd } from '../config.js';

export function requestId(req, res, next) {
  req.id = req.headers['x-request-id']?.toString().slice(0, 60) || crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  const start = Date.now();
  res.on('finish', () => {
    if (req.path === '/api/v1/health') return;
    console.log(JSON.stringify({ level: 'info', t: new Date().toISOString(), request_id: req.id, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - start, tenant: req.tenantId || undefined, user: req.user?.id || undefined }));
  });
  next();
}

const SQL_ERRORS = {
  2627: [409, 'DUPLICATE', 'A record with the same unique value already exists'],
  2601: [409, 'DUPLICATE', 'A record with the same unique value already exists'],
  547: [422, 'CONSTRAINT', 'The operation violates a data integrity rule'],
  8169: [404, 'NOT_FOUND', 'Record not found (invalid identifier)'],
};

export function errorHandler(err, req, res, _next) {
  if (err instanceof ApiError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, request_id: req.id } });
  }
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Request too large', request_id: req.id } });
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'File exceeds the size limit', request_id: req.id } });
  const num = err?.number || err?.originalError?.info?.number;
  if (SQL_ERRORS[num]) {
    const [status, code, message] = SQL_ERRORS[num];
    let msg = message;
    const m = /duplicate key value is \((.*?)\)/.exec(err.message || '');
    if (m) msg += `: ${m[1]}`;
    return res.status(status).json({ error: { code, message: msg, request_id: req.id } });
  }
  console.error(JSON.stringify({ level: 'error', request_id: req.id, msg: err?.message, stack: isProd ? undefined : err?.stack }));
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Unexpected server error', request_id: req.id } });
}
