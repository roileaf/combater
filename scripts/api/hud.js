// What other HUDs may show beside their own buttons (API.md, "Turn state"): the verdict on each
// action, the planned turn, Delay / Ready and the intel a user already holds. Plain JSON, built from
// the same player-limited context the panel reads.
import { rangeIncrementPenalty } from "../engine/scoring/tactics.js";
import { contextEnemies } from "../engine/target-pool.js";
import { drawerStepTools } from "../ui/panel/view-model.js";

const MAX_REASONS = 3;

const itemIdOf = (action) => {
  const id = action?.item?.id ?? action?.item?._id ?? null;
  return id === null ? null : String(id);
};

// Which button of a character sheet or HUD a candidate belongs to. Combined tactics (Stride -> Strike)
// and weapon handling belong to none.
export function verdictKey(action) {
  const id = String(action?.id ?? "");
  const itemId = itemIdOf(action);
  if (action?.source === "strike") return itemId ? { kind: "strike", itemId, slug: String(action.strike?.slug ?? ""), altUsage: action.altUsage ?? null } : null;
  // "item-<id>-<activation>": one of the item's several activations.
  if (itemId && (id.startsWith("spell-") || id.startsWith("consumable-spell-") || id === `item-${itemId}` || id.startsWith(`item-${itemId}-`))) return { kind: "item", itemId };
  if (action?.source === "generic" || id.startsWith("generic-")) return { kind: "action", slug: String(action.slug ?? id) };
  return null;
}

// The plannable actions behind a button: a spell's ranks and action costs, an item's activations, a
// weapon's "draw", "sheathe" or "release". A Strike nobody is in reach of is planned with a Stride first.
export function plannableOptions(actions, { kind, itemId = null, slug = "", altUsage = null, rank = null } = {}) {
  const mine = (action) => {
    const id = String(action?.key ?? action?.id ?? "");
    if (kind === "weapon") return Boolean(itemId && slug) && (id === `${slug}-weapon-${itemId}` || id.startsWith(`${slug}-weapon-${itemId}-`));
    if (kind === "item" && itemId && id.startsWith(`item-${itemId}-`)) return true;
    const key = verdictKey(action);
    if (!key || key.kind !== kind) return false;
    if (kind === "action") return key.slug === slug;
    return key.itemId === itemId && (kind === "item" || (key.slug === slug && (key.altUsage ?? null) === (altUsage || null)));
  };
  let matches = (actions ?? []).filter(mine);
  if (!matches.length && kind === "strike" && itemId) {
    const id = ["stride-strike-strike", slug, altUsage].filter(Boolean).join("-");
    matches = (actions ?? []).filter((action) => String(action?.key ?? action?.id ?? "") === id && itemIdOf(action) === itemId);
  }
  // An action sits in several tabs (its cost and its kind).
  const found = [...new Map(matches.map((action) => [String(action.key ?? action.id), action])).entries()]
    .map(([id, action]) => ({
      id,
      label: String(action.name ?? ""),
      cost: Number(action.actionCost ?? action.cost ?? 0) || 0,
      rank: Number(/-r([0-9]+)(?:-|$)/.exec(id)?.[1]) || Number(action.item?.rank ?? action.item?.level) || null,
      disabled: action.overBudget === true,
      hint: String(action.disabledReason ?? ""),
    }));
  const atRank = rank ? found.filter((option) => option.rank === Number(rank)) : [];
  return atRank.length ? atRank : found;
}

const STATE_ORDER = { yes: 0, poor: 1, no: 2 };

function verdict(action, state, enemies, reason = "") {
  const key = verdictKey(action);
  if (!key) return null;
  const target = action.suggestedTarget ?? action.preferredTarget ?? null;
  const enemy = state === "yes" && target?.type === "enemy" ? target : null;
  const damage = Number(action.averageDamage);
  // A suggested target is a reference; the battlefield entry carries its distance.
  const measured = enemy && key.kind === "strike" ? enemies.find((entry) => String(entry?.id) === String(enemy.id)) : null;
  const penalty = measured ? rangeIncrementPenalty(action, measured) / 3 : 0;
  return {
    ...key,
    state,
    reasons: (state === "yes" ? (action.reasons ?? []) : [reason]).map((text) => String(text ?? "").trim()).filter(Boolean).slice(0, MAX_REASONS),
    target: enemy ? { id: String(enemy.id ?? ""), name: String(enemy.name ?? "") } : null,
    averageDamage: enemy && Number.isFinite(damage) && damage > 0 ? damage : null,
    rangePenalty: penalty,
  };
}

