// Encounter odds: a Monte Carlo estimate of how a fight is likely to go.
//
// Plain-data only. Readers turn Foundry actors into combatant profiles
// (readers/encounter-sim-profile.js); this module never touches Foundry. A seeded generator keeps
// the result the same for the same board, as the rest of Combater's advice is.
//
// The model is theater of the mind: every melee creature can reach every enemy, there is no
// terrain, cover or movement beyond one lost action in round one. It is meant to tell a GM
// "trivial / easy / balanced / hard / deadly", not to predict a fight.
//
// Generic behaviour, driven by profile features (each optional):
// - trip:          Trip (Athletics vs Reflex DC, MAP like a non-agile attack) before striking, if
//                  the target can be knocked prone (size within trip.maxSize, not a
//                  swarm/ooze/incorporeal, not flying). Critical success adds 1d6 bludgeoning;
//                  critical failure knocks the tripper prone.
// - sneakAttack:   extra precision damage against an off-guard target.
// - huntPrey:      one action on a new target; huntPrey.precision on the first hit each round.
// - exploit:       one action on a new target; flat extra damage on every hit against it.
// - flurry:        Flurry of Blows, a flourish: once per turn, one action for two Strikes.
// - spell:         a 2-action damaging spell (basic save of spell.save, spell.targets targets)
//                  while uses last; a vitalityOnly spell (Heal) targets undead only.
// - standStill / disruptPrey / reactiveStrike: a Strike when a foe Stands, if the reactor is in
//                  reach (options.reactorReach); a critical hit from Stand Still or Disrupt Prey
//                  disrupts the Stand (the foe stays prone).
// - kipUp:         stand for free without triggering reactions, kipUp.uses times per fight
//                  (Infinity when the ability has no frequency).
// Off-guard comes from prone, or from flanking (options.offGuardChance for melee attackers).
// A fight still running at maxRounds goes to the side with the larger share of its HP left.

import { mulberry32 } from "./rng.js";
import { averageFormula, rollFormula } from "./dice.js";

export const SIM_SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
const NO_TRIP_TRAITS = ["swarm", "incorporeal", "ooze"];
const NO_PRECISION_TRAITS = ["swarm", "ooze", "incorporeal"];
export const SIM_MAX_RUNS = 5000;

export const SIM_DEFAULTS = Object.freeze({ runs: 400, seed: 20260101, maxRounds: 12, offGuardChance: 0.5, reactorReach: 0.6 });

// Four degrees of success with the natural 20/1 step: 0 crit fail, 1 fail, 2 success, 3 crit.
export function degreeOfSuccess(total, natural, dc) {
  let degree = total >= dc + 10 ? 3 : total >= dc ? 2 : total <= dc - 10 ? 0 : 1;
  if (natural === 20) degree += 1;
  if (natural === 1) degree -= 1;
  return Math.max(0, Math.min(3, degree));
}

function sizeIndex(size) {
  const index = SIM_SIZES.indexOf(size);
  return index < 0 ? 2 : index;
}

export function canBeTripped(foe, tripper) {
  if (!tripper?.features?.trip) return false;
  const traits = foe.traits ?? [];
  if (NO_TRIP_TRAITS.some((trait) => traits.includes(trait))) return false;
  if ((foe.immunities ?? []).includes("prone") || foe.flying) return false;
  return sizeIndex(foe.size) <= sizeIndex(tripper.features.trip.maxSize ?? "lg");
}

export function precisionImmune(creature) {
  if ((creature.immunities ?? []).includes("precision")) return true;
  return NO_PRECISION_TRAITS.some((trait) => (creature.traits ?? []).includes(trait));
}

export function critImmune(creature) {
  return (creature.immunities ?? []).includes("critical-hits");
}

// A Strike's worth: what the reader also sorts by.
export function strikeValue(strike) {
  return (strike?.attack ?? 0) + averageFormula(strike?.damage) / 2;
}

export function bestStrike(profile) {
  const strikes = profile.strikes ?? [];
  const melee = strikes.filter((strike) => !strike.ranged);
  const pool = melee.length ? melee : strikes;
  return pool.reduce((best, strike) => (!best || strikeValue(strike) > strikeValue(best) ? strike : best), null);
}

