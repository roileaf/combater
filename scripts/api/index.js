import { executeDraftStep } from "../engine/action/executor.js";
import { actionBudget } from "../engine/action/budget.js";
import { executionReadinessForStep, nextPendingExecutionStep } from "../engine/execution/state.js";
import { MODULE_ID } from "../constants.js";
import { RESOURCE_HORIZON_FLAG, RESOURCE_HORIZON_MODES, effectiveResourceHorizon } from "../rules/resource-horizon.js";
import { TACTIC_CHANGED_HOOK, mergedTactic, mergedTurnIntent, planSetupOptions, tacticScope, tacticShape, tacticTarget, turnIntentShape } from "./plan-setup.js";
import { API_VERSION, serializeDraft, serializeExecution, serializePlan } from "./shape.js";
import { encounterOdds } from "../ui/encounter-odds.js";
import { isPf2eFamily } from "../system.js";

// The public scripting API (API.md). It drives the Combater panel rather than a second copy of
// its logic: the panel shows the creature, holds its plans and draft, and every call here does what
// the matching button does, minus the pickers and dialogs. Results are plain JSON.
//
// v1 is GM-only: a GM plans and runs any creature, so the player-facing limits (Auto-fill access,
// Intel-filtered views) have nothing to guard yet.

const REQUEST_MEMORY = 50;

function fail(message) {
  throw new Error(`Combater API: ${message}`);
}

function requireGM() {
  if (globalThis.game?.user?.isGM !== true) fail("only a GM can use the scripting API.");
}

function findCombatant(combatantId) {
  const game = globalThis.game;
  if (!combatantId) {
    const current = game?.combat?.started ? game.combat.combatant : null;
    if (!current) fail("no combatantId given and no creature's turn is running.");
    return current;
  }
  const combats = [game?.combat, ...(game?.combats?.contents ?? [])].filter(Boolean);
  for (const combat of combats) {
    const combatant = combat.combatants?.get?.(combatantId);
    if (combatant) return combatant;
  }
  return fail(`no combatant with id "${combatantId}".`);
}

