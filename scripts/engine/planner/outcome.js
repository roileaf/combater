// Outcome model: a whole turn valued by what it does to the board, in HP-equivalents.
// Terms: damage dealt, kills, damage taken, conditions, healing, resources, next turn.
// Behind a dev flag until it proves out on the replayed pilot fixtures: "legacy" | "outcome".
import { t } from "../../i18n.js";
import { systemFamily, systemId } from "../../system.js";
import { planningEngine } from "../../settings.js";
import { normalizedActionFacts } from "../action/facts.js";
import { dangerRatio, foeDanger, judgesByFight } from "../../rules/npc-targeting.js";
import { projectContextFromPlanState } from "../plan-state.js";
import { planEndState, provokingEnemies, threatsWithShare } from "./danger.js";
import { damageAdjustment, damageAverage, degreeDistribution, hasSpellcastingCapability, hpPercent, targetFullyImmuneToDamage } from "../scoring/facts.js";

// Plan score points per HP-equivalent (the scale endPositionDanger already uses).
export const SCORE_POINTS_PER_HP = 2;

export function planScoringMode(context) {
  const mode = context?.planScoring ?? globalThis.__combaterPlanScoring ?? planningEngine();
  const system = context?.system ?? systemId();
  // PF2e and Starfinder 2e (same rules family); D&D 5e keeps legacy scoring.
  return mode === "outcome" && systemFamily(system) === "pf2e" ? "outcome" : "legacy";
}

const round6 = (value) => Math.round(value * 1e6) / 1e6;

function traitList(action) {
  const traits = action?.traits ?? action?.item?.system?.traits?.value ?? action?.activityProfile?.traits ?? [];
  return Array.isArray(traits) ? traits.map((trait) => String(trait?.value ?? trait).toLowerCase()) : [];
}

// The attack modifier of the first attack this turn (MAP applied separately).
// "+24" or "+19 (MAP -5)" -> the leading number.
function labelModifier(label) {
  const match = /^\s*([+-]?\d+)/.exec(String(label ?? ""));
  return match ? Number(match[1]) : null;
}

function baseAttackModifier(action) {
  const variants = action?.strike?.variants;
  const firstVariant = Array.isArray(action?.variants) ? action.variants[0] : null;
  const value = action?.attackModifier ?? (Array.isArray(variants) ? variants[0]?.modifier : null) ?? action?.strike?.modifier
    ?? action?.strike?.totalModifier ?? (firstVariant && labelModifier(firstVariant.label) !== null ? labelModifier(firstVariant.label) - (Number(firstVariant.penalty) || 0) : null)
    ?? (typeof action?.spellAttack === "number" ? action.spellAttack : null) ?? action?.attackBonus ?? action?.preflight?.modifier;
  if (Number.isFinite(Number(value)) && value !== null) return Number(value);
  // A spell attack: the spell attack modifier is the spell DC minus 10.
  const dc = Number(action?.spellDc);
  return Number.isFinite(dc) && dc > 10 && action?.spellDc !== null ? dc - 10 : null;
}

// Outcome math can price this step: a damage step whose attack bonus (if it rolls) is known.
function outcomeEvaluable(step) {
  return !isAttackRoll(step) || baseAttackModifier(step) !== null;
}

function multipleAttackPenalty(action, attackIndex) {
  const index = Math.max(0, Math.min(2, Number(attackIndex) || 0));
  const step = traitList(action).includes("agile") ? 4 : 5;
  return index * step;
}

// Ruling (user): no estimated AC or saves for unknown targets. An unknown AC reads as the attacker's own
// modifier + 10 (about 50% on the first attack), so target choice never rests on a guessed AC; MAP still applies.
function uninformedAc(modifier) {
  return modifier + 10;
}

function knowsAc(context, target) {
  return context?.isGM === true || target?.bestiaryAcKnown === true;
}

// The creature's sheet: on the entity only for a GM (players get null).
function sheet(entity) {
  return entity?.actor?.document ?? null;
}

// A creature's level: from its sheet for a GM, else the planning creature's own level (encounters
// are built around the party's level).
function entityLevel(context, entity) {
  const level = Number(entity?.level ?? sheet(entity)?.level ?? sheet(entity)?.system?.details?.level?.value);
  if (Number.isFinite(level)) return level;
  const own = Number(context?.profile?.level ?? context?.actor?.level ?? context?.actor?.document?.level);
  return Number.isFinite(own) ? own : 1;
}

