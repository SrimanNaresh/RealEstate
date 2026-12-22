import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { STATUS_TONE, label } from '../lib/format.js';

/* ---------- Toasts ---------- */
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((msg, tone = 'info') => {
    const id = Math.random();
    setItems(x => [...x, { id, msg, tone }]);
    setTimeout(() => setItems(x => x.filter(i => i.id !== id)), tone === 'error' ? 6000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status">{items.map(t => <div key={t.id} className={`toast ${t.tone}`}>{t.msg}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/* ---------- Data hooks ---------- */
export function useAsync(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const seq = useRef(0);
  const run = useCallback(async () => {
    const my = ++seq.current;
    setState(s => ({ ...s, loading: true, error: null }));
    try { const data = await fn(); if (my === seq.current) setState({ data, error: null, loading: false }); }
    catch (error) { if (my === seq.current) setState({ data: null, error, loading: false }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); }, [run]);
  return { ...state, reload: run, setData: d => setState(s => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })) };
}

/** Wrap an action with busy state + toast on error. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn, success) => {
    setBusy(true);
    try { const r = await fn(); if (success) toast(success, 'success'); return r; }
    catch (e) { toast(e.message || 'Something went wrong', 'error'); throw e; }
    finally { setBusy(false); }
  }, [toast]);
  return [run, busy];
}

/* ---------- Primitives ---------- */
export function Badge({ value, tone, children }) {
  const t = tone || STATUS_TONE[value] || '';
  return <span className={`badge ${t}`}>{children || label(value)}</span>;
}
export const Spinner = () => <span className="spinner" aria-label="Loading" />;
export const Loading = () => <div className="center"><Spinner /></div>;
export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="alert error">
      {error.message}
      {error.details && Array.isArray(error.details) && <ul>{error.details.slice(0, 8).map((d, i) => <li key={i}>{d.field ? `${d.field}: ` : ''}{d.message || JSON.stringify(d)}</li>)}</ul>}
      {onRetry && <div className="mt"><button className="btn sm" onClick={onRetry}>Retry</button></div>}
    </div>
  );
}
export const Empty = ({ children = 'Nothing here yet.' }) => <div className="empty">{children}</div>;

export function Modal({ title, onClose, children, footer, size = '' }) {
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = ''; };
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`modal ${size}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head"><h2>{title}</h2><button className="btn ghost icon" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** Confirm with optional required remarks. resolve(remarks) */
export function ConfirmModal({ title, message, confirmLabel = 'Confirm', tone = 'primary', remarks, remarksRequired, onConfirm, onClose, children }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const go = async () => {
    if (remarksRequired && !text.trim()) { setErr({ message: `${remarks || 'Remarks'} is required` }); return; }
    setBusy(true); setErr(null);
    try { await onConfirm(text.trim()); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} size="narrow" footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className={`btn ${tone}`} disabled={busy} onClick={go}>{busy ? <Spinner /> : confirmLabel}</button>
    </>}>
      <ErrorBox error={err} />
      {message && <p style={{ marginTop: 0 }}>{message}</p>}
      {children}
      {remarks && <Field label={remarks} required={remarksRequired}><textarea className="input" value={text} onChange={e => setText(e.target.value)} autoFocus /></Field>}
    </Modal>
  );
}

export function Field({ label: l, required, hint, error, children, full, span2 }) {
  return (
    <div className={`field ${full ? 'full' : ''} ${span2 ? 'span2' : ''}`}>
      {l && <label>{l}{required && <span className="req"> *</span>}</label>}
      {children}
      {error ? <span className="err">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.filter(Boolean).map(t => (
        <button key={t.key} type="button" role="tab" aria-selected={value === t.key} className={`tab ${value === t.key ? 'active' : ''}`} onClick={() => onChange(t.key)}>
          {t.label}{t.count !== undefined && <span className="faint"> ({t.count})</span>}{t.alert && <span className="tab-alert" title="Has a field to fix" />}
        </button>
      ))}
    </div>
  );
}

export function DL({ items }) {
  return <dl className="dl">{items.filter(Boolean).map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v === null || v === undefined || v === '' ? '-' : v}</dd></div>)}</dl>;
}

export function Kpi({ label: l, value, sub, onClick }) {
  return (
    <div className={`kpi ${onClick ? 'link' : ''}`} onClick={onClick} role={onClick ? 'button' : undefined}>
      <div className="k-label">{l}</div><div className="k-value">{value}</div>{sub && <div className="k-sub">{sub}</div>}
    </div>
  );
}

/** inline: breadcrumb, title and sub on one line (Layouts / name / Edit layout · code · project). */
export function PageHead({ title, sub, crumb, children, inline = false }) {
  return (
    <div className="page-head">
      {inline
        ? <div className="page-head-inline">{crumb && <span className="breadcrumb">{crumb}</span>}{crumb && <span className="sep">/</span>}<h1>{title}</h1>{sub && <span className="sub">· {sub}</span>}</div>
        : <div>{crumb && <div className="breadcrumb">{crumb}</div>}<h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div>}
      {children && <div className="actions">{children}</div>}
    </div>
  );
}

export function SimpleTable({ columns, rows, empty = 'No records', onRow, foot }) {
  if (!rows?.length) return <Empty>{empty}</Empty>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr>{columns.map(c => <th key={c.key || c.header} className={c.num ? 'right' : ''}>{c.header}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={r.id || i} className={onRow ? 'clickable' : ''} onClick={onRow ? () => onRow(r) : undefined}>
            {columns.map(c => <td key={c.key || c.header} className={c.num ? 'num' : ''}>{c.render ? c.render(r) : (r[c.key] ?? '-')}</td>)}
          </tr>))}
        </tbody>
        {foot && <tfoot><tr>{foot}</tr></tfoot>}
      </table>
    </div>
  );
}
