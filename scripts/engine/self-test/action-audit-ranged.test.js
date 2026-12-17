import assert from "node:assert/strict";
import { auditFlags, auditItems, readActionProfile } from "../../dev/action-audit.js";
import { findCustomAction } from "../../catalog/custom-actions.js";
import { classifySystemAction } from "../action/classifier.js";
import { readActionCost } from "../../readers/action/reader.js";
import { AUDIT_ALLOW } from "../../dev/action-audit-allow.js";
import { fighterContext } from "../fixtures.js";
import { scoreCandidate } from "../scoring.js";

function item({ name, slug, traits = ["gunslinger"], actions = 2, actionType = "action", text = "" }) {
  return {
    name,
    type: "feat",
    system: {
      slug,
      level: { value: 4 },
      traits: { value: traits },
      actionType: { value: actionType },
      actions: { value: actionType === "reaction" ? null : actions },
      description: { value: text },
    },
  };
}
const read = (slug, text, extra = {}) => readActionProfile(item({ slug, name: slug, text, ...extra }));

// Actions that make a ranged Strike read as ranged (no melee pricing).
const rangedActions = {
  "rebounding-toss": "<p><strong>Requirements</strong> You are wielding a thrown weapon.</p><p>You bounce your weapon off one foe to strike another. Make a ranged Strike with a thrown weapon. If this Strike hits, the weapon rebounds toward an enemy within 10 feet.</p>",
  "flinging-charge": "<p>You throw a weapon to distract your opponent as you close the gap. You Stride twice; at any point during this movement, you can make a ranged Strike with a thrown weapon.</p>",
  "phalanx-breaker": "<p><strong>Requirements</strong> You're wielding a two-handed firearm.</p><p>Make a ranged Strike with the required weapon against a target within the weapon's first range increment. The target is pushed directly back 10 feet.</p>",
  "incredible-aim": "<p>By spending a moment to focus, you can ensure your attack strikes true. Make a ranged weapon Strike. On this Strike, you gain a +2 circumstance bonus to the attack roll.</p>",
  "remote-detonation": "<p>You whisper an invocation over your ammunition as you shoot it. Make a ranged Strike that uses physical ammunition against a target within the first range increment of your weapon.</p>",
  "pattern-flight": "<p>You place a bit of magic in a physical projectile. Make a ranged Strike against a target within your weapon's first range increment. This Strike ignores any circumstance bonus to AC from cover.</p>",
  "penetrating-fire": "<p><strong>Requirements</strong> You're wielding a loaded firearm or crossbow.</p><p>Choose two targets. Make a single ranged Strike with the required weapon against both targets. Roll damage only once.</p>",
  "galloping-launch": "<p><strong>Requirements</strong> You're mounted.</p><p>You use your mount's momentum to hurl your weapon beyond normal limits. Make a ranged Strike with a thrown weapon. The weapon's range increment increases by 15 feet.</p>",
  "called-shot": "<p>You target a specific area of your foe's anatomy. Declare a part of your foe's anatomy to target and make a ranged weapon Strike. If you hit and deal damage, the target takes one of the following effects.</p>",
  "debilitating-shot": "<p>Aiming for a weak point, you impede your foe with a precise shot. Make a ranged weapon Strike. If it hits and deals damage, the target is Slowed 1 until the end of its next turn.</p>",
  "rebounding-assault": "<p><strong>Requirements</strong> You're wielding a loaded firearm in one hand and a bludgeoning melee weapon in the other.</p><p>You hurl your melee weapon at an opponent, then fire a bullet into the weapon's hilt. Make a thrown ranged Strike with the melee weapon, then a ranged Strike with your firearm.</p>",
  "oversized-throw": "<p><strong>Requirements</strong> You have one or more hands free.</p><p>With a great heave, you seize a boulder and hurl it at your foes. Make a ranged Strike with the object; regardless of the result, the object takes the same amount of damage.</p>",
  "insta-ballista": "<p>Your squad quickly assembles a special impromptu ballista and fires it to lethal effect. They quickly assemble an impromptu ballista and fire it at an enemy of your choice within 200 feet. This is a ranged Strike using your proficiency bonus with martial weapons.</p>",
};
for (const [slug, text] of Object.entries(rangedActions)) {
  const reading = read(slug, text);
  assert.ok(reading.strikes > 0, `${slug} reads as a Strike: ${JSON.stringify({ ...reading, text: "" })}`);
  assert.equal(reading.ranged, true, `${slug} reads as a ranged Strike`);
  assert.ok(!auditFlags(reading).includes("ranged-read-as-melee"), `${slug} not flagged`);
}

