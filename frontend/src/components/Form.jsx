import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { label as lbl, toLocalInput, fromLocalInput, dateOnly } from '../lib/format.js';
import { ErrorBox, Field, Modal, Spinner, Tabs } from './ui.jsx';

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
export function FormFields({ fields, values, setValues, errors = {}, columns = 2 }) {
  const set = (n, v) => setValues(s => ({ ...s, [n]: v }));
  return (
    <div className={columns === 4 ? 'form-grid cols-4' : columns === 1 ? 'form-grid cols-1' : 'form-grid'}>
      {fields.filter(f => !f.show || f.show(values)).map(f => {
        const v = values[f.name];
        const required = typeof f.required === 'function' ? f.required(values) : !!f.required;
        if (f.type === 'heading') return <div key={f.name} className="form-section full">{f.label}{f.hint && <span className="small muted"> · {f.hint}</span>}</div>;
        let input;
        switch (f.type) {
          case 'textarea': input = <textarea className="input" value={v ?? ''} onChange={e => set(f.name, e.target.value)} placeholder={f.placeholder} />; break;
          case 'select': input = (
            <select className="input" value={v ?? ''} onChange={e => set(f.name, e.target.value || null)}>
              {!f.required || f.placeholder ? <option value="">{f.placeholder || '—'}</option> : <option value="" disabled>Select…</option>}
              {f.options.map(o => typeof o === 'string' ? <option key={o} value={o}>{lbl(o)}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
              {v && !f.options.some(o => (typeof o === 'string' ? o : o.value) === v) && <option value={v}>{v}</option>}
            </select>); break;
          case 'entity': input = <EntitySelect path={f.path} params={f.params?.(values)} value={v} onChange={id => set(f.name, id)} labelOf={f.labelOf} placeholder={f.placeholder} />; break;
          case 'checkbox': input = <label className="check"><input type="checkbox" checked={!!v} onChange={e => set(f.name, e.target.checked)} /> {f.checkLabel || ''}</label>; break;
          case 'date': input = <input type="date" className="input" value={dateOnly(v)} onChange={e => set(f.name, e.target.value || null)} />; break;
          case 'datetime': input = <input type="datetime-local" className="input" value={toLocalInput(v)} onChange={e => set(f.name, fromLocalInput(e.target.value))} />; break;
          case 'number': input = <input type="number" inputMode="decimal" className="input" value={v ?? ''} min={f.min ?? 0} max={f.max} step={f.step || 'any'} onChange={e => set(f.name, e.target.value === '' ? null : Number(e.target.value))} placeholder={f.placeholder} />; break;
          case 'custom': input = f.render(v, val => set(f.name, val), values, setValues); break;
          default: input = <input type={f.type || 'text'} className="input" value={v ?? ''} onChange={e => set(f.name, e.target.value)} placeholder={f.placeholder} maxLength={f.max} autoComplete="off" />;
        }
        return <Field key={f.name} label={f.label} required={required} hint={f.hint} error={errors[f.name]} full={(columns !== 4 && f.full) || f.type === 'textarea' || f.wide} span2={columns === 4 && f.full && f.type !== 'textarea'}>{input}</Field>;
      })}
    </div>
  );
}

const fieldErrors = err => {
  const out = {};
  if (Array.isArray(err?.details)) for (const d of err.details) if (d.field) out[d.field.split('.')[0]] = d.message;
  return out;
};

/** Shared state + submit for schema forms: checks required fields, then calls onSubmit(cleaned values) and onDone. */
function useSchemaForm(fields, initial, onSubmit, onDone, onMissing) {
  const [values, setValues] = useState(initial);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const errs = useMemo(() => fieldErrors(error), [error]);
  const submit = async (e, after = onDone) => {
    e?.preventDefault();
    const missing = fields.filter(f => (typeof f.required === 'function' ? f.required(values) : !!f.required) && (!f.show || f.show(values)) && (values[f.name] === undefined || values[f.name] === null || values[f.name] === ''));
    if (missing.length) {
      onMissing?.(missing.map(m => m.name));
      setError({ message: `Please fill: ${missing.map(m => m.label).join(', ')}` });
      return;
    }
    setBusy(true); setError(null);
    try { await onSubmit(clean(values), after); after?.(); } catch (er) { setError(er); } finally { setBusy(false); }
  };
  return { values, setValues, error, errs, busy, submit };
}

/**
 * Full-page schema form (inside a card) with Cancel / Save at the bottom.
 * addAnotherLabel adds a second button: onSubmit(values, again) is called with a truthy `again`,
 * and the form is cleared back to `initial` afterwards instead of leaving the page.
 * summary(values, setValues) renders live feedback (e.g. area checks) above the buttons.
 * side(values, setValues): a panel beside the fields (the fields go in one column on the left, the panel stays in view on the right).
 */
export function FormPage({ fields, initial = {}, onSubmit, onCancel, submitLabel = 'Save', intro, columns = 4, addAnotherLabel, againValues, finish, summary, side, tabs, extraTabs = [] }) {
  // tabs: each heading field starts a tab of its own; extraTabs [{key, label, render(values, setValues)}] come after them
  const groups = useMemo(() => {
    if (!tabs) return [];
    const out = [];
    for (const f of fields) {
      if (f.type === 'heading') out.push({ key: f.name, label: f.label, hint: f.hint, fields: [] });
      else { if (!out.length) out.push({ key: '_first', label: 'Details', fields: [] }); out[out.length - 1].fields.push(f); }
    }
    return out;
  }, [tabs, fields]);
  const tabKeys = [...groups.map(g => g.key), ...extraTabs.map(t => t.key)];
  const [tab, setTab] = useState(tabKeys[0]);
  const [missing, setMissing] = useState([]);
  const onMissing = names => {
    setMissing(names);
    const g = groups.find(x => x.fields.some(f => names.includes(f.name)));
    if (g) setTab(g.key);
  };
  const { values, setValues, error, errs, busy, submit } = useSchemaForm(fields, initial, onSubmit, undefined, tabs ? onMissing : undefined);
  // againValues(values): what the form keeps after “add another” (default: back to initial)
  const again = () => { setValues(v => (againValues ? againValues(v) : initial)); setTab(tabKeys[0]); setMissing([]); window.scrollTo({ top: 0 }); };
  const at = tabKeys.indexOf(tab);
  const buttons = (
    <div className="row mt" style={{ justifyContent: tabs ? 'center' : 'flex-end', gap: 8 }}>
      <button className="btn" type="button" onClick={onCancel}>Cancel</button>
      {addAnotherLabel && <button className="btn" type="button" disabled={busy} onClick={() => submit(null, again)}>{addAnotherLabel}</button>}
      <button className="btn primary" type="submit" disabled={busy}>{busy ? <Spinner /> : submitLabel}</button>
    </div>
  );
  if (tabs) {
    const empty = n => values[n] === undefined || values[n] === null || values[n] === '';
    const bad = g => g.fields.some(f => (missing.includes(f.name) && empty(f.name)) || errs[f.name]);
    const g = groups.find(x => x.key === tab);
    const extra = extraTabs.find(x => x.key === tab);
    // a step-by-step form: numbered tabs, the step's title, and Previous (left) / Next or save (right) at the foot
    const steps = [...groups.map(x => ({ key: x.key, label: x.label, alert: bad(x) })), ...extraTabs.map(x => ({ key: x.key, label: x.label }))];
    const last = at === steps.length - 1, cur = steps[at], hint = g?.hint || extra?.hint;
    const go = i => { setTab(tabKeys[i]); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    return (
      <form className="card form-steps" onSubmit={submit}>
        {intro}
        <div className="form-steps-tabs">
          <Tabs value={tab} onChange={setTab} tabs={steps.map((x, i) => ({ ...x, label: <><span className={`step-no${i < at ? ' done' : ''}`}>{i < at ? '✓' : i + 1}</span>{x.label}</> }))} />
        </div>
        <div className="form-steps-body">
          <div className="form-step-head">
            <div><h2>{cur?.label}</h2>{hint && <div className="small muted">{hint[0].toUpperCase() + hint.slice(1)}</div>}</div>
            <span className="form-step-count">Step {at + 1} of {steps.length}</span>
          </div>
          <ErrorBox error={error} />
          {g && <FormFields fields={g.fields} values={values} setValues={setValues} errors={errs} columns={columns} />}
          {extra?.render(values, setValues)}
        </div>
        <div className="form-steps-foot">
          <div>{at > 0 && <button className="btn" type="button" onClick={() => go(at - 1)}>‹ Previous</button>}</div>
          <div className="form-steps-right">
            {last ? <>
              <button className="btn" type="button" onClick={onCancel}>Cancel</button>
              <button className="btn primary" type="submit" disabled={busy}>{busy ? <Spinner /> : submitLabel}</button>
            </> : <button className="btn primary" type="button" onClick={() => go(at + 1)}>Next: {steps[at + 1].label} ›</button>}
          </div>
        </div>
      </form>
    );
  }
  // finish(values): the main button with nothing new to save; returns true when it handled it (e.g. went back to the list)
  const mainSubmit = e => { e?.preventDefault(); if (finish?.(values)) return; submit(e); };
  if (side) return (
    <form className="card card-pad form-side" onSubmit={mainSubmit}>
      <div className="form-side-fields">
        {intro}
        <FormFields fields={fields} values={values} setValues={setValues} errors={errs} columns={1} />
        {summary?.(values, setValues)}
        {/* beside the buttons, so a message about the save is seen where it was clicked */}
        <SeenError error={error} />
        {buttons}
      </div>
      <div className="form-side-panel">{side(values, setValues)}</div>
    </form>
  );
  return (
    <form className="card card-pad" onSubmit={submit}>
      {intro}
      <ErrorBox error={error} />
      <FormFields fields={fields} values={values} setValues={setValues} errors={errs} columns={columns} />
      {summary?.(values, setValues)}
      {buttons}
    </form>
  );
}

/** An error box that scrolls itself into view when it appears. */
function SeenError({ error }) {
  const box = useRef(null);
  useEffect(() => { if (error) box.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  return <div ref={box} className={error ? 'mt' : ''}><ErrorBox error={error} /></div>;
}

/** Modal with schema form; onSubmit(values) returns promise. */
export function FormModal({ title, fields, initial = {}, onSubmit, onClose, submitLabel = 'Save', size, intro }) {
  const { values, setValues, error, errs, busy, submit } = useSchemaForm(fields, initial, onSubmit, onClose);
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
