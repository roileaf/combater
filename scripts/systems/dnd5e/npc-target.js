import { fightTacticValue } from "../../rules/aggro.js";
import { interestReasons, interestValue, judgesByFight, ratioPoints, smartsProfile } from "../../rules/npc-targeting.js";
import { bestReachableAttackCenter, centerPoint } from "../../readers/action/reach.js";
import { t } from "../../i18n.js";
import { typicalHp } from "./npc-facts.js";

// Which foe a D&D 5e NPC goes for (rules/npc-targeting.js), over the 5e scorer's own numbers.

const LIKELY_DROP = 0.8;
// Attacking a lesser foe while a better one is in walking distance costs up to a quarter of the score.
const MAX_GAP_SHARE = 0.25;
const GAP_POINTS = 120;
const PATHS_CHECKED = 3;

const feet = (enemy) => (Number.isFinite(Number(enemy?.distance)) ? Number(enemy.distance) : Infinity);

// Share of the foe's remaining HP (a typical creature's of its level) the action takes; for one that
// deals none, its chance to work.
function progress(entry) {
  if (!(entry.expected > 0)) return Math.max(0.01, Number(entry.chance) || 0);
  const share = Number(entry.enemy.hpPercent);
  return Math.min(1, entry.expected / Math.max(1, (Number.isFinite(share) ? share : 1) * typicalHp(entry.enemy)));
}

/**
 * The entry ({ enemy, score, expected, chance }) an NPC picks from `pool`. `rivals`: the foes it
 * could also attack this turn after moving.
 */
export function pickNpcEntry(context, candidate, pool, rivals = pool) {
  const all = [...new Map([...pool, ...rivals].map((entry) => [entry.enemy, entry])).values()];
  const smarts = smartsProfile(context);
  const mean = all.reduce((total, entry) => total + progress(entry), 0) / all.length;
  const value = new Map(all.map((entry) => {
    const own = progress(entry);
    const effect = smarts.effect * ratioPoints(mean > 0 ? own / mean : 1);
    const finish = smarts.finish && entry.expected > 0 && own >= LIKELY_DROP ? smarts.finish : 0;
    return [entry.enemy, interestValue(context, entry.enemy) + effect + finish + fightTacticValue(context, candidate, candidate.role, entry.enemy)];
  }));
  const best = pool.toSorted((left, right) => value.get(right.enemy) - value.get(left.enemy) || right.score - left.score)[0];
  if (!best) return null;
  const gap = Math.max(...value.values()) - value.get(best.enemy);
  return {
    ...best,
    score: best.score > 0 ? best.score * (1 - Math.min(MAX_GAP_SHARE, gap / GAP_POINTS)) : best.score,
    why: interestReasons(context, best.enemy),
  };
}

// Whether a move of `speed` feet ends within `range` of the foe: on a board, by a real path.
function canWalkTo(context, enemy, speed, range) {
  if (feet(enemy) > speed + range) return false;
  if (!globalThis.canvas?.grid || !centerPoint(context?.token) || !centerPoint(enemy)) return true;
  return Boolean(bestReachableAttackCenter(context, enemy, speed, range));
}

/** The foe an NPC walks to: the one it most wants among those it can get to, or null. */
export function npcApproachFoe(context, enemies, speed, range) {
  if (!judgesByFight(context)) return null;
  return enemies.filter((enemy) => feet(enemy) <= speed + range)
    .toSorted((left, right) => interestValue(context, right) - interestValue(context, left) || feet(left) - feet(right))
    .slice(0, PATHS_CHECKED)
    .find((enemy) => canWalkTo(context, enemy, speed, range)) ?? null;
}

/** A Move beside the foe an NPC wants; the plain Move heads for the default target. */
export function moveTowardFoe(context, enemy, speed, range, base) {
  const destination = globalThis.canvas?.grid && enemy ? bestReachableAttackCenter(context, enemy, speed, range) : null;
  if (!destination) return null;
  const reason = t("Dnd5e.MoveTowardReason", "Move to {name}.", { name: enemy.name });
  return {
    ...base,
    id: `dnd5e-toward-${enemy.id}`,
    destination: { x: destination.x, y: destination.y },
    preferredTarget: { id: enemy.id, name: enemy.name ?? "", type: "enemy" },
    suggestedTarget: { id: enemy.id, name: enemy.name ?? "", type: "enemy" },
    score: 0,
    reason,
    reasons: [reason],
  };
}
