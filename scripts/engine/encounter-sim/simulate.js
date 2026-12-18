// Encounter odds: a Monte Carlo estimate of how a fight is likely to go.
//
// Plain-data only. Readers turn Foundry actors into combatant profiles (encounter-sim/profile.js);
// this module never touches Foundry. A seeded generator keeps the result the same for the same
// board, as the rest of Combater's advice is.
//
// The model is theater of the mind: every melee creature can reach every enemy, there is no
// terrain, cover or movement beyond one lost action in round one. It is meant to tell a GM
// "trivial / easy / balanced / hard / deadly", not to predict a fight.
//
// Generic behaviour, driven by profile features (each optional):
// - trip:          Trip (Athletics vs Reflex DC) before striking, if the target can be knocked
//                  prone (size within trip.maxSize, not a swarm/ooze/incorporeal, not flying).
// - sneakAttack:   extra precision damage against an off-guard target.
// - huntPrey:      one action on a new target; precision from huntPrey.precision if any.
// - exploit:       one action on a new target; flat extra damage on every hit against it.
// - flurry:        one action, two strikes.
// - spell:         a 2-action damaging spell (basic Reflex, several targets) while uses last.
// - standStill / disruptPrey / reactiveStrike: a Strike when a foe within reach Stands;
//                  a critical hit disrupts the Stand (the foe stays prone).
// - kipUp:         once per fight, stand for free without triggering reactions.
// Off-guard comes from prone, or from flanking (offGuardChance for melee attackers).

import { mulberry32 } from "./rng.js";
import { rollFormula } from "./dice.js";

export const SIM_SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
const NO_TRIP_TRAITS = ["swarm", "incorporeal", "ooze"];
const NO_PRECISION_TRAITS = ["swarm", "ooze", "incorporeal"];

export const SIM_DEFAULTS = Object.freeze({ runs: 400, seed: 20260101, maxRounds: 12, offGuardChance: 0.5 });

// Four degrees of success with the natural 20/1 step.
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
  const immunities = creature.immunities ?? [];
  if (immunities.includes("precision") || immunities.includes("critical-hits")) return true;
  return NO_PRECISION_TRAITS.some((trait) => (creature.traits ?? []).includes(trait));
}

function freshState(profile) {
  return {
    profile,
    hp: profile.hp,
    prone: false,
    down: false,
    reaction: true,
    kipped: false,
    hunted: null,
    exploited: null,
    spellUses: profile.features?.spell?.uses ?? 0,
  };
}

const isUp = (state) => !state.down;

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

function strikePenalty(strike, index) {
  if (index <= 0) return 0;
  const agile = strike.agile === true;
  return index === 1 ? (agile ? 4 : 5) : (agile ? 8 : 10);
}

function bestStrike(profile) {
  const strikes = profile.strikes ?? [];
  const melee = strikes.filter((strike) => !strike.ranged);
  const pool = melee.length ? melee : strikes;
  return pool.reduce((best, strike) => (!best || strike.attack > best.attack ? strike : best), null);
}

