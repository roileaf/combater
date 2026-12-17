import assert from "node:assert/strict";
import { scoreCandidate } from "../scoring.js";
import { GUNSLINGER_ACTIONS } from "../../catalog/class-actions/gunslinger.js";

// Pilot: 10 Sniper turns opened with Sniper's Aim (a two-action ranged Strike at +2). The
// classifier read it as a melee multi-Strike ("No enemy is in reach", 12), so it never ran.
const entry = GUNSLINGER_ACTIONS.find((action) => action.slug === "snipers-aim");
assert.ok(entry, "Sniper's Aim is catalogued");
assert.equal(entry.activityProfile.pricedAsRangedStrike, true, "priced as its ranged Strike");
assert.equal(entry.activityProfile.firesHeldGun, true, "needs the held gun loaded");

const arquebusItem = { id: "arquebus", name: "Arquebus", type: "weapon", system: { range: { increment: 150 }, damage: { dice: 2, die: "d8" }, reload: { value: "1" } } };
const arquebus = { id: "strike-arquebus", source: "strike", slug: "strike", name: "Arquebus", role: "damage", actionCost: 1, averageDamage: 14, item: arquebusItem, traits: ["attack"], range: { increment: 150 }, reload: 1, isRanged: true, available: true };
const orc = { id: "orc", name: "Orc", type: "enemy", distance: 50, ac: 24, hp: 60, maxHp: 60, hpPercent: 1, conditions: { slugs: [], values: {} } };
const profile = { actorType: "character", level: 9, speed: 25, hpPercent: 1, conditions: { slugs: [], values: {} }, skills: {}, attackBonus: 19, classSlug: "gunslinger", subclassSlug: "way-of-the-sniper" };
const context = { isGM: true, actor: { id: "pc", name: "PC", profile }, profile, targets: [orc], battlefield: { targets: [orc], enemies: [orc], allies: [] }, allies: [] };
const aim = { ...entry, id: "snipers-aim", name: "Sniper's Aim", source: "class-curated", actionCost: 2, traits: ["concentrate", "gunslinger"], available: true, activityProfile: { ...entry.activityProfile } };
const siblings = [arquebus, aim];
const shot = scoreCandidate(context, arquebus, [], siblings).score;
const aimed = scoreCandidate(context, aim, [], siblings).score;
assert.ok(aimed > shot, `Sniper's Aim (${aimed}) beats the plain shot (${shot})`);
assert.ok(aimed < shot * 2, `but is one Strike, not two (${aimed} vs ${shot})`);

console.log("Sniper's Aim pricing tests passed.");
