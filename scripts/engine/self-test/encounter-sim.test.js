// Encounter odds: the plain-data Monte Carlo behind the combat tracker's dice button.
import assert from "node:assert/strict";
import { bestStrike, canBeTripped, critImmune, degreeOfSuccess, encounterBand, precisionImmune, SIM_MAX_RUNS, simulateEncounter } from "../encounter-sim/simulate.js";
import { averageFormula, rollFormula } from "../encounter-sim/dice.js";
import { mulberry32 } from "../encounter-sim/rng.js";
import { isDamagingSpell, remainingDamagingCasts, spellProfile } from "../../readers/encounter-sim-profile.js";
import { encounterSide } from "../../ui/encounter-odds.js";

// Dice: types and brackets are ignored, dice and flat numbers summed.
assert.equal(rollFormula("2d6 + 4 piercing", () => 0.5), 12);
assert.equal(rollFormula("(1d8+3)[slashing] + 1d6[fire]", () => 0.5), 12);
assert.equal(averageFormula("2d6 + 4"), 11);
assert.equal(rollFormula("", () => 0.5), 0);

// Four degrees with the natural 20/1 step.
assert.equal(degreeOfSuccess(25, 15, 15), 3);
assert.equal(degreeOfSuccess(15, 10, 15), 2);
assert.equal(degreeOfSuccess(14, 1, 15), 0);
assert.equal(degreeOfSuccess(14, 20, 15), 2);

// Trip reach follows the tripper's feature, and some creatures can't be knocked prone.
const titan = { features: { trip: { modifier: 14, maxSize: "lg" } } };
assert.ok(canBeTripped({ size: "lg", traits: [] }, titan));
assert.ok(!canBeTripped({ size: "huge", traits: [] }, titan), "a Huge creature is out of a Small Titan Wrestler's reach");
assert.ok(!canBeTripped({ size: "med", traits: ["swarm"] }, titan));
assert.ok(!canBeTripped({ size: "med", traits: [], flying: true }, titan));
assert.ok(!canBeTripped({ size: "med", traits: [] }, { features: {} }), "no trip feature, no trip");
assert.ok(precisionImmune({ traits: ["incorporeal"] }));
assert.ok(precisionImmune({ traits: [], immunities: ["precision"] }));

// Seeded: the same board gives the same answer.
const a = mulberry32(7); const b = mulberry32(7);
assert.equal(a(), b());

const fighter = (name, extra = {}) => ({
  name, hp: 60, ac: 22, level: 5, size: "med", traits: [], saves: { fortitude: 12, reflex: 10, will: 10 },
  strikes: [{ name: "Sword", attack: 14, damage: "2d8 + 4" }], features: {}, ...extra,
});
const foe = (name, level, hp, ac, attack, damage, extra = {}) => ({
  name, hp, ac, level, size: "med", traits: [], saves: { fortitude: level + 5, reflex: level + 5, will: level + 5 },
  strikes: [{ name: "Claw", attack, damage }], features: {}, ...extra,
});
const party = [fighter("A"), fighter("B"), fighter("C"), fighter("D")];

const weak = simulateEncounter({ party, foes: [foe("Rat", -1, 8, 14, 6, "1d4")], runs: 200 });
assert.equal(weak.band, "trivial");
assert.equal(weak.winRate, 1);
const strong = simulateEncounter({ party, foes: [foe("Dragon", 12, 300, 34, 26, "4d10 + 12")], runs: 200 });
assert.equal(strong.band, "deadly");
assert.deepEqual(simulateEncounter({ party, foes: [foe("Ogre", 5, 90, 21, 15, "2d10 + 7")], runs: 100, seed: 3 }),
  simulateEncounter({ party, foes: [foe("Ogre", 5, 90, 21, 15, "2d10 + 7")], runs: 100, seed: 3 }), "deterministic for a seed");

// Trip + Stand Still: reactions keep a tripped foe down; Kip Up stands for free once.
const wrestler = fighter("Monk", { features: { trip: { modifier: 16, maxSize: "lg" }, standStill: true, flurry: true } });
const brute = () => foe("Brute", 6, 140, 23, 16, "2d10 + 8");
const tripped = simulateEncounter({ party: [wrestler, fighter("B"), fighter("C")], foes: [brute()], runs: 300 });
assert.ok(tripped.tripRate > 0.3 && tripped.standBlockRate > 0, "the monk trips and Stand Still sometimes stops the Stand");
const kip = simulateEncounter({ party: [wrestler, fighter("B"), fighter("C")], foes: [{ ...brute(), features: { kipUp: true } }], runs: 300 });
assert.ok(kip.hpLost >= tripped.hpLost, "Kip Up makes the brute hit harder over the fight");

// Bands.
assert.equal(encounterBand({ winRate: 0.5, hpLost: 0.2 }), "deadly");
assert.equal(encounterBand({ winRate: 1, hpLost: 0.45 }), "balanced");
assert.equal(simulateEncounter({ party: [], foes: [brute()] }), null);

