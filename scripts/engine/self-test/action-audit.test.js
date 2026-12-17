import assert from "node:assert/strict";
import { auditableItem, auditFlags, auditItems, formatAuditSummary, readActionProfile } from "../../dev/action-audit.js";
import { CLASS_TRAITS } from "../../dev/coverage.js";

function item({ name, slug, type = "feat", traits = [], actions = 1, actionType = "action", level = 1, text = "", time = null, gm = null }) {
  return {
    name,
    type,
    system: {
      slug,
      level: { value: level },
      traits: { value: traits },
      ...(actionType ? { actionType: { value: actionType } } : {}),
      actions: { value: actions },
      ...(time ? { time: { value: time } } : {}),
      description: { value: text, ...(gm ? { gm } : {}) },
    },
  };
}

const aim = item({ name: "Steady Aim", slug: "steady-aim", traits: ["gunslinger"], actions: 2, text: "<p>Make a ranged weapon Strike. You gain a +2 circumstance bonus.</p>" });
const r = auditItems([aim]).results[0];
// The audit judges the reading; it does not fix it. A misread must surface as a flag.
assert.equal(r.strikes < 2 || r.flags.includes("single-strike-read-as-multi"), true, JSON.stringify(r));
assert.equal(r.ranged !== false || r.flags.includes("ranged-read-as-melee"), true, JSON.stringify(r));

const heal = item({ name: "Mend Me", slug: "mend-me", type: "spell", traits: ["focus", "monk", "healing"], actions: 1, text: "<p>You heal yourself. You regain 8 Hit Points.</p>" });
assert.equal(readActionProfile(heal).target === "self" || auditFlags(readActionProfile(heal)).includes("self-read-as-other"), true);

const blank = item({ name: "Blank", slug: "blank", traits: ["fighter"], actions: 1, text: "" });
assert.deepEqual(auditItems([blank]).results[0].flags, ["no-text"]);
assert.equal(auditItems([blank]).byClass.fighter.flagged, 0, "no-text is not a finding");

const variable = item({ name: "Variable", slug: "variable", traits: ["fighter"], actions: null, actionType: "action", text: "<p>(1 to 3 actions) ...</p>" });
assert.ok(!auditItems([variable]).results[0].flags.includes("cost-unknown"));

assert.match(formatAuditSummary(auditItems([aim, blank])), /\| class \| actions \| flagged \|/);

// Variable-cost and no-text review cases: none of these is a cost-unknown finding.
const reaction = item({ name: "Reflex", slug: "reflex", traits: ["fighter"], actions: null, actionType: "reaction", text: "<p>Trigger: a foe attacks you. You raise your guard.</p>" });
assert.ok(!auditItems([reaction]).results[0].flags.includes("cost-unknown"), "reaction");
const freeAction = item({ name: "Quick Draw", slug: "quick-draw-x", traits: ["fighter"], actions: null, actionType: "free", text: "<p>Trigger: your turn begins. You draw a weapon.</p>" });
assert.ok(!auditItems([freeAction]).results[0].flags.includes("cost-unknown"), "free action");
const ritualish = item({ name: "Long Rite", slug: "long-rite", type: "spell", traits: ["wizard"], actions: null, actionType: null, time: "1 minute", text: "<p>You spend a minute chanting.</p>" });
assert.ok(!auditItems([ritualish]).results[0].flags.includes("cost-unknown"), "long-cast spell");
const gmOnly = item({ name: "Secret", slug: "secret", traits: ["fighter"], actions: 1, text: "", gm: "<p>secret</p>" });
assert.deepEqual(auditItems([gmOnly]).results[0].flags, ["no-text"]);
// Each flag: one positive and one negative on a hand-made reading.
const base = { text: "", strikes: 0, ranged: null, target: null, reload: false, actionCost: 1, passive: false, variable: false };
const flags = (over) => auditFlags({ ...base, ...over });

