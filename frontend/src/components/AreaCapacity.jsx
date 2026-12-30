// Land-area capacity: project → layouts → plots. Mirrors backend/src/services/area.js.
import { api } from '../lib/api.js';
import { acres, sqft, toSqft } from '../lib/format.js';
import { useAsync } from './ui.jsx';

const Line = ({ ok, children }) => <div className="small" style={{ color: ok ? 'var(--muted)' : 'var(--red)' }}>{ok ? '✓' : '✕'} {children}</div>;

/** Live check under the layout form: the layout vs what is left of the project. quiet: only when the layout does not fit. */
export function LayoutFormCheck({ values, layoutId, quiet = false }) {
  const projectId = values.project_id;
  const { data: p } = useAsync(() => (projectId ? api.get(`/projects/${projectId}`) : Promise.resolve(null)), [projectId]);
  const unit = values.area_unit || 'SQFT';
  const total = Number(values.total_area) || 0;
  const lines = [];
  if (p) {
    const projTotal = toSqft(p.total_area, p.area_unit || 'ACRE');
    if (projTotal > 0) {
      const others = (p.layouts || []).filter(l => l.status !== 'ARCHIVED' && (!layoutId || l.id.toLowerCase() !== layoutId.toLowerCase()))
        .reduce((s, l) => s + (toSqft(l.total_area, l.area_unit) || 0), 0);
      const left = projTotal - others;
      const mine = toSqft(total, unit) || 0;
      if (!quiet || mine > left + 0.5) lines.push(<Line key="proj" ok={mine <= left + 0.5}>Project <strong>{p.name}</strong>: {sqft(Math.max(left, 0))} left for this layout ({acres(Math.max(left, 0))}){mine ? `, this layout uses ${sqft(mine)}` : ''}</Line>);
    } else if (!quiet) lines.push(<Line key="proj" ok>Project <strong>{p.name}</strong> has no total area entered, so layouts are not limited.</Line>);
  }
  return lines.length ? <div className="stack mt" style={{ gap: 4 }}>{lines}</div> : null;
}

/** Live check under the plot form: plot area vs the layout's remaining saleable area. quiet: only when the plot does not fit. */
export function PlotFormCheck({ values, plotId, originalArea = 0, quiet = false }) {
  const layoutId = values.layout_id;
  const { data: l } = useAsync(() => (layoutId ? api.get(`/layouts/${layoutId}`) : Promise.resolve(null)), [layoutId]);
  if (!l?.area) return null;
  const a = l.area;
  if (a.saleable_sqft === null) return quiet ? null : <div className="stack mt"><Line ok>Layout <strong>{l.name}</strong> has no saleable area entered, so plots are not limited.</Line></div>;
  const area = !values.is_irregular && values.length_ft && values.width_ft ? values.length_ft * values.width_ft : Number(values.area_sqft) || 0;
  const left = a.remaining_sqft + (plotId ? Number(originalArea) || 0 : 0);
  if (quiet && area <= left + 0.5) return null;
  return (
    <div className="stack mt" style={{ gap: 4 }}>
      <Line ok={area <= left + 0.5}>Layout <strong>{l.name}</strong>: {sqft(Math.max(left, 0))} of saleable area left{area ? `, this plot uses ${sqft(area)}` : ''}{area > left + 0.5 ? ' — does not fit' : ''}</Line>
    </div>
  );
}
