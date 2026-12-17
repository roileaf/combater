import { advancePlanState, projectContextFromPlanState } from "../plan-state.js";
import { contextEnemies } from "../target-pool.js";
import { hpPercent as entityHpPercent } from "../scoring/facts.js";
import { manipulateActionMayProvoke, movingActionMayProvoke, reactiveStrikeKnown } from "../scoring/rk-warnings.js";
import { W } from "./weights.js";

// The enemy's turn: where does this plan leave you? Each enemy that can reach you at the end of the
// turn (its melee reach, 5 ft by default) will likely attack. Plans are compared on the *change*
// against where you start, so a plan that doesn't move is unaffected, walking into a crowd costs,
// and stepping out of reach is worth something. Low HP and a cautious temperament weigh it more.

// A certain free enemy Strike, weighed against a Strike of your own (~120-180 points): about a
// half of one. At 18 a plan would happily trade a Reactive Strike for a Demoralize; at 50 NPC
// casters still cast next to a Fighter the pilot experts stepped away from.
const TEMPERAMENT_FACTOR = { cautious: 1.5, coward: 2, opportunist: 1, aggressive: 0.6, berserker: 0.3 };
// Casters and supports have the AC and HP of the back line, and ranged options to fight from there.
const BACK_LINE_ROLES = new Set(["spell-damage", "artillery", "healer", "buffer", "debuffer", "support"]);

// Below a quarter HP the next hit may drop you: staying in reach costs far more than an attack gains.
function lowHpFactor(hp) {
  if (hp >= 0.25) return 1;
  return 1 + 5 * ((0.25 - hp) / 0.25);
}

function threatsAt(context) {
  return contextEnemies(context).filter((enemy) => {
    const distance = Number(enemy?.distance);
    if (!Number.isFinite(distance)) return false;
    if (enemy?.hpPercent === 0) return false;
    const conditions = enemy?.conditions?.slugs ?? [];
    if (["unconscious", "paralyzed", "petrified", "stunned"].some((slug) => conditions.includes(slug))) return false;
    const reach = Number(enemy?.meleeReach ?? enemy?.reach ?? 5) || 5;
    return distance <= reach;
  }).length;
}

// The longest range increment among a foe's ranged Strikes, read off its sheet (GM only); 0 when
// unknown or it has none.
function knownRangedIncrement(enemy) {
  const actions = enemy?.actor?.document?.system?.actions;
  if (!Array.isArray(actions)) return 0;
  let best = 0;
  for (const action of actions) {
    const item = action?.item ?? action?.weapon;
    if (!item?.isRanged) continue;
    const range = Number(item?.range?.increment ?? item?.range?.max ?? (typeof item?.range === "number" ? item.range : 0));
    if (Number.isFinite(range) && range > best) best = range;
  }
  return best;
}

// Outcome scoring: which enemies can hit you where you stand, and how surely. In reach, or within
// two range increments of a known ranged Strike (one -2 penalty): a full round of attacks (closing on a gunner
// costs nothing extra); within a Stride of reach: about half (one action spent moving).
export function threatsWithShare(context) {
  return contextEnemies(context).flatMap((enemy) => {
    const distance = Number(enemy?.distance);
    if (!Number.isFinite(distance) || enemy?.hpPercent === 0) return [];
    const conditions = enemy?.conditions?.slugs ?? [];
    if (["unconscious", "paralyzed", "petrified", "stunned"].some((slug) => conditions.includes(slug))) return [];
    const reach = Number(enemy?.meleeReach ?? enemy?.reach ?? 5) || 5;
    if (distance <= reach || distance <= 2 * knownRangedIncrement(enemy)) return [{ enemy, share: 1 }];
    const speed = Number(enemy?.speed ?? enemy?.landSpeed ?? 25) || 25;
    return distance <= reach + speed ? [{ enemy, share: 0.5 }] : [];
  });
}

function hpPercent(context) {
  const value = Number(entityHpPercent(context?.profile ?? context?.actor?.profile ?? {}));
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
}

// The turn-start board is the same for every plan in a search.
const beforeCache = new WeakMap();

export function planEndState(context, initialState, steps) {
  let state = initialState;
  for (const step of steps ?? []) state = advancePlanState(context, state, step);
  return state;
}

// Striding away from (or past) an enemy with Reactive Strike gives it a free attack: count each
// Stride that starts inside such an enemy's reach. A Step doesn't provoke. Casting a manipulate
// spell, drawing or reloading inside its reach provokes too. Only a Reactive Strike the planner
// knows of counts (a GM's, or one the party has learned through Intel).
const mayProvoke = (step) => movingActionMayProvoke(step) || manipulateActionMayProvoke(step);
function reactiveStrikesProvoked(context, initialState, steps) {
  return provokingEnemies(context, initialState, steps).length;
}

