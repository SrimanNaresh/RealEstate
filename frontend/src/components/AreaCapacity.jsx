// Land-area capacity: project → layouts → plots. Mirrors backend/src/services/area.js.
import { api } from '../lib/api.js';
import { acres, sqft, toSqft } from '../lib/format.js';
import { useAsync } from './ui.jsx';

/** Used-vs-total bar with a one-line summary. Over capacity turns red. */
export function CapacityBar({ total, used, usedLabel, title }) {
  const over = used > total + 0.5;
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  const left = total - used;
  return (
    <div className="stack" style={{ gap: 6 }}>
      {title && <h3 style={{ margin: 0 }}>{title}</h3>}
      <div className={`stackbar ${over ? 'over' : ''}`} role="img" aria-label={`${Math.round(pct)}% used`}>
        <span style={{ width: `${pct}%`, background: over ? 'var(--red)' : 'var(--brand)' }} />
      </div>
      <div className="small">
        <strong>{sqft(used)}</strong> {usedLabel} of <strong>{sqft(total)}</strong> ({acres(total)}) ·{' '}
        {over ? <span style={{ color: 'var(--red)' }}>over by {sqft(-left)}</span> : <span style={{ color: 'var(--green)' }}>{sqft(left)} left</span>}
      </div>
    </div>
  );
}

/** Project page: how much of the project's land its layouts use. */
export function ProjectAreaCard({ area }) {
  if (!area) return null;
  if (area.total_sqft === null) return <div className="alert info">Enter the project's <strong>Total area</strong> to track how much land is left for layouts.</div>;
  return (
    <div className="card card-pad mb">
      <CapacityBar title="Land allocated to layouts" total={area.total_sqft} used={area.allocated_sqft} usedLabel="in layouts" />
      {area.layouts_without_area > 0 && <div className="small muted mt">{area.layouts_without_area} layout(s) have no total area entered and are not counted.</div>}
    </div>
  );
}

/** Layout page: how much of the saleable area is divided into plots, and roughly how many more plots fit. */
export function LayoutAreaCard({ area }) {
  if (!area) return null;
  if (area.saleable_sqft === null) return <div className="alert info">Enter the layout's <strong>Total area</strong> to track how much is left for plots.</div>;
  const avg = area.plots_count ? area.plotted_sqft / area.plots_count : null;
  const more = avg && area.remaining_sqft > 0 ? Math.floor(area.remaining_sqft / avg) : 0;
  return (
    <div className="card card-pad mb">
      <CapacityBar title="Saleable area divided into plots" total={area.saleable_sqft} used={area.plotted_sqft} usedLabel={`in ${area.plots_count} plot${area.plots_count === 1 ? '' : 's'}`} />
      {avg && area.remaining_sqft > 0 && <div className="small muted mt">Room for about <strong>{more}</strong> more plot{more === 1 ? '' : 's'} at the current average size ({sqft(avg)}).</div>}
    </div>
  );
}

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
