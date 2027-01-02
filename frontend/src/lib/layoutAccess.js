// Which way each layout on a project's land faces, and which of its sides a road connects to.
// (fractions of the land, x: west → east, z: north → south)
//   roads:  only the sides the user chose; none to begin with. A main road along the land's boundary (the project's
//           "Roads on sides"; south when not entered) still gives access to the layouts that touch it.
//   facing: the main road it touches (the entrance side first, then east, north, west, south); a layout inside the land
//           faces the road that leads towards the entrance.

export const SIDES = ['N', 'E', 'S', 'W'];
export const SIDE_NAME = { N: 'North', E: 'East', S: 'South', W: 'West' };
const ENTRY_ORDER = ['S', 'E', 'W', 'N']; // same as the site plan's entrance
const FACING_ORDER = ['E', 'N', 'W', 'S'];
const NORMAL = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };

/** 'n, s' / ['S','N'] → ['N','S'] (N E S W order, each once). */
export const sidesOf = v => {
  const set = new Set((Array.isArray(v) ? v : String(v ?? '').split(/[^A-Za-z]+/)).map(x => String(x).toUpperCase()));
  return SIDES.filter(k => set.has(k));
};
export const sidesText = v => sidesOf(v).join(', ');

/** The entrance side of the land: the first of S, E, W, N with a road. */
export const entrySide = (landRoads, entrance = null) => entrance || ENTRY_ORDER.find(k => landRoads.includes(k)) || 'S';

/** The sides of rect r that lie on the land's boundary. */
const boundarySides = r => {
  const e = 1e-4;
  return SIDES.filter(k => ({ N: r.z0 <= e, S: r.z1 >= 1 - e, W: r.x0 <= e, E: r.x1 >= 1 - e })[k]);
};

/** The sides of a layout at rect r that front onto a main road, outside the land. */
export const mainSides = (r, landRoads) => boundarySides(r).filter(k => (landRoads.length ? landRoads : ['S']).includes(k));

/** Every road side a layout at rect r could have. Only for plots planned when these were the default: nothing is a road now until it is chosen. */
export function autoRoads(r, landRoads) {
  const roads = landRoads.length ? landRoads : ['S'];
  const edge = boundarySides(r);
  return SIDES.filter(k => !edge.includes(k) || roads.includes(k));
}

/**
 * The road sides a layout gives up land for. A side on the land's boundary where a public road runs needs none: that main
 * road lies outside the land and the layout fronts straight onto it. Roads between layouts do take land.
 */
export function roadsInside(r, roads, landRoads) {
  const main = landRoads.length ? landRoads : ['S'], edge = boundarySides(r);
  return roads.filter(k => !(edge.includes(k) && main.includes(k)));
}

const OPPOSITE = { N: 'S', S: 'N', E: 'W', W: 'E' };
const EDGE = { N: 'z0', S: 'z1', W: 'x0', E: 'x1' };
/** The layouts that share side k of layout i: [[index, their side]]. rects: every layout's place on the land (null: not drawn). */
function nextTo(i, k, rects) {
  const r = rects[i], o = OPPOSITE[k], e = 1e-4, [a, b] = k === 'N' || k === 'S' ? ['x0', 'x1'] : ['z0', 'z1'];
  return r ? rects.flatMap((q, j) => (q && j !== i && Math.abs(q[EDGE[o]] - r[EDGE[k]]) < e && Math.min(q[b], r[b]) - Math.max(q[a], r[a]) > e ? [[j, o]] : [])) : [];
}

/** Every layout side along the same line as side k of layout i, this one first: one road would run along them all. */
export function roadLine(i, k, rects) {
  const line = [[i, k]];
  for (let n = 0; n < line.length; n++) nextTo(line[n][0], line[n][1], rects).forEach(x => { if (!line.some(y => y[0] === x[0] && y[1] === x[1])) line.push(x); });
  return line;
}

/**
 * A road between layouts belongs to all the layouts along it, each giving half its width, even when only one of them
 * was given it. roads: every layout's own road sides → the same with the shared ones added.
 */
export function shareRoads(roads, rects) {
  const out = roads.map(x => new Set(x));
  roads.forEach((own, i) => own.forEach(k => roadLine(i, k, rects).forEach(([j, s]) => out[j].add(s))));
  return out.map(set => SIDES.filter(k => set.has(k)));
}

/** Facing worked out for a layout at rect r, given the sides its roads are on. */
export function autoFacing(r, roads, landRoads, entrance = null) {
  const land = landRoads.length ? landRoads : ['S'];
  const gate = entrySide(land, entrance);
  const edge = boundarySides(r);
  const onMain = roads.filter(k => edge.includes(k) && land.includes(k));
  if (onMain.length) return onMain.includes(gate) ? gate : FACING_ORDER.find(k => onMain.includes(k));
  // inside the land: the road side that points most towards the entrance
  const gp = { S: [0.5, 1], N: [0.5, 0], E: [1, 0.5], W: [0, 0.5] }[gate];
  const c = [(r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];
  const v = [gp[0] - c[0], gp[1] - c[1]];
  const pool = roads.length ? roads : SIDES;
  return pool.reduce((best, k) => (NORMAL[k][0] * v[0] + NORMAL[k][1] * v[1] > NORMAL[best][0] * v[0] + NORMAL[best][1] * v[1] ? k : best), pool[0]);
}
