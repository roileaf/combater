import { isDnd5e } from "../system.js";
import { componentEnabled, intelAccessAllowed, playerAccessAllowed, trackerOnlyMode } from "../settings.js";
import { adjustTrackedActions, trackedActionContext } from "../state/action-tracker.js";
import { attacksThisTurn, delayedTurn, ownsTurn, readiedAction, turnIdentity } from "../state/turn-controls.js";
import { actionTrackerView } from "../ui/panel/action-tracker.js";
import { runTurnControl, sendTurnControl, turnControlsView } from "../ui/panel/turn-controls.js";
import { autoFillAllowed } from "../ui/panel/auto-fill-access.js";
import { gmPlayerPlanAccess } from "../ui/panel/context-workflow.js";
import { canUndoPanelDraftClear } from "../ui/panel/draft-workflow.js";
import { clearActionPreview } from "../ui/action/preview.js";
import { combatantNameIsHidden, tokenIntelView } from "../ui/combat-tracker-intel.js";
import { awaitRecallKnowledgeRuling, recallKnowledgeBlockedText, startRecallKnowledge } from "../ui/recall-knowledge-flow.js";
import { beginUntracked } from "../state/untracked-uses.js";
import { adjustGuarderReaction, guarderReactionPool } from "../integrations/guarder.js";
import { isNpcIntelTarget } from "../rules/intel-ledger.js";
import { recallKnowledgeAttemptState } from "../rules/recall-knowledge.js";
import { fallenSteps } from "./fallen-step.js";
import { tacticPersonalityView } from "../rules/tactic-personality.js";
import { t } from "../i18n.js";
import { buildCandidates } from "../engine/candidates.js";
import { readCombatContext } from "../state/combat-context.js";
import { readDraftPlan, readSharedDraftPlan, shouldDisplaySharedDraft } from "../state/draft-plans.js";
import { reactionPrompts, skipReactionPrompt, useReactionPrompt } from "./reactions.js";
import { plannableOptions, serializeIntel, serializePlanDetails, serializePlanSteps, serializeVerdicts } from "./hud.js";

// Turn state for other HUDs (API.md, "Turn state"): the count Combater's own tracker shows, so a
// second display never keeps a count of its own. Unlike the planning calls this is open to players,
// for creatures they own.
export const TURN_STATE_HOOK = "pf2e-combater.turnStateChanged";
const PANEL_ID = "pf2e-combater-panel";

function ownedCombatant(combatantId) {
  const combat = globalThis.game?.combat;
  const combatant = combat?.started ? combat.combatants?.get?.(combatantId) : null;
  return combatant?.actor && ownsTurn(combatant) ? combatant : null;
}

function trackedFor(combatant) {
  const combat = globalThis.game.combat;
  return trackedActionContext({ combat, combatant, actor: { document: combatant.actor }, token: combatant.token ?? null }, { combat });
}

// Plain JSON, or null when Combater is not tracking this creature for this user.
function state(combatantId) {
  if (isDnd5e() || !componentEnabled("tracker") || !playerAccessAllowed()) return null;
  const combatant = ownedCombatant(combatantId);
  const tracked = combatant ? trackedFor(combatant) : null;
  if (!tracked?.actionTracker) return null;
  const view = actionTrackerView(tracked);
  const { forecast = false, turnKey = null, pool, included = 0, covers = null } = tracked.actionTracker;
  return {
    combatantId: combatant.id,
    ownTurn: !forecast,
    turnKey,
    total: pool.totalActions,
    spent: tracked.actionsSpent?.total ?? 0,
    // Actions not spent because they were part of another, and what the latest one still includes.
    included,
    covers: covers && { id: covers.id, worth: covers.worth, left: { ...covers.left } },
    attacks: forecast ? 0 : attacksThisTurn(globalThis.game.combat),
    reaction: view.reaction ? { used: view.reaction.used, blocked: view.reaction.blocked, label: view.reaction.label, guardian: Boolean(view.reaction.guarder), extras: (view.reaction.extras ?? []).map(({ id, name, left, total }) => ({ id, name, left, total })) } : null,
    // Whether clicking the glyphs may change them, as in the panel.
    canAdjust: view.glyphControls === true,
  };
}

