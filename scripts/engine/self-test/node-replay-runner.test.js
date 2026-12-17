// Node fixture replay runner: shim math, hydrator, strict miss counter, compare mode, and one hand-built
// snapshot (run5 L1 Cloistered Cleric r2) planned end to end through the live pipeline.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createMeasurePath, footprintDistance } from "../../dev/outcome/node-shims/geometry.mjs";
import { createMissCounter, hydrateActor, resolveActorView } from "../../dev/outcome/node-shims/board.mjs";
import { splitActorParts } from "../../dev/outcome/capture.js";
import { GLOBAL_NAMES, collisionKey, recordedCollisions } from "../../dev/outcome/node-shims/install.mjs";
import {
  compareReports, filterFixtures, formatSummary, loadSnapshot, mergeSnapshots, parseArgs, replayFixture, resolveSnapshotPaths, runFixtureSet, summarize,
} from "../../dev/outcome/node-replay.mjs";

const fixtureUrl = (name) => new URL(`../../dev/outcome/node-shims/fixtures/${name}`, import.meta.url);

// ---- geometry: PF2e 5-10-5 diagonals carried across waypoints; footprint edge distance ----
{
  const measure = createMeasurePath({ size: 100, distance: 5 });
  assert.equal(measure([{ x: 50, y: 50 }, { x: 350, y: 350 }]).distance, 20, "3 diagonals cost 5+10+5");
  assert.equal(measure([{ x: 50, y: 50 }, { x: 150, y: 150 }, { x: 250, y: 250 }]).distance, 15, "the diagonal count carries over a waypoint");
  assert.equal(measure([{ x: 50, y: 50 }, { x: 650, y: 50 }]).distance, 30);
  assert.equal(createMeasurePath({ size: 100, distance: 5, diagonals: 0 })([{ x: 50, y: 50 }, { x: 350, y: 350 }]).distance, 15, "equidistant rule");
  // Foundry's SquareGrid#_measurePath: `cost` counts the spaces, `distance` measures the points themselves.
  // An off-center point (a tiny token at a square's corner, center 1525,1225) is farther than its square.
  const offCenter = measure([{ x: 1650, y: 1150 }, { x: 1525, y: 1225 }]);
  assert.equal(offCenter.cost, 5, "cost: one diagonal square");
  assert.equal(offCenter.distance, 6.25, "distance: 1.25 x 0.75 squares under 5-10-5");
  assert.equal(measure([{ x: 1450, y: 1150 }, { x: 1525, y: 1225 }]).distance, 3.75, "a nearer corner measures under 5 ft");
  assert.equal(measure([{ x: 50, y: 50 }, { x: 150, y: 150 }, { x: 250, y: 250 }]).cost, 15);
  const large = { x: 0, y: 0, width: 2, height: 2 };
  assert.equal(footprintDistance(large, { x: 200, y: 0, width: 1, height: 1 }, { size: 100, measurePath: measure }), 5, "adjacent to a Large creature is 5 ft");
}

