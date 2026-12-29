// Plot numbers restart at 1 in each layout ("part") a layout record is split into, so a number alone may name several plots.

export const isSplit = layout => Number(layout?.layouts_count) > 1;
export const partOf = plot => Number(plot?.layout_part) || 1; // saved without a part: the first one

/**
 * SQL: joins the name a plot is shown by as `pln.plot_label`: "L2-01" (Layout 2 as numbered on the project's site plan, plot 1)
 * when its layout is split, else just its number. a: the alias of `plots` in the query (may come from a LEFT JOIN).
 */
export const plotLabel = a => `OUTER APPLY (SELECT CASE WHEN COALESCE(ly.layouts_count,1) > 1 THEN CONCAT('L',
    COALESCE(${a}.layout_part,1) + COALESCE((SELECT SUM(COALESCE(lo.layouts_count,1)) FROM layouts lo WHERE lo.project_id=ly.project_id AND lo.status<>'ARCHIVED' AND lo.layout_code < ly.layout_code),0),
    '-', CASE WHEN LEN(${a}.site_number)=1 THEN '0' END, ${a}.site_number) ELSE ${a}.site_number END AS plot_label FROM layouts ly WHERE ly.id=${a}.layout_id) pln`;

/**
 * The lowest plot number free in one part (gaps first), as the plan numbers its free plots (frontend lib/plotPlan.js takenNumbers).
 * plots: the layout's plots { site_number, layout_part }. A part numbered on from another one (17, 18 … after 1–16) keeps doing so.
 */
export function nextPlotNumber(plots, part, layout) {
  const num = p => Number(p.site_number), ok = n => Number.isInteger(n) && n > 0;
  const own = plots.filter(p => !isSplit(layout) || partOf(p) === part).map(num).filter(ok), first = own.length ? Math.min(...own) : 0;
  const used = new Set([...own, ...plots.map(num).filter(n => ok(n) && n < first)]);
  let n = 1;
  while (used.has(n)) n++;
  return String(n);
}
