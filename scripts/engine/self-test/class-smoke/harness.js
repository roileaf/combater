import { REJECTED_SCORE } from "../../candidates.js";
import { scoreCandidate } from "../../scoring.js";
import { ALCHEMIST_ACTIONS } from "../../../catalog/class-actions/alchemist.js";
import { ANIMIST_ACTIONS } from "../../../catalog/class-actions/animist.js";
import { BARBARIAN_ACTIONS } from "../../../catalog/class-actions/barbarian.js";
import { BARD_ACTIONS } from "../../../catalog/class-actions/bard.js";
import { CHAMPION_ACTIONS } from "../../../catalog/class-actions/champion.js";
import { CLERIC_ACTIONS } from "../../../catalog/class-actions/cleric.js";
import { COMMANDER_ACTIONS } from "../../../catalog/class-actions/commander.js";
import { DRUID_ACTIONS } from "../../../catalog/class-actions/druid.js";
import { ENVOY_ACTIONS } from "../../../catalog/class-actions/envoy.js";
import { EXEMPLAR_ACTIONS } from "../../../catalog/class-actions/exemplar.js";
import { FIGHTER_ACTIONS } from "../../../catalog/class-actions/fighter.js";
import { GUARDIAN_ACTIONS } from "../../../catalog/class-actions/guardian.js";
import { GUNSLINGER_ACTIONS } from "../../../catalog/class-actions/gunslinger.js";
import { INVENTOR_ACTIONS } from "../../../catalog/class-actions/inventor.js";
import { INVESTIGATOR_ACTIONS } from "../../../catalog/class-actions/investigator.js";
import { KINETICIST_ACTIONS } from "../../../catalog/class-actions/kineticist.js";
import { MAGUS_ACTIONS } from "../../../catalog/class-actions/magus.js";
import { MONK_ACTIONS } from "../../../catalog/class-actions/monk.js";
import { OPERATIVE_ACTIONS } from "../../../catalog/class-actions/operative.js";
import { ORACLE_ACTIONS } from "../../../catalog/class-actions/oracle.js";
import { PSYCHIC_ACTIONS } from "../../../catalog/class-actions/psychic.js";
import { RANGER_ACTIONS } from "../../../catalog/class-actions/ranger.js";
import { ROGUE_ACTIONS } from "../../../catalog/class-actions/rogue.js";
import { RUNESMITH_ACTIONS } from "../../../catalog/class-actions/runesmith.js";
import { SORCERER_ACTIONS } from "../../../catalog/class-actions/sorcerer.js";
import { SUMMONER_ACTIONS } from "../../../catalog/class-actions/summoner.js";
import { SWASHBUCKLER_ACTIONS } from "../../../catalog/class-actions/swashbuckler.js";
import { THAUMATURGE_ACTIONS } from "../../../catalog/class-actions/thaumaturge.js";
import { WITCH_ACTIONS } from "../../../catalog/class-actions/witch.js";
import { WIZARD_ACTIONS } from "../../../catalog/class-actions/wizard.js";

// Maps a class slug to its catalog array. A class missing here (or with an empty array) has no
// known core loop, so smokeScenario fails loudly instead of building an empty scenario.
export const CATALOG_BY_CLASS = {
  alchemist: ALCHEMIST_ACTIONS,
  animist: ANIMIST_ACTIONS,
  barbarian: BARBARIAN_ACTIONS,
  bard: BARD_ACTIONS,
  champion: CHAMPION_ACTIONS,
  cleric: CLERIC_ACTIONS,
  commander: COMMANDER_ACTIONS,
  druid: DRUID_ACTIONS,
  envoy: ENVOY_ACTIONS,
  exemplar: EXEMPLAR_ACTIONS,
  fighter: FIGHTER_ACTIONS,
  guardian: GUARDIAN_ACTIONS,
  gunslinger: GUNSLINGER_ACTIONS,
  inventor: INVENTOR_ACTIONS,
  investigator: INVESTIGATOR_ACTIONS,
  kineticist: KINETICIST_ACTIONS,
  magus: MAGUS_ACTIONS,
  monk: MONK_ACTIONS,
  operative: OPERATIVE_ACTIONS,
  oracle: ORACLE_ACTIONS,
  psychic: PSYCHIC_ACTIONS,
  ranger: RANGER_ACTIONS,
  rogue: ROGUE_ACTIONS,
  runesmith: RUNESMITH_ACTIONS,
  sorcerer: SORCERER_ACTIONS,
  summoner: SUMMONER_ACTIONS,
  swashbuckler: SWASHBUCKLER_ACTIONS,
  thaumaturge: THAUMATURGE_ACTIONS,
  witch: WITCH_ACTIONS,
  wizard: WIZARD_ACTIONS,
};

