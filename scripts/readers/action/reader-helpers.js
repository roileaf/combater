import { entityKey as targetKey } from "../../foundry-data.js";
import { canAttackTarget, contextEnemies, contextTargets } from "../../engine/target-pool.js";

const MOVE_ACTION_SLUGS = new Set([
  "balance",
  "climb",
  "crawl",
  "high-jump",
  "long-jump",
  "sneak",
  "stand",
  "step",
  "stride",
  "swim",
  "tumble-through",
]);
const IMMOBILIZING_CONDITIONS = new Set([
  "grappled",
  "grabbed",
  "immobilised",
  "immobilized",
  "paralyzed",
  "petrified",
  "restrained",
  "unconscious",
]);
const PRONE_ALLOWED_MOVE_ACTION_SLUGS = new Set(["crawl", "stand"]);

export function contextProfile(context) {
  return context?.profile ?? context?.actor?.profile ?? {};
}

export function hasCondition(entity, slug) {
  const conditions = entity?.conditions;
  if (!conditions) return false;
  if (Array.isArray(conditions)) {
    return conditions.some((condition) => condition === slug || condition?.slug === slug);
  }
  if (Array.isArray(conditions.slugs) && conditions.slugs.includes(slug)) return true;
  const value = Number(conditions.values?.[slug]);
  if (Number.isFinite(value)) return value > 0;
  return false;
}

export function canStandBeforeMovement(profile) {
  return movementBlockingCondition(profile, { slug: "stride" }) === "prone"
    && !movementBlockingCondition(profile, { slug: "stand", traits: ["move"] });
}

// The creature a reader found in reach is a preference only when the user targeted it: the first
// enemy in token order is not a choice, and a preference skips the whole target ranking.
export function userChosenTarget(context, target) {
  if (!target) return null;
  // The context's targets are the nearest enemy when the user targeted nobody.
  if (context?.battlefield?.targetsFromUser === false || context?.targetsFromUser === false) return null;
  const key = targetKey(target) ?? target.id ?? null;
  return contextTargets(context).some((chosen) => chosen === target || (key && (targetKey(chosen) ?? chosen?.id) === key)) ? target : null;
}

export function uniqueTargets(context) {
  const seen = new Set();
  const targets = [];
  for (const target of [...contextTargets(context), ...contextEnemies(context)]) {
    if (!canAttackTarget(target)) continue;
    const key = targetKey(target);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    targets.push(target);
  }
  return targets;
}

export function meleeReach(profile) {
  const reach = Number(profile?.reach ?? profile?.meleeReach);
  return Number.isFinite(reach) && reach >= 0 ? reach : 5;
}

export function movementRange(profile) {
  const speed = Number(profile?.speed ?? profile?.landSpeed);
  return Number.isFinite(speed) && speed > 0 ? speed : 30;
}

export function normalizedTraits(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((trait) => trait?.slug ?? trait?.name ?? trait);
  if (value instanceof Set) return Array.from(value);
  return [];
}

export function activityUsesMovement(activityProfile) {
  const includes = Array.isArray(activityProfile?.includes) ? activityProfile.includes : [];
  return Number(activityProfile?.strideCount) > 0
    || includes.some((entry) => ["move", "stride"].includes(String(entry ?? "").toLowerCase()));
}

export function actionUsesMovement(action) {
  const slug = String(action?.slug ?? "").toLowerCase();
  if (MOVE_ACTION_SLUGS.has(slug)) return true;
  if (normalizedTraits(action?.traits).some((trait) => String(trait ?? "").toLowerCase() === "move")) return true;
  return activityUsesMovement(action?.activityProfile);
}

export function movementBlockingCondition(profile, action) {
  for (const slug of IMMOBILIZING_CONDITIONS) {
    if (hasCondition(profile, slug)) return slug;
  }
  const slug = String(action?.slug ?? "").toLowerCase();
  if (hasCondition(profile, "prone") && !PRONE_ALLOWED_MOVE_ACTION_SLUGS.has(slug)) return "prone";
  return null;
}

// "...and as a part of this action, you can use a 1-action Elemental Blast or a 1-action stance
// impulse" (Channel Elements): the activity includes one follow-up action at no extra cost. A
// capitalised phrase names an action (matched by slug), a lowercase one lists traits.
export function readFoldedFollowUps(html) {
  const text = String(html ?? "")
    .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  const match = text.match(/as (?:a )?part of this action,? you (?:can|may) use (an? 1-action [^.]+)\./i);
  if (!match) return [];
  return match[1].split(/\s+or\s+/i).flatMap((part) => {
    const phrase = part.replace(/^an?\s+1-action\s+/i, "").trim();
    if (!phrase || /\d-action/i.test(phrase)) return [];
    if (/^[A-Z]/.test(phrase)) {
      return [{ slug: phrase.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""), actionCost: 1 }];
    }
    return [{ traits: phrase.toLowerCase().split(/\s+/).filter(Boolean), actionCost: 1 }];
  });
}