// Spend (positive) or give back (negative) actions on the running turn.
async function spend(combatantId, amount) {
  const combatant = ownedCombatant(combatantId);
  const tracked = combatant ? trackedFor(combatant) : null;
  const delta = Math.trunc(Number(amount)) || 0;
  if (!tracked?.actionTracker?.turnKey || !delta) return false;
  await adjustTrackedActions(tracked, "normal", delta);
  return true;
}

async function setReaction(combatantId, used) {
  const combatant = ownedCombatant(combatantId);
  if (!combatant) return false;
  // PF2e Guarder counts a guardian's reactions, and state() reads them there: one at a time.
  if (guarderReactionPool(combatant.actor)) return (await adjustGuarderReaction(combatant.actor, used === true ? 1 : -1)) !== false;
  await sendTurnControl({ ...turnIdentity(globalThis.game.combat), action: "reaction", reactionId: combatantId, used: used === true });
  return true;
}

// What the open Combater window shows for this creature, so another HUD can leave it out.
function shown(combatantId) {
  const panel = globalThis.foundry?.applications?.instances?.get?.(PANEL_ID);
  const element = panel?.rendered && panel._context?.combatant?.id === combatantId ? panel.element : null;
  const visible = (selector) => Array.from(element?.querySelectorAll?.(selector) ?? []).some((node) => node.getClientRects().length > 0);
  return {
    actions: visible(".combater-tracker-pips"),
    reaction: visible(".combater-tracker-reaction"),
    endTurn: visible("[data-turn-control=\"end\"]"),
    plan: visible(".combater-minimal-plan") || visible("[data-execute-draft-step]"),
    turnMenu: visible("[data-turn-menu-toggle]"),
    autoFill: visible("[data-auto-fill], [data-empty-auto-fill]"),
  };
}

// The creature this user may plan for, unless planning is off for them: on its running turn, or ahead of
// it for the actions it will have then, as in Combater's own window.
function plannedCombatant(combatantId) {
  if (isDnd5e() || !playerAccessAllowed() || trackerOnlyMode()) return null;
  return ownedCombatant(combatantId);
}

const isRunningTurn = (combatant) => Boolean(combatant) && globalThis.game.combat?.combatant?.id === combatant.id;

// Whether each action works from where the creature stands. Reads the whole battlefield (about 30 ms):
// call it after changes settle, not on every render.
function verdicts(combatantId) {
  const combatant = plannedCombatant(combatantId);
  // Whether an action works from here only matters on the running turn.
  if (!isRunningTurn(combatant)) return null;
  const context = combatant ? trackedActionContext(readCombatContext("api", { combatant, exact: true })) : null;
  return context ? serializeVerdicts(buildCandidates(context), context) : null;
}

// The draft the panel would show: the user's own, or for a GM the one a player shares.
function activeDraft(combatant) {
  const context = { combat: globalThis.game.combat, combatant, actor: { document: combatant.actor } };
  const draft = readDraftPlan(context);
  if (globalThis.game.user?.isGM !== true) return draft;
  const shared = readSharedDraftPlan(context);
  return gmPlayerPlanAccess(combatant.actor).viewing || shouldDisplaySharedDraft(draft, shared) ? shared : draft;
}

function plan(combatantId) {
  const combatant = plannedCombatant(combatantId);
  return combatant ? serializePlanSteps(activeDraft(combatant)) : null;
}

// Which planning buttons the panel would offer this user now. A player's plan is theirs: the GM only
// edits it while no owner is connected.
function planAccess(combatantId) {
  const combatant = plannedCombatant(combatantId);
  if (!combatant) return null;
  const access = gmPlayerPlanAccess(combatant.actor);
  if (access.viewing && !access.editable) return null;
  const draft = activeDraft(combatant);
  const planned = serializePlanSteps(draft).some((step) => step.status === "pending");
  const autoFill = autoFillAllowed(trackedFor(combatant), undefined, draft);
  return { autoFill, next: autoFill && planned, clear: planned, ownTurn: isRunningTurn(combatant), draft };
}