function conditions() {
  return { slugs: [], values: {} };
}

function strikeCandidate(strike, index) {
  const id = String(strike.id ?? `strike-${index}`);
  const ranged = strike.ranged === true;
  const range = ranged ? { increment: Number(strike.increment ?? 30) } : undefined;
  const item = {
    // A melee and a ranged usage of ONE weapon (a combination weapon) share `itemId`.
    id: String(strike.itemId ?? id),
    name: strike.name ?? id,
    type: "weapon",
    // An attachment (a bayonet) points at the item it is attached to, as pf2e's item.parentItem does.
    ...(strike.parentItem ? { parentItem: { id: String(strike.parentItem) } } : {}),
    system: {
      ...(range ? { range } : {}),
      ...(strike.group ? { group: strike.group } : {}),
      damage: { dice: 1, die: "d8" },
      ...(strike.reload != null ? { reload: { value: String(strike.reload) } } : {}),
    },
  };
  return {
    id: `strike-${id}`,
    source: "strike",
    slug: "strike",
    name: strike.name ?? id,
    role: "damage",
    // A 2-action strike-like action (a 2-action Elemental Blast) says so.
    actionCost: Number(strike.actionCost ?? 1),
    averageDamage: Number(strike.averageDamage ?? 8),
    item,
    traits: ["attack", ...(strike.traits ?? [])],
    // A class's own strike-like action (Elemental Blast), as its reader tags it.
    ...(strike.tacticSlug ? { tacticSlug: strike.tacticSlug } : {}),
    ...(range ? { range } : {}),
    ...(strike.reload != null ? { reload: strike.reload } : {}),
    isRanged: ranged,
    // Mirrors the live reader: only reload weapons carry load state. `loaded: false` is an empty gun.
    ...(strike.reload != null && strike.loaded === false ? { startsUnloaded: true } : {}),
    ...(strike.reload != null && strike.loaded !== false ? { startsLoaded: true } : {}),
    available: true,
  };
}

// A hand-written spell candidate: a damaging spell the class casts, so spell-support actions (Bloodline
// Conduit, Overdrive-style setups) have something to set up. `isCantrip` spells are free of slots.
function spellCandidate(spell, index) {
  const slug = String(spell.slug ?? spell.id ?? `spell-${index}`);
  const range = Number(spell.range ?? 60);
  return {
    id: `spell-${slug}`,
    slug,
    name: spell.name ?? titleFromSlug(slug),
    source: "spell-curated",
    role: spell.role ?? "damage",
    actionCost: spell.actionCost ?? 2,
    isCantrip: spell.isCantrip !== false,
    rank: spell.rank ?? 1,
    castRank: spell.rank ?? 1,
    averageDamage: Number(spell.averageDamage ?? 9),
    activityProfile: { includes: ["damage", "spell"], spell: true, ...(spell.activityProfile ?? {}) },
    targetingProfile: { enemy: true, maxRange: range, ...(spell.targetingProfile ?? {}) },
    traits: [...(spell.traits ?? [])],
    // Prepared copies cast and left, as the live reader reports them (Drain Bonded Item reads it).
    ...(spell.spellResource ? { spellResource: { ...spell.spellResource } } : {}),
    // The spellcasting entry it is cast from, as the live reader tags it (a class spell discount reads it).
    ...(spell.tradition ? { spellcastingEntryTradition: spell.tradition, spellcastingEntryType: spell.entryType ?? "prepared" } : {}),
    available: true,
  };
}

