import assert from "node:assert/strict";
import { bestiaryRevealChanges } from "../../integrations/bestiary.js";
import {
  describeIntelChanges,
  intelLedgerCategories,
  intelLedgerView,
  normalizeIntelFalseInformation,
  parseIntelLevel,
} from "../../rules/intel-ledger.js";
import { dnd5eDefensiveMeta } from "../../systems/dnd5e/intel.js";
import { RECALL_KNOWLEDGE_QUESTIONS, RECALL_KNOWLEDGE_SECTIONS } from "../../rules/recall-knowledge.js";

// A creature's level is its own Intel row: the GM reveals it apart from the name.
globalThis.foundry ??= {};
globalThis.foundry.applications ??= {};
globalThis.foundry.applications.api ??= { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => class extends Base {} };
const { IntelWindow } = await import("../../ui/intel-window.js");

const creature = (level, extra = {}) => ({
  id: "dragon",
  uuid: "Actor.dragon",
  name: "Blue Dragon",
  type: "npc",
  system: { traits: { value: ["dragon"] }, details: { level: { value: level } }, attributes: {} },
  ...extra,
});
const view = (actor, isGM = false) => intelLedgerView({ isGM, intelTargets: [{ actor, name: "Shape in the dark" }] }).entries[0];

{
  const ids = intelLedgerCategories().map(({ id }) => id);
  assert.equal(ids.indexOf("level"), ids.indexOf("identity") + 1, "Level sits under Identity");
}

// Name and level are revealed independently.
{
  const levelOnly = view(creature(8, { intelLedger: { level: ["level"] } }));
  assert.deepEqual(levelOnly.revealed.level, ["Level 8"]);
  assert.deepEqual(levelOnly.revealed.identity, []);
  assert.equal(levelOnly.name, "Shape in the dark", "the level doesn't give the name away");
  const nameOnly = view(creature(8, { intelLedger: { identity: ["identity"] } }));
  assert.deepEqual(nameOnly.revealed.level, [], "a known name doesn't give the level away");
  assert.deepEqual(nameOnly.revealed.identity, ["Blue Dragon"]);
}

// Exact in band mode too, and 0 and -1 are levels. No level: no fact.
for (const level of [8, 0, -1]) {
  for (const intelRevealMode of ["exact", "band"]) {
    assert.deepEqual(view(creature(level, { intelLedger: { level: true }, intelRevealMode })).revealed.level, [`Level ${level}`]);
  }
}
assert.deepEqual(view(creature(undefined), true).availableFacts.level, []);
assert.deepEqual(view(creature(null), true).availableFacts.level, []);

assert.deepEqual(describeIntelChanges(creature(8), { ledger: { level: ["level"] } }).map(({ text }) => text), ["Level: Level 8"]);

// Only the GM gives it: no Recall Knowledge question includes it.
for (const { id, categories } of [...RECALL_KNOWLEDGE_QUESTIONS, ...RECALL_KNOWLEDGE_SECTIONS]) {
  assert.ok(!categories.includes("level"), `${id} doesn't reveal the level`);
}

// Revealed in Bestiary Tracking too, like the other facts.
assert.deepEqual(bestiaryRevealChanges({ level: { value: -1, revealed: false } }, { level: ["level"] }), { "system.level.revealed": true });

// A false level is a number, which can be below zero; other false numbers can't.
{
  const [record] = normalizeIntelFalseInformation([{ category: "level", factId: "level", factLabel: "Level", value: "-1" }]);
  assert.equal(record.label, "Level -1");
  assert.equal(record.value, -1);
  assert.equal(normalizeIntelFalseInformation([{ category: "ac", factId: "ac", factLabel: "AC", value: "-1" }])[0].value, null);
}

{
  const base = Object.getPrototypeOf(IntelWindow.prototype);
  const hadPrepare = "_prepareContext" in base;
  if (!hadPrepare) base._prepareContext = async () => ({});
  const app = Object.create(IntelWindow.prototype);
  app._mode = "edit";
  app._view = {
    editable: true,
    categories: intelLedgerCategories(),
    entries: [{ id: "dragon", name: "Blue Dragon", values: {}, availableFacts: { level: [{ id: "level", label: "Level 8" }] } }],
  };
  let row = null;
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (value.id === "level" && value.falseOptions) row = value;
    for (const child of Object.values(value)) visit(child);
  };
  visit(await app._prepareContext({}));
  if (!hadPrepare) delete base._prepareContext;
  assert.deepEqual(row.falseOptions, [{ id: "level", label: "Level" }]);
  assert.equal(row.falseSingleOption, true, "only the number is asked");
  assert.equal(row.falseHasValue, true);
  assert.equal(row.falseIsDc, false);
}

// D&D 5e: the same row is the Challenge Rating, fractions included.
{
  const previousGame = globalThis.game;
  globalThis.game = { ...previousGame, system: { id: "dnd5e" } };
  try {
    assert.equal(intelLedgerCategories().find(({ id }) => id === "level")?.label, "Challenge Rating");
    const monster = (cr, extra = {}) => ({ id: "m", uuid: "Actor.m", name: "Skeleton", type: "npc", items: [], system: { details: { cr } }, ...extra });
    for (const [cr, label] of [[0, "CR 0"], [0.125, "CR 1/8"], [0.25, "CR 1/4"], [0.5, "CR 1/2"], [17, "CR 17"]]) {
      const known = view(monster(cr, { intelLedger: { level: ["level"] } }));
      assert.deepEqual(known.revealed.level, [label]);
      assert.deepEqual(known.revealed.identity, [], "the rating doesn't give the name away");
    }
    for (const cr of [null, undefined]) assert.deepEqual(view(monster(cr), true).availableFacts.level, [], "no rating: no fact");

    // A false rating reads just like a real one; it can't be negative.
    const planted = (value) => normalizeIntelFalseInformation([{ category: "level", factId: "level", factLabel: "CR", value }])[0];
    assert.deepEqual([planted("1/4").value, planted("1/4").label], [0.25, "CR 1/4"]);
    assert.deepEqual([planted(0.25).value, planted(0.25).label], [0.25, "CR 1/4"], "the same once saved");
    assert.equal(planted("17").label, "CR 17");
    for (const bad of ["-1", "1/3", "high", ""]) assert.equal(parseIntelLevel(bad), null, bad);

    // A plan may use a rating the party knows, with or without the name.
    const meta = (...ids) => dnd5eDefensiveMeta(monster(5), { canSee: false, known: (category) => ids.includes(category) });
    assert.equal(meta("level").dnd5eCr, 5);
    assert.equal(meta("identity").dnd5eCr, 5, "a known name still gives it to the plan");
    assert.equal(meta().dnd5eCr, null);
  } finally {
    globalThis.game = previousGame;
  }
}

for (const bad of ["1/4", "high", ""]) assert.equal(parseIntelLevel(bad), null, "PF2e levels are whole numbers");
assert.equal(parseIntelLevel("-1"), -1);

console.log("Intel level tests passed.");
