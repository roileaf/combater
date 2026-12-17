import assert from "node:assert/strict";
import { healAmount, healUrgencyPerHp } from "../scoring/role-tactics.js";
import { scoreCandidate } from "../scoring.js";
import { fighterContext } from "../fixtures.js";

// Fix 4: a heal is worth the HP it restores, more the closer the patient is to dropping. A flat
// "+34, badly injured" let a 7-damage pistol shot (154) outscore a 47-HP potion (78) at 29% HP.
const potion = { id: "potion", name: "Healing Potion (Greater)", role: "healing", curated: { role: "healing" }, source: "system-inferred", confidence: "high", targetingProfile: { self: true }, actionCost: 2, damageProfile: { formula: "6d8+20", type: "healing" } };
const battleMedicine = { id: "battle-medicine", slug: "battle-medicine", name: "Battle Medicine", role: "healing", actionCost: 1, activityProfile: { medicine: true } };
assert.equal(healAmount(potion, {}), 47, "potion: 6d8+20");
assert.equal(healAmount(battleMedicine, { skills: { medicine: { rank: 2 } } }), 19 * 0.85, "expert Battle Medicine: DC 20, 2d8+10, ~85% success");
assert.equal(healAmount(battleMedicine, { skills: { medicine: { rank: 4 } } }), 59 * 0.85, "legendary: DC 40, 2d8+50");
assert.equal(healAmount({ id: "x", role: "healing" }, {}), null, "unknown amount: no term");

assert.equal(healUrgencyPerHp(0.9), 0, "barely scratched: nothing extra");
assert.equal(healUrgencyPerHp(0.6), 1);
assert.equal(healUrgencyPerHp(0.5), 2, "at half: 2 per HP");
assert.equal(healUrgencyPerHp(0.2), 7, "a hit from dropping: 7 per HP");
assert.ok(healUrgencyPerHp(0.29) > 5 && healUrgencyPerHp(0.29) < 6);

const at = (share) => ({ ...fighterContext, profile: { ...fighterContext.profile, hpPercent: share, hp: { value: Math.round(164 * share), max: 164 } }, allies: [], battlefield: { ...(fighterContext.battlefield ?? {}), allies: [] } });
const hurt = scoreCandidate(at(0.29), potion).score;
const fine = scoreCandidate(at(0.7), potion).score;
assert.ok(hurt >= 154 + 60, `at 29% HP a 47-HP potion (${hurt}) beats a pistol shot (154) by a margin`);
assert.ok(fine < hurt - 150, `at 70% (${fine}) it's worth far less`);
const nearlyFull = scoreCandidate({ ...at(0.29), profile: { ...at(0.29).profile, hp: { value: 150, max: 164 }, hpPercent: 0.29 } }, potion).score;
assert.ok(nearlyFull <= hurt, "restored HP is capped by what's missing");
console.log("Heal value tests passed.");
