import assert from "node:assert/strict";

// A false AC was picked from the damage types ("Fire") and had nowhere to type a number.
globalThis.foundry ??= {};
globalThis.foundry.applications ??= {};
globalThis.foundry.applications.api ??= { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => class extends Base {} };
const { IntelWindow } = await import("../../ui/intel-window.js");
const { INTEL_LEDGER_CATEGORIES } = await import("../../rules/intel-ledger.js");

async function editorCategories(falseInformation = []) {
  const base = Object.getPrototypeOf(IntelWindow.prototype);
  const hadPrepare = "_prepareContext" in base;
  if (!hadPrepare) base._prepareContext = async () => ({});
  try {
    const app = Object.create(IntelWindow.prototype);
    app._mode = "edit";
    app._view = {
      editable: true,
      categories: INTEL_LEDGER_CATEGORIES,
      entries: [{ id: "ogre", name: "Ogre", values: {}, availableFacts: { ac: [{ id: "ac", label: "AC 17" }] }, falseInformation }],
    };
    const found = new Map();
    const visit = (value) => {
      if (!value || typeof value !== "object") return;
      if (Array.isArray(value.falseOptions)) found.set(value.id, value);
      for (const child of Object.values(value)) visit(child);
    };
    visit(await app._prepareContext({}));
    return found;
  } finally {
    if (!hadPrepare) delete base._prepareContext;
  }
}

{
  const categories = await editorCategories([{ id: "f1", category: "ac", factId: "ac", factLabel: "AC", value: 25, revealed: true }]);
  const ac = categories.get("ac");
  assert.deepEqual(ac.falseOptions, [{ id: "ac", label: "AC" }], "AC is the only false AC fact");
  assert.equal(ac.falseHasValue, true, "a false AC has a number box");
  assert.equal(ac.falseIsDc, false, "AC isn't a DC");
  assert.equal(ac.falseSingleOption, true, "nothing to choose, so AC is already picked");
  assert.equal(ac.falseInformation[0].chipLabel, "AC 25");

  assert.equal(categories.get("perception").falseSingleOption, true);
  assert.equal(categories.get("saves").falseSingleOption, false, "a save still has to be chosen");
  // Only damage defenses list damage types.
  for (const [id, category] of categories) {
    const listsDamage = category.falseOptions.some((option) => option.id === "acid");
    assert.equal(listsDamage, ["weaknesses", "resistances", "immunities"].includes(id), `${id} damage types`);
  }
}

// The draft: opening goes to the number, + needs one, and closing keeps AC picked.
{
  const focused = [];
  const options = [{ value: "ac", textContent: "AC" }];
  const select = {
    options,
    selectedIndex: 0,
    get value() { return options[this.selectedIndex]?.value ?? ""; },
    set value(next) { this.selectedIndex = options.findIndex((option) => option.value === next); },
    get selectedOptions() { return options.slice(this.selectedIndex, this.selectedIndex + 1); },
    focus: () => focused.push("select"),
  };
  const input = { value: "", focus: () => focused.push("number") };
  const draft = {
    hidden: true,
    querySelector: (selector) => (selector === "[data-intel-false-value]" ? input : select),
  };
  let added = 0;
  const record = { dataset: {}, querySelector: () => null };
  const category = {
    dataset: { intelCategory: "ac" },
    querySelector: (selector) => {
      if (selector === "[data-intel-false-draft]") return draft;
      if (selector.startsWith("template")) return { content: { cloneNode: () => ({ querySelector: () => record }) } };
      return { append: () => { added += 1; } };
    },
    closest: () => ({ dataset: { intelEntryIndex: "0" } }),
  };
  const app = Object.create(IntelWindow.prototype);
  app._addFalseInformation(category);
  assert.deepEqual(focused, ["number"]);
  for (const value of ["", "high", "-1"]) {
    input.value = value;
    app._confirmFalseInformation(category);
    assert.equal(added, 0, `no false AC from "${value}"`);
  }
  input.value = "25";
  app._confirmFalseInformation(category);
  assert.equal(added, 1);
  assert.equal(record.dataset.intelFalseFactId, "ac");
  assert.equal(record.dataset.intelFalseAmount, "25");
  assert.equal(input.value, "");
  assert.equal(select.value, "ac", "AC stays picked for the next one");

  // A creature's level can be -1.
  category.dataset.intelCategory = "level";
  input.value = "-1";
  app._confirmFalseInformation(category);
  assert.equal(added, 2);
  assert.equal(record.dataset.intelFalseAmount, "-1");
}

console.log("False AC tests passed.");
