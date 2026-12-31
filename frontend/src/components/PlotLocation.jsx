// Where a saved / booked plot is: the project's land with its layouts (the plot's layout marked),
// then the layout's plot plan with the plot highlighted and its measurements. Used on the plot and booking pages.
import { api } from '../lib/api.js';
import { label, number } from '../lib/format.js';
import { ProjectLand3D } from './Land3D.jsx';
import PlotPlan from './PlotPlan.jsx';
import { useAsync } from './ui.jsx';

/** plots: plot records with at least id, layout_id, project_id, site_number (as /plots/:id returns).
 *  planOnly: only the layout's plot plan, without the project's land above it (the Sell plot page). */
export function PlotLocationView({ plots, planOnly = false }) {
  const projectId = planOnly ? null : plots[0]?.project_id;
  const { data: project } = useAsync(() => (projectId ? api.get(`/projects/${projectId}`) : Promise.resolve(null)), [projectId]);
  if (!plots.length) return null;

  // one plan per layout the plots are in
  const byLayout = new Map();
  plots.forEach(p => {
    const k = String(p.layout_id).toLowerCase();
    if (!byLayout.has(k)) byLayout.set(k, { layoutId: p.layout_id, layoutName: p.layout_name, plots: [] });
    byLayout.get(k).plots.push(p);
  });
  const names = list => list.map(p => p.plot_label || p.site_number).join(', ');
  const plural = plots.length > 1;

  // only the part of the layout a plot is in is marked
  const byPart = new Map();
  plots.forEach(p => { const k = `${String(p.layout_id).toLowerCase()}|${Number(p.layout_part) || 1}`; byPart.set(k, [...(byPart.get(k) || []), p]); });
  const current = Object.fromEntries([...byPart.entries()].map(([k, list]) => [k, `plot${list.length > 1 ? 's' : ''} ${names(list)} here`]));
  const projectView = project
    ? <ProjectLand3D project={project} focusIds={plots.map(p => p.id)} current={current} height={360}
        title={`${project.name} · ${number(project.total_area)} ${label(project.area_unit || 'ACRE').toLowerCase()}`} />
    : null;

  return (
    <div className="card card-pad stack mt">
      <div>
        <h2 style={{ margin: 0 }}>Location of plot{plural ? 's' : ''} {names(plots)}</h2>
        <div className="small muted">{plots[0].project_name}{[...byLayout.values()].map(g => ` · ${g.layoutName || 'Layout'}`).join('')}</div>
      </div>
      {projectView}
      {[...byLayout.values()].map(g => (
        <PlotPlan key={g.layoutId} values={{ layout_id: g.layoutId }} focusIds={g.plots.map(p => p.id)}
          title={`Plot${g.plots.length > 1 ? 's' : ''} ${names(g.plots)} in ${g.layoutName || 'the layout'}`} />
      ))}
    </div>
  );
}

/** Same, starting from plot ids (fetches each plot). */
export default function PlotLocation({ plotIds, planOnly }) {
  const key = (plotIds || []).join(',');
  const { data } = useAsync(() => (key ? Promise.all(plotIds.map(id => api.get(`/plots/${id}`))) : Promise.resolve([])), [key]);
  if (!data?.length) return null;
  return <PlotLocationView plots={data} planOnly={planOnly} />;
}
