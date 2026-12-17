import assert from "node:assert/strict";
import fs from "node:fs";
import { applySpentResources, fidelityStatus, parseResourceState, pickPartyActor } from "../../dev/outcome/fidelity.js";

// Fixture-shaped inputs: every text format below is copied from fixtures.json `state.me`
// ("rN: Name (cast)", "rank N": "x/y", focusPoints "x/y", "Steel Shield (hardness 5, HP 20/20)",
// consumable uses "x/y", strike loaded true/false).

let nextId = 0;
const uid = () => `id${(nextId += 1)}`;
const clone = (value) => JSON.parse(JSON.stringify(value));

// --- prepared-view builders (the shape the capture serialises: actor.system, entries, items) ---
function spellItem(name, entryId, rank) {
  return { id: uid(), name, type: "spell", system: { location: { value: entryId }, level: { value: rank } } };
}
function preparedEntry(name, byRank, items) {
  const id = uid();
  const slots = {};
  for (const [rank, names] of Object.entries(byRank)) {
    slots[`slot${rank}`] = {
      value: 0,
      max: names.length,
      prepared: names.map((spellName) => {
        const item = items.find((entry) => entry.name === spellName && entry.system.location.value === id) ?? spellItem(spellName, id, Number(rank));
        if (!items.includes(item)) items.push(item);
        return { id: item.id, expended: false };
      }),
    };
  }
  return { id, name, type: "spellcastingEntry", system: { prepared: { value: "prepared" }, tradition: { value: "divine" }, slots } };
}
function spontaneousEntry(name, slotsByRank, spells, items) {
  const id = uid();
  const slots = Object.fromEntries(Object.entries(slotsByRank).map(([rank, max]) => [`slot${rank}`, { value: max, max }]));
  for (const [spellName, rank] of spells) items.push(spellItem(spellName, id, rank));
  return { id, name, type: "spellcastingEntry", system: { prepared: { value: "spontaneous" }, slots } };
}
function strikeView(label, { reload = null, loaded = null } = {}) {
  const view = { label, item: { id: uid(), name: label } };
  if (reload) view.ammunition = { requiresReload: true, loaded: loaded === false ? [] : [{ quantity: 1 }] };
  return view;
}
function actorView({ name, level, cls, entries = [], items = [], strikes = [], focus = { value: 0, max: 0 }, shield = null }) {
  return {
    id: uid(),
    name,
    type: "character",
    level,
    class: { name: cls },
    system: { resources: { focus: { ...focus }, heroPoints: { value: 3, max: 3 } }, attributes: { shield: shield ?? {} }, actions: strikes },
    items,
    strikes,
    spellcasting: entries,
  };
}
const found = (view, name) => view.items.find((item) => item.name === name);
const record = (entry, rank, spellName, items) => entry.system.slots[`slot${rank}`].prepared.filter((rec) => items.find((item) => item.id === rec.id)?.name === spellName);

