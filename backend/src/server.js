import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { config, isProd } from './config.js';
import { getPool, db } from './db.js';
import { requestId, errorHandler } from './middleware/common.js';
import { authenticate } from './middleware/auth.js';
import { tenantContext } from './middleware/tenant.js';
import { ApiError } from './utils/errors.js';
import authRoutes from './routes/auth.js';
import tenantRoutes from './routes/tenant.js';
import subscriptionRoutes, { publicRouter, adminRouter } from './routes/subscriptions.js';
import userRoutes from './routes/users.js';
import peopleRoutes from './routes/people.js';
import projectRoutes from './routes/projects.js';
import plotRoutes, { releaseExpiredHolds } from './routes/plots.js';
import crmRoutes from './routes/crm.js';
import bookingRoutes from './routes/bookings.js';
import financeRoutes from './routes/finance.js';
import salesRoutes from './routes/sales.js';
import reportRoutes from './routes/reports.js';
import fileRoutes, { filePublic } from './routes/files.js';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(requestId);
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } }));
app.use(cors({ origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes(origin)), credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: '2mb' }));
app.use('/api/v1', rateLimit({ windowMs: 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false }));

const api = express.Router();
api.get('/health', async (_req, res) => {
  try { await db.one('SELECT 1 AS ok'); res.json({ ok: true, db: 'up', time: new Date().toISOString() }); } catch { res.status(503).json({ ok: false, db: 'down' }); }
});
api.use('/auth', authRoutes);
api.use(publicRouter);
api.use(filePublic); // signature-authorised file transfer
api.use(authenticate, tenantContext);
api.use(adminRouter);
for (const r of [tenantRoutes, subscriptionRoutes, userRoutes, peopleRoutes, projectRoutes, plotRoutes, crmRoutes, bookingRoutes, financeRoutes, salesRoutes, reportRoutes, fileRoutes]) api.use(r);
api.use((_req, _res, next) => next(new ApiError(404, 'NOT_FOUND', 'Endpoint not found')));
app.use('/api/v1', api);

// Optionally serve the built PWA (single-process deployments).
const webDist = process.env.WEB_DIST || path.resolve(config.root, '..', 'frontend', 'dist');
if (process.env.SERVE_WEB === 'true' && fs.existsSync(webDist)) {
  app.use(express.static(webDist, { index: false, maxAge: '1h' }));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
}
app.use(errorHandler);

async function start() {
  fs.mkdirSync(config.storageDir, { recursive: true });
  await getPool();
  app.listen(config.port, '127.0.0.1', () => console.log(JSON.stringify({ level: 'info', msg: `API listening on 127.0.0.1:${config.port}`, env: config.env })));
  // Background job: release expired plot holds (spec 6.4). In-process for V1; move to a worker when scaling out.
  const tick = async () => {
    try { const n = await releaseExpiredHolds(); if (n) console.log(JSON.stringify({ level: 'info', msg: `released ${n} expired holds` })); } catch (e) { console.error(JSON.stringify({ level: 'error', msg: 'hold job failed', err: e.message })); }
  };
  setInterval(tick, 5 * 60 * 1000);
  setTimeout(tick, 10_000);
}
if (!isProd) process.on('unhandledRejection', e => console.error('unhandledRejection', e));
start().catch(e => { console.error('Failed to start:', e.message); process.exit(1); });

export default app;