// ---- hydrator: hash and inline items, cross-links, memo methods, strict misses ----
{
  const table = {
    h1: { id: "w1", name: "Staff", type: "weapon", isHeld: true, system: { slug: "staff" } },
    hc: { id: "c1", name: "Cleric", type: "class", system: { slug: "cleric" } },
    he: { id: "e1", name: "Divine", type: "spellcastingEntry", statistic: { mod: 7, dc: { value: 17 } }, system: { prepared: { value: "prepared" }, slots: { slot1: { prepared: [{ id: "s1", expended: false }] } } } },
    hp: { id: "p1", name: "Frightened", type: "condition", slug: "frightened", system: { slug: "frightened", value: { value: 1 } } },
  };
  const misses = createMissCounter();
  const actor = hydrateActor({
    id: "a1", name: "Hero", type: "character", level: 3, class: { __item: "hc", name: "Cleric", slug: "cleric" },
    conditions: { __collection: [{ __item: "hp" }], __keys: ["p1"] },
    system: { attributes: { hp: { value: 5, max: 10 } } },
    // A hash key, and an inline copy (what FIDELITY leaves for an item it edited).
    items: ["h1", "hc", "he", "hp", { id: "k1", name: "Potion", type: "consumable", system: { quantity: 1 } }],
    strikes: [{ slug: "staff", label: "Staff", item: { __item: "h1" }, ready: true, altUsages: [] }],
    // FIDELITY's edited entry, inline: its slots win over the listed item's.
    spellcasting: [{ ...table.he, system: { prepared: { value: "prepared" }, slots: { slot1: { prepared: [{ id: "s1", expended: true }] } } } }],
    memo: { getStatistic: { will: { mod: 6, dc: 16 }, arcana: null }, getReach: { attack: 10, byWeapon: { w1: 15 } }, canCast: { "e1|k1": true }, tokenMarks: { __collection: ["mark"], __keys: ["Scene.s.Token.t"] } },
  }, { table, misses });
  assert.equal(actor.items.get("k1").actor, actor, "inline item views hydrate too");
  assert.equal(actor.conditions.contents[0], actor.items.get("p1"), "a flattened getter's {__item} resolves to the actor's own item");
  assert.equal(actor.itemTypes.spellcastingEntry[0], actor.items.get("e1"), "the entry is the listed item");
  assert.equal(actor.items.get("e1").system.slots.slot1.prepared[0].expended, true, "the inline entry's slots win");
  assert.equal(actor.getReach({ action: "attack", weapon: actor.items.get("w1") }), 15, "getReach by weapon");
  assert.equal(actor.getStatistic("arcana"), null, "a captured null statistic is null");
  assert.equal(actor.synthetics.tokenMarks.get("Scene.s.Token.t"), "mark", "__keys key the collection");
  const staff = actor.items.get("w1");
  assert.equal(staff.actor, actor, "item.actor links back");
  assert.equal(actor.itemTypes.weapon[0], staff);
  assert.equal(actor.system.actions[0].item, staff, "strike.item resolves the ref");
  assert.equal(actor.class, actor.items.get("c1"), "class resolves to the actor's class item");
  assert.equal(actor.getStatistic("will").dc.value, 16);
  assert.equal(actor.getStatistic("religion"), null, "an uncaptured statistic is null");
  assert.equal(actor.getReach({ action: "attack" }), 10);
  assert.equal(actor.spellcasting.contents[0].statistic.dc.value, 17);
  assert.equal(actor.spellcasting.contents[0].canCast({ id: "s9" }, { origin: { id: "k1" } }), true, "canCast answers by entry|consumable");
  assert.equal(actor.itemTypes.spellcastingEntry.length, 1);
  assert.equal(actor.itemTypes.effect.length, 0, "absent item types read as empty lists");
  assert.equal(actor.hasCondition("frightened"), true);
  assert.ok(table.h1.actor === undefined, "the shared item table is never mutated");
  assert.equal(misses.counts["memo.getStatistic:religion"], 1, "memo misses are counted");
  void actor.heldShield;
  void staff.isHeld;
  void staff.carryType;
  assert.equal(misses.counts["actor.heldShield"], 1, "strict: an uncaptured actor getter is a miss");
  assert.equal(misses.counts["item.isHeld"], undefined, "a captured getter is not a miss");
  assert.equal(misses.counts["item.carryType"], 1);
}