// One Strike, with off-guard, sneak attack, hunt prey precision and exploit damage.
function strike(rng, attacker, target, strikeData, mapPenalty, stats, options, side) {
  if (!strikeData) return 0;
  const offGuard = target.prone || (!strikeData.ranged && rng() < options.offGuardChance);
  const ac = target.profile.ac - (offGuard ? 2 : 0);
  const pronePenalty = attacker.prone ? 2 : 0;
  const natural = d20(rng);
  const degree = degreeOfSuccess(natural + strikeData.attack - mapPenalty - pronePenalty, natural, ac);
  if (degree < 2) return degree;
  const features = attacker.profile.features ?? {};
  let amount = rollFormula(strikeData.damage, rng);
  const canPrecision = !precisionImmune(target.profile);
  if (offGuard && features.sneakAttack && canPrecision) amount += rollFormula(features.sneakAttack, rng);
  if (features.huntPrey?.precision && attacker.hunted === target && canPrecision) {
    amount += rollFormula(features.huntPrey.precision, rng);
  }
  if (features.exploit && attacker.exploited === target) amount += features.exploit;
  if ((target.profile.traits ?? []).includes("incorporeal") && !strikeData.force) amount = Math.floor(amount / 2);
  if (degree === 3) amount *= 2;
  damageStep(target, Math.round(amount * (strikeData.damageScale ?? 1)), stats, side === "party" ? "foe" : "party");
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

function castSpell(rng, caster, targets, stats, side) {
  const spell = caster.profile.features.spell;
  caster.spellUses -= 1;
  for (const target of targets.filter(isUp).slice(0, spell.targets ?? 2)) {
    const save = target.profile.saves?.reflex ?? 0;
    const natural = d20(rng);
    const degree = degreeOfSuccess(natural + save, natural, spell.dc);
    const multiplier = [2, 1, 0.5, 0][degree];
    damageStep(target, Math.round(rollFormula(spell.damage, rng) * multiplier), stats, side === "party" ? "foe" : "party");
  }
}

function takeTurn(rng, actor, enemies, stats, options, side, approach) {
  const features = actor.profile.features ?? {};
  let actions = approach ? 2 : 3;
  if (actor.prone) {
    if (features.kipUp && !actor.kipped) {
      actor.kipped = true;
      actor.prone = false;
    } else {
      actions -= 1;
      stats.standAttempts += 1;
      let disrupted = false;
      for (const reactor of enemies.filter(isUp)) {
        const rf = reactor.profile.features ?? {};
        const triggers = rf.standStill || rf.reactiveStrike || (rf.disruptPrey && reactor.hunted === actor);
        if (!triggers || !reactor.reaction) continue;
        reactor.reaction = false;
        const degree = strike(rng, reactor, actor, bestStrike(reactor.profile), 0, stats, options, side === "party" ? "foe" : "party");
        if (degree === 3 && (rf.standStill || rf.disruptPrey)) disrupted = true;
        if (actor.down) return;
      }
      if (disrupted) stats.standsBlocked += 1;
      else actor.prone = false;
    }
  }
  if (!enemies.some(isUp)) return;

  const spell = features.spell;
  const strikeData = bestStrike(actor.profile);
  const spellBetter = spell && actor.spellUses > 0 && (!strikeData || spell.preferred || strikeData.attack < spell.dc - 10);
  if (spellBetter && actions >= 2) {
    castSpell(rng, actor, side === "party" ? enemies.slice().sort((a, b) => a.hp - b.hp) : shuffle(rng, enemies), stats, side);
    actions -= 2;
  }
  if (!strikeData) return;

  let target = side === "party" ? pickWeakest(enemies) : pickFoeTarget(rng, enemies);
  let attacks = 0;
  const retarget = () => {
    if (target && isUp(target)) return target;
    target = side === "party" ? pickWeakest(enemies) : pickFoeTarget(rng, enemies);
    return target;
  };
  if (features.huntPrey && actions > 0 && target && actor.hunted !== target) { actor.hunted = target; actions -= 1; }
  if (features.exploit && actions > 0 && target && actor.exploited !== target) { actor.exploited = target; actions -= 1; }
  while (actions > 0 && retarget()) {
    if (features.trip && !target.prone && canBeTripped(target.profile, actor.profile) && attacks < 2) {
      const natural = d20(rng);
      const dc = 10 + (target.profile.saves?.reflex ?? 0);
      const degree = degreeOfSuccess(natural + features.trip.modifier - strikePenalty({ agile: true }, attacks), natural, dc);
      stats.tripAttempts += 1;
      if (degree >= 2) { target.prone = true; stats.trips += 1; }
      attacks += 1;
      actions -= 1;
      continue;
    }
    const swings = features.flurry ? 2 : 1;
    for (let i = 0; i < swings && retarget(); i += 1) {
      strike(rng, actor, target, strikeData, strikePenalty(strikeData, attacks), stats, options, side);
      attacks += 1;
    }
    actions -= 1;
  }
}

function shuffle(rng, list) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function oneFight(rng, party, foes, options) {
  const partyStates = party.map(freshState);
  const foeStates = foes.map(freshState);
  const stats = { partyDowns: 0, trips: 0, tripAttempts: 0, standAttempts: 0, standsBlocked: 0 };
  const order = shuffle(rng, [
    ...partyStates.map((state) => ({ state, side: "party" })),
    ...foeStates.map((state) => ({ state, side: "foe" })),
  ]);
  let rounds = 0;
  for (rounds = 1; rounds <= options.maxRounds; rounds += 1) {
    for (const entry of order) {
      entry.state.reaction = true;
      if (!isUp(entry.state)) continue;
      const enemies = entry.side === "party" ? foeStates : partyStates;
      takeTurn(rng, entry.state, enemies, stats, options, entry.side, rounds === 1);
      if (!foeStates.some(isUp) || !partyStates.some(isUp)) break;
    }
    if (!foeStates.some(isUp) || !partyStates.some(isUp)) break;
  }
  const partyMax = partyStates.reduce((sum, state) => sum + state.profile.hp, 0) || 1;
  const partyLeft = partyStates.reduce((sum, state) => sum + Math.max(0, state.hp), 0);
  return { win: !foeStates.some(isUp), rounds: Math.min(rounds, options.maxRounds), hpLost: 1 - partyLeft / partyMax, stats };
}

// Trivial / easy / balanced / hard / deadly, from the party's side of the table.
export function encounterBand({ winRate, hpLost }) {
  if (winRate < 0.75) return "deadly";
  if (hpLost > 0.6) return "hard";
  if (hpLost > 0.35) return "balanced";
  if (hpLost > 0.15) return "easy";
  return "trivial";
}

export function simulateEncounter({ party, foes, runs, seed, maxRounds, offGuardChance } = {}) {
  const options = {
    runs: Math.max(1, Number(runs) || SIM_DEFAULTS.runs),
    maxRounds: Number(maxRounds) || SIM_DEFAULTS.maxRounds,
    offGuardChance: Number.isFinite(offGuardChance) ? offGuardChance : SIM_DEFAULTS.offGuardChance,
  };
  const partyList = (party ?? []).filter((p) => p?.hp > 0);
  const foeList = (foes ?? []).filter((p) => p?.hp > 0);
  if (!partyList.length || !foeList.length) return null;
  const rng = mulberry32(Number.isFinite(seed) ? seed : SIM_DEFAULTS.seed);
  let wins = 0, rounds = 0, hpLost = 0, downs = 0, trips = 0, tripAttempts = 0, stands = 0, blocked = 0;
  for (let i = 0; i < options.runs; i += 1) {
    const result = oneFight(rng, partyList, foeList, options);
    wins += result.win ? 1 : 0;
    rounds += result.rounds;
    hpLost += result.hpLost;
    downs += result.stats.partyDowns;
    trips += result.stats.trips;
    tripAttempts += result.stats.tripAttempts;
    stands += result.stats.standAttempts;
    blocked += result.stats.standsBlocked;
  }
  const n = options.runs;
  const summary = {
    runs: n,
    winRate: wins / n,
    averageRounds: rounds / n,
    hpLost: hpLost / n,
    partyDowns: downs / n,
    tripRate: tripAttempts ? trips / tripAttempts : null,
    standBlockRate: stands ? blocked / stands : null,
  };
  return { ...summary, band: encounterBand(summary) };
}
