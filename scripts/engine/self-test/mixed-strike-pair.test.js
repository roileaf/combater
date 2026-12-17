import assert from "node:assert/strict";
import { classifySystemAction } from "../action/classifier.js";
import { readActionCost } from "../../readers/action/reader.js";
import { auditFlags, readActionProfile } from "../../dev/action-audit.js";
import { AUDIT_ALLOW } from "../../dev/action-audit-allow.js";
import { buildTurnPlans } from "../planner.js";
import { scoreCandidate } from "../scoring.js";
import { HARD_BLOCK_SCORE } from "../scoring/weights.js";
import { smokeScenario } from "./class-smoke/harness.js";
import { builderAtomicActionsForStep } from "../action/builder/atomize.js";

// Gunslinger actions that make one melee Strike AND one ranged Strike (a combination weapon, or a
// melee weapon plus a firearm). They read as a single melee Strike: one Strike priced, the firearm
// half never needing a loaded gun. Texts are the compendium rules text.
const MIXED = {
  "break-them-down": { actions: 2, text: "<p>Your foes are but dross from which you carve and shoot your legend. Make a melee Strike and then a ranged Strike with a combination weapon, both against the same enemy; you don't need to change modes to do so. If the melee Strike hits, you gain a +1 circumstance bonus to the attack roll with the ranged Strike. Each attack counts toward your multiple attack penalty, but your multiple attack penalty doesn't increase until you've made both attacks. If both Strikes hit, you deal an additional 2d6 bleed damage to the enemy, and they're Dazzled until this persistent bleed damage ends.</p>" },
  "drifters-juke": { actions: 2, text: "<p><strong>Requirements</strong> You're wielding a firearm or crossbow in one hand, and your other hand is either wielding a melee weapon or is empty.</p><p>You move in and out of range to complement your attacks. You Step, make a Strike, Step, and make another Strike. One Strike must be a ranged Strike using your firearm or crossbow, and the other must be a melee Strike using your melee weapon or unarmed attack. You can choose not to take one or both Steps.</p>" },
  "triggerbrand-salvo": { actions: 1, text: "<p><strong>Requirements</strong> You're wielding a combination weapon.</p><p>You slice, stab, or batter your opponent with the melee portion of your combination weapon before pulling the trigger at point-blank range. Make a melee Strike with your combination weapon. If the Strike is successful, you can immediately make a ranged Strike against the same target with that combination weapon, and you get a +2 circumstance bonus to the attack roll. This counts as two attacks toward your multiple attack penalty, but you don't apply the multiple attack penalty until after making both attacks.</p>" },
  "stab-and-blast": { actions: 1, text: "<p><strong>Requirements</strong> You're wielding a firearm with an attached bayonet or reinforced stock, a fire lance, or a combination weapon.</p><p>You slice or smash your opponent with the melee portion of your weapon before pulling the trigger at point-blank range. Make a melee Strike with the required weapon. If the Strike is successful, you can immediately make a ranged Strike against the same target with a +2 circumstance bonus to the attack roll. This counts as two attacks toward your multiple attack penalty, but you don't apply the multiple attack penalty until after making both attacks.</p>" },
};

function feat(slug, text, actions) {
  return { name: slug, type: "feat", system: { slug, level: { value: 6 }, traits: { value: ["gunslinger"] }, description: { value: text }, actionType: { value: "action" }, actions: { value: actions } } };
}
function classify(slug, text, actions = 1) {
  const it = feat(slug, text, actions);
  return classifySystemAction(it, readActionCost(it));
}

