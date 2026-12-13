import assert from "node:assert/strict";
import { AURA_EVENT, auraCardHtml, auraEventSentence, auraHits, auraRollTags, auraText, createAuraPromptStore, readAura, rememberAuraHit, shouldPromptAura } from "../../auras/prompts.js";
import { auraEngineEnabled, auraSourceEligible, auraTurnEvents, movementEnters } from "../../auras/engine.js";
import { pathEntersWithin } from "../../reactions/geometry.js";

// --- Reading an aura ---------------------------------------------------------------------------

// A bestiary aura with no effects: everything it does is in the description.
const stench = readAura({ slug: "stench", radius: 30, effects: [] }, {
  name: "Stench",
  system: { description: { value: "<p>A creature entering the aura or starting its turn in the aura must succeed at a @Check[fortitude|dc:24] save or become @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 1}.</p>" } },
});
assert.deepEqual([...stench.events].toSorted(), [AURA_EVENT.ENTER, AURA_EVENT.TURN_START], "stench: enter and start of turn");
assert.deepEqual(stench.rolls, ["@Check[fortitude|dc:24]"]);
assert.equal(stench.name, "Stench");
assert.equal(stench.radius, 30);
assert.equal(stench.affects, "all");
assert.equal(stench.text, "A creature entering the aura or starting its turn in the aura must succeed at a DC 24 Fortitude save or become Sickened 1.");

const heat = readAura({ slug: "heat", radius: 10, effects: [] }, {
  name: "Heat",
  system: { description: { value: "<p>A creature that ends its turn within the aura takes @Damage[(2d6+4)[fire],1d4[persistent,fire]] damage.</p>" } },
});
assert.deepEqual([...heat.events], [AURA_EVENT.TURN_END], "heat: end of turn only");
assert.deepEqual(heat.rolls, ["@Damage[(2d6+4)[fire],1d4[persistent,fire]]"], "nested damage brackets are kept whole");
assert.match(heat.text, /takes \(2d6\+4\) fire, 1d4 persistent fire damage/);

// A plain DC in the text, no inline check: Combater writes the check itself.
const dread = readAura({ slug: "dread", radius: 20, effects: [] }, {
  name: "Dread",
  system: { description: { value: "<p>A creature that begins its turn in the aura must attempt a DC 22 Will save.</p>" } },
});
assert.deepEqual([...dread.events], [AURA_EVENT.TURN_START]);
assert.deepEqual(dread.rolls, ["@Check[will|dc:22]"]);

// A structured aura: events and save come from its effects.
const structured = readAura({ slug: "frost", radius: 15, effects: [{ uuid: "x", affects: "enemies", events: ["turn-end"], save: { type: "reflex", dc: 19 } }] }, null);
assert.deepEqual([...structured.events], [AURA_EVENT.TURN_END]);
assert.deepEqual(structured.rolls, ["@Check[reflex|dc:19]"]);
assert.equal(structured.affects, "enemies");
assert.equal(structured.name, "Frost", "no item: the name comes from the slug");

// Passive auras and auras with no trigger ask nothing.
assert.equal(readAura({ slug: "inspiring", radius: 30, effects: [] }, { name: "Inspiring", system: { description: { value: "<p>Allies in the aura gain a +1 status bonus to attack rolls.</p>" } } }), null, "no roll: no card");
assert.equal(readAura({ slug: "vague", radius: 10, effects: [] }, { name: "Vague", system: { description: { value: "<p>Creatures in the aura take a –2 penalty; @Check[will|dc:20] to resist.</p>" } } }), null, "no trigger: no card");
assert.equal(readAura({ slug: "x", radius: 10, effects: [] }, null), null);

assert.deepEqual(auraRollTags("x @Check[will|dc:20|basic] and @Damage[1d6[fire]] then [[/r 1d4]]"), ["@Check[will|dc:20|basic]", "@Damage[1d6[fire]]"]);
assert.equal(auraText("<p>Hello <strong>you</strong> &amp; @Template[emanation|distance:10]{10-foot emanation}</p>"), "Hello you & 10-foot emanation");
assert.ok(auraText(`<p>${"word ".repeat(200)}</p>`).length <= 301, "long text is cut");

// --- Who an event touches ----------------------------------------------------------------------

const sourceToken = { id: "tok-hound" };
const source = { id: "c-hound", tokenId: "tok-hound", name: "Hell Hound", img: "hound.webp", token: sourceToken, disposition: -1,
  auras: [heat, stench] };
