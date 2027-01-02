// Plots placed on the land's real shape: true-size rectangles (frontage × depth, ft) in rows inside a layout's own outline.
// The square planner (plotPlan.js) assumes straight layouts; here a plot counts only when it lies wholly inside the
// boundary and clear of the roads along the layout's sides, so fewer may fit than were planned.

const EPS = 0.02; // ft a plot may touch or cross a line by (rounding)
const LIMIT = 40; // rows tried without finding room before giving up on the rest

/** Does segment a–b pass through the open box x0–x1 × y0–y1? */
function crosses(a, b, x0, x1, y0, y1) {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]]) {
    if (Math.abs(p) < 1e-12) { if (q <= 0) return false; continue; }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
    if (t0 >= t1) return false;
  }
  return true;
}
const contains = (poly, x, y) => poly.reduce((odd, a, i) => { const b = poly[(i + 1) % poly.length]; return (a.y > y) !== (b.y > y) && x < a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x) ? !odd : odd; }, false);
const hits = (poly, x0, x1, y0, y1) => poly.some((a, i) => crosses(a, poly[(i + 1) % poly.length], x0, x1, y0, y1));
/** Is the box wholly in the outline and clear of every block (road strips)? */
const free = (outline, blocks, x, y, w, d) => {
  const x0 = x + EPS, x1 = x + w - EPS, y0 = y + EPS, y1 = y + d - EPS, cx = x + w / 2, cy = y + d / 2;
  return contains(outline, cx, cy) && !hits(outline, x0, x1, y0, y1) && !blocks.some(b => contains(b, cx, cy) || hits(b, x0, x1, y0, y1));
};
const turn = (p, a) => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) });

/** Rows across an outline already turned so they run along x. startRoad / endRoad: a road runs along its low-y / high-y side. */
function fillRows(outline, blocks, items, gap, startRoad, endRoad, offset) {
  const xs = outline.map(p => p.x), ys = outline.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), yEnd = Math.max(...ys), step = Math.min(2, Math.max(0.25, (x1 - x0) / 800));
  const placed = [], roads = [];
  let y = Math.min(...ys) + offset, at = 0, misses = 0;
  // front: the row's road is on its low-y side; the row behind it (back) faces the next road. No gap: rows simply follow each other
  let front = gap === 0 || startRoad;
  while (at < items.length && misses < LIMIT) {
    const depth = items[at].d;
    if (y + depth > yEnd + EPS) break;
    if (gap && !front && !endRoad && y + depth + gap > yEnd + EPS) break; // its road would not fit
    const first = at;
    for (let x = x0; at < items.length && items[at].d <= depth + EPS && x + items[at].w <= x1 + EPS;) {
      const it = items[at];
      if (free(outline, blocks, x, y, it.w, it.d)) { placed.push({ item: it, x, y }); x += it.w; at += 1; } else x += step;
    }
    if (at === first) { misses += 1; y += depth / 8; continue; }
    misses = 0; y += depth;
    if (!gap) continue;
    if (front) front = false; else { if (y < yEnd) roads.push({ y, h: gap }); y += gap; front = true; }
  }
  return { placed, roads, left: items.slice(at) };
}

/** Saved plots and new ones asked for; the others only show how much room is left. */
export const hasToFit = it => !it.ghost || !!it.must;

/** Keep the part of a polygon with y between y0 and y1. */
const band = (poly, y0, y1) => [[y0, -1], [y1, 1]].reduce((p, [at, s]) => p.flatMap((a, i) => {
  const b = p[(i + 1) % p.length], da = (a.y - at) * s, db = (b.y - at) * s, t = da / (da - db);
  return [...(da <= 0 ? [a] : []), ...(da * db < 0 ? [{ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }] : [])];
}), poly);

/**
 * outline: the layout's corners in ft, clockwise (x east, y south). sideOf(edge index): 'N' | 'E' | 'S' | 'W', the side that edge is on.
 * insets: { N, E, S, W } ft of road along those sides (0 / missing: none). gapFt: road or walkway between pairs of rows (0: none).
 * fronts: sides with the main road outside the layout: no land is taken there, but plots can face it.
 * items: [{ w, d, ghost, must, … }] in order; ghost: room for one more, not a plot that has to fit, unless it is a new one asked for (must).
 * Rows are tried along every side of the layout and the direction that takes the most plots is used.
 * Returns { placed: [{ item, pts (4 corners from its north-west in the rows' own direction), angle }], roads: [corners], sideRoads: [corners], missing: items that have to fit with no room }.
 */
export function packPlots({ outline, sideOf, insets = {}, fronts = [], gapFt = 0, items }) {
  const edges = outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length], len = Math.hypot(b.x - a.x, b.y - a.y) || 1e-9, side = sideOf(i), m = insets[side] || 0;
    return { a, b, len, m, road: m > 0 || fronts.includes(side), angle: Math.atan2(b.y - a.y, b.x - a.x), nx: (b.y - a.y) / len, ny: -(b.x - a.x) / len };
  });
  const sideRoads = edges.filter(e => e.m > 0 && e.len > 0.5).map(e => [e.a, e.b, { x: e.b.x - e.nx * e.m, y: e.b.y - e.ny * e.m }, { x: e.a.x - e.nx * e.m, y: e.a.y - e.ny * e.m }]);
  const must = items.filter(hasToFit), order = [...must, ...items.filter(it => !hasToFit(it))];
  if (!order.length) return { placed: [], roads: [], sideRoads, missing: [] };
  // directions to try: along the sides with a road first, then the other sides, then straight north–south / east–west
  const angles = [];
  [...edges.filter(e => e.road), ...edges.filter(e => !e.road), { angle: 0, len: 9 }].filter(e => e.len > 5).forEach(e => [0, 1, 2, 3].forEach(q => {
    const a = Math.atan2(Math.sin(e.angle + (q * Math.PI) / 2), Math.cos(e.angle + (q * Math.PI) / 2));
    if (!angles.some(b => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 0.01)) angles.push(a);
  }));
  let best = null;
  angles.forEach(angle => {
    const o = outline.map(p => turn(p, -angle)), blocks = sideRoads.map(q => q.map(p => turn(p, -angle)));
    const faces = s => edges.some(e => e.road && turn({ x: e.nx, y: e.ny }, -angle).y * s > 0.8);
    [0, 0.25, 0.5].forEach(k => {
      const r = fillRows(o, blocks, order, gapFt, faces(-1), faces(1), k * order[0].d);
      const need = r.placed.filter(q => hasToFit(q.item)).length, score = need * 1e5 + r.placed.length;
      if (!best || score > best.score) best = { ...r, score, angle, o };
    });
  });
  const back = p => turn(p, best.angle);
  return {
    placed: best.placed.map(({ item, x, y }) => ({ item, angle: best.angle, pts: [{ x, y }, { x: x + item.w, y }, { x: x + item.w, y: y + item.d }, { x, y: y + item.d }].map(back) })),
    roads: best.roads.map(r => band(best.o, r.y, r.y + r.h).map(back)).filter(p => p.length > 2),
    sideRoads, missing: best.left.filter(hasToFit),
  };
}
