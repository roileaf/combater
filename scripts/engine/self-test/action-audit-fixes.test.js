import assert from "node:assert/strict";
import { auditFlags, auditItems, readActionProfile } from "../../dev/action-audit.js";
import { AUDIT_ALLOW } from "../../dev/action-audit-allow.js";

function item({ name, slug, traits = ["gunslinger"], actions = 1, level = 1, text = "" }) {
  return {
    name,
    type: "feat",
    system: {
      slug,
      level: { value: level },
      traits: { value: traits },
      actionType: { value: "action" },
      actions: { value: actions },
      description: { value: text },
    },
  };
}

// An action that makes the actor Interact to reload is read as reloading.
const selfReloads = [
  ["Clear a Path", "clear-a-path", "<p><strong>Requirements</strong> You're wielding a two-handed firearm or two-handed crossbow.</p><p>You push outward with your weapon to clear some space before quickly reloading a fresh round. You make an Athletics check to Shove an opponent within your reach using your weapon, then Interact to reload.</p>"],
  ["Crossbow Ace", "crossbow-ace", "<p><strong>Requirements</strong> You are wielding a crossbow with reload 1 or higher.</p><p>Either Create a Diversion or Take Cover, then Interact to reload.</p>"],
  ["Ostentatious Reload", "ostentatious-reload", "<p><strong>Requirements</strong> You're wielding two one-handed firearms.</p><p>Make a Performance check against an easy DC as you spin your guns around and juggle ammunition to reload them. Success You Interact to reload a single firearm you are currently wielding.</p>"],
];
for (const [name, slug, text] of selfReloads) {
  const reading = readActionProfile(item({ name, slug, text }));
  assert.equal(reading.reload, true, `${slug} reads as reloading: ${JSON.stringify({ ...reading, text: "" })}`);
  assert.ok(!auditFlags(reading).includes("reload-missing"), `${slug} no reload-missing`);
}
{
  const reading = readActionProfile(item({ name: "Exploding Bullet", slug: "exploding-bullet", traits: ["magus"], text: "<p><strong>Requirements</strong> You're wielding an unloaded firearm.</p><p>You load your gun with a bullet forged of magic. Interact to reload your firearm, creating an arcane round made from your choice of fire or sonic energy.</p>" }));
  assert.equal(reading.reload, true, "exploding-bullet reads as reloading");
}

// Reload THEN Strike leaves the gun empty: read as reloading, but with its own marker (not `reload`).
{
  const reading = readActionProfile(item({ name: "Risky Reload", slug: "risky-reload", text: "<p><strong>Requirements</strong> You're wielding a firearm.</p><p>You've practiced a technique for rapidly reloading your firearm. Interact to reload a firearm, then make a Strike with that firearm. If the Strike fails, the firearm misfires.</p>" }));
  assert.equal(reading.reloadsBeforeOwnStrike, true, "risky-reload reads as reload-then-Strike");
  assert.equal(reading.reload, false, "risky-reload is not Strike-then-reload");
  assert.ok(!auditFlags(reading).includes("reload-missing"), "risky-reload no reload-missing");
}

// Someone else reloading, or reload as an either/or or two-action-only option, is not the actor's reload.
const notSelf = [
  ["Reload", "reload-cmdr", "<p>Signal all squadmates; each can immediately Interact to reload as a reaction.</p>"],
  ["Seize an Advantage", "seize-x", "<p>You make a ranged Strike or Interact to Reload; doing so does not trigger any reactions.</p>"],
];
for (const [name, slug, text] of notSelf) {
  assert.equal(readActionProfile(item({ name, slug, text })).reload, false, `${slug} is not a self reload`);
}

// "reload 0" / "reload 1 or higher" in a requirement names a weapon property, not a reload.
assert.ok(!auditFlags({ text: "requirements you are wielding a ranged weapon with reload 0. make two strikes.", reload: false, strikes: 0, actionCost: 2 }).includes("reload-missing"));
assert.ok(!auditFlags({ text: "requirements you are wielding a crossbow with reload 1 or higher. take cover.", reload: false, strikes: 0, actionCost: 1 }).includes("reload-missing"));
assert.ok(auditFlags({ text: "requirements reload 0. interact to reload.", reload: false, strikes: 0, actionCost: 1 }).includes("reload-missing"));

// Passive readings are not planned, so the four reading flags are noise on them.
const passiveBase = { passive: true, actionCost: null, variable: false, strikes: 2, ranged: false, target: "ally", reload: false };
const passiveFlags = auditFlags({ ...passiveBase, text: "make a ranged strike. make a strike. you heal yourself. interact to reload." });
assert.deepEqual(passiveFlags, [], `passive skips reading flags: ${passiveFlags}`);
assert.ok(auditFlags({ ...passiveBase, passive: false, actionCost: 1, text: "make a ranged strike. you heal yourself. interact to reload. make a strike." }).length >= 3, "active still flags");
assert.deepEqual(auditFlags({ ...passiveBase, text: "" }), ["no-text"]);

// Allow-list: a listed slug+flag pair is not counted; other flags on the slug still are.
assert.equal(typeof AUDIT_ALLOW, "object");
for (const [slug, why] of Object.entries(AUDIT_ALLOW)) assert.match(String([].concat(why)[0]), /^[a-z-]+: .+/, `${slug} reason names a flag`);
const allowed = item({ name: "Reload", slug: "reload", traits: ["commander"], text: "<p>Signal all squadmates; each can immediately Interact to reload as a reaction.</p>" });
const bucket = auditItems([allowed]).byClass.commander;
assert.equal(bucket.flagged, 0, "allow-listed pair not counted");
const unallowed = auditItems([{ ...allowed, system: { ...allowed.system, slug: "unlisted-reload" } }]);
assert.ok(unallowed.results[0].flags.includes("reload-missing"), "same text under a non-listed slug is flagged");
assert.equal(unallowed.byClass.commander.flagged, 1);
assert.ok(!auditItems([allowed]).results[0].flags.includes("reload-missing"));
// Only the listed flag is dropped; another flag on the same slug still counts.
const twoFlags = item({ name: "Reload", slug: "reload", traits: ["commander"], text: "<p>Signal all squadmates; each can immediately Interact to reload as a reaction. Make a Strike with your sword; a squadmate also makes a ranged Strike.</p>" });
const two = auditItems([twoFlags]);
assert.ok(!two.results[0].flags.includes("reload-missing"), JSON.stringify(two.results[0].flags));
assert.deepEqual(two.results[0].flags, ["ranged-read-as-melee"]);
assert.equal(two.byClass.commander.flagged, 1, "other flag still counts");

// Self-reload exclusions: each is not the actor reloading as part of the action.
const notReloading = {
  "may/can": "<p>A squadmate may Interact to reload as a free action.</p>",
  "to": "<p>You use your free hand to Interact to reload someone else's weapon, nothing more.</p>",
  "one/two actions": "<p>If you spent one action, you Strike. If you spent two actions, you Load the siege engine and Interact to reload your firearm.</p>",
  "conditional": "<p>You brace yourself. If you are holding a loaded crossbow, Interact to reload it before the end of your turn.</p>",
  "must": "<p>Before using this you must Interact to reload your firearm. Then you take cover.</p>",
  "requirement": "<p><strong>Requirements</strong> You Interact to reload your firearm on your last action.</p><p>You take cover behind a wall.</p>",
};
for (const [label, text] of Object.entries(notReloading)) {
  assert.equal(readActionProfile(item({ name: `X ${label}`, slug: `x-${label.replace(/\W/g, "")}`, text })).reload, false, `${label} is not a self reload`);
}
