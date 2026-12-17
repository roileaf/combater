// Square-grid math for the Node replay: Foundry's measurePath and PF2e's token.distanceTo, as plain functions.
// Pure: no globals. install.mjs puts these on the canvas shim.

// Foundry v13 CONST.GRID_DIAGONALS.
export const GRID_DIAGONALS = Object.freeze({ EQUIDISTANT: 0, EXACT: 1, APPROXIMATE: 2, RECTILINEAR: 3, ALTERNATING_1: 4, ALTERNATING_2: 5, ILLEGAL: 6 });

// Cost of the n-th diagonal (1-based) in grid units under a diagonal rule. Unknown rules use PF2e's 5-10-5.
function diagonalUnits(rule, count) {
  if (rule === GRID_DIAGONALS.EQUIDISTANT) return 1;
  if (rule === GRID_DIAGONALS.RECTILINEAR) return 2;
  if (rule === GRID_DIAGONALS.EXACT || rule === GRID_DIAGONALS.APPROXIMATE) return Math.SQRT2;
  if (rule === GRID_DIAGONALS.ALTERNATING_2) return count % 2 === 1 ? 2 : 1;
  return count % 2 === 1 ? 1 : 2;
}

// Foundry v13 SquareGrid#_measurePath segment length (2D) for the alternating rules: the running sums dx0/dy0
// carry over waypoints; l0 is the length measured so far.
function alternatingLength(state, dx, dy) {
  state.dx0 += dx;
  state.dy0 += dy;
  const fx = Math.floor(state.dx0);
  const fy = Math.floor(state.dy0);
  const a = fx + (0.5 * fy);
  const mx = state.dx0 - fx;
  const my = state.dy0 - fy;
  const l1 = (Math.floor(a) * (1 - mx)) + (Math.floor(a + 1) * (mx - my)) + (Math.floor(a + 1.5) * my);
  const length = l1 - state.l0;
  state.l0 = l1;
  return length;
}

// measurePath(points), as Foundry's square grid does it: `cost` counts the squares the points lie in (the
// diagonal count carries over waypoints); `distance` measures the points themselves, so an off-center point
// (a tiny token at a square's corner) measures farther than its square. Returns the fields the engine reads.
export function createMeasurePath({ size = 100, distance = 5, diagonals = GRID_DIAGONALS.ALTERNATING_1 } = {}) {
  return function measurePath(points = []) {
    let units = 0;
    let length = 0;
    let diagonalCount = 0;
    let spaces = 0;
    const start = diagonals === GRID_DIAGONALS.ALTERNATING_2 ? 1 : 0;
    const state = { dx0: start, dy0: start, l0: start };
    for (let index = 1; index < points.length; index += 1) {
      const from = points[index - 1];
      const to = points[index];
      const di = Math.abs(Math.floor(Number(to?.x) / size) - Math.floor(Number(from?.x) / size));
      const dj = Math.abs(Math.floor(Number(to?.y) / size) - Math.floor(Number(from?.y) / size));
      if (!Number.isFinite(di) || !Number.isFinite(dj)) continue;
      const diagonal = Math.min(di, dj);
      const straight = Math.max(di, dj) - diagonal;
      let segmentUnits = straight;
      for (let step = 0; step < diagonal; step += 1) {
        diagonalCount += 1;
        segmentUnits += diagonalUnits(diagonals, diagonalCount);
      }
      units += segmentUnits;
      spaces += diagonal + straight;
      const dx = Math.max(Math.abs(Number(to.x) - Number(from.x)), Math.abs(Number(to.y) - Number(from.y))) / size;
      const dy = Math.min(Math.abs(Number(to.x) - Number(from.x)), Math.abs(Number(to.y) - Number(from.y))) / size;
      let segment;
      if (diagonals === GRID_DIAGONALS.EQUIDISTANT) segment = dx;
      else if (diagonals === GRID_DIAGONALS.EXACT) segment = dx + ((Math.SQRT2 - 1) * dy);
      else if (diagonals === GRID_DIAGONALS.APPROXIMATE) segment = dx + (0.5 * dy);
      else if (diagonals === GRID_DIAGONALS.RECTILINEAR) segment = dx + dy;
      else segment = alternatingLength(state, dx, dy);
      // Foundry snaps the length to the cost when they agree (points at square centers).
      length += Math.abs(segment - segmentUnits) < 1e-8 ? segmentUnits : segment;
    }
    const round = (value) => Math.round(value * distance * 1000) / 1000;
    return { distance: round(length), cost: round(units), spaces, diagonals: diagonalCount };
  };
}

// Centers of every square a token covers (a tiny token still covers one square).
export function footprintCenters(document, size = 100) {
  const x = Number(document?.x) || 0;
  const y = Number(document?.y) || 0;
  const columns = Math.max(1, Math.round(Number(document?.width ?? 1)));
  const rows = Math.max(1, Math.round(Number(document?.height ?? 1)));
  const centers = [];
  for (let column = 0; column < columns; column += 1) {
    for (let row = 0; row < rows; row += 1) centers.push({ x: x + (column + 0.5) * size, y: y + (row + 0.5) * size });
  }
  return centers;
}

// PF2e's token.distanceTo on a square grid: the shortest ruler distance between the squares the two
// tokens cover (edge to edge, so adjacent creatures of any size read 5 ft). Elevation is ignored.
export function footprintDistance(left, right, { size = 100, measurePath }) {
  if (!left || !right) return Infinity;
  if (left === right) return 0;
  let best = Infinity;
  for (const from of footprintCenters(left, size)) {
    // `cost` is the square count (PF2e measures between the squares, which a tiny token fills whole).
    for (const to of footprintCenters(right, size)) best = Math.min(best, measurePath([from, to]).cost);
  }
  return best;
}
