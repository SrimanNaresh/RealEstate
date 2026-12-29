// Saving the plots drawn on the Add plot plan in one go, next to the layout's plots already saved (none is replaced).
import { conflict, unprocessable } from '../utils/errors.js';
import { round4 } from '../utils/money.js';
import { SQFT_PER_UNIT, assertPlotsFitLayout } from './area.js';
import { isSplit } from './plotNumbers.js';

const walkSqft = part => (part?.walk?.at || []).reduce((s, q) => s + q[2] * q[3], 0);

/**
 * Run inside a transaction. layout: the layouts row. plots: [{ site_number, length_ft, width_ft, area_sqft, facing, road_width_ft, standard_rate, area_unit }].
 * part: which layout of a split layout. area: { w, d } of that part inside its roads (ft); placed: { [site_number]: [x, z, w, d, facing] },
 * resize: [{ id, width_ft, length_ft, area_sqft, area_unit }] saved plots of the layout that get a new size; locked: ids of plots in use, which may not.
 * walk: { ft, mode, at: [[x, z, w, d]] } the internal walkway between the plots (null: none); its land moves from the layout's saleable to its common area.
 * where every plot sits in it. Kept in layouts.plot_plan.placed, so the plots are drawn again where they were planned.
 */
export async function addPlannedPlots(tx, { tenantId, userId, layout: l, part, area, placed, walk = null, plots, resize = [], locked = [] }) {
  const old = resize.length ? new Map((await tx.query('SELECT id, site_number, status, width_ft, length_ft, area_sqft, area_unit FROM plots WITH (UPDLOCK, HOLDLOCK) WHERE layout_id=@l', { l: l.id }))
    .map(p => [p.id.toLowerCase(), p])) : new Map();
  const inUse = new Set(locked.map(x => String(x).toLowerCase()));
  resize.forEach(p => {
    const o = old.get(p.id.toLowerCase());
    if (!o) throw conflict('A saved plot on the plan is no longer in this layout. Reload the page to see the latest plots.');
    if (o.status !== 'AVAILABLE' || inUse.has(o.id.toLowerCase())) throw unprocessable(`Plot ${o.site_number} is in use (held, booked, or linked to an enquiry, visit or document), so its size cannot change here. Untick the saved plots and save again.`);
  });
  const cur = await tx.one('SELECT plot_plan, saleable_area, common_area, area_unit FROM layouts WITH (UPDLOCK, ROWLOCK) WHERE id=@l', { l: l.id });
  let plan = {};
  try { plan = JSON.parse(cur?.plot_plan || '{}') || {}; } catch { /* unreadable: start again */ }
  const next = { w: area.w, d: area.d, at: placed, ...(walk ? { walk } : {}) };
  const more = (walkSqft(next) - walkSqft(plan.placed?.[part])) / (SQFT_PER_UNIT[String(cur.area_unit || 'SQFT').toUpperCase()] ?? 1);
  if (Math.abs(more) > 1e-9 && Number(cur.saleable_area) > 0) {
    const common = Math.max(0, round4((Number(cur.common_area) || 0) + more)), saleable = round4(Number(cur.saleable_area) - (common - (Number(cur.common_area) || 0)));
    if (saleable <= 0) throw unprocessable('The internal walkway takes all the saleable area left in this layout.');
    await tx.exec('UPDATE layouts SET saleable_area=@sa, common_area=@ca WHERE id=@l AND tenant_id=@t', { sa: saleable, ca: common || null, l: l.id, t: tenantId });
  }
  const oldArea = resize.reduce((s, p) => s + Number(old.get(p.id.toLowerCase()).area_sqft), 0);
  await assertPlotsFitLayout(tx, l.id, [...plots, ...resize].reduce((s, p) => s + p.area_sqft, 0) - oldArea); // also locks the layout
  for (const p of resize) {
    await tx.exec(`UPDATE plots SET width_ft=@w, length_ft=@d, area_sqft=@a, area_unit=@au, updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@id AND layout_id=@l AND tenant_id=@t`,
      { w: round4(p.width_ft), d: round4(p.length_ft), a: round4(p.area_sqft), au: p.area_unit ?? 'SQFT', u: userId, id: p.id, l: l.id, t: tenantId });
  }
  const have = await tx.query(`SELECT site_number FROM plots WITH (UPDLOCK, HOLDLOCK) WHERE layout_id=@l${isSplit(l) ? ' AND COALESCE(layout_part,1)=@lp' : ''}`, { l: l.id, lp: part }); // numbers are per part
  const used = new Set(have.map(x => String(x.site_number).trim().toLowerCase()));
  const taken = plots.filter(p => used.has(p.site_number.toLowerCase())).map(p => p.site_number);
  if (taken.length) throw conflict(`Plot ${taken.slice(0, 12).join(', ')}${taken.length > 12 ? '…' : ''} already exists in this layout. Reload the page to see the latest plots.`);

  // a batch at a time (SQL Server takes at most 2100 parameters per statement)
  for (let i = 0; i < plots.length; i += 150) {
    const params = { t: tenantId, pr: l.project_id, l: l.id, u: userId, lp: part };
    const rows = plots.slice(i, i + 150).map((p, j) => {
      Object.assign(params, { [`sn${j}`]: p.site_number, [`ln${j}`]: round4(p.length_ft), [`wd${j}`]: round4(p.width_ft), [`ar${j}`]: round4(p.area_sqft),
        [`fc${j}`]: p.facing ?? null, [`rw${j}`]: p.road_width_ft ?? null, [`rt${j}`]: p.standard_rate, [`au${j}`]: p.area_unit ?? null });
      return `(@t,@pr,@l,@sn${j},@lp,@ln${j},@wd${j},@ar${j},0,@fc${j},@rw${j},'REGULAR',@rt${j},'AVAILABLE',@au${j},@u)`;
    });
    const made = await tx.query(`INSERT INTO plots(tenant_id,project_id,layout_id,site_number,layout_part,length_ft,width_ft,area_sqft,is_irregular,facing,road_width_ft,plot_type,standard_rate,status,area_unit,created_by)
      OUTPUT inserted.id VALUES ${rows.join(',')}`, params);
    const ids = Object.fromEntries(made.map((x, j) => [`i${j}`, x.id])), list = made.map((_, j) => `@i${j}`).join(',');
    await tx.exec(`INSERT INTO plot_status_history(tenant_id,plot_id,old_status,new_status,reason,changed_by) SELECT tenant_id,id,NULL,status,'Created from the plot plan',@u FROM plots WHERE id IN (${list});
      INSERT INTO plot_price_history(tenant_id,plot_id,old_rate,new_rate,new_special_rate,effective_date,changed_by) SELECT tenant_id,id,NULL,standard_rate,NULL,CAST(SYSUTCDATETIME() AS DATE),@u FROM plots WHERE id IN (${list})`,
    { ...ids, u: userId });
  }

  plan.placed = { ...plan.placed, [part]: next };
  await tx.exec('UPDATE layouts SET plot_plan=@pp, updated_at=SYSUTCDATETIME(), updated_by=@u WHERE id=@l AND tenant_id=@t', { pp: JSON.stringify(plan), u: userId, l: l.id, t: tenantId });
  return { created: plots.length, resized: resize.length, before: resize.map(p => old.get(p.id.toLowerCase())) };
}
