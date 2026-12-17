import { slugify } from "../engine/action/text.js";

// Battle-form Strike model. A polymorph battle form (Animal Form, Insect Form, Dinosaur Form, and Druid
// Wild Shape / Untamed Form, which takes the Animal Form shapes at its own rank) replaces the caster's Strikes
// with the form's unarmed attacks: a FIXED attack modifier and fixed damage per spell rank, plus temp HP.
// Source: PF2e Remaster Player Core, Archives of Nethys, read through a summarising fetch (spot-check before
// treating as final; marked "unverified" where the fetch gave no number):
//   Animal Form  https://2e.aonprd.com/Spells.aspx?ID=1440  rank 2: +9 attack, +1 damage, 5 temp HP;
//     3: +14, +5, 10 temp HP; 4: +16, +9, 15 temp HP; 5: +18, +7 and doubled dice, 20 temp HP.
//     Best single Strike across the shapes: 2d8 (bull horn, canine / bear jaws), avg 9.
//   Insect Form  https://2e.aonprd.com/Spells.aspx?ID=1575  rank 3: +13, +2, 10 temp HP; 4: +16, +6, 15;
//     5: +18, +2 and doubled dice, 20. Best Strike: beetle mandibles 2d10 (avg 11).
//   Dinosaur Form https://2e.aonprd.com/Spells.aspx?ID=1489 rank 4: +16, +9, 15 temp HP; 5: +18, +6 doubled
//     dice, 20; 7: +25, +15 doubled dice, 25. Best Strike: stegosaurus tail 2d8 (avg 9).
//   Untamed Form https://2e.aonprd.com/Spells.aspx?ID=1861: focus spell, "heightened (2nd): animal form
//     shapes"; a shape uses its spell's effects heightened to the Untamed Form's rank (ceil(level / 2)).
//     At rank 1 it only offers pest form (no useful Strikes), so no model.
// Ranks not listed use the highest listed rank at or below them. Insect / Dinosaur 6th-rank values are
// unverified (the fetch listed 5th and 7th for dinosaur only), so rank 6 uses rank 5.
function row(attack, bonus, dice, tempHp, avgDie) {
  return { attack, averageDamage: dice * avgDie + bonus, tempHp };
}

const ANIMAL_FORM = { 2: row(9, 1, 2, 5, 4.5), 3: row(14, 5, 2, 10, 4.5), 4: row(16, 9, 2, 15, 4.5), 5: row(18, 7, 4, 20, 4.5) };
const INSECT_FORM = { 3: row(13, 2, 2, 10, 5.5), 4: row(16, 6, 2, 15, 5.5), 5: row(18, 2, 4, 20, 5.5) };
const DINOSAUR_FORM = { 4: row(16, 9, 2, 15, 4.5), 5: row(18, 6, 4, 20, 4.5), 7: row(25, 15, 4, 25, 4.5) };

export const BATTLE_FORM_TABLES = {
  "animal-form": ANIMAL_FORM,
  "insect-form": INSECT_FORM,
  "dinosaur-form": DINOSAUR_FORM,
};

const UNTAMED_FORM_SLUGS = new Set(["wild-shape", "untamed-form"]);
const FORM_EFFECT_PATTERN = /(?:^|-)(?:wild-shape|untamed-form|animal-form|insect-form|dinosaur-form|battle-form|plant-form|elemental-form|dragon-form|aerial-form|fey-form|monstrosity-form|cosmic-form|spirit-form|devil-form|demon-form|angel-form|daemon-form|ancestral-form|vampire-form|eternal-form)(?:$|-)/;

// Survival: a point of form temp HP is worth about half a plan point (modest on purpose; AC is not modeled).
export const BATTLE_FORM_TEMP_HP_VALUE = 0.5;

function atOrBelow(table, rank) {
  const ranks = Object.keys(table).map(Number).filter((entry) => entry <= rank).sort((a, b) => b - a);
  return ranks.length ? table[ranks[0]] : null;
}

// Any battle-form step, whatever rank: the planner puts it before the Strikes it changes.
export function isBattleFormStep(step) {
  const action = step?.action ?? step ?? {};
  return [step?.slug, step?.id, action?.slug, action?.name].map((value) => slugify(String(value ?? ""))).some((slug) => UNTAMED_FORM_SLUGS.has(slug) || BATTLE_FORM_TABLES[slug]);
}

// The form a step would put the actor in, priced for the rank it is cast at, or null when the step is no battle form.
export function battleFormForStep(step, level) {
  const action = step?.action ?? step ?? {};
  const slugs = [step?.slug, step?.id, action?.slug, action?.name].map((value) => slugify(String(value ?? ""))).filter(Boolean);
  const untamed = slugs.some((slug) => UNTAMED_FORM_SLUGS.has(slug));
  const key = untamed ? "animal-form" : slugs.find((slug) => BATTLE_FORM_TABLES[slug]);
  if (!key) return null;
  const rank = untamed
    ? Math.ceil(Math.max(1, Number(level) || 1) / 2)
    : Number(step?.castRank ?? step?.rank ?? action?.castRank ?? action?.rank);
  if (!Number.isFinite(rank)) return null;
  const model = atOrBelow(BATTLE_FORM_TABLES[key], rank);
  return model ? { id: untamed ? "untamed-form" : key, rank, ...model } : null;
}

// True when the actor already wears a battle form: its Strikes are then the form's own and the reader already
// prices them, so nothing may be boosted a second time. The real pf2e signal comes first (the BattleForm rule
// element sets actor.flags.pf2e.battleForm and the "battle-form" roll option, which the profile reader exposes as
// profile.battleForm); a form effect or condition slug is the fallback.
export function actorInBattleForm(profile) {
  if (profile?.battleForm === true || profile?.combatState?.battleForm === true) return true;
  const entries = [
    ...(Array.isArray(profile?.effects) ? profile.effects : []),
    ...(Array.isArray(profile?.conditions) ? profile.conditions : []),
    ...(Array.isArray(profile?.conditions?.slugs) ? profile.conditions.slugs : []),
  ];
  return entries.some((entry) => FORM_EFFECT_PATTERN.test(slugify(String(entry?.slug ?? entry?.name ?? entry ?? ""))));
}