// Delay and Ready as the panel's turn menu offers them.
function controls(combatantId) {
  if (isDnd5e() || !playerAccessAllowed()) return null;
  const combatant = ownedCombatant(combatantId);
  const combat = globalThis.game?.combat;
  if (!combatant || combat.combatant?.id !== combatant.id) return null;
  const view = turnControlsView({ combat, combatant }, combat);
  if (!view.controlsCurrent) return null;
  return {
    delay: { enabled: view.canDelay === true, label: view.delayLabel, hint: view.delayDetail ?? "" },
    ready: { enabled: view.canReady === true, label: view.readyLabel, hint: view.readyDetail ?? "" },
  };
}

// A delaying creature (Delay, Player Core): what it waits for, and Jump in, which brings it back when the
// current turn ends. Null while it isn't delaying, or when its owner can't bring it back from here.
function waiting(combatantId) {
  if (isDnd5e() || !playerAccessAllowed()) return null;
  const combatant = ownedCombatant(combatantId);
  const combat = globalThis.game?.combat;
  if (!combatant || !delayedTurn(combatant)) return null;
  const view = turnControlsView({ combat, combatant }, combat);
  if (!view.waitingLabel) return null;
  return {
    label: view.waitingLabel, hint: view.waitingHint ?? "",
    rejoin: view.rejoin ? { label: view.rejoin.label, hint: view.rejoin.tooltip ?? "" } : null,
  };
}

// The readied action or prepared Aid this creature still holds, or null. Its owner's (and the GM's) to see.
function readied(combatantId) {
  if (isDnd5e() || !playerAccessAllowed()) return null;
  const combatant = ownedCombatant(combatantId);
  const ready = readiedAction(combatant);
  if (!ready) return null;
  const aid = ready.aid ? { allyUuid: ready.aid.allyUuid || null, allyName: ready.aid.allyName || "" } : null;
  return { label: ready.label, strike: ready.strike ?? null, mapIndex: ready.mapIndex ?? 0, round: ready.round ?? null, aid };
}

function intel(token) {
  if (isDnd5e()) return null;
  return serializeIntel(tokenIntelView(token));
}

// Opens Combater's read-only Intel window on what this user knows about a token's creature, as the
// brain on the combat tracker does. False when nothing about it has been revealed to them.
async function showIntel(token) {
  if (isDnd5e() || !tokenIntelView(token)) return false;
  const { openIntelWindow } = await import("../ui/intel-window.js");
  await openIntelWindow(tokenIntelView(token), { mode: "view", viewProvider: () => tokenIntelView(token) });
  return true;
}

// Whether this user can open the Intel editor for an actor: the GM, for an NPC, with Intel switched on.
function canEditIntel(actor) {
  return globalThis.game?.user?.isGM === true && !isDnd5e() && intelAccessAllowed() && Boolean(actor) && isNpcIntelTarget({ actor });
}

// Opens the GM's Intel editor for an actor, as the brain on the combat tracker does. False when it can't.
async function editIntel(actor) {
  if (!canEditIntel(actor)) return false;
  const { openRecallKnowledgeIntelWindow } = await import("../ui/recall-knowledge.js");
  return openRecallKnowledgeIntelWindow(actor, { preselectIdentity: false });
}

function loadedDocument(uuid, documentName) {
  try {
    const document = globalThis.fromUuidSync?.(uuid);
    return document?.documentName === documentName ? document : null;
  } catch (_error) {
    return null; // Inside a compendium: not readable without loading it.
  }
}

// Who would recall knowledge about what, or null when this user is not offered it.
function recallPair(actorUuid, tokenUuid) {
  if (isDnd5e() || !intelAccessAllowed()) return null;
  const actor = loadedDocument(actorUuid, "Actor");
  const token = loadedDocument(tokenUuid, "Token");
  return actor && ownsTurn({ actor }) && isNpcIntelTarget(token) ? { actor, token } : null;
}

// Whether Combater would run Recall Knowledge for this pair, in or out of combat. Cheap: reads only
// the actor's own record of attempts.
function recallOffer(actorUuid, tokenUuid) {
  const pair = recallPair(actorUuid, tokenUuid);
  if (!pair) return null;
  const { attempts, blocked } = recallKnowledgeAttemptState(pair.actor, pair.token.actor);
  return { blocked, attempts, hint: blocked ? recallKnowledgeBlockedText() : "" };
}

function recallFailed(error) {
  globalThis.console?.error?.("pf2e-combater | Recall Knowledge failed", error);
  globalThis.ui?.notifications?.error?.(t("Notify.ExecuteFailed", "Could not execute the step; see the console."));
}

