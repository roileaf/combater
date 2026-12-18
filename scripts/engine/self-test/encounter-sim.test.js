// Encounter odds: the plain-data Monte Carlo behind the combat tracker's dice button.
import assert from "node:assert/strict";
import { canBeTripped, degreeOfSuccess, encounterBand, precisionImmune, simulateEncounter } from "../encounter-sim/simulate.js";
import { averageFormula, rollFormula } from "../encounter-sim/dice.js";
import { mulberry32 } from "../encounter-sim/rng.js";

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