function targetArmorClass(context, target, modifier) {
  const ac = Number(target?.ac?.value ?? target?.ac ?? sheet(target)?.system?.attributes?.ac?.value);
  if (knowsAc(context, target) && Number.isFinite(ac)) return ac;
  return uninformedAc(modifier);
}

// Damage that lands per hit after immunity, resistance and weakness.
function damagePerHit(context, action, target, average) {
  if (targetFullyImmuneToDamage(context, action, target)) return 0;
  const adjustment = damageAdjustment(context, action, target);
  if (adjustment?.immune) return 0;
  return Math.max(0, average - (adjustment?.resistance ?? 0) + (adjustment?.weakness ?? 0));
}

export function expectedAttackOutcome(context, step, target, attackIndex = 0) {
  const average = Number(damageAverage(step)) || 0;
  const modifier = baseAttackModifier(step);
  if (modifier === null || !target) return { hit: 0, crit: 0, expectedDamage: 0 };
  const odds = degreeDistribution(modifier - multipleAttackPenalty(step, attackIndex), targetArmorClass(context, target, modifier));
  const hitDamage = damagePerHit(context, step, target, average);
  const critDamage = damagePerHit(context, step, target, average * 2);
  return {
    hit: round6(odds.success),
    crit: round6(odds.criticalSuccess),
    expectedDamage: round6(odds.success * hitDamage + odds.criticalSuccess * critDamage),
  };
}

// Moderate creature HP by level (GM Core), for foes whose HP the actor's side hasn't seen.
export function estimatedMaxHp(level) {
  const value = Number(level);
  return Math.max(8, 16 * (Number.isFinite(value) ? value : 1) + 5);
}

function exactHp(foe) {
  const value = Number(foe?.hp?.value ?? foe?.hp ?? sheet(foe)?.system?.attributes?.hp?.value);
  return Number.isFinite(value) ? value : null;
}

export function knownHp(context, foe) {
  const exact = exactHp(foe);
  if (exact !== null && (context?.isGM === true || foe?.hpKnown === true)) return exact;
  // Once wounded, the party has seen the damage: the context carries the HP left.
  const seen = Number(foe?.hpValue);
  if (Number.isFinite(seen)) return seen;
  const share = hpPercent(foe);
  if (!Number.isFinite(share)) return null;
  const sheetMax = context?.isGM === true ? Number(foe?.hp?.max ?? foe?.actor?.system?.attributes?.hp?.max ?? sheet(foe)?.system?.attributes?.hp?.max) : NaN;
  const max = Number.isFinite(sheetMax) && sheetMax > 0 ? sheetMax : estimatedMaxHp(entityLevel(context, foe));
  return Math.max(share > 0 ? 1 : 0, Math.round(share * max));
}

// attacks: [{ hit, crit, damage }] in order (damage per normal hit; a crit doubles it).
export function killChance(context, foe, attacks) {
  const hp = knownHp(context, foe);
  if (!Number.isFinite(hp) || hp <= 0 || !attacks?.length) return 0;
  let dropped = 0;
  const walk = (index, dealt, chance) => {
    if (chance <= 0) return;
    if (dealt >= hp) {
      dropped += chance;
      return;
    }
    if (index >= attacks.length) return;
    const { hit = 0, crit = 0, damage = 0 } = attacks[index];
    walk(index + 1, dealt + damage * 2, chance * crit);
    walk(index + 1, dealt + damage, chance * hit);
    walk(index + 1, dealt, chance * Math.max(0, 1 - hit - crit));
  };
  walk(0, 0, 1);
  return round6(dropped);
}

function foeStrikeDamage(foe, context = null) {
  const level = entityLevel(context, foe);
  const strikes = Array.isArray(foe?.strikes) ? foe.strikes : [];
  const known = Math.max(0, ...strikes.map((entry) => Number(entry?.damageAverage ?? entry?.averageDamage) || 0));
  return known || 2 * level + 6;
}

