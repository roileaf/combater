// What the planner plans by, for the scripting API (issue #22): the creature's tactic, its resource
// horizon and its turn intent. Reads and validates only; the API writes through the panel and the
// same flags the tactic window uses. Every value returned is plain JSON.
import { MODULE_ID } from "../constants.js";
import { t } from "../i18n.js";
import { actionKey } from "../engine/planner/rules.js";
import { normalizeTurnIntent } from "../engine/planner/turn-intent.js";
import { contextTargets } from "../engine/target-pool.js";
import { RESOURCE_HORIZON_MODES, resourceHorizonDescription, resourceHorizonView } from "../rules/resource-horizon.js";
import {
  TACTIC_ACTION_SLIDERS,
  TACTIC_PERSONALITY_FLAG,
  TACTIC_PERSONALITY_OVERRIDE_FLAG,
  TACTIC_TARGET_SLIDERS,
  TACTIC_TEMPERAMENTS,
  normalizeTactic,
  resolveTacticPersonality,
  tacticIsNpc,
  tacticPersonalityView,
  tacticRoleOptions,
} from "../rules/tactic-personality.js";
import { tacticRoleMeta, tacticTemperamentMeta } from "../ui/tactic-meta.js";

export const TACTIC_CHANGED_HOOK = "pf2e-combater.tacticChanged";
export const TACTIC_SCOPES = Object.freeze(["token", "actor"]);
const TACTIC_FIELDS = new Set(["role", "temperament", "customEnabled", "custom"]);
const INTENT_FLAGS = ["noSpellSlots", "stayRanged", "endInCover", "preserveFinalAction"];
const INTENT_FIELDS = new Set(["lockedTargetIds", "requiredActionKey", ...INTENT_FLAGS, "decisionLocks"]);
const INTENT_LOCKS = ["lockedTargetIds", "noSpellSlots", "stayRanged", "endInCover", "preserveFinalAction"];

function fail(message) {
  throw new Error(`Combater API: ${message}`);
}