// Review fixes.

// Flurry of Blows is once per turn: 3 actions = 4 Strikes, not 6.
const flurryMonk = fighter("Monk", { strikes: [{ name: "Fist", attack: 0, damage: "1", agile: true }], features: { flurry: true } });
const wall = { ...foe("Wall", 1, 100000, 60, 0, "1"), strikes: [] };
const oneRound = simulateEncounter({ party: [flurryMonk], foes: [wall], runs: 10, maxRounds: 2 });
// Round 1 loses an action to approach (1 flurry + 1 Strike = 3), round 2 is 1 flurry + 2 Strikes = 4.
assert.equal(oneRound.strikesPerFight, 7, "a flurry is one action, once per turn");

// Kip Up without a frequency stands free every time; with one use, only once.
const tripper = fighter("Monk", { strikes: [{ name: "Fist", attack: 30, damage: "1" }], features: { trip: { modifier: 40, maxSize: "lg" }, standStill: true } });
const kipAlways = simulateEncounter({ party: [tripper], foes: [{ ...brute(), hp: 100000, features: { kipUp: { uses: Infinity } } }], runs: 50, maxRounds: 4, reactorReach: 1 });
const kipOnce = simulateEncounter({ party: [tripper], foes: [{ ...brute(), hp: 100000, features: { kipUp: { uses: 1 } } }], runs: 50, maxRounds: 4, reactorReach: 1 });
assert.equal(kipAlways.standBlockRate, null, "an unlimited Kip Up never provokes");
assert.ok(kipOnce.standBlockRate !== null, "after its one Kip Up the foe Stands into reactions");

// Best Strike by expected damage, not attack alone.
assert.equal(bestStrike({ strikes: [{ name: "Dagger", attack: 12, damage: "1d4" }, { name: "Greataxe", attack: 11, damage: "2d12 + 4" }] }).name, "Greataxe");
assert.ok(critImmune({ immunities: ["critical-hits"] }) && !precisionImmune({ immunities: ["critical-hits"], traits: [] }), "crit immunity is not precision immunity");
assert.equal(simulateEncounter({ party, foes: [foe("Rat", -1, 8, 14, 6, "1d4")], runs: 1e9 }).runs, SIM_MAX_RUNS);

// Timeout: a slog with the party ahead on HP counts as a win, not a loss.
const slog = simulateEncounter({ party: [fighter("A")], foes: [foe("Stone", 1, 100000, 10, -20, "1")], runs: 20, maxRounds: 3 });
assert.equal(slog.winRate, 1); assert.equal(slog.timeoutRate, 1);

// Spells: only damaging, unexpended slots count.
const spell = (id, rank, damaging, area = false) => ({ id, rank, system: { damage: damaging ? { a: { formula: "6d6", kinds: ["damage"], type: "fire" } } : {}, traits: { value: [] }, ...(area ? { area: { type: "burst" } } : {}) } });
// Real PF2e Heal: one partial that both heals and damages, vitality, in a burst when cast with 3 actions.
const realHeal = (id) => ({ id, rank: 3, system: { traits: { value: ["healing", "vitality"] }, area: { type: "burst", value: 30 },
  damage: { "0": { applyMod: false, category: null, formula: "1d8", kinds: ["healing", "damage"], materials: [], type: "vitality" } } } });
assert.ok(!isDamagingSpell(realHeal("h")), "Heal's vitality partial only hurts undead: no blast");
assert.ok(isDamagingSpell({ system: { traits: { value: [] }, damage: { 0: { formula: "2d6", type: "fire" } } } }), "a partial without kinds is damage");
const prepared = {
  isPrepared: true,
  statistic: { dc: { value: 21 } },
  spells: [spell("fb", 3, true, true), spell("heal", 3, false), spell("slow", 3, false)],
  system: { slots: { slot3: { prepared: [{ id: "fb" }, { id: "fb", expended: true }, { id: "heal" }, { id: "slow" }] } } },
};
assert.ok(isDamagingSpell(prepared.spells[0]) && !isDamagingSpell(prepared.spells[1]));
assert.equal(remainingDamagingCasts(prepared).length, 1, "one unexpended fireball; heals and buffs don't count");
const healer = { type: "character", spellcasting: [{ ...prepared, spells: [realHeal("heal")], system: { slots: { slot3: { prepared: [{ id: "heal" }, { id: "heal" }] } } } }] };
assert.equal(spellProfile(healer, 5), null, "a Heal cleric is not a fireball machine");
const sorcerer = { isSpontaneous: true, statistic: { dc: { value: 22 } }, spells: [spell("bolt", 3, true)], system: { slots: { slot3: { value: 2, max: 4 } } } };
assert.equal(remainingDamagingCasts(sorcerer).length, 2, "spontaneous: remaining slots, not max");
const detectMagicNpc = { type: "npc", spellcasting: [{ statistic: { dc: { value: 20 } }, spells: [spell("dm", 1, false)], system: {} }] };
assert.equal(spellProfile(detectMagicNpc, 5), null, "an innate Detect Magic is no damage spell");