// What a foe is expected to deal next round: its best known Strike, else a moderate one for its level.
export function foeThreat(context, foe) {
  const perHit = foeStrikeDamage(foe, context);
  // About 1.2 hits a round from three actions at moderate odds.
  const caster = hasSpellcastingCapability({ actor: foe?.actor, profile: foe }) ? 5 : 0;
  return round6(1.2 * perHit + caster);
}

function enemyPool(context) {
  return context?.battlefield?.enemies ?? context?.enemies ?? [];
}

function stepTarget(context, step) {
  const reference = step?.preferredTarget ?? step?.suggestedTarget ?? null;
  if (!reference || reference.type === "self" || reference.type === "ally") return null;
  return enemyPool(context).find((entry) => entry?.id === reference.id) ?? reference;
}

function isAttackRoll(step) {
  return step?.source === "strike" || traitList(step).includes("attack") || step?.isAttack === true;
}

function isSingleTargetDamage(step) {
  return Number(damageAverage(step)) > 0 && !Number(step?.activityProfile?.areaHitCount) && (isAttackRoll(step) || ["damage", "attack"].includes(step?.role));
}

// Basic save against an unknown save: critical failure double, failure full, success half.
const NEUTRAL_BASIC_SAVE_SHARE = 0.05 * 2 + 0.45 + 0.45 * 0.5;
function basicSaveShare(step) {
  const odds = step?.preflight?.odds;
  if (!odds) return NEUTRAL_BASIC_SAVE_SHARE;
  return odds.criticalFailure * 2 + odds.failure + odds.success * 0.5;
}

// Each creature caught takes the damage after its own immunity, resistance and weakness when the
// placement names them; allies caught count against it.
function areaDamage(context, step) {
  const enemies = Number(step?.activityProfile?.areaHitCount) || 0;
  if (!enemies) return 0;
  const option = step?.activityProfile?.areaPlacementOptions?.[0];
  const allies = Number(option?.allyCount) || 0;
  const average = Number(damageAverage(step)) || 0;
  const share = basicSaveShare(step);
  const ids = Array.isArray(option?.enemyIds) ? option.enemyIds : null;
  const caught = ids ? ids.map((id) => enemyPool(context).find((entry) => entry?.id === id)).filter(Boolean) : [];
  const enemyDamage = ids && caught.length === ids.length
    ? caught.reduce((sum, enemy) => sum + damagePerHit(context, step, enemy, average), 0)
    : average * enemies;
  return round6(share * (enemyDamage - average * allies));
}

// Below a quarter HP the next hits may drop the actor: the same damage weighs more.
const NEAR_DEATH_SHARE = 0.25;
const NEAR_DEATH_WEIGHT = 1.5;
// One Strike at moderate odds lands about 60% of its damage (a Reactive Strike).
const SINGLE_STRIKE_SHARE = 0.6;

// inputs: { threats: [{ enemy, share }], provoked: [enemy], hpShare }. Negative HP-equivalents.
export function damageTakenTerm(context, { threats = [], provoked = [], hpShare = 1 } = {}) {
  const reasons = [];
  let taken = 0;
  for (const enemy of provoked) {
    taken += SINGLE_STRIKE_SHARE * foeStrikeDamage(enemy, context);
    reasons.push(t("ScoreReason.OutcomeProvokes", "Provokes {target}'s Reactive Strike", { target: enemy?.name ?? "?" }));
  }
  for (const { enemy, share } of threats) taken += share * foeThreat(context, enemy);
  const weight = Number(hpShare) < NEAR_DEATH_SHARE ? NEAR_DEATH_WEIGHT : 1;
  return { value: taken ? round6(-taken * weight) : 0, reasons };
}

function actorHpShare(context) {
  const share = Number(hpPercent(context?.profile ?? context?.actor?.profile ?? {}));
  return Number.isFinite(share) ? Math.max(0, Math.min(1, share)) : 1;
}

