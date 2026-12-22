import { SIDES, SIDE_NAME, sidesOf } from '../lib/layoutAccess.js';

/** Which sides touch a road: four toggles, saved as 'N,E,S,W' letters (null when none). */
export default function RoadSides({ value, onChange, label = 'Roads on sides' }) {
  const on = new Set(sidesOf(value));
  const toggle = k => { const n = new Set(on); if (n.has(k)) n.delete(k); else n.add(k); onChange(SIDES.filter(s => n.has(s)).join(',') || null); };
  return (
    <div className="land3d-seg" role="group" aria-label={label}>
      {SIDES.map(k => (
        <button key={k} type="button" className={`btn sm ${on.has(k) ? 'primary' : ''}`} aria-pressed={on.has(k)} onClick={() => toggle(k)}>{SIDE_NAME[k]}</button>
      ))}
    </div>
  );
}
