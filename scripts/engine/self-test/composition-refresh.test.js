import assert from "node:assert/strict";
import { buffAlreadyCoversEveryone, targetAlreadyHasBuff } from "../scoring/buffs.js";

// Courageous Anthem lasts 1 round: the bard's own anthem from last turn ends as this turn starts, so its effect
// still on the party is not a reason to skip re-casting it (run7 Bard boards: "Everyone in reach already has
// Courageous Anthem"). One composition per turn stays a planner rule.
const anthem = { id: "anthem", slug: "courageous-anthem", name: "Courageous Anthem", source: "spell-curated", role: "buff", actionCost: 1,
  activityProfile: { attackBuff: true, damageBuff: true }, targetingProfile: { area: true, type: "emanation", distance: 60, selfCentered: true, ally: true, self: true },
  item: { type: "spell", system: { traits: { value: ["cantrip", "composition", "bard"] }, duration: { value: "1 round" } } } };
const buffed = { effects: [{ name: "Spell Effect: Courageous Anthem", slug: "spell-effect-courageous-anthem" }] };
const context = { profile: { ...buffed, hpPercent: 1 }, battlefield: { allies: [{ id: "f", name: "Fighter", distance: 10, hpPercent: 1, ...buffed }], enemies: [] } };
assert.equal(targetAlreadyHasBuff(buffed, anthem), false, "last turn's anthem is ending");
assert.equal(buffAlreadyCoversEveryone(context, anthem), false, "re-casting the anthem is not redundant");
const shield = { id: "x", slug: "mystic-armor", name: "Mystic Armor", source: "spell-curated", role: "buff", actionCost: 2, activityProfile: { acBuff: true }, targetingProfile: { self: true },
  item: { type: "spell", system: { traits: { value: [] }, duration: { value: "1 minute" } } } };
assert.equal(targetAlreadyHasBuff({ effects: [{ name: "Spell Effect: Mystic Armor", slug: "spell-effect-mystic-armor" }] }, shield), true, "a lasting buff still counts");

console.log("Composition refresh tests passed.");