// (a) Classifier: each reads as two Strikes, one melee and one ranged, firing the held gun.
for (const [slug, { text, actions }] of Object.entries(MIXED)) {
  const profile = classify(slug, text, actions)?.activityProfile ?? {};
  assert.equal(profile.mixedStrikePair, true, `${slug} reads as a mixed melee+ranged pair`);
  assert.equal((profile.includes ?? []).filter((atom) => atom === "strike").length, 2, `${slug} reads two Strikes`);
  assert.equal(profile.includesStrike, true, `${slug} still includes a Strike`);
  assert.equal(profile.firesHeldGun, true, `${slug} fires the held gun (needs it loaded, leaves it empty)`);
  assert.notEqual(profile.requiresBackingStrike, true, `${slug} runs as itself, not split into backing Strikes`);
}
// MAP: both Strikes land at the same penalty and count as two attacks (Break Them Down, Triggerbrand
// Salvo, Stab and Blast); Drifter's Juke states no special MAP, so each Strike escalates normally.
for (const slug of ["break-them-down", "triggerbrand-salvo", "stab-and-blast"]) {
  const profile = classify(slug, MIXED[slug].text, MIXED[slug].actions).activityProfile;
  assert.equal(profile.mapAttacks, 2, `${slug} counts as two attacks toward MAP`);
  assert.notEqual(profile.mapAppliesPerStrike, true, `${slug}: MAP only increases after both attacks`);
}
assert.equal(classify("drifters-juke", MIXED["drifters-juke"].text, 2).activityProfile.mapAppliesPerStrike, true, "Drifter's Juke escalates MAP per Strike");
// The ranged half of Triggerbrand Salvo / Stab and Blast only happens if the melee Strike succeeds.
assert.equal(classify("triggerbrand-salvo", MIXED["triggerbrand-salvo"].text).activityProfile.secondStrikeNeedsHit, true);
assert.equal(classify("stab-and-blast", MIXED["stab-and-blast"].text).activityProfile.secondStrikeNeedsHit, true);
assert.notEqual(classify("break-them-down", MIXED["break-them-down"].text, 2).activityProfile.secondStrikeNeedsHit, true);

// Other readings are untouched: a single Strike, a same-kind pair, melee-or-ranged, and squadmate text.
for (const [label, text] of Object.entries({
  "single melee": "<p>Make a melee Strike. If it hits, the target is off-guard.</p>",
  "single ranged": "<p>Make a ranged Strike against a target within the first range increment.</p>",
  "two melee": "<p>Make two melee Strikes against the same target. Each counts toward your multiple attack penalty.</p>",
  "melee or ranged": "<p>Make a melee Strike or a ranged Strike, your choice, against an enemy.</p>",
  "squadmates": "<p>Your squadmates each make a ranged Strike against the target, and you make a melee Strike.</p>",
  "thrown then firearm": "<p>Make a thrown ranged Strike with the melee weapon, then a ranged Strike with your firearm.</p>",
})) {
  assert.notEqual(classify(`other-${label.replace(/\W/g, "")}`, text, 2)?.activityProfile?.mixedStrikePair, true, `${label} is not a mixed pair`);
}

// (b) The audit no longer flags them, and none is allow-listed to hide it.
for (const [slug, { text, actions }] of Object.entries(MIXED)) {
  assert.ok(!(slug in AUDIT_ALLOW), `${slug} is not allow-listed`);
  const reading = readActionProfile(feat(slug, text, actions));
  assert.equal(reading.strikes, 2, `${slug} audit reads two Strikes`);
  assert.equal(reading.mixedStrikePair, true, `${slug} audit sees the melee+ranged pair`);
  assert.deepEqual(auditFlags(reading), [], `${slug} has no audit flags: ${JSON.stringify({ ...reading, text: "" })}`);
}