// Each guard: the same kind of text must NOT get the ranged marker.
const notRanged = {
  "mixed melee then ranged": "<p>Make a melee Strike and then a ranged Strike with a combination weapon, both against the same enemy.</p>",
  "mixed ranged and melee": "<p>Make a ranged Strike with your firearm, then make a melee Strike with your sword.</p>",
  "melee Strike with ranged follow-up": "<p><strong>Requirements</strong> You're wielding a combination weapon.</p><p>Make a melee Strike with your combination weapon. If the Strike is successful, you can immediately make a ranged Strike against the same target.</p>",
  "squad choice": "<p>Signal up to two squadmates. They can Stride and attempt a melee or ranged Strike against one enemy you designate.</p>",
  "negated": "<p>Make a Strike with your sword. You can't make a ranged Strike this turn.</p>",
  "enemy makes it": "<p>Make a Strike with your sword. If an enemy makes a ranged Strike against you before your next turn, you gain a +1 bonus to AC.</p>",
  "enemy can make it": "<p>Make a Strike with your sword. Until your next turn, an enemy can make a ranged Strike against you as a reaction.</p>",
  "squadmates make it": "<p>Make a Strike with your sword. Two squadmates make a ranged Strike against the same foe.</p>",
  "squadmate makes it": "<p>Make a Strike with your sword. Your eidolon makes a ranged Strike against the same foe.</p>",
};
for (const [label, text] of Object.entries(notRanged)) {
  assert.notEqual(read(`neg-${label.replace(/\W/g, "")}`, text).ranged, true, `${label} must not read as ranged`);
}
// Defensive reactions to a ranged Strike never make one.
for (const [slug, text] of Object.entries({
  "cut-from-the-air": "<p><strong>Trigger</strong> You are the target of a physical ranged Strike.</p><p>You can knock aside ranged attacks. You gain a +4 circumstance bonus to AC against the triggering attack.</p>",
  "hit-the-dirt": "<p><strong>Trigger</strong> A creature you can see attempts a ranged Strike against you.</p><p>You fling yourself out of harm's way. You Leap.</p>",
})) {
  assert.notEqual(read(slug, text, { actionType: "reaction" }).ranged, true, `${slug} is not a ranged Strike`);
}

// Curated Hunter's Aim is a ranged Strike.
assert.match(String(findCustomAction("hunters-aim")?.activityProfile?.backingStrikeFilter ?? ""), /ranged/);

// Tandem Strike names both Strikes in its text: two Strikes read as two is not a misread.
const tandem = "requirements a creature is in reach of both you and your eidolon. your eidolon makes a melee strike, and then you make a melee strike against the same creature.";
assert.ok(!auditFlags({ text: tandem, strikes: 2, ranged: false, passive: false, actionCost: 2 }).includes("single-strike-read-as-multi"));
assert.ok(auditFlags({ text: "make a strike against the foe.", strikes: 2, passive: false, actionCost: 2 }).includes("single-strike-read-as-multi"));
assert.ok(auditFlags({ text: "you make a strike. your eidolon smiles.", strikes: 2, passive: false, actionCost: 2 }).includes("single-strike-read-as-multi"));

// ---- Round 2 fix 1 ----

const defensive = {
  "hit-the-dirt": ["gunslinger", "<p><strong>Trigger</strong> A creature you can see attempts a ranged Strike against you.</p><p>You fling yourself out of harm's way. You Leap. Your movement gives you a +2 circumstance bonus to AC against the triggering attack. Regardless of whether or not the triggering attack hits, you land Prone after completing your Leap.</p>"],
  "cut-from-the-air": ["fighter", "<p><strong>Trigger</strong> You are the target of a physical ranged Strike.</p><p><strong>Requirements</strong> You're aware of the attack, not Off-Guard against it, and either have a hand free or are wielding a melee weapon.</p><p>You can knock aside ranged attacks. You gain a +4 circumstance bonus to AC against the triggering attack. If the attack misses, you knocked or cut it out of the air.</p>"],
  "shield-from-arrows": ["guardian", "<p><strong>Trigger</strong> An adjacent ally is the target of a physical ranged Strike.</p><p><strong>Requirements</strong> You can see the attacker, you are not Off-Guard, and you have Raised your Shield.</p><p>You place your shield in the path of an oncoming projectile. Your adjacent ally gains a +4 circumstance bonus to AC against the triggering attack. If the attack misses, you have deflected it with your shield.</p>"],
};
for (const [slug, [cls, text]] of Object.entries(defensive)) {
  const it = item({ name: slug, slug, traits: [cls], actionType: "reaction", text });
  const result = classifySystemAction(it, readActionCost(it));
  assert.notEqual(result?.role, "reaction-attack", `${slug} is a defense, not a reaction attack`);
  assert.notEqual(result?.activityProfile?.includesStrike, true, `${slug} makes no Strike`);
  assert.notEqual(result?.targetingProfile?.enemy, true, `${slug} does not target an enemy`);
  const reading = readActionProfile(it);
  assert.deepEqual(auditFlags(reading), [], `${slug} audits clean: ${auditFlags(reading)}`);
  assert.ok(!(slug in AUDIT_ALLOW), `${slug} is not allow-listed`);
}
// Real counter-attack reactions still read as reaction attacks, even with a Strike in the trigger.
const counters = {
  "reactive-strike-like": "<p><strong>Trigger</strong> A creature within your reach uses a manipulate action or leaves a square.</p><p>You lash out at the creature. Make a melee Strike against it.</p>",
  "return-fire": "<p><strong>Trigger</strong> An enemy attempts a ranged Strike against you.</p><p>You shoot back. Make a ranged Strike against the enemy.</p>",
};
for (const [slug, text] of Object.entries(counters)) {
  const it = item({ name: slug, slug, traits: ["fighter"], actionType: "reaction", text });
  const result = classifySystemAction(it, readActionCost(it));
  assert.equal(result?.role, "reaction-attack", `${slug} stays a reaction attack`);
  assert.equal(result?.activityProfile?.includesStrike, true);
}

