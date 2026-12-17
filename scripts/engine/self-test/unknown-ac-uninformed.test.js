import assert from "node:assert/strict";
import { expectedAttackOutcome } from "../planner/outcome.js";

// Ruling (user): no estimated AC or saves for unknown targets. A player who doesn't know a foe's AC can't rank
// targets by a level-guessed AC. Unknown AC reads as the attacker's own modifier + 10 (about 50% on the first
// attack), with MAP and agile still applied.
const strike = (bonus, traits = []) => ({ id: "s", name: "Sword", source: "strike", attackModifier: bonus, damageProfile: { average: 10 }, traits });
const player = { isGM: false, profile: { level: 5 } };
const lowLevel = { id: "a", name: "Kobold", level: -1, ac: 14, traits: [] };
const highLevel = { id: "b", name: "Dragon", level: 12, ac: 33, traits: [] };

const low = expectedAttackOutcome(player, strike(12), lowLevel, 0);
const high = expectedAttackOutcome(player, strike(12), highLevel, 0);
assert.equal(low.hit, high.hit, "an unknown AC doesn't depend on the target's level");
assert.equal(low.crit, high.crit, "nor does the crit chance");
assert.equal(Math.round((low.hit + low.crit) * 100), 55, "first attack: hit on a 10+ (about 50%, plus the natural 20)");

const second = expectedAttackOutcome(player, strike(12), lowLevel, 1);
const agileSecond = expectedAttackOutcome(player, strike(12, ["agile"]), lowLevel, 1);
assert.ok(second.hit + second.crit < low.hit + low.crit, "MAP still lowers the second attack");
assert.ok(agileSecond.hit > second.hit, "agile MAP is smaller");

// Known AC (GM, or Recall Knowledge revealed it): the real AC.
const known = expectedAttackOutcome(player, strike(12), { ...highLevel, bestiaryAcKnown: true }, 0);
assert.ok(known.hit + known.crit < 0.1, "a known AC 33 against +12 is nearly hopeless");

console.log("Unknown AC uninformed tests passed.");
