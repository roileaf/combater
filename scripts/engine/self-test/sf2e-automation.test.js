import assert from "node:assert/strict";
import { anachronismActive, SKIPPED_FEATURES } from "../../systems/sf2e/automation/coexistence.js";
import { rechargeAmount, registerVitalityRecharge, transferCap, transferVitality, vitalityNetwork } from "../../systems/sf2e/automation/vitality-network.js";
import { readSf2eAutomationActions } from "../../readers/sf2e-automation-reader.js";
import { builderAtomicActionsForStep } from "../action/builder/atomize.js";
import { isPassiveWriter } from "../../systems/sf2e/automation/writer.js";
import { registerSf2eAutomation } from "../../systems/sf2e/automation/index.js";
import {
  CRIT_DC, FORCE_FIELD_SLUG, regenBadge, registerForceField, soakDamage, SOAK_TYPES, TIERS, tierFromBadge,
} from "../../systems/sf2e/automation/force-field.js";
import { applySf2eEffect, iomedaesShield, shieldEffectData, shieldStats } from "../../systems/sf2e/automation/iomedaes-shield.js";

const savedGame = globalThis.game;
const savedHooks = globalThis.Hooks;
try {
  // Coexistence: the upstream module counts only while it is active.
  const withModule = (entry) => {
    globalThis.game = { system: { id: "sf2e" }, modules: new Map(entry ? [["sf2e-anachronism-automation", entry]] : []) };
  };
  withModule({ active: true });
  assert.equal(anachronismActive(), true);
  withModule({ active: false });
  assert.equal(anachronismActive(), false, "installed but off");
  withModule(null);
  assert.equal(anachronismActive(), false, "not installed");

  // Writer guard: one client writes passive changes.
  const actor = { testUserPermission: (user, level) => level === "OWNER" && Boolean(user.owner) };
  const users = [{ id: "b", active: true, owner: true }, { id: "a", active: true, owner: true }, { id: "c", active: true, owner: false }];
  const setUsers = (activeGM, selfId) => {
    globalThis.game = { users: Object.assign([...users], { activeGM }), user: users.find((u) => u.id === selfId) };
  };
  setUsers({ isSelf: true }, "a");
  assert.equal(isPassiveWriter(actor), true, "active GM is self");
  setUsers({ isSelf: false }, "a");
  assert.equal(isPassiveWriter(actor), false, "another GM writes");
  setUsers(null, "a");
  assert.equal(isPassiveWriter(actor), true, "no GM: lowest-id active owner");
  setUsers(null, "b");
  assert.equal(isPassiveWriter(actor), false);
  setUsers(null, "c");
  assert.equal(isPassiveWriter(actor), false, "non-owner never writes");

  // Registration is SF2e-only.
  let hookCalls = 0;
  globalThis.Hooks = { on: () => { hookCalls += 1; }, once: () => { hookCalls += 1; } };
  globalThis.game = { system: { id: "pf2e" } };
  registerSf2eAutomation();
  assert.equal(hookCalls, 0, "PF2e registers no SF2e hooks");
  globalThis.game = { system: { id: "dnd5e" } };
  registerSf2eAutomation();
  assert.equal(hookCalls, 0, "D&D 5e registers no SF2e hooks");

  // Vitality network: recharge and transfer-cap tables.
  assert.deepEqual([0, 1, 2, 3, 4].map(rechargeAmount), [4, 4, 4, 6, 8]);
  assert.deepEqual([1, 5, 10, 15, 20].map((level) => transferCap(level, true)), [10, 20, 30, 40, 50]);
  assert.deepEqual([1, 4, 5, 9, 10, 19, 20].map((level) => transferCap(level, false)), [10, 10, 15, 15, 20, 25, 30]);

  // The network is read from the SpecialResource key SF2e creates (camelCased slug).
  assert.deepEqual(vitalityNetwork({ system: { resources: { vitalityNetwork: { value: 3, max: 9 } } } }), { slug: "vitality-network", value: 3, max: 9 });
  assert.equal(vitalityNetwork({ system: { resources: {} } }), null);

  // Transfer Vitality is offered by the feature's item and is unavailable while the network is empty.
  const transferItem = { slug: "transfer-vitality", name: "Transfer Vitality" };
  const mystic = (value, items = [transferItem]) => ({
    items,
    class: { slug: "mystic" },
    system: { details: { level: { value: 7 } }, resources: { vitalityNetwork: { value, max: 10 } } },
  });
  const [empty] = readSf2eAutomationActions(mystic(0));
  assert.equal(empty.available, false);
  const [ready] = readSf2eAutomationActions(mystic(5));
  assert.equal(ready.available, true);
  assert.equal(ready.executable, "transfer-vitality");
  assert.equal(ready.activityProfile.healAmount, 20, "mystic level 7");
  assert.deepEqual(readSf2eAutomationActions(mystic(5, [])), []);
  assert.equal(builderAtomicActionsForStep(ready).length, 1, "one atomic step");

  // Iomedae's Shield: strength by level, and the action is offered with the feat.
  assert.deepEqual([1, 9, 10, 15, 16, 20].map((level) => shieldStats(level)), [
    { hp: 14, regen: 2 }, { hp: 14, regen: 2 }, { hp: 26, regen: 5 }, { hp: 26, regen: 5 }, { hp: 37, regen: 7 }, { hp: 37, regen: 7 },
  ]);
  const shieldFlag = shieldEffectData({ uuid: "Actor.c" }, { hp: 14, regen: 2 }).flags["pf2e-combater"].iomedaesShield;
  assert.deepEqual(shieldFlag, { regen: 2, max: 14 });
  const [shieldAction] = readSf2eAutomationActions({ items: [{ slug: "iomedaes-shield", name: "Iomedae's Shield", system: { actions: { value: 1 } } }] });
  assert.equal(shieldAction.executable, "iomedaes-shield");
  assert.equal(shieldAction.role, "defense");
  assert.equal(shieldAction.actionCost, 1);
  assert.deepEqual(shieldAction.targetingProfile, { ally: true, self: true, maxTargets: 5 });
  assert.equal(builderAtomicActionsForStep(shieldAction).length, 1, "shield is one atomic step");
  assert.deepEqual(readSf2eAutomationActions({ items: [] }), []);

  {
    const warnings = [];
    const keepUi = globalThis.ui;
    globalThis.ui = { notifications: { warn: (message) => warnings.push(message), info() {} } };
    const keepGame = globalThis.game;
    const keepWarnLog = console.warn;
    console.warn = () => {};
    try {
      globalThis.game = { system: { id: "sf2e" }, modules: new Map(), user: { isGM: false, targets: new Set() }, users: Object.assign([], { activeGM: null }) };
      const created = [];
      const fakeActor = (name, { owned = true, immune = false, level = 1 } = {}) => {
        const actor = {
          name, uuid: `Actor.${name}`, isOwner: owned, level,
          items: immune ? [{ type: "effect", slug: "iomedaes-shield-immunity" }] : [],
          createEmbeddedDocuments: async (_type, data) => { created.push([name, data[0].system.slug]); return data; },
        };
        actor.getActiveTokens = () => [{ name, actor }];
        return actor;
      };
      const tokenOf = (actor) => ({ name: actor.name, actor });

      // An unowned ally with no GM connected is skipped with a warning; the owned caster is shielded.
      const caster = fakeActor("Caster", { level: 10 });
      const ally = fakeActor("Ally", { owned: false });
      const result = await iomedaesShield({ actor: caster, targets: [tokenOf(ally)] });
      assert.deepEqual(result, { shielded: ["Caster"], skipped: ["Ally"] });
      assert.deepEqual(created, [["Caster", "iomedaes-shield-immunity"], ["Caster", "effect-force-field"]]);
      assert.ok(warnings.some((message) => message.includes("Ally")), "warning names the skipped ally");

      // More than five allies: warn and do nothing.
      created.length = 0;
      const six = Array.from({ length: 6 }, (_, i) => tokenOf(fakeActor(`A${i}`)));
      assert.equal(await iomedaesShield({ actor: caster, targets: six }), null);
      assert.deepEqual(created, []);

      // A recipient still carrying the immunity effect is skipped.
      const immune = fakeActor("Immune", { immune: true });
      const mixed = await iomedaesShield({ actor: caster, targets: [tokenOf(immune)] });
      assert.deepEqual(mixed, { shielded: ["Caster"], skipped: ["Immune"] });

      // GM-side handler: only the GM creates items, and only on an existing actor.
      const gmCreated = [];
      globalThis.fromUuid = async (uuid) => ({
        "Actor.x": { createEmbeddedDocuments: async (_t, data) => { gmCreated.push(data[0]); return data; } },
        "Actor.Caster": caster,
      })[uuid] ?? null;
      const request = { actorUuid: "Actor.x", casterUuid: "Actor.Caster", kind: "shield" };
      assert.equal(await applySf2eEffect(request), false, "not the GM");
      globalThis.game.user.isGM = true;
      assert.equal(await applySf2eEffect({ ...request, actorUuid: "Actor.missing" }), false, "no such actor");
      assert.equal(await applySf2eEffect({ ...request, casterUuid: "Actor.missing" }), false, "no such caster");
      assert.equal(await applySf2eEffect({ ...request, kind: "anything-else" }), false, "unknown kind refused");
      assert.equal(await applySf2eEffect({ ...request, effectData: { type: "effect", system: { rules: [{ key: "FlatModifier" }] } } , kind: undefined }), false, "raw effect data is not accepted");
      assert.equal(gmCreated.length, 0);
      assert.equal(await applySf2eEffect(request), true);
      assert.equal(await applySf2eEffect({ ...request, kind: "immunity" }), true);
      assert.equal(gmCreated[0].system.slug, "effect-force-field");
      assert.deepEqual(gmCreated[0].flags["pf2e-combater"].iomedaesShield, { regen: 5, max: 26 }, "stats from the caster's level (10)");
      assert.equal(gmCreated[0].system.context.origin.actor, "Actor.Caster");
      assert.equal(gmCreated[1].system.slug, "iomedaes-shield-immunity");
      assert.equal(gmCreated.length, 2);

      // The immunity is written first; if it fails no shield is created and the recipient is skipped.
      created.length = 0;
      const flaky = fakeActor("Flaky");
      flaky.createEmbeddedDocuments = async (_type, data) => {
        if (data[0].system.slug === "iomedaes-shield-immunity") throw new Error("denied");
        created.push(["Flaky", data[0].system.slug]);
        return data;
      };
      const keepError = console.error;
      console.error = () => {};
      let partial;
      try {
        partial = await iomedaesShield({ actor: caster, targets: [tokenOf(flaky)] });
      } finally {
        console.error = keepError;
      }
      assert.deepEqual(partial, { shielded: ["Caster"], skipped: ["Flaky"] });
      assert.ok(!created.some(([name]) => name === "Flaky"), "no shield without the immunity");

      // Upstream active: delegate to its macro with the targets set.
      let macroTargets = null;
      globalThis.game.modules = new Map([["sf2e-anachronism-automation", { active: true, macros: { iomedaesShield: async () => { macroTargets = [...globalThis.game.user.targets]; } } }]]);
      created.length = 0;
      const delegated = tokenOf(ally);
      const delegatedResult = await iomedaesShield({ actor: caster, targets: [delegated] });
      assert.deepEqual(delegatedResult, { shielded: [], skipped: [], delegated: true });
      assert.deepEqual(macroTargets, [delegated]);
      assert.deepEqual(created, [], "nothing written by Combater");
      globalThis.game.modules = new Map([["sf2e-anachronism-automation", { active: true }]]);
      assert.equal(await iomedaesShield({ actor: caster, targets: [] }), null, "upstream macro missing");
    } finally {
      globalThis.ui = keepUi;
      globalThis.game = keepGame;
      console.warn = keepWarnLog;
      delete globalThis.fromUuid;
    }
  }

  // Recharge hook: registers on pf2e.startTurn only when on, and stands down for the upstream module.
  const hooks = [];
  globalThis.Hooks = { on: (name, fn) => { hooks.push([name, fn]); }, once: () => {} };
  const settingsOn = (on) => ({ get: () => on });
  const recharge = async ({ upstream = false, on = true, network = { value: 2, max: 10 }, rank = 3 } = {}) => {
    hooks.length = 0;
    SKIPPED_FEATURES.length = 0;
    const updates = [];
    const self = { id: "gm", isSelf: true };
    globalThis.game = {
      system: { id: "sf2e" },
      settings: settingsOn(on),
      modules: new Map(upstream ? [["sf2e-anachronism-automation", { active: true }]] : []),
      users: Object.assign([self], { activeGM: self }),
      user: self,
    };
    registerVitalityRecharge();
    const actor = {
      system: { resources: network ? { vitalityNetwork: network } : {}, proficiencies: { spellcasting: { rank } } },
      updateResource: async (slug, value) => { updates.push([slug, value]); },
    };
    for (const [name, fn] of hooks) if (name === "pf2e.startTurn") await fn({ actor });
    return { updates, hooked: hooks.length };
  };
  assert.deepEqual((await recharge()).updates, [["vitality-network", 8]], "master rank 3 recharges 6");
  assert.deepEqual((await recharge({ network: { value: 9, max: 10 } })).updates, [["vitality-network", 10]], "capped at max");
  assert.deepEqual((await recharge({ network: null })).updates, [], "no network");
  assert.equal((await recharge({ upstream: true })).hooked, 0, "upstream active registers nothing");
  assert.deepEqual(SKIPPED_FEATURES, ["Sf2e.Feature.VitalityRecharge"]);
  assert.deepEqual((await recharge({ on: false })).updates, [], "setting off");

  // A rejecting updateResource must not escape the hook.
  const savedError = console.error;
  const savedWarn = console.warn;
  const savedConfig = globalThis.CONFIG;
  console.error = () => {};
  console.warn = () => {};
  try {
    await recharge();
    const [, hook] = hooks.find(([name]) => name === "pf2e.startTurn");
    const failing = { actor: { system: { resources: { vitalityNetwork: { value: 1, max: 10 } } }, updateResource: async () => { throw new Error("boom"); } } };
    await hook(failing);

    // Transfer Vitality: no DamageRoll class means no deduction and a null result.
    const spent = [];
    const caster = {
      class: { slug: "mystic" },
      system: { details: { level: { value: 3 } }, resources: { vitalityNetwork: { value: 5, max: 10 } } },
      updateResource: async (...args) => { spent.push(args); },
    };
    globalThis.CONFIG = { Dice: { rolls: [] } };
    assert.equal(await transferVitality({ actor: caster, amount: 3 }), null);
    assert.deepEqual(spent, [], "network unchanged when DamageRoll is missing");

    // A roll that fails to evaluate also leaves the network alone.
    globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { async evaluate() { throw new Error("bad roll"); } }] } };
    assert.equal(await transferVitality({ actor: caster, amount: 3 }), null);
    assert.deepEqual(spent, []);

    // Success deducts after the roll evaluates and posts the message.
    const posted = [];
    globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { async evaluate() { return { toMessage: async (data) => { posted.push(data); } }; } }] } };
    assert.deepEqual(await transferVitality({ actor: caster, amount: 3 }), { healed: 3 });
    assert.deepEqual(spent, [["vitality-network", 2]]);
    assert.equal(posted.length, 1);
  } finally {
    console.error = savedError;
    console.warn = savedWarn;
    globalThis.CONFIG = savedConfig;
  }

  // Force Field: soak only the listed damage types, in order, until the badge is spent.
  assert.deepEqual(soakDamage([{ type: "fire", total: 8 }, { type: "mental", total: 5 }], 6), {
    instances: [{ type: "fire", total: 2 }, { type: "mental", total: 5 }],
    absorbed: 6,
    passedThrough: 5,
    broke: true,
  });
  assert.deepEqual(soakDamage([{ type: "mental", total: 4 }, { type: "poison", total: 3 }], 10), {
    instances: [{ type: "mental", total: 4 }, { type: "poison", total: 3 }],
    absorbed: 0,
    passedThrough: 7,
    broke: false,
  });
  const partial = soakDamage([{ type: "slashing", total: 3 }], 14);
  assert.deepEqual(partial.instances, [{ type: "slashing", total: 0 }]);
  assert.equal(partial.absorbed, 3);
  assert.equal(partial.broke, false);
  const negative = soakDamage([{ type: "fire", total: -2 }, { type: "fire", total: 5 }, { type: "mental", total: -1 }], 6);
  assert.equal(negative.absorbed, 5, "a negative instance never lowers absorbed");
  assert.equal(negative.passedThrough, 0);
  assert.equal(negative.broke, false);
  assert.equal(negative.instances.every((instance) => instance.total >= 0), true);
  assert.equal(FORCE_FIELD_SLUG, "effect-force-field");
  assert.equal(SOAK_TYPES.has("plasma") && SOAK_TYPES.has("vitality") && !SOAK_TYPES.has("mental"), true);

  // Tiers: exact badge, adoption of a part-spent badge, explicit max, out of range.
  assert.deepEqual(tierFromBadge(14), { regen: 3, max: 14 });
  assert.deepEqual(tierFromBadge(11), { regen: 3, max: 14 });
  assert.deepEqual(tierFromBadge(9, 20), { regen: 4, max: 20 });
  assert.equal(tierFromBadge(50), null);
  assert.equal(regenBadge(12, TIERS[14]), 14);
  assert.equal(regenBadge(2, TIERS[6]), 4);
  assert.equal(CRIT_DC[3] === 20 && CRIT_DC[8] === 15, true);

  // applyDamage wrap: the original sees the soaked total, and every total is restored afterwards.
  const savedCfg = globalThis.CONFIG;
  try {
    let seen = null;
    class FakeActor {
      async applyDamage(args) { seen = args.damage.total; return this; }
    }
    hooks.length = 0;
    SKIPPED_FEATURES.length = 0;
    const gm = { id: "gm", isSelf: true };
    globalThis.game = { system: { id: "sf2e" }, settings: settingsOn(true), modules: new Map(), users: Object.assign([gm], { activeGM: gm }), user: gm };
    globalThis.CONFIG = { PF2E: { Actor: { documentClasses: { character: FakeActor } } } };
    registerForceField(null);
    const badgeUpdates = [];
    const field = { type: "effect", slug: "effect-force-field", flags: {}, system: { badge: { value: 6, max: null } }, update: async (data) => { badgeUpdates.push(data); } };
    const target = Object.assign(new FakeActor(), { uuid: "Actor.t", items: [field] });
    const fire = { type: "fire", _total: 8 };
    const damage = { instances: [fire], _total: 8, get total() { return this._total; } };
    await target.applyDamage({ damage });
    assert.equal(seen, 2, "the original sees the soaked total");
    assert.equal(fire._total, 8, "instance total restored");
    assert.equal(damage._total, 8, "damage total restored");
    assert.deepEqual(badgeUpdates, [{ "system.badge.value": 0 }]);

    // A negative raw instance total (e.g. 1d4-3) never refills the badge or lowers the total.
    badgeUpdates.length = 0;
    field.system.badge.value = 6;
    const minus = { type: "fire", _total: -3 };
    const plus = { type: "fire", _total: 4 };
    const mixed = { instances: [minus, plus], _total: 4, get total() { return this._total; } };
    await target.applyDamage({ damage: mixed });
    assert.equal(seen, 0, "the negative part adds nothing");
    assert.deepEqual(badgeUpdates, [{ "system.badge.value": 2 }], "badge only goes down");
    assert.equal(minus._total, -3, "negative raw total restored");
    assert.equal(mixed._total, 4);

    // libWrapper, when present, registers a WRAPPER per actor type.
    const registered = [];
    hooks.length = 0;
    globalThis.CONFIG = { PF2E: { Actor: { documentClasses: { character: class {}, npc: class {}, hazard: class {} } } } };
    registerForceField({ register: (...args) => registered.push(args) });
    assert.deepEqual(registered.map(([id, target, , type]) => [id, target, type]), ["character", "npc", "hazard"].map((type) => [
      "pf2e-combater", `CONFIG.PF2E.Actor.documentClasses.${type}.prototype.applyDamage`, "WRAPPER",
    ]));

    // Start of turn: a field with no tier flag is adopted from its badge, then regenerates.
    const flagWrites = [];
    const regenField = { type: "effect", slug: "effect-force-field", flags: {}, system: { badge: { value: 9, max: null } }, update: async (data) => { badgeUpdates.push(data); } };
    const regenActor = { flags: {}, items: [regenField], setFlag: async (...args) => { flagWrites.push(args); } };
    badgeUpdates.length = 0;
    for (const [name, fn] of hooks) if (name === "pf2e.startTurn") await fn({ actor: regenActor });
    assert.deepEqual(flagWrites, [["pf2e-combater", "forceFieldTier", { regen: 3, max: 14 }]], "adopted tier 14");
    assert.deepEqual(badgeUpdates, [{ "system.badge.value": 12 }]);

    // Iomedae's Shield regenerates on its creator's turn, not the holder's, and caps at its max.
    const shieldUpdates = [];
    const shieldOn = (value, origin) => ({
      type: "effect", slug: "effect-force-field", flags: { "pf2e-combater": { iomedaesShield: { regen: 5, max: 26 } } },
      system: { badge: { value }, context: { origin: { actor: origin } } }, update: async (data) => { shieldUpdates.push(data); },
    });
    const holder = (effect) => ({ actor: { uuid: "Actor.holder", items: [effect], testUserPermission: () => true } });
    const creatorTurn = {
      actor: { uuid: "Actor.creator", flags: {}, items: [], testUserPermission: () => true },
      combat: { scene: { tokens: [holder(shieldOn(24, "Actor.creator")), holder(shieldOn(10, "Actor.someoneElse"))] } },
    };
    for (const [name, fn] of hooks) if (name === "pf2e.startTurn") await fn(creatorTurn);
    assert.deepEqual(shieldUpdates, [{ "system.badge.value": 26 }], "only the creator's shield, capped at max");
    shieldUpdates.length = 0;
    const holderTurn = { actor: { uuid: "Actor.holder", flags: {}, items: [shieldOn(10, "Actor.creator")], testUserPermission: () => true }, combat: creatorTurn.combat };
    for (const [name, fn] of hooks) if (name === "pf2e.startTurn") await fn(holderTurn);
    assert.deepEqual(shieldUpdates, [], "the holder's own turn does not regenerate it");

    // A holder with their own tiered field and a shield: the shield regenerates, the own field is untouched.
    const ownField = { type: "effect", slug: "effect-force-field", flags: {}, system: { badge: { value: 3, max: 14 }, context: {} }, update: async (data) => { shieldUpdates.push(["own", data]); } };
    const both = { actor: { uuid: "Actor.holder", items: [ownField, shieldOn(20, "Actor.creator")], testUserPermission: () => true } };
    shieldUpdates.length = 0;
    for (const [name, fn] of hooks) if (name === "pf2e.startTurn") await fn({ ...creatorTurn, combat: { scene: { tokens: [both] } } });
    assert.deepEqual(shieldUpdates, [{ "system.badge.value": 25 }], "shield regenerates even after the holder's own field");

    // Upstream active: Force Field stands down entirely.
    hooks.length = 0;
    SKIPPED_FEATURES.length = 0;
    globalThis.game.modules = new Map([["sf2e-anachronism-automation", { active: true }]]);
    const untouched = class { applyDamage() {} };
    const originalApply = untouched.prototype.applyDamage;
    globalThis.CONFIG = { PF2E: { Actor: { documentClasses: { character: untouched } } } };
    registerForceField(null);
    assert.equal(hooks.length, 0);
    assert.equal(untouched.prototype.applyDamage, originalApply, "no wrap");
    assert.deepEqual(SKIPPED_FEATURES, ["Sf2e.Feature.ForceField"]);
  } finally {
    globalThis.CONFIG = savedCfg;
  }
} finally {
  globalThis.game = savedGame;
  globalThis.Hooks = savedHooks;
}