// --- real-shaped pilot snapshots (state.me) ---
function clericL1Me() {
  return {
    name: "Cleric Cloistered Cleric 1", class: "Cleric", level: 1, heroPoints: 1, focusPoints: "0/0", shield: null, effects: ["Spell Effect: Bless", "Spell Effect: Shield"],
    strikes: [
      { name: "Staff", range: null, reload: null, held: "held", hands: 2 },
      { name: "Unarmed Attack", range: null, reload: null, held: "worn", hands: 0 },
    ],
    activities: [],
    spellcasting: [{
      name: "Cleric Spellcasting", tradition: "divine", type: "prepared", slots: { "rank 0": "5/5", "rank 1": "2/2" },
      prepared: ["r0: Divine Lance", "r0: Guidance", "r0: Shield", "r0: Stabilize", "r0: Void Warp", "r1: Bless (cast)", "r1: Heal"],
      spells: [{ name: "Divine Lance", rank: "cantrip" }, { name: "Guidance", rank: "cantrip" }, { name: "Shield", rank: "cantrip" }, { name: "Stabilize", rank: "cantrip" }, { name: "Void Warp", rank: "cantrip" }, { name: "Bless", rank: 1 }, { name: "Heal", rank: 1 }],
    }],
    consumables: [{ name: "Healing Potion (Lesser)", quantity: 2, carried: "worn", uses: "1/1" }],
  };
}
function clericL1View() {
  const items = [];
  const entry = preparedEntry("Cleric Spellcasting", { 0: ["Divine Lance", "Guidance", "Shield", "Stabilize", "Void Warp"], 1: ["Bless", "Heal"] }, items);
  items.push({ id: uid(), name: "Healing Potion (Lesser)", type: "consumable", system: { quantity: 3, uses: { value: 1, max: 1 } } });
  return { entry, items, view: actorView({ name: "Cleric Cloistered Cleric 1", level: 1, cls: "Cleric", entries: [entry], items, strikes: [strikeView("Staff"), strikeView("Unarmed Attack")] }) };
}
function clericL5Me() {
  return {
    name: "Cleric Cloistered Cleric 5", class: "Cleric", level: 5, heroPoints: 1, focusPoints: "0/0", shield: null,
    strikes: [{ name: "+1 Striking Mace", reload: null }, { name: "Unarmed Attack", reload: null }],
    activities: [{ name: "Reach Spell" }, { name: "Battle Medicine" }, { name: "Divine Infusion" }],
    spellcasting: [{
      name: "Cleric Spellcasting", tradition: "divine", type: "prepared", slots: { "rank 0": "5/5", "rank 1": "3/3", "rank 2": "3/3", "rank 3": "2/2" },
      prepared: ["r0: Divine Lance", "r0: Void Warp", "r0: Daze", "r0: Shield", "r0: Haunting Hymn", "r1: Heal", "r1: Harm", "r1: Fear", "r2: Spiritual Armament", "r2: Noise Blast", "r2: Blood Vendetta", "r3: Heroism", "r3: Vampiric Feast"],
      spells: [],
    }],
    consumables: [
      { name: "Elixir of Life (Lesser)", quantity: 1, uses: "1/1" },
      { name: "Scroll of Spiritual Armament (Rank 2)", quantity: 2, uses: "1/1", spell: "Spiritual Armament rank 2" },
      { name: "Wand of Heal (Rank 1)", quantity: 1, uses: "0/1", spell: "Heal rank 1" },
    ],
  };
}
function clericL5View(build) {
  const items = [];
  const prepared = build === "guides"
    ? { 0: ["Divine Lance", "Void Warp", "Shield", "Guidance", "Stabilize"], 1: ["Heal", "Harm", "Bless"], 2: ["Spiritual Weapon", "Holy Light", "Zealous Conviction"], 3: ["Heroism", "Spiritual Guardian"] }
    : { 0: ["Divine Lance", "Void Warp", "Daze", "Shield", "Haunting Hymn"], 1: ["Heal", "Harm", "Fear"], 2: ["Spiritual Armament", "Noise Blast", "Blood Vendetta"], 3: ["Heroism", "Vampiric Feast"] };
  const entry = preparedEntry("Cleric Spellcasting", prepared, items);
  for (const name of ["Reach Spell", "Battle Medicine", "Divine Infusion"]) items.push({ id: uid(), name, type: "feat", system: {} });
  for (const name of ["Elixir of Life (Lesser)", "Scroll of Spiritual Armament (Rank 2)", "Wand of Heal (Rank 1)"]) items.push({ id: uid(), name, type: "consumable", system: { quantity: 1, uses: { value: 1, max: 1 } } });
  return actorView({ name: "Cleric Cloistered Cleric 5", level: 5, cls: "Cleric", entries: [entry], items, strikes: [strikeView("+1 Striking Mace"), strikeView("Unarmed Attack")] });
}
function gunslingerMe(loaded) {
  return {
    name: "Gunslinger Triggerbrand 1", class: "Gunslinger", level: 1, heroPoints: 1, focusPoints: "0/0", shield: null,
    strikes: [
      { name: "Rapier Pistol", range: 30, reload: "1", loaded, held: "held", hands: 1 },
      { name: "Unarmed Attack", range: null, reload: null, held: "worn", hands: 0 },
    ],
    activities: [{ name: "Spring the Trap" }, { name: "Touch and Go" }],
    spellcasting: [], consumables: [{ name: "Frost Vial (Lesser)", quantity: 2, carried: "worn" }],
  };
}
function gunslingerView() {
  const items = [{ id: uid(), name: "Spring the Trap", type: "feat", system: {} }, { id: uid(), name: "Touch and Go", type: "feat", system: {} }, { id: uid(), name: "Frost Vial (Lesser)", type: "consumable", system: { quantity: 5 } }];
  return actorView({ name: "Gunslinger Triggerbrand 1", level: 1, cls: "Gunslinger", items, strikes: [strikeView("Rapier Pistol", { reload: "1", loaded: true }), strikeView("Unarmed Attack")] });
}

