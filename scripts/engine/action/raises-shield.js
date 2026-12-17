import { memoizeString } from "../string-memo.js";

// Actions that Raise a Shield as part of what they do (Shields of the Spirit: "You Raise your
// Shield, causing ephemeral spirit shields..."). A plain Raise a Shield after one is wasted.

const RAISE_SHIELD_SLUG = "raise-a-shield";
// Sentence-initial so conditionals ("if you Raise a Shield") don't count.
const RAISES_SHIELD_TEXT = /(?:^|[.:;!]\s+)you raise (?:your|a) shield\b/;

function textOf(value) {
  if (typeof value === "string") return value;
  if (typeof value?.value === "string") return value.value;
  return "";
}

const plainDescription = memoizeString((text) => text
  // "@UUID[...]{Raise a Shield}" reads as its label.
  .replace(/@\w+\[[^\]]*\](?:\{([^}]*)\})?/g, "$1")
  .replace(/<[^>]*>/g, " ")
  .replace(/\s+/g, " ")
  .trim()
  .toLowerCase());

function descriptionText(step) {
  const action = step?.action ?? step ?? {};
  const text = [
    textOf(step?.description),
    textOf(action?.description),
    textOf(action?.system?.description),
    textOf((action?.effectiveItem ?? action?.item)?.system?.description),
    textOf(step?.item?.system?.description),
  ].filter(Boolean).join(" ");
  return plainDescription(text);
}

// "Requirements You are wielding a shield." (Shields of the Spirit): the item's requirements field,
// or the Requirements line of its description.
const WIELDS_SHIELD_REQUIREMENT = /\bwielding a shield\b/;
export function requiresWieldedShield(step) {
  const action = step?.action ?? step ?? {};
  const item = action?.effectiveItem ?? action?.item ?? step?.item;
  const field = [textOf(item?.system?.requirements), textOf(action?.system?.requirements)].join(" ").toLowerCase();
  if (WIELDS_SHIELD_REQUIREMENT.test(field)) return true;
  const line = descriptionText(step).match(/\brequirements?\b(.+?)(?:\.\s|\beffect\b|\btrigger\b|$)/)?.[1] ?? "";
  return WIELDS_SHIELD_REQUIREMENT.test(line);
}

export function isRaiseAShieldStep(step) {
  const action = step?.action ?? step ?? {};
  return [step?.slug, step?.actionKey, action?.slug, action?.id].includes(RAISE_SHIELD_SLUG);
}

export function raisesShield(step) {
  if (isRaiseAShieldStep(step)) return true;
  const action = step?.action ?? step ?? {};
  if (step?.activityProfile?.raisesShield === true || action?.activityProfile?.raisesShield === true) return true;
  return RAISES_SHIELD_TEXT.test(descriptionText(step));
}
