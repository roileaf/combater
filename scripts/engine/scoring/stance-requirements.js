import { t } from "../../i18n.js";
import { slugify } from "../action/text.js";

// "Requirements You are unarmored and wielding a longbow, shortbow, or a bow with the monk trait."
function requirementText(action) {
  const html = String(action?.item?.system?.description?.value ?? action?.description ?? "");
  return (html.match(/Requirements?\s*<\/strong>([\s\S]*?)(?:<\/p>|<hr|$)/i)?.[1] ?? "").replace(/<[^>]+>/g, " ").toLowerCase();
}

const wearsArmor = (actor) => {
  const armor = actor?.wornArmor;
  return Boolean(armor && slugify(armor.category ?? armor.system?.category) !== "unarmored");
};

const holdsBow = (actor) => (actor?.system?.actions ?? []).some((entry) => entry?.type === "strike" && entry.ready !== false
  && slugify(entry.item?.group ?? entry.item?.system?.group?.value) === "bow");

// Why the actor can't enter this stance as its Requirements stand, or null. The system posts the stance either way.
export function missingStanceRequirement(action, actor) {
  if (!actor?.system) return null;
  const text = requirementText(action);
  if (/\bunarmou?red\b/.test(text) && wearsArmor(actor)) return t("ScoreReason.StanceNeedsUnarmored", "This stance needs you to be unarmored.");
  if (/\bwielding\b[^.]*\b(?:long|short)?bow\b/.test(text) && !holdsBow(actor)) return t("ScoreReason.StanceNeedsBow", "This stance needs a bow in hand.");
  return null;
}
