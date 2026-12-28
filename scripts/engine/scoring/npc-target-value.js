import { creatureLevel, interestParts, isDown, ratioPoints, smartsProfile } from "../../rules/npc-targeting.js";
import { damageAdjustment, damageAverage, hpPercent, isOffensiveRole, targetFullyImmuneToDamage } from "./facts.js";
import { estimatedMaxHp, expectedAttackOutcome } from "../planner/outcome.js";
import { canAttackTarget, contextEnemies } from "../target-pool.js";

// What an NPC's action would do to each foe, on top of how much it wants that foe
// (rules/npc-targeting.js). Design: docs/superpowers/specs/2026-12-28-npc-targeting-design.md.

const NEUTRAL_HIT = 0.55;
const HIT_PER_POINT = 0.05;
// Near an even chance, a point of DC is worth about a tenth of a doubling.
const POINTS_PER_DC = 5;
const LIKELY_DROP = 0.8;
const CONTROL_ROLES = new Set(["control", "debuff", "grab"]);

const mean = (values) => (values.length ? values.reduce((total, value) => total + value, 0) / values.length : null);

function dealsDamage(action, role) {
  if (Number(damageAverage(action)) > 0) return true;
  if (action?.source === "strike" || action?.activityProfile?.includesStrike === true) return true;
  return isOffensiveRole(role) && !CONTROL_ROLES.has(role);
}

function landedDamage(context, action, target, ac, meanAc) {
  if (targetFullyImmuneToDamage(context, action, target)) return 0;
  // A Strike with a known bonus and damage: the planner's own hit and crit odds.
  const priced = ac === null ? 0 : expectedAttackOutcome(context, action, target).expectedDamage;
  if (priced > 0) return priced;
  const average = Number(damageAverage(action)) || 2 * creatureLevel(context, null) + 6;
  const adjustment = damageAdjustment(context, action, target);
  if (adjustment?.immune) return 0;
  const chance = ac === null || meanAc === null ? NEUTRAL_HIT : NEUTRAL_HIT + (meanAc - ac) * HIT_PER_POINT;
  return Math.max(0, average - (adjustment?.resistance ?? 0) + (adjustment?.weakness ?? 0)) * Math.max(0.05, Math.min(0.95, chance));
}

// Share of the foe's remaining HP one use takes: its HP is the health bar of a typical creature of its level.
function progress(context, action, target, ac, meanAc) {
  const left = Math.max(1, hpPercent(target) * estimatedMaxHp(creatureLevel(context, target)));
  return Math.min(1, Math.max(0.1, landedDamage(context, action, target, ac, meanAc)) / left);
}

/** Named target-value terms. `acOf` and `dcOf` read a foe's AC or DC against this action, or null. */
export function npcTargetParts(context, action, role, target, { acOf, dcOf }) {
  const smarts = smartsProfile(context);
  const parts = interestParts(context, target);
  if (!smarts.effect) return parts;
  const foes = contextEnemies(context).filter(canAttackTarget);
  const pool = foes.some((foe) => foe === target || foe.id === target.id) ? foes : [...foes, target];
  if (dealsDamage(action, role) && !isDown(target)) {
    const meanAc = mean(pool.map(acOf).filter((ac) => ac !== null));
    const own = progress(context, action, target, acOf(target), meanAc);
    const average = mean(pool.filter((foe) => !isDown(foe)).map((foe) => progress(context, action, foe, acOf(foe), meanAc)));
    parts.effect = smarts.effect * ratioPoints(average > 0 ? own / average : 1);
    if (smarts.finish && own >= LIKELY_DROP) parts.finish = smarts.finish;
  }
  const dc = dcOf(target);
  if (dc !== null) parts.defense = smarts.effect * (mean(pool.map(dcOf).filter((value) => value !== null)) - dc) * POINTS_PER_DC;
  return parts;
}
