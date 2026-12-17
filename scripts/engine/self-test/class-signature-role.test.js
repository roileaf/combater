import assert from "node:assert/strict";
import { tacticPersonalityPlanAdjustment } from "../../rules/tactic-personality.js";
import { isClassSignatureAction } from "../../rules/class-tactics.js";

// A Drifter auto-read as a Ranged Striker: its Reloading Strike (a rapier Strike that reloads the
// pistol) is the class loop, not an off-role melee plan. The plan penalty pushed every Drifter
// off Reloading Strike, Strike, Reloading Strike onto Running Reload in place.
const drifter = { actorType: "character", level: 5, speed: 25, hpPercent: 1, conditions: { slugs: [], values: {} }, skills: {}, classSlug: "gunslinger", subclassSlug: "way-of-the-drifter" };
const sniper = { ...drifter, subclassSlug: "way-of-the-sniper" };
const fighter = { ...drifter, classSlug: "fighter", subclassSlug: null };
const rapier = { system: { range: null, traits: { value: ["finesse"] } }, isRanged: false };
const pistol = { system: { range: { increment: 40 }, damage: { dice: 1, die: "d4" } }, isRanged: true };
const reloadingStrike = { id: "reloading-strike", slug: "reloading-strike", name: "Reloading Strike", source: "class-curated", role: "damage", actionCost: 1, item: rapier, traits: ["gunslinger"], activityProfile: { includesStrike: true } };
const rapierStrike = { id: "rapier", slug: "strike", name: "Rapier", source: "strike", role: "damage", actionCost: 1, item: rapier };
const shot = { id: "pistol", slug: "strike", name: "Pistol", source: "strike", role: "damage", actionCost: 1, item: pistol, isRanged: true, range: { increment: 40 } };

assert.equal(isClassSignatureAction(drifter, reloadingStrike), true, "Reloading Strike is a Drifter signature");
assert.equal(isClassSignatureAction(sniper, reloadingStrike), true, "and a gunslinger class signature");
assert.equal(isClassSignatureAction(fighter, reloadingStrike), false, "not a fighter's");
assert.equal(isClassSignatureAction(drifter, rapierStrike), false, "a plain Strike is no signature");

function pc(profile) {
  const flags = { "pf2e-combater": { tacticPersonality: { role: "ranged-striker", temperament: "auto" } } };
  const document = { type: "character", flags, getFlag: (moduleId, key) => flags?.[moduleId]?.[key], system: { actions: [] }, items: [], itemTypes: {} };
  const enemies = [{ id: "orc", name: "Orc", distance: 5, ac: 18, hpPercent: 1, conditions: { slugs: [], values: {} } }];
  return { isGM: false, actor: { id: "pc", name: "PC", document, profile }, token: { id: "t", document: { type: "character", flags: {}, getFlag: () => undefined } }, profile, targets: enemies, battlefield: { targets: enemies, enemies, allies: [] }, allies: [] };
}
const loop = [reloadingStrike, shot, reloadingStrike];
const inPlace = [shot];
assert.equal(
  tacticPersonalityPlanAdjustment(pc(drifter), loop, null, null).scoreDelta,
  tacticPersonalityPlanAdjustment(pc(drifter), inPlace, null, null).scoreDelta,
  "the Drifter loop gets the same Ranged Striker plan credit as shooting alone",
);
assert.ok(
  tacticPersonalityPlanAdjustment(pc(drifter), [rapierStrike, shot], null, null).scoreDelta
    < tacticPersonalityPlanAdjustment(pc(drifter), inPlace, null, null).scoreDelta,
  "a plain melee Strike is still off-role for a Ranged Striker",
);

console.log("Class signature role tests passed.");