assert.ok(flags({ text: "make a ranged weapon strike.", strikes: 1, ranged: false }).includes("ranged-read-as-melee"));
assert.ok(!flags({ text: "make a ranged weapon strike.", strikes: 1, ranged: true }).includes("ranged-read-as-melee"));
assert.ok(!flags({ text: "make a melee strike.", strikes: 1, ranged: false }).includes("ranged-read-as-melee"));

assert.ok(flags({ text: "make a strike against the foe.", strikes: 2 }).includes("single-strike-read-as-multi"));
assert.ok(!flags({ text: "make a strike against the foe.", strikes: 1 }).includes("single-strike-read-as-multi"));
assert.ok(!flags({ text: "make a strike, then make a second strike.", strikes: 2 }).includes("single-strike-read-as-multi"));

assert.ok(flags({ text: "you heal yourself for 8.", target: "ally" }).includes("self-read-as-other"));
assert.ok(!flags({ text: "you heal yourself for 8.", target: "self" }).includes("self-read-as-other"));
assert.ok(!flags({ text: "you heal an ally.", target: "ally" }).includes("self-read-as-other"));

assert.ok(flags({ text: "interact to reload your weapon.", reload: false }).includes("reload-missing"));
assert.ok(!flags({ text: "interact to reload your weapon.", reload: true }).includes("reload-missing"));
assert.ok(!flags({ text: "you stride.", reload: false }).includes("reload-missing"));

assert.ok(flags({ text: "x", actionCost: null }).includes("cost-unknown"));
assert.ok(!flags({ text: "x", actionCost: 1 }).includes("cost-unknown"));
assert.ok(!flags({ text: "x", actionCost: null, passive: true }).includes("cost-unknown"));
assert.ok(!flags({ text: "x", actionCost: null, variable: true }).includes("cost-unknown"));

assert.deepEqual(flags({ text: "" }), ["no-text"]);
assert.ok(!flags({ text: "something" }).includes("no-text"));

assert.ok(CLASS_TRAITS.has("gunslinger") && CLASS_TRAITS.has("monk"), "CLASS_TRAITS exported");

// Compendium filter: class feats/actions and focus spells only.
const classFeat = item({ name: "Class Feat", slug: "class-feat", traits: ["fighter"], text: "x" });
const plainFeat = item({ name: "General Feat", slug: "general-feat", traits: ["general"], text: "x" });
const classAction = item({ name: "Class Action", slug: "class-action", type: "action", traits: ["monk"], text: "x" });
const plainSpell = item({ name: "Plain Spell", slug: "plain-spell", type: "spell", traits: ["wizard"], text: "x" });
const focusSpell = item({ name: "Focus Spell", slug: "focus-spell", type: "spell", traits: ["focus", "monk"], text: "x" });
const focusNoClass = item({ name: "Focus Orphan", slug: "focus-orphan", type: "spell", traits: ["focus"], text: "x" });
const weapon = item({ name: "Sword", slug: "sword", type: "weapon", traits: ["fighter"], text: "x" });
assert.equal(auditableItem(classFeat), true, "class feat kept");
assert.equal(auditableItem(plainFeat), false, "non-class feat dropped");
assert.equal(auditableItem(classAction), true, "class action kept");
assert.equal(auditableItem(plainSpell), false, "non-focus spell dropped");
assert.equal(auditableItem(focusSpell), true, "focus spell kept");
assert.equal(auditableItem(focusNoClass), false, "focus spell without class trait dropped");
assert.equal(auditableItem(weapon), false, "other item types dropped");
assert.equal(auditableItem(classFeat, ["fighter"]), true, "classes filter keeps match");
assert.equal(auditableItem(classFeat, ["monk"]), false, "classes filter drops non-match");
assert.equal(auditableItem(focusSpell, ["monk", "fighter"]), true, "classes filter on spell");

console.log("Action audit tests passed.");
