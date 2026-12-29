import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, download, request, uploadFile } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import DataTable from '../components/DataTable.jsx';
import DocumentsPanel from '../components/DocumentsPanel.jsx';
import PlotMap, { Legend } from '../components/PlotMap.jsx';
import { LayoutLand } from '../components/Land3D.jsx';
import { LayoutAreaCard } from '../components/AreaCapacity.jsx';
import { Badge, ConfirmModal, DL, ErrorBox, Field, Kpi, Loading, Modal, PageHead, SimpleTable, Spinner, Tabs, useAsync, useToast } from '../components/ui.jsx';
import { PLOT_STATUS, date, dateTime, label, money0, number } from '../lib/format.js';
import { PlotQuickActions } from './Plots.jsx';

export default function LayoutDetail() {
  const { id } = useParams();
  const { can, readOnly } = useAuth();
  const toast = useToast();
  const [sp] = useSearchParams();
  const [tab, setTab] = useState(sp.get('tab') || 'map');
  const [upload, setUpload] = useState(false);
  const [publish, setPublish] = useState(null);
  const [key, setKey] = useState(0);
  const { data: l, error, loading, reload } = useAsync(() => api.get(`/layouts/${id}`), [id, key]);
  if (loading && !l) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const draft = l.versions.find(v => v.status === 'DRAFT');
  const total = l.plot_summary.reduce((s, x) => s + x.count, 0);
  const bump = () => setKey(k => k + 1);
  const w = !readOnly;
  return (
    <>
      <PageHead crumb={<><Link to="/layouts">Layouts</Link> / <Link to={`/projects/${l.project_id}`}>{l.project_name}</Link></>} title={l.name}
        sub={<>{l.layout_code} · <Badge value={l.status} />{l.published_at && <span className="muted"> · published {date(l.published_at)}</span>}</>}>
        {w && can('layouts.edit') && <Link className="btn" to={`/layouts/${id}/edit`}>Edit</Link>}
        {w && can('layouts.edit', 'layouts.create') && <button className="btn" onClick={() => setUpload(true)}>{l.versions.length ? 'Upload new version' : 'Upload layout plan'}</button>}
        {w && can('layouts.approve', 'layouts.admin') && draft && <button className="btn primary" onClick={() => setPublish(draft)}>Publish v{draft.version_no}</button>}
      </PageHead>
      {!l.versions.length && <div className="alert info">Step 1: upload the approved layout plan (PDF/JPG/PNG). Step 2: add plots (or import from Excel). Step 3: draw each plot boundary on the plan. Step 4: publish.</div>}
      {l.status !== 'PUBLISHED' && l.versions.length > 0 && <div className="alert warn">This layout is not published yet — plots cannot be booked until it is.</div>}
      <div className="kpis mb">
        <Kpi label="Plots" value={total} />
        {l.plot_summary.map(s => <Kpi key={s.status} label={label(s.status)} value={s.count} />)}
      </div>
      <LayoutAreaCard area={l.area} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'map', label: 'Plot map' }, draft && can('layouts.edit') && { key: 'mapping', label: `Map boundaries (v${draft.version_no})` },
        { key: 'land', label: 'Land' }, { key: 'plots', label: 'Plots', count: total }, { key: 'versions', label: 'Versions', count: l.versions.length }, { key: 'info', label: 'Details' }, { key: 'documents', label: 'Documents' },
      ]} />
      {tab === 'map' && <MapView layout={l} />}
      {/* until a plan is uploaded there is no plot map: show the land to plan on instead */}
      {(tab === 'land' || (tab === 'map' && !l.versions.length)) && <div className={tab === 'map' ? 'mt' : ''}><LayoutLand projectId={l.project_id} layoutId={id} /></div>}
      {tab === 'mapping' && draft && <MappingEditor layout={l} version={draft} onSaved={bump} />}
      {tab === 'plots' && <LayoutPlots layout={l} onChange={bump} />}
      {tab === 'versions' && (
        <div className="card">
          <SimpleTable rows={l.versions} empty="No plan uploaded yet." columns={[
            { header: 'Version', render: v => `v${v.version_no}` }, { header: 'Status', render: v => <Badge value={v.status} /> },
            { header: 'File', render: v => <>{v.filename}{v.pdf_page ? <span className="muted"> (page {v.pdf_page})</span> : null}</> },
            { header: 'Mapped plots', key: 'mapped_count', num: true }, { header: 'Size (px)', render: v => `${v.image_width}×${v.image_height}` },
            { header: 'Uploaded', render: v => <>{dateTime(v.created_at)}<div className="small muted">{v.created_by_name}</div></> },
            { header: 'Remarks', key: 'remarks' },
          ]} />
        </div>
      )}
      {tab === 'info' && <div className="card card-pad"><DL items={[
        ['Project', l.project_name], ['Area unit', label(l.area_unit)], ['Total area', number(l.total_area)], ['Saleable area', number(l.saleable_area)],
        ['No. of layouts', l.layouts_count || 1],
        ['Facing', { N: 'North', E: 'East', S: 'South', W: 'West' }[l.facing] || 'Auto (from where it sits)'],
        ['Roads on sides', String(l.road_sides || '').split(',').filter(Boolean).map(k => ({ N: 'North', E: 'East', S: 'South', W: 'West' })[k]).join(', ') || 'Auto (from where it sits)'],
        ['Road area', number(l.road_area)], ['Park / OSR', number(l.park_area)], ['Common area', number(l.common_area)], ['Remarks', l.remarks],
      ]} /></div>}
      {tab === 'documents' && <div className="card card-pad"><DocumentsPanel entityType="LAYOUT" entityId={id} /></div>}
      {upload && <UploadPlanModal layout={l} onClose={() => setUpload(false)} onDone={() => { bump(); setTab(total ? 'mapping' : 'plots'); toast('Plan uploaded', 'success'); }} />}
      {publish && <PublishModal layout={l} version={publish} onClose={() => setPublish(null)} onDone={() => { bump(); setTab('map'); toast('Layout published', 'success'); }} />}
    </>
  );
}

