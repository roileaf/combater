import assert from "node:assert/strict";
import { createCombaterApi } from "../../api/index.js";
import { API_VERSION, serializePlan, serializeStep } from "../../api/shape.js";
import { executeDraftStep } from "../action/executor.js";

// Issue #18: a scripting API for macros and other modules. It drives the panel and returns plain
// JSON, so a result can cross a socket or an MCP bridge.
const saved = Object.fromEntries(["game", "canvas", "Hooks"].map((key) => [key, globalThis[key]]));
try {
  const combatant = { id: "c-ogre", name: "Ogre" };
  const combat = { started: true, combatant, combatants: { get: (id) => (id === combatant.id ? combatant : null) } };
  globalThis.game = { user: { id: "gm", isGM: true, settings: { showCheckDialogs: true } }, combat, combats: { contents: [combat] } };

  const strike = { id: "strike-club", slug: "strike", name: "Club", actionCost: 1, source: "strike" };
  const plans = [
    { id: "plan-a", score: 41.5, summary: "Stride -> Club", reason: "Close in and hit.", steps: [
      { id: "stride", slug: "stride", name: "Stride", actionCost: 1, destination: { x: 300, y: 400, extra: "dropped" }, reason: "Reach the fighter." },
      { ...strike, suggestedTarget: { id: "t-fighter", token: { id: "tok-fighter" }, name: "Fighter" }, reasons: ["Best damage."] },
    ] },
    { id: "plan-b", score: 12, summary: "Club", steps: [{ ...strike }] },
    { id: "plan-empty", score: 99, steps: [] },
  ];

  let draft = { steps: [] };
  const applied = [];
  const panel = {
    _context: { combatant, turnActionPool: { normalActions: 3, quickenedActions: 0 }, actionsSpent: {} },
    _autoFillPlans: plans,
    _readActiveDraftPlan: () => draft,
    _contextForDraftStep: () => null,
    async _autoFillDraft({ plan }) {
      draft = {
        source: "auto-fill", autoFillPlanId: plan.id,
        steps: plan.steps.map((step, index) => ({ ...step, instanceId: `${plan.id}-${index}`, action: step })),
      };
    },
  };
  const opened = [];
  const executed = [];
  let nextResult = null;
  const api = createCombaterApi({
    panelFor: async (asked) => { opened.push(asked.id); return panel; },
    execute: async (options) => { executed.push(options); return nextResult(options); },
    applyResult: async (_panel, step, result) => {
      applied.push(step.instanceId);
      draft = { ...draft, steps: draft.steps.map((entry) => (entry.instanceId === step.instanceId ? { ...entry, ...result.patch } : entry)) };
    },
    revert: async (_panel, instanceId) => {
      draft = { ...draft, steps: draft.steps.map((entry) => (entry.instanceId === instanceId ? { ...entry, execution: { status: "pending" } } : entry)) };
      return { patch: { execution: { status: "pending" } }, warnings: ["Restore the spell slot by hand."] };
    },
  });

  assert.equal(api.apiVersion, API_VERSION);
  assert.match(api.apiVersion, /^\d+\.\d+\.\d+$/);

  const suggested = await api.suggestPlans({ combatantId: "c-ogre", count: 5 });
  assert.deepEqual(suggested.map((plan) => plan.planId), ["plan-a", "plan-b"], "a plan with no steps is not offered");
  assert.deepEqual(suggested[0], {
    planId: "plan-a", score: 41.5, summary: "Stride -> Club", reasons: ["Close in and hit."],
    steps: [
      { slug: "stride", label: "Stride", cost: 1, targetTokenIds: [], destination: { x: 300, y: 400 }, reasons: ["Reach the fighter."] },
      { slug: "strike", label: "Club", cost: 1, targetTokenIds: ["tok-fighter"], destination: null, reasons: ["Best damage."] },
    ],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(suggested)), suggested, "plans are plain JSON");
  assert.equal((await api.suggestPlans({ count: 1 })).length, 1, "no combatantId means the creature whose turn it is");
  assert.deepEqual(opened, ["c-ogre", "c-ogre"]);

  await assert.rejects(api.setDraft({ combatantId: "c-ogre", planId: "gone" }), /call suggestPlans again/);
  await assert.rejects(api.suggestPlans({ combatantId: "nobody" }), /no combatant with id/);

  const written = await api.setDraft({ combatantId: "c-ogre", planId: "plan-a" });
  assert.equal(written.planId, "plan-a");
  assert.equal(written.remainingActions, 3);
  assert.deepEqual(written.steps.map((step) => [step.instanceId, step.status]), [["plan-a-0", "pending"], ["plan-a-1", "pending"]]);
  assert.deepEqual(await api.getDraft({ combatantId: "c-ogre" }), written);

  // A step that still needs something is reported, not run and not handed to a picker.
  draft.steps[0] = { ...draft.steps[0], destination: null, action: { ...draft.steps[0].action, requiresDestination: true } };
  const needs = await api.runNextStep({ combatantId: "c-ogre" });
  assert.equal(needs.status, "needs-choice");
  assert.deepEqual(needs.choices, ["destination"]);
  assert.equal(executed.length, 0);

  nextResult = () => ({ status: "done", patch: { destination: { x: 300, y: 400 }, execution: { status: "done", result: "Moved." } }, chatMessageIds: ["msg-1"] });
  const moved = await api.runNextStep({ combatantId: "c-ogre", choices: { destination: { x: 300, y: 400 }, junk: 1 } });
  assert.deepEqual(moved, { status: "done", instanceId: "plan-a-0", chatMessageIds: ["msg-1"], remainingActions: 3 });
  assert.deepEqual(executed[0].choices.destination, { x: 300, y: 400 });
  assert.equal("junk" in executed[0].choices, false, "only the documented choices reach the executor");
  assert.equal(executed[0].event.shiftKey, true, "the roll dialog is skipped: nobody is there to press Roll");
  assert.deepEqual(applied, ["plan-a-0"]);

  const aim = { targetTokenIds: ["tok-fighter"] };
  // A retried call with the same requestId returns the first result and does not run again.
  nextResult = () => ({ status: "failed", error: "Out of reach.", patch: { execution: { status: "failed", error: "Out of reach." } } });
  const [first, retry] = await Promise.all([
    api.runNextStep({ combatantId: "c-ogre", requestId: "r1", choices: aim }),
    api.runNextStep({ combatantId: "c-ogre", requestId: "r1", choices: aim }),
  ]);
  assert.equal(first.status, "failed");
  assert.equal(first.reason, "Out of reach.");
  assert.equal(first.instanceId, "plan-a-1");
  assert.deepEqual(retry, first);
  assert.equal(executed.length, 2, "one run for the two calls");

  // Two different calls fired together run one after the other, never the same step twice at once.
  let running = 0;
  let overlapped = false;
  nextResult = async () => {
    running += 1;
    if (running > 1) overlapped = true;
    await new Promise((resolve) => setTimeout(resolve, 5));
    running -= 1;
    return { status: "done", patch: { execution: { status: "done" } } };
  };
  const [second, third] = await Promise.all([api.runNextStep({ combatantId: "c-ogre", choices: aim }), api.runNextStep({ combatantId: "c-ogre", choices: aim })]);
  assert.equal(overlapped, false);
  assert.equal(second.status, "done");
  assert.deepEqual(third, { status: "no-pending-step", instanceId: null, chatMessageIds: [], remainingActions: 3 });

  const undone = await api.undoLastStep({ combatantId: "c-ogre" });
  assert.deepEqual(undone, { status: "reverted", instanceId: "plan-a-1", warnings: ["Restore the spell slot by hand."], remainingActions: 3 });
  assert.equal((await api.undoLastStep({ combatantId: "c-ogre" })).instanceId, "plan-a-0");
  assert.equal((await api.undoLastStep({ combatantId: "c-ogre" })).status, "no-executed-step");

  // Steps the panel resolves with its own dialogs are reported, not guessed at.
  draft = { steps: [{ instanceId: "rk", action: { slug: "recall-knowledge", name: "Recall Knowledge" } }] };
  const manual = await api.runNextStep({ combatantId: "c-ogre" });
  assert.equal(manual.status, "unsupported");
  assert.match(manual.reason, /panel/);

  // The panel showing some other creature is an error, never a silent run on the wrong one.
  const wrong = createCombaterApi({ panelFor: async () => ({ _context: { combatant: { id: "someone-else" } } }) });
  await assert.rejects(wrong.getDraft({ combatantId: "c-ogre" }), /could not show Ogre/);

  globalThis.game.user.isGM = false;
  await assert.rejects(api.suggestPlans({ combatantId: "c-ogre" }), /only a GM/);
  globalThis.game.user.isGM = true;

  // Serialized shapes never leak documents or planner internals.
  const leaky = serializeStep({ instanceId: "s1", name: "Club", action: { slug: "strike", item: { secret: true } }, targetTokenIds: ["a", "a", "b"], execution: { status: "failed", error: "Missed the window." } });
  assert.deepEqual(leaky, { instanceId: "s1", slug: "strike", label: "Club", cost: 0, targetTokenIds: ["a", "b"], destination: null, status: "failed", error: "Missed the window.", reasons: [] });
  assert.deepEqual(serializePlan(null), { planId: "", score: 0, summary: "", reasons: [], steps: [] });

  // Every executed step is announced, whoever ran it (a panel click included), with the chat cards
  // it posted while it ran.
  const calls = [];
  const listeners = new Map();
  let hookSeq = 0;
  globalThis.Hooks = {
    on(name, fn) { hookSeq += 1; listeners.set(hookSeq, { name, fn }); return hookSeq; },
    off(_name, id) { listeners.delete(id); },
    callAll(name, ...args) { calls.push([name, ...args]); },
  };
  const post = (message) => { for (const { name, fn } of listeners.values()) if (name === "createChatMessage") fn(message); };
  const foe = { id: "tok-fighter", name: "Fighter", document: { id: "tok-fighter", name: "Fighter" }, actor: { id: "fighter", name: "Fighter", type: "character", system: { attributes: { hp: { value: 20, max: 20 } } } }, setTarget() {} };
  globalThis.game.user.targets = new Set();
  globalThis.canvas = { tokens: { placeables: [foe], get: (id) => (id === foe.id ? foe : null), setTargets() {} } };
  const club = {
    name: "Club", slug: "strike", source: "strike", executable: "strike", actionCost: 1, attackTrait: true, targetingProfile: { enemy: true },
    variants: [{ roll: async () => { post({ id: "attack-card", author: { id: "gm" } }); post({ id: "other-user", author: { id: "player" } }); return { id: "attack-card" }; } }],
  };
  const ran = await executeDraftStep({
    context: { combatant, actor: { document: { id: "ogre", type: "npc", system: {}, items: [] } }, profile: {}, battlefield: { enemies: [], targets: [], allies: [] } },
    step: { instanceId: "swing", targetTokenIds: ["tok-fighter"], targetSelection: "recommended", action: club },
    action: club,
  });
  assert.equal(ran.status, "done");
  assert.deepEqual(ran.chatMessageIds, ["attack-card"], "another user's card is not this step's");
  assert.equal(listeners.size, 0, "the chat listener is removed when the step ends");
  const announced = calls.filter(([name]) => name === "pf2e-combater.stepExecuted");
  assert.equal(announced.length, 1);
  assert.equal(announced[0][1], "c-ogre");
  assert.equal(announced[0][2].instanceId, "swing");
  assert.equal(announced[0][2].status, "done");
  assert.deepEqual(announced[0][3].chatMessageIds, ["attack-card"]);
  assert.deepEqual(JSON.parse(JSON.stringify(announced[0].slice(2))), announced[0].slice(2), "hook payloads are plain JSON");
} finally {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
}

console.log("Scripting API tests passed.");
