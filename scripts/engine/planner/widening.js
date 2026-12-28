// Outcome scoring widens the turn search after today's search: other targets for an attack and
// other placements for an area, inside a fixed state budget (deterministic: counted in search
// states, never in milliseconds). Baseline 2026-12-15: median 43 states, p95 135.
import { maxRange } from "../scoring/facts.js";
import { canAffectTarget } from "../scoring/targets.js";
import { contextEnemies } from "../target-pool.js";
import { judgesByFight, smartsProfile } from "../../rules/npc-targeting.js";
import { countsAsDamageStep, expectedAttackOutcome, foeThreat, killChance } from "./outcome.js";

export const SEARCH_STEP_BUDGET = 86;
export const SEARCH_STEP_CEILING = 135;
const MAX_TARGETS = 3;
const MAX_WIDENED_ACTIONS = 4;
const MAX_PLACEMENTS = 3;

// Extra states the widening pass may expand: up to the budget, never past the ceiling in total.
export function widenedStateBudget(mainExpanded) {
  return Math.max(0, Math.min(SEARCH_STEP_BUDGET, SEARCH_STEP_CEILING - (Number(mainExpanded) || 0)));
}

function reference(enemy) {
  return { type: "enemy", id: enemy.id, name: enemy.name, distance: enemy.distance };
}

function reachOf(step) {
  return Math.max(maxRange(step), Number(step?.reach ?? step?.meleeReach) || 0);
}

// A cheap per-step estimate: expected damage plus the chance this attack alone drops the foe.
function targetValue(context, step, enemy) {
  const result = expectedAttackOutcome(context, step, enemy, 0);
  const average = result.hit + result.crit > 0 ? result.expectedDamage / (result.hit + 2 * result.crit) : 0;
  return result.expectedDamage + killChance(context, enemy, [{ hit: result.hit, crit: result.crit, damage: average }]) * foeThreat(context, enemy);
}

// The 2nd and 3rd best targets in reach for the top damage actions (no movement needed).
export function targetVariants(context, candidates = []) {
  // A mindless creature or an animal doesn't shop around for a better trade.
  if (judgesByFight(context) && !smartsProfile(context).danger) return [];
  const enemies = contextEnemies(context).filter((enemy) => enemy?.hpPercent !== 0 && Number.isFinite(Number(enemy?.distance)));
  const variants = [];
  let widened = 0;
  for (const candidate of candidates) {
    if (widened >= MAX_WIDENED_ACTIONS) break;
    if (Number(candidate?.activityProfile?.areaHitCount) > 0 || !countsAsDamageStep(context, candidate)) continue;
    if (candidate?.activityProfile?.distinctTargets || candidate?.needsApproach) continue;
    const current = (candidate.preferredTarget ?? candidate.suggestedTarget)?.id;
    const others = enemies
      .filter((enemy) => enemy.id !== current && Number(enemy.distance) <= reachOf(candidate) && canAffectTarget(context, candidate, enemy))
      .map((enemy) => ({ enemy, value: targetValue(context, candidate, enemy) }))
      .toSorted((left, right) => right.value - left.value || String(left.enemy.id).localeCompare(String(right.enemy.id)))
      .slice(0, MAX_TARGETS - 1);
    if (!others.length) continue;
    widened += 1;
    for (const { enemy } of others) variants.push({ ...candidate, suggestedTarget: reference(enemy), preferredTarget: reference(enemy), widenedFrom: candidate.id, widenedFromTarget: candidate.preferredTarget ?? candidate.suggestedTarget ?? null });
  }
  return variants;
}

// The 2nd and 3rd area placements the scorer already found.
export function placementVariants(candidates = []) {
  return candidates.flatMap((candidate) => {
    const options = candidate?.activityProfile?.areaPlacementOptions;
    if (!Array.isArray(options) || options.length < 2) return [];
    return options.slice(1, MAX_PLACEMENTS).map((option) => ({
      ...candidate,
      widenedFrom: candidate.id,
      activityProfile: {
        ...candidate.activityProfile,
        areaHitCount: option.enemyCount,
        areaPlacementCenter: option.areaPlacementCenter,
        areaPlacementAimPoint: option.areaPlacementAimPoint,
        areaPlacementOptions: [option],
      },
    }));
  });
}