// What each condition does for the actor's side: AC it strips (more of our hits land) and the
// share of the foe's next round it takes away.
const CONDITION_EFFECTS = {
  frightened: (n) => ({ ac: n, threat: 0.1 * n }),
  "off-guard": () => ({ ac: 2, threat: 0 }),
  flatfooted: () => ({ ac: 2, threat: 0 }),
  prone: () => ({ ac: 2, threat: 1 / 3 }),
  clumsy: (n) => ({ ac: n, threat: 0 }),
  enfeebled: (n) => ({ ac: 0, threat: 0.05 * n }),
  sickened: (n) => ({ ac: n, threat: 0.1 * n }),
  slowed: (n) => ({ ac: 0, threat: Math.min(1, n / 3) }),
  stunned: (n) => ({ ac: 0, threat: Math.min(1, n / 3) }),
  dazzled: () => ({ ac: 0, threat: 0.2 }),
  blinded: () => ({ ac: 0, threat: 0.4 }),
  grabbed: () => ({ ac: 2, threat: 0.2 }),
  restrained: () => ({ ac: 2, threat: 0.4 }),
  immobilized: () => ({ ac: 0, threat: 0.2 }),
  paralyzed: () => ({ ac: 4, threat: 1 }),
};
const ACCURACY_PER_POINT = 0.05;

function stepConditions(step) {
  const slug = String(step?.slug ?? "").toLowerCase();
  if (slug === "demoralize") return [{ slug: "frightened", value: 1, critValue: 2 }];
  return normalizedActionFacts(step).effects.appliedConditions.map((entry) => {
    const [name, value] = String(entry).split(/[\s-](?=\d)/);
    return { slug: name, value: Number(value) || 1, critValue: Number(value) || 1 };
  }).filter((entry) => CONDITION_EFFECTS[entry.slug]);
}

function landingOdds(step) {
  const odds = step?.preflight?.odds;
  if (!odds) return { land: 0.5, crit: 0.05 };
  // A save: the foe's failure lands it; an attack or check: our success does.
  const save = step?.preflight?.mode === "save";
  return save
    ? { land: odds.failure + odds.criticalFailure, crit: odds.criticalFailure }
    : { land: odds.success + odds.criticalSuccess, crit: odds.criticalSuccess };
}

// options: { attacksAfter: attacks the side will still make on the target, perAttackDamage }.
export function conditionTerm(context, step, target, { attacksAfter = 1, perAttackDamage = null } = {}) {
  const conditions = stepConditions(step);
  if (!conditions.length || !target) return { value: 0, reasons: [] };
  const { land, crit } = landingOdds(step);
  const perAttack = Number(perAttackDamage) || 2 * (Number(context?.profile?.level ?? context?.actor?.level) || 1) + 6;
  let value = 0;
  const reasons = [];
  for (const condition of conditions) {
    const effect = (n) => CONDITION_EFFECTS[condition.slug](n);
    const worth = (n) => effect(n).ac * ACCURACY_PER_POINT * perAttack * attacksAfter + effect(n).threat * foeThreat(context, target);
    value += (land - crit) * worth(condition.value) + crit * worth(condition.critValue);
    reasons.push(t("ScoreReason.OutcomeCondition", "{condition} on {target}", { condition: condition.slug, target: target.name }));
  }
  return { value: round6(value), reasons };
}

function allyHp(context, ally) {
  const value = Number(ally?.hp?.value ?? ally?.hp ?? sheet(ally)?.system?.attributes?.hp?.value);
  const max = Number(ally?.hp?.max ?? ally?.maxHp ?? sheet(ally)?.system?.attributes?.hp?.max);
  if (Number.isFinite(value) && Number.isFinite(max) && max > 0) return { value, max };
  const total = estimatedMaxHp(entityLevel(context, ally));
  const seen = Number(ally?.hpValue);
  return { value: Number.isFinite(seen) ? seen : Math.round(hpPercent(ally) * total), max: Math.max(total, Number.isFinite(seen) ? seen : 0) };
}

// Down: dying, unconscious or dead, or at exactly 0 HP; a sliver of HP is still standing.
function isDying(entity) {
  const slugs = Array.isArray(entity?.conditions) ? entity.conditions : entity?.conditions?.slugs ?? [];
  if (["dying", "unconscious", "dead"].some((slug) => slugs.includes(slug))) return true;
  const value = Number(entity?.hp?.value ?? entity?.hp ?? sheet(entity)?.system?.attributes?.hp?.value ?? entity?.hpValue);
  return Number.isFinite(value) ? value <= 0 : hpPercent(entity) === 0;
}

