import assert from "node:assert/strict";
import { bestiaryRevealChanges } from "../../integrations/bestiary.js";
import {
  describeIntelChanges,
  intelLedgerCategories,
  intelLedgerView,
  normalizeIntelFalseInformation,
} from "../../rules/intel-ledger.js";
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

// 5e creatures have a Challenge Rating instead: no empty Level row there.
{
  const previousGame = globalThis.game;
  globalThis.game = { ...previousGame, system: { id: "dnd5e" } };
  try {
    assert.ok(!intelLedgerCategories().some(({ id }) => id === "level"));
  } finally {
    globalThis.game = previousGame;
  }
}

console.log("Intel level tests passed.");