// ---- hydrator: a combination weapon's melee usage is its own item; spells reach their entry's statistic ----
{
  const table = {
    // Same id, different data: PF2e clones a combination weapon for its melee usage (meleeUsage applied).
    gun: { id: "rp", name: "Rapier Pistol", type: "weapon", isMelee: false, isRanged: true, range: { increment: 30 }, system: { slug: "rapier-pistol" } },
    gunMelee: { id: "rp", name: "Rapier Pistol", type: "weapon", isMelee: true, isRanged: false, range: null, system: { slug: "rapier-pistol" } },
    npcEntry: { id: "ne", name: "Occult Innate Spells", type: "spellcastingEntry", system: { spelldc: { value: 9, dc: 17 } } },
    pcEntry: { id: "pe", name: "Cleric Spellcasting", type: "spellcastingEntry", system: { spelldc: { value: 0, dc: 0 } } },
    vendetta: { id: "bv", name: "Blood Vendetta", type: "spell", system: { location: { value: "ne" } } },
    lance: { id: "dl", name: "Divine Lance", type: "spell", system: { location: { value: "pe" } } },
  };
  const actor = hydrateActor({
    id: "g1", name: "Gunslinger", type: "character",
    items: ["gun", "npcEntry", "pcEntry", "vendetta", "lance"],
    spellcasting: ["npcEntry", "pcEntry"],
    strikes: [{ slug: "rapier-pistol", item: { __item: "gun" }, altUsages: [{ slug: "rapier-pistol", item: { __item: "gunMelee" }, altUsages: [] }] }],
    memo: { entryStatistic: { pe: { slug: "cleric-spellcasting", mod: 7, dc: { value: 17 } } } },
  }, { table });
  const [strike] = actor.system.actions;
  assert.equal(strike.item, actor.items.get("rp"), "the listed hash resolves to the actor's item");
  const melee = strike.altUsages[0].item;
  assert.notEqual(melee, strike.item, "the melee usage is not collapsed onto the ranged item by id");
  assert.equal(melee.isMelee, true);
  assert.equal(melee.range, null);
  assert.equal(melee.actor, actor, "the usage copy links to the actor");
  assert.equal(actor.items.size, 5, "the usage copy is not an extra owned item");
  const vendetta = actor.items.get("bv");
  assert.equal(vendetta.spellcasting, actor.items.get("ne"), "spell.spellcasting is the entry it sits in");
  assert.equal(vendetta.spellcasting.statistic.check.mod, 9, "an NPC entry's statistic falls back to its stored spelldc");
  assert.equal(vendetta.spellcasting.statistic.dc.value, 17);
  assert.equal(actor.items.get("dl").spellcasting.statistic.check.mod, 7, "memo.entryStatistic wins");
  delete table.vendetta.system.location;
  const bare = hydrateActor({ id: "g2", name: "Bare", type: "character", items: ["pcEntry", "vendetta"], spellcasting: ["pcEntry"] }, { table });
  assert.equal(bare.items.get("pe").statistic, null, "a character entry without a captured statistic stays unknown (stored spelldc is 0)");
  assert.equal(bare.items.get("bv").spellcasting, undefined, "a spell with no entry location is left alone");
}

// ---- actor.conditions: PF2e's collection holds in-memory conditions (prone -> off-guard, quickened from a
// rule) that are not owned items. A capture with `conditions` lists them; an older one only has the roll options.
{
  const table = { prone: { id: "pr", type: "condition", name: "Prone", slug: "prone", system: { slug: "prone", value: { isValued: false, value: null } } } };
  const options = { "self:condition:prone": true, "self:condition:off-guard": true, "self:condition:slowed": true, "self:condition:slowed:2": true, "self:type:character": true };
  const old = hydrateActor({ id: "c1", name: "Old", type: "character", items: ["prone"], rollOptions: { all: options } }, { table });
  const slugs = (actor) => [...actor.conditions].map((condition) => `${condition.slug}:${condition.value ?? ""}`).toSorted();
  assert.deepEqual(slugs(old), ["off-guard:", "prone:", "slowed:2"], "older captures rebuild the in-memory conditions from the roll options");
  assert.ok(old.hasCondition("off-guard") && old.hasCondition("prone"));
  assert.equal(old.itemTypes.condition.length, 1, "the in-memory conditions are not owned items");
  table.quick = { id: "qk", type: "condition", name: "Quickened", slug: "quickened", system: { slug: "quickened", value: { isValued: false, value: null } } };
  const fresh = hydrateActor({ id: "c2", name: "New", type: "character", items: ["prone"], conditions: ["prone", "quick"], rollOptions: { all: options } }, { table });
  assert.deepEqual(slugs(fresh), ["prone:", "quickened:"], "a captured `conditions` list is used as is");
  assert.equal(fresh.conditions.get("pr"), fresh.items.get("pr"), "an owned condition is the same object as the item");
}

