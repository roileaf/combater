import assert from "node:assert/strict";
import { createSf2eApi } from "../../systems/sf2e/api.js";
import { anachronismActive, SKIPPED_FEATURES } from "../../systems/sf2e/automation/coexistence.js";
import { rechargeAmount, registerVitalityRecharge, transferCap, transferVitality, vitalityNetwork } from "../../systems/sf2e/automation/vitality-network.js";
import { readSf2eAutomationActions } from "../../readers/sf2e-automation-reader.js";
import { builderAtomicActionsForStep } from "../action/builder/atomize.js";
import { isPassiveWriter } from "../../systems/sf2e/automation/writer.js";
import { registerSf2eAutomation } from "../../systems/sf2e/automation/index.js";
import {
  CRIT_DC, FORCE_FIELD_SLUG, regenBadge, registerForceField, soakDamage, SOAK_TYPES, TIERS, tierFromBadge,
} from "../../systems/sf2e/automation/force-field.js";
import { autoFillEligibleCandidate } from "../planner.js";
import {
  armorCharges, armorProtects, envEffectData, registerEnvironmentalProtection, resetEnvironmentalProtection, toggleEnvironmentalProtection,
} from "../../systems/sf2e/automation/environmental-protection.js";
import { applySf2eEffect, iomedaesShield, shieldEffectData, shieldStats } from "../../systems/sf2e/automation/iomedaes-shield.js";
import { rechargeableBatteries, registerBatteryRecharge } from "../../systems/sf2e/automation/battery-recharge.js";
import { killStealReady, recordHit, registerKillSteal, resetTurnTally, turnHitTally } from "../../systems/sf2e/automation/kill-steal.js";
import { EVENT_KIND } from "../../reactions/events.js";
import { ruleFor } from "../../reactions/rules.js";
import { executeDraftStep } from "../action/executor.js";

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
  globalThis.game = { system: { id: "sf2e" } };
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
  // Both actions are Starfinder 2e only, like Environmental Protection.
  globalThis.game = { system: { id: "pf2e" } };
  assert.deepEqual(readSf2eAutomationActions(mystic(5, [transferItem, { slug: "iomedaes-shield", name: "Iomedae's Shield" }])), [], "PF2e world: no SF2e actions");

  {
    const warnings = [];
    const keepUi = globalThis.ui;
    globalThis.ui = { notifications: { warn: (message) => warnings.push(message), info() {} } };
    const keepGame = globalThis.game;
    const keepCanvas = globalThis.canvas;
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

      // GM-side handler: only the GM creates items, only on an existing actor, only for a requester
      // who owns the caster, and only in the client's order (immunity, then one shield).
      const gmCreated = [];
      const gmTarget = {
        items: [],
        createEmbeddedDocuments: async (_t, data) => {
          gmCreated.push(data[0]);
          gmTarget.items.push({ type: "effect", slug: data[0].system.slug });
          return data;
        },
      };
      globalThis.fromUuid = async (uuid) => ({ "Actor.x": gmTarget, "Actor.Caster": caster })[uuid] ?? null;
      caster.testUserPermission = (user, level) => level === "OWNER" && user?.id === "owner";
      const gmUsers = [{ id: "owner" }, { id: "stranger" }];
      globalThis.game.users = Object.assign(gmUsers, { activeGM: null, get: (id) => gmUsers.find((user) => user.id === id) });
      const asOwner = { socketdata: { userId: "owner" } };
      const asStranger = { socketdata: { userId: "stranger" } };
      const request = { actorUuid: "Actor.x", casterUuid: "Actor.Caster", kind: "immunity" };
      assert.equal(await applySf2eEffect.call(asOwner, request), false, "not the GM");
      globalThis.game.user.isGM = true;
      assert.equal(await applySf2eEffect.call(asOwner, { ...request, actorUuid: "Actor.missing" }), false, "no such actor");
      assert.equal(await applySf2eEffect.call(asOwner, { ...request, casterUuid: "Actor.missing" }), false, "no such caster");
      assert.equal(await applySf2eEffect.call(asOwner, { ...request, kind: "anything-else" }), false, "unknown kind refused");
      assert.equal(await applySf2eEffect.call(asOwner, { ...request, effectData: { type: "effect", system: { rules: [{ key: "FlatModifier" }] } } , kind: undefined }), false, "raw effect data is not accepted");
      assert.equal(await applySf2eEffect.call(asStranger, request), false, "requester does not own the caster");
      assert.equal(await applySf2eEffect(request), false, "no requester");
      assert.equal(await applySf2eEffect.call(asOwner, { ...request, kind: "shield" }), false, "a shield needs the immunity first");
      assert.equal(gmCreated.length, 0);
      assert.equal(await applySf2eEffect.call(asOwner, request), true);
      assert.equal(await applySf2eEffect.call(asOwner, request), false, "immunity is not written twice");
      assert.equal(await applySf2eEffect.call(asOwner, { ...request, kind: "shield" }), true);
      assert.equal(gmCreated[0].system.slug, "iomedaes-shield-immunity");
      assert.equal(gmCreated[1].system.slug, "effect-force-field");
      assert.deepEqual(gmCreated[1].flags["pf2e-combater"].iomedaesShield, { regen: 5, max: 26 }, "stats from the caster's level (10)");
      assert.equal(gmCreated[1].system.context.origin.actor, "Actor.Caster");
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

      // Upstream active: delegate to its macro with the targets set through the token (so the
      // target markers and other clients follow), replacing whatever was targeted before.
      let macroTargets = null;
      globalThis.game.modules = new Map([["sf2e-anachronism-automation", { active: true, macros: { iomedaesShield: async () => { macroTargets = [...globalThis.game.user.targets]; } } }]]);
      globalThis.canvas = { tokens: { setTargets: () => globalThis.game.user.targets.clear() } };
      globalThis.game.user.targets = new Set([{ name: "Stale" }]);
      created.length = 0;
      const setTargetCalls = [];
      const delegated = { ...tokenOf(ally), setTarget(on, options) { setTargetCalls.push(options); if (on) globalThis.game.user.targets.add(this); } };
      const delegatedResult = await iomedaesShield({ actor: caster, targets: [delegated] });
      assert.deepEqual(delegatedResult, { shielded: [], skipped: [], delegated: true });
      assert.deepEqual(macroTargets, [delegated]);
      assert.equal(setTargetCalls.length, 1, "targeted through token.setTarget");
      assert.deepEqual(created, [], "nothing written by Combater");
      globalThis.game.modules = new Map([["sf2e-anachronism-automation", { active: true }]]);
      assert.equal(await iomedaesShield({ actor: caster, targets: [] }), null, "upstream macro missing");
    } finally {
      globalThis.ui = keepUi;
      globalThis.game = keepGame;
      globalThis.canvas = keepCanvas;
      console.warn = keepWarnLog;
      delete globalThis.fromUuid;
    }
  }

  // Run from the panel: the shield goes to the planned targets only, never to a stale Foundry target
  // (often the enemy just struck); hostile creatures are dropped; nobody shielded is a failure.
  {
    const keep = { ui: globalThis.ui, game: globalThis.game, canvas: globalThis.canvas, Hooks: globalThis.Hooks };
    const warnings = [];
    try {
      globalThis.ui = { notifications: { warn: (message) => warnings.push(message), info() {} } };
      globalThis.Hooks = undefined;
      const created = [];
      const makeActor = (name, alliance) => ({
        name, uuid: `Actor.${name}`, isOwner: true, alliance, level: 1, type: "character", system: {}, items: [],
        createEmbeddedDocuments: async (_type, data) => { created.push([name, data[0].system.slug]); return data; },
      });
      const makeToken = (name, alliance, disposition) => ({ id: name, uuid: `Scene.s.Token.${name}`, name, actor: makeActor(name, alliance), document: { disposition } });
      const casterToken = makeToken("Caster", "party", 1);
      const caster = casterToken.actor;
      caster.getActiveTokens = () => [casterToken];
      const [ally1, ally2, enemy] = [makeToken("Ally1", "party", 1), makeToken("Ally2", "party", 1), makeToken("Enemy", "opposition", -1)];
      const all = [casterToken, ally1, ally2, enemy];
      globalThis.game = { system: { id: "sf2e" }, modules: new Map(), user: { id: "p", isGM: false, targets: new Set([enemy]) }, users: Object.assign([], { activeGM: null }) };
      globalThis.canvas = { tokens: { placeables: all, get: (id) => all.find((token) => token.id === id) } };
      const [action] = readSf2eAutomationActions({ items: [{ slug: "iomedaes-shield", name: "Iomedae's Shield", system: { actions: { value: 1 } } }] });
      const context = { actor: { document: caster } };
      const step = { instanceId: "shield", action, targetSelection: "manual", targetTokenIds: ["Ally1", "Ally2"] };
      const run = await executeDraftStep({ context, step, action });
      assert.equal(run.status, "done");
      assert.deepEqual(created.filter(([, slug]) => slug === "effect-force-field").map(([name]) => name), ["Caster", "Ally1", "Ally2"], "planned allies only");

      // Hostile targets (by alliance, or by disposition when there is none) are dropped with a warning.
      created.length = 0;
      warnings.length = 0;
      const foe = makeToken("Foe", null, -1);
      const hostile = await iomedaesShield({ actor: caster, targets: [ally1, enemy, foe] });
      assert.deepEqual(hostile, { shielded: ["Caster", "Ally1"], skipped: [] });
      assert.ok(!created.some(([name]) => name === "Enemy" || name === "Foe"), "no effect on an enemy");
      assert.ok(warnings.some((message) => message.includes("Enemy") && message.includes("Foe")), "warning names the hostile creatures");
      // Enemies don't count toward the five-ally cap.
      const five = Array.from({ length: 5 }, (_, i) => makeToken(`P${i}`, "party", 1));
      assert.ok(await iomedaesShield({ actor: caster, targets: [...five, enemy] }), "five allies plus a stray enemy still casts");

      // Everyone already immune: the step fails instead of reporting "Shielded 0".
      const immunity = { type: "effect", slug: "iomedaes-shield-immunity" };
      caster.items = [immunity];
      ally1.actor.items = [immunity];
      const nobody = await executeDraftStep({ context, step: { ...step, instanceId: "shield-2", targetTokenIds: ["Ally1"] }, action });
      assert.equal(nobody.status, "failed");
      assert.match(nobody.error, /Nobody/);
    } finally {
      Object.assign(globalThis, keep);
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

    // Several fields (an Iomedae's Shield next to the actor's own): a drained first field doesn't stop
    // the live second one, and damage left after one field carries into the next.
    const drainedShield = { type: "effect", slug: "effect-force-field", flags: { "pf2e-combater": { iomedaesShield: { regen: 2, max: 14 } } }, system: { badge: { value: 0 } }, update: async (data) => { badgeUpdates.push(["shield", data]); } };
    const liveOwn = { type: "effect", slug: "effect-force-field", flags: {}, system: { badge: { value: 5 } }, update: async (data) => { badgeUpdates.push(["own", data]); } };
    target.items = [drainedShield, liveOwn];
    const hitBy = (type, total, damageTotal = total) => ({ instances: [{ type, _total: total }], _total: damageTotal, get total() { return this._total; } });
    badgeUpdates.length = 0;
    await target.applyDamage({ damage: hitBy("fire", 3) });
    assert.equal(seen, 0, "the live second field soaks");
    assert.deepEqual(badgeUpdates, [["own", { "system.badge.value": 2 }]]);
    badgeUpdates.length = 0;
    drainedShield.system.badge.value = 4;
    liveOwn.system.badge.value = 5;
    await target.applyDamage({ damage: hitBy("fire", 10) });
    assert.equal(seen, 1, "4 + 5 absorbed across both fields");
    assert.deepEqual(badgeUpdates, [["shield", { "system.badge.value": 0 }], ["own", { "system.badge.value": 0 }]]);

    // Nothing absorbed: the system's own total is left alone (its minimum-1 rule).
    badgeUpdates.length = 0;
    liveOwn.system.badge.value = 5;
    await target.applyDamage({ damage: hitBy("mental", 0, 1) });
    assert.equal(seen, 1, "an unsoaked total is not rewritten");
    assert.deepEqual(badgeUpdates, []);
    target.items = [field];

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

    // An Iomedae's Shield created before the actor's own field: the own field still regenerates, and
    // a crit against the actor still gets the reminder for the own field.
    const shieldFirst = { type: "effect", slug: "effect-force-field", flags: { "pf2e-combater": { iomedaesShield: { regen: 5, max: 26 } } }, system: { badge: { value: 10 }, context: { origin: { actor: "Actor.other" } } }, update: async (data) => { badgeUpdates.push(["shield", data]); } };
    const ownLater = { type: "effect", slug: "effect-force-field", flags: {}, system: { badge: { value: 9, max: null } }, update: async (data) => { badgeUpdates.push(["own", data]); } };
    const twoFields = { flags: { "pf2e-combater": { forceFieldTier: { regen: 3, max: 14 } } }, items: [shieldFirst, ownLater], setFlag: async () => {}, testUserPermission: () => true };
    badgeUpdates.length = 0;
    for (const [name, fn] of hooks) if (name === "pf2e.startTurn") await fn({ actor: twoFields });
    assert.deepEqual(badgeUpdates, [["own", { "system.badge.value": 12 }]], "own field regenerates past the shield");
    const whispers = [];
    const keepChat = globalThis.ChatMessage;
    globalThis.ChatMessage = { create: async (data) => { whispers.push(data); } };
    globalThis.fromUuid = async () => ({ actor: twoFields });
    try {
      const crit = { author: { isSelf: true }, flags: { sf2e: { context: { type: "attack-roll", outcome: "criticalSuccess", target: { token: "Scene.s.Token.t" } } } } };
      for (const [name, fn] of hooks) if (name === "createChatMessage") await fn(crit);
      assert.equal(whispers.length, 1, "crit reminder for the own field");
      assert.ok(whispers[0].content.includes("dc:20"));
    } finally {
      globalThis.ChatMessage = keepChat;
      delete globalThis.fromUuid;
    }

    // Deleting an own field always clears the tier flag, even with regen and the crit reminder off.
    const unset = [];
    const keepSettings = globalThis.game.settings;
    globalThis.game.settings = { get: (_module, key) => !["sf2eForceFieldRegen", "sf2eForceFieldCritReminder"].includes(key) };
    try {
      const parent = { setFlag: async () => {}, unsetFlag: async (...args) => { unset.push(args); } };
      for (const [name, fn] of hooks) if (name === "deleteItem") await fn({ type: "effect", slug: "effect-force-field", flags: {}, parent }, {}, "gm");
      assert.deepEqual(unset, [["pf2e-combater", "forceFieldTier"]]);
    } finally {
      globalThis.game.settings = keepSettings;
    }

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

  // Environmental Protection: which armor protects, how many charges, and the effect it applies.
  {
    const armor = (subitems, traits, publication, level = 0) => ({
      system: { subitems, traits: { value: traits }, level: { value: level }, ...(publication ? { publication: { title: publication } } : {}) },
    });
    const envSub = { system: { slug: "environmental-protection-ii" } };
    assert.equal(armorProtects(armor([], []), { checkPublication: true }), false, "no publication, check on");
    assert.equal(armorProtects(armor([], []), { checkPublication: false }), true);
    assert.equal(armorProtects(armor([envSub], ["exposed"]), { checkPublication: true }), true, "subitem beats exposed");
    assert.equal(armorProtects(armor([], ["exposed"]), { checkPublication: false }), false, "exposed");
    assert.equal(armorProtects(armor([], [], "Starfinder Player Core"), { checkPublication: true }), true);
    assert.equal(armorProtects(armor([], [], "Pathfinder Player Core"), { checkPublication: true }), false);
    assert.equal(armorProtects(armor([], [], "Pathfinder Player Core"), { checkPublication: false }), true);
    assert.equal(armorCharges(armor([], [], null, 0), { checkPublication: false }), 1);
    assert.equal(armorCharges(armor([], [], null, 7), { checkPublication: false }), 7);
    assert.equal(armorCharges(armor([], ["exposed"], null, 7), { checkPublication: false }), 0);

    const wornArmor = { uuid: "Actor.a.Item.worn", charges: 4 };
    const on = envEffectData({ on: true, wornArmor, otherArmor: [{ uuid: "Actor.a.Item.spare", charges: 2 }], full: true, showIcon: true, deficitRounds: -3 });
    assert.deepEqual(on.system.duration, { unit: "rounds", value: 14397 });
    assert.equal(on.system.slug, "environmental-protection-on");
    assert.equal(on.type, "effect");
    assert.equal(on.img, "systems/sf2e/icons/abilities/blue-event-horizon.webp");
    assert.ok(on.system.rules.some((rule) => rule.key === "Immunity" && rule.type === "olfactory"));
    assert.ok(on.system.description.value.includes("@UUID[Actor.a.Item.worn]") && on.system.description.value.includes("@UUID[Actor.a.Item.spare]"));
    assert.equal(envEffectData({ on: true, wornArmor, otherArmor: [], full: false, showIcon: false, deficitRounds: 0 }).system.rules.length, 0, "no olfactory without full");
    const off = envEffectData({ on: false, wornArmor, otherArmor: [], full: true, showIcon: true, deficitRounds: 0 });
    assert.equal(off.system.duration.unit, "unlimited");
    assert.equal(off.system.slug, "environmental-protection-off");
    assert.ok(!off.img.startsWith("modules/sf2e-anachronism-automation/") && off.img.endsWith(".webp"));

    // The reader offers the toggle only while the worn armor protects, and the planner never picks it.
    const withArmor = (flags, equipped = true) => ({
      flags: { "pf2e-combater": flags },
      items: [{ type: "armor", name: "Plate", uuid: "i", system: { equipped: { inSlot: equipped }, subitems: [], traits: { value: [] }, level: { value: 2 }, publication: { title: "Starfinder Armory" } } }],
    });
    withModule(null);
    globalThis.game.settings = { get: () => true };
    const envAction = (actor) => readSf2eAutomationActions(actor).find((action) => action.id === "environmental-protection");
    const turnOn = envAction(withArmor({}));
    assert.equal(turnOn.name, "Turn On Environmental Protection");
    assert.equal(envAction(withArmor({ envProtectionOn: true })).name, "Turn Off Environmental Protection");
    assert.equal(turnOn.actionCost, 0);
    assert.equal(turnOn.actionType, "free");
    assert.equal(turnOn.executable, "environmental-protection");
    assert.deepEqual(turnOn.targetingProfile, { self: true });
    assert.deepEqual(turnOn.activityProfile, { includes: ["utility"], manualOnly: true });
    assert.equal(envAction(withArmor({}, false)), undefined, "no worn armor");
    assert.equal(autoFillEligibleCandidate({}, turnOn), false, "excluded from auto-fill");
    assert.equal(builderAtomicActionsForStep(turnOn).length, 1);
    globalThis.game.system.id = "pf2e";
    assert.equal(envAction(withArmor({})), undefined, "SF2e only");
    globalThis.game.system.id = "sf2e";

    // Upstream active: hooks stand down and the explicit actions delegate to its macros.
    hooks.length = 0;
    SKIPPED_FEATURES.length = 0;
    withModule({ active: true, macros: {} });
    registerEnvironmentalProtection();
    assert.equal(hooks.length, 0);
    assert.deepEqual(SKIPPED_FEATURES, ["Sf2e.Feature.EnvironmentalProtection"]);
    const warned = [];
    const keepUi = globalThis.ui;
    try {
      globalThis.ui = { notifications: { warn: (msg) => warned.push(msg) } };
      assert.equal(await toggleEnvironmentalProtection({ actor: withArmor({}) }), null, "missing macro");
      assert.ok(warned.length === 1 && warned[0].includes("toggleEnvironmentalProtection") === false && warned[0].includes("Environmental Protection"));
      const called = [];
      globalThis.game.modules.get("sf2e-anachronism-automation").macros = {
        toggleEnvironmentalProtection: async () => { called.push("toggle"); },
        resetEnvironmentalProtection: async () => { called.push("reset"); },
      };
      assert.ok(await toggleEnvironmentalProtection({ actor: withArmor({}) }));
      assert.ok(await resetEnvironmentalProtection({ actor: withArmor({}) }));
      assert.deepEqual(called, ["toggle", "reset"]);
      // An upstream macro that throws resolves null with an error notice instead of rejecting.
      const errored = [];
      globalThis.ui.notifications.error = (msg) => errored.push(msg);
      const keepConsoleError = console.error;
      console.error = () => {};
      try {
        globalThis.game.modules.get("sf2e-anachronism-automation").macros.toggleEnvironmentalProtection = async () => { throw new TypeError("upstream boom"); };
        assert.equal(await toggleEnvironmentalProtection({ actor: withArmor({}) }), null, "upstream throw");
        assert.equal(errored.length, 1);
      } finally {
        console.error = keepConsoleError;
      }

      // Own implementation: a live actor with a fake document store.
      withModule(null);
      const values = { sf2eEnvProtectionFull: false, sf2eEnvProtectionCheckPublication: false, sf2eEnvProtectionIcon: true, sf2eEnvProtectionAutoRenew: true };
      globalThis.game.settings = { get: (_module, key) => values[key] };
      globalThis.game.user = { id: "me" };
      globalThis.game.time = { worldTime: 1000 };
      const notes = [];
      globalThis.ui = { notifications: { warn: (msg) => notes.push(msg), info: (msg) => notes.push(msg) } };
      const makeDoc = (data) => {
        const doc = { flags: {}, ...data };
        doc.getFlag = (scope, key) => doc.flags?.[scope]?.[key];
        doc.setFlag = async (scope, key, value) => { doc.flags[scope] = { ...doc.flags[scope], [key]: value }; return doc; };
        return doc;
      };
      hooks.length = 0;
      SKIPPED_FEATURES.length = 0;
      registerEnvironmentalProtection();
      assert.deepEqual(hooks.map(([name]) => name).sort(), ["createItem", "deleteItem", "updateItem"]);
      const fire = async (name, ...args) => { for (const [hook, fn] of hooks) if (hook === name) await fn(...args); };
      const makeActor = (armors) => {
        const actor = makeDoc({ uuid: "Actor.x", items: [] });
        actor.items = armors.map((a) => makeDoc({ type: "armor", uuid: `Item.${a.id}`, parent: actor, system: { equipped: { inSlot: a.worn }, subitems: [], traits: { value: [] }, level: { value: a.level } } }));
        actor.createEmbeddedDocuments = async (_type, list) => list.map((data) => {
          const effect = makeDoc({ ...data, slug: data.system.slug, parent: actor });
          // Like Foundry, the hook is fired but not awaited, so a hook-driven write would race the caller.
          effect.delete = async (options = {}) => {
            actor.items = actor.items.filter((i) => i !== effect);
            void fire("deleteItem", effect, options, "me");
          };
          effect.updates = [];
          effect.update = async (patch) => {
            effect.updates.push(patch);
            Object.assign(effect.system, patch.system ?? {});
            effect.name = patch.name ?? effect.name;
            effect.img = patch.img ?? effect.img;
          };
          actor.items.push(effect);
          return effect;
        });
        return actor;
      };
      const effectsOf = (actor, slug) => actor.items.filter((i) => i.type === "effect" && i.slug === slug);
      const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
      const actor = makeActor([{ id: "w", worn: true, level: 2 }, { id: "s", worn: false, level: 3 }]);
      assert.deepEqual(await toggleEnvironmentalProtection({ actor }), { on: true });
      assert.equal(actor.flags["pf2e-combater"].envProtectionOn, true);
      assert.equal(effectsOf(actor, "environmental-protection-on").length, 1);
      assert.equal(effectsOf(actor, "environmental-protection-off").length, 0);
      assert.equal(actor.items[0].flags["pf2e-combater"].envProtectionCharges, 1, "one of two charges spent");
      assert.equal(actor.items[1].flags["pf2e-combater"].envProtectionCharges, 3, "spare untouched");
      // Turning off writes the state itself, before any (unawaited) hook could, and only once.
      assert.deepEqual(await toggleEnvironmentalProtection({ actor }), { on: false });
      assert.equal(actor.flags["pf2e-combater"].envProtectionOn, false);
      assert.equal(effectsOf(actor, "environmental-protection-on").length, 0);
      assert.equal(effectsOf(actor, "environmental-protection-off").length, 1);
      await settle();
      assert.equal(effectsOf(actor, "environmental-protection-off").length, 1, "no duplicate OFF effect");
      // A refused turn-on (exposed armor, no charge) is a failure and changes nothing.
      const exposed = makeActor([{ id: "w", worn: true, level: 2 }]);
      exposed.items[0].system.traits.value = ["exposed"];
      assert.equal(await toggleEnvironmentalProtection({ actor: exposed }), null);
      assert.notEqual(exposed.flags["pf2e-combater"]?.envProtectionOn, true);
      assert.equal(effectsOf(exposed, "environmental-protection-on").length, 0);
      const drained = makeActor([{ id: "w", worn: true, level: 2 }]);
      await drained.items[0].setFlag("pf2e-combater", "envProtectionCharges", 0);
      assert.equal(await toggleEnvironmentalProtection({ actor: drained }), null);
      assert.notEqual(drained.flags["pf2e-combater"]?.envProtectionOn, true);
      assert.equal(effectsOf(drained, "environmental-protection-on").length, 0);
      await resetEnvironmentalProtection({ actor });
      assert.equal(actor.items[0].flags["pf2e-combater"].envProtectionCharges, 2, "reset refills");
      // No worn armor: warn, change nothing.
      notes.length = 0;
      const naked = makeActor([{ id: "s", worn: false, level: 1 }]);
      await toggleEnvironmentalProtection({ actor: naked });
      assert.equal(naked.flags["pf2e-combater"], undefined);
      assert.equal(notes.length, 1);

      // Hooks: only the client that made the change writes; first touch adopts an existing ON effect.
      const adopted = makeActor([{ id: "w", worn: true, level: 2 }]);
      const [legacyOn] = await adopted.createEmbeddedDocuments("Item", [{ name: "Environmental Protection ON", type: "effect", img: "x.webp", system: { slug: "environmental-protection-on", duration: { unit: "rounds", value: 5 }, rules: [] } }]);
      await fire("createItem", adopted.items[0], {}, "someone-else");
      assert.equal(adopted.flags["pf2e-combater"], undefined, "not our change");
      await fire("createItem", adopted.items[0], {}, "me");
      assert.equal(adopted.flags["pf2e-combater"].envProtectionOn, true, "adopted");
      assert.equal(effectsOf(adopted, "environmental-protection-on")[0], legacyOn);
      assert.deepEqual(legacyOn.system.duration, { unit: "rounds", value: 5 }, "effect untouched");
      assert.equal(legacyOn.updates.length, 0, "adopted effect is never updated");
      // Unequipping the worn armor ends protection.
      adopted.items[0].system.equipped.inSlot = false;
      await fire("updateItem", adopted.items[0], { system: { equipped: { inSlot: false } } }, {}, "me");
      assert.equal(effectsOf(adopted, "environmental-protection-on").length, 0);
      assert.equal(adopted.flags["pf2e-combater"].envProtectionOn, false);
      // No armor that protects any more: the effects go and the on flag doesn't stay stale.
      const strip = makeActor([{ id: "w", worn: true, level: 2 }]);
      await toggleEnvironmentalProtection({ actor: strip });
      strip.items[0].system.traits.value = ["exposed"];
      await fire("createItem", strip.items[0], {}, "me");
      assert.equal(effectsOf(strip, "environmental-protection-on").length, 0);
      assert.equal(strip.flags["pf2e-combater"].envProtectionOn, false, "flag cleared with the effects");
      // An old OFF effect image from the upstream module is replaced.
      const stale = makeActor([{ id: "w", worn: true, level: 2 }]);
      await stale.createEmbeddedDocuments("Item", [{ name: "Environmental Protection OFF", type: "effect", img: "modules/sf2e-anachronism-automation/artwork/environmental_protection_off.png", system: { slug: "environmental-protection-off", duration: { unit: "unlimited" }, rules: [] } }]);
      await fire("createItem", stale.items[0], {}, "me");
      assert.ok(!effectsOf(stale, "environmental-protection-off")[0].img.startsWith("modules/sf2e-anachronism-automation/"));
      // An expired ON effect renews while a charge is left, and turns off when none is.
      const renew = makeActor([{ id: "w", worn: true, level: 3 }]);
      await toggleEnvironmentalProtection({ actor: renew });
      const expiring = effectsOf(renew, "environmental-protection-on")[0];
      expiring.system.expired = true;
      expiring.system.start = { value: 1000 };
      globalThis.game.time.worldTime = 1000 + 14400 * 6 + 12;
      await expiring.delete();
      await settle();
      const renewed = effectsOf(renew, "environmental-protection-on")[0];
      assert.ok(renewed, "renewed");
      assert.equal(renew.items[0].flags["pf2e-combater"].envProtectionCharges, 1);
      assert.equal(renewed.system.duration.value, 14400 - 2, "the 2 overdue rounds come off the next charge");
      const last = makeActor([{ id: "w", worn: true, level: 1 }]);
      await toggleEnvironmentalProtection({ actor: last });
      const lastOn = effectsOf(last, "environmental-protection-on")[0];
      lastOn.system.expired = true;
      lastOn.system.start = { value: 0 };
      await lastOn.delete();
      await settle();
      assert.equal(last.flags["pf2e-combater"].envProtectionOn, false, "out of charges");
      assert.equal(effectsOf(last, "environmental-protection-on").length, 0);
    } finally {
      globalThis.ui = keepUi;
    }
  }

  // Kill Steal: two hits on one target in the finished turn (a critical counts as two).
  {
    const tally = new Map();
    recordHit(tally, "A", "success");
    assert.equal(killStealReady(tally), false, "one hit");
    recordHit(tally, "A", "success");
    assert.equal(killStealReady(tally), true, "two hits on A");
    const split = new Map();
    recordHit(split, "A", "success");
    recordHit(split, "B", "success");
    assert.equal(killStealReady(split), false, "hits on different targets");
    const crit = new Map();
    recordHit(crit, "A", "criticalSuccess");
    assert.equal(killStealReady(crit), true, "a crit is two hits");
    const misses = new Map();
    for (let i = 0; i < 3; i++) recordHit(misses, "A", "failure");
    recordHit(misses, "A", "criticalFailure");
    recordHit(misses, "A", undefined);
    assert.equal(killStealReady(misses), false, "misses never count");
    assert.equal(misses.size, 0);

    // The curated rule reads the finished turn's tally for the combatant whose turn ended.
    const rule = ruleFor("kill-steal", "Kill Steal");
    assert.ok(rule, "curated rule exists");
    const ended = (ally, id) => [{ kind: EVENT_KIND.TURN_END }, { sourceIsAlly: ally, source: { combatant: { id } } }];
    recordHit(turnHitTally("c1"), "A", "success");
    recordHit(turnHitTally("c1"), "A", "success");
    recordHit(turnHitTally("c2"), "A", "success");
    assert.equal(rule.match(...ended(true, "c1")), true, "ally with two hits");
    assert.equal(rule.match(...ended(false, "c1")), false, "enemy");
    assert.equal(rule.match(...ended(true, "c2")), false, "ally under two hits");
    assert.equal(rule.match({ kind: EVENT_KIND.TURN_START }, ended(true, "c1")[1]), false, "only on turn end");
    assert.equal(rule.match(...ended(true, "nobody")), false, "no tally at all");
    resetTurnTally("c1");
    resetTurnTally("c2");

    // Hooks: SF2e only; not passive, so the upstream module being active does not stop it.
    const killHooks = [];
    globalThis.Hooks = { on: (name, fn) => { killHooks.push([name, fn]); }, once: () => {} };
    globalThis.game = { system: { id: "pf2e" }, modules: new Map() };
    registerKillSteal();
    assert.equal(killHooks.length, 0, "PF2e registers nothing");
    const combat = {
      started: true,
      scene: { id: "s1" },
      combatant: { id: "c1", tokenId: "t1" },
      combatants: [{ id: "c1", tokenId: "t1" }, { id: "c2", tokenId: "t2" }],
    };
    globalThis.game = { system: { id: "sf2e" }, modules: new Map([["sf2e-anachronism-automation", { active: true }]]), combats: { contents: [combat] } };
    registerKillSteal();
    assert.deepEqual(killHooks.map(([name]) => name).sort(), ["createChatMessage", "updateCombat"]);
    const chat = killHooks.find(([name]) => name === "createChatMessage")[1];
    const update = killHooks.find(([name]) => name === "updateCombat")[1];
    const attack = (tokenId, outcome, type = "attack-roll") => {
      const context = { type, outcome, target: { token: "Scene.s1.Token.e1" } };
      return { speaker: { scene: "s1", token: tokenId }, flags: { sf2e: { context }, pf2e: { context } } };
    };
    chat(attack("t1", "success"));
    chat(attack("t1", "success"));
    chat(attack("t2", "criticalSuccess"));
    chat(attack("t1", "success", "saving-throw"));
    assert.equal(killStealReady(turnHitTally("c1")), true, "two hits by the current combatant");
    assert.equal(turnHitTally("c2").size, 0, "another creature's attack is not this turn's");
    // The turn moves on: c2 starts (its tally clears), c1's finished tally stays readable for TURN_END.
    recordHit(turnHitTally("c2"), "Z", "success");
    combat.combatant = { id: "c2", tokenId: "t2" };
    update(combat, { turn: 1 });
    assert.equal(turnHitTally("c2").size, 0, "the new turn starts empty");
    assert.equal(killStealReady(turnHitTally("c1")), true, "the finished turn is kept for the reaction");
    resetTurnTally("c1");
    resetTurnTally("c2");
  }

  // Battery recharge: loose batteries plus batteries loaded as weapon subitems.
  {
    const battery = (id) => ({ id, type: "ammo", system: { baseItem: "battery", uses: { value: 0, max: 20 } }, update(data) { this.updates.push(data); return Promise.resolve(); }, updates: [] });
    const loose = battery("loose");
    const loaded = battery("loaded");
    const otherAmmo = { id: "arrows", type: "ammo", system: { baseItem: "arrow" } };
    const weapon = { id: "w", type: "weapon", subitems: [loaded, otherAmmo] };
    const actor = { isOwner: true, items: [loose, weapon, otherAmmo, { id: "armor", type: "armor", system: {} }] };
    assert.deepEqual(rechargeableBatteries(actor).map((item) => item.id), ["loose", "loaded"]);
    assert.equal(rechargeableBatteries({ items: [] }).length, 0);

    const hooks = [];
    globalThis.Hooks = { on: (name, fn) => { hooks.push([name, fn]); }, once: () => {} };
    let enabled = true;
    const settings = { get: () => enabled };
    globalThis.game = { system: { id: "pf2e" }, modules: new Map(), settings };
    registerBatteryRecharge();
    assert.equal(hooks.length, 0, "PF2e registers nothing");
    globalThis.game = { system: { id: "sf2e" }, modules: new Map([["sf2e-anachronism-automation", { active: true }]]), settings };
    SKIPPED_FEATURES.length = 0;
    registerBatteryRecharge();
    assert.equal(hooks.length, 0, "upstream adds its own button");
    assert.deepEqual(SKIPPED_FEATURES, ["Sf2e.Feature.BatteryRecharge"]);
    SKIPPED_FEATURES.length = 0;

    globalThis.game = { system: { id: "sf2e" }, modules: new Map(), settings };
    registerBatteryRecharge();
    assert.deepEqual(hooks.map(([name]) => name), ["renderCharacterSheetPF2e"]);
    const render = hooks[0][1];

    // Minimal DOM: just what the hook touches.
    const savedDocument = globalThis.document;
    const savedHTMLElement = globalThis.HTMLElement;
    const savedUi = globalThis.ui;
    const savedConsoleError = console.error;
    class FakeElement {
      constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.listeners = {}; }
      setAttribute(name, value) { this.attrs[name] = value; }
      addEventListener(name, fn) { this.listeners[name] = fn; }
      appendChild(child) { this.children.push(child); return child; }
      querySelector(selector) {
        if (selector === ".coinage .currency") return this.currency ?? null;
        if (selector === "#pf2e-combater-battery-recharge") return this.currency?.children.map((li) => li.children[0]).find((b) => b?.id === "pf2e-combater-battery-recharge") ?? null;
        return null;
      }
    }
    try {
      globalThis.HTMLElement = FakeElement;
      globalThis.document = { createElement: (tag) => new FakeElement(tag) };
      const notes = { info: [], error: [] };
      globalThis.ui = { notifications: { info: (m) => notes.info.push(m), error: (m) => notes.error.push(m) } };
      const sheet = () => { const el = new FakeElement("div"); el.currency = new FakeElement("ul"); return el; };

      enabled = false;
      const off = sheet();
      render({ actor }, off);
      assert.equal(off.currency.children.length, 0, "setting off adds no button");
      enabled = true;
      const el = sheet();
      render({ actor }, el);
      render({ actor }, el);
      assert.equal(el.currency.children.length, 1, "inserted once");
      const li = el.currency.children[0];
      const button = li.children[0];
      assert.equal(button.id, "pf2e-combater-battery-recharge");
      assert.equal(button.type, "button");
      assert.ok(button.attrs["data-tooltip"]);
      await button.listeners.click({ preventDefault() {}, stopPropagation() {} });
      assert.deepEqual(loose.updates, [{ "system.uses.value": 20 }]);
      assert.deepEqual(loaded.updates, [{ "system.uses.value": 20 }]);
      assert.equal(notes.info.length, 0);

      // jQuery-style wrapper.
      const wrapped = sheet();
      render({ actor }, [wrapped]);
      assert.equal(wrapped.currency.children.length, 1, "accepts a jQuery-style wrapper");

      // A sheet the user can only observe gets no button.
      const observed = sheet();
      render({ actor: { ...actor, isOwner: false } }, observed);
      assert.equal(observed.currency.children.length, 0, "no button without ownership");

      // A battery without a numeric max is skipped; the others still recharge.
      const broken = battery("broken");
      broken.system.uses = null;
      const good = battery("good");
      const mixedSheet = sheet();
      render({ actor: { isOwner: true, items: [broken, good] } }, mixedSheet);
      await mixedSheet.currency.children[0].children[0].listeners.click({ preventDefault() {}, stopPropagation() {} });
      assert.deepEqual(good.updates, [{ "system.uses.value": 20 }]);
      assert.deepEqual(broken.updates, []);
      assert.equal(notes.error.length, 0);

      // No batteries: informs, writes nothing.
      const empty = sheet();
      render({ actor: { isOwner: true, items: [] } }, empty);
      await empty.currency.children[0].children[0].listeners.click({ preventDefault() {}, stopPropagation() {} });
      assert.deepEqual(notes.info, ["No batteries found in inventory."]);

      // A failed update is reported, not thrown.
      const failing = battery("failing");
      failing.update = () => Promise.reject(new Error("boom"));
      const bad = sheet();
      render({ actor: { isOwner: true, items: [failing] } }, bad);
      console.error = () => {};
      await bad.currency.children[0].children[0].listeners.click({ preventDefault() {}, stopPropagation() {} });
      assert.equal(notes.error.length, 1, "failure notifies the user");
    } finally {
      console.error = savedConsoleError;
      globalThis.document = savedDocument;
      globalThis.HTMLElement = savedHTMLElement;
      globalThis.ui = savedUi;
    }
  }
} finally {
  globalThis.game = savedGame;
  globalThis.Hooks = savedHooks;
}

// api.sf2e macros
{
  const savedGame = globalThis.game;
  const savedUi = globalThis.ui;
  const savedCanvas = globalThis.canvas;
  try {
    assert.deepEqual(Object.keys(createSf2eApi()).sort(),
      ["iomedaesShield", "resetEnvironmentalProtection", "toggleEnvironmentalProtection", "transferVitality"]);

    const warned = [];
    globalThis.ui = { notifications: { warn: (m) => warned.push(m) } };
    globalThis.canvas = { tokens: { controlled: [] } };
    globalThis.game = { actors: { get: () => null }, user: { character: null, targets: new Set() } };
    const api = createSf2eApi();
    for (const name of Object.keys(api)) await api[name]();
    assert.equal(warned.length, 4, "each macro warns when no actor is available");
    await api.transferVitality("missing-id");
    assert.equal(warned.length, 5, "an unknown actor id warns too");
  } finally {
    globalThis.game = savedGame;
    globalThis.ui = savedUi;
    globalThis.canvas = savedCanvas;
  }
}