// (c) Scoring and planning. Three gear setups:
//   combo:    ONE combination weapon, a melee usage and a ranged (reload 1) usage of the same item
//   split:    a melee blade and a separate pistol (no combination weapon)
//   meleeOnly: a blade and no firearm at all
const GEAR = {
  combo: (loaded, reload = 1) => [
    { id: "combo-melee", itemId: "combo", name: "Combo (Melee)", ranged: false, averageDamage: 11 },
    { id: "combo", name: "Combo", ranged: true, increment: 40, reload, loaded, averageDamage: 12, ...(reload === 0 ? { group: "firearm" } : {}) },
  ],
  split: (loaded) => [
    { id: "blade", name: "Blade", ranged: false, averageDamage: 11 },
    { id: "pistol", name: "Pistol", ranged: true, increment: 40, reload: 1, loaded, averageDamage: 12 },
  ],
  meleeOnly: () => [{ id: "blade", name: "Blade", ranged: false, averageDamage: 11 }],
  // A bayonet is its own item, attached to the gun (pf2e: item.parentItem). One attached to the pistol, or to another gun.
  bayonet: (loaded) => [
    { id: "bayonet", name: "Bayonet", ranged: false, averageDamage: 11, parentItem: "pistol" },
    { id: "pistol", name: "Pistol", ranged: true, increment: 40, reload: 1, loaded, averageDamage: 12 },
  ],
  bayonetElsewhere: (loaded) => [
    { id: "bayonet", name: "Bayonet", ranged: false, averageDamage: 11, parentItem: "rifle" },
    { id: "pistol", name: "Pistol", ranged: true, increment: 40, reload: 1, loaded, averageDamage: 12 },
  ],
};
const SAME_WEAPON = ["break-them-down", "triggerbrand-salvo", "stab-and-blast"];

function scenarioFor({ gear, loaded = true, slug, reload = 1 }) {
  const scenario = smokeScenario({
    id: `mixed-pair-${slug}-${gear}`,
    classSlug: "gunslinger",
    level: 9,
    enemies: [{ id: "orc", name: "Orc", distance: 5, ac: 24, hp: 80 }],
    strikes: GEAR[gear](loaded, reload),
    actions: [],
    expect: {},
  });
  const { text, actions } = MIXED[slug];
  const profile = classify(slug, text, actions).activityProfile;
  const pair = {
    id: slug, name: slug, slug, actionCost: actions, source: "system-inferred", executable: "open-item", role: "damage",
    confidence: "high", reason: "Melee and ranged Strike.", available: true, averageDamage: 12,
    targetingProfile: { enemy: true, reach: true },
    activityProfile: { ...profile },
  };
  const scored = scoreCandidate(scenario.context, pair, [], scenario.candidates);
  return { scenario, pair: { ...pair, ...scored, name: slug, slug }, strikes: scenario.candidates };
}

function plansFor(setup) {
  const { scenario, pair } = scenarioFor(setup);
  const gun = scenario.candidates.find((candidate) => candidate.isRanged === true);
  const candidates = [...scenario.candidates, pair];
  if (gun) {
    // The standalone Reload the live builder offers for the gun.
    candidates.push({
      id: "reload-gun", source: "generic", slug: "reload", name: "Reload", item: gun.item, actionCost: 1, available: true,
      executable: "reload-weapon", role: "setup", score: 30, reason: "Reload the gun.",
      activityProfile: { reload: true, includes: ["reload"], weaponId: gun.item.id },
    });
  }
  return buildTurnPlans(scenario.context, candidates, { reservedSteps: [], includeCoverage: false, approachCandidates: [] });
}
const namesOf = (plans) => plans.map((plan) => (plan.steps ?? []).map((step) => step.name));

// Priced above a single Strike, below two.
for (const [gear, slugs] of [["combo", Object.keys(MIXED)], ["split", ["drifters-juke"]]]) {
  for (const slug of slugs) {
    const { strikes, pair } = scenarioFor({ gear, slug });
    const single = Math.max(...strikes.map((strike) => Number(strike.score)));
    const price = Number(pair.score);
    assert.ok(price > single, `${slug} on ${gear} (${price}) is priced above a single Strike (${single})`);
    assert.ok(price < single * 2.2, `${slug} on ${gear} (${price}) is two Strikes, not more (single ${single})`);
  }
}

