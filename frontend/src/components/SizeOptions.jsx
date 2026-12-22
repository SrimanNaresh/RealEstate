// Plot size options for one layout: for each breadth × length, how many plots fit, the free space left after them,
// and how many smaller plots fit in that free space (lib/plotSplit.js sizeOptions). Used on Plan plots and Add plot.
import { number } from '../lib/format.js';
import { toUnit } from '../lib/plotSplit.js';

const UNIT_WORD = { SQFT: 'sq.ft', CENT: 'cents' };
const fmtU = (sqft, unit) => `${number(Math.round(toUnit(sqft, unit) * 100) / 100)} ${UNIT_WORD[unit] || 'sq.ft'}`;
/**
 * For the picked layout: how many plots each size gives, the free space left, and how many smaller plots fit in that
 * free space. "Use" applies a size; "Use + fill" also fills the free space with the suggested smaller plots.
 */
export default function SizeOptions({ options, layoutNo, heading = null, unit = 'SQFT', cfg = null, current = null, onUse, canFill = true, note = null }) {
  if (!options.length) return null;
  const best = options.reduce((a, o) => (o.plotted + (o.fill?.plotted || 0) > a.plotted + (a.fill?.plotted || 0) ? o : a), options[0]);
  const isCur = o => (current ? Number(current.w) === o.w && Number(current.d) === o.d : cfg?.mode === 'dims' && cfg.widFt === o.w && cfg.lenFt === o.d);
  return (
    <div className="card mb">
      <div className="card-head"><h2>Plot sizes for {heading || `Layout ${layoutNo}`}</h2>
        <span className="small muted">Breadth × length in ft. Free space is what is left after the plots (after roads and drains); it can be filled with smaller plots</span></div>
      {note && <div className="small muted" style={{ padding: '0 16px 8px' }}>{note}</div>}
      <div className="table-wrap" style={{ maxHeight: 360 }}>
        <table className="table">
          <thead><tr><th>Plot size</th><th className="num">Each plot</th><th className="num">Plots</th><th className="num">In plots</th><th className="num">Free space left</th>
            <th>More plots in the free space</th><th></th></tr></thead>
          <tbody>
            {options.map(o => (
              <tr key={`${o.w}x${o.d}`} style={isCur(o) ? { background: '#fff4e6' } : undefined}>
                <td><strong>{o.w} × {o.d} ft</strong>{o.rows && <div className="small muted">{o.rows === 'ew' ? 'rows east–west, N/S facing' : 'rows north–south, E/W facing'}</div>}{o === best && <span className="badge" style={{ marginLeft: 6 }}>most area sold</span>}</td>
                <td className="num">{fmtU(o.sqft, unit)}</td>
                <td className="num"><strong>{o.count}</strong></td>
                <td className="num">{fmtU(o.plotted, unit)}</td>
                <td className="num">{fmtU(o.left, unit)}</td>
                <td>{o.fill ? <>+ <strong>{o.fill.count}</strong> plots of {o.fill.w} × {o.fill.d} ft <span className="small muted">· then {fmtU(o.fill.left, unit)} free · {o.count + o.fill.count} plots in all</span></>
                  : <span className="small muted">{o.left > 0 ? 'No smaller plot fits' : '-'}</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button type="button" className="btn sm" onClick={() => onUse(o, false)}>Use</button>
                  {canFill && o.fill && <button type="button" className="btn sm" style={{ marginLeft: 4 }} onClick={() => onUse(o, true)}>Use + fill</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
