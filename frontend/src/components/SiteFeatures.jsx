// Palette and settings for the decorations on a project's site plan (park, drainage, street lights, entrance arch,
// road width between layouts). Used by Land3D on the layout screen; the data shape is in lib/siteFeatures.js.
import { number } from '../lib/format.js';
import { DEFAULT_ROAD_FT, FEATURE_TYPES, archAtGate, SQFT_PER_CENT, parkSqft } from '../lib/siteFeatures.js';

/** Items to drag onto the site plan (or click to drop one in the middle). */
export function FeaturePalette({ onAdd, view }) {
  return (
    <div className="site-palette" role="toolbar" aria-label="Add to the site plan">
      <span className="small muted">Drag onto the plan:</span>
      {FEATURE_TYPES.map(f => (
        <button key={f.type} type="button" className="btn sm site-chip" draggable title={`${f.tip}. Or click to add it in the middle.`}
          onDragStart={e => { e.dataTransfer.setData('application/x-site-item', f.type); e.dataTransfer.setData('text/plain', f.type); e.dataTransfer.effectAllowed = 'copy'; }}
          onClick={() => onAdd(f.type)}>
          <span aria-hidden="true">{f.icon}</span> {f.label}
        </button>
      ))}
      {view !== 'plan' && <span className="small muted">Switch to Site plan to drag and move items.</span>}
    </div>
  );
}

const num = v => (v === '' || v === null || v === undefined ? null : Number(v));
function NumberBox({ value, onChange, min = 0, step = 'any', label, width = 90, placeholder }) {
  return <input type="number" inputMode="decimal" className="input sm" style={{ width }} aria-label={label} value={value ?? ''} min={min} step={step} placeholder={placeholder}
    onChange={e => onChange(num(e.target.value))} />;
}

/**
 * feats: { roadWidthFt, arch, items }. onChange(next). selected / onSelect: the item picked on the plan.
 * onFill(type): drains or lights along every road of every layout. hasRoads: whether any layout has a road.
 * inForm: under the layout form's fields, which already have the road width.
 */