export function provokingEnemies(context, initialState, steps) {
  if (!initialState || !steps?.some?.(mayProvoke)) return [];
  let state = initialState;
  const provoked = [];
  for (const step of steps) {
    if (mayProvoke(step)) {
      // Stand Still answers moving, not a manipulate action; Reactive Strike answers both.
      const kind = movingActionMayProvoke(step) ? "move" : "manipulate";
      provoked.push(...contextEnemies(projectContextFromPlanState(context, state)).filter((enemy) => {
        const distance = Number(enemy?.distance);
        const reach = Number(enemy?.meleeReach ?? enemy?.reach ?? 5) || 5;
        return Number.isFinite(distance) && distance <= reach && enemy?.hpPercent !== 0 && reactiveStrikeKnown(context, enemy, kind);
      }));
    }
    state = advancePlanState(context, state, step);
  }
  return provoked;
}

export function endPositionDanger(context, initialState, steps, temperament = "auto", endState = null, role = null) {
  if (!initialState || !Array.isArray(steps) || !steps.length) return { delta: 0, scoreDelta: 0 };
  const state = endState ?? planEndState(context, initialState, steps);
  const provoked = reactiveStrikesProvoked(context, initialState, steps);
  const moved = state.positionChanged || state.approaches?.size > 0;
  if (!moved && !provoked) return { delta: 0, scoreDelta: 0 };
  let before = 0;
  let after = 0;
  if (moved) {
    if (!beforeCache.has(initialState)) beforeCache.set(initialState, threatsAt(projectContextFromPlanState(context, initialState)));
    before = beforeCache.get(initialState);
    after = threatsAt(projectContextFromPlanState(context, state));
  }
  const delta = after - before;
  if (!delta && !provoked) return { delta: 0, scoreDelta: 0, before, after };
  const hp = hpPercent(context);
  // Near death, a PC (or a cautious NPC) gets out; most monsters fight on.
  const flees = context?.actor?.document?.type === "character" || context?.profile?.actorType === "character"
    || ["cautious", "coward"].includes(temperament);
  const weight = (flees ? lowHpFactor(hp) : 1) * (1 + 2 * (1 - hp))
    * (TEMPERAMENT_FACTOR[temperament] ?? 1) * (BACK_LINE_ROLES.has(role) ? W.backLineFactor : 1);
  // A provoked Reactive Strike is a certain free attack now, not a maybe on the enemy's turn.
  return { delta, before, after, provoked, scoreDelta: -Math.round((delta * W.pointsPerThreat + provoked * W.pointsPerProvokedStrike) * weight) };
}

// Near death, what matters is not the change but the absolute exposure: every enemy that can reach
// you where the plan ends may drop you, unless the plan heals you back out of that range first.
// Only for those who would flee (PCs, cautious or cowardly NPCs); most monsters fight on.
const NEAR_DEATH_HP = 0.25;
// At a sliver of HP the next hit ends your turns: that outweighs any attack this turn could make.

// "3d8+10" -> 23.5.
function averageFormula(formula) {
  const text = String(formula ?? "").replace(/\s+/g, "");
  if (!text) return 0;
  let total = 0;
  let rest = text;
  for (const [match, count, faces] of text.matchAll(/(\d*)d(\d+)/gi)) {
    total += (Number(count) || 1) * (Number(faces) + 1) / 2;
    rest = rest.replace(match, "");
  }
  for (const [, sign, value] of rest.matchAll(/([+-])(\d+)/g)) total += sign === "-" ? -Number(value) : Number(value);
  return Math.max(0, total);
}

// A potion or elixir carries its healing roll on the item ("3d8+10"); spells and feats carry an
// average. Unknown: a small guess.
function healingAverage(step) {
  const known = Number(step?.damageProfile?.average ?? step?.averageDamage ?? step?.activityProfile?.averageHealing);
  if (known > 0) return known;
  const damage = step?.item?.system?.damage;
  const formula = typeof damage === "string" ? damage : damage?.formula ?? damage?.value;
  return averageFormula(formula) || 10;
}

function selfHealing(context, steps) {
  const selfId = context?.token?.id ?? context?.actor?.token?.id ?? null;
  return steps.reduce((total, step) => {
    if (step?.role !== "healing") return total;
    const targetId = step?.suggestedTarget?.id ?? step?.preferredTarget?.id ?? null;
    const onSelf = !targetId || targetId === selfId || step?.suggestedTarget?.type === "self";
    if (!onSelf) return total;
    return total + healingAverage(step);
  }, 0);
}

