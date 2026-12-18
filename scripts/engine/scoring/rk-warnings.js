import { t } from "../../i18n.js";
import { collectionValues } from "../../foundry-data.js";
import {
  canUseIntelCategory,
  canUseIntelFact,
  intelDefenseFactId,
  intelSaveBand,
  isNpcIntelTarget,
} from "../../rules/intel-ledger.js";
import { distanceFromCenterToEntity, entityThreatReach } from "../../rules/battlefield-analysis.js";
import { canvasPoint } from "../../rules/canvas-geometry.js";
import { detectionState } from "../target-pool.js";
import {
  canUseTargetSave,
  damageTypes,
  targetActorDocument,
  targetDc,
  titleCase,
} from "./facts.js";

function isGM(context) {
  return context?.isGM === true || globalThis.game?.user?.isGM === true;
}

function actionSource(step, action = null) {
  return action ?? step?.action ?? step;
}

function warningTarget(step, action = null) {
  const source = actionSource(step, action);
  return step?.suggestedTarget
    ?? step?.preferredTarget
    ?? step?.target
    ?? source?.suggestedTarget
    ?? source?.preferredTarget
    ?? source?.target
    ?? null;
}

function defenseEntries(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (value instanceof Map) return Array.from(value.values());
  if (typeof value === "object") return Object.values(value);
  return [];
}

function actorDefenseEntries(target, category) {
  const actor = targetActorDocument(target);
  return defenseEntries(
    actor?.system?.attributes?.[category]
      ?? actor?.system?.[category],
  );
}

function targetDefenseEntries(target, category) {
  return [
    ...defenseEntries(target?.[category]),
    ...actorDefenseEntries(target, category),
  ];
}