// ---------------------------------------------------------------- applySpentResources: "(cast)" slots
{
  const { entry, items, view } = clericL1View();
  const me = clericL1Me();
  const before = clone(view);
  const out = applySpentResources(view, { me }, 2, { items: {} });
  assert.deepEqual(view, before, "input view is not mutated");
  const outEntry = out.view.spellcasting[0];
  assert.equal(record(outEntry, 1, "Bless", items)[0].expended, true, "Bless (cast) is expended");
  assert.equal(record(outEntry, 1, "Heal", items)[0].expended, false, "Heal is not cast");
  assert.equal(record(outEntry, 0, "Shield", items)[0].expended, false);
  assert.ok(out.applied.some((line) => /Bless/.test(line) && /expended/.test(line)), `applied lists Bless: ${out.applied}`);
  assert.deepEqual(out.gaps, []);
  assert.equal(entry.system.slots.slot1.prepared[0].expended, false, "source entry untouched");
}

// A stale expended flag on the candidate is reset when the snapshot did not cast it.
{
  const { items, view } = clericL1View();
  view.spellcasting[0].system.slots.slot1.prepared[1].expended = true; // Heal
  const out = applySpentResources(view, { me: clericL1Me() }, 2, {});
  assert.equal(record(out.view.spellcasting[0], 1, "Heal", items)[0].expended, false, "Heal restored to unexpended");
}

// Several copies of one spell: only the cast count is expended ("r1: Heal", "r1: Heal (cast)").
{
  const items = [];
  const entry = preparedEntry("Divine Prepared Spells", { 1: ["Heal", "Heal", "Heal", "Sanctuary"] }, items);
  const view = actorView({ name: "Acolyte", level: 1, cls: "Cleric", entries: [entry], items });
  const me = { name: "Acolyte", spellcasting: [{ name: "Divine Prepared Spells", type: "prepared", slots: { "rank 1": "0/4" }, prepared: ["r1: Heal (cast)", "r1: Heal (cast)", "r1: Heal", "r1: Sanctuary"] }] };
  const out = applySpentResources(view, { me }, 3, {});
  const heals = record(out.view.spellcasting[0], 1, "Heal", items).map((rec) => rec.expended);
  assert.deepEqual(heals, [true, true, false], "two of three Heals expended");
  assert.deepEqual(out.gaps, []);
}

// A "(cast)" that matches no prepared slot is a gap (partial), not a silent skip.
{
  const { view } = clericL1View();
  const me = clericL1Me();
  me.spellcasting[0].prepared.push("r3: Divine Wrath (cast)");
  const out = applySpentResources(view, { me }, 2, {});
  assert.ok(out.gaps.some((gap) => /Divine Wrath/.test(gap)), `unmatched cast is a gap: ${out.gaps}`);
  assert.equal(fidelityStatus({ mismatches: [], gaps: out.gaps }), "partial");
}

// Prepared slots reference spells through the shared items table (sha1 entries) when the view is deduplicated.
{
  const { view, items } = clericL1View();
  const table = Object.fromEntries(items.map((item) => [`sha-${item.id}`, item]));
  const deduped = { ...view, items: items.map((item) => `sha-${item.id}`) };
  const out = applySpentResources(deduped, { me: clericL1Me() }, 2, { items: table });
  assert.equal(record(out.view.spellcasting[0], 1, "Bless", items)[0].expended, true, "names resolved through the items table");
  // The consumable changed, so its item is inlined; untouched items stay hash references.
  assert.equal(out.view.items.filter((entry) => typeof entry === "string").length, items.length - 1);
  assert.equal(out.view.items.find((entry) => typeof entry === "object").system.quantity, 2);
}

