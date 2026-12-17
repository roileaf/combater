import assert from "node:assert/strict";
import { healShareFactor, restoresHitPoints } from "../scoring/role-tactics.js";
import { scoreCandidate } from "../scoring.js";
import { fighterContext } from "../fixtures.js";

// Pilot: a level-17 Pistolero fed a Moderate Elixir of Life (~25 HP) to an ally at 49/229 instead of
// firing; the expert fired. A heal that restores a tenth of the patient's HP barely changes whether
// they drop, so it is worth that much less than one restoring a quarter or more.
const elixir = { id: "elixir", name: "Elixir of Life (Moderate)", role: "healing", curated: { role: "healing" }, source: "system-inferred", confidence: "high", targetingProfile: { self: true }, actionCost: 1, damageProfile: { formula: "5d6+7", type: "healing" } };
const potion = { ...elixir, id: "potion", name: "Healing Potion (Greater)", damageProfile: { formula: "6d8+20", type: "healing" } };

assert.equal(healShareFactor(potion, {}, { hp: { value: 48, max: 164 } }), 1, "47 of 164 (29%): full value");
assert.ok(Math.abs(healShareFactor(elixir, {}, { hp: { value: 49, max: 229 } }) - 24.5 / 229 / 0.25) < 1e-9, "24.5 of 229: under half value");
assert.equal(healShareFactor(elixir, {}, { hp: { value: 5, max: 18 } }), 1, "low level: the same elixir is a big heal");
assert.equal(healShareFactor({ id: "x", role: "healing" }, {}, { hp: { value: 5, max: 18 } }), 1, "unknown amount: no discount");
assert.equal(healShareFactor(elixir, {}, {}), 1, "unknown HP: no discount");

const at = (value, max) => ({ ...fighterContext, profile: { ...fighterContext.profile, hpPercent: value / max, hp: { value, max } }, allies: [], battlefield: { ...(fighterContext.battlefield ?? {}), allies: [] } });
const small = scoreCandidate(at(49, 229), elixir).score;
const big = scoreCandidate(at(49, 229), potion).score;
assert.ok(small < 150, `a 25-HP elixir at 49/229 (${small}) no longer beats a Strike (~150)`);
assert.ok(big > small + 60, `a 47-HP potion (${big}) is clearly worth more than the elixir (${small})`);
// Battle Medicine brings a dying ally back up like any heal (its catalog entry has no item text).
assert.equal(restoresHitPoints({ slug: "battle-medicine" }), true);
assert.equal(restoresHitPoints({ slug: "treat-wounds" }), true);
console.log("Small heal share tests passed.");
