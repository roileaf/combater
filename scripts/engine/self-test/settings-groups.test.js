import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { registerSettings } from "../../settings.js";
import { COMPONENT_SWITCHES, SETTING_GROUPS, groupSettings } from "../../ui/settings-groups.js";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const previous = { game: globalThis.game, document: globalThis.document, Hooks: globalThis.Hooks };

// The settings and menus Foundry would list for a world of this system.
function registeredFor(systemId, stored = {}) {
  const shown = [];
  globalThis.game = {
    system: { id: systemId },
    modules: { get: () => ({ active: true }) },
    settings: {
      register: (_module, key, config) => { if (config.config) shown.push(key); },
      registerMenu: (_module, key) => shown.push(key),
      get: (_module, key) => stored[key],
    },
  };
  registerSettings({ minimalPartsMenu: class {} });
  return shown;
}

// Just enough DOM for the settings page: Foundry's rows, one input or menu button in each.
class Element {
  constructor(tag) {
    Object.assign(this, { tag, children: [], parent: null, dataset: {}, listeners: {}, className: "", textContent: "", hidden: false });
    const classes = () => this.className.split(" ").filter(Boolean);
    this.classList = {
      contains: (name) => classes().includes(name),
      toggle: (name, on) => { this.className = [...classes().filter((entry) => entry !== name), ...(on ? [name] : [])].join(" "); },
    };
  }
  detach() {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (typeof node === "string") { this.textContent += node; continue; }
      node.detach();
      node.parent = this;
      this.children.push(node);
    }
  }
  prepend(...nodes) {
    const rest = this.children.filter((child) => !nodes.includes(child));
    for (const node of nodes) node.detach();
    this.children = [];
    this.append(...nodes, ...rest);
  }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  fire(type) { for (const listener of this.listeners[type] ?? []) listener({ target: this }); }
  closest(selector) {
    for (let node = this; node; node = node.parent) if (node.classList.contains(selector.slice(1))) return node;
    return null;
  }
  all() { return this.children.flatMap((child) => [child, ...child.all()]); }
  matches(selector) {
    if (selector.startsWith(".")) return this.classList.contains(selector.slice(1));
    const [, tag, attribute, value] = /^(\w*)\[([\w-]+)="(.+)"\]$/u.exec(selector);
    const actual = { name: this.name, type: this.type, "data-key": this.dataset.key, "data-category": this.dataset.category }[attribute];
    return (!tag || tag === this.tag) && actual === value;
  }
  querySelector(selectors) {
    return this.all().find((node) => selectors.split(", ").some((selector) => node.matches(selector))) ?? null;
  }
}

function settingsPage(keys, stored = {}) {
  globalThis.document = { createElement: (tag) => new Element(tag) };
  const root = new Element("form");
  const search = new Element("input");
  Object.assign(search, { type: "search", value: "" });
  const section = new Element("section");
  section.dataset.category = "pf2e-combater";
  root.append(search, section);
  for (const key of keys) {
    const row = new Element("div");
    row.className = "form-group";
    const input = new Element(key === "minimalPartsMenu" ? "button" : "input");
    if (key === "minimalPartsMenu") input.dataset.key = `pf2e-combater.${key}`;
    else Object.assign(input, { name: `pf2e-combater.${key}`, checked: stored[key] !== false });
    row.append(input);
    section.append(row);
  }
  const input = (key) => section.querySelector(`[name="pf2e-combater.${key}"], [data-key="pf2e-combater.${key}"]`);
  const groupOf = (key) => input(key).closest(".combater-settings-group");
  return {
    root, section, search, input, groupOf,
    offered: (key) => !input(key).closest(".form-group").classList.contains("combater-setting-off"),
    count: (key) => groupOf(key).querySelector(".combater-settings-count").textContent,
    tick: (key, checked) => { input(key).checked = checked; input(key).fire("change"); },
  };
}

