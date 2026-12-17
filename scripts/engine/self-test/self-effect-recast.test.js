import assert from "node:assert/strict";
import { blockedCandidateResult } from "../scoring/gates.js";
import { HARD_BLOCK_SCORE } from "../scoring/weights.js";

// Untamed Shift lasts 1 minute: with "Spell Effect: Untamed Shift (Untamed Claws)" still on the druid,
// casting it again only spends a Focus Point (run10/run11 Druid Untamed boards). Its role is "defense",
// not "buff", so the buff gate missed it.
const untamedShift = { id: "us", slug: "untamed-shift", name: "Untamed Shift", source: "spell", role: "defense", actionCost: 1,
  activityProfile: { spell: true, focus: true, duration: "1 minute", lastingDuration: true, sustained: false }, targetingProfile: { self: true },
  item: { type: "spell", system: { traits: { value: ["druid", "focus", "morph"] }, duration: { value: "1 minute" } } } };
const shifted = { effects: [{ name: "Spell Effect: Untamed Shift (Untamed Claws)", slug: "spell-effect-untamed-shift" }], hpPercent: 1 };
const context = (profile) => ({ profile, battlefield: { allies: [], enemies: [] } });
assert.equal(blockedCandidateResult(context(shifted), untamedShift, { role: "defense", profile: shifted, siblingActions: [] })?.score, HARD_BLOCK_SCORE,
  "Untamed Shift already active: blocked");
const plain = { effects: [], hpPercent: 1 };
assert.equal(blockedCandidateResult(context(plain), untamedShift, { role: "defense", profile: plain, siblingActions: [] }), null, "not shifted: allowed");

// Shield lasts "until the start of your next turn": last turn's effect is ending, re-casting it is the loop.
const shield = { id: "sh", slug: "shield", name: "Shield", source: "spell", role: "defense", actionCost: 1,
  activityProfile: { spell: true, cantrip: true, duration: "until the start of your next turn", lastingDuration: false }, targetingProfile: { self: true },
  item: { type: "spell", system: { traits: { value: ["cantrip", "force"] }, duration: { value: "until the start of your next turn" } } } };
const shielded = { effects: [{ name: "Spell Effect: Shield", slug: "spell-effect-shield" }], hpPercent: 1 };
assert.equal(blockedCandidateResult(context(shielded), shield, { role: "defense", profile: shielded, siblingActions: [] }), null, "Shield stays castable");

// A different spell's effect whose slug merely contains this one's does not count.
const otherEffect = { effects: [{ name: "Spell Effect: Untamed Shifting Sands", slug: "spell-effect-untamed-shifting-sands" }], hpPercent: 1 };
assert.equal(blockedCandidateResult(context(otherEffect), untamedShift, { role: "defense", profile: otherEffect, siblingActions: [] }), null,
  "another effect is not this spell's");

console.log("Self effect recast tests passed.");