// ---- actor view parts: capture.js splits big subtrees into the shared `actors` table; the runner expands them ----
{
  const parts = {};
  const big = "x".repeat(2000);
  const view = { id: "a", name: "A", system: { notes: big, hp: 3 }, memo: { rollOptions: ["turn:1"], getStatistic: { will: { mod: 5, text: big } } } };
  const split = splitActorParts(view, parts);
  assert.ok(Object.keys(parts).length >= 2, "big subtrees go to the table");
  assert.equal(split.id, "a", "the top level stays inline");
  assert.ok(JSON.stringify(split).length < 500, "the skeleton is small");
  const again = splitActorParts({ ...view, memo: { ...view.memo, rollOptions: ["turn:2"] } }, parts);
  assert.equal(JSON.stringify(again.memo.getStatistic), JSON.stringify(split.memo.getStatistic), "an unchanged subtree shares its key when a sibling changes");
  assert.deepEqual(resolveActorView(split, parts), view, "the runner expands the parts back to the view");
  assert.deepEqual(resolveActorView(view, {}), view, "an inline view (first captures) reads as is");
  assert.equal(resolveActorView(split, {}), null, "a missing part is null");
  const expanded = resolveActorView(split, parts);
  expanded.system.hp = 99;
  assert.equal(resolveActorView(split, parts).system.hp, 3, "each expansion is a fresh tree");
}

// ---- filters and CLI args ----
{
  const fixtures = [
    { id: "a", kind: "worse", side: "player", state: { me: { class: "Cleric" } } },
    { id: "b", kind: "guard", side: "player", state: { me: { class: "Gunslinger" } } },
    { id: "c", kind: "worse", side: "npc", state: { me: {} } },
  ];
  const clusters = { reach: ["c"], cleric: ["a", "c"] };
  assert.deepEqual(filterFixtures(fixtures, { set: "worse" }).map((f) => f.id), ["a", "c"]);
  assert.deepEqual(filterFixtures(fixtures, { className: "gunslinger" }).map((f) => f.id), ["b"]);
  assert.deepEqual(filterFixtures(fixtures, { className: "cleric", clusters }).map((f) => f.id), ["a", "c"], "a class with a cluster takes the cluster's members too");
  assert.deepEqual(filterFixtures(fixtures, { cluster: "reach", clusters }).map((f) => f.id), ["c"]);
  assert.deepEqual(filterFixtures(fixtures, { ids: ["b"] }).map((f) => f.id), ["b"]);
  const args = parseArgs(["--set", "guard", "--id", "x,y", "--jobs", "4", "--strict", "--class", "cleric", "--no-spent"]);
  assert.deepEqual([args.set, args.ids, args.jobs, args.strict, args.className, args.spent], ["guard", ["x", "y"], 4, true, "cleric", false]);
}