function titleFromSlug(slug) {
  return slug.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

function catalogCandidate(classSlug, catalog, spec) {
  const overrides = typeof spec === "string" ? {} : { ...spec };
  const slug = typeof spec === "string" ? spec : String(spec?.slug ?? "");
  const entry = catalog.find((action) => action.slug === slug);
  if (!entry) throw new Error(`class-smoke: ${classSlug} has no catalog action ${slug}`);
  delete overrides.slug;
  // Catalog entries carry no action cost (it comes from the item), so the scenario must say it.
  const actionCost = overrides.actionCost ?? entry.actionCost;
  if (actionCost == null) {
    throw new Error(`class-smoke: ${classSlug} action ${slug} needs an explicit actionCost`);
  }
  return {
    ...entry,
    id: slug,
    name: entry.name ?? titleFromSlug(slug),
    source: "class-curated",
    traits: [...(entry.traits ?? [])],
    available: true,
    ...overrides,
    actionCost,
    activityProfile: { ...(entry.activityProfile ?? {}), ...(overrides.activityProfile ?? {}) },
  };
}

function enemyTarget(enemy) {
  const hp = Number(enemy.hp ?? 30);
  const maxHp = Number(enemy.maxHp ?? hp);
  return {
    type: "enemy",
    conditions: conditions(),
    ...enemy,
    maxHp,
    hpPercent: enemy.hpPercent ?? (maxHp > 0 ? hp / maxHp : 1),
  };
}

// Spec: `strikes` entries are {id, name, ranged, increment, reload, loaded, averageDamage}; `loaded: false`
// is an empty reload weapon (startsUnloaded, needs a Reload). `actions` entries are a catalog slug
// plus a required actionCost: {slug, actionCost, ...overrides}. Strikes may add `traits` (["unarmed"] for a
// Flurry). `spells` are hand-written damaging spells ({slug, actionCost, isCantrip, rank, averageDamage, range}).
// `allies` are context allies (wounded ones give heals a suggestedTarget).
export function smokeScenario({
  id,
  classSlug,
  subclassSlug = null,
  level,
  hpPercent = 1,
  enemies = [],
  allies = [],
  strikes = [],
  spells = [],
  actions = [],
  resources = {},
  effects = [],
  battleForm = false,
  combatState = null,
  expect = {},
}) {
  const catalog = CATALOG_BY_CLASS[classSlug];
  if (!Array.isArray(catalog) || !catalog.length) {
    throw new Error(`class-smoke: ${classSlug} has no catalog signature actions (core loop unknown)`);
  }
  const targets = enemies.map(enemyTarget);
  const allyTargets = allies.map((ally) => ({ type: "ally", conditions: conditions(), ...ally }));
  const profile = {
    actorType: "character",
    level,
    speed: 25,
    hpPercent,
    conditions: conditions(),
    skills: {},
    attackBonus: level + 10,
    classSlug,
    subclassSlug,
    resources: { ...resources },
    // Active effects on the actor, as the live reader gives them ({slug, name}); an already-worn battle form is one.
    // pf2e's actor.flags.pf2e.battleForm (set by a polymorph battle form's BattleForm rule element), as the reader exposes it.
    ...(battleForm ? { battleForm: true } : {}),
    // The reader's combat state (e.g. a manifested eidolon), as combat-context gives it.
    ...(combatState ? { combatState } : {}),
    effects: effects.map((effect) => (typeof effect === "string" ? { slug: effect, name: effect } : effect)),
  };
  const context = {
    isGM: true,
    actor: { id: `smoke-${classSlug}`, name: titleFromSlug(classSlug), profile },
    profile,
    targets,
    battlefield: { targets, enemies: targets, allies: allyTargets },
    allies: allyTargets,
  };
  const candidates = [
    ...strikes.map(strikeCandidate),
    ...spells.map(spellCandidate),
    ...actions.map((spec) => catalogCandidate(classSlug, catalog, spec)),
  ];
  // Like live buildCandidates: every action is scored against the same unscored sibling list, the
  // whole scored result is kept (suggestedTarget, reason...), and rejected or unavailable ones drop.
  const scored = candidates
    .filter((candidate) => candidate.available !== false)
    .map((candidate) => scoreCandidate(context, candidate, [], candidates))
    .filter((candidate) => candidate.score > REJECTED_SCORE);
  return { id, context, candidates: scored, expect };
}