// A creature's own next round, for weighing a dying ally's return.
function creatureWorth(entity) {
  return 1.2 * (2 * (Number(entity?.level) || 1) + 6);
}

export function healingTerm(context, step, ally) {
  if (!ally) return { value: 0, reasons: [] };
  const average = Number(damageAverage(step)) || Number(step?.damageProfile?.average) || 10;
  const { value, max } = allyHp(context, ally);
  const restored = Math.max(0, Math.min(average, max - Math.max(0, value)));
  if (isDying(ally)) {
    return { value: round6(restored + 2 * creatureWorth(ally)), reasons: [t("ScoreReason.OutcomeRevives", "Brings {target} back up", { target: ally.name })] };
  }
  const share = max > 0 ? value / max : 1;
  const risk = share < 0.25 ? 0.75 : share < 0.5 ? 0.3 : 0.05;
  return { value: round6(restored * (1 + risk)), reasons: [] };
}

function spentUnits(step) {
  const traits = traitList(step);
  if (traits.includes("cantrip")) return 0;
  const resource = step?.spellResource;
  if (resource?.type === "focus" || step?.focusCost) return 3;
  if (resource || (String(step?.source ?? "").startsWith("spell") && Number(step?.castRank ?? step?.rank) > 0)) {
    return Number(resource?.rank ?? step?.castRank ?? step?.rank) || 1;
  }
  if (step?.item?.type === "consumable") return Math.max(1, Math.ceil((Number(step.item.system?.level?.value) || 1) / 2));
  return 0;
}

// Spending a slot, focus point or consumable costs more in an easy fight (it may be needed later).
export function resourceTerm(context, step) {
  const units = spentUnits(step);
  if (!units) return 0;
  const foes = context?.battlefield?.enemies ?? context?.enemies ?? [];
  const threat = foes.reduce((total, foe) => total + foeThreat(context, foe) * Math.max(0, hpPercent(foe)), 0);
  const side = [...(context?.battlefield?.allies ?? context?.allies ?? []), context?.profile ?? {}]
    .reduce((total, entity) => total + Math.max(0, allyHp(context, entity).value), 0);
  const difficulty = side > 0 ? threat / side : 0.2;
  const multiplier = Math.max(0.5, Math.min(2, 0.15 / Math.max(0.01, difficulty)));
  return round6(-units * 3 * multiplier);
}

export function nextTurnTerm(_context, { stridesSaved = 0, endsLoaded = false, strikeValue = 0 } = {}) {
  return round6((Number(stridesSaved) || 0) * strikeValue + (endsLoaded ? strikeValue : 0));
}

const DAMAGE_TAKEN_WEIGHT = { cautious: 1.5, coward: 2, aggressive: 0.6, berserker: 0.3 };
// Personality as weights on the terms rather than separate bonuses.
export function weighTerms(terms, tactic, { mindless = false } = {}) {
  const temperament = tactic?.effectiveTemperament ?? tactic?.temperament ?? "auto";
  return {
    ...terms,
    damageTaken: terms.damageTaken * (DAMAGE_TAKEN_WEIGHT[temperament] ?? 1),
    kills: mindless ? 0 : terms.kills,
    conditions: mindless ? 0 : terms.conditions,
  };
}

function emptyTerms() {
  return { damage: 0, kills: 0, damageTaken: 0, conditions: 0, healing: 0, resources: 0, nextTurn: 0 };
}

// A whole plan's value in HP-equivalents, plus plain-words reasons for Explain.
function allyTarget(context, step) {
  const reference = step?.preferredTarget ?? step?.suggestedTarget ?? null;
  if (!reference || reference.type === "self") return context?.profile ?? null;
  return (context?.battlefield?.allies ?? context?.allies ?? []).find((entry) => entry?.id === reference.id) ?? reference;
}