// ---------------------------------------------------------------- spontaneous slots, focus, hero points
{
  const items = [];
  const entry = spontaneousEntry("Occult Spontaneous Spells", { 1: 4, 2: 4, 3: 3 }, [["Blindness", 3], ["Force Barrage", 1]], items);
  const view = actorView({ name: "Dero Magister 1", level: 5, cls: undefined, entries: [entry], items, focus: { value: 1, max: 1 } });
  const me = {
    name: "Dero Magister 1", focusPoints: "1/2",
    spellcasting: [{ name: "Occult Spontaneous Spells", type: "spontaneous", slots: { "rank 1": "3/4", "rank 2": "4/4", "rank 3": "2/3" }, spells: [{ name: "Blindness", rank: 3 }, { name: "Force Barrage", rank: 1 }] }],
  };
  const out = applySpentResources(view, { me }, 2, {});
  assert.equal(out.view.spellcasting[0].system.slots.slot1.value, 3);
  assert.equal(out.view.spellcasting[0].system.slots.slot2.value, 4);
  assert.equal(out.view.spellcasting[0].system.slots.slot3.value, 2);
  assert.equal(out.view.system.resources.focus.value, 1);
  assert.equal(out.view.system.resources.focus.max, 2);
  assert.ok(out.gaps.some((gap) => /focus/.test(gap)), "view focus max 1 differs from snapshot 1/2");
  assert.ok(out.applied.some((line) => /rank 3.*2\/3|slot3/.test(line)));
}
{
  const view = actorView({ name: "Fighter 3", level: 3, cls: "Fighter" });
  const out = applySpentResources(view, { me: { name: "Fighter 3", heroPoints: 1, focusPoints: "0/0", spellcasting: [], strikes: [], consumables: [] } }, 1, {});
  assert.equal(out.view.system.resources.heroPoints.value, 1, "hero points set from the snapshot");
  assert.equal(out.view.system.resources.focus.value, 0);
  assert.equal(out.view.system.resources.focus.max, 0);
  assert.deepEqual(out.gaps, []);
}
{
  const view = actorView({ name: "Cleric", level: 5, cls: "Cleric", focus: { value: 2, max: 2 } });
  const out = applySpentResources(view, { me: { name: "Cleric", focusPoints: "0/3", spellcasting: [] } }, 2, {});
  assert.equal(out.view.system.resources.focus.value, 0, "focus spent down to 0/3");
  assert.equal(out.view.system.resources.focus.max, 3);
}

// ---------------------------------------------------------------- consumables
{
  const items = [];
  const entry = preparedEntry("Cleric Spellcasting", { 0: ["Shield"] }, items);
  items.push(
    { id: uid(), name: "Elixir of Life (Lesser)", type: "consumable", system: { quantity: 4, uses: { value: 1, max: 1 } } },
    { id: uid(), name: "Wand of Heal (Rank 1)", type: "consumable", system: { quantity: 1, uses: { value: 1, max: 1 } } },
  );
  const view = actorView({ name: "Cleric Cloistered Cleric 5", level: 5, cls: "Cleric", entries: [entry], items });
  const me = clericL5Me();
  me.spellcasting = [];
  const out = applySpentResources(view, { me }, 2, {});
  assert.equal(found(out.view, "Elixir of Life (Lesser)").system.quantity, 1, "quantity from the snapshot");
  assert.equal(found(out.view, "Wand of Heal (Rank 1)").system.uses.value, 0, "wand spent: uses 0/1");
  assert.equal(found(out.view, "Wand of Heal (Rank 1)").system.uses.max, 1);
  assert.ok(out.gaps.some((gap) => /Scroll of Spiritual Armament/.test(gap)), "consumable the view lacks is a gap");
  assert.equal(found(view, "Wand of Heal (Rank 1)").system.uses.value, 1, "input item untouched");
}

// A candidate consumable the pilot did not list is zeroed (the snapshot is the source of truth).
{
  const items = [
    { id: uid(), name: "Healing Potion (Lesser)", type: "consumable", system: { quantity: 3, uses: { value: 1, max: 1 } } },
    { id: uid(), name: "Frost Vial (Lesser)", type: "consumable", system: { quantity: 5 } },
    { id: uid(), name: "Rope", type: "equipment", system: { quantity: 1 } },
  ];
  const view = actorView({ name: "Fighter 3", level: 3, cls: "Fighter", items });
  const me = { name: "Fighter 3", spellcasting: [], consumables: [{ name: "Healing Potion (Lesser)", quantity: 2, uses: "1/1" }] };
  const out = applySpentResources(view, { me }, 1, {});
  assert.equal(found(out.view, "Frost Vial (Lesser)").system.quantity, 0, "unlisted consumable zeroed");
  assert.equal(found(out.view, "Healing Potion (Lesser)").system.quantity, 2);
  assert.equal(found(out.view, "Rope").system.quantity, 1, "non-consumables untouched");
  assert.equal(found(view, "Frost Vial (Lesser)").system.quantity, 5, "input untouched");
  assert.deepEqual(out.gaps, []);
  // No consumable list in the state at all: nothing is zeroed, the fixture is partial.
  const noList = applySpentResources(view, { me: { name: "Fighter 3", spellcasting: [] } }, 1, {});
  assert.equal(found(noList.view, "Frost Vial (Lesser)").system.quantity, 5, "nothing zeroed without a list");
  assert.ok(noList.gaps.some((gap) => /consumable list/.test(gap)), `${noList.gaps}`);
  assert.equal(fidelityStatus({ mismatches: [], gaps: noList.gaps }), "partial");
}