function freshState(profile) {
  const kipUses = profile.features?.kipUp ? (profile.features.kipUp.uses ?? Infinity) : 0;
  return {
    profile,
    hp: profile.hp,
    prone: false,
    down: false,
    reaction: true,
    kipUses,
    hunted: null,
    exploited: null,
    precisionUsed: false,
    spellUses: profile.features?.spell?.uses ?? 0,
  };
}

const isUp = (state) => !state.down;
const otherSide = (side) => (side === "party" ? "foe" : "party");

function d20(rng) {
  return 1 + Math.floor(rng() * 20);
}

function damageStep(state, amount, stats, side) {
  if (amount <= 0) return;
  state.hp -= amount;
  if (state.hp <= 0 && !state.down) {
    state.down = true;
    if (side === "party") stats.partyDowns += 1;
  }
}

function mapPenalty(agile, index) {
  if (index <= 0) return 0;
  return index === 1 ? (agile ? 4 : 5) : (agile ? 8 : 10);
}

// One Strike, with off-guard, sneak attack, hunt prey precision and exploit damage.
// `targetSide` is the side the target is on.
function strike(rng, attacker, target, strikeData, penalty, stats, options, targetSide) {
  if (!strikeData) return 0;
  const offGuard = target.prone || (!strikeData.ranged && rng() < options.offGuardChance);
  const ac = target.profile.ac - (offGuard ? 2 : 0);
  const pronePenalty = attacker.prone ? 2 : 0;
  const natural = d20(rng);
  let degree = degreeOfSuccess(natural + strikeData.attack - penalty - pronePenalty, natural, ac);
  if (degree < 2) return degree;
  if (degree === 3 && critImmune(target.profile)) degree = 2;
  const features = attacker.profile.features ?? {};
  let amount = rollFormula(strikeData.damage, rng);
  const canPrecision = !precisionImmune(target.profile);
  if (offGuard && features.sneakAttack && canPrecision) amount += rollFormula(features.sneakAttack, rng);
  if (features.huntPrey?.precision && attacker.hunted === target && canPrecision && !attacker.precisionUsed) {
    attacker.precisionUsed = true;
    amount += rollFormula(features.huntPrey.precision, rng);
  }
  if (features.exploit && attacker.exploited === target) amount += features.exploit;
  if ((target.profile.traits ?? []).includes("incorporeal") && !strikeData.force) amount = Math.floor(amount / 2);
  if (degree === 3) amount *= 2;
  damageStep(target, Math.round(amount), stats, targetSide);
  return degree;
}

function pickWeakest(states) {
  return states.filter(isUp).reduce((best, state) => (!best || state.hp < best.hp ? state : best), null);
}

function pickFoeTarget(rng, states) {
  const up = states.filter(isUp);
  if (!up.length) return null;
  // Foes swing at whoever stands in front: heavier armour draws more attacks.
  const weights = up.map((state) => Math.max(1, state.profile.ac - 10));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let roll = rng() * total;
  for (let i = 0; i < up.length; i += 1) {
    roll -= weights[i];
    if (roll <= 0) return up[i];
  }
  return up[up.length - 1];
}

function shuffle(rng, list) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function castSpell(rng, caster, targets, stats, targetSide) {
  const spell = caster.profile.features.spell;
  caster.spellUses -= 1;
  // Vitality-only spells (Heal) hurt undead and nothing else.
  const victims = targets.filter((target) => isUp(target) && (!spell.vitalityOnly || (target.profile.traits ?? []).includes("undead")));
  for (const target of victims.slice(0, spell.targets ?? 1)) {
    const save = target.profile.saves?.[spell.save ?? "reflex"] ?? 0;
    const natural = d20(rng);
    const degree = degreeOfSuccess(natural + save, natural, spell.dc);
    const multiplier = [2, 1, 0.5, 0][degree];
    damageStep(target, Math.round(rollFormula(spell.damage, rng) * multiplier), stats, targetSide);
  }
}

