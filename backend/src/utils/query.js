// Pagination, sorting and filtering helpers (page/page_size/total convention).
export function paging(q) {
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const pageSize = Math.min(500, Math.max(1, parseInt(q.page_size, 10) || 25));
  return { page, pageSize, offset: (page - 1) * pageSize };
}
/** Whitelisted ORDER BY. */
export function sortClause(q, allowed, fallback) {
  const col = allowed[q.sort];
  if (!col) return `ORDER BY ${fallback}`;
  return `ORDER BY ${col} ${String(q.order).toLowerCase() === 'asc' ? 'ASC' : 'DESC'}`;
}
/**
 * Run a paginated list. baseSql must be "FROM ... WHERE ..." (no ORDER BY).
 * Returns {data, page, page_size, total}.
 */
export async function paginate(runner, { select, from, params, order, q, all = false }) {
  const { page, pageSize, offset } = paging(q);
  const totalRow = await runner.one(`SELECT COUNT(*) AS total ${from}`, params);
  if (all || q.format) {
    const data = await runner.query(`SELECT ${select} ${from} ${order}`, params);
    return { data, page: 1, page_size: data.length, total: totalRow.total };
  }
  const data = await runner.query(`SELECT ${select} ${from} ${order} OFFSET ${offset} ROWS FETCH NEXT ${pageSize} ROWS ONLY`, params);
  return { data, page, page_size: pageSize, total: totalRow.total };
}
/** Helper to accumulate WHERE fragments with params. */
export class Where {
  constructor(base, params) { this.parts = [base]; this.params = { ...params }; this.i = 0; }
  add(cond, value) {
    if (value === undefined || value === null || value === '') return this;
    const k = `w${this.i++}`;
    this.parts.push(cond.replaceAll('?', `@${k}`));
    this.params[k] = value;
    return this;
  }
  raw(cond) { this.parts.push(cond); return this; }
  get sql() { return 'WHERE ' + this.parts.join(' AND '); }
}