const fighter = { id: "c-fighter", tokenId: "tok-fighter", name: "Valeros", img: "v.webp", token: { id: "tok-fighter" }, disposition: 1 };
const wizard = { id: "c-wizard", tokenId: "tok-wizard", name: "Ezren", img: "e.webp", token: { id: "tok-wizard" }, disposition: 1 };
const goblin = { id: "c-goblin", tokenId: "tok-goblin", name: "Goblin", img: "g.webp", token: { id: "tok-goblin" }, disposition: -1 };
const creatures = [source, fighter, wizard, goblin];
const distances = { "tok-fighter": 5, "tok-wizard": 35, "tok-goblin": 5 };
const deps = {
  sources: [source],
  creatures,
  within: (from, to, feet) => (distances[to.tokenId === "tok-hound" ? from.tokenId : to.tokenId] ?? Infinity) <= feet,
  entered: (mover, path, other, feet) => (mover.id === "tok-fighter" || other.id === "tok-fighter") && feet >= 30,
};

const start = auraHits({ kind: AURA_EVENT.TURN_START, subjectId: "c-fighter" }, deps);
assert.deepEqual(start.map((hit) => [hit.aura.slug, hit.targets.map((target) => target.id)]), [["stench", ["c-fighter"]]], "start of turn: only the stench asks");
const end = auraHits({ kind: AURA_EVENT.TURN_END, subjectId: "c-fighter" }, deps);
assert.deepEqual(end.map((hit) => hit.aura.slug), ["heat"]);
assert.deepEqual(auraHits({ kind: AURA_EVENT.TURN_START, subjectId: "c-wizard" }, deps), [], "out of range: nothing");
assert.deepEqual(auraHits({ kind: AURA_EVENT.TURN_START, subjectId: "c-hound" }, deps), [], "the aura's owner is not its own target");

const enter = auraHits({ kind: AURA_EVENT.ENTER, moverId: "c-fighter", path: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }, deps);
assert.deepEqual(enter.map((hit) => [hit.aura.slug, hit.targets.map((target) => target.id)]), [["stench", ["c-fighter"]]], "walking in: the stench (30 ft) asks");
const sourceMoves = auraHits({ kind: AURA_EVENT.ENTER, moverId: "c-hound", path: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }, deps);
assert.deepEqual(sourceMoves.map((hit) => hit.targets.map((target) => target.id)), [["c-fighter"]], "the aura moving onto a creature counts as entering");

const enemyOnly = { ...source, auras: [structured] };
const frost = auraHits({ kind: AURA_EVENT.TURN_END, subjectId: "c-goblin" }, { ...deps, sources: [enemyOnly], within: () => true });
assert.deepEqual(frost, [], "an enemies-only aura skips the owner's allies");
assert.equal(auraHits({ kind: AURA_EVENT.TURN_END, subjectId: "c-fighter" }, { ...deps, sources: [enemyOnly], within: () => true }).length, 1);

// --- Asked once a turn -------------------------------------------------------------------------

const store = createAuraPromptStore();
const event = { kind: AURA_EVENT.ENTER, stamp: "combat:1:2" };
const hit = enter[0];
assert.equal(shouldPromptAura(store, event, hit, hit.targets[0]), true);
rememberAuraHit(store, event, hit, hit.targets[0]);
assert.equal(shouldPromptAura(store, event, hit, hit.targets[0]), false, "back out and in again the same turn: asked once");
assert.equal(shouldPromptAura(store, { ...event, stamp: "combat:1:3" }, hit, hit.targets[0]), true, "next turn: asked again");
assert.equal(shouldPromptAura(store, { ...event, kind: AURA_EVENT.TURN_START }, hit, hit.targets[0]), true, "another trigger is its own question");

// --- The card ----------------------------------------------------------------------------------

assert.equal(auraEventSentence(AURA_EVENT.ENTER, { targets: ["Valeros"], source: "Hell Hound", aura: "Stench" }), "Valeros enters Hell Hound's Stench.");
assert.equal(auraEventSentence(AURA_EVENT.ENTER, { targets: ["Valeros", "Ezren"], source: "Hell Hound", aura: "Stench", sourceMoved: true }), "Hell Hound's Stench reaches Valeros and Ezren.");
assert.equal(auraEventSentence(AURA_EVENT.TURN_START, { targets: ["Valeros"], source: "Hell Hound", aura: "Stench" }), "Valeros starts its turn in Hell Hound's Stench.");
assert.equal(auraEventSentence(AURA_EVENT.TURN_END, { targets: ["Valeros"], source: "Hell Hound", aura: "Heat" }), "Valeros ends its turn in Hell Hound's Heat.");