function plainObject(value, what) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${what} must be an object.`);
  return value;
}

function knownKeys(value, known, what) {
  for (const key of Object.keys(value)) if (!known.has(key)) fail(`unknown ${what} "${key}".`);
}

function boolean(value, what) {
  if (typeof value !== "boolean") fail(`${what} must be true or false.`);
  return value;
}

const sliderShape = ({ id, label, min, max }) => ({ id, label, min, max });

// ---- Tactic ----------------------------------------------------------------------------------

function sliderBlock(source, sliders) {
  return Object.fromEntries(sliders.map(({ id }) => [id, Number(source?.[id]) || 0]));
}

function customShape(custom) {
  return custom ? { action: sliderBlock(custom.action, TACTIC_ACTION_SLIDERS), target: sliderBlock(custom.target, TACTIC_TARGET_SLIDERS) } : null;
}

// What the tactic window shows. `role`/`temperament` are what is set ("auto" reads the creature);
// the effective ones are what Auto-fill plans by.
export function tacticShape(context) {
  const tactic = resolveTacticPersonality(context);
  const view = tacticPersonalityView(context);
  return {
    label: String(view.label ?? ""),
    shortLabel: String(view.shortLabel ?? ""),
    role: tactic.role,
    temperament: tactic.temperament,
    effectiveRole: tactic.effectiveRole ?? tactic.role,
    effectiveTemperament: tactic.effectiveTemperament ?? tactic.temperament,
    inferredRole: tactic.inferredRole ?? "auto",
    inferredTemperament: tactic.inferredTemperament ?? "auto",
    customEnabled: tactic.customEnabled === true,
    custom: customShape(tactic.custom),
    source: tactic.source ?? "default",
  };
}

function tacticOptionList(entries, meta) {
  return entries.map(({ id, label }) => ({ id, label, description: meta[id]?.hint ?? "" }));
}

export function tacticScope(scope = "token") {
  if (!TACTIC_SCOPES.includes(scope)) fail(`scope must be "token" or "actor", not "${scope}".`);
  return scope;
}

// The document that holds a scope's tactic, and the flag it is kept under.
export function tacticTarget(context, scope) {
  const document = scope === "actor"
    ? context?.actor?.document ?? context?.actor
    : context?.token?.document ?? context?.token;
  if (typeof document?.setFlag !== "function") fail(scope === "actor" ? "this creature has no actor to save a tactic on." : "this creature has no token to save a tactic on.");
  return { document, flag: scope === "actor" ? TACTIC_PERSONALITY_FLAG : TACTIC_PERSONALITY_OVERRIDE_FLAG };
}

function sliderPatch(current, patch, sliders, what) {
  const known = new Set(sliders.map((slider) => slider.id));
  const next = { ...sliderBlock(current, sliders) };
  for (const [id, value] of Object.entries(plainObject(patch, `custom.${what}`))) {
    if (!known.has(id)) fail(`unknown ${what} slider "${id}".`);
    if (!Number.isInteger(value) || value < -3 || value > 3) fail(`custom.${what}.${id} must be a whole number from -3 to 3.`);
    next[id] = value;
  }
  return next;
}

// The tactic to store at a scope: the given fields over what that scope has (or, when it has none,
// over the tactic in effect), checked as the tactic window checks them.
export function mergedTactic(context, scope, patch) {
  plainObject(patch, "tactic");
  knownKeys(patch, TACTIC_FIELDS, "tactic field");
  const npc = tacticIsNpc(context);
  const { document, flag } = tacticTarget(context, scope);
  const stored = document.getFlag?.(MODULE_ID, flag);
  const resolved = resolveTacticPersonality(context);
  const base = stored !== undefined && stored !== null && stored !== ""
    ? normalizeTactic(stored)
    : { role: resolved.role, temperament: resolved.temperament, customEnabled: resolved.customEnabled === true, custom: resolved.custom ?? null };
  const next = { ...base };
  if ("role" in patch) {
    const roles = tacticRoleOptions(context).map((role) => role.id);
    if (!roles.includes(patch.role)) fail(`unknown role "${patch.role}" for ${npc ? "an NPC" : "a character"}; one of ${roles.join(", ")}.`);
    next.role = patch.role;
  }
  const advanced = ["temperament", "custom"].some((key) => key in patch) || patch.customEnabled === true;
  if (advanced && !npc) fail("only NPCs have a temperament and fine-tuned priorities; a character's tactic is its role.");
  if ("temperament" in patch) {
    const temperaments = TACTIC_TEMPERAMENTS.map((entry) => entry.id);
    if (!temperaments.includes(patch.temperament)) fail(`unknown temperament "${patch.temperament}"; one of ${temperaments.join(", ")}.`);
    next.temperament = patch.temperament;
  }
  if ("customEnabled" in patch) next.customEnabled = boolean(patch.customEnabled, "customEnabled");
  if ("custom" in patch) {
    const custom = plainObject(patch.custom, "custom");
    knownKeys(custom, new Set(["action", "target"]), "custom group");
    next.custom = {
      action: "action" in custom ? sliderPatch(base.custom?.action, custom.action, TACTIC_ACTION_SLIDERS, "action") : sliderBlock(base.custom?.action, TACTIC_ACTION_SLIDERS),
      target: "target" in custom ? sliderPatch(base.custom?.target, custom.target, TACTIC_TARGET_SLIDERS, "target") : sliderBlock(base.custom?.target, TACTIC_TARGET_SLIDERS),
    };
  } else {
    next.custom = customShape(next.custom);
  }
  if (!npc) return { role: next.role, temperament: "auto", customEnabled: false, custom: null };
  return next;
}

// ---- Turn intent -----------------------------------------------------------------------------

function targetIds(target) {
  return [target?.id, target?.uuid, target?.token?.id, target?.token?.uuid].filter(Boolean).map(String);
}

function requiredActions(candidates) {
  const seen = new Set();
  return (Array.isArray(candidates) ? candidates : [])
    .map((candidate) => {
      const cost = Number(candidate?.actionCost ?? candidate?.cost);
      return {
        key: String(actionKey(candidate) ?? ""),
        label: String(candidate?.name ?? candidate?.label ?? candidate?.slug ?? ""),
        cost: Number.isFinite(cost) ? cost : (candidate?.actionCost ?? candidate?.cost ?? null),
      };
    })
    .filter((action) => action.key && !seen.has(action.key) && seen.add(action.key))
    .toSorted((left, right) => left.label.localeCompare(right.label));
}

export function turnIntentShape(value) {
  return normalizeTurnIntent(value);
}

// The intent with the given fields over the current one, checked against what the panel can plan:
// locked targets must be targets it sees and the required action one it offers.
export function mergedTurnIntent(context, candidates, current, patch) {
  plainObject(patch, "intent");
  knownKeys(patch, INTENT_FIELDS, "turn intent field");
  const next = normalizeTurnIntent(current);
  if ("lockedTargetIds" in patch) {
    if (!Array.isArray(patch.lockedTargetIds)) fail("lockedTargetIds must be an array of token ids.");
    const targets = contextTargets(context);
    for (const id of patch.lockedTargetIds) {
      if (!targets.some((target) => targetIds(target).includes(String(id)))) fail(`no target "${id}" for this creature; see tacticOptions().turnIntent.targets.`);
    }
    next.lockedTargetIds = patch.lockedTargetIds.map(String);
  }
  if ("requiredActionKey" in patch) {
    const key = patch.requiredActionKey === null ? "" : patch.requiredActionKey;
    if (typeof key !== "string") fail("requiredActionKey must be a string.");
    if (key && !requiredActions(candidates).some((action) => action.key === key)) fail(`no action "${key}" for this creature; see tacticOptions().turnIntent.actions.`);
    next.requiredActionKey = key;
  }
  for (const field of INTENT_FLAGS) if (field in patch) next[field] = boolean(patch[field], field);
  if ("decisionLocks" in patch) {
    const locks = plainObject(patch.decisionLocks, "decisionLocks");
    knownKeys(locks, new Set(INTENT_LOCKS), "decision lock");
    for (const [field, value] of Object.entries(locks)) next.decisionLocks[field] = boolean(value, `decisionLocks.${field}`);
  }
  return normalizeTurnIntent(next);
}

// ---- Options ---------------------------------------------------------------------------------

function intentFields() {
  return [
    { id: "lockedTargetIds", description: t("TurnIntent.FieldLockedTargets", "Token ids Auto-fill must aim at.") },
    { id: "requiredActionKey", description: t("TurnIntent.FieldRequiredAction", "An action every plan must include (a key from actions).") },
    { id: "noSpellSlots", description: t("TurnIntent.FieldNoSpellSlots", "Spend no ranked spell slots.") },
    { id: "stayRanged", description: t("TurnIntent.FieldStayRanged", "Attack only from range.") },
    { id: "endInCover", description: t("TurnIntent.FieldEndInCover", "Every plan moves, and its moves end in cover where they can.") },
    { id: "preserveFinalAction", description: t("TurnIntent.FieldPreserveFinal", "Plan one action fewer, keeping the last one free.") },
    { id: "decisionLocks", description: t("TurnIntent.FieldDecisionLocks", "Per field (all but requiredActionKey): true keeps it for the creature's later turns this encounter.") },
  ];
}

export function planSetupOptions(context, candidates) {
  const npc = tacticIsNpc(context);
  return {
    tactic: {
      roles: tacticOptionList(tacticRoleOptions(context), tacticRoleMeta()),
      temperaments: tacticOptionList(npc ? TACTIC_TEMPERAMENTS : TACTIC_TEMPERAMENTS.filter((entry) => entry.id === "auto"), tacticTemperamentMeta()),
      actionSliders: npc ? TACTIC_ACTION_SLIDERS.map(sliderShape) : [],
      targetSliders: npc ? TACTIC_TARGET_SLIDERS.map(sliderShape) : [],
      scopes: [...TACTIC_SCOPES],
    },
    resourceHorizon: {
      modes: RESOURCE_HORIZON_MODES.map((id) => ({ id, label: resourceHorizonView(id).label, description: resourceHorizonDescription(id) })),
    },
    turnIntent: {
      fields: intentFields(),
      actions: requiredActions(candidates),
      targets: contextTargets(context).map((target) => ({
        tokenId: String(target?.token?.id ?? target?.id ?? ""),
        name: String(target?.name ?? target?.actor?.name ?? ""),
      })).filter((target) => target.tokenId),
    },
  };
}
