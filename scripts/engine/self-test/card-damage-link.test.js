import assert from "node:assert/strict";
import { rollActionDamageMessages } from "../execution/damage.js";

// A feat whose damage is an inline link on its card (Psi Burst, Regurgitate Mutagen): Combater clicks
// the link. A run that skips roll dialogs must click with shift too, and a cancelled damage dialog
// must not leave the step waiting for a roll that never comes.
const listeners = new Map();
let nextId = 1;
const savedHooks = globalThis.Hooks;
const savedDocument = globalThis.document;
const savedMouseEvent = globalThis.MouseEvent;

globalThis.Hooks = {
  on(name, fn) { const id = nextId++; listeners.set(id, { name, fn }); return id; },
  off(_name, id) { listeners.delete(id); },
};
const fire = (name, ...args) => { for (const { name: hook, fn } of [...listeners.values()]) if (hook === name) fn(...args); };

globalThis.MouseEvent = class { constructor(type, init) { Object.assign(this, { type }, init); } };

function linkDoing(onClick) {
  const link = {
    clicks: [],
    click() { link.clicks.push({ shiftKey: false }); onClick(); },
    dispatchEvent(event) { link.clicks.push(event); onClick(); return true; },
  };
  globalThis.document = { querySelectorAll: () => [{ querySelector: () => link }] };
  return link;
}

const actor = { id: "psychic" };
const action = { item: { type: "feat" } };
const cardMessage = { id: "card" };

try {
  // Shift run: the link is clicked with shift, and the damage message it posts is returned.
  const shiftLink = linkDoing(() => setTimeout(() => fire("createChatMessage", { id: "dmg", isDamageRoll: true, speaker: { actor: "psychic" } }), 0));
  const rolled = await rollActionDamageMessages({ actor, action, cardMessage, event: { shiftKey: true } });
  assert.deepEqual(rolled, ["dmg"], "the posted damage message is caught");
  assert.equal(shiftLink.clicks[0].shiftKey, true, "a dialog-skipping run clicks the damage link with shift");

  // Cancelled dialog: the step returns quickly instead of waiting out the 15 s timeout.
  linkDoing(() => setTimeout(() => fire("closeDamageModifierDialog"), 0));
  const started = Date.now();
  const cancelled = await rollActionDamageMessages({ actor, action, cardMessage, event: null });
  assert.deepEqual(cancelled, [], "nothing rolled when the dialog is cancelled");
  assert.ok(Date.now() - started < 2000, `a cancelled damage dialog stops the wait (took ${Date.now() - started}ms)`);
} finally {
  globalThis.Hooks = savedHooks;
  globalThis.document = savedDocument;
  globalThis.MouseEvent = savedMouseEvent;
}

console.log("Card damage link regressions passed");
