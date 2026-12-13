import assert from "node:assert/strict";
import { actionBudget } from "../action/budget.js";
import { createTurnSnapshot, recordTrackedExecution, refundTrackedExecution, trackedActionContext } from "../../state/action-tracker.js";
import { executeDraftStep } from "../action/executor.js";

// Issue #21: a step undone and run again, from the scripting API or the panel.
const saved = Object.fromEntries(["game", "canvas", "Hooks"].map((key) => [key, globalThis[key]]));

// Foundry's Document#update merges an object written at a dotted path into what is stored there;
// it never drops keys the new object leaves out.
const mergePath = (object, path, value) => {
  const parts = path.split(".");
  for (const part of parts.slice(0, -1)) object = object[part] ??= {};
  const key = parts.at(-1);
  if (key.startsWith("-=")) delete object[key.slice(2)];
  else if (value && typeof value === "object" && !Array.isArray(value) && object[key] && typeof object[key] === "object") {
    for (const [inner, innerValue] of Object.entries(value)) mergePath(object[key], inner, innerValue);
  } else object[key] = value;
};

try {
  // 1. Running a step again after its undo spends its action again.
  const actor = { id: "rat", uuid: "Actor.rat", itemTypes: { condition: [], effect: [] }, flags: {} };
  actor.update = async (changes) => { for (const [key, value] of Object.entries(changes)) mergePath(actor, key, value); };
  const combatant = { id: "c-rat", actor, tokenId: "tok-rat", sceneId: "scene" };
  const combat = { id: "combat", started: true, round: 1, turn: 0, combatant, turns: [combatant], flags: {} };
  combat.flags["pf2e-combater"] = { actionTurn: createTurnSnapshot(combat, { key: "rat-turn" }) };
  globalThis.game = { combat, messages: [], user: { id: "gm", isGM: true }, users: { activeGM: { id: "gm" } } };
  const context = { combat: { id: combat.id, started: true }, combatant, actor: { document: actor, profile: {} }, actionsSpent: { movement: 0 } };
  const left = () => actionBudget(trackedActionContext(context, { combat, messages: [] })).totalActions;

  const step = { instanceId: "step-1", actionCost: 1, action: { slug: "step", name: "Step" } };
  const done = { status: "done", patch: { execution: { status: "done" } } };
  await recordTrackedExecution(context, step, done);
  assert.equal(left(), 2, "the Step spends an action");
  await refundTrackedExecution(context, step);
  assert.equal(left(), 3, "undo refunds it");
  await recordTrackedExecution(context, step, done);
  assert.equal(left(), 2, "running the Step again spends the action again");
  await refundTrackedExecution(context, step);
  assert.equal(left(), 3, "and undoing it again refunds it again");

  // 2. Undoing a Strike removes its attack card. PF2e's Strike roll returns no ChatMessage, so the
  // card is the one the step posted while it ran.
  const listeners = new Map();
  let hookSeq = 0;
  globalThis.Hooks = {
    on(name, fn) { hookSeq += 1; listeners.set(hookSeq, { name, fn }); return hookSeq; },
    off(_name, id) { listeners.delete(id); },
    callAll() {},
  };
  const messages = new Map();
  globalThis.game = { user: { id: "gm", isGM: true, targets: new Set() }, messages };
  const post = (message) => {
    messages.set(message.id, message);
    for (const { name, fn } of listeners.values()) if (name === "createChatMessage") fn(message);
  };
  const foe = { id: "tok-pc", name: "Valeros", document: { id: "tok-pc", name: "Valeros" }, actor: { id: "pc", name: "Valeros", type: "character", system: { attributes: { hp: { value: 20, max: 20 } } } }, setTarget() {} };
  globalThis.canvas = { tokens: { placeables: [foe], get: (id) => (id === foe.id ? foe : null), setTargets() {} } };
  let outcome = "failure";
  let cards = 0;
  const jaws = {
    name: "Jaws", slug: "strike", source: "strike", executable: "strike", actionCost: 1, attackTrait: true, targetingProfile: { enemy: true },
    damage: async () => post({ id: `damage-${cards}`, author: { id: "gm" }, rolls: [{ total: 4 }], flags: { pf2e: { context: { type: "damage-roll" } } } }),
    variants: [{ roll: async () => {
      cards += 1;
      post({ id: `attack-${cards}`, author: { id: "gm" }, rolls: [{ total: 9 }], flags: { pf2e: { context: { type: "attack-roll", outcome, dc: { value: 18 } } } } });
      return null;
    } }],
  };
  const swing = (extra = {}) => executeDraftStep({
    context: { combatant: { id: "c-rat" }, actor: { document: { id: "rat", type: "npc", system: {}, items: [] } }, profile: {}, battlefield: { enemies: [], targets: [], allies: [] } },
    step: { instanceId: "jaws", targetTokenIds: ["tok-pc"], targetSelection: "recommended", action: jaws },
    action: jaws,
    ...extra,
  });
  const chatOps = (result) => result.patch.execution.revert.ops.filter((op) => op.kind === "chat").map((op) => op.messageId);

  const miss = await swing();
  assert.deepEqual(miss.chatMessageIds, ["attack-1"]);
  assert.deepEqual(chatOps(miss), ["attack-1"], "undo deletes the attack card the API reported");
  const missWarnings = miss.patch.execution.revert.manualWarnings;
  assert.ok(!missWarnings.some((warning) => /could not be tracked/i.test(warning)), "no untracked-chat warning once the card is tracked");
  assert.ok(!missWarnings.some((warning) => /may have applied effects/i.test(warning)), "a miss applied nothing to the target");
  assert.deepEqual(JSON.parse(JSON.stringify(miss.patch.execution.revert)), miss.patch.execution.revert, "the revert stays plain JSON");

  outcome = "success";
  const hit = await swing();
  assert.deepEqual(chatOps(hit), ["attack-2"]);
  assert.ok(hit.patch.execution.revert.manualWarnings.some((warning) => /may have applied effects/i.test(warning)), "a hit still warns about effects on the target");

  const withDamage = await swing({ rollDamage: true });
  assert.deepEqual(chatOps(withDamage).toSorted(), ["attack-3", "damage-3"], "attack and damage cards are both undone, each once");

  // A step that posts nothing keeps the warning.
  const silent = { ...jaws, variants: [{ roll: async () => null }] };
  const quiet = await swing({ action: silent, step: { instanceId: "jaws", targetTokenIds: ["tok-pc"], targetSelection: "recommended", action: silent } });
  assert.ok(quiet.patch.execution.revert.manualWarnings.some((warning) => /could not be tracked/i.test(warning)), "nothing posted: still untracked");
} finally {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
}

console.log("PF2e Combater undo-and-redo step tests passed.");