// A prone creature Stands (or Kips Up). Returns false when it went down to a reaction.
function standUp(rng, actor, enemies, stats, options, side) {
  if (actor.kipUses > 0) {
    actor.kipUses -= 1;
    actor.prone = false;
    return true;
  }
  stats.standAttempts += 1;
  let disrupted = false;
  for (const reactor of enemies.filter(isUp)) {
    const rf = reactor.profile.features ?? {};
    const triggers = rf.standStill || rf.reactiveStrike || (rf.disruptPrey && reactor.hunted === actor);
    if (!triggers || !reactor.reaction) continue;
    if (rng() >= options.reactorReach) continue; // not in reach this time
    reactor.reaction = false;
    const degree = strike(rng, reactor, actor, bestStrike(reactor.profile), 0, stats, options, side);
    if (degree === 3 && (rf.standStill || rf.disruptPrey)) disrupted = true;
    if (actor.down) return false;
  }
  if (disrupted) stats.standsBlocked += 1;
  else actor.prone = false;
  return true;
}

function takeTurn(rng, actor, enemies, stats, options, side, approach) {
  const features = actor.profile.features ?? {};
  actor.precisionUsed = false;
  let actions = approach ? 2 : 3;
  if (actor.prone) {
    const kip = actor.kipUses > 0;
    if (!standUp(rng, actor, enemies, stats, options, side)) return;
    if (!kip) actions -= 1;
  }
  if (!enemies.some(isUp)) return;

  const spell = features.spell;
  const strikeData = bestStrike(actor.profile);
  const spellTargets = spell?.vitalityOnly ? enemies.filter((e) => isUp(e) && (e.profile.traits ?? []).includes("undead")) : enemies;
  const spellBetter = spell && actor.spellUses > 0 && spellTargets.some(isUp)
    && (!strikeData || spell.preferred || strikeData.attack < spell.dc - 10);
  if (spellBetter && actions >= 2) {
    const ordered = side === "party" ? enemies.slice().sort((a, b) => a.hp - b.hp) : shuffle(rng, enemies);
    castSpell(rng, actor, ordered, stats, otherSide(side));
    actions -= 2;
  }
  if (!strikeData) return;

  let target = side === "party" ? pickWeakest(enemies) : pickFoeTarget(rng, enemies);
  const retarget = () => {
    if (target && isUp(target)) return target;
    target = side === "party" ? pickWeakest(enemies) : pickFoeTarget(rng, enemies);
    return target;
  };
  if (features.huntPrey && actions > 0 && target && actor.hunted !== target) { actor.hunted = target; actions -= 1; }
  if (features.exploit && actions > 0 && target && actor.exploited !== target) { actor.exploited = target; actions -= 1; }
  let attacks = 0;
  let flurried = false;
  while (actions > 0 && retarget() && !actor.prone) {
    if (features.trip && !target.prone && attacks < 2 && canBeTripped(target.profile, actor.profile)) {
      const natural = d20(rng);
      const dc = 10 + (target.profile.saves?.reflex ?? 0);
      const degree = degreeOfSuccess(natural + features.trip.modifier - mapPenalty(false, attacks), natural, dc);
      stats.tripAttempts += 1;
      if (degree >= 2) { target.prone = true; stats.trips += 1; }
      if (degree === 3) damageStep(target, rollFormula("1d6", rng), stats, otherSide(side));
      if (degree === 0) actor.prone = true;
      attacks += 1;
      actions -= 1;
      continue;
    }
    const swings = features.flurry && !flurried ? 2 : 1;
    if (swings === 2) flurried = true;
    for (let i = 0; i < swings && retarget(); i += 1) {
      strike(rng, actor, target, strikeData, mapPenalty(strikeData.agile === true, attacks), stats, options, otherSide(side));
      attacks += 1;
      stats.strikes += 1;
    }
    actions -= 1;
  }
}

function hpShare(states) {
  const max = states.reduce((sum, state) => sum + state.profile.hp, 0) || 1;
  return states.reduce((sum, state) => sum + Math.max(0, state.hp), 0) / max;
}