export function evaluatePlanOutcome(context, initialState, steps, endState, { tactic = null } = {}) {
  const keepsHittingDowned = (tactic?.effectiveTemperament ?? tactic?.temperament) === "berserker";
  const terms = emptyTerms();
  const reasons = [];
  // What legacy scoring can't see: damage gained or lost by aiming at another foe, and how much
  // safer or more exposed the end square is than the starting one (Reactive Strikes excluded).
  const extras = { retarget: 0, position: 0 };
  const attacksOn = new Map();
  let attackIndex = 0;
  const living = (context?.battlefield?.allies ?? context?.allies ?? []).filter((ally) => hpPercent(ally) > 0).length;
  for (const [index, step] of (steps ?? []).entries()) {
    const conditionTarget = stepConditions(step).length ? stepTarget(context, step) : null;
    if (conditionTarget) {
      const later = steps.slice(index + 1).filter((other) => isAttackRoll(other) && stepTarget(context, other)?.id === conditionTarget.id).length;
      const condition = conditionTerm(context, step, conditionTarget, { attacksAfter: later + 0.5 * living });
      // An area condition lands on every creature it catches (valued like the named target).
      terms.conditions += condition.value * Math.max(1, Number(step?.activityProfile?.areaHitCount) || 1);
      if (condition.value > 0) reasons.push(...condition.reasons);
    }
    if (Number(step?.activityProfile?.areaHitCount) > 0) {
      terms.damage += areaDamage(context, step);
      continue;
    }
    if (["healing", "self-healing"].includes(step?.role)) {
      const healed = healingTerm(context, step, allyTarget(context, step));
      terms.healing += healed.value;
      reasons.push(...healed.reasons);
      terms.resources += resourceTerm(context, step);
      continue;
    }
    if (!isSingleTargetDamage(step)) continue;
    const target = stepTarget(context, step);
    if (!target) continue;
    terms.resources += resourceTerm(context, step);
    // A downed foe: most creatures move on to one still standing.
    if (isDying(target) && !keepsHittingDowned) {
      if (isAttackRoll(step)) attackIndex += 1;
      continue;
    }
    const average = Number(damageAverage(step)) || 0;
    const result = isAttackRoll(step)
      ? expectedAttackOutcome(context, step, target, attackIndex)
      : { hit: 1, crit: 0, expectedDamage: damagePerHit(context, step, target, average) };
    if (step?.widenedFrom && step?.widenedFromTarget) {
      const original = enemyPool(context).find((entry) => entry?.id === step.widenedFromTarget.id);
      if (original) {
        const before = isAttackRoll(step)
          ? expectedAttackOutcome(context, step, original, attackIndex).expectedDamage
          : damagePerHit(context, step, original, average);
        // Damage on a dangerous foe is worth more to an NPC than the same damage on a harmless one.
        const worth = (foe) => (judgesByFight(context) ? dangerRatio(context, foe) : 1);
        extras.retarget += result.expectedDamage * worth(target) - before * worth(original);
      }
    }
    if (isAttackRoll(step)) attackIndex += 1;
    terms.damage += result.expectedDamage;
    const list = attacksOn.get(target.id ?? target.name) ?? { target, attacks: [] };
    list.attacks.push({ hit: result.hit, crit: result.crit, damage: damagePerHit(context, step, target, average) });
    attacksOn.set(target.id ?? target.name, list);
  }
  for (const { target, attacks } of attacksOn.values()) {
    const chance = killChance(context, target, attacks);
    if (chance <= 0) continue;
    terms.kills += chance * (judgesByFight(context) ? foeDanger(context, target) : foeThreat(context, target));
    if (chance >= 0.5) {
      reasons.push(t("ScoreReason.OutcomeLikelyDrops", "Likely drops {target} ({hp} HP)", { target: target.name, hp: knownHp(context, target) }));
    }
  }
  if (initialState) {
    const end = endState ?? planEndState(context, initialState, steps);
    const taken = damageTakenTerm(context, {
      threats: threatsWithShare(projectContextFromPlanState(context, end)),
      provoked: provokingEnemies(context, initialState, steps),
      hpShare: actorHpShare(context),
    });
    terms.damageTaken += taken.value;
    reasons.push(...taken.reasons);
    const hpShare = actorHpShare(context);
    const atEnd = damageTakenTerm(context, { threats: threatsWithShare(projectContextFromPlanState(context, end)), hpShare }).value;
    const atStart = damageTakenTerm(context, { threats: threatsWithShare(context), hpShare }).value;
    extras.position = atEnd - atStart;
  }
  extras.retarget = round6(extras.retarget);
  extras.position = round6(extras.position);
  for (const key of Object.keys(terms)) terms[key] = round6(terms[key]);
  const value = round6(Object.values(terms).reduce((total, term) => total + term, 0));
  return { value, terms, reasons, extras };
}

