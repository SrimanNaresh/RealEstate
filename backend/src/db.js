import sql from 'mssql';
import { config } from './config.js';

let poolPromise;
export function getPool() {
  if (!poolPromise) {
    const pool = new sql.ConnectionPool(config.db);
    // Without a listener, a dropped connection to the (remote) database emits 'error' and kills the whole API.
    // Log it and start a fresh pool on the next request instead.
    pool.on('error', err => {
      console.error(JSON.stringify({ level: 'error', msg: 'Database pool error; reconnecting on next request', error: err?.message }));
      poolPromise = null;
      pool.close().catch(() => {});
    });
    poolPromise = pool.connect().catch(err => { poolPromise = null; throw err; });
  }
  return poolPromise;
}

function bind(request, params = {}) {
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) request.input(k, sql.NVarChar, null);
    else if (typeof v === 'boolean') request.input(k, sql.Bit, v);
    else if (typeof v === 'number') {
      if (Number.isInteger(v) && Math.abs(v) < 2147483647) request.input(k, sql.Int, v);
      else request.input(k, sql.Decimal(20, 4), v);
    } else if (v instanceof Date) request.input(k, sql.DateTime2, v);
    else if (typeof v === 'object') request.input(k, sql.NVarChar(sql.MAX), JSON.stringify(v));
    else request.input(k, sql.NVarChar(sql.MAX), String(v));
  }
  return request;
}

function makeRunner(getRequest) {
  const run = async (text, params) => (await bind(getRequest(), params).query(text)).recordset || [];
  return {
    query: run,
    one: async (text, params) => (await run(text, params))[0] || null,
    exec: async (text, params) => (await bind(getRequest(), params).query(text)).rowsAffected,
  };
}

/** Non-transactional helpers bound to the pool. */
export const db = makeRunner(() => { throw new Error('use pool'); });
async function poolRequest() { return (await getPool()).request(); }
db.query = async (text, params) => (await bind(await poolRequest(), params).query(text)).recordset || [];
db.one = async (text, params) => (await db.query(text, params))[0] || null;
db.exec = async (text, params) => (await bind(await poolRequest(), params).query(text)).rowsAffected;

/**
 * Run fn inside a SERIALIZABLE-capable transaction. fn receives a runner
 * ({query, one, exec}) bound to the transaction. Rolls back on any throw.
 */
export async function withTx(fn, isolation = sql.ISOLATION_LEVEL.READ_COMMITTED) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin(isolation);
  const runner = makeRunner(() => new sql.Request(tx));
  try {
    const result = await fn(runner);
    await tx.commit();
    return result;
  } catch (err) {
    try { await tx.rollback(); } catch { /* already rolled back */ }
    throw err;
  }
}

export { sql };
