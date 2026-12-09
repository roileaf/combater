import assert from "node:assert/strict";
import { createTurnSnapshot } from "../../state/action-tracker.js";
import {
  decorateTrackerRows,
  trackerActorChangeMatters,
  trackerItemChangeMatters,
  trackerMessageMatters,
  trackerRowSignature,
  trackerTokenChangeMatters,
} from "../../ui/combat-tracker-actions.js";

const CONTAINER = ".pf2e-combater-tracker-actions";

class FakeElement {
  constructor() {
    this.className = "";
    this.dataset = {};
    this.children = [];
    this.parent = null;
    this.listeners = {};
  }
  get classList() {
    return { add: (name) => { this.className = `${this.className} ${name}`.trim(); } };
  }
  set innerHTML(_html) { this.children = []; }
  append(child) { child.parent = this; this.children.push(child); }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }
  setAttribute() {}
  addEventListener(type, fn) { this.listeners[type] = fn; }
}

function fakeRow(combatantId) {
  const slot = new FakeElement();
  return {
    dataset: { combatantId },
    slot,
    querySelector(selector) {
      if (selector === CONTAINER) return slot.children.find((child) => child.className.includes("pf2e-combater-tracker-actions")) ?? null;
      return selector === ".combatant-controls" ? slot : null;
    },
  };
}

function fakeRoot(rows) {
  return { querySelectorAll: () => rows };
}

const saved = Object.fromEntries(["game", "document"].map((key) => [key, globalThis[key]]));
try {
  globalThis.document = { createElement: () => new FakeElement() };
  const actor = (id) => ({ id, type: "character", flags: {}, itemTypes: { condition: [], effect: [] }, items: [] });
  const kim = { id: "kim", tokenId: "kim-token", actorId: "kim", actor: actor("kim"), flags: {} };
  const skink = { id: "skink", tokenId: "skink-token", actorId: "skink", actor: actor("skink"), flags: {} };
  const combat = { id: "combat", started: true, round: 1, turn: 0, turns: [kim, skink], combatants: [kim, skink], combatant: kim, flags: {} };
  combat.flags["pf2e-combater"] = { actionTurn: createTurnSnapshot(combat, { key: "turn-1" }) };
  const bystander = actor("bystander");
  globalThis.game = {
    combat,
    user: { id: "gm", isGM: true },
    messages: [],
    settings: { get: (_module, key) => (key === "combatTrackerActions" ? true : undefined) },
  };

  const ownFlags = { flags: { "pf2e-combater": { actionReceipts: {} } } };
  assert.equal(trackerActorChangeMatters(kim.actor, ownFlags, combat), true, "a fighter's Combater flags redraw the tracker");
  assert.equal(trackerActorChangeMatters(kim.actor, { "flags.pf2e-combater.actionReceipts": {} }, combat), true, "dotted flag keys count too");
  assert.equal(trackerActorChangeMatters(bystander, ownFlags, combat), false, "an actor outside the fight does not");
  assert.equal(trackerActorChangeMatters(kim.actor, { system: { attributes: { hp: { value: 3 } } } }, combat), false,
    "hit points alone change no glyph");
  assert.equal(trackerActorChangeMatters(kim.actor, ownFlags, null), false, "nothing redraws without a started fight");

  const unlinked = { id: "skink", isToken: true, token: { id: "skink-token" } };
  assert.equal(trackerItemChangeMatters({ type: "condition", parent: kim.actor }, combat), true, "a fighter's condition redraws it");
  assert.equal(trackerItemChangeMatters({ type: "effect", parent: unlinked }, combat), true, "an unlinked token's effect too");
  assert.equal(trackerItemChangeMatters({ type: "effect", parent: bystander }, combat), false,
    "an effect on someone outside the fight does not");
  assert.equal(trackerItemChangeMatters({ type: "weapon", parent: kim.actor }, combat), false, "gear changes no glyph");

  assert.equal(trackerMessageMatters({ flags: { "pf2e-combater": { actionSpend: { turnKey: "turn-1" } } } }, combat), true,
    "an action-spend card redraws it");
  assert.equal(trackerMessageMatters({ flags: { pf2e: { context: { type: "attack-roll" } } } }, combat), false,
    "an ordinary PF2e card does not");
  assert.equal(trackerMessageMatters({ flags: { "pf2e-combater": { actionSpend: {} } } }, null), false, "nor any card outside a fight");

  assert.equal(trackerTokenChangeMatters({ id: "kim-token" }, { x: 100 }, combat), true, "the active creature's move redraws it");
  assert.equal(trackerTokenChangeMatters({ id: "skink-token" }, { x: 100 }, combat), false, "another creature's move does not");
  assert.equal(trackerTokenChangeMatters({ id: "kim-token" }, { hidden: true }, combat), false, "nor a change that is not a move");

  const kimRow = fakeRow("kim");
  const skinkRow = fakeRow("skink");
  decorateTrackerRows(fakeRoot([kimRow, skinkRow]), combat);
  const firstKim = kimRow.querySelector(CONTAINER);
  assert.ok(firstKim, "the active creature's row is decorated");
  assert.ok(skinkRow.querySelector(CONTAINER), "and the waiting creature's");

  decorateTrackerRows(fakeRoot([kimRow, skinkRow]), combat);
  assert.equal(kimRow.querySelector(CONTAINER), firstKim, "an unchanged row keeps its glyphs instead of being rebuilt");
  assert.equal(kimRow.slot.children.length, 1);

  kim.actor.flags = { "pf2e-combater": { actionReceipts: { turnKey: "turn-1", entries: { stride: { cost: 1, slug: "stride" } } } } };
  decorateTrackerRows(fakeRoot([kimRow, skinkRow]), combat);
  const spentKim = kimRow.querySelector(CONTAINER);
  assert.notEqual(spentKim, firstKim, "a spent action rebuilds that row");
  assert.equal(kimRow.slot.children.length, 1, "replacing, not stacking, its glyphs");

  const views = new Map();
  const hudKimRow = fakeRow("kim");
  decorateTrackerRows(fakeRoot([fakeRow("kim")]), combat, views);
  decorateTrackerRows(fakeRoot([hudKimRow]), combat, views);
  assert.equal(views.size, 1, "both trackers share one computed view per creature");
  assert.ok(hudKimRow.querySelector(CONTAINER));

  const view = { tracked: { anything: true }, pips: [{ spent: false }], countLabel: "Actions left: 3/3" };
  assert.equal(trackerRowSignature(view), trackerRowSignature({ ...view, tracked: { other: true } }),
    "the row signature ignores the click-time context");
  assert.equal(trackerRowSignature(null), "");

  globalThis.game.settings = { get: () => false };
  decorateTrackerRows(fakeRoot([kimRow]), combat);
  assert.equal(kimRow.querySelector(CONTAINER), null, "turning the setting off clears the glyphs");
} finally {
  Object.assign(globalThis, saved);
}
console.log("Combat tracker refresh tests passed.");