export default function SiteFeaturesPanel({ feats, onChange, selected, onSelect, onFill, hasRoads, inForm = false }) {
  const set = patch => onChange({ ...feats, ...patch });
  const setItem = (id, patch) => set({ items: feats.items.map(it => (it.id === id ? { ...it, ...patch } : it)) });
  const remove = id => { set({ items: feats.items.filter(it => it.id !== id) }); if (selected === id) onSelect(null); };
  const removeAll = type => set({ items: feats.items.filter(it => it.type !== type) });
  const parks = feats.items.filter(it => it.type === 'park');
  const drains = feats.items.filter(it => it.type === 'drain');
  const lights = feats.items.filter(it => it.type === 'light');
  const sel = feats.items.find(it => it.id === selected);
  const drainFt = drains.reduce((s, d) => s + (Number(d.lenFt) || 0), 0);
  const parkTotal = parks.reduce((s, p) => s + parkSqft(p), 0);
  const rw = feats.roadWidthFt;
  return (
    <div className={`site-features${inForm ? ' in-form' : ''}`}>
      {!inForm && <div className="site-feature">
        <strong>Road width</strong>
        <span className="small muted">All layouts</span>
        <NumberBox value={rw && Number(rw.toFixed(2))} min={5.9} label="Road width in feet, for the roads of all layouts" placeholder={String(DEFAULT_ROAD_FT)} onChange={v => set({ roadWidthFt: v })} /> <span className="small">ft</span>
        <span className="small muted">≈ {number(Math.round((rw || DEFAULT_ROAD_FT) * 0.3048 * 10) / 10)} m{rw ? '' : ' (default)'}</span>
      </div>}

      <div className={`site-feature${selected === 'arch' ? ' selected' : ''}`}>
        <strong>⛩ Entrance arch</strong>
        {feats.arch ? (
          <>
            <span className="small muted">Width</span>
            <NumberBox value={feats.arch.widthFt} min={5} label="Arch width in feet" onChange={v => set({ arch: { ...feats.arch, widthFt: v } })} /> <span className="small">ft</span>
            <span className="small muted">Height</span>
            <NumberBox value={feats.arch.heightFt} min={5} label="Arch height in feet" onChange={v => set({ arch: { ...feats.arch, heightFt: v } })} /> <span className="small">ft</span>
            {archAtGate(feats.arch) ? <span className="small muted">Over the main entrance</span> : (
              <>
                <div className="land3d-seg" role="group" aria-label="Arch spans">
                  <button type="button" className={`btn sm ${feats.arch.dir !== 'v' ? 'primary' : ''}`} aria-pressed={feats.arch.dir !== 'v'} onClick={() => set({ arch: { ...feats.arch, dir: 'h' } })} title="For a road running north – south">Spans West – East</button>
                  <button type="button" className={`btn sm ${feats.arch.dir === 'v' ? 'primary' : ''}`} aria-pressed={feats.arch.dir === 'v'} onClick={() => set({ arch: { ...feats.arch, dir: 'v' } })} title="For a road running west – east">Spans North – South</button>
                </div>
                <button type="button" className="btn sm" onClick={() => set({ arch: { widthFt: feats.arch.widthFt, heightFt: feats.arch.heightFt } })}>Back to main entrance</button>
              </>
            )}
            <button type="button" className="btn sm" onClick={() => { set({ arch: null }); if (selected === 'arch') onSelect(null); }}>Remove</button>
          </>
        ) : <span className="small muted">Drag the arch onto the plan where it should stand; dropped near the main entrance it sits over the gate.</span>}
      </div>

      <div className="site-feature">
        <strong>🌳 Parks</strong>
        {parks.length ? <span className="small muted">{parks.length} · {number(Math.round(parkTotal))} sq.ft · {number(Math.round((parkTotal / SQFT_PER_CENT) * 100) / 100)} cents</span>
          : <span className="small muted">Drag a park onto the plan, then set its area.</span>}
      </div>
      {parks.map((p, i) => {
        const sq = parkSqft(p);
        return (
          <div key={p.id} className={`site-feature sub${selected === p.id ? ' selected' : ''}`} onClick={() => onSelect(p.id)}>
            <span className="small">Park {i + 1}</span>
            <NumberBox value={p.area} min={0} label={`Park ${i + 1} area`} onChange={v => setItem(p.id, { area: v })} />
            <select className="input sm" style={{ width: "auto" }} aria-label={`Park ${i + 1} area unit`} value={p.unit || 'SQFT'}
              onChange={e => { // keep the same land: convert the number to the new unit
                const unit = e.target.value;
                setItem(p.id, { unit, area: sq ? Math.round((unit === 'CENT' ? sq / SQFT_PER_CENT : sq) * 100) / 100 : p.area });
              }}>
              <option value="SQFT">sq.ft</option>
              <option value="CENT">cents</option>
            </select>
            {sq > 0 && <span className="small muted">= {p.unit === 'CENT' ? `${number(Math.round(sq))} sq.ft` : `${number(Math.round((sq / SQFT_PER_CENT) * 100) / 100)} cents`} · about {number(Math.round(Math.sqrt(sq)))} × {number(Math.round(Math.sqrt(sq)))} ft</span>}
            <button type="button" className="btn sm" onClick={e => { e.stopPropagation(); remove(p.id); }}>Remove</button>
          </div>
        );
      })}

      <div className="site-feature">
        <strong>💧 Drainage</strong>
        <span className="small muted">{drains.length ? `${drains.length} drain${drains.length === 1 ? '' : 's'} · ${number(Math.round(drainFt))} ft` : 'None yet'}</span>
        {hasRoads && <button type="button" className="btn sm" onClick={() => onFill('drain')} title="One drain along every road side of every layout (replaces the drains placed so far)">Along all roads</button>}
        {drains.length > 0 && <button type="button" className="btn sm" onClick={() => removeAll('drain')}>Remove all</button>}
      </div>
      {sel?.type === 'drain' && (
        <div className="site-feature sub selected">
          <span className="small">Selected drain</span>
          <span className="small muted">Length</span>
          <NumberBox value={sel.lenFt} min={1} label="Drain length in feet" onChange={v => setItem(sel.id, { lenFt: v })} /> <span className="small">ft</span>
          <div className="land3d-seg" role="group" aria-label="Drain direction">
            <button type="button" className={`btn sm ${sel.dir !== 'v' ? 'primary' : ''}`} aria-pressed={sel.dir !== 'v'} onClick={() => setItem(sel.id, { dir: 'h' })}>West – East</button>
            <button type="button" className={`btn sm ${sel.dir === 'v' ? 'primary' : ''}`} aria-pressed={sel.dir === 'v'} onClick={() => setItem(sel.id, { dir: 'v' })}>North – South</button>
          </div>
          <button type="button" className="btn sm" onClick={() => remove(sel.id)}>Remove</button>
        </div>
      )}

      <div className="site-feature">
        <strong>💡 Street lights</strong>
        <span className="small muted">{lights.length ? `${lights.length} light${lights.length === 1 ? '' : 's'}` : 'None yet'}</span>
        {hasRoads && <button type="button" className="btn sm" onClick={() => onFill('light')} title="Lights about every 80 ft along every road (replaces the lights placed so far)">Along all roads</button>}
        {lights.length > 0 && <button type="button" className="btn sm" onClick={() => removeAll('light')}>Remove all</button>}
        {sel?.type === 'light' && <button type="button" className="btn sm" onClick={() => remove(sel.id)}>Remove selected light</button>}
      </div>
      <div className="small muted">Click an item on the plan to pick it; drag it to move it. Saved with the layout, for the whole project.</div>
    </div>
  );
}