function point(value) {
  const x = Number(value?.x);
  const y = Number(value?.y);
  return value && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

// Only the choices a script may supply; anything else on the object is dropped.
function scriptChoices(choices) {
  const ids = Array.isArray(choices?.targetTokenIds) ? choices.targetTokenIds.filter(Boolean).map(String) : [];
  const destination = point(choices?.destination);
  return {
    ...(ids.length ? { targetTokenIds: ids } : {}),
    ...(destination ? { destination } : {}),
  };
}

// PF2e opens a roll dialog unless the click says otherwise. A script has nobody to press Roll, so
// the step runs as a click that skips the dialog, whichever way the user's own setting points.
function dialogSkippingEvent() {
  const showsDialogs = globalThis.game?.user?.settings?.showCheckDialogs !== false;
  return { shiftKey: showsDialogs, ctrlKey: false, metaKey: false, altKey: false };
}

function remainingActions(panel) {
  try {
    const total = Number(actionBudget(panel?._context)?.totalActions);
    return Number.isFinite(total) ? total : null;
  } catch (_error) {
    return null;
  }
}

// Full-turn plans from where the creature stands now. (With hand-added steps in the draft the panel
// offers gap fills instead; a script replaces the draft, so it always gets whole plans.)
function fullTurnPlans(panel) {
  return (Array.isArray(panel?._autoFillPlans) ? panel._autoFillPlans : []).filter((plan) => plan?.steps?.length);
}

// The stored draft keeps a step as ids and choices; the panel resolves its action (the Strike, the
// spell) when it renders. Running or describing a step needs that resolved action.
function resolvedStep(panel, step) {
  const shown = panel?._findDraftStep?.(step?.instanceId) ?? null;
  return shown ? { ...shown, ...step, action: shown.action ?? step.action } : step;
}

function draftShape(panel, combatantId) {
  const draft = panel._readActiveDraftPlan();
  const steps = (Array.isArray(draft?.steps) ? draft.steps : []).map((step) => resolvedStep(panel, step));
  return serializeDraft(combatantId, { ...draft, steps }, remainingActions(panel));
}

function manualStepReason(step, action) {
  if (String(action?.slug ?? action?.id ?? "") === "sustain-a-spell" && !step?.sustainedSpell) return "Pick which spell to sustain in the panel first.";
  if (step?.activityProfile?.minionPlan || action?.activityProfile?.minionPlan) return "A commanded creature's actions run from the panel.";
  if (String(action?.slug ?? action?.id ?? "") === "recall-knowledge") return "Recall Knowledge needs its question picked and a GM ruling; run it from the panel.";
  return null;
}

export function createCombaterApi({
  panelFor,
  execute = executeDraftStep,
  applyResult = null,
  revert = null,
  turnControl = null,
  identity = null,
  afterTurnEnd = null,
} = {}) {
  // One step at a time: two overlapping runs would both pick the same pending step.
  let queue = Promise.resolve();
  const requests = new Map();

  const serial = (task) => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };

  async function panelOf(combatantId) {
    requireGM();
    const combatant = findCombatant(combatantId);
    const panel = await panelFor(combatant);
    if (!panel?._context || panel._context.combatant?.id !== combatant.id) {
      fail(`the Combater panel could not show ${combatant.name ?? combatant.id}.`);
    }
    return { panel, combatant };
  }

  async function suggestPlans({ combatantId, count = 3 } = {}) {
    const { panel } = await panelOf(combatantId);
    const limit = Math.max(1, Math.min(20, Math.floor(Number(count)) || 3));
    return fullTurnPlans(panel).slice(0, limit).map(serializePlan);
  }

  async function getDraft({ combatantId } = {}) {
    const { panel, combatant } = await panelOf(combatantId);
    return draftShape(panel, combatant.id);
  }

  function setDraft({ combatantId, planId } = {}) {
    return serial(async () => {
      const { panel, combatant } = await panelOf(combatantId);
      const plans = fullTurnPlans(panel);
      const plan = planId ? plans.find((entry) => String(entry?.id ?? "") === String(planId)) : plans[0];
      if (!plan) fail(planId ? `no current plan with id "${planId}"; call suggestPlans again.` : "the planner has nothing to suggest.");
      await panel._autoFillDraft({ plan, forceFull: true, preparedPlans: plans });
      const draft = panel._readActiveDraftPlan();
      if (String(draft?.autoFillPlanId ?? "") !== String(plan.id ?? "")) fail("the plan could not be written to the draft.");
      return draftShape(panel, combatant.id);
    });
  }

  async function runPendingStep({ combatantId, choices, skipDialogs = true, rollDamage = false } = {}) {
    const { panel } = await panelOf(combatantId);
    const extra = () => ({ remainingActions: remainingActions(panel) });
    const pending = nextPendingExecutionStep(panel._readActiveDraftPlan());
    const step = pending ? resolvedStep(panel, pending) : null;
    if (!step) return { status: "no-pending-step", instanceId: null, chatMessageIds: [], rolls: [], ...extra() };

    const action = step.action ?? step;
    const manual = manualStepReason(step, action);
    if (manual) return serializeExecution(step, { status: "unsupported", reason: manual }, extra());

    const supplied = scriptChoices(choices);
    const readiness = executionReadinessForStep(step, action);
    const missing = readiness.choices.filter((choice) => !(choice === "target" && supplied.targetTokenIds)
      && !(choice === "destination" && supplied.destination));
    if (missing.length) {
      return serializeExecution(step, { status: "needs-choice", choices: missing, reason: readiness.warning }, extra());
    }

    const result = await execute({
      context: panel._contextForDraftStep?.(step.instanceId) ?? panel._context,
      step,
      action,
      event: skipDialogs === false ? null : dialogSkippingEvent(),
      choices: { swapHeldItemId: step.swapHeldItemId, swapDrawItemId: step.swapDrawItemId, ...supplied },
      rollDamage: rollDamage === true,
    });
    if (!result || result.status === "cancelled") return serializeExecution(step, { ...result, status: "cancelled" }, extra());
    if (result.status === "needs-choice") return serializeExecution(step, result, extra());
    await applyResult(panel, step, result, null);
    return serializeExecution(step, result, extra());
  }

  // A retried call with the same requestId gets the first call's result instead of a second run.
  function runNextStep(options = {}) {
    const requestId = options?.requestId ? String(options.requestId) : null;
    if (requestId && requests.has(requestId)) return requests.get(requestId);
    const run = serial(() => runPendingStep(options));
    if (requestId) {
      requests.set(requestId, run);
      run.catch(() => requests.delete(requestId));
      while (requests.size > REQUEST_MEMORY) requests.delete(requests.keys().next().value);
    }
    return run;
  }

  function undoLastStep({ combatantId } = {}) {
    return serial(async () => {
      const { panel } = await panelOf(combatantId);
      const steps = panel._readActiveDraftPlan()?.steps ?? [];
      const last = steps.findLast((step) => step?.execution?.status === "done");
      if (!last) return { status: "no-executed-step", instanceId: null, warnings: [], remainingActions: remainingActions(panel) };
      const result = await revert(panel, last.instanceId);
      return {
        status: result ? "reverted" : "failed",
        instanceId: last.instanceId,
        // What Combater could not undo by itself (a spent slot, a summoned creature).
        warnings: (result?.warnings ?? []).map(String),
        remainingActions: remainingActions(panel),
      };
    });
  }

  // Ends the turn as the panel's End turn button does (Combater's own turn bookkeeping included).
  function endTurn({ combatantId } = {}) {
    return serial(async () => {
      requireGM();
      const combatant = findCombatant(combatantId);
      const combat = combatant.combat ?? combatant.parent ?? globalThis.game?.combat ?? null;
      const shape = (status, extra = {}) => ({
        status, combatantId: combatant.id, round: combat?.round ?? null, nextCombatantId: combat?.combatant?.id ?? null, ...extra,
      });
      if (!combat?.started || combat.combatant?.id !== combatant.id) {
        return shape("not-current", { reason: "It is not this creature's turn." });
      }
      try {
        await turnControl({ ...identity(combat), action: "end" });
      } catch (error) {
        return shape("failed", { reason: String(error?.message ?? error) });
      }
      // The window that showed the creature moves on with the turn (it follows the token the API
      // selected, so it would stay on the creature whose turn just ended).
      try {
        await afterTurnEnd?.(combatant.id, combat);
      } catch (error) {
        globalThis.console?.warn?.("pf2e-combater | The panel could not follow the turn", error);
      }
      return shape("ended");
    });
  }

  // ---- What the planner plans by (issue #22). The GM decides what a creature wants; the planner
  // still picks every move. Setters re-plan at once and return the new value.

  // Plans again from scratch: a pinned plan was picked under the old settings.
  const replan = (panel, source) => (panel._planSetupChanged ? panel._planSetupChanged(source) : panel.refresh(source));

  async function tacticOptions({ combatantId } = {}) {
    const { panel } = await panelOf(combatantId);
    return planSetupOptions(panel._context, panel._candidates);
  }

  async function getTactic({ combatantId } = {}) {
    const { panel } = await panelOf(combatantId);
    return tacticShape(panel._context);
  }

  async function changeTactic(combatantId, write) {
    const { panel, combatant } = await panelOf(combatantId);
    await write(panel._context);
    await replan(panel, "tactic-update");
    const tactic = tacticShape(panel._context);
    globalThis.Hooks?.callAll?.(TACTIC_CHANGED_HOOK, combatant.id, tactic);
    return tactic;
  }

  function setTactic({ combatantId, tactic, scope = "token" } = {}) {
    return serial(() => changeTactic(combatantId, async (context) => {
      const { document, flag } = tacticTarget(context, tacticScope(scope));
      await document.setFlag(MODULE_ID, flag, mergedTactic(context, scope, tactic));
    }));
  }

  function resetTactic({ combatantId, scope = "token" } = {}) {
    return serial(() => changeTactic(combatantId, async (context) => {
      const { document, flag } = tacticTarget(context, tacticScope(scope));
      await document.unsetFlag(MODULE_ID, flag);
    }));
  }

  async function getResourceHorizon({ combatantId } = {}) {
    const { panel, combatant } = await panelOf(combatantId);
    // The creature's own horizon, or the panel's when it has none: what it plans by (issue #25).
    return effectiveResourceHorizon(combatant, panel.resourceHorizon);
  }

  // Kept on the combatant for this encounter; null goes back to the panel's own setting.
  function setResourceHorizon({ combatantId, mode } = {}) {
    return serial(async () => {
      requireGM();
      if (mode !== null && !RESOURCE_HORIZON_MODES.includes(mode)) fail(`mode must be conserve, normal or burst (or null), not "${mode}".`);
      const combatant = findCombatant(combatantId);
      const document = combatant.document ?? combatant;
      if (mode === null) await document.unsetFlag(MODULE_ID, RESOURCE_HORIZON_FLAG);
      else await document.setFlag(MODULE_ID, RESOURCE_HORIZON_FLAG, mode);
      const { panel } = await panelOf(combatant.id);
      await replan(panel, "resource-horizon");
      return effectiveResourceHorizon(combatant, panel.resourceHorizon);
    });
  }

  async function getTurnIntent({ combatantId } = {}) {
    const { panel } = await panelOf(combatantId);
    return turnIntentShape(panel._turnIntent);
  }

  function setTurnIntent({ combatantId, intent } = {}) {
    return serial(async () => {
      const { panel } = await panelOf(combatantId);
      await panel._setTurnIntent(mergedTurnIntent(panel._context, panel._candidates, panel._turnIntent, intent));
      return turnIntentShape(panel._turnIntent);
    });
  }

  // Encounter odds for a combat (default: the active one). Read-only; see API.md.
  async function simulateEncounter({ combatId, runs, seed } = {}) {
    requireGM();
    if (!isPf2eFamily()) fail("encounter odds read PF2e and SF2e creatures only.");
    const game = globalThis.game;
    const combat = combatId ? game?.combats?.get?.(combatId) : game?.combat;
    if (!combat) fail("no combat to simulate.");
    return encounterOdds(combat, { runs, seed });
  }

  return Object.freeze({
    apiVersion: API_VERSION, simulateEncounter, suggestPlans, getDraft, setDraft, runNextStep, undoLastStep, endTurn,
    tacticOptions, getTactic, setTactic, resetTactic, getResourceHorizon, setResourceHorizon, getTurnIntent, setTurnIntent,
  });
}
