import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = (k, d) => {
  const v = process.env[k] ?? d;
  if (v === undefined) throw new Error(`Missing required env var ${k}`);
  return v;
};

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '5210', 10),
  appName: process.env.APP_NAME || 'PromoterDesk',
  appUrl: process.env.APP_URL || 'http://localhost:5173',
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173').split(',').map(s => s.trim()),
  db: {
    server: req('DB_SERVER'),
    port: parseInt(process.env.DB_PORT || '1433', 10),
    user: req('DB_USER'),
    password: req('DB_PASSWORD'),
    database: req('DB_NAME'),
    options: { encrypt: process.env.DB_ENCRYPT === 'true', trustServerCertificate: true, enableArithAbort: true },
    pool: { max: 20, min: 0, idleTimeoutMillis: 30000 },
    requestTimeout: 60000,
  },
  jwtSecret: req('JWT_SECRET'),
  fileSecret: process.env.FILE_SECRET || req('JWT_SECRET'),
  accessTtlSec: 15 * 60,
  refreshTtlDays: 14,
  storageDir: path.resolve(root, process.env.STORAGE_DIR || './storage'),
  maxUploadMb: parseInt(process.env.MAX_UPLOAD_MB || '25', 10),
  superAdmin: { email: process.env.SUPERADMIN_EMAIL, password: process.env.SUPERADMIN_PASSWORD, name: process.env.SUPERADMIN_NAME || 'Super Admin' },
  smtp: process.env.SMTP_HOST ? {
    host: process.env.SMTP_HOST, port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }, from: process.env.SMTP_FROM,
  } : null,
  root,
};
export const isProd = config.env === 'production';
