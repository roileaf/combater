// Pure action-reading audit: reads each class action the way Combater does (same readers as
// coverage.js) and flags readings that contradict the rules text. It judges; it never fixes.
import { classifySystemAction } from "../engine/action/classifier.js";
import { classifySpell } from "../engine/spell/classifier.js";
import { slugify } from "../engine/action/text.js";
import { readActionCost } from "../readers/action/reader.js";
import { readSpellActionCost } from "../readers/spell-reader.js";
import { findCustomAction } from "../catalog/custom-actions.js";
import { findCuratedSpell } from "../catalog/spells/index.js";
import { CLASS_TRAITS, classifyItemForCoverage } from "./coverage.js";
import { AUDIT_ALLOW } from "./action-audit-allow.js";

function rawValue(field) {
  return field && typeof field === "object" && "value" in field ? field.value : field;
}

function plainText(item) {
  const raw = item?.system?.description?.value ?? "";
  return String(raw).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

const VARIABLE_COST = /\b(?:\d|one) to (?:\d|two|three) actions?\b/;

function tacticFor(item, slug) {
  if (item?.type === "spell") {
    const curated = findCuratedSpell(slug);
    return curated ?? classifySpell(item) ?? null;
  }
  const cost = readActionCost(item);
  return findCustomAction(slug) ?? classifySystemAction(item, cost) ?? null;
}

function targetOf(profile) {
  if (!profile) return null;
  if (profile.enemy) return "enemy";
  if (profile.area) return "area";
  if (profile.ally) return "ally";
  if (profile.self) return "self";
  return null;
}

function strikeCount(activity) {
  if (!activity) return 0;
  const listed = Array.isArray(activity.includes) ? activity.includes.filter((entry) => entry === "strike").length : 0;
  const distinct = Number(activity.distinctStrikeCount) || 0;
  return Math.max(listed, distinct, activity.includesStrike ? 1 : 0);
}

function readCost(item) {
  if (item?.type === "spell") {
    const cost = readSpellActionCost(item);
    const value = Number.isFinite(cost.actionCost) || cost.actionCost === "reaction" ? cost.actionCost : null;
    // Minutes/hours casts are not combat actions: a known, non-combat cost, not an unknown one.
    return { actionCost: value, passive: false, nonCombat: cost.combat === false };
  }
  const cost = readActionCost(item);
  return { actionCost: cost.actionCost ?? null, passive: Boolean(cost.passive) };
}

export function readActionProfile(item) {
  const coverage = classifyItemForCoverage(item);
  const slug = slugify(item?.system?.slug ?? item?.slug ?? item?.name);
  const tactic = tacticFor(item, slug);
  const activity = tactic?.activityProfile ?? null;
  const targeting = tactic?.targetingProfile ?? null;
  const text = plainText(item);
  const { actionCost, passive, nonCombat } = readCost(item);
  const strikes = strikeCount(activity);
  const filter = String(activity?.backingStrikeFilter ?? "");
  const rangedMarker = Boolean(activity?.pricedAsRangedStrike) || /ranged/.test(filter);
  const mixedPair = activity?.mixedStrikePair === true;
  const typeValue = String(rawValue(item?.system?.actionType) ?? "").toLowerCase();
  const actionsValue = rawValue(item?.system?.actions);
  const variable = VARIABLE_COST.test(text.toLowerCase())
    || (typeValue === "action" && (actionsValue === null || actionsValue === undefined) && actionCost === null);

  return {
    slug,
    name: item?.name ?? "(unnamed)",
    classTrait: coverage.classTrait,
    level: Number(rawValue(item?.system?.level)) || 0,
    source: coverage.source ?? coverage.skipped ?? null,
    role: tactic?.role ?? null,
    actionCost,
    strikes,
    // A reading with a Strike and no ranged marker prices it as melee.
    ranged: strikes > 0 ? rangedMarker : null,
    melee: strikes > 0 ? !rangedMarker : null,
    // One melee Strike and one ranged Strike (Break Them Down): both kinds are read, priced separately.
    mixedStrikePair: mixedPair,
    target: targetOf(targeting),
    reload: Boolean(activity?.reload),
    // Reload-then-Strike (Risky Reload): reads the reload, but the gun ends empty, so it is not `reload`.
    reloadsBeforeOwnStrike: Boolean(activity?.reloadsBeforeOwnStrike),
    movement: Number(activity?.strideCount) > 0
      || (Array.isArray(activity?.includes) && activity.includes.some((entry) => entry === "stride" || entry === "movement")),
    needsHeldWeapon: Boolean(activity?.requiresHeldWeapon),
    passive: passive || typeValue === "passive",
    variable: variable || Boolean(nonCombat),
    text,
  };
}

export function auditFlags(reading) {
  const flags = [];
  const text = String(reading?.text ?? "").toLowerCase();
  if (!text) return ["no-text"];
  // Passive readings are never planned by Combater: reading-shape flags on them are noise.
  const passive = Boolean(reading.passive);

  if (/make a ranged (weapon )?strike|ranged (weapon )?strike/.test(text) && !passive && reading.strikes > 0 && reading.ranged === false
    // A melee+ranged pair reads its ranged Strike as the second of two.
    && reading.mixedStrikePair !== true) {
    flags.push("ranged-read-as-melee");
  }
  if (/make a (\w+ )?(\w+ )?strike/.test(text)
    && !/two strikes|second strike|each strike|strikes? (twice|two)/.test(text)
    // "Your eidolon makes a melee Strike, and then you make a melee Strike": the text lists them all.
    && reading.strikes > (text.match(/\bmakes? an? (?:\w+ ){0,2}strike\b/g) ?? []).length
    // A melee+ranged pair names its second Strike as "then a ranged Strike" / "make another Strike".
    && reading.mixedStrikePair !== true
    && !passive && reading.strikes >= 2) {
    flags.push("single-strike-read-as-multi");
  }
  if (/\byou (heal|regain|gain)\b.*\byourself\b|\bheal yourself\b/.test(text) && !passive && reading.target !== "self") {
    flags.push("self-read-as-other");
  }
  // "reload 0" / "reload 1 or higher" name a weapon property, not a reload.
  const reloadText = text.replace(/\breload \d+(?: or (?:higher|more|fewer|less))?/g, " ");
  if (!passive && /interact to reload|\breload\b/.test(reloadText) && reading.reload === false && !reading.reloadsBeforeOwnStrike) {
    flags.push("reload-missing");
  }
  if ((reading.actionCost === null || reading.actionCost === undefined) && !reading.passive && !reading.variable) {
    flags.push("cost-unknown");
  }
  return flags;
}

function allowedFlags(slug) {
  return new Set([].concat(AUDIT_ALLOW[slug] ?? []).map((entry) => String(entry).split(":")[0].trim()));
}

export function auditItems(items) {
  const results = [];
  const byClass = {};
  for (const item of items ?? []) {
    const reading = readActionProfile(item);
    const allowed = allowedFlags(reading.slug);
    const flags = auditFlags(reading).filter((flag) => !allowed.has(flag));
    const entry = { ...reading, flags };
    results.push(entry);
    const bucket = (byClass[reading.classTrait] ??= { total: 0, flagged: 0, entries: [] });
    bucket.total += 1;
    if (flags.some((flag) => flag !== "no-text")) bucket.flagged += 1;
    bucket.entries.push(entry);
  }
  const isFlagged = (entry) => entry.flags.some((flag) => flag !== "no-text");
  for (const bucket of Object.values(byClass)) {
    bucket.entries.sort((a, b) => a.level - b.level || Number(isFlagged(b)) - Number(isFlagged(a)));
  }
  return { results, byClass };
}

export function formatAuditSummary(report, { top = 10 } = {}) {
  const lines = ["| class | actions | flagged |", "| --- | ---: | ---: |"];
  const classes = Object.entries(report.byClass)
    .sort((a, b) => b[1].flagged - a[1].flagged || a[0].localeCompare(b[0]));
  for (const [cls, bucket] of classes) lines.push(`| ${cls} | ${bucket.total} | ${bucket.flagged} |`);

  const flagged = report.results.filter((entry) => entry.flags.some((flag) => flag !== "no-text"));
  if (flagged.length) {
    lines.push("", `Top ${Math.min(top, flagged.length)} flagged:`);
    for (const entry of flagged.slice(0, top)) {
      lines.push(`- ${entry.name} [${entry.classTrait}, L${entry.level}]: ${entry.flags.filter((flag) => flag !== "no-text").join(", ")}`);
    }
  }
  const noText = report.results.filter((entry) => entry.flags.includes("no-text")).length;
  if (noText) lines.push("", `No rules text: ${noText}`);
  return lines.join("\n");
}

// ---- Compendium filter + Foundry-only runner ----

const AUDIT_TYPES = new Set(["feat", "action", "spell"]);

function itemTraits(item) {
  const traits = item?.system?.traits;
  const value = traits?.value ?? traits;
  if (Array.isArray(value)) return value.map((trait) => String(trait).toLowerCase());
  if (value instanceof Set) return Array.from(value).map((trait) => String(trait).toLowerCase());
  return [];
}

// Class feats/actions, plus focus spells, that carry a class trait (optionally one of `classes`).
export function auditableItem(item, classes = null) {
  if (!AUDIT_TYPES.has(item?.type)) return false;
  const traits = itemTraits(item);
  if (item.type === "spell" && !traits.includes("focus")) return false;
  const wanted = Array.isArray(classes) ? new Set(classes.map((cls) => String(cls).toLowerCase())) : null;
  return traits.some((trait) => CLASS_TRAITS.has(trait) && (!wanted || wanted.has(trait)));
}

// Read-only: loads compendium documents, never writes to the world.
export async function runCompendiumAudit({ classes = null } = {}) {
  const packs = Array.from(globalThis.game?.packs ?? []).filter((pack) => pack.documentName === "Item");
  const items = [];
  for (const pack of packs) {
    const docs = await pack.getDocuments();
    for (const doc of docs) {
      if (auditableItem(doc, classes)) items.push(doc);
    }
  }
  const report = auditItems(items);
  globalThis.__actionAudit = report;
  return report;
}
