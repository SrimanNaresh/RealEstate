// Land-area capacity rules.
//   project.total_area  >= sum of its layouts' total_area   (archived layouts excluded)
//   layout.total_area   >= saleable + road + park + common
//   layout.saleable_area >= sum of its plots' area_sqft
// Every area is converted to sq.ft before comparing, because projects, layouts and plots use different units.
// A parent with no area entered (null / 0) sets no limit.
import { unprocessable } from '../utils/errors.js';

export const SQFT_PER_UNIT = { SQFT: 1, SQM: 10.7639104, ACRE: 43560, CENT: 435.6, HECTARE: 107639.104, ARE: 1076.39104, GROUND: 2400 };
const EPS = 0.5; // sq.ft tolerance for unit-conversion rounding

export const toSqft = (value, unit) => {
  if (value === null || value === undefined || value === '') return null;
  return Number(value) * (SQFT_PER_UNIT[String(unit || 'SQFT').toUpperCase()] ?? 1);
};
const fmt = n => Math.round(n).toLocaleString('en-IN');
const has = n => n !== null && n > 0;

/** Project capacity. lock=true takes an update lock on the project row (call inside a transaction). */
export async function projectArea(runner, projectId, { excludeLayoutId = null, lock = false } = {}) {
  const p = await runner.one(`SELECT total_area, area_unit FROM projects ${lock ? 'WITH (UPDLOCK, ROWLOCK)' : ''} WHERE id=@p`, { p: projectId });
  const layouts = await runner.query(`SELECT id, total_area, area_unit FROM layouts WHERE project_id=@p AND status<>'ARCHIVED'`, { p: projectId });
  const others = layouts.filter(l => !excludeLayoutId || l.id.toLowerCase() !== String(excludeLayoutId).toLowerCase());
  const total = toSqft(p?.total_area, p?.area_unit || 'ACRE');
  const allocated = others.reduce((s, l) => s + (toSqft(l.total_area, l.area_unit) || 0), 0);
  return {
    total_sqft: has(total) ? total : null,
    allocated_sqft: allocated,
    remaining_sqft: has(total) ? total - allocated : null,
    layouts_without_area: others.filter(l => !(Number(l.total_area) > 0)).length,
  };
}

/** Layout capacity. lock=true takes an update lock on the layout row (call inside a transaction). */
export async function layoutArea(runner, layoutId, { excludePlotId = null, lock = false } = {}) {
  const l = await runner.one(`SELECT saleable_area, area_unit FROM layouts ${lock ? 'WITH (UPDLOCK, ROWLOCK)' : ''} WHERE id=@l`, { l: layoutId });
  const agg = await runner.one(`SELECT COALESCE(SUM(area_sqft),0) AS plotted, COUNT(*) AS n FROM plots WHERE layout_id=@l ${excludePlotId ? 'AND id<>@x' : ''}`,
    { l: layoutId, x: excludePlotId });
  const saleable = toSqft(l?.saleable_area, l?.area_unit);
  const plotted = Number(agg.plotted) || 0;
  return {
    saleable_sqft: has(saleable) ? saleable : null,
    plotted_sqft: plotted,
    plots_count: Number(agg.n) || 0,
    remaining_sqft: has(saleable) ? saleable - plotted : null,
  };
}

/** saleable + road + park + common must not exceed the layout's total area. */
export function assertLayoutParts(b) {
  const total = Number(b.total_area) || 0;
  if (!total) return;
  const parts = ['saleable_area', 'road_area', 'park_area', 'common_area'].reduce((s, k) => s + (Number(b[k]) || 0), 0);
  if (parts > total + 1e-6) {
    const u = String(b.area_unit || 'SQFT').toLowerCase();
    throw unprocessable(`Saleable + road + park + common area (${fmt(parts)} ${u}) is more than the layout's total area (${fmt(total)} ${u}).`);
  }
}

/** The layout must fit in what is left of its project. Run inside a transaction. */
export async function assertLayoutFitsProject(tx, b, excludeLayoutId = null) {
  const area = toSqft(b.total_area, b.area_unit);
  const cap = await projectArea(tx, b.project_id, { excludeLayoutId, lock: true });
  if (cap.total_sqft === null || !has(area)) return;
  if (area > cap.remaining_sqft + EPS) {
    throw unprocessable(`This layout (${fmt(area)} sq.ft) does not fit in the project. Project total ${fmt(cap.total_sqft)} sq.ft, `
      + `already allocated to other layouts ${fmt(cap.allocated_sqft)} sq.ft, remaining ${fmt(Math.max(cap.remaining_sqft, 0))} sq.ft.`);
  }
}

/** A layout's saleable area cannot drop below the area already divided into plots. */
export async function assertSaleableCoversPlots(runner, layoutId, b) {
  const saleable = toSqft(b.saleable_area, b.area_unit);
  if (!has(saleable)) return;
  const cap = await layoutArea(runner, layoutId);
  if (cap.plotted_sqft > saleable + EPS) {
    throw unprocessable(`Saleable area (${fmt(saleable)} sq.ft) is less than the area already divided into plots (${fmt(cap.plotted_sqft)} sq.ft in ${cap.plots_count} plots).`);
  }
}

/** A project's total area cannot drop below what its layouts already use. */
export async function assertProjectCoversLayouts(runner, projectId, b) {
  const total = toSqft(b.total_area, b.area_unit || 'ACRE');
  if (!has(total)) return;
  const cap = await projectArea(runner, projectId);
  if (cap.allocated_sqft > total + EPS) {
    throw unprocessable(`Project total area (${fmt(total)} sq.ft) is less than the area already allocated to its layouts (${fmt(cap.allocated_sqft)} sq.ft).`);
  }
}

/** Adding `addSqft` of plots must fit in the layout's remaining saleable area. Run inside a transaction. */
export async function assertPlotsFitLayout(tx, layoutId, addSqft, excludePlotId = null) {
  const cap = await layoutArea(tx, layoutId, { excludePlotId, lock: true });
  if (cap.saleable_sqft === null) return;
  if (addSqft > cap.remaining_sqft + EPS) {
    throw unprocessable(`Not enough saleable area in this layout for ${fmt(addSqft)} sq.ft. Saleable ${fmt(cap.saleable_sqft)} sq.ft, `
      + `already in plots ${fmt(cap.plotted_sqft)} sq.ft, remaining ${fmt(Math.max(cap.remaining_sqft, 0))} sq.ft.`);
  }
}
