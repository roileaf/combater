import assert from "node:assert/strict";
import { anachronismActive } from "../../systems/sf2e/automation/coexistence.js";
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
} finally {
  globalThis.game = savedGame;
  globalThis.Hooks = savedHooks;
}