// ---------------------------------------------------------------- shield
{
  const shieldItem = { id: "shield1", name: "Steel Shield", type: "shield", system: { hp: { value: 20, max: 20 }, hardness: 5 } };
  const view = actorView({ name: "Cleric Warpriest 3", level: 3, cls: "Cleric", items: [shieldItem], shield: { itemId: "shield1", name: "Steel Shield", raised: false, hp: { value: 20, max: 20 }, hardness: 5 } });
  const me = { name: "Cleric Warpriest 3", shield: "Steel Shield (hardness 5, HP 12/20)", effects: ["Effect: Raise a Shield", "Spell Effect: Bless"], spellcasting: [] };
  const out = applySpentResources(view, { me }, 2, {});
  assert.equal(out.view.system.attributes.shield.raised, true, "Raise a Shield effect raises the shield");
  assert.equal(out.view.system.attributes.shield.hp.value, 12);
  assert.equal(found(out.view, "Steel Shield").system.hp.value, 12, "shield item HP from the snapshot");
  assert.deepEqual(out.gaps, []);
  const parenthesised = applySpentResources(view, { me: { ...me, shield: "Sturdy Shield (Lesser) (hardness 10, HP 80/80)", effects: [] } }, 2, {});
  assert.ok(parenthesised.gaps.some((gap) => /Sturdy Shield \(Lesser\)/.test(gap)), "name with parentheses is parsed whole and reported as missing");
  assert.equal(parenthesised.view.system.attributes.shield.raised, false);
  const none = applySpentResources(view, { me: { ...me, shield: null, effects: [] } }, 2, {});
  assert.equal(none.view.system.attributes.shield.raised, false);
}

// ---------------------------------------------------------------- gun loaded state (loaded-gun case)
{
  const loaded = applySpentResources(gunslingerView(), { me: gunslingerMe(true) }, 3, {});
  const pistol = loaded.view.strikes.find((entry) => entry.label === "Rapier Pistol");
  assert.equal(pistol.ammunition.requiresReload, true);
  assert.ok(pistol.ammunition.loaded.some((round) => Number(round.quantity ?? 1) > 0), "loaded gun has a round");
  assert.deepEqual(loaded.view.system.actions.find((entry) => entry.label === "Rapier Pistol").ammunition, pistol.ammunition, "system.actions agrees with strikes");
  assert.equal(loaded.view.strikes.find((entry) => entry.label === "Unarmed Attack").ammunition, undefined, "non-reload strike untouched");
  assert.equal(found(loaded.view, "Frost Vial (Lesser)").system.quantity, 2);
  assert.deepEqual(loaded.gaps, []);

  const empty = applySpentResources(gunslingerView(), { me: gunslingerMe(false) }, 1, {});
  const dry = empty.view.strikes.find((entry) => entry.label === "Rapier Pistol");
  assert.equal(dry.ammunition.requiresReload, true);
  assert.equal(dry.ammunition.loaded.some((round) => Number(round.quantity ?? 1) > 0), false, "unloaded gun has no round (reader derives startsUnloaded)");

  const unknown = applySpentResources(gunslingerView(), { me: gunslingerMe(undefined) }, 1, {});
  assert.ok(unknown.gaps.some((gap) => /Rapier Pistol/.test(gap) && /load/.test(gap)), `unknown load state is partial: ${unknown.gaps}`);
  assert.equal(fidelityStatus({ mismatches: [], gaps: unknown.gaps }), "partial");

  // Reload "-" does not track ammunition.
  const dash = gunslingerMe(null);
  dash.strikes[0].reload = "-";
  const dashed = applySpentResources(gunslingerView(), { me: dash }, 1, {});
  assert.deepEqual(dashed.gaps, []);
  // Reload "0" (Shortbow) needs no reload: no load state expected, no ammunition written.
  const zero = gunslingerMe(undefined);
  zero.strikes[0] = { name: "Shortbow", range: 60, reload: "0", held: "held", hands: 2 };
  const bow = gunslingerView();
  bow.strikes[0] = strikeView("Shortbow");
  assert.deepEqual(parseResourceState(zero).issues, []);
  const zeroed = applySpentResources(bow, { me: zero }, 1, {});
  assert.deepEqual(zeroed.gaps.filter((gap) => /Shortbow/.test(gap)), []);
  assert.equal(zeroed.view.strikes[0].ammunition, undefined);
}

