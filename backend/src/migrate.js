// Versioned migration runner + platform seed (plans, permissions, super admin).
import fs from 'node:fs';
import path from 'node:path';
import sql from 'mssql';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { ALL_PERMISSIONS } from './permissions.js';

const MIGRATIONS_DIR = process.env.MIGRATIONS_DIR || path.resolve(config.root, '..', 'database', 'migrations');

async function ensureDatabase() {
  const master = await new sql.ConnectionPool({ ...config.db, database: 'master' }).connect();
  const name = config.db.database.replace(/]/g, ']]');
  await master.request().input('n', sql.NVarChar, config.db.database)
    .query(`IF DB_ID(@n) IS NULL EXEC('CREATE DATABASE [${name}]')`);
  await master.close();
}

export async function migrate({ log = console.log } = {}) {
  await ensureDatabase();
  const pool = await new sql.ConnectionPool(config.db).connect();
  await pool.request().query(`IF OBJECT_ID('dbo.schema_migrations') IS NULL
    CREATE TABLE schema_migrations (version NVARCHAR(200) PRIMARY KEY, applied_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME())`);
  const applied = new Set((await pool.request().query('SELECT version FROM schema_migrations')).recordset.map(r => r.version));
  const files = fs.readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort();
  for (const f of files) {
    if (applied.has(f)) continue;
    log(`Applying ${f} ...`);
    const text = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    const batches = text.split(/^\s*GO\s*$/im).map(b => b.trim()).filter(Boolean);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      for (const b of batches) await new sql.Request(tx).query(b);
      await new sql.Request(tx).input('v', sql.NVarChar, f).query('INSERT INTO schema_migrations(version) VALUES (@v)');
      await tx.commit();
    } catch (e) {
      await tx.rollback();
      throw new Error(`Migration ${f} failed: ${e.message}`);
    }
  }

  // Permissions catalogue
  for (const key of ALL_PERMISSIONS) {
    const [module, action] = key.split('.');
    await pool.request().input('k', sql.NVarChar, key).input('m', sql.NVarChar, module).input('a', sql.NVarChar, action)
      .query('IF NOT EXISTS (SELECT 1 FROM permissions WHERE permission_key=@k) INSERT INTO permissions(permission_key,module,action) VALUES (@k,@m,@a)');
  }
  // Default plans (editable by super admin later)
  const plans = [
    ['TRIAL', 'Free Trial', 0, 'MONTHLY', 2, 5, 500, 1024, 0, 0],
    ['STARTER', 'Starter', 1999, 'MONTHLY', 3, 10, 1500, 5120, 1, 1],
    ['GROWTH', 'Growth', 4999, 'MONTHLY', 10, 30, 6000, 20480, 1, 2],
    ['ENTERPRISE', 'Enterprise', 11999, 'MONTHLY', null, null, null, 102400, 1, 3],
  ];
  for (const [code, name, price, cycle, mp, mu, mpl, ms, pub, so] of plans) {
    await pool.request().input('c', sql.NVarChar, code).input('n', sql.NVarChar, name).input('p', sql.Decimal(18, 2), price)
      .input('bc', sql.NVarChar, cycle).input('mp', sql.Int, mp).input('mu', sql.Int, mu).input('mpl', sql.Int, mpl)
      .input('ms', sql.Int, ms).input('pub', sql.Bit, pub).input('so', sql.Int, so)
      .query(`IF NOT EXISTS (SELECT 1 FROM subscription_plans WHERE code=@c)
        INSERT INTO subscription_plans(code,name,price,billing_cycle,max_projects,max_users,max_plots,max_storage_mb,is_public,sort_order)
        VALUES (@c,@n,@p,@bc,@mp,@mu,@mpl,@ms,@pub,@so)`);
  }
  await pool.request().query(`IF NOT EXISTS (SELECT 1 FROM platform_settings WHERE setting_key='trial_days')
    INSERT INTO platform_settings VALUES ('trial_days','14')`);

  // Super admin
  const { email, password, name } = config.superAdmin;
  if (email && password) {
    const exists = (await pool.request().input('e', sql.NVarChar, email.toLowerCase()).query('SELECT id FROM users WHERE email=@e')).recordset[0];
    if (!exists) {
      const hash = await bcrypt.hash(password, 12);
      await pool.request().input('e', sql.NVarChar, email.toLowerCase()).input('h', sql.NVarChar, hash).input('n', sql.NVarChar, name)
        .query('INSERT INTO users(email,password_hash,name,is_super_admin) VALUES (@e,@h,@n,1)');
      log(`Super admin created: ${email}`);
    }
  }
  await pool.close();
  log('Migrations complete.');
}

if (process.argv[1] && /migrate\.js$/.test(process.argv[1])) {
  migrate().then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1); });
}