// Sides: the token's disposition decides before PF2e's default opposition alliance.
const combatant = (disposition, alliance, owned = false) => ({ token: { disposition }, actor: { alliance, hasPlayerOwner: owned } });
assert.equal(encounterSide(combatant(1, "opposition")), "party", "a friendly GM ally fights with the party");
assert.equal(encounterSide(combatant(-1, "party")), "foe");
assert.equal(encounterSide(combatant(0, "opposition")), null);
assert.equal(encounterSide(combatant(0, null, true)), "party");

// Spontaneous: a higher slot can power a known lower-rank blast (heightened).
const bolt = spell("bolt", 3, true);
const heightener = (signature) => ({ isSpontaneous: true, statistic: { dc: { value: 22 } }, spells: [{ ...bolt, system: { ...bolt.system, location: { signature } } }], system: { slots: { slot3: { value: 1 }, slot4: { value: 2 } } } });
assert.equal(remainingDamagingCasts(heightener(true)).length, 3, "a signature blast heightens into the 4th-rank slots");
assert.equal(remainingDamagingCasts(heightener(false)).length, 1, "a non-signature blast casts only at its own rank");
// Focus: capped by the focus pool.
const focusEntry = (points) => ({ isFocusPool: true, statistic: { dc: { value: 28 } }, actor: { system: { resources: { focus: { value: points } } } }, spells: [spell("ray", 1, true)], system: {} });
assert.equal(remainingDamagingCasts(focusEntry(2)).length, 2);
assert.equal(remainingDamagingCasts(focusEntry(0)).length, 0);
assert.equal(remainingDamagingCasts(focusEntry(1), { level: 10 })[0].rank, 5, "a focus spell heightens to half level");
// Class and dedication focus entries share one pool.
const twoFocus = { type: "character", system: { resources: { focus: { value: 2 } } }, spellcasting: [focusEntry(2), focusEntry(2)] };
assert.equal(spellProfile(twoFocus, 10).uses, 2, "two focus entries draw on one 2-point pool");
assert.equal(spellProfile(twoFocus, 10).damage, "10d6");
// Heal blasts undead.
const healCleric = { type: "character", spellcasting: [{ ...prepared, spells: [realHeal("heal")], system: { slots: { slot3: { prepared: [{ id: "heal" }] } } } }] };
assert.equal(spellProfile(healCleric, 5), null);
assert.equal(spellProfile(healCleric, 5, { vsUndead: true }).uses, 1, "against undead, Heal is a blast");
// A secret (-2) token is a hidden foe, not a bystander.
assert.equal(encounterSide(combatant(-2, null)), "foe");
// Initiative ties go to the foe: with both at 20 and the foe one-shotting, the party never acts.
const glass = { ...fighter("Glass"), hp: 1, initiative: 20 };
const assassin = { ...foe("Assassin", 5, 50, 22, 99, "100"), initiative: 20 };
assert.equal(simulateEncounter({ party: [glass], foes: [assassin], runs: 20 }).winRate, 0, "foes act first on a tie");

// Heal vs a mixed crowd: it hurts the zombie, never the bandits.
const healBlast = { dc: 40, damage: "100", targets: 5, uses: 5, preferred: true, vitalityOnly: true, save: "fortitude" };
const healer2 = { ...fighter("Cleric"), strikes: [], features: { spell: healBlast } };
const mixed = simulateEncounter({ party: [healer2], foes: [foe("Bandit", 1, 30, 15, -50, "1"), { ...foe("Zombie", 1, 30, 15, -50, "1"), traits: ["undead"] }], runs: 20, maxRounds: 3 });
assert.equal(mixed.timeoutRate, 1, "Heal drops the zombie but never touches the living bandit, so the fight never ends");
const allUndead = simulateEncounter({ party: [healer2], foes: [{ ...foe("Zombie", 1, 30, 15, -50, "1"), traits: ["undead"] }], runs: 20 });
assert.equal(allUndead.winRate, 1);
// The spell's own save: a Fortitude blast rolls Fortitude.
const fortBlast = { ...fighter("Druid"), strikes: [], features: { spell: { dc: 30, damage: "40", targets: 1, uses: 9, preferred: true, save: "fortitude" } } };
const weakFort = { ...foe("Glass", 1, 39, 15, -50, "1"), saves: { fortitude: -100, reflex: 100, will: 100 } };
assert.equal(simulateEncounter({ party: [fortBlast], foes: [weakFort], runs: 20, maxRounds: 1 }).winRate, 1, "Fortitude save, crit-failed: double damage drops it in one cast");
const castsFor = (save) => remainingDamagingCasts({ isPrepared: true, statistic: { dc: { value: 21 } }, spells: [{ ...spell("x", 3, true), system: { ...spell("x", 3, true).system, defense: { save: { statistic: save } } } }], system: { slots: { slot3: { prepared: [{ id: "x" }] } } } });
assert.equal(castsFor("will")[0].save, "will");