// ---------------------------------------------------------------- fighter: nothing to spend, still restorable
{
  const me = { name: "Fighter 3", class: "Fighter", level: 3, heroPoints: 1, focusPoints: "0/0", shield: null, strikes: [{ name: "+1 Greatsword", reload: null }], activities: [{ name: "Vicious Swing" }], spellcasting: [], consumables: [{ name: "Healing Potion (Lesser)", quantity: 2, uses: "1/1" }] };
  const items = [{ id: uid(), name: "Healing Potion (Lesser)", type: "consumable", system: { quantity: 3, uses: { value: 1, max: 1 } } }, { id: uid(), name: "Vicious Swing", type: "feat", system: {} }];
  const view = actorView({ name: "Fighter 3", level: 3, cls: "Fighter", items, strikes: [strikeView("+1 Greatsword")] });
  const picked = pickPartyActor(me, [view]);
  assert.equal(picked.view, view);
  assert.deepEqual(picked.mismatches, []);
  const out = applySpentResources(view, { me }, 2, {});
  assert.deepEqual(out.gaps, []);
  assert.equal(fidelityStatus({ mismatches: picked.mismatches, gaps: out.gaps }), "restorable");
}

// ---------------------------------------------------------------- round > 1 with no resource text at all
{
  const view = actorView({ name: "Fighter 3", level: 3, cls: "Fighter" });
  const bare = { name: "Fighter 3", strikes: [{ name: "+1 Greatsword", reload: null }] };
  assert.ok(applySpentResources(view, { me: bare }, 2, {}).gaps.some((gap) => /spent resources/.test(gap)), "round 2 with no resource text is partial");
  assert.deepEqual(applySpentResources(view, { me: bare }, 1, {}).gaps, [], "round 1 has nothing spent");
}

// ---------------------------------------------------------------- pickPartyActor: build selection (cleric H2)
{
  const me = clericL5Me();
  const guides = clericL5View("guides");
  const pilots = clericL5View("pilot");
  // "(guides)" first used to win. The pilot's build is chosen on its overlap instead.
  const picked = pickPartyActor(me, [guides, pilots]);
  assert.equal(picked.view, pilots, "the pilot's build wins over the first (guides) candidate");
  assert.deepEqual(picked.mismatches, []);
  assert.ok(picked.score > 0.9, `score ${picked.score}`);

  const wrong = pickPartyActor(me, [guides]);
  assert.equal(wrong.view, null, "only the Spiritual Weapon build exists: unrestorable");
  assert.ok(wrong.mismatches.some((line) => /build mismatch/.test(line) && /Spiritual Armament/.test(line) && /Noise Blast/.test(line) && /Haunting Hymn/.test(line)), `missing signature spells are named: ${wrong.mismatches}`);
  assert.ok(wrong.score > 0 && wrong.score < pickPartyActor(me, [pilots]).score);
  assert.equal(fidelityStatus({ mismatches: wrong.mismatches, gaps: [] }), "unrestorable");

  // Spirit Blast (pilot) vs Spiritual Weapon (candidate): named both ways in the notes.
  const spirit = clericL5Me();
  spirit.spellcasting[0].prepared.push("r6: Spirit Blast");
  const asked = pickPartyActor(spirit, [pilots]);
  assert.equal(asked.view, null);
  assert.ok(asked.mismatches.some((line) => /Spirit Blast/.test(line)), `Spirit Blast reported missing: ${asked.mismatches}`);
}

// H1-style cleric end to end: picked, then slots restored, status restorable.
{
  const { view } = clericL1View();
  const me = clericL1Me();
  const picked = pickPartyActor(me, [view]);
  assert.equal(picked.view, view);
  const applied = applySpentResources(picked.view, { me }, 2, {});
  assert.equal(fidelityStatus({ mismatches: picked.mismatches, gaps: applied.gaps }), "restorable");
}

