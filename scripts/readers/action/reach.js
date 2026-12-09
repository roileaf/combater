import { entityKey as targetKey } from "../../foundry-data.js";
import { movementFootprintForToken, movementPlacementForCenter, reachableMovementCenters as engineReachableMovementCenters } from "../../engine/movement-route.js";
import {
  canvasAttackPathBlocked,
  canvasMovementPathBlocked,
  canvasTokenById,
  canReachPlacementPerimeter,
  gridReachDistanceFeet,
  hasAttackCollisionLayer,
  hasMovementCollisionLayer,
} from "../../rules/canvas-geometry.js";
import { footprintPathDistanceFeet } from "../../rules/token-geometry.js";
import { compareTacticalCenters } from "../../rules/battlefield-analysis.js";

function numeric(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function actionCanReach(action, target) {
  if (!target) return false;
  const max = Number(action?.range?.max ?? action?.targetingProfile?.maxRange ?? action?.range?.increment);
  return Number.isFinite(max) && max >= 0 && (target.distance ?? Infinity) <= max;
}

export function readyStrikeCanReach(strikes, target) {
  return strikes.some((strike) => strike?.available !== false && actionCanReach(strike, target));
}

export function centerPoint(value) {
  const center = value?.center ?? value?.token?.center;
  if (!center) return null;

  const x = numeric(center.x, NaN);
  const y = numeric(center.y, NaN);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

export function movementGridMetrics() {
  const sceneDistance = numeric(globalThis.canvas?.scene?.grid?.distance, 5) || 5;
  const pixelSize = numeric(globalThis.canvas?.grid?.size, sceneDistance) || sceneDistance;
  return {
    sceneDistance,
    pixelSize,
    pixelsPerFoot: pixelSize / sceneDistance,
  };
}

const COLLISION_CACHE_LIMIT = 50000;
const movementCollisionCache = new Map();
const attackCollisionCache = new Map();

export function clearMovementCollisionCache() {
  movementCollisionCache.clear();
  attackCollisionCache.clear();
  reachableCentersCache.clear();
  reachableAttackCentersCache.clear();
}

let lastCollisionCanvas;
let lastCollisionFingerprint;
// Difficult terrain lives on regions: an edited region (moved, resized, behavior toggled) bumps its
// modified time, so it is part of the fingerprint and not just the count.
function regionsFingerprint(canvas) {
  const regions = canvas?.scene?.regions ?? canvas?.regions?.placeables ?? [];
  const parts = [];
  for (const region of regions) {
    const document = region?.document ?? region;
    parts.push(`${document?.id ?? ""}:${document?._stats?.modifiedTime ?? ""}`);
  }
  return parts.join(",");
}

function syncCollisionCacheForScene() {
  const canvas = globalThis.canvas;
  const fingerprint = `${canvas?.scene?.id ?? ""}|${canvas?.grid?.size ?? ""}|${(canvas?.walls?.placeables ?? []).length}|${regionsFingerprint(canvas)}`;
  if (canvas !== lastCollisionCanvas || fingerprint !== lastCollisionFingerprint) {
    clearMovementCollisionCache();
    lastCollisionCanvas = canvas;
    lastCollisionFingerprint = fingerprint;
  }
}

function segmentKey(from, to) {
  return `${from.x},${from.y}>${to.x},${to.y}`;
}

function computeMovementPathBlocked(from, to, token) {
  return canvasMovementPathBlocked(from, to, { collisionToken: token });
}

function movementPathBlocked(from, to, token = null) {
  const key = `${token?.id ?? token?.document?.id ?? ""}|${segmentKey(from, to)}`;
  const cached = movementCollisionCache.get(key);
  if (cached !== undefined) return cached;
  const blocked = computeMovementPathBlocked(from, to, token);
  if (movementCollisionCache.size < COLLISION_CACHE_LIMIT) movementCollisionCache.set(key, blocked);
  return blocked;
}

function attackPathBlocked(from, to) {
  const key = segmentKey(from, to);
  const cached = attackCollisionCache.get(key);
  if (cached !== undefined) return cached;
  const blocked = canvasAttackPathBlocked(from, to);
  if (attackCollisionCache.size < COLLISION_CACHE_LIMIT) attackCollisionCache.set(key, blocked);
  return blocked;
}

export function tokenPlacementForCenter(center, value, metrics) {
  return movementPlacementForCenter(center, value, metrics.pixelSize);
}

function movementPointKey(point) {
  return `${point.x},${point.y}`;
}

// The reachable-square sweeps are the costliest part of reading a turn's actions, and a panel
// rebuild usually asks the same questions again (nobody moved). They live across rebuilds: the key
// holds everything a sweep reads from tokens, and walls, regions and scene changes clear them.
const REACHABLE_CACHE_LIMIT = 2000;
const reachableCentersCache = new Map();

function rememberReachable(cache, key, value) {
  if (cache.size >= REACHABLE_CACHE_LIMIT) cache.clear();
  cache.set(key, value);
}

function tokenShapeKey(token) {
  const document = token?.document ?? token;
  return `${document?.width ?? 1}x${document?.height ?? 1}@${document?.elevation ?? 0}`;
}

// Who stands where: the squares a move may end on depend on it, so it is part of every cache key.
// Without it a creature that stepped into a square (or a target that moved) left the planner
// routing onto an occupied square from a stale cache.
function occupantsFingerprint(context) {
  // Enemies block the path and allies only the end square, so the side is part of the key.
  const occupants = [
    ...(context?.allies ?? context?.battlefield?.allies ?? []).map((entry) => ["a", entry]),
    ...(context?.enemies ?? context?.battlefield?.enemies ?? []).map((entry) => ["e", entry]),
    ...(context?.bystanders ?? context?.battlefield?.bystanders ?? []).map((entry) => ["b", entry]),
  ];
  return occupants.map(([side, entry]) => {
    const center = centerPoint(entry);
    const token = entry?.token ?? entry;
    return `${side}${targetKey(entry) ?? ""}@${center ? movementPointKey(center) : "-"}:${token?.width ?? 1}x${token?.height ?? 1}`;
  }).sort().join(";");
}

export function movementReachableCenters(origin, distanceFeet, metrics, token = null, context = null, options = {}) {
  const cacheKey = [
    movementPointKey(origin),
    distanceFeet,
    token?.id ?? token?.document?.id ?? "",
    tokenShapeKey(token),
    targetKey(options.allowedOverlapTarget) ?? "",
    (globalThis.canvas?.scene?.regions?.size ?? globalThis.canvas?.regions?.placeables?.length ?? 0),
    occupantsFingerprint(context),
  ].join("|");
  const cached = reachableCentersCache.get(cacheKey);
  if (cached) return cached;

  const seen = new Set();
  const centers = [];
  for (const center of engineReachableMovementCenters(origin, distanceFeet, {
    actor: token?.actor ?? null,
    collisionToken: token,
    context,
    allowedOverlapTarget: options.allowedOverlapTarget ?? null,
    gridDistance: metrics.sceneDistance,
    gridSize: metrics.pixelSize,
    pathBlocked: (from, to) => movementPathBlocked(from, to, token),
  })) {
    const key = movementPointKey(center);
    if (seen.has(key)) continue;
    seen.add(key);
    centers.push({
      x: center.x,
      y: center.y,
      ...(Number.isFinite(Number(center.cost)) ? { cost: Number(center.cost) } : {}),
      ...(Array.isArray(center.route) ? { route: center.route } : {}),
    });
  }
  rememberReachable(reachableCentersCache, cacheKey, centers);
  return centers;
}

const reachableAttackCentersCache = new Map();

export function reachableAttackCenters(context, target, distanceFeet, reachFeet) {
  const origin = centerPoint(context?.token);
  const targetCenter = centerPoint(target);
  if (!origin || !targetCenter) return [];

  const cacheKey = `${movementPointKey(origin)}|${distanceFeet}|${reachFeet}|${context?.token?.id ?? ""}:${tokenShapeKey(context?.token)}|${targetKey(target) ?? ""}@${movementPointKey(targetCenter)}:${tokenShapeKey(target?.token ?? target)}|${occupantsFingerprint(context)}`;
  const cached = reachableAttackCentersCache.get(cacheKey);
  if (cached) return cached;

  const collisionToken = canvasTokenById(context?.token?.id ?? context?.token?.uuid);
  const metrics = movementGridMetrics();
  const attackerFootprint = movementFootprintForToken(context?.token);
  const targetRectangle = tokenPlacementForCenter(targetCenter, target, metrics);
  // gridReachDistanceFeet is a Chebyshev-style edge-gap-plus-one-grid-unit approximation -- it
  // agrees with PF2e's real distance rule for a direct-adjacency or purely-orthogonal check, but
  // confirmed live against Foundry's own engine (canvas.grid.measurePath), a diagonal one-square
  // gap prices at 15 ft under the real 5-10-5 alternating-diagonal rule, not the 10 ft the
  // approximation reports -- so it could accept an attackCenter that only *looks* in reach.
  // footprintPathDistanceFeet uses the real, footprint-aware measurePath distance instead.
  const result = movementReachableCenters(origin, distanceFeet, metrics, collisionToken, context, {
    allowedOverlapTarget: Number(reachFeet) === 0 ? target : null,
  })
    .filter((center) => {
      const attackerRectangle = tokenPlacementForCenter(center, attackerFootprint, metrics);
      const distance = footprintPathDistanceFeet(center, attackerFootprint, targetCenter, target, metrics.pixelSize);
      return Number.isFinite(distance) && distance <= reachFeet
        && canReachPlacementPerimeter(attackerRectangle, targetRectangle, metrics.pixelSize, { pathBlocked: attackPathBlocked });
    });
  rememberReachable(reachableAttackCentersCache, cacheKey, result);
  return result;
}

export function canMoveIntoReach(context, target, distanceFeet, reachFeet) {
  const collisionToken = canvasTokenById(context?.token?.id ?? context?.token?.uuid);
  const origin = centerPoint(context?.token);
  const targetCenter = centerPoint(target);
  if (!origin || !targetCenter) return true;
  if (!hasMovementCollisionLayer(collisionToken)) return true;
  return reachableAttackCenters(context, target, distanceFeet, reachFeet).length > 0;
}

export function bestReachableAttackCenter(context, target, distanceFeet, reachFeet, options = {}) {
  return reachableAttackCenters(context, target, distanceFeet, reachFeet)
    .toSorted((left, right) =>
      compareTacticalCenters(context, left, right, {
        target,
        preferFartherFromTarget: options.preferFartherFromTarget === true,
      }),
    )[0] ?? null;
}

// Where a plain Stride/Step toward `target` should end on the real canvas: the best attack square
// if one is in reach this move, otherwise the reachable square that gets closest. Null when there
// is no canvas geometry or no square gets closer.
export function plannedMoveDestination(context, target, distanceFeet, reachFeet) {
  const origin = centerPoint(context?.token);
  const targetCenter = centerPoint(target);
  if (!origin || !targetCenter || !(distanceFeet > 0)) return null;
  const attack = bestReachableAttackCenter(context, target, distanceFeet, reachFeet);
  if (attack) return attack;
  const metrics = movementGridMetrics();
  const token = canvasTokenById(context?.token?.id ?? context?.token?.uuid);
  const start = distanceFromCenterToTarget(context, origin, target);
  let best = null;
  let bestDistance = start;
  for (const center of movementReachableCenters(origin, distanceFeet, metrics, token, context)) {
    const distance = distanceFromCenterToTarget(context, center, target);
    if (distance < bestDistance) {
      best = center;
      bestDistance = distance;
    }
  }
  return best;
}

export function canReturnToOrigin(context, fromCenter, distanceFeet) {
  const origin = centerPoint(context?.token);
  if (!origin || !fromCenter) return false;

  const collisionToken = canvasTokenById(context?.token?.id ?? context?.token?.uuid);
  const metrics = movementGridMetrics();
  const originKey = movementPointKey(origin);
  return movementReachableCenters(fromCenter, distanceFeet, metrics, collisionToken, context)
    .some((center) => movementPointKey(center) === originKey);
}

export function distanceFromCenterToTarget(context, center, target) {
  const targetCenter = centerPoint(target);
  if (!center || !targetCenter) return Infinity;

  const metrics = movementGridMetrics();
  const attackerRectangle = tokenPlacementForCenter(center, context?.token, metrics);
  const targetRectangle = tokenPlacementForCenter(targetCenter, target, metrics);
  return gridReachDistanceFeet(attackerRectangle, targetRectangle, metrics);
}

export function targetThreatReach(target) {
  const reach = Number(target?.reach ?? target?.meleeReach ?? target?.profile?.reach ?? target?.profile?.meleeReach);
  return Number.isFinite(reach) && reach >= 0 ? reach : 5;
}

const NON_THREATENING_CONDITIONS = ["unconscious", "paralyzed", "petrified", "dead", "destroyed"];

function entityConditionActive(entity, slug) {
  const conditions = entity?.conditions;
  if (!conditions) return false;
  if (Array.isArray(conditions)) return conditions.some((condition) => condition === slug || condition?.slug === slug);
  if (Array.isArray(conditions.slugs) && conditions.slugs.includes(slug)) return true;
  return numeric(conditions.values?.[slug]) > 0;
}

// An ally who can't act (down, paralyzed, petrified) threatens nothing, so it can't flank.
function allyCanThreaten(ally) {
  const hpPercent = Number(ally?.hpPercent);
  if (Number.isFinite(hpPercent) && hpPercent <= 0) return false;
  return !NON_THREATENING_CONDITIONS.some((slug) => entityConditionActive(ally, slug));
}

export function allyThreatensTarget(ally, target, metrics) {
  if (!allyCanThreaten(ally)) return false;
  const allyCenter = centerPoint(ally);
  const targetCenter = centerPoint(target);
  if (!allyCenter || !targetCenter) return false;
  const allyRectangle = tokenPlacementForCenter(allyCenter, ally, metrics);
  const targetRectangle = tokenPlacementForCenter(targetCenter, target, metrics);
  return gridReachDistanceFeet(allyRectangle, targetRectangle, metrics) <= targetThreatReach(ally);
}

export function canStrikeTargetFromCurrentPosition(context, action, target) {
  const origin = centerPoint(context?.token);
  const targetCenter = centerPoint(target);
  if (!origin || !targetCenter) return true;
  if (!hasAttackCollisionLayer()) return true;

  const metrics = movementGridMetrics();
  const attackerRectangle = tokenPlacementForCenter(origin, context?.token, metrics);
  const targetRectangle = tokenPlacementForCenter(targetCenter, target, metrics);
  const range = Number(action?.range?.max ?? action?.range?.increment ?? action?.targetingProfile?.maxRange);
  const distance = footprintPathDistanceFeet(origin, context?.token, targetCenter, target, metrics.pixelSize);
  if (Number.isFinite(range) && range >= 0 && (!Number.isFinite(distance) || distance > range)) {
    return false;
  }

  return canReachPlacementPerimeter(attackerRectangle, targetRectangle, metrics.pixelSize, { pathBlocked: attackPathBlocked });
}

// Called at the start of every action read: keeps the sweeps unless the scene, walls or regions changed.
export function clearActionReachBuildCache() {
  syncCollisionCacheForScene();
}

export function resetReachableCaches() {
  clearMovementCollisionCache();
  lastCollisionCanvas = undefined;
  lastCollisionFingerprint = undefined;
}