// The ranged marker never rides on a multi-Strike reading: scoring would apply the adjacent-melee penalty.
for (const [slug, text] of Object.entries(rangedActions)) {
  if (slug === "insta-ballista") continue; // reads as multi-Strike: see the scoring pin below
  const it = item({ name: slug, slug, text });
  const result = classifySystemAction(it, readActionCost(it));
  assert.notEqual(result?.activityProfile?.multiStrike, true, `${slug} is not a multi-Strike reading`);
}
// Mixed melee+ranged pairs read as two Strikes (one melee, one ranged), so they no longer surface as a misread.
for (const [slug, text] of Object.entries({
  "break-them-down": "<p>Make a melee Strike and then a ranged Strike with a combination weapon, both against the same enemy. Each attack counts toward your multiple attack penalty.</p>",
  "triggerbrand-salvo": "<p><strong>Requirements</strong> You're wielding a combination weapon.</p><p>Make a melee Strike with your combination weapon. If the Strike is successful, you can immediately make a ranged Strike against the same target. This counts as two attacks toward your multiple attack penalty.</p>",
  "stab-and-blast": "<p><strong>Requirements</strong> You're wielding a combination weapon.</p><p>Make a melee Strike with the required weapon. If the Strike is successful, you can immediately make a ranged Strike against the same target with a +2 circumstance bonus. This counts as two attacks toward your multiple attack penalty.</p>",
  "drifters-juke": "<p><strong>Requirements</strong> You're wielding a firearm in one hand, and your other hand is wielding a melee weapon.</p><p>You Step, make a Strike, Step, and make another Strike. One Strike must be a ranged Strike using your firearm, and the other must be a melee Strike using your melee weapon.</p>",
})) {
  assert.ok(!(slug in AUDIT_ALLOW), `${slug} is not allow-listed`);
  const reading = read(slug, text);
  assert.equal(reading.mixedStrikePair, true, `${slug} reads as a melee+ranged pair`);
  assert.equal(reading.strikes, 2, `${slug} reads two Strikes`);
  assert.deepEqual(auditFlags(reading), [], `${slug} audits clean: ${JSON.stringify({ ...reading, text: "" })}`);
}
// Scoring effect of the ranged marker (pinned): a multi-Strike reading with a "ranged" filter counts as
// a ranged Strike, so against an adjacent target with a ready melee Strike it takes the -14 adjacent
// penalty (firing a volley into melee reach). Without the marker it takes none. Insta-Ballista is the
// one newly marked action that reads as multi-Strike.
{
  const adjacent = { ...fighterContext, targets: [{ ...fighterContext.targets[0], distance: 5 }] };
  const meleeStrike = { id: "strike-sword", slug: "strike", name: "Sword", source: "strike", actionCost: 1, range: { max: 5 }, averageDamage: 10 };
  const ballista = (filter) => ({ id: "insta-ballista", slug: "insta-ballista", name: "Insta-Ballista", source: "class-curated", role: "multiattack", actionCost: 2, averageDamage: 12,
    activityProfile: { includesStrike: true, multiStrike: true, ...(filter ? { backingStrikeFilter: filter } : {}) } });
  const marked = scoreCandidate(adjacent, ballista("ranged"), [], [meleeStrike]);
  const plain = scoreCandidate(adjacent, ballista(null), [], [meleeStrike]);
  assert.equal(plain.score - marked.score, 14, `ranged marker costs 14 next to a ready melee Strike (${plain.score} vs ${marked.score})`);
  assert.ok(marked.reasons.some((reason) => /ready melee Strike can reach/i.test(String(reason))), "reason names the melee Strike");
}
// ---- Round 2 fix 2: the Trigger strip is bounded by its paragraph/label, not the first period ----
const boundedCounters = {
  "no terminal period": "<p><strong>Trigger</strong> An enemy moves away</p><p><strong>Effect</strong> You make a Strike against that enemy.</p>",
  "5 ft. mid-trigger": "<p><strong>Trigger</strong> An enemy moves 5 ft. away from you</p><p>You make a Strike against that enemy.</p>",
  "trigger then requirements": "<p><strong>Trigger</strong> A creature leaves a square</p><p><strong>Requirements</strong> You are wielding a melee weapon</p><p>You make a Strike against it.</p>",
  "same paragraph with label": "<p><strong>Trigger</strong> An enemy moves away <strong>Effect</strong> You make a Strike against that enemy.</p>",
};
for (const [label, text] of Object.entries(boundedCounters)) {
  const it = item({ name: "Counter", slug: `counter-${label.replace(/\W/g, "")}`, traits: ["fighter"], actionType: "reaction", text });
  const result = classifySystemAction(it, readActionCost(it));
  assert.equal(result?.role, "reaction-attack", `${label}: reaction attack`);
  assert.equal(result?.activityProfile?.includesStrike, true, `${label}: includes a Strike`);
}
// ---- Round 2 fix 3 ----
// The Trigger ends at its sentence, paragraph or next label, whichever comes first.
const sentenceCounters = {
  "html sentence then effect in one paragraph": "<p><strong>Trigger</strong> An enemy moves away. You make a Strike against that enemy.</p>",
  "plain sentence then effect": "Trigger An enemy moves away. You make a Strike against that enemy.",
  "plain 5 ft. then effect": "Trigger An enemy moves 5 ft. away from you. You make a Strike against that enemy.",
  "plain trigger then requirements label": "Trigger A creature leaves a square. Requirements You are wielding a melee weapon. You make a Strike against it.",
  "plain label without sentence end": "Trigger A creature leaves a square Requirements You are wielding a melee weapon. You make a Strike against it.",
};
for (const [label, text] of Object.entries(sentenceCounters)) {
  const it = item({ name: "Counter", slug: `counter3-${label.replace(/\W/g, "")}`, traits: ["fighter"], actionType: "reaction", text });
  const result = classifySystemAction(it, readActionCost(it));
  assert.equal(result?.role, "reaction-attack", `${label}: reaction attack`);
  assert.equal(result?.activityProfile?.includesStrike, true, `${label}: includes a Strike`);
}
// A plain-text defensive reaction whose Trigger names a Strike still is not an attack.
{
  const it = item({ name: "Duck", slug: "duck-plain", traits: ["fighter"], actionType: "reaction", text: "Trigger A creature attempts a ranged Strike against you. You gain a +2 circumstance bonus to AC against the triggering attack." });
  const result = classifySystemAction(it, readActionCost(it));
  assert.notEqual(result?.role, "reaction-attack", "plain defensive reaction");
}