// Weapon pairing. The three combination-weapon actions need ONE weapon's melee and ranged usage: a blade
// plus a separate pistol, or no gun at all, leaves them unavailable and never planned.
for (const gear of ["split", "meleeOnly"]) {
  for (const slug of SAME_WEAPON) {
    const { pair } = scenarioFor({ gear, slug });
    assert.ok(Number(pair.score) <= HARD_BLOCK_SCORE, `${slug} is unavailable with ${gear} gear (score ${pair.score})`);
    const planned = namesOf(plansFor({ gear, slug })).filter((names) => names.some((name) => name.includes(slug)));
    assert.deepEqual(planned, [], `${slug} is never planned with ${gear} gear: ${planned.map((n) => n.join(" | ")).join(" ;; ")}`);
  }
}
// Drifter's Juke takes any melee weapon with any firearm, but needs the firearm.
assert.ok(Number(scenarioFor({ gear: "meleeOnly", slug: "drifters-juke" }).pair.score) <= HARD_BLOCK_SCORE, "Juke needs a firearm");
assert.deepEqual(namesOf(plansFor({ gear: "meleeOnly", slug: "drifters-juke" })).filter((names) => names.some((name) => name.includes("drifters-juke"))), [], "Juke is never planned without a firearm");
assert.ok(Number(scenarioFor({ gear: "split", slug: "drifters-juke" }).pair.score) > HARD_BLOCK_SCORE, "Juke works with a blade and a separate pistol");

// One combination weapon, loaded: the pair is planned, tracks that weapon, and leaves it empty: a later
// shot from the same weapon pays a Reload.
for (const slug of Object.keys(MIXED)) {
  const { pair } = scenarioFor({ gear: "combo", slug });
  assert.equal(pair.activityProfile.weaponId, "combo", `${slug} tracks the combination weapon`);
  const loadedPlans = namesOf(plansFor({ gear: "combo", slug }));
  assert.ok(loadedPlans.some((names) => names.includes(slug)), `${slug} is planned with a loaded combination weapon: ${loadedPlans.map((n) => n.join(" | ")).join(" ;; ")}`);
  const unpaid = loadedPlans.filter((names) => names.includes(slug) && names.slice(names.indexOf(slug) + 1).includes("Combo"));
  assert.deepEqual(unpaid, [], `${slug}: a Combo shot after the pair needs a Reload: ${unpaid.map((n) => n.join(" | ")).join(" ;; ")}`);
  // (A 2-action pair leaves one action: a Reload -> Combo shot would need two.)
  if (MIXED[slug].actions === 1) assert.ok(loadedPlans.some((names) => names.includes(slug) && names.slice(names.indexOf(slug) + 1).includes("Reload -> Combo")), `${slug} then Reload -> Combo is on offer`);

  // Empty gun: never planned bare; planned behind a Reload, and that Reload loads the combination weapon.
  const emptyPlans = plansFor({ gear: "combo", loaded: false, slug });
  const names = namesOf(emptyPlans);
  const bare = names.filter((line) => {
    const at = line.indexOf(slug);
    return at >= 0 && !line.slice(0, at).some((name) => /Reload/.test(name));
  });
  assert.deepEqual(bare, [], `${slug} is not planned with an empty gun before a Reload: ${bare.map((n) => n.join(" | ")).join(" ;; ")}`);
  const composite = emptyPlans.flatMap((plan) => plan.steps ?? []).find((step) => step.name === `Reload -> ${slug}`);
  assert.ok(composite, `${slug} is planned as Reload -> ${slug} with an empty gun: ${names.map((n) => n.join(" | ")).join(" ;; ")}`);
  assert.equal(composite.activityProfile.reloadBeforeStrike, true, `${slug} composite reloads first`);
  assert.equal(composite.reloadCost, 1, `${slug} reload costs the weapon's reload (1)`);
  assert.equal(composite.actionCost, MIXED[slug].actions + 1, `${slug} costs its own actions plus the Reload`);
  assert.equal(composite.activityProfile.weaponId, "combo", `${slug} Reload names the combination weapon`);
  const atoms = builderAtomicActionsForStep(composite);
  const reloadAtom = atoms.find((atom) => atom.executable === "reload-weapon");
  assert.ok(reloadAtom, `${slug} atomizes into a Reload atom`);
  assert.equal(reloadAtom.item?.id, "combo", `${slug} Reload atom reloads the combination weapon, not the feat`);
  assert.equal(reloadAtom.actionCost, 1);
}