// A step's tools, by the names the panel's own buttons use.
const STEP_TOOLS = {
  "open-draft-step": (panel, id) => panel._openDraftStep(id),
  "choose-summon": (panel, id) => panel._chooseSummon(id),
  "choose-target": (panel, id, event, quick) => panel._chooseTarget(id, { useBestTarget: event?.shiftKey === true, runAfter: quick, event }),
  "choose-area": (panel, id) => panel._chooseArea(id),
  "choose-recommended-area": (panel, id, event) => panel._chooseRecommendedArea(id, event?.shiftKey ? -1 : 1),
  "remove-area": (panel, id) => panel._removeAreaTemplate(id),
  "choose-swap-items": (panel, id) => panel._chooseSwapItems(id),
  "choose-destination": (panel, id) => panel._chooseDestination(id),
  "cycle-destination": (panel, id, event) => panel._cycleStepDestination(id, event?.shiftKey ? -1 : 1),
  "cycle-map": (panel, id) => panel._cycleStepMap(id),
  "cycle-movement": (panel, id) => panel._cycleStepMovement(id),
  "cycle-route": (panel, id) => panel._cycleStepRoute(id),
  "cycle-weapon": (panel, id) => panel._cycleStepWeapon(id),
  "cycle-amp": (panel, id) => panel._cycleStepAmp(id),
  "execute-draft-step": (panel, id, event) => panel._executeDraftStep(id, event),
  "revert-step": (panel, id) => panel._revertDraftStep(id),
  "duplicate-draft-step": (panel, id) => panel._duplicateDraftStep(id),
  "remove-draft-step": (panel, id) => panel._removeDraftStep(id),
};

const SETUP_TOOLS = {
  intent: (panel) => panel._configureTurnIntent(),
  loadout: (panel) => panel._openLoadoutAdvisor(),
  horizon: (panel) => panel._cycleResourceHorizon(),
  clock: (panel) => panel._openEffectClock(),
  intel: (panel) => panel._configureIntelLedger(),
  tactic: (panel) => panel._configureTacticPersonality(),
};

// The step tools that run a step or undo one already run.
const RUNS_STEP = new Set(["execute-draft-step", "revert-step"]);

// Ahead of its turn a click on a step only makes a choice it still needs, so a step that would run says it waits.
function aheadDetails(details) {
  if (!details?.steps) return details;
  const waits = t("Panel.AheadRunsOnTurn", "Planned ahead: it runs on this creature's turn.");
  const more = t("Panel.QuickMore", "Right-click for options.");
  const steps = Object.fromEntries(Object.entries(details.steps).map(([id, step]) => [id,
    RUNS_STEP.has(step.click) || step.click === "choose-target" ? { ...step, tooltip: [step.title && `${step.title}.`, waits, more].filter(Boolean).join(" ") } : step]));
  return { ...details, steps };
}

const picking = (panel) => Boolean(panel?._destinationPicker || panel?._areaPicker);

