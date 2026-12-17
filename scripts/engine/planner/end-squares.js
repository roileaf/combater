// Outcome scoring: where should a move end? A handful of candidate squares, chosen on purpose:
// in reach, inside the first range increment, flanking with an ally, or out of every enemy's reach
// while the attack still lands. At most 8, deterministic. Squares come from the reader's
// wall-aware reachable centers (passed in for tests).
import { maxRange } from "../scoring/facts.js";
import { contextAllies, contextEnemies } from "../target-pool.js";

const MAX_SQUARES = 8;
const KIND_ORDER = ["reach", "first-increment", "flank", "out-of-reach"];

function center(entity) {
  const value = entity?.center ?? entity?.token?.center ?? null;
  return value && Number.isFinite(Number(value.x)) && Number.isFinite(Number(value.y)) ? { x: Number(value.x), y: Number(value.y) } : null;
}

// PF2e distance in feet between square centers (every second diagonal costs 10 ft).
function feetBetween(a, b, gridSize) {
  const dx = Math.round(Math.abs(a.x - b.x) / gridSize);
  const dy = Math.round(Math.abs(a.y - b.y) / gridSize);
  const diagonal = Math.min(dx, dy);
  return 5 * (Math.max(dx, dy) - diagonal + diagonal + Math.floor(diagonal / 2));
}

function enemyReach(enemy) {
  return Number(enemy?.meleeReach ?? enemy?.reach ?? 5) || 5;
}

function threatsAt(square, enemies, gridSize) {
  return enemies.filter((enemy) => {
    const at = center(enemy);
    return at && feetBetween(square, at, gridSize) <= enemyReach(enemy);
  }).length;
}

// An ally on the far side of the target: the target's square lies between the two.
function flanks(square, target, allies, gridSize) {
  const at = center(target);
  if (!at) return false;
  return allies.some((ally) => {
    const other = center(ally);
    if (!other || feetBetween(other, at, gridSize) > 5) return false;
    return Math.sign(square.x - at.x) === -Math.sign(other.x - at.x) && Math.sign(square.y - at.y) === -Math.sign(other.y - at.y);
  });
}

function rangeIncrement(step) {
  const increment = Number(step?.range?.increment);
  return Number.isFinite(increment) && increment > 0 ? increment : null;
}

export function candidateEndSquares(context, step, target, { reach = 5, reachable = [], gridSize = null } = {}) {
  const size = Number(gridSize ?? context?.gridSize ?? globalThis.canvas?.grid?.size) || 100;
  const targetAt = center(target);
  if (!targetAt || !reachable.length) return [];
  const enemies = contextEnemies(context).filter((enemy) => enemy?.hpPercent !== 0);
  const allies = contextAllies(context);
  const occupied = new Set([...enemies, ...allies].map(center).filter(Boolean).map((point) => `${Math.round(point.x)},${Math.round(point.y)}`));
  const increment = rangeIncrement(step);
  const longest = increment ? maxRange(step) : null;
  const options = [];
  for (const square of reachable) {
    if (occupied.has(`${Math.round(square.x)},${Math.round(square.y)}`)) continue;
    const distance = feetBetween(square, targetAt, size);
    const threats = threatsAt(square, enemies, size);
    const cost = Number(square.cost) || 0;
    const point = { x: square.x, y: square.y };
    if (!increment && distance <= reach) {
      options.push({ ...point, kind: flanks(square, target, allies, size) ? "flank" : "reach", threats, cost });
    }
    if (increment && distance <= increment) options.push({ ...point, kind: "first-increment", threats, cost });
    const stillAttacks = increment ? distance <= longest : distance <= reach;
    if (threats === 0 && stillAttacks) options.push({ ...point, kind: "out-of-reach", threats, cost });
  }
  const sorted = options.toSorted((left, right) => left.threats - right.threats || left.cost - right.cost || left.x - right.x || left.y - right.y);
  const picked = [];
  const seen = new Set();
  // Two distinct squares of each kind, in kind order.
  for (const kind of KIND_ORDER) {
    let taken = 0;
    for (const option of sorted) {
      if (option.kind !== kind || taken >= 2 || picked.length >= MAX_SQUARES) continue;
      const key = `${option.x},${option.y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      taken += 1;
      picked.push({ x: option.x, y: option.y, kind: option.kind });
    }
  }
  return picked;
}

// An action that moves as part of it (Running Reload, Touch and Go): where should the move end?
// The nearest foe stays in the first range increment if the actor shoots, else out of reach.
export function includesMovement(step) {
  const parts = step?.activityProfile?.includes;
  return Array.isArray(parts) && parts.some((part) => ["stride", "step"].includes(String(part).toLowerCase()));
}

export function movementActionDestination(context, step, { reachable = [], gridSize = null, rangedStep = null } = {}) {
  const enemies = contextEnemies(context).filter((enemy) => enemy?.hpPercent !== 0 && center(enemy))
    .toSorted((left, right) => (Number(left.distance) || 0) - (Number(right.distance) || 0) || String(left.id).localeCompare(String(right.id)));
  const target = enemies[0];
  if (!target) return null;
  const squares = candidateEndSquares(context, rangedStep ?? step, target, { reachable, gridSize });
  const preferred = rangedStep ? ["first-increment", "out-of-reach"] : ["out-of-reach", "reach"];
  for (const kind of preferred) {
    const square = squares.find((entry) => entry.kind === kind);
    if (square) return { x: square.x, y: square.y, kind };
  }
  return null;
}

// Before an area attack: the reachable square whose best placement catches the most enemies net of
// allies; ties go to the shorter move, then grid order. place(square) -> { enemies, allies }.
// estimate(square) -> a cheap upper bound (enemies within the area's reach); only the best `limit`
// squares by it get the full placement.
export function bestAreaSquare(squares = [], place, { estimate = null, limit = 12 } = {}) {
  let pool = squares;
  if (estimate) {
    pool = squares
      .map((square) => ({ square, guess: estimate(square) }))
      .filter((entry) => entry.guess > 0)
      .toSorted((left, right) => right.guess - left.guess || (Number(left.square.cost) || 0) - (Number(right.square.cost) || 0)
        || left.square.x - right.square.x || left.square.y - right.square.y)
      .slice(0, limit)
      .map((entry) => entry.square);
  }
  let best = null;
  for (const square of pool) {
    const placement = place(square);
    const enemies = placement?.enemies?.length ?? 0;
    if (enemies <= 0) continue;
    const net = enemies - (placement?.allies?.length ?? 0);
    const cost = Number(square.cost) || 0;
    if (!best || net > best.net || (net === best.net && (cost < best.cost || (cost === best.cost && (square.x < best.x || (square.x === best.x && square.y < best.y)))))) {
      best = { x: square.x, y: square.y, enemies, net, cost };
    }
  }
  return best;
}