// Clear a Path: a Shove and a reload. Its "ranged Strike" is a multiple-attack-penalty clause, not a Strike.
{
  const clearAPath = item({ name: "Clear a Path", slug: "clear-a-path", traits: ["gunslinger"], actions: 1, text: "<p><strong>Requirements</strong> You're wielding a two-handed firearm or two-handed crossbow.</p><p>You push outward with your weapon to clear some space before quickly reloading a fresh round. You make an Athletics check to @UUID[Compendium.pf2e.actionspf2e.Item.7blmbDrQFNfdT731]{Shove} an opponent within your reach using your weapon, then Interact to reload. For this Shove, you don't need a free hand, and you add the weapon's item bonus on attack rolls (if any) to the Athletics check. If your last action or activity this round included a ranged Strike with the weapon, use the same multiple attack penalty as the last Strike you attempted with the weapon for the Shove; the Shove still counts toward your multiple attack penalty on further attacks.</p>" });
  const reading = readActionProfile(clearAPath);
  assert.equal(reading.strikes, 0, `clear-a-path makes no Strike: ${JSON.stringify({ ...reading, text: "" })}`);
  assert.equal(reading.reload, true, "still reloads");
  assert.deepEqual(auditFlags(reading), [], `clear-a-path audits clean: ${auditFlags(reading)}`);
  // A real Strike followed by a MAP clause still reads as a Strike.
  const real = item({ name: "Real Shot", slug: "real-shot", traits: ["gunslinger"], actions: 2, text: "<p>Make a ranged Strike. If your last action or activity this round included a ranged Strike with the weapon, use the same multiple attack penalty.</p>" });
  assert.ok(readActionProfile(real).strikes > 0, "a real Strike next to a MAP clause is still a Strike");
}
