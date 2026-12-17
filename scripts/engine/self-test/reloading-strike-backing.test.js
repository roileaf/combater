import assert from "node:assert/strict";
import { backingStrikeFilterByPreset } from "../backing-strike.js";
import { scoreCandidate } from "../scoring.js";
import { GUNSLINGER_ACTIONS } from "../../catalog/class-actions/gunslinger.js";

// Reloading Strike is a melee Strike (a one-handed melee weapon or the empty hand) that also
// reloads. Priced as a vague "can damage" activity it lost to Running Reload, so Drifters never
// ran their loop. It must not become a backed composite either: that would run a plain Strike.
const rapierItem = { id: "rapier", name: "Rapier", type: "weapon", system: { range: null, traits: { value: ["finesse"] }, damage: { dice: 2, die: "d6" } } };
const pistolItem = { id: "pistol", name: "Pistol", type: "weapon", system: { range: { increment: 40 }, damage: { dice: 2, die: "d6" }, reload: { value: "1" } } };
const rapier = { id: "strike-rapier", source: "strike", slug: "strike", name: "Rapier", role: "damage", actionCost: 1, averageDamage: 14, item: rapierItem, traits: ["attack", "finesse"], range: { max: 5 }, reload: 0, available: true };
const pistol = { id: "strike-pistol", source: "strike", slug: "strike", name: "Pistol", role: "damage", actionCost: 1, averageDamage: 14, item: pistolItem, traits: ["attack"], range: { increment: 40 }, reload: 1, isRanged: true, startsUnloaded: true, available: true };
const fist = { id: "strike-fist", source: "strike", slug: "strike", name: "Fist", averageDamage: 3, item: { system: { range: null } }, traits: ["unarmed"] };

const melee = backingStrikeFilterByPreset("melee");
assert.equal(typeof melee, "function", "a melee filter exists");
assert.equal(melee(rapier), true);
assert.equal(melee(fist), true);
assert.equal(melee(pistol), false, "a gun is not the melee half");

const entry = GUNSLINGER_ACTIONS.find((action) => action.slug === "reloading-strike");
assert.equal(entry.activityProfile.pricedAsMeleeStrike, true, "priced as its melee Strike");
assert.notEqual(entry.activityProfile.requiresBackingStrike, true, "but still run as Reloading Strike itself");

const orc = { id: "orc", name: "Orc", type: "enemy", distance: 5, ac: 18, hp: 40, maxHp: 40, hpPercent: 1, conditions: { slugs: [], values: {} } };
const profile = { actorType: "character", level: 5, speed: 25, hpPercent: 1, conditions: { slugs: [], values: {} }, skills: {}, attackBonus: 13, classSlug: "gunslinger", subclassSlug: "way-of-the-drifter" };
const context = { isGM: true, actor: { id: "pc", name: "PC", profile }, profile, targets: [orc], battlefield: { targets: [orc], enemies: [orc], allies: [] }, allies: [] };
const reloadingStrike = { ...entry, id: "reloading-strike", name: "Reloading Strike", source: "class-curated", actionCost: 1, traits: ["gunslinger"], available: true, activityProfile: { ...entry.activityProfile } };
const siblings = [rapier, pistol, reloadingStrike];
const rapierScore = scoreCandidate(context, rapier, [], siblings).score;
const reloadingScore = scoreCandidate(context, reloadingStrike, [], siblings).score;
assert.ok(reloadingScore > rapierScore, `Reloading Strike (${reloadingScore}) beats the plain rapier Strike (${rapierScore}) while the gun is empty`);

console.log("Reloading Strike pricing tests passed.");
