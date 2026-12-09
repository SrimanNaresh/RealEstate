import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { label as lbl, toLocalInput, fromLocalInput, dateOnly } from '../lib/format.js';
import { ErrorBox, Field, Modal, Spinner } from './ui.jsx';

const cache = new Map();
/** Load a list endpoint once per session-ish (short cache), returns rows. */
export function useOptions(path, params) {
  const key = path ? path + JSON.stringify(params || {}) : null;
  const [rows, setRows] = useState(() => (key && cache.get(key)?.rows) || []);
  useEffect(() => {
    if (!key) { setRows([]); return; }
    const c = cache.get(key);
    if (c && Date.now() - c.at < 30000) { setRows(c.rows); return; }
    let live = true;
    api.get(path, { page_size: 500, ...(params || {}) }).then(d => {
      const r = Array.isArray(d) ? d : d.data || [];
      cache.set(key, { rows: r, at: Date.now() }); if (live) setRows(r);
    }).catch(() => {});
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return rows;
}
export const clearOptionsCache = () => cache.clear();

/** Plain <select> fed by an endpoint. */
export function EntitySelect({ path, params, value, onChange, labelOf = r => r.name, placeholder = 'Select…', disabled, filter, required, id }) {
  const rows = useOptions(path, params);
  const list = filter ? rows.filter(filter) : rows;
  return (
    <select id={id} className="input" value={value || ''} onChange={e => onChange(e.target.value || null, rows.find(r => r.id === e.target.value))} disabled={disabled} required={required}>
      <option value="">{placeholder}</option>
      {list.map(r => <option key={r.id} value={r.id}>{labelOf(r)}</option>)}
    </select>
  );
}

/** Searchable picker for large lists (customers). */
export function SearchPicker({ path, value, display, onChange, labelOf = r => `${r.name}${r.mobile ? ' · ' + r.mobile : ''}`, placeholder = 'Search…', params }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState([]);
  const [shown, setShown] = useState(display || '');
  const box = useRef(null);
  useEffect(() => { setShown(display || ''); }, [display]);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => api.get(path, { q, page_size: 15, ...(params || {}) }).then(d => setRows(d.data || d)).catch(() => {}), 200);
    return () => clearTimeout(t);
  }, [q, open, path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = e => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h);
  }, []);
  return (
    <div ref={box} style={{ position: 'relative' }}>
      <input className="input" value={open ? q : shown} placeholder={placeholder} onFocus={() => { setOpen(true); setQ(''); }} onChange={e => setQ(e.target.value)} />
      {value && !open && <button type="button" className="btn ghost sm" style={{ position: 'absolute', right: 4, top: 4 }} onClick={() => { onChange(null, null); setShown(''); }} aria-label="Clear">✕</button>}
      {open && (
        <div className="card" style={{ position: 'absolute', zIndex: 30, left: 0, right: 0, top: 38, maxHeight: 260, overflowY: 'auto' }}>
          {rows.length === 0 && <div className="empty small">No matches</div>}
          {rows.map(r => (
            <div key={r.id} className="plot-item" onMouseDown={() => { onChange(r.id, r); setShown(labelOf(r)); setOpen(false); }}>{labelOf(r)}</div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Schema-driven form fields.
 * field: {name, label, type, required, options, full, hint, path, labelOf, params, show(values), min, step, placeholder}
 */
export function FormFields({ fields, values, setValues, errors = {} }) {
  const set = (n, v) => setValues(s => ({ ...s, [n]: v }));
  return (
    <div className="form-grid">
      {fields.filter(f => !f.show || f.show(values)).map(f => {
        const v = values[f.name];
        let input;
        switch (f.type) {
          case 'textarea': input = <textarea className="input" value={v ?? ''} onChange={e => set(f.name, e.target.value)} placeholder={f.placeholder} />; break;
          case 'select': input = (
            <select className="input" value={v ?? ''} onChange={e => set(f.name, e.target.value || null)}>
              {!f.required || f.placeholder ? <option value="">{f.placeholder || '—'}</option> : <option value="" disabled>Select…</option>}
              {f.options.map(o => typeof o === 'string' ? <option key={o} value={o}>{lbl(o)}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>); break;
          case 'entity': input = <EntitySelect path={f.path} params={f.params?.(values)} value={v} onChange={id => set(f.name, id)} labelOf={f.labelOf} placeholder={f.placeholder} />; break;
          case 'checkbox': input = <label className="check"><input type="checkbox" checked={!!v} onChange={e => set(f.name, e.target.checked)} /> {f.checkLabel || ''}</label>; break;
          case 'date': input = <input type="date" className="input" value={dateOnly(v)} onChange={e => set(f.name, e.target.value || null)} />; break;
          case 'datetime': input = <input type="datetime-local" className="input" value={toLocalInput(v)} onChange={e => set(f.name, fromLocalInput(e.target.value))} />; break;
          case 'number': input = <input type="number" inputMode="decimal" className="input" value={v ?? ''} min={f.min ?? 0} step={f.step || 'any'} onChange={e => set(f.name, e.target.value === '' ? null : Number(e.target.value))} placeholder={f.placeholder} />; break;
          case 'custom': input = f.render(v, val => set(f.name, val), values, setValues); break;
          default: input = <input type={f.type || 'text'} className="input" value={v ?? ''} onChange={e => set(f.name, e.target.value)} placeholder={f.placeholder} maxLength={f.max} autoComplete="off" />;
        }
        return <Field key={f.name} label={f.label} required={f.required} hint={f.hint} error={errors[f.name]} full={f.full || f.type === 'textarea'}>{input}</Field>;
      })}
    </div>
  );
}

const fieldErrors = err => {
  const out = {};
  if (Array.isArray(err?.details)) for (const d of err.details) if (d.field) out[d.field.split('.')[0]] = d.message;
  return out;
};

/** Modal with schema form; onSubmit(values) returns promise. */
export function FormModal({ title, fields, initial = {}, onSubmit, onClose, submitLabel = 'Save', size, intro }) {
  const [values, setValues] = useState(initial);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const errs = useMemo(() => fieldErrors(error), [error]);
  const submit = async e => {
    e?.preventDefault();
    const missing = fields.filter(f => f.required && (!f.show || f.show(values)) && (values[f.name] === undefined || values[f.name] === null || values[f.name] === ''));
    if (missing.length) { setError({ message: `Please fill: ${missing.map(m => m.label).join(', ')}` }); return; }
    setBusy(true); setError(null);
    try { await onSubmit(clean(values)); onClose(); } catch (er) { setError(er); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} size={size} footer={<>
      <button className="btn" type="button" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy} onClick={submit}>{busy ? <Spinner /> : submitLabel}</button>
    </>}>
      <form onSubmit={submit}>
        {intro}
        <ErrorBox error={error} />
        <FormFields fields={fields} values={values} setValues={setValues} errors={errs} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** Strip empty strings to null so optional fields validate. */
export function clean(v) {
  const o = {};
  for (const [k, x] of Object.entries(v)) o[k] = x === '' ? null : x;
  return o;
}