// Gunslinger gear (Arquebus vs Flintlock Pistol + Rapier): unrestorable, strikes named.
{
  const me = gunslingerMe(true);
  me.name = "Gunslinger Drifter 5";
  me.strikes = [{ name: "Arquebus", range: 150, reload: "1", loaded: true, held: "held", hands: 2 }, { name: "Unarmed Attack", reload: null }];
  me.activities = [];
  const gear = actorView({ name: "Gunslinger Drifter 5", level: 1, cls: "Gunslinger", strikes: [strikeView("Flintlock Pistol", { reload: "1", loaded: true }), strikeView("Rapier"), strikeView("Unarmed Attack")] });
  const picked = pickPartyActor(me, [gear]);
  assert.equal(picked.view, null);
  assert.ok(picked.mismatches.some((line) => /build mismatch/.test(line) && /Arquebus/.test(line)), `${picked.mismatches}`);
  assert.equal(fidelityStatus({ mismatches: picked.mismatches, gaps: [] }), "unrestorable");
}

// Class and level mismatches are build mismatches; consumables and shield are gear (partial).
{
  const me = { name: "Fighter 3", class: "Fighter", level: 3, strikes: [], activities: [], spellcasting: [], consumables: [{ name: "Healing Potion (Lesser)", quantity: 2, uses: "1/1" }], shield: "Steel Shield (hardness 5, HP 20/20)" };
  const lvl = pickPartyActor(me, [actorView({ name: "Fighter 3", level: 5, cls: "Fighter" })]);
  assert.equal(lvl.view, null);
  assert.ok(lvl.mismatches.some((line) => /level/.test(line)));
  const gear = pickPartyActor(me, [actorView({ name: "Fighter 3", level: 3, cls: "Fighter" })]);
  assert.ok(gear.view, "gear differences alone do not drop the actor");
  assert.ok(gear.mismatches.some((line) => /gear mismatch/.test(line)));
  assert.equal(fidelityStatus({ mismatches: gear.mismatches, gaps: [] }), "partial");
}

// Empty and invalid candidate lists.
{
  assert.deepEqual(pickPartyActor(clericL1Me(), []), { view: null, score: 0, mismatches: ["build mismatch: no candidate party actor"], ranked: [] });
  assert.equal(pickPartyActor(clericL1Me(), [null, undefined]).view, null);
}

// ---------------------------------------------------------------- fidelityStatus
assert.equal(fidelityStatus({ mismatches: [], gaps: [] }), "restorable");
assert.equal(fidelityStatus({}), "restorable");
assert.equal(fidelityStatus({ mismatches: [], gaps: ["Goblin: HP estimated from health"] }), "partial");
assert.equal(fidelityStatus({ mismatches: ["gear mismatch: shield: Steel Shield"], gaps: [] }), "partial");
assert.equal(fidelityStatus({ mismatches: ["build mismatch: spells: Spirit Blast"], gaps: ["x"] }), "unrestorable");
assert.equal(fidelityStatus({ mismatches: ["something unclassified"], gaps: [] }), "unrestorable", "unknown mismatch kinds are not silently restorable");

// ---------------------------------------------------------------- text parsing
{
  const parsed = parseResourceState(clericL5Me());
  assert.equal(parsed.issues.length, 0);
  assert.equal(parsed.spellcasting[0].prepared.length, 13);
  assert.deepEqual(parsed.spellcasting[0].prepared.find((entry) => entry.name === "Noise Blast"), { rank: 2, name: "Noise Blast", cast: false });
  assert.equal(parsed.focus.value, 0);
  assert.equal(parsed.heroPoints, 1);
  assert.deepEqual(parsed.consumables[2], { name: "Wand of Heal (Rank 1)", quantity: 1, uses: { value: 0, max: 1 }, spell: "Heal rank 1" });
  const cast = parseResourceState(clericL1Me());
  assert.deepEqual(cast.spellcasting[0].prepared.find((entry) => entry.name === "Bless"), { rank: 1, name: "Bless", cast: true });
  assert.deepEqual(cast.spellcasting[0].slots[1], { value: 2, max: 2 });
  const shielded = parseResourceState({ shield: "Sturdy Shield (Lesser) (hardness 10, HP 80/80)", effects: [{ name: "Effect: Raise a Shield" }] });
  assert.deepEqual(shielded.shield, { name: "Sturdy Shield (Lesser)", hardness: 10, hp: 80, max: 80, raised: true });
  const odd = parseResourceState({ focusPoints: "lots", shield: "a shield", spellcasting: [{ name: "x", type: "prepared", slots: { top: "1-2" }, prepared: ["Heal"] }] });
  assert.ok(odd.issues.length >= 4, `unparseable text is reported, not dropped: ${odd.issues}`);
  assert.equal(parseResourceState(null).issues[0], "no state.me");
}

