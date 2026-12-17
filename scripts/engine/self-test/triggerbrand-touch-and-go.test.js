import assert from "node:assert/strict";
import { GUNSLINGER_SUBCLASS_TACTICS } from "../../rules/class-tactics-data/gunslinger.js";
import { classTacticAdjustment } from "../../rules/class-tactics.js";

// Pilot: 8 Triggerbrand turns opened with Touch and Go (the way's own deed); the planner took
// Running Reload by 4 points because only Running Reload carried a signature bonus.
const triggerbrand = GUNSLINGER_SUBCLASS_TACTICS["way-of-the-triggerbrand"];
assert.ok(Number(triggerbrand.actions?.["touch-and-go"]) >= 20, "Touch and Go is the Triggerbrand way's routine");

// Both reload-movers hit the class-tactic cap, so the way's deed bonus was lost: a subclass's own
// action rides above the cap.
const profile = { classSlug: "gunslinger", classSlugs: ["gunslinger"], subclassSlug: "way-of-the-triggerbrand", subclassSlugs: ["way-of-the-triggerbrand"] };
const touchAndGo = { name: "Touch and Go", slug: "touch-and-go", traits: ["gunslinger"], role: "mobility", activityProfile: { includes: ["stride", "setup"], reload: true } };
const runningReload = { name: "Running Reload", slug: "running-reload", traits: ["gunslinger"], role: "mobility", activityProfile: { includes: ["stride", "reload"], reload: true } };
const signals = (action) => ({ role: action.role, traits: action.traits });
const deed = classTacticAdjustment(profile, touchAndGo, signals(touchAndGo)).scoreDelta;
const generic = classTacticAdjustment(profile, runningReload, signals(runningReload)).scoreDelta;
assert.ok(deed >= generic + 15, `the way's deed outranks the class's generic mover (${deed} vs ${generic})`);
// Same for the Spellshot way's reload (pilot: 7 turns wanted Thoughtful Reload over Running Reload).
const spellshot = { ...profile, subclassSlug: "way-of-the-spellshot", subclassSlugs: ["way-of-the-spellshot"] };
const thoughtful = { name: "Thoughtful Reload", slug: "thoughtful-reload", traits: ["gunslinger"], role: "setup", activityProfile: { includes: ["reload", "setup"], reload: true } };
const ownReload = classTacticAdjustment(spellshot, thoughtful, signals(thoughtful)).scoreDelta;
const genericReload = classTacticAdjustment(spellshot, runningReload, signals(runningReload)).scoreDelta;
assert.ok(ownReload >= genericReload + 15, `the Spellshot's reload outranks Running Reload (${ownReload} vs ${genericReload})`);
console.log("Triggerbrand Touch and Go tests passed.");