// One verdict per button, the most favourable one: a spell has a candidate per rank and action cost.
export function serializeVerdicts(build, context = null) {
  const enemies = context ? contextEnemies(context) : [];
  const best = new Map();
  const add = (entry) => {
    if (!entry) return;
    const key = [entry.kind, entry.itemId ?? "", entry.slug ?? "", entry.altUsage ?? ""].join("|");
    const known = best.get(key);
    if (!known || STATE_ORDER[entry.state] < STATE_ORDER[known.state]) best.set(key, entry);
  };
  for (const action of build?.candidates ?? []) add(verdict(action, "yes", enemies));
  for (const entry of build?.rejected ?? []) {
    // "poor": legal, but Combater would not pick it now.
    add(verdict(entry?.action, entry?.action?.available === false ? "no" : "poor", enemies, entry?.reason));
  }
  return [...best.values()];
}

export function serializePlanSteps(draft) {
  return (Array.isArray(draft?.steps) ? draft.steps : []).map((step) => ({
    instanceId: String(step?.instanceId ?? ""),
    label: String(step?.name ?? step?.action?.name ?? ""),
    cost: Number(step?.actionCost ?? step?.cost ?? 0) || 0,
    target: String(step?.targetLabel ?? ""),
    status: step?.execution?.status ?? "pending",
  })).filter((step) => step.instanceId);
}

const toolView = ({ attr, icon, tooltip, text, needed, run, danger, disabled, choices }) => ({
  id: String(attr),
  icon: String(icon ?? ""),
  tooltip: String(tooltip ?? ""),
  text: String(text ?? ""),
  needed: needed === true,
  run: run === true,
  danger: danger === true,
  disabled: disabled === true,
  // Which of how many this is; position 0 is one made by hand.
  choices: choices ? { position: Number(choices.position) || 0, total: Number(choices.total) || 0, detail: String(choices.detail ?? "") } : null,
});

const SETUP = { intent: "turnIntent", loadout: "loadoutAdvisor", horizon: "resourceHorizon", clock: "effectClock", intel: "intelLedger", tactic: "tacticPersonality" };

// The panel's own chips (its minimal bar) with the tools of the full row, by step.
export function serializePlanDetails(view) {
  if (!view?.planLayout) return null;
  const flat = (list, children) => (list ?? []).flatMap((entry) => (entry?.isGroup ? entry[children] ?? [] : [entry]));
  const rows = new Map(flat(view.planLayout.steps, "children").map((step) => [step?.instanceId, step]));
  const steps = {};
  for (const chip of flat(view.planLayout.quickSteps, "chips")) {
    const tools = (chip.tools ?? []).map(toolView);
    const drawer = drawerStepTools(rows.get(chip.instanceId) ?? {}).map(toolView);
    const remove = tools.findIndex((tool) => tool.danger);
    tools.splice(remove < 0 ? tools.length : remove, 0, ...drawer);
    steps[chip.instanceId] = {
      // What a click does: "execute-draft-step", "revert-step", or the choice still missing.
      click: String(chip.attr ?? ""),
      icon: String(chip.icon ?? ""),
      tooltip: String(chip.tooltip ?? ""),
      title: String(chip.title ?? chip.name ?? ""),
      map: String(chip.mapBadge ?? ""),
      needsChoice: chip.needsChoice === true,
      blocked: Boolean(chip.blocked),
      next: chip.isNext === true,
      tools,
    };
  }
  const { canCycle = false, position = 1, total = 1, why = null } = view.autoFillCycle ?? {};
  return {
    steps,
    cycle: view.showAutoFill && canCycle ? { position, total } : null,
    // Why this plan: what it beats, then how the turn ends.
    why: why?.visible ? [[why.versus, why.margin].filter(Boolean).join(" "), ...(why.outcomes ?? []).map((outcome) => outcome?.text)].map((text) => String(text ?? "")).filter(Boolean) : [],
    setup: Object.entries(SETUP).filter(([, key]) => view[key]?.visible).map(([id, key]) => ({
      id, label: String(view[key].label ?? ""), tooltip: String(view[key].tooltip ?? ""), active: view[key].active === true,
    })),
  };
}

// Only what is revealed: categories with nothing known are left out.
export function serializeIntel(view) {
  const entry = view?.entries?.find((candidate) => candidate.hasRevealed);
  if (!entry) return null;
  const facts = (view.categories ?? []).map(({ id, label }) => ({
    id: String(id),
    label: String(label ?? id),
    values: (entry.revealed?.[id] ?? []).map((value) => String(value?.label ?? value)).filter(Boolean),
  })).filter((category) => category.values.length);
  const note = entry.details?.revealed ? String(entry.details.text ?? "").trim() : "";
  return facts.length || note ? { facts, note } : null;
}