// ---- compare: fixed, broke, guard first-step changes ----
{
  const old = { results: [
    { id: "w1", kind: "worse", pass: false, failures: ["x"], first: "A" },
    { id: "w2", kind: "worse", pass: true, failures: [], first: "B" },
    { id: "g1", kind: "guard", pass: true, failures: [], first: "Stride→Foe" },
  ] };
  const next = { results: [
    { id: "w1", kind: "worse", pass: true, failures: [], first: "A" },
    { id: "w2", kind: "worse", pass: false, failures: ["plan should include Divine Lance"], first: "C" },
    { id: "g1", kind: "guard", pass: true, failures: [], first: "Bless→" },
  ] };
  const cmp = compareReports(next, old);
  assert.deepEqual(cmp.fixed, ["w1"]);
  assert.deepEqual(cmp.broke, ["w2 :: plan should include Divine Lance"]);
  assert.deepEqual(cmp.guardFirstChanges, ["g1: Stride→Foe -> Bless→"]);
  assert.equal(cmp.failures["plan should include Divine Lance"], 1);
  assert.deepEqual(compareReports(next, old, { filter: "^g" }).fixed, [], "filter limits the rows");
  assert.deepEqual(cmp.byKind.worse, { total: 2, newPass: 1, oldPass: 1, fixed: 1, broke: 1 }, "compare splits by kind");
  assert.deepEqual(cmp.byKind.guard, { total: 1, newPass: 1, oldPass: 1, fixed: 0, broke: 0 });
  const tagged = compareReports({ results: [
    { id: "g1", kind: "guard", pass: true, first: "Bless→", buildCorrected: true, oracle: { sameFirst: true } },
    { id: "g2", kind: "guard", pass: true, first: "Daze→", buildCorrected: null, oracle: { sameFirst: true } },
  ] }, { results: [{ id: "g1", kind: "guard", pass: true, first: "X" }, { id: "g2", kind: "guard", pass: true, first: "Y" }] });
  assert.deepEqual(tagged.guardFirstChanges, ["g1: X -> Bless→ [build-corrected]", "g2: Y -> Daze→ [oracle agrees]"], "guard changes are tagged");
}

// ---- summary: guards scored apart from worse ----
{
  const rows = [
    { id: "w", kind: "worse", side: "player", class: "cleric", pass: true, failures: [], gaps: [], first: "A" },
    { id: "g1", kind: "guard", side: "npc", class: "npc", pass: true, failures: [], gaps: [], first: "B" },
    { id: "g2", kind: "guard", side: "npc", class: "npc", pass: false, failures: ["first step C was B"], gaps: [], first: "C" },
  ];
  const report = summarize(rows, { guardBaseline: "report-legacy-guards.json" });
  assert.equal(report.passRate, 1, "worse pass rate ignores guards");
  assert.deepEqual([report.guards.total, report.guards.kept, report.guards.byClass.npc.pass], [2, 1, 1]);
  const text = formatSummary(report);
  assert.match(text, /worse: pass rate 100\.0% of 1 scored/);
  assert.match(text, /guards: kept first step 1\/2 \(baseline report-legacy-guards\.json\)/);
  assert.match(formatSummary(summarize(rows.slice(1))), /guards: 2 unchecked/, "no baseline says so");
  assert.doesNotMatch(formatSummary(summarize(rows.slice(1))), /worse:/, "a guard-only run prints no worse line");
  // A guard missing from the baseline is unchecked: not counted as kept, and its oracle pass (capture failed
  // it for the missing id) is not compared.
  const mixed = [...rows, { id: "g3", kind: "guard", side: "player", class: "monk", pass: true, guardUnchecked: true, failures: [], gaps: [], first: "D",
    oracle: { sameFirst: true, samePass: null, sameEnd: true } }];
  const withNew = summarize(mixed, { guardBaseline: "report-legacy-guards.json" });
  assert.deepEqual([withNew.guards.total, withNew.guards.kept, withNew.guards.unchecked], [3, 1, 1]);
  assert.match(formatSummary(withNew), /guards: kept first step 1\/2 \(baseline report-legacy-guards\.json\), 1 unchecked \(not in the baseline\)/);
  assert.match(formatSummary(withNew), /same pass 0\/0/, "same pass counts only comparable rows");
}