function MapView({ layout }) {
  const { data, error, loading, reload } = useAsync(() => api.get(`/layouts/${layout.id}/map`), [layout.id]);
  const [sel, setSel] = useState(null);
  const [status, setStatus] = useState('');
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!data.version) return <div className="card empty">Upload a layout plan to see the interactive map.</div>;
  const plot = sel && data.plots.find(p => p.id.toLowerCase() === sel.toLowerCase());
  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) 300px' }}>
      <div className="card card-pad">
        <PlotMap version={data.version} regions={data.regions} plots={data.plots} selected={sel} onSelect={setSel} dim={status ? p => p.status === status : null}>
          <select className="input" style={{ width: 170, height: 28 }} value={status} onChange={e => setStatus(e.target.value)} aria-label="Highlight status">
            <option value="">Highlight: all</option>{PLOT_STATUS.map(s => <option key={s} value={s}>{label(s)}</option>)}
          </select>
          <span className="small muted">v{data.version.version_no} · {data.unmapped.length ? `${data.unmapped.length} unmapped` : 'all plots mapped'}</span>
        </PlotMap>
        <div className="mt"><Legend /></div>
      </div>
      <div className="card card-pad">
        {!plot ? <div className="muted">Tap a plot on the map to see details and act on it.</div> : (
          <div className="stack">
            <div className="row"><h2>Plot {plot.plot_label}</h2><Badge value={plot.sale_status || plot.status} /></div>
            <DL items={[['Area', `${number(plot.area_sqft)} sq.ft`], ['Size', plot.length_ft ? `${number(plot.length_ft)} × ${number(plot.width_ft)} ft` : null], ['Facing', label(plot.facing)],
              ['Road', plot.road_width_ft ? `${number(plot.road_width_ft)} ft` : null], ['Type', label(plot.plot_type)], ['Rate', `${money0(plot.special_rate || plot.standard_rate)}/sq.ft`],
              ['Value', money0((plot.special_rate || plot.standard_rate) * plot.area_sqft)], plot.customer_name && ['Customer', plot.customer_name], plot.hold_expiry && ['Hold until', dateTime(plot.hold_expiry)]]} />
            <PlotQuickActions plot={{ ...plot, layout_id: layout.id, project_id: layout.project_id }} layoutPublished={layout.status === 'PUBLISHED'} onChange={reload} />
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Upload plan (PDF page → PNG render) ---------- */
async function renderPdfPage(file, pageNo) {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  if (pageNo > doc.numPages) throw new Error(`The PDF has only ${doc.numPages} page(s)`);
  const page = await doc.getPage(pageNo);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(4, 3000 / Math.max(base.width, base.height));
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  return { blob, width: canvas.width, height: canvas.height, pages: doc.numPages, preview: canvas.toDataURL('image/jpeg', 0.5) };
}
const imageSize = file => new Promise((res, rej) => { const i = new Image(); i.onload = () => { res({ width: i.naturalWidth, height: i.naturalHeight }); URL.revokeObjectURL(i.src); }; i.onerror = rej; i.src = URL.createObjectURL(file); });

function UploadPlanModal({ layout, onClose, onDone }) {
  const [file, setFile] = useState(null);
  const [page, setPage] = useState(1);
  const [render, setRender] = useState(null);
  const [copy, setCopy] = useState(true);
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const isPdf = file?.type === 'application/pdf';
  const prev = layout.versions[0];
  useEffect(() => {
    setRender(null); setErr(null);
    if (!file || !isPdf) return;
    let live = true;
    renderPdfPage(file, page).then(r => live && setRender(r)).catch(e => live && setErr(e));
    return () => { live = false; };
  }, [file, page, isPdf]);
  const submit = async () => {
    if (!file) { setErr({ message: 'Choose a file' }); return; }
    setBusy(true); setErr(null);
    try {
      const file_id = await uploadFile(file);
      let body = { file_id, remarks, copy_mappings_from: copy && prev ? prev.id : null };
      if (isPdf) {
        const r = render || await renderPdfPage(file, page);
        const render_file_id = await uploadFile(new File([r.blob], file.name.replace(/\.pdf$/i, '') + `-p${page}.png`, { type: 'image/png' }));
        body = { ...body, render_file_id, pdf_page: page, image_width: r.width, image_height: r.height };
      } else body = { ...body, ...(await imageSize(file)) };
      await api.post(`/layouts/${layout.id}/versions`, body);
      onDone(); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title="Upload layout plan" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || (isPdf && !render)} onClick={submit}>{busy ? <Spinner /> : 'Upload'}</button></>}>
      <ErrorBox error={err} />
      <div className="stack">
        <Field label="Layout plan" required hint="PDF, JPG or PNG. The original file is kept; PDFs are rendered to an image for mapping.">
          <input type="file" className="input" accept=".pdf,.png,.jpg,.jpeg" onChange={e => { setFile(e.target.files[0] || null); setPage(1); }} style={{ paddingTop: 6 }} />
        </Field>
        {isPdf && <Field label="PDF page to use" hint={render ? `${render.pages} page(s) · rendered ${render.width}×${render.height}px` : 'Rendering…'}>
          <input type="number" className="input" min={1} value={page} onChange={e => setPage(Math.max(1, Number(e.target.value) || 1))} style={{ width: 120 }} />
        </Field>}
        {render && <img src={render.preview} alt="Page preview" style={{ maxWidth: '100%', border: '1px solid var(--border)', borderRadius: 6 }} />}
        {prev && <label className="check"><input type="checkbox" checked={copy} onChange={e => setCopy(e.target.checked)} /> Copy plot boundaries from v{prev.version_no} (adjust if the drawing changed)</label>}
        <Field label="Remarks"><input className="input" value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="e.g. Revised DTCP approval" /></Field>
      </div>
    </Modal>
  );
}

function PublishModal({ layout, version, onClose, onDone }) {
  const [err, setErr] = useState(null);
  const [allow, setAllow] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr(null);
    try { await api.post(`/layouts/${layout.id}/publish`, { version_id: version.id, allow_unmapped: allow }); onDone(); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Publish version ${version.version_no}`} size="narrow" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={go}>{busy ? <Spinner /> : 'Publish'}</button></>}>
      <p style={{ marginTop: 0 }}>Publishing locks this version's mapping and makes plots available for booking. {layout.current_version_id && 'The current published version will be superseded.'}</p>
      <ErrorBox error={err} />
      {err?.details?.unmapped && <label className="check"><input type="checkbox" checked={allow} onChange={e => setAllow(e.target.checked)} /> Publish anyway — unmapped plots stay bookable from the plot list</label>}
    </Modal>
  );
}

/* ---------- Mapping editor ---------- */
function MappingEditor({ layout, version, onSaved }) {
  const toast = useToast();
  const { data, error, loading } = useAsync(() => api.get(`/layouts/${layout.id}/map`, { version_id: version.id }), [layout.id, version.id]);
  const [maps, setMaps] = useState({});
  const [sel, setSel] = useState(null);
  const [mode, setMode] = useState('rect');
  const [draft, setDraft] = useState([]);
  const [hover, setHover] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  useEffect(() => { if (data) setMaps(Object.fromEntries(data.regions.map(r => [r.plot_id.toLowerCase(), r.polygon]))); }, [data]);
  useEffect(() => { const h = e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h); }, [dirty]);
  const plots = data?.plots || [];
  const regions = useMemo(() => Object.entries(maps).map(([plot_id, polygon]) => ({ plot_id, polygon })), [maps]);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!plots.length) return <div className="card empty">Add plots first (Plots tab → Add plot or Import from Excel), then map their boundaries here.</div>;

  const selKey = sel?.toLowerCase();
  const nextUnmapped = after => {
    const list = plots.filter(p => !maps[p.id.toLowerCase()] && p.id.toLowerCase() !== after);
    return list[0]?.id || null;
  };
  const commit = poly => {
    if (!selKey) { toast('Select a plot from the list first', 'error'); return; }
    setMaps(m => ({ ...m, [selKey]: poly })); setDraft([]); setDirty(true);
    setSel(nextUnmapped(selKey));
  };
  const onClick = p => {
    if (!selKey) { toast('Select a plot from the list first', 'error'); return; }
    if (mode === 'rect') {
      if (!draft.length) setDraft([p]);
      else { const [a] = draft; const poly = [[a[0], a[1]], [p[0], a[1]], [p[0], p[1]], [a[0], p[1]]]; if (Math.abs(p[0] - a[0]) < 0.002 || Math.abs(p[1] - a[1]) < 0.002) { setDraft([]); return; } commit(poly); }
    } else {
      if (draft.length >= 3) { const [fx, fy] = draft[0]; if (Math.hypot(fx - p[0], fy - p[1]) < 0.01) { commit(draft); return; } }
      setDraft(d => [...d, p]);
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/layouts/${layout.id}/map`, { version_id: version.id, mappings: Object.entries(maps).map(([plot_id, polygon]) => ({ plot_id, polygon })) });
      setDirty(false); toast(`Saved ${r.mapped} boundaries${r.unmapped ? ` · ${r.unmapped} unmapped` : ''}`, 'success'); onSaved?.();
    } catch (e) { toast(e.message + (e.details ? ` (${e.details.length} issue(s))` : ''), 'error'); } finally { setBusy(false); }
  };
  const ver = { ...data.version };
  const mappedCount = Object.keys(maps).length;
  const filtered = plots.filter(p => !q || p.plot_label.toLowerCase().includes(q.toLowerCase()));
  const preview = draft.length ? (mode === 'rect' && hover ? [[draft[0][0], draft[0][1]], [hover[0], draft[0][1]], [hover[0], hover[1]], [draft[0][0], hover[1]]] : hover ? [...draft, hover] : draft) : null;
  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) 260px' }}>
      <div className="card card-pad">
        <PlotMap version={ver} regions={regions} plots={plots} selected={sel} onSelect={id => { setSel(id); setDraft([]); }} cursor="crosshair"
          onCanvasClick={onClick} onCanvasMove={p => setHover(p)}
          svgExtra={(W, H, fs) => preview && <>
            <polyline points={preview.map(([x, y]) => `${x * W},${y * H}`).join(' ')} fill="rgba(31,111,235,.2)" stroke="#d1242f" strokeWidth={fs * 0.15} strokeDasharray={`${fs * 0.5}`} />
            {draft.map(([x, y], i) => <circle key={i} cx={x * W} cy={y * H} r={fs * 0.3} fill={i === 0 ? '#d1242f' : '#fff'} stroke="#d1242f" strokeWidth={fs * 0.1} />)}
          </>}>
          <span className="row">
            <button className={`btn sm ${mode === 'rect' ? 'primary' : ''}`} onClick={() => { setMode('rect'); setDraft([]); }}>Rectangle</button>
            <button className={`btn sm ${mode === 'poly' ? 'primary' : ''}`} onClick={() => { setMode('poly'); setDraft([]); }}>Polygon</button>
            {mode === 'poly' && draft.length > 0 && <button className="btn sm" onClick={() => setDraft(d => d.slice(0, -1))}>Undo point</button>}
            {mode === 'poly' && draft.length >= 3 && <button className="btn sm" onClick={() => commit(draft)}>Close shape</button>}
            {draft.length > 0 && <button className="btn sm" onClick={() => setDraft([])}>Cancel</button>}
            {selKey && maps[selKey] && <button className="btn sm danger" onClick={() => { setMaps(m => { const n = { ...m }; delete n[selKey]; return n; }); setDirty(true); }}>Remove boundary</button>}
          </span>
        </PlotMap>
        <p className="small muted">{mode === 'rect' ? 'Click two opposite corners of the plot.' : 'Click each corner; click the first point (or "Close shape") to finish.'} Selected plot: <strong>{plots.find(p => p.id.toLowerCase() === selKey)?.plot_label || 'none'}</strong></p>
      </div>
      <div className="card">
        <div className="card-head"><strong>{mappedCount}/{plots.length} mapped</strong><span className="actions"><button className="btn primary sm" disabled={!dirty || busy} onClick={save}>{busy ? <Spinner /> : 'Save'}</button></span></div>
        <div style={{ padding: 8 }}><input className="input" placeholder="Find plot…" value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="plot-list">
          {filtered.map(p => {
            const k = p.id.toLowerCase();
            return (
              <div key={p.id} className={`plot-item ${k === selKey ? 'sel' : ''}`} onClick={() => { setSel(p.id); setDraft([]); }}>
                <strong style={{ width: 60 }}>{p.plot_label}</strong><span className="small muted" style={{ flex: 1 }}>{number(p.area_sqft)} sq.ft</span>
                {maps[k] ? <span className="badge green">✓</span> : <span className="badge amber">—</span>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ---------- Plots of this layout (+ import) ---------- */
function LayoutPlots({ layout, onChange }) {
  const { can, readOnly } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [imp, setImp] = useState(false);
  const [key, setKey] = useState(0);
  return (
    <>
      <div className="row mb">
        <Link className="btn primary sm" to={`/plots/plan?layout_id=${layout.id}`}>Plan plots from the layout</Link>
        {!readOnly && can('plots.create') && <Link className="btn sm" to={`/plots/new?layout_id=${layout.id}`}>Add plot</Link>}
        {!readOnly && can('plots.create') && <button className="btn sm" onClick={() => setImp(true)}>Import from Excel</button>}
        <button className="btn sm" onClick={() => download('/plots/import/template').catch(e => toast(e.message, 'error'))}>Download template</button>
      </div>
      <DataTable path="/plots" params={{ layout_id: layout.id }} reloadKey={key} onRow={r => nav(`/plots/${r.id}`)} exportName="plots"
        filters={[{ name: 'status', type: 'select', label: 'Status', options: PLOT_STATUS.map(s => ({ value: s, label: label(s) })) }]}
        columns={[
          { header: 'Plot', key: 'plot_label', sort: 'site' }, { header: 'Size (ft)', render: r => r.length_ft ? `${number(r.length_ft)} × ${number(r.width_ft)}` : (r.dimensions_text || '-') },
          { header: 'Area (sq.ft)', num: true, sort: 'area', render: r => number(r.area_sqft) }, { header: 'Facing', render: r => label(r.facing) },
          { header: 'Type', render: r => label(r.plot_type) }, { header: 'Rate', num: true, render: r => money0(r.special_rate || r.standard_rate) },
          { header: 'Value', num: true, render: r => money0(r.plot_value) }, { header: 'Status', render: r => <Badge value={r.sale_status || r.status} /> }, { header: 'Customer', key: 'customer_name', hideSm: true },
        ]} />
      {imp && <ImportModal layout={layout} onClose={() => setImp(false)} onDone={() => { setKey(k => k + 1); onChange(); }} />}
    </>
  );
}

function ImportModal({ layout, onClose, onDone }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const send = async kind => {
    const fd = new FormData(); fd.append('file', file); fd.append('layout_id', layout.id);
    return request('POST', `/plots/import/${kind}`, { form: fd });
  };
  const doPreview = async () => { setBusy(true); setErr(null); try { setPreview(await send('preview')); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const doCommit = async () => {
    setBusy(true); setErr(null);
    try { const r = await send('commit'); toast(`Imported ${r.imported} plot(s)${r.skipped ? `, skipped ${r.skipped}` : ''}`, 'success'); onDone(); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title="Import plots from Excel" size="wide" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      {!preview ? <button className="btn primary" disabled={!file || busy} onClick={doPreview}>{busy ? <Spinner /> : 'Validate'}</button>
        : <button className="btn primary" disabled={!preview.valid || busy} onClick={doCommit}>{busy ? <Spinner /> : `Import ${preview.valid} valid row(s)`}</button>}
    </>}>
      <ErrorBox error={err} />
      <Field label="Excel file (.xlsx)" hint="Use the template. Columns: site_number, length_ft, width_ft, area_sqft, facing, road_width_ft, plot_type, standard_rate…">
        <input type="file" className="input" accept=".xlsx" onChange={e => { setFile(e.target.files[0] || null); setPreview(null); }} style={{ paddingTop: 6 }} />
      </Field>
      {preview && <>
        <div className="row mt mb"><span className="badge green">{preview.valid} valid</span>{preview.invalid > 0 && <span className="badge red">{preview.invalid} with errors (will be skipped)</span>}</div>
        <SimpleTable rows={preview.rows.slice(0, 300)} columns={[
          { header: 'Row', key: 'row' }, { header: 'Plot', key: 'site_number' }, { header: 'Area', num: true, render: r => number(r.area_sqft) },
          { header: 'Facing', render: r => label(r.facing) }, { header: 'Rate', num: true, render: r => money0(r.standard_rate) },
          { header: 'Result', render: r => r.errors.length ? <span className="small" style={{ color: 'var(--red)' }}>{r.errors.join('; ')}</span> : <span className="badge green">OK</span> },
        ]} />
      </>}
    </Modal>
  );
}
