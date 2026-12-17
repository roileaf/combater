/* global Actor, ChatMessage, Folder, JournalEntry */
// Dev-only class sweep: every PF2e class and subclass, built at a given level, fights level-matched
// enemy groups through the live-autofill battle harness (every turn takes its top Auto-fill plan,
// real rolls resolve it). Run in the browser of a throwaway world as GM:
//
//   const sweep = await import("/modules/pf2e-combater/scripts/dev/class-sweep/sweep.js");
//   await sweep.runClassSweep({ levels: [5, 11] });
//
// Each fight's log is saved to the journal "Combater Class Sweep" (one page per fight), so results
// survive a reload, and kept in window.__classSweep.
import { addSpellcasting, compendiumItem, withLearnSpellBypass, withPresetChoices } from "../live-autofill/suite.js";
import { runAutofillBattle } from "../live-autofill/battle.js";

// The feat-less baseline run kept these names; runs with feats go to "<name> (feats)".
let FOLDER_NAME = "Combater Class Sweep (feats)";
let JOURNAL_NAME = "Combater Class Sweep (feats)";
export function useSweepName(name) {
  FOLDER_NAME = name;
  JOURNAL_NAME = name;
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Each class: its subclass question (as PF2e's prompt words it) and the tag its options carry.
const SUBCLASS_TAGS = {
  sorcerer: "sorcerer-bloodline", inventor: "inventor-innovation", bard: "bard-muse", investigator: "investigator-methodology",
  druid: "druid-order", animist: "animistic-practice", cleric: "cleric-doctrine", magus: "magus-hybrid-study",
  psychic: "psychic-conscious-mind", rogue: "rogue-racket", kineticist: "kineticist-kinetic-gate", wizard: "wizard-arcane-school",
  alchemist: "alchemist-research-field", thaumaturge: "thaumaturge-implement", barbarian: "barbarian-instinct",
  ranger: "ranger-hunters-edge", summoner: "summoner-eidolon", gunslinger: "gunslinger-way", witch: "witch-patron",
  oracle: "oracle-mystery", swashbuckler: "swashbuckler-style", necromancer: "necromancer-fatal-method", champion: "champion-cause",
};

// How each class fights: key attribute, armor, weapons. Casters: tradition (null = read it from the
// built character: patron, bloodline, eidolon), prepared or spontaneous, full or bounded slots.
const CLASSES = {
  alchemist: { key: "int", armor: "Studded Leather Armor", weapons: [["Crossbow", 2]], ammo: ["Bolts", 40], bombs: true },
  animist: { key: "wis", armor: "Leather Armor", weapons: [["Staff", 1]], casting: { tradition: "divine", prepared: "prepared" } },
  barbarian: { key: "str", armor: "Hide Armor", weapons: [["Greataxe", 2]] },
  bard: { key: "cha", armor: "Leather Armor", weapons: [["Rapier", 1]], casting: { tradition: "occult", prepared: "spontaneous" } },
  champion: { key: "str", armor: "Full Plate", weapons: [["Longsword", 1], ["Steel Shield", 1]] },
  cleric: { key: "wis", armor: "Leather Armor", weapons: [["Mace", 1]], casting: { tradition: "divine", prepared: "prepared" } },
  commander: { key: "int", armor: "Breastplate", weapons: [["Longsword", 1], ["Steel Shield", 1]] },
  druid: { key: "wis", armor: "Leather Armor", weapons: [["Staff", 1]], casting: { tradition: "primal", prepared: "prepared" } },
  exemplar: { key: "str", armor: "Hide Armor", weapons: [] },
  fighter: { key: "str", armor: "Full Plate", weapons: [["Greatsword", 2]] },
  guardian: { key: "str", armor: "Full Plate", weapons: [["Warhammer", 1], ["Steel Shield", 1]] },
  gunslinger: { key: "dex", armor: "Studded Leather Armor", weapons: [["Arquebus", 2]], ammo: ["Rounds (Arquebus)", 40] },
  inventor: { key: "int", armor: "Breastplate", weapons: [["Warhammer", 1]] },
  investigator: { key: "int", armor: "Studded Leather Armor", weapons: [["Rapier", 1]] },
  kineticist: { key: "con", armor: "Leather Armor", weapons: [] },
  magus: { key: "str", armor: "Breastplate", weapons: [["Greatsword", 2]], casting: { tradition: "arcane", prepared: "prepared", bounded: true } },
  monk: { key: "str", armor: null, weapons: [] },
  necromancer: { key: "int", armor: null, weapons: [["Staff", 1]], casting: { tradition: "occult", prepared: "prepared" } },
  oracle: { key: "cha", armor: "Leather Armor", weapons: [["Spear", 1]], casting: { tradition: "divine", prepared: "spontaneous" } },
  psychic: { key: "cha", armor: null, weapons: [["Staff", 1]], casting: { tradition: "occult", prepared: "spontaneous" } },
  ranger: { key: "dex", armor: "Studded Leather Armor", weapons: [["Longbow", 2]], ammo: ["Arrows", 60] },
  rogue: { key: "dex", armor: "Studded Leather Armor", weapons: [["Rapier", 1], ["Dagger", 0]] },
  runesmith: { key: "int", armor: "Scale Mail", weapons: [["Warhammer", 1], ["Steel Shield", 1]] },
  sorcerer: { key: "cha", armor: null, weapons: [["Staff", 1]], casting: { tradition: null, prepared: "spontaneous" } },
  summoner: { key: "cha", armor: null, weapons: [["Staff", 1]], casting: { tradition: null, prepared: "spontaneous", bounded: true } },
  swashbuckler: { key: "dex", armor: "Studded Leather Armor", weapons: [["Rapier", 1]] },
  thaumaturge: { key: "cha", armor: "Studded Leather Armor", weapons: [["Longsword", 1]] },
  witch: { key: "int", armor: null, weapons: [["Staff", 1]], casting: { tradition: null, prepared: "prepared" } },
  wizard: { key: "int", armor: null, weapons: [["Staff", 1]], casting: { tradition: "arcane", prepared: "prepared" } },
};
// Ranged or finesse fighters lead with Dexterity whatever the class's key attribute.
const DEX_SUBCLASS = /starlit span|sniper|pistolero|drifter|precision|flurry|thief|scoundrel/i;

// Spells a typical caster would bring, by name; the rest of each rank fills from the tradition's
// damaging spells. Cantrips first.
const FAVORITE_SPELLS = [
  "Electric Arc", "Ignition", "Frostbite", "Divine Lance", "Void Warp", "Telekinetic Projectile", "Gouging Claw", "Tangle Vine", "Daze", "Shield",
  "Force Barrage", "Heal", "Harm", "Fear", "Command", "Sure Strike", "Breathe Fire", "Thunderstrike", "Bless", "Runic Weapon",
  "Blazing Bolt", "Acid Grip", "Mirror Image", "Laughing Fit", "Spiritual Armament", "Noise Blast",
  "Fireball", "Lightning Bolt", "Slow", "Haste", "Heroism", "Vampiric Feast", "Organsight",
  "Vision of Death", "Fly", "Grasping Earth", "Divine Wrath", "Vital Beacon",
  "Cone of Cold", "Howling Blizzard", "Synaptic Pulse", "Banishment", "Wall of Stone",
  "Chain Lightning", "Disintegrate", "Spirit Blast", "Blade Barrier", "Phantasmal Calamity",
  "Eclipse Burst", "Volcanic Eruption", "Divine Decree", "Mask of Terror",
  "Polar Ray", "Horrid Wilting", "Earthquake", "Moment of Renewal",
  "Meteor Swarm", "Massacre", "Implosion", "Weird",
];

const ROUND = (value) => Math.round(value * 10) / 10;

function attributes(level, key) {
  const top = level >= 20 ? 7 : level >= 15 ? 6 : level >= 10 ? 5 : 4;
  const second = level >= 15 ? 4 : level >= 10 ? 3 : level >= 5 ? 3 : 2;
  const rest = level >= 10 ? 2 : 1;
  const out = { str: rest, dex: second, con: second, int: rest, wis: rest, cha: 0 };
  out[key] = top;
  if (key !== "con") out.con = second;
  return out;
}

function weaponRunes(level) {
  return {
    potency: level >= 16 ? 3 : level >= 10 ? 2 : level >= 2 ? 1 : 0,
    striking: level >= 19 ? 3 : level >= 12 ? 2 : level >= 4 ? 1 : 0,
  };
}

function armorRunes(level) {
  return {
    potency: level >= 18 ? 3 : level >= 11 ? 2 : level >= 5 ? 1 : 0,
    resilient: level >= 20 ? 3 : level >= 14 ? 2 : level >= 8 ? 1 : 0,
  };
}

// Property runes a character of this level usually has, up to the weapon's potency.
function propertyRunes(level, potency) {
  const runes = level >= 16 ? ["flaming", "shock", "frost"] : level >= 10 ? ["flaming", "shock"] : level >= 8 ? ["flaming"] : [];
  return runes.slice(0, potency);
}

function sturdyShield(level) {
  return level >= 10 ? "Sturdy Shield (Moderate)" : level >= 7 ? "Sturdy Shield (Lesser)" : level >= 4 ? "Sturdy Shield (Minor)" : null;
}

const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th"];

// A caster's scrolls (2, one rank below the top) and a wand (two below), from the spells it knows,
// the damaging ones first.
async function addScrollsAndWand(actor, level) {
  const top = Math.min(10, Math.ceil(level / 2));
  const known = actor.itemTypes.spell.filter((spell) => !spell.isCantrip && !spell.isFocusSpell && !spell.isRitual);
  const pickAt = (rank) => known.filter((spell) => spell.rank === rank)
    .sort((left, right) => Number(Object.keys(right.system.damage ?? {}).length > 0) - Number(Object.keys(left.system.damage ?? {}).length > 0))[0];
  const made = [];
  const items = [];
  for (const [kind, rank, quantity] of [["scroll", Math.max(1, top - 1), 2], ["wand", Math.max(1, top - 2), 1]]) {
    const spell = pickAt(rank) ?? pickAt(1);
    if (!spell) continue;
    const at = spell.rank;
    const template = await compendiumItem("pf2e.equipment-srd", kind === "scroll" ? `Scroll of ${ORDINAL[at]}-rank Spell` : `Magic Wand (${ORDINAL[at]}-Rank Spell)`);
    const spellData = spell.toObject();
    delete spellData._id;
    spellData.system.location = { value: null, heightenedLevel: at };
    template.name = kind === "scroll" ? `Scroll of ${spell.name} (Rank ${at})` : `Wand of ${spell.name} (Rank ${at})`;
    template.system.spell = spellData;
    template.system.quantity = quantity;
    template.system.traits.value = [...new Set([...(template.system.traits.value ?? []), ...(spell.system.traits.value ?? [])])];
    items.push(template);
    made.push(template.name);
  }
  if (items.length) await actor.createEmbeddedDocuments("Item", items);
  return made;
}

function healingPotion(level) {
  return level >= 12 ? "Healing Potion (Greater)" : level >= 6 ? "Healing Potion (Moderate)" : "Healing Potion (Lesser)";
}

function bombName(level) {
  return level >= 11 ? "Alchemist's Fire (Greater)" : level >= 3 ? "Alchemist's Fire (Moderate)" : "Alchemist's Fire (Lesser)";
}

async function folder() {
  return game.folders.find((entry) => entry.name === FOLDER_NAME && entry.type === "Actor")
    ?? Folder.create({ name: FOLDER_NAME, type: "Actor" });
}

let subclassCache = null;
// Every class with its subclasses, from the system's compendiums.
export async function classRoster() {
  if (subclassCache) return subclassCache;
  const classes = await game.packs.get("pf2e.classes").getDocuments();
  const features = [...(await game.packs.get("pf2e.classfeatures").getIndex({ fields: ["system.traits"] })),
    ...(await game.packs.get("pf2e.feats-srd").getIndex({ fields: ["system.traits"] }))];
  subclassCache = classes.map((cls) => {
    const tag = SUBCLASS_TAGS[cls.slug];
    const subclasses = tag ? [...new Set(features
      .filter((entry) => (entry.system?.traits?.otherTags ?? []).includes(tag) && entry.system?.traits?.rarity !== "unique")
      .map((entry) => entry.name))].sort() : [];
    return { slug: cls.slug, name: cls.name, id: cls.id, subclasses: subclasses.length ? subclasses : [null] };
  }).filter((entry) => CLASSES[entry.slug]).sort((left, right) => left.slug.localeCompare(right.slug));
  return subclassCache;
}

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The caster's tradition when the subclass sets it: witch patron, sorcerer bloodline, eidolon.
function builtTradition(actor, fallback) {
  const witch = actor.system?.proficiencies?.aliases?.witch;
  if (witch) return witch;
  const eidolon = actor.flags?.system?.eidolon?.tradition ?? actor.flags?.pf2e?.eidolon?.tradition;
  if (eidolon) return eidolon;
  for (const item of actor.items) {
    if (!/^Bloodline/i.test(item.name)) continue;
    const text = String(item.system?.description?.value ?? "").replace(/<[^>]+>/g, " ");
    const named = text.match(/Tradition\s*:?\s*(arcane|divine|occult|primal)/i)?.[1];
    if (named) return named.toLowerCase();
    const rule = JSON.stringify(item.system?.rules ?? []).match(/spellcasting:tradition:(arcane|divine|occult|primal)/)?.[1];
    if (rule) return rule;
  }
  return fallback ?? "arcane";
}

// Community class guides (guides/<class>.json, researched from RPGBOT, Gortle's and build threads):
// per class and subclass, the feats, gear and spells players actually take. A subclass entry is
// merged over the class default; its per-level class feat list replaces the default's for that level.
const GUIDE_ROOT = "/modules/pf2e-combater/scripts/dev/class-sweep/guides";
const guideCache = new Map();
let activeGuideSpells = [];

async function loadGuide(classSlug) {
  if (guideCache.has(classSlug)) return guideCache.get(classSlug);
  let guide = null;
  try {
    const response = await fetch(`${GUIDE_ROOT}/${classSlug}.json`, { cache: "no-store" });
    if (response.ok) guide = await response.json();
  } catch { guide = null; }
  guideCache.set(classSlug, guide);
  return guide;
}

export async function guideFor(classSlug, subclass) {
  const guide = await loadGuide(classSlug);
  if (!guide) return null;
  const base = guide.default ?? {};
  const own = guide.subclasses?.[subclass ?? "null"] ?? {};
  const list = (key) => [...(own[key] ?? []), ...(base[key] ?? [])];
  return {
    ...base,
    ...own,
    classFeats: { ...(base.classFeats ?? {}), ...(own.classFeats ?? {}) },
    skillFeats: list("skillFeats"),
    generalFeats: list("generalFeats"),
    ancestryFeats: list("ancestryFeats"),
    spells: list("spells"),
    sources: guide.sources ?? [],
  };
}

// Ammunition for a launcher, first name that exists in the compendium.
function ammoCandidates(weaponName) {
  if (/crossbow/i.test(weaponName)) return ["Bolts"];
  if (/bow/i.test(weaponName)) return ["Arrows"];
  if (/sling/i.test(weaponName)) return ["Sling Bullets"];
  if (/arquebus|musket|pistol|cannon|rifle|blunderbuss|pepperbox|gun|firearm|dragon mouth|jezail|harmona|flintlock/i.test(weaponName)) {
    return [`Rounds (${weaponName})`, "Rounds (Arquebus)", "Black Powder (Dose or Round)", "Black Powder"];
  }
  return [];
}

let spellIndex = null;
async function spellsFor(tradition, rank, count) {
  spellIndex ??= await game.packs.get("pf2e.spells-srd").getIndex({ fields: ["system.level", "system.traits", "system.damage", "system.ritual"] });
  const fits = spellIndex.filter((entry) => {
    const traits = entry.system?.traits?.value ?? [];
    const traditions = entry.system?.traits?.traditions ?? [];
    const isCantrip = traits.includes("cantrip");
    if (traits.includes("focus") || entry.system?.ritual) return false;
    if ((entry.system?.traits?.rarity ?? "common") !== "common") return false;
    if (!traditions.includes(tradition)) return false;
    return rank === 0 ? isCantrip : !isCantrip && Number(entry.system?.level?.value) === rank;
  });
  const favorites = [...activeGuideSpells, ...FAVORITE_SPELLS];
  const favorite = (name) => {
    const index = favorites.indexOf(name);
    return index < 0 ? Infinity : index;
  };
  const damaging = (entry) => Object.keys(entry.system?.damage ?? {}).length > 0;
  return fits.sort((left, right) => favorite(left.name) - favorite(right.name)
    || Number(damaging(right)) - Number(damaging(left)) || left.name.localeCompare(right.name))
    .slice(0, count).map((entry) => entry.name);
}

async function casting(actor, spec, level, key) {
  const tradition = spec.tradition ?? builtTradition(actor, null);
  const top = Math.min(10, Math.ceil(level / 2));
  const ranks = spec.bounded ? [Math.max(1, top - 1), top] : Array.from({ length: top }, (_, i) => i + 1);
  const spells = { 0: await spellsFor(tradition, 0, 5) };
  const slots = { 0: 5 };
  for (const rank of ranks) {
    const count = spec.bounded ? 2 : rank === top && level % 2 === 1 ? 2 : 3;
    spells[rank] = await spellsFor(tradition, rank, count);
    slots[rank] = count;
  }
  for (const [rank, names] of Object.entries(spells)) if (!names.length) delete spells[rank];
  await addSpellcasting(actor, { name: `${actor.class?.name ?? "Class"} Spellcasting`, tradition, prepared: spec.prepared, ability: key, spells, slots });
  return tradition;
}

// Focus spells every member of the class starts with, which no feature links to by UUID.
const BASE_FOCUS = {
  bard: ["Courageous Anthem", "Counter Performance"],
  champion: ["Lay on Hands"],
  summoner: ["Boost Eidolon", "Evolution Surge"],
};
const FOCUS_SOURCE = /spells?$|composition|devotion|hex|conflux|link|warding|order|mystery|bloodline|school|patron|mind|study|cause/i;
const DEFAULT_TRADITION = { champion: "divine", monk: "occult", ranger: "primal", magus: "arcane", gunslinger: "arcane", thaumaturge: "occult" };

// PF2e leaves focus spells for the player to add: take the ones the subclass and class features link
// to (initial ones: cantrips and rank 1), plus the class's own, in a focus entry with its pool.
async function addFocusSpells(actor, classSlug, subclass, tradition, key) {
  const pack = game.packs.get("pf2e.spells-srd");
  const ids = new Set();
  for (const item of actor.itemTypes.feat) {
    const isSource = (subclass && item.name.toLowerCase().includes(subclass.toLowerCase().replace(/^bloodline:\s*/, ""))) || FOCUS_SOURCE.test(item.name);
    if (!isSource) continue;
    for (const match of String(item.system?.description?.value ?? "").matchAll(/Compendium\.pf2e\.spells-srd\.Item\.([A-Za-z0-9]{16})/g)) ids.add(match[1]);
  }
  const index = await pack.getIndex();
  const base = new Set();
  for (const name of BASE_FOCUS[classSlug] ?? []) {
    const entry = index.find((spell) => spell.name === name);
    if (entry) { ids.add(entry._id); base.add(entry._id); }
  }
  const spells = { 0: [], 1: [] };
  for (const id of ids) {
    const spell = await pack.getDocument(id).catch(() => null);
    if (!spell) continue;
    const traits = spell.system?.traits?.value ?? [];
    if (!traits.includes("focus") && !base.has(id)) continue;
    const isCantrip = traits.includes("cantrip");
    if (!isCantrip && Number(spell.system?.level?.value) > 1) continue;
    const bucket = isCantrip ? spells[0] : spells[1];
    if (bucket.length < 3 && !bucket.includes(spell.name)) bucket.push(spell.name);
  }
  if (!spells[0].length && !spells[1].length) return [];
  if (!spells[0].length) delete spells[0];
  if (!spells[1]?.length) delete spells[1];
  await addSpellcasting(actor, { name: "Focus Spells", tradition: tradition ?? DEFAULT_TRADITION[classSlug] ?? "occult", prepared: "focus", ability: key, spells });
  const points = Math.min(3, Math.max(1, spells[1]?.length ?? 0));
  await actor.update({ "system.resources.focus": { value: points, max: points } });
  return [...(spells[0] ?? []), ...(spells[1] ?? [])];
}

// ---- Feats ------------------------------------------------------------------------------------
// Every feat slot the class has up to the build's level gets a feat the character qualifies for
// (pf2e-leveler's prerequisite checker, copied into the throwaway server), picked the way a
// combat-minded player would: the class's staple combat feats first, then feats tied to the
// subclass, then active ones (actions, reactions) over passives, then the highest level allowed.
const LEVELER = "/modules/pf2e-leveler/scripts";

// Staples people actually take, by class. Names that are not in the compendium are skipped.
const STAPLE_FEATS = {
  barbarian: ["Sudden Charge", "Raging Intimidation", "Swipe", "Attack of Opportunity", "Furious Finish", "Knockback", "Thrash", "Shake It Off", "Come and Get Me", "Sudden Leap", "Spirits' Interference", "Whirlwind Strike"],
  fighter: ["Sudden Charge", "Power Attack", "Intimidating Strike", "Lunge", "Knockdown", "Furious Focus", "Brutal Finish", "Combat Grab", "Certain Strike", "Agile Grace", "Whirlwind Strike", "Guiding Finish", "Improved Knockdown"],
  champion: ["Shield Warden", "Divine Grace", "Smite", "Aura of Courage", "Mercy", "Expand Aura", "Divine Health", "Ranged Reprisal", "Quick Shield Block", "Shield of Reckoning"],
  guardian: ["Shoulder Check", "Hampering Stance", "Intercept Foe", "Taunting Strike", "Disarming Block", "Shield Wallop", "Larger Than Life"],
  rogue: ["Twin Feint", "Nimble Dodge", "You're Next", "Gang Up", "Opportune Backstab", "Sly Striker", "Precise Debilitations", "Head Stomp", "Mobile Shot Stance", "Tumble Behind"],
  ranger: ["Hunted Shot", "Monster Hunter", "Running Reload", "Hunter's Aim", "Far Shot", "Warden's Boon", "Disrupt Prey", "Skirmish Strike", "Penetrating Shot", "Triple Shot"],
  monk: ["Mountain Stance", "Stunning Fist", "Flying Kick", "Wild Winds Initiate", "Qi Rush", "Whirling Throw", "Wind Jump", "Stunning Blows", "Tiger Stance", "Crane Stance"],
  swashbuckler: ["Flying Blade", "Nimble Dodge", "Twin Feint", "Opportune Riposte", "Unbalancing Finisher", "Bleeding Finisher", "Precise Finisher", "Agile Maneuvers"],
  investigator: ["Takedown Expert", "That's Odd", "Detective's Readiness", "Clue Them All In", "Plot the Future", "Just As Planned"],
  magus: ["Sustaining Steel", "Force Fang", "Cascade Countermeasure", "Expansive Spellstrike", "Spirit Sheath", "Dispelling Spellstrike", "Disrupting Strikes", "Hasted Assault"],
  bard: ["Lingering Composition", "Reach Spell", "Inspire Competence", "Song of Strength", "Harmonize", "Inspire Defense", "Dirge of Doom", "Fortissimo Composition", "Courageous Advance", "Courageous Assault", "Rallying Anthem"],
  cleric: ["Healing Hands", "Reach Spell", "Communal Healing", "Divine Infusion", "Channel Smite", "Cast Down", "Emblazon Armament", "Selective Energy", "Warpriest's Armor", "Martyr", "Healing Font"],
  druid: ["Reach Spell", "Untamed Form", "Widen Spell", "Form Control", "Leshy Familiar", "Steady Spellcasting", "Elemental Summons", "Insect Shape", "Ferocious Shape"],
  sorcerer: ["Reach Spell", "Dangerous Sorcery", "Widen Spell", "Steady Spellcasting", "Bespell Strikes", "Energy Fusion", "Overwhelming Energy", "Quickened Casting"],
  wizard: ["Reach Spell", "Widen Spell", "Steady Spellcasting", "Bespell Strikes", "Linked Focus", "Split Shot", "Energy Fusion", "Overwhelming Energy", "Quickened Casting"],
  witch: ["Cackle", "Reach Spell", "Widen Spell", "Steady Spellcasting", "Witch's Charge", "Ceremonial Knife", "Basic Lesson", "Greater Lesson", "Murksight"],
  oracle: ["Reach Spell", "Widen Spell", "Steady Spellcasting", "Divine Access", "Mysterious Breadth", "Domain Acumen"],
  psychic: ["Reach Spell", "Widen Spell", "Steady Spellcasting", "Warp Step", "Brain Drain", "Parallel Breakthrough"],
  summoner: ["Tandem Movement", "Ostentatious Arrival", "Reach Spell", "Steady Spellcasting", "Tandem Strike", "Furious Strike", "Eidolon's Opportunity"],
  kineticist: ["Tumbling Strike", "Flying Flame", "Ocean's Balm", "Hail of Splinters", "Timber Sentinel", "Kinetic Activation", "Elemental Blast", "Rebuke", "Thermal Nimbus", "Hurricane Strike"],
  gunslinger: ["Hit the Dirt!", "Warning Shot", "Black Powder Boost", "Sword and Pistol", "Paired Shots", "Running Reload", "Pistol Twirl", "Defiant Death"],
  inventor: ["Explosive Leap", "Tamper", "Megavolt", "Reactive Shield", "Overdrive", "Visual Fidelity", "Haphazard Repair", "Searing Restoration"],
  alchemist: ["Quick Bomber", "Far Lobber", "Alchemical Familiar", "Calculated Splash", "Debilitating Bomb", "Expanded Splash", "Sticky Bomb", "Combine Elixirs"],
  thaumaturge: ["Ammunition Thaumaturgy", "Esoteric Warden", "Root to Life", "Divine Disharmony", "Instructive Strike", "Turn Away Misfortune", "Shared Warding", "Thaumaturge's Demesne"],
  exemplar: ["Leaping Dash", "Rally", "Restore Glory", "Unfailing Bow", "Mighty Bulwark", "Gaze Sharp as Steel", "Victor's Wreath"],
  commander: ["Plant Banner", "Combat Assessment", "Battle-Hardened Companion", "Officer's Medical Training", "Defensive Swap", "Rapid Assessment"],
  animist: ["Channeler's Stance", "Reach Spell", "Steady Spellcasting", "Relinquish Control", "Living Spirits"],
  necromancer: ["Reach Spell", "Steady Spellcasting", "Bone Spear", "Necrotic Infusion", "Grave Strike"],
  runesmith: ["Runic Impression", "Trace in the Air", "Fortifying Knock", "Drawn In Red", "Engrave Runes"],
};
const STAPLE_SKILL = ["Battle Medicine", "Intimidating Glare", "Battle Cry", "Continual Recovery", "Kip Up", "Titan Wrestler", "Quick Jump", "Rapid Mantel", "Terrified Retreat", "Powerful Leap", "Ward Medic", "Robust Recovery", "Scare to Death", "Cat Fall", "Quick Intimidation"];
const STAPLE_GENERAL = ["Toughness", "Incredible Initiative", "Fleet", "Diehard", "Shield Block", "Feather Step", "Ancestral Paragon"];
const STAPLE_ANCESTRY = ["Haughty Obstinacy", "Cooperative Nature", "Clever Improviser", "Adaptive Vision", "Cooperative Soul", "Advanced General Training", "Bounce Back", "Incredible Improvisation", "Heroic Presence"];
// Feats that hand out another choice (a whole new feat, a companion) the sweep can't follow sensibly.
const AVOID_FEAT = /^(Natural Ambition|General Training|Ancestral Paragon|Animal Companion|Familiar|.*Dedication)$/i;
const AVOID_TEXT = /animal companion|your familiar|\bmount\b|downtime/i;

let featCache = null;
async function featTools() {
  if (featCache) return featCache;
  const [buildState, prereqs, docs] = await Promise.all([
    import(`${LEVELER}/plan/build-state.js`), import(`${LEVELER}/prerequisites/prerequisite-checker.js`),
    game.packs.get("pf2e.feats-srd").getDocuments({ type: "feat" }),
  ]);
  const common = docs.filter((feat) => (feat.system?.traits?.rarity ?? "common") === "common");
  featCache = { buildState, prereqs, feats: common };
  return featCache;
}

function featText(feat) {
  return `${(feat.system?.prerequisites?.value ?? []).map((entry) => entry.value).join("; ")}`;
}

// How the build fights, from its gear: feats for another style score low.
function fightingStyle(spec) {
  const names = spec.weapons.map(([name]) => name);
  return {
    ranged: names.some((name) => /bow|crossbow|arquebus|musket|pistol/i.test(name)),
    shield: names.some((name) => /shield/i.test(name)),
    twoHanded: spec.weapons.some(([, hands]) => hands === 2),
  };
}

const RANGED_TEXT = /\branged\b|\bbows?\b|crossbow|firearm|reload|\bthrown\b|\bshots?\b/i;
const TWO_WEAPON_TEXT = /two weapons|each hand|free hand|wielding two|dual-wield|agile weapon/i;

function featScore(feat, staples, subclassWords, style, guided = null) {
  const traits = feat.system?.traits?.value ?? [];
  if (traits.includes("dedication") || traits.includes("archetype") || AVOID_FEAT.test(feat.name)) return -Infinity;
  // A guide's pick for this slot comes first, in the guide's order; any other guide pick next.
  if (guided) {
    const slotIndex = guided.slot.indexOf(feat.name);
    if (slotIndex >= 0) return 1000 - slotIndex;
    if (guided.any.has(feat.name)) return 500 + Number(feat.system?.level?.value ?? 0);
  }
  if (traits.includes("downtime") || traits.includes("exploration")) return -Infinity;
  const description = String(feat.system?.description?.value ?? "").replace(/<[^>]+>/g, " ");
  const head = `${feat.name} ${featText(feat)} ${description.slice(0, 300)}`;
  let score = Number(feat.system?.level?.value ?? 0) * 0.5;
  if (style) {
    if (!style.ranged && RANGED_TEXT.test(head)) score -= 25;
    if (style.ranged && /\bmelee\b/i.test(head) && !RANGED_TEXT.test(head)) score -= 15;
    if (!style.shield && /\bshields?\b/i.test(head)) score -= 30;
    if (style.twoHanded && TWO_WEAPON_TEXT.test(head)) score -= 20;
  }
  const staple = staples.indexOf(feat.name);
  if (staple >= 0) score += 30 - staple * 0.5;
  const prereq = featText(feat).toLowerCase();
  if (subclassWords.some((word) => prereq.includes(word))) score += 12;
  const action = feat.system?.actionType?.value;
  if (["action", "reaction", "free"].includes(action)) score += 5;
  if (traits.some((trait) => ["flourish", "press", "open", "stance", "attack", "metamagic"].includes(trait))) score += 1;
  if (AVOID_TEXT.test(description)) score -= 8;
  return score;
}

async function addFeats(actor, classSlug, subclass, level, dir, guide = null, spec = CLASSES[classSlug]) {
  const { buildState, prereqs, feats } = await featTools();
  const style = fightingStyle(spec);
  const guideClassAll = new Set(Object.values(guide?.classFeats ?? {}).flat());
  const guidedFor = (kind, at) => {
    if (!guide) return null;
    if (kind === "class") return { slot: guide.classFeats?.[String(at)] ?? [], any: guideClassAll };
    const list = guide[`${kind}Feats`] ?? [];
    return { slot: list, any: new Set() };
  };
  const levels = actor.class?.system ?? {};
  const subclassWords = subclass ? [subclass.toLowerCase().replace(/^bloodline:\s*|^school of\s*|^way of the\s*/i, "").replace(/\s+(instinct|methodology|order|innovation|eidolon|gate)$/i, "")] : [];
  const slots = [
    ...(levels.ancestryFeatLevels?.value ?? []).map((at) => ["ancestry", at]),
    ...(levels.classFeatLevels?.value ?? []).map((at) => ["class", at]),
    ...(levels.generalFeatLevels?.value ?? []).map((at) => ["general", at]),
    ...(levels.skillFeatLevels?.value ?? []).map((at) => ["skill", at]),
  ].filter(([, at]) => at <= level).sort((left, right) => left[1] - right[1]);
  // Kineticist impulses belong to an element: only the character's own gates.
  const ELEMENTS = ["air", "earth", "fire", "metal", "water", "wood"];
  const elements = new Set(actor.itemTypes.feat.map((item) => item.name.match(/^(\w+) Gate$/i)?.[1]?.toLowerCase()).filter(Boolean));
  const picked = [];
  for (const [kind, at] of slots) {
    const owned = new Set(actor.items.filter((item) => item.type === "feat").map((item) => item.slug ?? item.name));
    const state = buildState.computeBuildState(actor, { classSlug, levels: {} }, level);
    const staples = kind === "class" ? STAPLE_FEATS[classSlug] ?? [] : kind === "skill" ? STAPLE_SKILL : kind === "general" ? STAPLE_GENERAL : STAPLE_ANCESTRY;
    const fits = feats.filter((feat) => {
      if (feat.system?.category !== kind || Number(feat.system?.level?.value) > at) return false;
      if (owned.has(feat.slug ?? feat.name)) return false;
      const traits = feat.system?.traits?.value ?? [];
      if (kind === "class" && !traits.includes(classSlug)) return false;
      const featElements = traits.filter((trait) => ELEMENTS.includes(trait));
      if (elements.size && featElements.length && !featElements.some((element) => elements.has(element))) return false;
      if (kind === "ancestry" && !traits.includes("human")) return false;
      return true;
    });
    const ranked = fits.map((feat) => [feat, featScore(feat, staples, subclassWords, style, guidedFor(kind, at))])
      .filter(([, score]) => score > -Infinity)
      .sort((left, right) => right[1] - left[1] || left[0].name.localeCompare(right[0].name));
    const choice = ranked.find(([feat]) => {
      try { return prereqs.checkPrerequisites(feat, state).met; } catch { return false; }
    })?.[0];
    if (!choice) { picked.push(`${kind}-${at}: (none)`); continue; }
    const data = choice.toObject();
    data.system.location = `${kind}-${at}`;
    await withPresetChoices(dir, [], () => actor.createEmbeddedDocuments("Item", [data]));
    const fromGuide = guidedFor(kind, at);
    const source = fromGuide && (fromGuide.slot.includes(choice.name) || fromGuide.any.has(choice.name)) ? " [guide]" : "";
    picked.push(`${kind}-${at}: ${choice.name}${source}`);
  }
  return picked;
}

// One character: ancestry, heritage, background, the class with every feature it grants by this
// level (the subclass question answered), attributes, skills, gear with runes for the level, and
// spells for casters. No class or skill feats: the class's own features only.
export async function buildCharacter(classEntry, subclass, level, { withFeats = true, useGuides = true } = {}) {
  const guide = useGuides ? await guideFor(classEntry.slug, subclass) : null;
  const base = CLASSES[classEntry.slug];
  const guideWeapons = Array.isArray(guide?.weapons) && (guide.weapons.length || classEntry.slug === "monk") ? guide.weapons : null;
  const launcher = guideWeapons?.find(([name]) => ammoCandidates(name).length)?.[0];
  const spec = {
    ...base,
    ...(guideWeapons ? { weapons: guideWeapons } : {}),
    ...(guide && "armor" in guide ? { armor: guide.armor } : {}),
    ...(guideWeapons ? { ammo: launcher ? [ammoCandidates(launcher), /bow/i.test(launcher) ? 60 : 40] : null } : {}),
  };
  activeGuideSpells = guide?.spells ?? [];
  const key = guide?.keyAttribute ?? (DEX_SUBCLASS.test(subclass ?? "") ? "dex" : spec.key);
  const short = subclass ? subclass.replace(/^(Bloodline|School of|Way of the)\s*:?\s*/i, "").replace(/\s+(Instinct|Methodology|Order|Innovation|Eidolon|Gate)$/i, "") : "";
  const label = `${classEntry.name}${short ? ` ${short}` : ""} ${level}`;
  const dir = await folder();
  const existing = game.actors.find((actor) => actor.name === label && actor.folder?.id === dir.id);
  if (existing) return existing;
  const abilities = Object.fromEntries(Object.entries(attributes(level, key)).map(([attribute, mod]) => [attribute, { mod }]));
  const actor = await Actor.create({
    name: label, type: "character", folder: dir.id,
    prototypeToken: { actorLink: false, name: label },
    system: { details: { level: { value: level } }, build: { attributes: { manual: true } }, abilities },
  });
  const presets = subclass ? [[/./, new RegExp(`^${escapeRegex(subclass)}$`, "i")]] : [];
  await withLearnSpellBypass(actor, () => withPresetChoices(dir, presets, async () => {
    const add = async (data) => actor.createEmbeddedDocuments("Item", [data]);
    await add(await compendiumItem("pf2e.ancestries", "Human"));
    await add(await compendiumItem("pf2e.heritages", "Skilled Human"));
    await add(await compendiumItem("pf2e.backgrounds", "Martial Disciple"));
    await add((await game.packs.get("pf2e.classes").getDocument(classEntry.id)).toObject());
  }));
  const skillRank = level >= 15 ? 4 : level >= 7 ? 3 : level >= 3 ? 2 : 1;
  await actor.update({
    "system.skills.athletics.rank": skillRank, "system.skills.intimidation.rank": skillRank,
    "system.skills.acrobatics.rank": Math.max(1, skillRank - 1), "system.skills.medicine.rank": Math.max(1, skillRank - 1),
    "system.skills.arcana.rank": 1, "system.skills.religion.rank": 1, "system.skills.nature.rank": 1, "system.skills.occultism.rank": 1,
  });
  const feats = withFeats ? await addFeats(actor, classEntry.slug, subclass, level, dir, guide, spec) : [];
  const gear = [];
  const runes = weaponRunes(level);
  const property = propertyRunes(level, runes.potency);
  // Monks fight unarmed: their runes sit on handwraps.
  const weapons = classEntry.slug === "monk" ? [["Handwraps of Mighty Blows", 0]] : spec.weapons;
  // Two hands in all (a crossbow and a dagger can't both be held); a bomber keeps one free to draw.
  const handLimit = spec.bombs ? 1 : 2;
  let handsUsed = 0;
  for (const [name, listedHands] of weapons) {
    const hands = listedHands && handsUsed + listedHands <= handLimit ? listedHands : 0;
    handsUsed += hands;
    const isShield = /shield/i.test(name);
    let item;
    try { item = await compendiumItem("pf2e.equipment-srd", isShield ? sturdyShield(level) ?? name : name); }
    catch { continue; }
    if (item.type === "weapon" || /Handwraps/.test(name)) {
      item.system.runes = { ...(item.system.runes ?? {}), potency: runes.potency, striking: runes.striking, property };
    }
    const worn = /Handwraps/.test(name);
    item.system.equipped = { ...(item.system.equipped ?? {}), carryType: hands ? "held" : "worn", handsHeld: hands, ...(worn ? { invested: true, inSlot: true } : {}) };
    gear.push(item);
  }
  const elixir = await compendiumItem("pf2e.equipment-srd", level >= 9 ? "Elixir of Life (Moderate)" : level >= 5 ? "Elixir of Life (Lesser)" : "Elixir of Life (Minor)");
  gear.push(elixir);
  if (key === "dex" && !spec.bombs) {
    const vial = await compendiumItem("pf2e.equipment-srd", level >= 11 ? "Frost Vial (Greater)" : level >= 3 ? "Frost Vial (Moderate)" : "Frost Vial (Lesser)");
    vial.system.quantity = 2;
    gear.push(vial);
  }
  if (spec.armor) {
    const armor = await compendiumItem("pf2e.equipment-srd", spec.armor).catch(() => compendiumItem("pf2e.equipment-srd", base.armor));
    armor.system.runes = { ...(armor.system.runes ?? {}), ...armorRunes(level) };
    armor.system.equipped = { ...(armor.system.equipped ?? {}), carryType: "worn", inSlot: true };
    gear.push(armor);
  }
  if (spec.ammo) {
    for (const ammoName of [spec.ammo[0]].flat()) {
      const ammo = await compendiumItem("pf2e.equipment-srd", ammoName).catch(() => null);
      if (!ammo) continue;
      ammo.system.quantity = spec.ammo[1];
      gear.push(ammo);
      break;
    }
  }
  if (spec.bombs) {
    const bomb = await compendiumItem("pf2e.equipment-srd", bombName(level));
    bomb.system.quantity = 6;
    gear.push(bomb);
  }
  const potion = await compendiumItem("pf2e.equipment-srd", healingPotion(level));
  potion.system.quantity = 2;
  gear.push(potion);
  await actor.createEmbeddedDocuments("Item", gear);
  // Bows, crossbows and guns fire nothing until their ammunition is selected.
  const ammoItem = actor.items.find((item) => item.type === "ammo");
  if (ammoItem) {
    const updates = actor.itemTypes.weapon.filter((weapon) => /bow|arquebus|musket|pistol|sling/i.test(weapon.name))
      .map((weapon) => ({ _id: weapon.id, "system.selectedAmmoId": ammoItem.id }));
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  }
  let tradition = null;
  if (spec.casting) await withLearnSpellBypass(actor, async () => { tradition = await casting(actor, spec.casting, level, key); });
  const spellItems = spec.casting ? await addScrollsAndWand(actor, level) : [];
  let focus = [];
  await withLearnSpellBypass(actor, async () => { focus = await addFocusSpells(actor, classEntry.slug, subclass, tradition, key); });
  await actor.update({ "system.attributes.hp.value": actor.hitPoints.max });
  const gearNames = actor.items.filter((item) => ["weapon", "armor", "shield", "consumable", "equipment"].includes(item.type)).map((item) => `${item.name}${item.quantity > 1 ? ` x${item.quantity}` : ""}`);
  activeGuideSpells = [];
  await actor.setFlag("pf2e-combater", "classSweep", { cls: classEntry.slug, subclass, level, tradition, focus, feats, gear: gearNames, spellItems, guide: Boolean(guide) });
  return actor;
}

// Enemy groups, picked from the bestiaries by level: the creature changes from fight to fight.
export const ENEMY_GROUPS = {
  boss: { title: "Solo boss (party level +3)", slots: [[0, 3]] },
  horde: { title: "Horde (four at party level -2)", slots: [[-2, 0], [-2, 0], [-2, 0], [-2, 0]], same: true },
  casters: { title: "Spellcasters with a bodyguard", slots: [[0, 1], [0, 1], [-1, 2]], casters: true },
  mixed: { title: "Brute and two archers", slots: [[1, 2], [-1, 1], [-1, 1]], ranged: true },
};

let creatureIndex = null;
async function creatures() {
  if (creatureIndex) return creatureIndex;
  const out = [];
  for (const packId of ["pf2e.pathfinder-monster-core", "pf2e.pathfinder-npc-core"]) {
    const pack = game.packs.get(packId);
    if (!pack) continue;
    const index = await pack.getIndex({ fields: ["system.details.level", "system.traits", "system.attributes.speed"] });
    for (const entry of index) {
      const traits = entry.system?.traits?.value ?? [];
      const size = entry.system?.traits?.size?.value ?? "med";
      if (traits.some((trait) => ["swarm", "troop", "aquatic", "incorporeal"].includes(trait))) continue;
      if (["huge", "grg"].includes(size)) continue;
      out.push({ packId, id: entry._id, name: entry.name, level: Number(entry.system?.details?.level?.value), traits, npcCore: packId.includes("npc") });
    }
  }
  creatureIndex = out;
  return out;
}

const CASTER_NAME = /mage|priest|cleric|witch|necromancer|druid|sorcer|acolyte|cultist|wizard|bard|oracle|shaman|warlock|psychic|apprentice|theurge/i;
const RANGED_NAME = /archer|sniper|hunter|ranger|scout|marksman|crossbow|gunner|slinger|bowman|skirmisher/i;

async function pickCreature(level, { casters = false, ranged = false } = {}, seed = 0) {
  const all = (await creatures()).filter((entry) => entry.level === level);
  let pool = all;
  if (casters) pool = all.filter((entry) => entry.npcCore && CASTER_NAME.test(entry.name));
  else if (ranged) pool = all.filter((entry) => RANGED_NAME.test(entry.name));
  if (!pool.length) pool = all;
  if (!pool.length) return null;
  return pool[seed % pool.length];
}

async function enemyActor(pick, dir) {
  const label = `Foe ${pick.name}`;
  const existing = game.actors.find((actor) => actor.name === label && actor.folder?.id === dir.id);
  if (existing) return existing;
  const data = (await game.packs.get(pick.packId).getDocument(pick.id)).toObject();
  data.name = label;
  data.folder = dir.id;
  data.prototypeToken = { ...(data.prototypeToken ?? {}), actorLink: false, name: pick.name };
  return Actor.create(data);
}

async function enemyEntries(groupKey, level, seed, dir) {
  const group = ENEMY_GROUPS[groupKey];
  const entries = [];
  let first = null;
  for (const [index, [offset, column]] of group.slots.entries()) {
    const want = Math.max(-1, level + offset);
    const opts = { casters: group.casters && index < 2, ranged: group.ranged && index > 0 };
    const pick = group.same && first ? first : await pickCreature(want, opts, seed + index);
    if (!pick) continue;
    first ??= pick;
    const actor = await enemyActor(pick, dir);
    entries.push([`actor:${actor.id}`, 13 + column, 8 + index * 2, "enemy", { name: `${pick.name} ${index + 1}` }]);
  }
  return entries;
}

async function journal() {
  return game.journal.getName(JOURNAL_NAME) ?? JournalEntry.create({ name: JOURNAL_NAME });
}

// Per-character numbers from one fight's log.
// HP drops in step text ("Akhana 1 162→147 HP"), keyed by who lost them.
function hpDrops(steps) {
  const out = [];
  for (const step of steps) {
    for (const match of String(step).matchAll(/(?:^|[:;/]\s*)([^:;/]+?) (\d+)→(\d+) HP/g)) {
      out.push({ target: match[1].replace(/^damage:\s*/, "").trim(), amount: Math.max(0, Number(match[2]) - Number(match[3])) });
    }
  }
  return out;
}

function characterStats(log, names) {
  const stats = {};
  for (const name of names) {
    const turns = log.filter((entry) => entry.name === name && !entry.skipped);
    const steps = turns.flatMap((entry) => entry.steps ?? []);
    const damage = hpDrops(steps).filter((drop) => !names.includes(drop.target)).reduce((total, drop) => total + drop.amount, 0);
    const taken = hpDrops(log.filter((entry) => !names.includes(entry.name)).flatMap((entry) => entry.steps ?? []))
      .filter((drop) => drop.target === name).reduce((total, drop) => total + drop.amount, 0);
    stats[name] = {
      turns: turns.length,
      idle: turns.filter((entry) => !entry.steps?.length || Number(entry.score) <= 0).length,
      unspent: turns.reduce((total, entry) => total + Math.max(0, Number(entry.budget ?? 3) - Number(entry.cost ?? 0)), 0),
      wasted: steps.filter((step) => /no target|nothing to apply|timed out|no target resolved|failed|needs-choice|nobody grabbed|ERROR/i.test(step)).length,
      errors: steps.filter((step) => /ERROR/.test(step)),
      unsimulated: steps.filter((step) => /not simulated/.test(step)).length,
      damage,
      taken,
      avgPlanMs: Math.round(turns.reduce((total, entry) => total + (entry.planMs ?? 0), 0) / Math.max(1, turns.length)),
      maxPlanMs: Math.max(0, ...turns.map((entry) => entry.planMs ?? 0)),
      plans: turns.map((entry) => `R${entry.round}: ${entry.plan || "(nothing)"}`),
      down: log.some((entry) => entry.name === name && entry.skipped === "dead"),
    };
  }
  return stats;
}

const PARTY_SLOTS = [[4, 8], [4, 10], [5, 12], [5, 9]];

// A step that opens a prompt (Quick Alchemy's picker, a target choice) would wait for a person; close
// it at once and note its title, so the fight moves on and the report can say which steps needed one.
const PROMPT_CLASS = /Dialog|Prompt|Picker|Choice/i;
let promptHooks = null;
function watchPrompts() {
  if (promptHooks) return;
  const onRender = (app) => {
    const name = app?.constructor?.name ?? "";
    if (!PROMPT_CLASS.test(name) || /Sheet/i.test(name)) return;
    (globalThis.__sweepPrompts ??= []).push(`${name}: ${app.title ?? app.options?.window?.title ?? ""}`.slice(0, 120));
    setTimeout(() => app.close?.().catch?.(() => null), 150);
  };
  promptHooks = [Hooks.on("renderApplicationV2", onRender), Hooks.on("renderApplication", onRender)];
}

// The scene a fight runs on: party slots, the seeded enemy group, walls. The fixture replay reuses it.
export async function setupFight(party, groupKey, level, seed) {
  const dir = await folder();
  const enemies = await enemyEntries(groupKey, level, seed, dir);
  const t = [...party.map((actor, index) => [`actor:${actor.id}`, ...PARTY_SLOTS[index], "party", { name: actor.name }]), ...enemies];
  return { spec: { title: ENEMY_GROUPS[groupKey].title, walls: [[9, 6, 9, 7], [9, 13, 9, 14]], t }, enemies };
}

export async function runFight(party, groupKey, level, seed, { maxRounds = 3 } = {}) {
  watchPrompts();
  globalThis.__sweepPrompts = [];
  const { spec, enemies } = await setupFight(party, groupKey, level, seed);
  globalThis.__battleWalls = spec.walls;
  const started = Date.now();
  const result = await Promise.race([
    runAutofillBattle({ spec, maxRounds, playerView: true }),
    wait(8 * 60 * 1000).then(() => ({ winner: "timeout", rounds: null, log: globalThis.__battleLog ?? [] })),
  ]);
  const record = {
    level, group: groupKey, seed,
    party: party.map((actor) => ({ name: actor.name, ...(actor.getFlag("pf2e-combater", "classSweep") ?? {}) })),
    enemies: enemies.map((entry) => entry[4].name),
    winner: result.winner, rounds: result.rounds, seconds: Math.round((Date.now() - started) / 1000),
    characters: characterStats(result.log, party.map((actor) => actor.name)),
    prompts: [...globalThis.__sweepPrompts],
    log: result.log,
  };
  const book = await journal();
  await book.createEmbeddedDocuments("JournalEntryPage", [{
    name: `L${level} ${groupKey} ${party.map((actor) => actor.name).join(", ")}`.slice(0, 250),
    type: "text", text: { format: 1, content: `<pre>${foundry.utils.escapeHTML(JSON.stringify(record))}</pre>` },
  }]);
  return record;
}

// Put spent items back: quantities, uses and spell slots as built; used-up scrolls and bombs return.
async function restoreItems(actor, items) {
  if (!items) return;
  const kept = items.filter((item) => item.type !== "condition" && item.type !== "effect");
  const present = kept.filter((item) => actor.items.has(item._id));
  const missing = kept.filter((item) => !actor.items.has(item._id));
  if (present.length) await actor.updateEmbeddedDocuments("Item", present.map((item) => ({ _id: item._id, system: item.system })), { render: false }).catch(() => null);
  if (missing.length) await actor.createEmbeddedDocuments("Item", missing, { keepId: true, render: false }).catch(() => null);
}

// Everything: each level, every class and subclass in parties of four, against every enemy group.
// Fights that hung the browser's main thread on an earlier run (name prefixes).
export const FROZEN_FIGHTS = ["L13 horde Runesmith 13, Sorcerer Aberrant 13"];

// `only` limits it to class slugs; `skipDone` skips fights already in the journal.
export async function runClassSweep({ levels = [5, 11], groups = Object.keys(ENEMY_GROUPS), only = null, maxRounds = 3, partySize = 4, skip = FROZEN_FIGHTS } = {}) {
  const state = { started: new Date().toISOString(), builds: [], buildErrors: [], fights: [], done: false };
  globalThis.__classSweep = state;
  const roster = (await classRoster()).filter((entry) => !only || only.includes(entry.slug));
  const book = await journal();
  const done = new Set(book.pages.map((page) => page.name));
  for (const level of levels) {
    const builds = roster.flatMap((entry) => entry.subclasses.map((subclass) => ({ entry, subclass })));
    for (let start = 0; start < builds.length; start += partySize) {
      const party = [];
      for (const { entry, subclass } of builds.slice(start, start + partySize)) {
        try {
          const actor = await buildCharacter(entry, subclass, level);
          party.push(actor);
          state.builds.push({ level, cls: entry.slug, subclass, name: actor.name });
        } catch (error) {
          state.buildErrors.push({ level, cls: entry.slug, subclass, error: String(error?.message ?? error) });
        }
      }
      if (!party.length) continue;
      // Each fight starts fresh: spell slots, scrolls, wands, bombs and potions as built.
      const snapshots = new Map(party.map((actor) => [actor.id, actor.toObject().items]));
      for (const [groupIndex, groupKey] of groups.entries()) {
        if (globalThis.__classSweepStop) { state.stopped = true; return state; }
        const name = `L${level} ${groupKey} ${party.map((actor) => actor.name).join(", ")}`.slice(0, 250);
        if (done.has(name)) continue;
        // A fight that froze the page on an earlier run is left out and listed.
        if (skip.some((prefix) => name.startsWith(prefix))) { state.fights.push({ name, error: "skipped: froze the page on an earlier run" }); continue; }
        try {
          const record = await runFight(party, groupKey, level, start + groupIndex, { maxRounds });
          state.fights.push({ name, winner: record.winner, rounds: record.rounds, seconds: record.seconds });
        } catch (error) {
          state.fights.push({ name, error: String(error?.stack ?? error).slice(0, 600) });
        }
        // Thousands of roll cards slow every later roll: clear the log between fights.
        await ChatMessage.deleteDocuments(game.messages.map((message) => message.id)).catch(() => null);
        // Heal and reset the party between fights: the built actors are reused.
        for (const actor of party) {
          await actor.update({ "system.attributes.hp.value": actor.hitPoints.max, "system.attributes.hp.temp": 0, "system.resources.focus.value": actor.system.resources?.focus?.max ?? 0 });
          for (const condition of actor.itemTypes.condition) await condition.delete().catch(() => null);
          for (const effect of actor.itemTypes.effect) await effect.delete().catch(() => null);
          await restoreItems(actor, snapshots.get(actor.id));
        }
      }
    }
  }
  state.done = true;
  return state;
}

export { ROUND };
