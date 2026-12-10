// Force Barrage through Marks Mods' missile window: the window, not cast() returning, ends the cast.
import assert from "node:assert/strict";
import { castThroughBarrageWindow, marksModsAsksForBarrage } from "../../integrations/marks-mods.js";

const saved = { game: globalThis.game, foundry: globalThis.foundry, Hooks: globalThis.Hooks };
const listeners = new Set();
const instances = new Map();
let feature = true;
globalThis.game = { system: { id: "pf2e" }, modules: { get: () => ({ active: true }) }, settings: { get: () => feature } };
globalThis.foundry = { applications: { instances } };
globalThis.Hooks = { on: (_name, fn) => { listeners.add(fn); return fn; }, off: (_name, fn) => listeners.delete(fn) };
const post = (message) => { for (const fn of listeners) fn({ speaker: { actor: "wiz" }, ...message }); };
const later = (ms, fn) => setTimeout(fn, ms);

try {
  assert.equal(marksModsAsksForBarrage({ type: "spell", slug: "force-barrage" }), true);
  assert.equal(marksModsAsksForBarrage({ type: "consumable", embeddedSpell: { slug: "force-barrage" } }), true);
  assert.equal(marksModsAsksForBarrage({ type: "spell", slug: "fear" }), false);
  feature = false;
  assert.equal(marksModsAsksForBarrage({ type: "spell", slug: "force-barrage" }), false, "feature off");

  const clicked = [];
  const open = () => instances.set("w", {
    options: { classes: ["marks-mods-barrage"] },
    element: { querySelectorAll: () => [1, 2, 3].map((n) => ({ click: () => clicked.push(n) })) },
  });

  // cast() returns at once; the player fires later.
  const fired = await castThroughBarrageWindow({
    actor: { id: "wiz" },
    actions: 1,
    cast: async () => {
      open();
      later(250, () => {
        post({ id: "other", speaker: { actor: "someone" }, flags: { pf2e: { context: { type: "damage-roll" } } } });
        post({ id: "card", flags: { pf2e: { origin: { uuid: "x" } } } });
        post({ id: "dmg", flags: { pf2e: { origin: { uuid: "x" }, context: { type: "damage-roll" } } } });
        instances.delete("w");
      });
    },
  });
  assert.deepEqual([fired.opened, fired.card?.id, fired.damageMessageIds], [true, "card", ["dmg"]]);
  assert.deepEqual(clicked, [1], "starts at the planned action count, once");

  const closed = await castThroughBarrageWindow({ actor: { id: "wiz" }, cast: async () => { open(); later(250, () => instances.delete("w")); } });
  assert.deepEqual([closed.opened, closed.card], [true, null], "closed without firing");

  const none = await castThroughBarrageWindow({ actor: { id: "wiz" }, openWaitMs: 150, cast: async () => "done" });
  assert.deepEqual([none.opened, none.returned], [false, "done"], "no window: gives up waiting");
  assert.equal(listeners.size, 0);
} finally {
  Object.assign(globalThis, saved);
}
console.log("Marks Mods integration test passed");
