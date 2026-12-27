import assert from "node:assert/strict";

// D&D 5e keeps AC with the saves ("AC & Saves"), so a separate AC row was always empty ("No ac").
// It's gone, and a false AC or ability save is planted beside the real ones, reading the same.
globalThis.foundry ??= {};
globalThis.foundry.applications ??= {};
globalThis.foundry.applications.api ??= { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => class extends Base {} };
const { IntelWindow } = await import("../../ui/intel-window.js");
const { intelLedgerCategories, normalizeIntelFalseInformation } = await import("../../rules/intel-ledger.js");

async function editorRows(falseInformation) {
  const base = Object.getPrototypeOf(IntelWindow.prototype);
  const hadPrepare = "_prepareContext" in base;
  if (!hadPrepare) base._prepareContext = async () => ({});
  try {
    const app = Object.create(IntelWindow.prototype);
    app._mode = "edit";
    app._view = { editable: true, categories: intelLedgerCategories(), entries: [{ id: "m", name: "Skeleton", values: {}, availableFacts: {}, falseInformation }] };
    const rows = new Map();
    const visit = (value) => {
      if (!value || typeof value !== "object") return;
      if (Array.isArray(value.falseOptions)) rows.set(value.id, value);
      for (const child of Object.values(value)) visit(child);
    };
    visit(await app._prepareContext({}));
    return rows;
  } finally {
    if (!hadPrepare) delete base._prepareContext;
  }
}

// Picks `factId` in the row's draft, types `value` and presses +. Returns the new chip.
function plant(categoryId, option, value) {
  const select = { options: [{}, option], value: option.id, selectedOptions: [{ textContent: option.label }], focus() {} };
  const input = { value, focus() {} };
  const draft = { querySelector: (selector) => (selector === "[data-intel-false-value]" ? input : select) };
  const chipLabel = { textContent: "" };
  const record = { dataset: { falsedc: "false" }, querySelector: (selector) => (selector === "[data-intel-false-chip-label]" ? chipLabel : null) };
  let added = false;
  const category = {
    dataset: { intelCategory: categoryId },
    querySelector: (selector) => {
      if (selector === "[data-intel-false-draft]") return draft;
      if (selector.startsWith("template")) return { content: { cloneNode: () => ({ querySelector: () => record }) } };
      return { append: () => { added = true; } };
    },
    closest: () => ({ dataset: { intelEntryIndex: "0" } }),
  };
  Object.create(IntelWindow.prototype)._confirmFalseInformation(category);
  return added ? chipLabel.textContent : null;
}

const previousGame = globalThis.game;
try {
  globalThis.game = { ...previousGame, system: { id: "dnd5e" } };
  assert.ok(!intelLedgerCategories().some(({ id }) => id === "ac"), "no empty AC row");

  const planted = normalizeIntelFalseInformation([
    { category: "saves", factId: "ac", factLabel: "AC", value: "18" },
    { category: "saves", factId: "dex", factLabel: "DEX save", value: "4" },
    { category: "saves", factId: "int", factLabel: "INT save", value: "-2" },
    // Planted in the old AC row.
    { category: "ac", factId: "ac", factLabel: "AC", value: 20 },
  ]);
  const labels = ["AC 18", "DEX save +4", "INT save -2", "AC 20"];
  assert.deepEqual(planted.map(({ label }) => label), labels);
  assert.deepEqual(planted.map(({ category }) => category), ["saves", "saves", "saves", "saves"], "an older false AC moves along");
  assert.deepEqual(normalizeIntelFalseInformation(planted), planted, "the same once saved");
  assert.equal(normalizeIntelFalseInformation([{ category: "saves", factId: "ac", factLabel: "AC", value: "-1" }])[0].value, null);

  const saves = (await editorRows(planted)).get("saves");
  assert.deepEqual(saves.falseOptions.map(({ label }) => label), ["AC", "STR save", "DEX save", "CON save", "INT save", "WIS save", "CHA save"]);
  assert.equal(saves.falseIsDc, false, "5e saves are modifiers, not DCs");
  assert.deepEqual(saves.falseInformation.map(({ chipLabel }) => chipLabel), labels);

  const option = (id) => saves.falseOptions.find((entry) => entry.id === id);
  assert.equal(plant("saves", option("ac"), "18"), "AC 18");
  assert.equal(plant("saves", option("dex"), "4"), "DEX save +4", "the new chip reads like the real fact");
  assert.equal(plant("saves", option("int"), "-2"), "INT save -2");

  // PF2e is as before.
  globalThis.game = { ...previousGame, system: { id: "pf2e" } };
  assert.ok(intelLedgerCategories().some(({ id }) => id === "ac"));
  const [ac, reflex] = normalizeIntelFalseInformation([
    { category: "ac", factId: "ac", factLabel: "AC", value: 20 },
    { category: "saves", factId: "reflex", factLabel: "Reflex", value: 25 },
  ]);
  assert.deepEqual([ac.category, ac.label, reflex.label], ["ac", "AC 20", "Reflex DC 25"]);
  const pf2eSaves = (await editorRows([])).get("saves");
  assert.deepEqual(pf2eSaves.falseOptions.map(({ id }) => id), ["fortitude", "reflex", "will"]);
  assert.equal(pf2eSaves.falseIsDc, true);
} finally {
  globalThis.game = previousGame;
}

console.log("D&D 5e false AC tests passed.");