try {
  // Every setting on the page is in exactly one place, on every system, so a new one can't get lost.
  const everywhere = new Set(["pf2e", "sf2e", "dnd5e"].flatMap((system) => registeredFor(system)));
  const placed = [...Object.values(COMPONENT_SWITCHES), ...SETTING_GROUPS.flatMap(({ settings }) => Object.keys(settings))];
  assert.deepEqual([...placed].sort(), [...everywhere].sort());
  const names = JSON.parse(read("../../../lang/en.json")).PF2E_COMBATER.Settings.Groups;
  assert.deepEqual(Object.keys(names), SETTING_GROUPS.map(({ label }) => label));
  assert.match(read("../../main.js"), /Hooks\.on\("renderSettingsConfig", groupSettings\)/);

  // The GM's page: the three switches on top, then folded groups, and no Starfinder group on PF2e.
  {
    const page = settingsPage(registeredFor("pf2e"));
    groupSettings(null, page.root);
    const top = page.section.children.slice(0, 3).map((row) => row.children[0].name.split(".")[1]);
    assert.deepEqual(top, ["componentTracker", "componentPlanner", "componentIntel"]);
    const groups = page.section.children.slice(3);
    assert.equal(groups.length, SETTING_GROUPS.length - 1);
    assert.ok(groups.every((group) => group.tag === "details" && group.open === false));
    assert.ok([...everywhere].filter((key) => page.input(key)).every((key) => page.offered(key)), "everything on: nothing hidden");
    const before = page.section.all().length;
    groupSettings(null, page.root);
    assert.equal(page.section.all().length, before, "a second render hook changes nothing");

    // Switching a part off hides its settings at once; back on, they return.
    page.tick("componentIntel", false);
    assert.equal(page.offered("learnObservedIntel"), false);
    assert.equal(page.offered("falseIntelSteersPlans"), false);
    assert.equal(page.offered("planningEngine"), true);
    assert.equal(page.count("learnObservedIntel"), "0");
    page.tick("componentIntel", true);
    assert.equal(page.offered("learnObservedIntel"), true);

    page.tick("componentPlanner", false);
    assert.equal(page.offered("planningEngine"), false);
    assert.equal(page.offered("falseIntelSteersPlans"), false, "needs the planner as well as Intel");
    assert.equal(page.offered("learnObservedIntel"), true);
    assert.equal(page.offered("panelMode"), false, "without the planner there is only the tracker bar");
    assert.equal(page.offered("autoOpen"), true, "the tracker still opens the window");
    page.tick("componentTracker", false);
    assert.equal(page.offered("showTurnNavigation"), false);
    assert.equal(page.offered("autoOpen"), false, "no window left to open");
    for (const key of ["disableForPlayers", "reactionPrompts", "auraPrompts", "flankingSizeRule"]) {
      assert.equal(page.offered(key), true, `${key} works without the tracker and the planner`);
    }

    // Foundry's search unhides rows by clearing `hidden`, so a switched-off part mustn't rely on it.
    assert.equal(page.input("planningEngine").closest(".form-group").hidden, false);
    page.search.value = "flank";
    page.search.fire("input");
    assert.equal(page.groupOf("flankingSizeRule").open, true, "search unfolds");
    page.search.value = "";
    page.search.fire("input");
    assert.equal(page.groupOf("flankingSizeRule").open, false, "and folds back");
  }

  // A player's page has no switches: it follows what the GM saved.
  {
    const stored = { componentTracker: true, componentPlanner: false, componentIntel: true };
    registeredFor("pf2e", stored);
    const page = settingsPage(["autoOpen", "panelMode", "showTurnNavigation", "runBrowserPicks", "reactionPromptsShown"]);
    groupSettings(null, page.root);
    assert.equal(page.offered("runBrowserPicks"), false);
    assert.equal(page.offered("panelMode"), false);
    assert.equal(page.offered("showTurnNavigation"), true);
    assert.equal(page.offered("reactionPromptsShown"), true);
  }
  console.log("Settings groups tests passed.");
} finally {
  for (const [key, value] of Object.entries(previous)) globalThis[key] = value;
}