export function nearDeathExposure(context, initialState, steps, temperament = "auto", endState = null) {
  if (!initialState || !Array.isArray(steps) || !steps.length) return { scoreDelta: 0 };
  const hp = hpPercent(context);
  if (hp >= NEAR_DEATH_HP || hp <= 0) return { scoreDelta: 0 };
  const flees = context?.actor?.document?.type === "character" || context?.profile?.actorType === "character"
    || ["cautious", "coward"].includes(temperament);
  if (!flees) return { scoreDelta: 0 };
  const maxHp = Number(context?.actor?.document?.system?.attributes?.hp?.max ?? context?.profile?.hp?.max) || 0;
  const healed = maxHp > 0 ? selfHealing(context, steps) / maxHp : 0;
  const hpAfter = Math.min(1, hp + healed);
  // Healing yourself out of one-hit range is worth its own credit, whoever can reach you: a ranged
  // enemy or a caster drops you as surely as one in melee. Without it a 2-action potion, counted
  // once, loses to three middling actions.
  const enemiesLeft = contextEnemies(context).some((enemy) => enemy?.hpPercent !== 0);
  const urgencyBefore = (NEAR_DEATH_HP - hp) / NEAR_DEATH_HP;
  const urgencyAfter = Math.max(0, (NEAR_DEATH_HP - hpAfter) / NEAR_DEATH_HP);
  const healCredit = enemiesLeft && healed > 0 ? Math.round(W.healOutOfDangerCredit * (urgencyBefore - urgencyAfter)) : 0;
  if (hpAfter >= NEAR_DEATH_HP) return { scoreDelta: healCredit, hpAfter, healCredit };
  const state = endState ?? planEndState(context, initialState, steps);
  const threats = threatsAt(projectContextFromPlanState(context, state));
  if (!threats) return { scoreDelta: healCredit, threats, hpAfter, healCredit };
  return { threats, hpAfter, healCredit, scoreDelta: healCredit - Math.min(W.maxNearDeathPenalty, Math.round(threats * W.pointsPerExposedThreat * urgencyAfter)) };
}

// Defenders (champions, guardians, Defender-role creatures) protect by position: their reactions
// (Retributive Strike, Intercept Strike, Taunt) need them near the threatened ally and in reach of
// the attacker. Count the threatened allies a position covers; plans are compared on the change.
const DEFENDER_CLASSES = new Set(["champion", "guardian"]);
const COVER_RANGE_FEET = 15;
const BACK_LINE_CLASSES = new Set(["wizard", "sorcerer", "witch", "psychic", "bard", "cleric", "druid", "oracle", "summoner", "animist", "necromancer"]);

// A caster in melee or an ally already hurt is the one a defender is for.
function coverWeight(ally) {
  const classSlug = String(placeable(ally)?.actor?.class?.slug ?? "").toLowerCase();
  const hp = Number(ally?.hpPercent);
  return (BACK_LINE_CLASSES.has(classSlug) ? 1.5 : 1) * (hp < 0.5 ? 1.5 : hp < 0.75 ? 1.25 : 1);
}

function isDefender(context, role) {
  if (role === "defender") return true;
  const actor = context?.actor?.document;
  return DEFENDER_CLASSES.has(String(actor?.class?.slug ?? "").toLowerCase());
}

// Context entries carry token summaries; the canvas token (by id) knows its footprint and distances.
function placeable(entity) {
  return globalThis.canvas?.tokens?.get?.(entity?.id) ?? (typeof entity?.token?.distanceTo === "function" ? entity.token : null);
}

function tokenDistance(left, right) {
  try {
    const value = placeable(left)?.distanceTo?.(placeable(right));
    return Number.isFinite(value) ? value : Infinity;
  } catch (_error) {
    return Infinity;
  }
}

function coveredAllies(projected) {
  const selfId = projected?.token?.id ?? null;
  const reach = Number(projected?.profile?.reach ?? projected?.actor?.profile?.reach) || 5;
  const enemies = contextEnemies(projected).filter((enemy) => enemy?.hpPercent !== 0);
  let covered = 0;
  for (const ally of projected?.battlefield?.allies ?? []) {
    if (!ally || ally.id === selfId || ally.hpPercent === 0 || !(Number(ally.distance) <= COVER_RANGE_FEET)) continue;
    const attackers = enemies.filter((enemy) => tokenDistance(enemy, ally) <= (Number(enemy?.meleeReach ?? enemy?.reach) || 5));
    if (!attackers.some((enemy) => Number(enemy?.distance) <= reach)) continue;
    covered += coverWeight(ally);
  }
  return covered;
}

const coverBeforeCache = new WeakMap();
export function defenderCoverage(context, initialState, steps, role = null, endState = null) {
  if (!initialState || !Array.isArray(steps) || !steps.length || !isDefender(context, role)) return { scoreDelta: 0 };
  const state = endState ?? planEndState(context, initialState, steps);
  if (!state.positionChanged) return { scoreDelta: 0 };
  if (!coverBeforeCache.has(initialState)) coverBeforeCache.set(initialState, coveredAllies(projectContextFromPlanState(context, initialState)));
  const before = coverBeforeCache.get(initialState);
  const after = coveredAllies(projectContextFromPlanState(context, state));
  return { before, after, scoreDelta: Math.round((after - before) * W.pointsPerCoveredAlly) };
}