// Initiative: the live combat order when every profile carries one (ties: foes first), else a
// fresh shuffle.
function turnOrder(rng, partyStates, foeStates) {
  const entries = [
    ...partyStates.map((state) => ({ state, side: "party" })),
    ...foeStates.map((state) => ({ state, side: "foe" })),
  ];
  if (entries.every((entry) => Number.isFinite(entry.state.profile.initiative))) {
    // PF2e breaks an initiative tie in the foes' favour.
    return entries.sort((a, b) => (b.state.profile.initiative - a.state.profile.initiative)
      || ((a.side === "foe" ? 0 : 1) - (b.side === "foe" ? 0 : 1)));
  }
  return shuffle(rng, entries);
}

function oneFight(rng, party, foes, options) {
  const partyStates = party.map(freshState);
  const foeStates = foes.map(freshState);
  const stats = { partyDowns: 0, trips: 0, tripAttempts: 0, standAttempts: 0, standsBlocked: 0, strikes: 0 };
  const order = turnOrder(rng, partyStates, foeStates);
  const over = () => !foeStates.some(isUp) || !partyStates.some(isUp);
  let rounds = 0;
  for (rounds = 1; rounds <= options.maxRounds; rounds += 1) {
    for (const entry of order) {
      entry.state.reaction = true;
      if (!isUp(entry.state)) continue;
      const enemies = entry.side === "party" ? foeStates : partyStates;
      takeTurn(rng, entry.state, enemies, stats, options, entry.side, rounds === 1);
      if (over()) break;
    }
    if (over()) break;
  }
  const timedOut = !over();
  const win = timedOut ? hpShare(partyStates) > hpShare(foeStates) : !foeStates.some(isUp);
  return { win, timedOut, rounds: Math.min(rounds, options.maxRounds), hpLost: 1 - hpShare(partyStates), stats };
}

// Trivial / easy / balanced / hard / deadly, from the party's side of the table.
export function encounterBand({ winRate, hpLost }) {
  if (winRate < 0.75) return "deadly";
  if (hpLost > 0.6) return "hard";
  if (hpLost > 0.35) return "balanced";
  if (hpLost > 0.15) return "easy";
  return "trivial";
}

export function simulateEncounter({ party, foes, runs, seed, maxRounds, offGuardChance, reactorReach } = {}) {
  const options = {
    runs: Math.max(1, Math.min(SIM_MAX_RUNS, Math.floor(Number(runs)) || SIM_DEFAULTS.runs)),
    maxRounds: Number(maxRounds) || SIM_DEFAULTS.maxRounds,
    offGuardChance: Number.isFinite(offGuardChance) ? offGuardChance : SIM_DEFAULTS.offGuardChance,
    reactorReach: Number.isFinite(reactorReach) ? reactorReach : SIM_DEFAULTS.reactorReach,
  };
  const partyList = (party ?? []).filter((p) => p?.hp > 0);
  const foeList = (foes ?? []).filter((p) => p?.hp > 0);
  if (!partyList.length || !foeList.length) return null;
  const rng = mulberry32(Number.isFinite(seed) ? seed : SIM_DEFAULTS.seed);
  const totals = { wins: 0, timeouts: 0, rounds: 0, hpLost: 0, downs: 0, trips: 0, tripAttempts: 0, stands: 0, blocked: 0, strikes: 0 };
  for (let i = 0; i < options.runs; i += 1) {
    const result = oneFight(rng, partyList, foeList, options);
    totals.wins += result.win ? 1 : 0;
    totals.timeouts += result.timedOut ? 1 : 0;
    totals.rounds += result.rounds;
    totals.hpLost += result.hpLost;
    totals.downs += result.stats.partyDowns;
    totals.trips += result.stats.trips;
    totals.tripAttempts += result.stats.tripAttempts;
    totals.stands += result.stats.standAttempts;
    totals.blocked += result.stats.standsBlocked;
    totals.strikes += result.stats.strikes;
  }
  const n = options.runs;
  const summary = {
    runs: n,
    winRate: totals.wins / n,
    timeoutRate: totals.timeouts / n,
    averageRounds: totals.rounds / n,
    hpLost: totals.hpLost / n,
    partyDowns: totals.downs / n,
    tripRate: totals.tripAttempts ? totals.trips / totals.tripAttempts : null,
    standBlockRate: totals.stands ? totals.blocked / totals.stands : null,
    strikesPerFight: totals.strikes / n,
  };
  return { ...summary, band: encounterBand(summary) };
}