// The steps whose legacy score the damage and kill terms replace.
export function countsAsDamageStep(context, step) {
  if (Number(step?.activityProfile?.areaHitCount) > 0) return Number(damageAverage(step)) > 0;
  return isSingleTargetDamage(step) && stepTarget(context, step) !== null;
}

// Hybrid period: outcome HP converted to this turn's legacy score scale, so attacks are ranked
// against each other by outcome while their weight against legacy-scored steps (buffs, heals,
// movement) stays where it was. Ratio of the damage candidates' legacy scores to their outcome.
const scaleCache = new WeakMap();
// Null when no damage option this turn can be priced: there is nothing to calibrate against.
export function calibratedScale(context, candidates = []) {
  outcomeScale(context, candidates);
  return calibratedCache.get(candidates) ? scaleCache.get(candidates) : null;
}

const calibratedCache = new WeakMap();
export function outcomeScale(context, candidates = []) {
  if (scaleCache.has(candidates)) return scaleCache.get(candidates);
  let legacy = 0;
  let value = 0;
  for (const candidate of candidates) {
    if (!countsAsDamageStep(context, candidate) || !outcomeEvaluable(candidate)) continue;
    const outcome = evaluatePlanOutcome(context, null, [candidate], null);
    const worth = outcome.terms.damage + outcome.terms.kills;
    if (worth <= 0) continue;
    legacy += Math.max(0, Number(candidate.score) || 0);
    value += worth;
  }
  const scale = value > 0 && legacy > 0 ? legacy / value : SCORE_POINTS_PER_HP;
  scaleCache.set(candidates, scale);
  calibratedCache.set(candidates, value > 0 && legacy > 0);
  return scale;
}

// Steps whose legacy score an outcome term replaces: damage, and conditions on a foe.
export function replacedByOutcome(context, step) {
  if (countsAsDamageStep(context, step) && !outcomeEvaluable(step)) return false;
  return countsAsDamageStep(context, step) || ["healing", "self-healing"].includes(step?.role) || (stepConditions(step).length > 0 && stepTarget(context, step) !== null);
}

// The best single damage option this turn, in HP: what one action of next turn is worth.
// Cached per candidates array, like the scale: one turn's options.
const strikeValueCache = new WeakMap();
export function strikeValue(context, candidates = []) {
  if (strikeValueCache.has(candidates)) return strikeValueCache.get(candidates);
  let best = 0;
  for (const candidate of candidates) {
    if (!countsAsDamageStep(context, candidate)) continue;
    const outcome = evaluatePlanOutcome(context, null, [candidate], null);
    best = Math.max(best, outcome.terms.damage);
  }
  strikeValueCache.set(candidates, best);
  return best;
}

function actorIsMindless(context) {
  const traits = context?.profile?.traits ?? context?.actor?.document?.system?.traits?.value ?? [];
  return Array.isArray(traits) && traits.map((trait) => String(trait).toLowerCase()).includes("mindless");
}

// The plan-score change outcome scoring makes (hybrid period): weighed terms in this turn's score
// scale, minus the legacy pieces they replace.
// Additive: the legacy score stands; outcome adds, in legacy points, what legacy can't see — kill
// chance, damage gained or lost by switching targets, and end-square safety vs the start. Points per
// HP: half the turn's calibrated scale, kept within OUTCOME_WEIGHT_RANGE.
const OUTCOME_WEIGHT_RANGE = [2, 12];
export function outcomePlanDelta(context, steps, candidates, { outcome, tactic = null } = {}) {
  const scale = calibratedScale(context, candidates);
  if (scale === null || !outcome) return 0;
  const weight = Math.min(OUTCOME_WEIGHT_RANGE[1], Math.max(OUTCOME_WEIGHT_RANGE[0], scale / 2));
  const extras = outcome.extras ?? { retarget: 0, position: 0 };
  const weighed = weighTerms({ kills: outcome.terms.kills, damage: extras.retarget, damageTaken: extras.position }, tactic, { mindless: actorIsMindless(context) });
  return weight * ((weighed.kills ?? 0) + (weighed.damage ?? 0) + (weighed.damageTaken ?? 0));
}