// `openPanel(combatant)` opens Combater's window on a creature, `currentPanel()` is the open one and
// `createPanel(combatant, options)` makes one without a window.
export function createTurnApi({ openPanel = null, currentPanel = () => null, createPanel = null } = {}) {
  let busy = false;
  const once = async (task) => {
    if (busy) return false;
    busy = true;
    try {
      return await task();
    } finally {
      busy = false;
      globalThis.Hooks?.callAll?.(TURN_STATE_HOOK);
    }
  };
  // Kept for the turn, so "next plan" goes on from the last one shown and a clear can be undone.
  let spare = null;
  const changed = () => globalThis.Hooks?.callAll?.(TURN_STATE_HOOK);
  const spareKey = (combatant) => [globalThis.game.combat.id, globalThis.game.combat.round, globalThis.game.combat.turn, combatant.id].join(":");
  const retire = () => {
    spare?.panel.dispose?.();
    spare = null;
  };
  // Combater's own window takes over from the one without a window; so does the next turn.
  globalThis.Hooks?.on?.("renderCombaterPanel", (panel) => {
    if (spare && panel?._context?.combatant?.id === spare.id) retire();
  });
  globalThis.Hooks?.on?.("updateCombat", (combat, changed = {}) => {
    if (spare && (!combat?.started || "turn" in changed || "round" in changed)) retire();
  });
  globalThis.Hooks?.on?.("deleteCombat", retire);
  // The panel as it stands, without computing anything.
  const readyPanel = (combatant) => {
    const open = currentPanel();
    if (open?._context?.combatant?.id === combatant.id) return open;
    return spare?.key === spareKey(combatant) && spare.panel._context ? spare.panel : null;
  };
  // `keepPlans` reuses the plans already worked out, for questions about the plan; anything that acts
  // on the turn plans it again.
  const panelFor = async (combatant, { keepPlans = false } = {}) => {
    const open = currentPanel();
    if (open?._context?.combatant?.id === combatant.id) return open;
    const key = spareKey(combatant);
    if (spare?.key !== key) {
      retire();
      spare = { key, id: combatant.id, panel: createPanel(combatant, { onChange: changed }) };
    }
    const { panel } = spare;
    if (keepPlans && panel.refreshKeepingPlans) await panel.refreshKeepingPlans("api");
    else await panel.refresh("api");
    return panel;
  };
  const viewOf = (panel) => panel._headlessView ?? panel._viewContext(panel._context);

  // The planning buttons offered now.
  function planTools(combatantId) {
    const access = planAccess(combatantId);
    if (!access) return null;
    const { draft, ...tools } = access;
    const panel = readyPanel(plannedCombatant(combatantId));
    return { ...tools, undoClear: canUndoPanelDraftClear(panel, draft) };
  }

  // The creature's tactic ("Boss"), which Auto-fill plans by, or null. Without a plan yet it reads the whole
  // battlefield (about 30 ms): ask after changes settle. `planSetup(id, "tactic")` changes it.
  function tactic(combatantId) {
    if (!planAccess(combatantId)?.autoFill) return null;
    const combatant = plannedCombatant(combatantId);
    const context = readyPanel(combatant)?._context ?? readCombatContext("api", { combatant, exact: true });
    const view = context ? tacticPersonalityView(context) : null;
    return view?.visible ? { label: view.shortLabel, tooltip: view.tooltip } : null;
  }

  // What each step offers, which plan of how many this is, and the plan setup. Reuses the plans already
  // worked out (about 40 ms; the first ask plans the turn, about 130 ms): ask after changes settle.
  async function planDetails(combatantId) {
    const combatant = plannedCombatant(combatantId);
    if (!combatant) return null;
    const details = serializePlanDetails(viewOf(await panelFor(combatant, { keepPlans: true })));
    return isRunningTurn(combatant) ? details : aheadDetails(details);
  }

  // The step's target, path, area or range on the canvas, as hovering it in the panel; null clears it.
  let hovered = null;
  async function previewStep(combatantId, instanceId = null) {
    hovered = instanceId;
    if (picking(currentPanel()) || picking(spare?.panel)) return false;
    if (!instanceId) {
      clearActionPreview();
      return true;
    }
    const combatant = plannedCombatant(combatantId);
    if (!combatant) return false;
    const ready = readyPanel(combatant);
    const panel = ready?._findDraftStep(instanceId) ? ready : await panelFor(combatant, { keepPlans: true });
    if (hovered !== instanceId) return false;
    panel._showDraftActionPreview({ dataset: { previewDraftStep: instanceId } });
    return true;
  }

  function useTool(combatantId, instanceId, tool, event, quick) {
    const combatant = plannedCombatant(combatantId);
    if (!combatant) return Promise.resolve(false);
    return once(async () => {
      const panel = await panelFor(combatant);
      if (!panel._findDraftStep(instanceId)) return false;
      let name = tool;
      const ahead = !isRunningTurn(combatant);
      if (quick) {
        const details = serializePlanDetails(viewOf(panel))?.steps ?? {};
        const step = details[instanceId];
        const fallen = step?.blocked && !ahead ? fallenSteps(panel._builder?.draft?.steps ?? [], (id) => Boolean(details[id]?.blocked)) : [];
        if (fallen.includes(instanceId)) {
          await panel._removeDraftSteps(fallen);
          globalThis.ui?.notifications?.info?.(t("Panel.TargetFell", "The target is down: what was planned for it is off the plan. Auto-fill plans the actions you have left."));
          return true;
        }
        if (!step || step.blocked) {
          // Never a click that does nothing: say why it can't run.
          globalThis.ui?.notifications?.warn?.(step?.tooltip || t("Panel.QuickStale", "Remove it, or Auto-fill again."));
          return false;
        }
        name = step.click;
      }
      if (!Object.hasOwn(STEP_TOOLS, name)) return false;
      // Ahead of its turn a step can be set up (its target, area or destination), never run or undone.
      if (ahead && RUNS_STEP.has(name)) {
        globalThis.ui?.notifications?.info?.(t("Panel.AheadRunsOnTurn", "Planned ahead: it runs on this creature's turn."));
        return false;
      }
      hovered = null;
      await STEP_TOOLS[name](panel, instanceId, event, quick && !ahead);
      return true;
    });
  }

  // What a click on the step does in Combater's bar: makes the choice it still needs (target, area,
  // destination) on the canvas, runs it, or undoes it once done.
  const runStep = (combatantId, instanceId, event = null) => useTool(combatantId, instanceId, null, event, true);
  // One of the tools `planDetails` lists for the step.
  const stepTool = (combatantId, instanceId, tool, event = null) => useTool(combatantId, instanceId, tool, event, false);

  // Swaps a step with another one.
  function moveStep(combatantId, instanceId, otherId) {
    const combatant = plannedCombatant(combatantId);
    if (!combatant) return Promise.resolve(false);
    return once(async () => {
      await (await panelFor(combatant))._reorderDraftStep(instanceId, otherId);
      return true;
    });
  }

  // What can be planned from a button: `{ kind, itemId, slug, altUsage, rank }` as in `verdicts`, or kind
  // "weapon" with slug "draw", "sheathe" or "release".
  async function addOptions(combatantId, button) {
    if (!planAccess(combatantId)) return [];
    const panel = await panelFor(plannedCombatant(combatantId));
    return plannableOptions(Object.values(panel._builder?.tabs ?? {}).flatMap((tab) => tab.all ?? []), button);
  }

  // Adds one of them at the end of the plan, without running it. A move asks for its destination at once.
  function addStep(combatantId, optionId) {
    if (!planAccess(combatantId)) return Promise.resolve(false);
    return once(async () => {
      await (await panelFor(plannedCombatant(combatantId)))._addAction(optionId, { runNow: false });
      return true;
    });
  }

  // Opens one of the plan setup windows, or "window" (Combater's own).
  async function planSetup(combatantId, id) {
    const combatant = plannedCombatant(combatantId);
    if (!combatant) return false;
    if (id === "window") return Boolean(await openPanel(combatant));
    const panel = await panelFor(combatant);
    if (!Object.hasOwn(SETUP_TOOLS, id)) return false;
    await SETUP_TOOLS[id](panel);
    return true;
  }

  // Fills the plan as the Auto-fill button does: around steps planned by hand, or the whole turn with
  // `full`. `cycle` 1 or -1 takes the next or previous plan instead.
  function autoFill(combatantId, { cycle = 0, full = false } = {}) {
    if (!planTools(combatantId)?.autoFill) return Promise.resolve(false);
    return once(async () => {
      const panel = await panelFor(plannedCombatant(combatantId));
      if (cycle) await panel._cycleAutoFillDraft(cycle < 0 ? -1 : 1);
      else await panel._autoFillDraft({ forceFull: full === true });
      return true;
    });
  }

  // Removes the steps not done yet.
  function clearPlan(combatantId) {
    if (!planTools(combatantId)?.clear) return Promise.resolve(false);
    return once(async () => {
      await (await panelFor(plannedCombatant(combatantId)))._clearDraft();
      return true;
    });
  }

  // Puts back what the last clear removed.
  function undoClear(combatantId) {
    if (!planTools(combatantId)?.undoClear) return Promise.resolve(false);
    return once(async () => {
      await (await panelFor(plannedCombatant(combatantId)))._undoDraftClear();
      return true;
    });
  }

  // "delay" or "ready", with Combater's own dialogs. Shift with Delay asks whom to return after.
  function control(combatantId, action, event = null) {
    const offer = controls(combatantId)?.[action];
    if (!offer?.enabled) return Promise.resolve(false);
    return once(async () => {
      try {
        await runTurnControl(await panelFor(ownedCombatant(combatantId)), { action }, event ?? {});
        return true;
      } catch (error) {
        globalThis.ui?.notifications?.warn?.(error.message);
        return false;
      }
    });
  }

  // Jump in: the delaying creature takes its turn when the current one ends. False when it can't now.
  function rejoin(combatantId) {
    if (!waiting(combatantId)?.rejoin) return Promise.resolve(false);
    return once(async () => {
      try {
        await sendTurnControl({ ...turnIdentity(globalThis.game.combat), action: "rejoin", delayedId: combatantId });
        return true;
      } catch (error) {
        globalThis.ui?.notifications?.warn?.(error.message);
        return false;
      }
    });
  }

  // Uses the readied action as the creature's reaction, as Use in the panel does. False when nothing came of it.
  function useReadied(combatantId, event = null) {
    if (!readied(combatantId)) return Promise.resolve(false);
    return runReadied(combatantId, "ready-use", event);
  }

  // Lets the readied action or prepared Aid go. No reaction is spent.
  function clearReadied(combatantId) {
    if (!readied(combatantId)) return Promise.resolve(false);
    return runReadied(combatantId, "ready-clear");
  }

  function runReadied(combatantId, action, event = null) {
    return once(async () => {
      try {
        await runTurnControl(await panelFor(ownedCombatant(combatantId)), { action, readiedId: combatantId }, event ?? {});
        return !readied(combatantId);
      } catch (error) {
        globalThis.ui?.notifications?.warn?.(error.message);
        return false;
      }
    });
  }

  // Leaves an Aid reaction waiting for that ally, as Prepare to Aid does. The action is the caller's to spend.
  async function prepareAid(combatantId, { allyUuid = "", allyName = "" } = {}) {
    if (isDnd5e() || !playerAccessAllowed() || !ownedCombatant(combatantId)) return false;
    try {
      await sendTurnControl({ ...turnIdentity(globalThis.game.combat), action: "prepare-aid", readiedId: combatantId, allyUuid, allyName });
      return true;
    } catch (error) {
      globalThis.ui?.notifications?.warn?.(error.message);
      return false;
    }
  }

  // Asks the question and posts the secret roll. True once it is posted: the GM rules in the background,
  // and the action is the caller's to spend. False when nothing was rolled.
  let recalling = false;
  async function recall(actorUuid, tokenUuid) {
    const pair = recallPair(actorUuid, tokenUuid);
    if (!pair || recalling) return false;
    recalling = true;
    try {
      const { actor, token } = pair;
      const targetName = combatantNameIsHidden({ token }) ? "" : token.name;
      const started = await startRecallKnowledge({ actor, token, targetName });
      if (!started) return false;
      const { rollResult, payload } = started;
      if (rollResult.status !== "done" || !rollResult.messageId) {
        globalThis.ui?.notifications?.warn?.(rollResult.error
          ?? t("RecallKnowledge.NativeUnavailable", "Foundry Recall Knowledge roll is unavailable."));
        return false;
      }
      awaitRecallKnowledgeRuling(payload).catch(recallFailed).finally(changed);
      return true;
    } catch (error) {
      recallFailed(error);
      return false;
    } finally {
      recalling = false;
    }
  }

  // Runs `use` (another module's own use of an action) without Combater counting it: the chat cards the
  // creature posts meanwhile spend no action and no reaction. Returns what `use` returns.
  async function untracked(combatantId, use) {
    const combatant = ownedCombatant(combatantId);
    const end = combatant ? beginUntracked({ actorId: combatant.actor?.id ?? combatant.actorId, tokenId: combatant.tokenId ?? combatant.token?.id ?? null }) : () => {};
    try {
      return await use();
    } finally {
      end();
      changed();
    }
  }

  return Object.freeze({ hook: TURN_STATE_HOOK, state, spend, untracked, setReaction, shown, verdicts, plan, planDetails, planTools, tactic, planSetup, addOptions, addStep, autoFill, clearPlan, undoClear, runStep, stepTool, moveStep, previewStep, controls, control, waiting, rejoin, readied, useReadied, clearReadied, prepareAid, reactionPrompts, useReactionPrompt, skipReactionPrompt, intel, showIntel, canEditIntel, editIntel, recallOffer, recall });
}
