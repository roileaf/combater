import assert from "node:assert/strict";
import { anachronismActive, SKIPPED_FEATURES } from "../../systems/sf2e/automation/coexistence.js";
import { rechargeAmount, registerVitalityRecharge, transferCap, transferVitality, vitalityNetwork } from "../../systems/sf2e/automation/vitality-network.js";
import { readSf2eAutomationActions } from "../../readers/sf2e-automation-reader.js";
import { builderAtomicActionsForStep } from "../action/builder/atomize.js";
import { isPassiveWriter } from "../../systems/sf2e/automation/writer.js";
import { registerSf2eAutomation } from "../../systems/sf2e/automation/index.js";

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
} finally {
  globalThis.game = savedGame;
  globalThis.Hooks = savedHooks;
}
