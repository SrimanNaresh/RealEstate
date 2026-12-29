import { useEffect, useMemo, useState } from 'react';
import { api, download } from '../lib/api.js';
import { ErrorBox, Empty, Spinner, useAsync, useToast } from './ui.jsx';

/**
 * Server-paginated table. `path` returns {data,page,page_size,total} (or a bare array).
 * filters: [{name, type:'select'|'text'|'date', label, options:[{value,label}]}]
 * evenColumns: spread the columns over the full width with equal gaps, numbers centred under their header.
 */
export default function DataTable({ path, columns, filters = [], params = {}, onRow, rowKey = 'id', exportName, search = true, pageSize = 25,
  toolbar, reloadKey, emptyText = 'No records found', initialFilters = {}, evenColumns = false }) {
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [f, setF] = useState(initialFilters);
  const [sort, setSort] = useState({});
  const toast = useToast();
  useEffect(() => { const t = setTimeout(() => setDebounced(q), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { setPage(1); }, [debounced, JSON.stringify(f), JSON.stringify(params)]);
  const query = useMemo(() => ({ ...params, ...f, q: debounced || undefined, page, page_size: pageSize, sort: sort.key, order: sort.dir }), [params, f, debounced, page, pageSize, sort]);
  const { data, error, loading, reload } = useAsync(() => api.get(path, query), [path, JSON.stringify(query), reloadKey]);
  const rows = Array.isArray(data) ? data : data?.data || [];
  const total = Array.isArray(data) ? rows.length : data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));

  const exp = async format => {
    try { await download(path, { ...params, ...f, q: debounced || undefined, format }); } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <div className="card">
      {(search || filters.length > 0 || toolbar || exportName) && (
        <div className="filters">
          {search && <input className="input search" placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search" />}
          {filters.map(fl => fl.type === 'select' ? (
            <select key={fl.name} className="input" value={f[fl.name] || ''} onChange={e => setF({ ...f, [fl.name]: e.target.value || undefined })} aria-label={fl.label}>
              <option value="">{fl.label}: All</option>
              {fl.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : fl.type === 'date' ? (
            <label key={fl.name} className="row small muted">{fl.label}
              <input type="date" className="input" value={f[fl.name] || ''} onChange={e => setF({ ...f, [fl.name]: e.target.value || undefined })} />
            </label>
          ) : fl.render ? <span key={fl.name}>{fl.render(f[fl.name], v => setF({ ...f, [fl.name]: v || undefined }))}</span> : null)}
          {toolbar}
          {exportName && <span className="row" style={{ marginLeft: 'auto' }}>
            <button className="btn sm" onClick={() => exp('xlsx')}>Excel</button>
            <button className="btn sm" onClick={() => exp('pdf')}>PDF</button>
          </span>}
        </div>
      )}
      <ErrorBox error={error} onRetry={reload} />
      <div className="table-wrap">
        <table className={`table ${evenColumns ? 'even' : ''}`}
          style={evenColumns ? { '--cols': columns.length, '--cols-sm': columns.filter(c => !c.hideSm).length } : undefined}>
          <thead><tr>{columns.map(c => (
            <th key={c.key || c.header} className={`${c.num ? 'right' : ''} ${c.sort ? 'sortable' : ''} ${c.hideSm ? 'hide-sm' : ''}`}
              onClick={c.sort ? () => setSort(s => ({ key: c.sort, dir: s.key === c.sort && s.dir === 'asc' ? 'desc' : 'asc' })) : undefined}>
              {c.header}{sort.key === c.sort && c.sort ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
            </th>))}</tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r[rowKey] || i} className={onRow ? 'clickable' : ''} onClick={onRow ? e => { if (!e.target.closest('button,a,input,select')) onRow(r); } : undefined}>
                {columns.map(c => <td key={c.key || c.header} className={`${c.num ? 'num' : ''} ${c.hideSm ? 'hide-sm' : ''}`}>{c.render ? c.render(r, reload) : (r[c.key] ?? '-')}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {loading && <div className="center"><Spinner /></div>}
      {!loading && !rows.length && !error && <Empty>{emptyText}</Empty>}
      {!Array.isArray(data) && total > 0 && (
        <div className="pager">
          <span>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}</span>
          <span className="spacer" />
          <button className="btn sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
          <span>Page {page} / {pages}</span>
          <button className="btn sm" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