const html = auraCardHtml({
  kind: AURA_EVENT.TURN_START, round: 2, sentence: "Valeros starts its turn in <Hell> Hound's Stench.",
  source: { name: "Hell Hound", img: "hound.webp" }, aura: { name: "Stench", radius: 30, text: "Must save & stuff." },
  targets: [{ name: "Valeros", img: "v.webp" }, { name: "Ezren", img: "" }],
}, { rollsHtml: '<a class="inline-check">DC 24 Fortitude</a>' });
assert.match(html, /class="pf2e-combater-reaction-card pf2e-combater-aura-card"/);
assert.match(html, /&lt;Hell&gt; Hound/, "the sentence is escaped");
assert.match(html, /Round 2/);
assert.match(html, /<img class="combater-reaction-portrait" src="hound\.webp"/);
assert.match(html, /<strong>Stench<\/strong>/);
assert.match(html, /30 ft/);
assert.match(html, /<a class="inline-check">DC 24 Fortitude<\/a>/, "the enriched roll links go in as they are");
assert.match(html, /Must save &amp; stuff\./);
assert.match(html, /Valeros/);
assert.match(html, /combater-aura-target is-empty/, "a target with no portrait gets the placeholder");
assert.doesNotMatch(auraCardHtml({ kind: AURA_EVENT.ENTER, sentence: "x", source: {}, aura: { name: "A" }, targets: [] }), /combater-aura-rolls/, "no rolls: no rolls line");

// --- Entering, square by square ----------------------------------------------------------------

const scene = { id: "s", grid: { size: 100, distance: 5 } };
const hound = { id: "h", parent: scene, x: 1000, y: 0, width: 1, height: 1, elevation: 0 };
const walker = { id: "w", parent: scene, x: 0, y: 0, width: 1, height: 1, elevation: 0 };
assert.equal(pathEntersWithin(walker, [{ x: 0, y: 0 }, { x: 800, y: 0 }], hound, 10), true, "walking from 50 ft to 10 ft enters a 10-ft aura");
assert.equal(pathEntersWithin(walker, [{ x: 0, y: 0 }, { x: 500, y: 0 }], hound, 10), false, "stopping at 25 ft does not");
assert.equal(pathEntersWithin(walker, [{ x: 800, y: 0 }, { x: 900, y: 0 }], hound, 10), false, "moving about inside is not entering");
assert.equal(pathEntersWithin(walker, [{ x: 0, y: 0 }, { x: 900, y: 100 }, { x: 900, y: 600 }], hound, 10), true, "passing through counts");

// --- The engine's gates ------------------------------------------------------------------------

assert.equal(auraEngineEnabled({ enabled: true, isActiveGM: true, supportedSystem: true }), true);
assert.equal(auraEngineEnabled({ enabled: false, isActiveGM: true, supportedSystem: true }), false, "the setting turns it off");
assert.equal(auraEngineEnabled({ enabled: true, isActiveGM: false, supportedSystem: true }), false, "only the active GM watches");
assert.equal(auraEngineEnabled({ enabled: true, isActiveGM: true, supportedSystem: false }), false, "D&D 5e has no actor.auras");

const npc = (actor = {}, extra = {}) => ({ actor: { auras: new Map([["stench", {}]]), ...actor }, token: { hidden: false }, ...extra });
assert.equal(auraSourceEligible(npc()), true);
assert.equal(auraSourceEligible(npc({ hasPlayerOwner: true })), false, "a player's creature: not the GM's to call");
assert.equal(auraSourceEligible(npc({ auras: new Map() })), false, "no aura");
assert.equal(auraSourceEligible(npc({}, { isDefeated: true })), false, "defeated");
assert.equal(auraSourceEligible(npc({}, { token: { hidden: true } })), false, "hidden: PF2e switches its auras off");

assert.equal(movementEnters({ method: "dragging" }), true);
assert.equal(movementEnters({ method: "undo" }), false, "an undone move enters nothing");
assert.equal(movementEnters({ method: "api" }, { isUndo: true }), false);

const fighterCombatant = { id: "c-fighter" };
const houndCombatant = { id: "c-hound" };
const fight = { id: "f", started: true, round: 2, turn: 1, combatant: fighterCombatant, previous: { combatantId: "c-hound" },
  combatants: new Map([["c-fighter", fighterCombatant], ["c-hound", houndCombatant]]) };
assert.deepEqual(auraTurnEvents(fight, { turn: 1 }), [
  { kind: AURA_EVENT.TURN_END, stamp: "f:2:1", subjectId: "c-hound" },
  { kind: AURA_EVENT.TURN_START, stamp: "f:2:1", subjectId: "c-fighter" },
]);
assert.deepEqual(auraTurnEvents(fight, { "flags.x": 1 }), [], "no turn change: nothing");
assert.deepEqual(auraTurnEvents({ ...fight, started: false }, { turn: 1 }), [], "not started: nothing");

console.log("Aura prompt tests passed.");