function entryType(entry) {
  return String(
    entry?.type?.value
      ?? entry?.type
      ?? entry?.slug?.value
      ?? entry?.slug
      ?? entry?.label
      ?? entry?.name
      ?? "",
  )
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function entryValue(entry) {
  const number = Number(entry?.value ?? entry?.amount ?? entry?.total ?? entry?.modifier);
  return Number.isFinite(number) ? number : 0;
}

function matchesDamageType(entry, type) {
  const defenseType = entryType(entry);
  if (!defenseType || !type) return false;
  if (defenseType === "all" || defenseType === type) return true;
  if (defenseType === "physical" && ["bludgeoning", "piercing", "slashing"].includes(type)) return true;
  return false;
}

function isSanitizedIntelTarget(target) {
  const actor = targetActorDocument(target);
  return target?.intelLedger !== undefined && !actor?.system && !actor?.flags && typeof actor?.getFlag !== "function";
}

function visibleDefenseEntries(context, target, category, { showValue = true } = {}) {
  const entries = targetDefenseEntries(target, category);
  if (!entries.length) return [];
  if (isGM(context) || !isNpcIntelTarget(target)) return entries;
  if (!canUseIntelCategory(context, target, category)) return [];
  if (isSanitizedIntelTarget(target)) return entries;
  return entries.filter((entry) =>
    canUseIntelFact(context, target, category, intelDefenseFactId(entry, { showValue })));
}

function matchingEntries(entries, types, { requireValue = false } = {}) {
  if (!types.length) return [];
  return entries.filter((entry) =>
    (!requireValue || entryValue(entry) > 0)
    && types.some((type) => matchesDamageType(entry, type)));
}

function damageWarnings(context, source, target) {
  const types = damageTypes(source);
  if (!target || !types.length) return [];

  const immunities = matchingEntries(
    visibleDefenseEntries(context, target, "immunities", { showValue: false }),
    types,
  );
  if (immunities.length) {
    return [t("Warning.KnownImmunityBlocks", "Known immunity blocks this.")];
  }

  const resistances = matchingEntries(
    visibleDefenseEntries(context, target, "resistances"),
    types,
    { requireValue: true },
  );
  return resistances.length
    ? [t("Warning.KnownResistanceReduces", "Known resistance reduces this.")]
    : [];
}

function canReadSave(context, target, saveSlug) {
  if (!target || !saveSlug) return false;
  if (isGM(context)) return true;
  if (canUseTargetSave(context, target, saveSlug)) return true;
  const hasSanitizedBand = saveSlug === "perception"
    ? Boolean(target?.intelPerceptionBand)
    : Boolean(target?.intelSaveBands?.[saveSlug]);
  return isSanitizedIntelTarget(target) && hasSanitizedBand && Number.isFinite(Number(targetDc(target, saveSlug)));
}

function saveWarnings(context, source, target) {
  const stat = String(source?.saveProfile?.stat ?? source?.targetSave ?? "").toLowerCase();
  if (!stat || !canReadSave(context, target, stat)) return [];
  const dc = targetDc(target, stat);
  if (!Number.isFinite(Number(dc))) return [];
  const band = stat === "perception"
    ? target?.intelPerceptionBand
    : target?.intelSaveBands?.[stat];
  const knownBand = band?.id ? band : intelSaveBand(dc, target);
  return knownBand?.id === "high"
    ? [t("Warning.SaveLooksHigh", "{save} looks High.", { save: titleCase(stat) })]
    : [];
}

function conditionSlugs(target) {
  const conditions = target?.conditions;
  if (!conditions) return [];
  if (Array.isArray(conditions)) return conditions.map((condition) => condition?.slug ?? condition).filter(Boolean);
  return Array.isArray(conditions.slugs) ? conditions.slugs : [];
}

function targetHiddenWarning(source, target) {
  if (!target) return [];
  const state = detectionState(target);
  const isAttackLike = source?.source === "strike"
    || source?.attackTrait === true
    || source?.activityProfile?.includesStrike === true
    || source?.targetingProfile?.enemy === true
    || Boolean(source?.saveProfile?.stat);
  const hidden = target?.hidden === true
    || target?.token?.hidden === true
    || target?.token?.document?.hidden === true
    || state === "hidden"
    || conditionSlugs(target).includes("hidden");
  return hidden && isAttackLike
    ? [t("Warning.TargetHidden", "Target hidden.")]
    : [];
}

function stepDestination(step, source) {
  return canvasPoint(
    step?.destination
      ?? step?.movementPlan?.destination
      ?? step?.activityProfile?.attackCenter
      ?? source?.destination
      ?? source?.movementPlan?.destination
      ?? source?.activityProfile?.attackCenter,
  );
}

function stepOrigin(context) {
  return canvasPoint(context?.token?.center ?? context?.combatant?.token?.center);
}

function routePoints(context, step, source) {
  const origin = stepOrigin(context);
  const destination = stepDestination(step, source);
  const route = [
    ...(Array.isArray(step?.movementPlan?.route) ? step.movementPlan.route : []),
    ...(Array.isArray(step?.route) ? step.route : []),
    ...(Array.isArray(step?.stridePath) ? step.stridePath.flatMap((entry) => entry?.trail ?? entry?.center ?? []) : []),
  ].map((point) => canvasPoint(point?.center ?? point)).filter(Boolean);
  return [origin, ...route, destination].filter(Boolean);
}

function actorActions(entity) {
  const actor = targetActorDocument(entity);
  return [
    ...(Array.isArray(entity?.actions) ? entity.actions : []),
    ...(Array.isArray(entity?.abilities) ? entity.abilities : []),
    // A Foundry actor's items are a Collection, not an array; reaction feats (Stand Still) live there.
    ...collectionValues(actor?.items),
  ].filter(Boolean);
}

function isReactiveStrikeAction(action) {
  const name = String(action?.name ?? action?.label ?? action?.slug ?? "").toLowerCase();
  const role = String(action?.role ?? action?.activityProfile?.role ?? "").toLowerCase();
  return role === "reaction-attack"
    || name.includes("reactive strike")
    || name.includes("attack of opportunity")
    || name === "reactive-strike";
}

function isReactionItem(action) {
  const cost = action?.system?.actionType?.value ?? action?.actionType ?? action?.actionCost;
  return String(cost ?? "").toLowerCase() === "reaction";
}

function plainText(value) {
  const raw = value?.value ?? value ?? "";
  return String(raw).replace(/<[^>]*>/g, " ").toLowerCase();
}

// Stand Still answers only a move action; Reactive Strike a move or manipulate action.
const MOVE_ONLY_STRIKE_REACTIONS = new Set(["stand-still"]);

// What a creature does to someone moving (or manipulating) in its reach: which of those its reactions
// answer with a Strike. Reactive Strike by name; Stand Still curated; any other reaction read from its
// Trigger text ("uses a move action", "leaves a square") when the reaction makes a Strike.
const kindsCache = new WeakMap();
function movementReactionKinds(entity) {
  const kinds = new Set();
  if (entity?.reactiveStrike === true || entity?.hasReactiveStrike === true) {
    kinds.add("move");
    kinds.add("manipulate");
  }
  for (const action of actorActions(entity)) {
    if (isReactiveStrikeAction(action)) {
      kinds.add("move");
      kinds.add("manipulate");
      continue;
    }
    if (!isReactionItem(action)) continue;
    const slug = String(action?.system?.slug ?? action?.slug ?? action?.name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    if (MOVE_ONLY_STRIKE_REACTIONS.has(slug)) {
      kinds.add("move");
      continue;
    }
    const trigger = plainText(action?.system?.trigger ?? action?.trigger);
    const description = plainText(action?.system?.description ?? action?.description);
    if (!/\bstrike\b/.test(description)) continue;
    if (/\bmove action\b|\bleaves? (?:a |its )?square\b|\bmoves? (?:away|out of)\b/.test(trigger)) kinds.add("move");
    if (/\bmanipulate action\b/.test(trigger)) kinds.add("manipulate");
  }
  return kinds;
}

function reactsToMovement(entity, kind) {
  if (!entity || typeof entity !== "object") return false;
  if (!kindsCache.has(entity)) kindsCache.set(entity, movementReactionKinds(entity));
  return kindsCache.get(entity).has(kind);
}

// Whether moving ("move") or a manipulate action ("manipulate") in this creature's reach draws a
// Strike the planner knows about.
export function reactiveStrikeKnown(context, entity, kind = "move") {
  // Paralyzed, Laughing Fit and the like: no reaction, so moving past it provokes nothing.
  if (entity?.reactionBlocked === true) return false;
  if (isGM(context)) return reactsToMovement(entity, kind);
  // A player's plan only avoids a Reactive Strike the party has learned about (Intel: Actions).
  if (kind === "move" && canUseIntelFact(context, entity, "actions", ["stand-still"])) return true;
  return canUseIntelFact(context, entity, "actions", ["reactive-strike", "attack-of-opportunity"])
    || entity?.reactiveStrikeKnown === true
    || entity?.knownReactiveStrike === true
    || entity?.revealedReactiveStrike === true;
}

const MANIPULATE_EXECUTABLES = new Set(["draw-weapon", "reload-weapon", "swap-items"]);

// Casting a spell with the manipulate trait, drawing, reloading, drinking: Reactive Strike triggers
// on a manipulate action as it does on a move.
export function manipulateActionMayProvoke(source) {
  if (!source) return false;
  const traits = [
    ...(Array.isArray(source.traits) ? source.traits : []),
    ...(Array.isArray(source.item?.system?.traits?.value) ? source.item.system.traits.value : []),
  ].map((trait) => String(trait?.value ?? trait).toLowerCase());
  if (traits.includes("manipulate")) return true;
  if (MANIPULATE_EXECUTABLES.has(String(source.executable ?? "").toLowerCase())) return true;
  if (source.activityProfile?.drawsWeapon === true || source.startsUnloaded === true) return true;
  return /^(?:reload|draw)\b.*->/i.test(String(source.name ?? ""));
}

const MOVE_ATOMS = new Set(["stride", "step", "crawl", "fly", "swim", "climb", "burrow"]);

export function movingActionMayProvoke(source) {
  const slug = String(source?.slug ?? source?.action?.slug ?? "").toLowerCase();
  if (slug === "step" || slug === "crawl") return false;
  // Step -> Strike, Step -> Draconic Frenzy: a move made only of Steps provokes no more than a plain Step,
  // and nor does one that says it triggers no reactions.
  if (source?.activityProfile?.safeMovement === true) return false;
  const moves = (Array.isArray(source?.activityProfile?.includes) ? source.activityProfile.includes : [])
    .map((atom) => String(atom).toLowerCase())
    .filter((atom) => MOVE_ATOMS.has(atom));
  if (moves.length && moves.every((atom) => atom === "step" || atom === "crawl")) return false;
  // A plain Strike after a move carries that move's landing square; it doesn't move itself.
  if (String(source?.executable ?? "") === "strike" && !(Number(source?.activityProfile?.strideCount) > 0)
    && !source?.destination && source?.requiresDestination !== true) return false;
  return source?.requiresDestination === true
    || Boolean(source?.destination)
    || Boolean(source?.activityProfile?.attackCenter)
    || Number(source?.activityProfile?.strideCount) > 0
    || ["stride", "fly", "swim", "climb", "burrow"].includes(slug);
}

function destinationMayProvokeWarnings(context, step, source) {
  if (!movingActionMayProvoke(source)) return [];
  const points = routePoints(context, step, source);
  if (points.length < 2) return [];
  const reactiveEnemies = [
    ...(Array.isArray(context?.battlefield?.enemies) ? context.battlefield.enemies : []),
    ...(Array.isArray(context?.enemies) ? context.enemies : []),
  ].filter((enemy) => reactiveStrikeKnown(context, enemy));
  if (!reactiveEnemies.length) return [];

  const danger = points.some((point) => reactiveEnemies.some((enemy) =>
    distanceFromCenterToEntity(context, point, enemy) <= entityThreatReach(enemy)));
  return danger ? [t("Warning.DestinationMayProvoke", "Destination may provoke.")] : [];
}

export function rkWarningsForStep(context, step, action = null) {
  const source = actionSource(step, action);
  const target = warningTarget(step, source);
  const warnings = [
    ...damageWarnings(context, source, target),
    ...saveWarnings(context, source, target),
    ...targetHiddenWarning(source, target),
    ...destinationMayProvokeWarnings(context, step, source),
  ];
  return [...new Set(warnings.filter(Boolean))];
}

export function rkWarningLabel(warnings) {
  const values = Array.isArray(warnings) ? warnings.filter(Boolean) : [];
  return values.slice(0, 3).join(" ");
}