// ---- end to end: the hand-built cleric snapshot through the live pipeline ----
{
  const snapshotPath = fileURLToPath(fixtureUrl("run5-cleric.snapshot.json"));
  const snapshot = loadSnapshot(snapshotPath);
  const [fixture] = JSON.parse(readFileSync(fixtureUrl("run5-cleric.fixtures.json"), "utf8"));
  const before = Object.fromEntries(GLOBAL_NAMES.map((name) => [name, globalThis[name]]));
  const replay = await replayFixture(snapshot.snapshots[0], fixture, { snapshot, strict: true });
  for (const name of GLOBAL_NAMES) assert.equal(globalThis[name], before[name], `global ${name} is restored after a replay`);
  assert.ok(replay.plan, `the cleric gets a plan (${replay.gaps.join("; ")})`);
  assert.deepEqual(replay.context.enemies, ["Hryngar Bombardier 1@70"], "the enemy is 70 ft away, as in the fixture");
  // 70 ft is past its 60-ft range: the reader offers it as an approach candidate (the spell items are read live).
  assert.ok(replay.context.approachable.includes("Divine Lance"), `Divine Lance is an approach candidate: ${replay.context.approachable.join(", ")}`);
  assert.ok(replay.context.candidates.includes("Guidance") && replay.context.candidates.includes("Shield"), "the in-range cantrips are candidates");
  assert.ok(replay.plan.steps.length > 0);
  assert.ok(Array.isArray(replay.board.actor.endSquare) && replay.board.actor.endSquare.length === 2);
  assert.ok(replay.fidelity.applied.some((entry) => /bless/i.test(String(entry))), `FIDELITY marks Bless (cast) expended: ${JSON.stringify(replay.fidelity)}`);
  assert.equal(replay.collisions.checked, 4);
  assert.equal(replay.collisions.agree, 4, `segment math agrees with the recorded collisions: ${replay.collisions.disagreements.join("; ")}`);
  assert.ok(replay.digest?.candidates?.length > 0, "the Node digest is computed (digest.js)");

  // --no-spent: the oracle's unspent board.
  const unspent = await replayFixture(snapshot.snapshots[0], fixture, { snapshot, spent: false });
  assert.equal(unspent.fidelity.spentApplied, false);
  assert.deepEqual(unspent.fidelity.applied, []);

  // Recorded collision answers win over the segment math, and each override is counted.
  const forced = structuredClone(snapshot);
  const wallKey = collisionKey({ x: 450, y: 1050 }, { x: 550, y: 1050 }, "wall:move");
  forced.snapshots[0].oracle.collisions[wallKey] = true;
  const recorded = recordedCollisions(forced.snapshots[0].oracle.collisions);
  globalThis.canvas = { walls: { placeables: [] } };
  try {
    assert.equal(recorded.answer({ x: 450, y: 1050 }, { x: 550, y: 1050 }, "wall:move"), true, "a recorded verdict answers");
    assert.equal(recorded.answer({ x: 1, y: 1 }, { x: 2, y: 2 }, "move"), false, "an unrecorded query is left to the segment math");
  } finally {
    delete globalThis.canvas;
  }
  assert.equal(recorded.disagreements, 1, "the override of the segment math is counted");

  // Capture's "spent resources before this round unknown" is superseded once spent mode applied them; it stands under --no-spent.
  const spentGap = structuredClone(snapshot);
  spentGap.snapshots[0].fidelity = { status: "partial", notes: ["spent resources before this round unknown"], gaps: ["spent resources before this round unknown"], applied: [] };
  const clean = structuredClone(snapshot);
  clean.snapshots[0].fidelity = { status: "restorable", notes: [], gaps: [], applied: [] };
  const spentWithGap = await replayFixture(spentGap.snapshots[0], fixture, { snapshot: spentGap });
  const spentClean = await replayFixture(clean.snapshots[0], fixture, { snapshot: clean });
  assert.equal(spentWithGap.fidelity.status, spentClean.fidelity.status, "spent mode drops the capture's spent-unknown gap");
  assert.equal(spentWithGap.fidelity.captureStatus, "restorable", "the capture status is re-derived without it");
  const unspentClean = await replayFixture(clean.snapshots[0], fixture, { snapshot: clean, spent: false });
  const unspentWithGap = await replayFixture(spentGap.snapshots[0], fixture, { snapshot: spentGap, spent: false });
  assert.equal(unspentClean.fidelity.status, "restorable");
  assert.equal(unspentWithGap.fidelity.status, "partial", "--no-spent keeps it");

  // The split layout (actor views as { __part } keys into a shared `actors` table) replays the same as inline.
  const splitSnapshot = structuredClone(snapshot);
  splitSnapshot.actors = {};
  for (const token of splitSnapshot.snapshots[0].tokens) token.actor = splitActorParts(token.actor, splitSnapshot.actors);
  assert.ok(Object.keys(splitSnapshot.actors).length > 0);
  const splitReplay = await replayFixture(splitSnapshot.snapshots[0], fixture, { snapshot: splitSnapshot });
  assert.deepEqual(splitReplay.plan.steps.map((step) => step.name), replay.plan.steps.map((step) => step.name), "split and inline layouts plan the same");
  assert.equal(JSON.stringify(splitReplay.digest), JSON.stringify(replay.digest), "split and inline layouts digest the same");
  const broken = { ...splitSnapshot, actors: {} };
  const lost = await replayFixture(splitSnapshot.snapshots[0], fixture, { snapshot: broken });
  assert.equal(lost.fidelity.status, "unrestorable", "a missing actor part makes the fixture unrestorable");
  assert.ok(lost.gaps.some((gap) => /actors table/.test(gap)));

  // `targets` is read after the oracle plan; restoreBoard cleared the user's targets before the context read,
  // so the replay must start with none (a stale target made the context single out that enemy).
  const targeted = structuredClone(snapshot);
  const enemyToken = targeted.snapshots[0].tokens.find((token) => token.disposition === -1);
  targeted.snapshots[0].targets = [enemyToken.id];
  const seen = await replayFixture(targeted.snapshots[0], fixture, {
    snapshot: targeted, spent: false, inspect: () => globalThis.game.user.targets.size,
  });
  assert.equal(seen.inspected, 0, "captured targets are not restored onto the replay user");

  // Several capture chunks merge: snapshots concatenated, items and actor parts unioned.
  const chunk = { ...structuredClone(snapshot), snapshots: [{ ...snapshot.snapshots[0], id: "other" }], items: { extra: { id: "x" } }, actors: { part: { id: "p" } } };
  const merged = mergeSnapshots([snapshot, chunk]);
  assert.deepEqual(merged.snapshots.map((entry) => entry.id), [fixture.id, "other"]);
  assert.ok("extra" in merged.items && Object.keys(snapshot.items).every((key) => key in merged.items));
  assert.ok("part" in merged.actors, "actor parts are unioned");
  assert.deepEqual(resolveSnapshotPaths(snapshotPath.replace("run5-cleric.snapshot", "run5-*.snapshot")), [snapshotPath], "a * globs the file name");

  const report = await runFixtureSet([fixture], { snapshot, baseline: null });
  const [row] = report.results;
  for (const key of ["id", "kind", "side", "bucket", "pass", "failures", "gaps", "first", "planMs", "statesExpanded", "fidelity", "oracle"]) assert.ok(key in row, `row has ${key}`);
  assert.ok(row.first.length > 0);
  assert.equal(row.oracle.first, "Stride→Hryngar Bombardier 1");
  assert.equal(row.buildCorrected, null, "no party record: build correction unknown");
  const withParty = structuredClone(snapshot);
  withParty.snapshots[0].party = { [fixture.actor]: { chosen: "a2", replayDefault: "a1" } };
  const corrected = await runFixtureSet([fixture], { snapshot: withParty, spent: false });
  assert.equal(corrected.results[0].buildCorrected, true, "the capture chose another actor than replay.js would");
  assert.equal(typeof row.oracle.sameFirst, "boolean");
  assert.equal(report.byClass.cleric.total, 1, "summary by class");
  assert.equal(report.bySide.player.total, 1, "summary by side");
  assert.equal(report.oracle.collisionsAgree, 4);

  const unrestorable = summarize([{ ...row, unrestorable: true, pass: false }]);
  assert.equal(unrestorable.passRate, 0);
  assert.equal(unrestorable.byClass.cleric, undefined, "unrestorable fixtures are not scored");
}