// ---------------------------------------------------------------- the real fixture set (skipped when absent)
const FIXTURES = process.env.COMBATER_FIXTURES ?? "C:/tmp/fvtt-aura/Data/outcome-fixtures/fixtures.json";
if (fs.existsSync(FIXTURES)) {
  const fixtures = JSON.parse(fs.readFileSync(FIXTURES, "utf8"));
  const items = (me) => [
    ...(me.consumables ?? []).map((entry) => ({ id: uid(), name: entry.name, type: "consumable", system: { quantity: 9, uses: { value: 1, max: 1 } } })),
    ...(me.activities ?? []).map((entry) => ({ id: uid(), name: entry.name, type: "feat", system: {} })),
  ];
  // A candidate built from the snapshot itself: every text format must restore with no mismatch and no gap.
  const selfView = (me) => {
    const pool = items(me);
    const entries = (me.spellcasting ?? []).map((entry, index) => {
      if (entry.type === "prepared") {
        const byRank = {};
        for (const line of entry.prepared ?? []) {
          const [, rank, name] = /^r(\d+): (.+?)(?: \(cast\))?$/.exec(line);
          (byRank[rank] ??= []).push(name);
        }
        return preparedEntry(entry.name ?? `entry${index}`, byRank, pool);
      }
      const slots = Object.fromEntries(Object.entries(entry.slots ?? {}).map(([key, value]) => [key.replace("rank ", ""), Number(value.split("/")[1])]));
      return { ...spontaneousEntry(entry.name ?? `entry${index}`, slots, (entry.spells ?? []).map((spell) => [spell.name, spell.rank]), pool), ...(entry.type === "focus" || entry.type === "innate" ? { system: { prepared: { value: entry.type }, slots: {} } } : {}) };
    });
    const focusMax = Number(String(me.focusPoints ?? "0/0").split("/")[1]);
    const strikes = (me.strikes ?? []).map((strike) => strikeView(strike.name, { reload: strike.reload && strike.reload !== "-" ? strike.reload : null, loaded: strike.loaded }));
    const shield = typeof me.shield === "string" ? /^(.+) \(hardness (\d+), HP (\d+)\/(\d+)\)$/.exec(me.shield) : null;
    if (shield) pool.push({ id: uid(), name: shield[1], type: "shield", system: { hp: { value: Number(shield[4]), max: Number(shield[4]) }, hardness: Number(shield[2]) } });
    return actorView({ name: me.name, level: me.level, cls: me.class, entries, items: pool, strikes, focus: { value: focusMax, max: focusMax }, shield: shield ? { raised: false, hp: {}, name: shield[1] } : null });
  };
  const castTotal = (me) => (me.spellcasting ?? []).reduce((sum, entry) => sum + (entry.prepared ?? []).filter((line) => /\(cast\)$/.test(line)).length, 0);
  const tally = { restorable: 0, partial: 0, unrestorable: 0 };
  const parse = { full: 0, partial: 0, none: 0 };
  let castApplied = 0;
  let castSeen = 0;
  for (const fixture of fixtures) {
    const me = fixture.state?.me;
    const parsed = parseResourceState(me);
    if (!me) parse.none += 1;
    else if (parsed.issues.length) parse.partial += 1;
    else parse.full += 1;
    assert.deepEqual(parsed.issues, [], `${fixture.id}: every text format parses`);
    const view = selfView(me);
    const picked = pickPartyActor(me, [view]);
    assert.deepEqual(picked.mismatches, [], `${fixture.id}: the snapshot's own build has no mismatch`);
    const out = applySpentResources(picked.view, fixture.state, fixture.round, {});
    const hunks = out.applied.filter((line) => /expended/.test(line)).length;
    castApplied += hunks;
    castSeen += castTotal(me);
    // The only gaps left are the pilot's own limits: a flexible entry's focus max etc. are consistent here.
    assert.deepEqual(out.gaps, [], `${fixture.id}: ${out.gaps}`);
    tally[fidelityStatus({ mismatches: picked.mismatches, gaps: out.gaps })] += 1;
  }
  assert.equal(castApplied, castSeen, "every '(cast)' marker in the fixture set is applied to a slot");
  assert.ok(castSeen >= 130, `the set has about 137 '(cast)' markers, saw ${castSeen}`);
  assert.equal(tally.restorable, fixtures.length);
  assert.equal(parse.full, fixtures.length);
  if (process.env.FIDELITY_COUNTS) console.log("fixture parse", JSON.stringify(parse), "status", JSON.stringify(tally), "cast", castSeen);
}