// Reload 2 costs two actions; reload 0 needs none.
{
  const two = plansFor({ gear: "combo", loaded: false, slug: "triggerbrand-salvo", reload: 2 }).flatMap((plan) => plan.steps ?? []).find((step) => step.name === "Reload -> triggerbrand-salvo");
  assert.ok(two, "a reload-2 combination weapon plans Reload -> Triggerbrand Salvo");
  assert.equal(two.reloadCost, 2, "reload 2 costs two actions");
  assert.equal(two.actionCost, 3, "Triggerbrand Salvo (1) + Reload (2)");
  const zero = namesOf(plansFor({ gear: "combo", loaded: true, slug: "triggerbrand-salvo", reload: 0 }));
  assert.ok(zero.some((line) => line.includes("triggerbrand-salvo")), "a reload-0 weapon plans the pair bare");
  assert.ok(!zero.some((line) => line.some((name) => /Reload -> triggerbrand/.test(name))), "a reload-0 weapon never pays a Reload for the pair");
}

// Stab and Blast names "a firearm with an attached bayonet or reinforced stock": the attachment is its own
// item whose parentItem is the gun. Its melee Strike pairs with that gun, not with another gun's attachment,
// and only Stab and Blast says so (Triggerbrand Salvo and Break Them Down want a combination weapon).
{
  const attached = scenarioFor({ gear: "bayonet", slug: "stab-and-blast" });
  const single = Math.max(...attached.strikes.map((strike) => Number(strike.score)));
  assert.ok(Number(attached.pair.score) > single, `Stab and Blast with a bayonet is priced above a single Strike (${attached.pair.score} vs ${single})`);
  assert.equal(attached.pair.activityProfile.weaponId, "pistol", "Stab and Blast tracks the pistol");
  const lines = namesOf(plansFor({ gear: "bayonet", slug: "stab-and-blast" }));
  assert.ok(lines.some((line) => line.includes("stab-and-blast")), `Stab and Blast is planned with a bayonet: ${lines.map((n) => n.join(" | ")).join(" ;; ")}`);
  assert.deepEqual(lines.filter((line) => line.includes("stab-and-blast") && line.slice(line.indexOf("stab-and-blast") + 1).includes("Pistol")), [], "the pistol is empty after Stab and Blast");
  assert.ok(lines.some((line) => line.includes("stab-and-blast") && line.slice(line.indexOf("stab-and-blast") + 1).includes("Reload -> Pistol")), "Stab and Blast, then Reload -> Pistol");
  for (const slug of ["triggerbrand-salvo", "break-them-down"]) {
    assert.ok(Number(scenarioFor({ gear: "bayonet", slug }).pair.score) <= HARD_BLOCK_SCORE, `${slug} does not accept an attached bayonet`);
  }
  assert.ok(Number(scenarioFor({ gear: "bayonetElsewhere", slug: "stab-and-blast" }).pair.score) <= HARD_BLOCK_SCORE, "a bayonet attached to a different gun is unavailable");
  assert.deepEqual(namesOf(plansFor({ gear: "bayonetElsewhere", slug: "stab-and-blast" })).filter((line) => line.some((name) => name.includes("stab-and-blast"))), [], "never planned with a bayonet on another gun");
}

console.log("Mixed Strike pair tests passed.");
