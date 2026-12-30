import assert from "node:assert/strict";

// intel-window.js reads foundry.applications.api at import time; stub it when run on its own.
globalThis.foundry ??= {};
globalThis.foundry.applications ??= {};
globalThis.foundry.applications.api ??= { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => Base };
const { journalGroups, journalSelectedId, journalStats, noneSummary } = await import("../../ui/intel-window.js");
const { visibleCombatActors } = await import("../../ui/combat-tracker-intel.js");

// Topics known to be empty share a line.
assert.equal(noneSummary([
  { label: "Weaknesses", isNone: true },
  { label: "Saves", isNone: false },
  { label: "Immunities", isNone: true },
]), "No weaknesses, immunities");
assert.equal(noneSummary([{ label: "Saves", isNone: false }]), "");

// The list: creatures in the fight first, in turn order, then the rest as they came.
const entries = ["babau", "bee", "guard"].map((id) => ({ id, actor: { id } }));
const combat = { actorIds: ["guard", "bee", "stranger"], currentActorId: "bee" };
const groups = journalGroups(entries, combat);
assert.deepEqual(groups.map((group) => group.rows.map((row) => row.id)), [["guard", "bee"], ["babau"]]);
assert.deepEqual(groups[0].rows.map((row) => row.isCurrent), [false, true]);
const peaceful = journalGroups(entries, null);
assert.equal(peaceful.length, 1, "no fight: one list");
assert.equal(peaceful[0].label, "", "and no heading over it");

// What opens: the creature picked, else the one acting, else the first in the fight, else the first.
assert.equal(journalSelectedId(entries, "babau", combat), "babau");
assert.equal(journalSelectedId(entries, null, combat), "bee");
assert.equal(journalSelectedId(entries, "gone", { actorIds: ["guard"], currentActorId: "hero" }), "guard");
assert.equal(journalSelectedId(entries, null, null), "babau");
assert.equal(journalSelectedId([], null, null), null);

// AC and saves move to the strip on top; anything it can't show stays in its row.
const item = (label, extra = {}) => ({ label, isFalse: false, ...extra });
const { stats, categories } = journalStats([
  { id: "ac", hasValues: true, revealedItems: [item("AC 31")] },
  { id: "saves", hasValues: true, revealedItems: [item("Fortitude DC 33", { extreme: "highest" }), item("Reflex DC 12", { isFalse: true }), item("Unwilling to flee")] },
  { id: "skills", hasValues: true, revealedItems: [item("Athletics +25")] },
]);
assert.deepEqual(stats.map((stat) => stat.items.map((entry) => entry.value).join("/") || "?"), ["31", "33", "12", "?"]);
assert.equal(stats[1].items[0].extreme, "highest");
assert.equal(stats[2].items[0].isFalse, true, "the GM still sees which number is false");
assert.deepEqual(categories.map((category) => [category.id, category.hasValues, category.revealedItems.length]),
  [["ac", false, 0], ["saves", true, 1], ["skills", true, 1]]);
const both = journalStats([{ id: "ac", hasValues: true, revealedItems: [item("AC 31"), item("AC 25")] }]).stats[0];
assert.deepEqual(both.items.map((entry) => entry.value), ["31", "25"], "a true and a false AC both show");

// A player's list never says a hidden creature is in the fight.
const previousGame = globalThis.game;
try {
  const fight = {
    started: true,
    turns: [
      { actorId: "guard", actor: {}, hidden: false, token: { hidden: false } },
      { actorId: "guard", actor: {}, hidden: false, token: { hidden: false } },
      { actorId: "ambusher", actor: {}, hidden: true, token: { hidden: true } },
      { actorId: "masked", actor: {}, hidden: false, token: { hidden: false, playersCanSeeName: false } },
    ],
  };
  fight.combatant = fight.turns[2];
  globalThis.game = { user: { isGM: false }, pf2e: { settings: { tokens: { nameVisibility: true } } } };
  assert.deepEqual(visibleCombatActors(fight), { actorIds: ["guard"], currentActorId: null });
  globalThis.game = { user: { isGM: true } };
  assert.deepEqual(visibleCombatActors(fight), { actorIds: ["guard", "ambusher", "masked"], currentActorId: "ambusher" });
  assert.equal(visibleCombatActors({ ...fight, started: false }).currentActorId, null, "nobody is acting before the fight starts");
  assert.deepEqual(visibleCombatActors(null), { actorIds: [], currentActorId: null });
} finally {
  globalThis.game = previousGame;
}

console.log("Intel journal tests passed.");
