// Player↔GM round-trips and shared draft plans over Foundry's own transport. Requests are user
// queries (`User#query` / `CONFIG.queries`); shared plans are a `module.pf2e-combater` socket
// message. main.js registers the handlers on init. This module exposes the typed callers so other
// modules don't reach for the transport. Most callers return null / false when no GM can answer, so
// the panel can fall back to a local prompt.

import { MODULE_ID } from "./constants.js";

const CHANNEL = `module.${MODULE_ID}`;
const QUERY_PERMISSION = "QUERY_USER";

let socket = null;

export function setSocket(instance) {
  socket = instance;
}

// Players may query by default; a GM can take the permission away.
export function canQueryUsers(user = globalThis.game?.user) {
  return user?.hasPermission?.(QUERY_PERMISSION) !== false;
}

export function isSocketReady() {
  return socket != null && canQueryUsers();
}

const queryName = (name) => `${MODULE_ID}.${name}`;

// Handlers read who asked from `this.socketdata.userId`. It only ever comes from Foundry's server
// (or from this client, for its own calls), never from the request.
const callAs = (handler, userId, args) => handler.call({ socketdata: { userId } }, args);

// Settles with the query, or rejects once the user it waits for disconnects: Foundry itself would
// leave the query pending for good. There is no timeout, since a GM may take a while to rule.
async function queryUser(user, name, args) {
  let hookId;
  const left = new Promise((_resolve, reject) => {
    hookId = Hooks.on("userConnected", (changed, connected) => {
      if (changed.id === user.id && !connected) reject(new Error(`${user.name} disconnected before answering.`));
    });
  });
  try {
    return await Promise.race([user.query(queryName(name), args), left]);
  } finally {
    Hooks.off("userConnected", hookId);
  }
}

function nativeSocket({ queries, gmBroadcasts }) {
  const executeAsUser = async (name, userId, args) => {
    const self = globalThis.game.user;
    if (userId === self.id) return callAs(queries[name], self.id, args);
    if (!canQueryUsers(self)) throw new Error("You need Foundry's Query User permission to ask the GM.");
    const user = globalThis.game.users.get(userId);
    if (!user?.active) throw new Error(`User ${userId} is not connected.`);
    return queryUser(user, name, args);
  };
  return {
    executeAsUser,
    executeAsGM: async (name, args) => {
      const { user, users } = globalThis.game;
      if (user.isGM) return executeAsUser(name, user.id, args);
      if (!users.activeGM) throw new Error("No GM is connected.");
      return executeAsUser(name, users.activeGM.id, args);
    },
    executeForAllGMs: (name, payload) => {
      const { user } = globalThis.game;
      globalThis.game.socket.emit(CHANNEL, { type: name, payload });
      // Foundry doesn't send a message back to its sender.
      if (user.isGM) callAs(gmBroadcasts[name], user.id, payload);
    },
  };
}

// `queries` answer one client's request; `gmBroadcasts` run on every GM's client.
export function registerSocketHandlers({ queries, gmBroadcasts }) {
  for (const [name, handler] of Object.entries(queries)) {
    CONFIG.queries[queryName(name)] = async (args, { user } = {}) => {
      if (!user) throw new Error(`${name}: the query has no sender.`);
      return callAs(handler, user.id, args);
    };
  }
  globalThis.game.socket.on(CHANNEL, (message, senderId) => {
    if (globalThis.game.user?.isGM !== true) return;
    const type = message?.type;
    if (Object.hasOwn(gmBroadcasts, type ?? "")) callAs(gmBroadcasts[type], senderId, message.payload);
  });
  setSocket(nativeSocket({ queries, gmBroadcasts }));
}

export async function requestTurnControl(args) {
  const gm = globalThis.game?.users?.activeGM;
  if (!socket || !gm) return null;
  return socket.executeAsUser("turnControl", gm.id, args);
}

// PLAYER → active GM: ask for the Retch save DC. Resolves to a DC number, or null when no GM is
// connected or can be asked (the caller then falls back to a local prompt).
export async function requestRetchDc(args = {}) {
  if (!socket) return null;
  try {
    return await socket.executeAsGM("promptRetchDc", args);
  } catch (_error) {
    return null;
  }
}

// PLAYER → active GM: ask the GM to rule on the rolled save. Resolves to { succeeded, critical }
// or null when no GM is connected or can be asked.
export async function requestRetchResult(args = {}) {
  if (!socket) return null;
  try {
    return await socket.executeAsGM("promptRetchResult", args);
  } catch (_error) {
    return null;
  }
}

// PLAYER → active GM: ask for a Recall Knowledge ruling.
export async function requestRecallKnowledgeResolution(args = {}) {
  if (!socket) return null;
  try {
    return await socket.executeAsGM("resolveRecallKnowledge", args);
  } catch (_error) {
    return null;
  }
}

// PLAYER → active GM: ask for the Aid DC once the player has picked the check. Resolves to
// { dc } or { cancelled: true }, or null when no GM is connected or can be asked.
export async function requestAidDc(args = {}) {
  if (!socket || !globalThis.game?.users?.activeGM) return null;
  try {
    return await socket.executeAsGM("promptAidDc", args);
  } catch (_error) {
    return null;
  }
}

// PLAYER → active GM: put Effect: Aid on an ally the player doesn't own. Resolves to true/false,
// or null when no GM is connected or can be asked.
export async function requestApplyAidEffect(args = {}) {
  if (!socket) return null;
  try {
    return await socket.executeAsGM("applyAidEffect", args);
  } catch (_error) {
    return null;
  }
}

// PLAYER → active GM: create an SF2e automation effect (Iomedae's Shield) on an actor the player
// doesn't own. Resolves to true/false, or null when no GM is connected or can be asked.
export async function requestApplySf2eEffect(args = {}) {
  if (!socket || !globalThis.game?.users?.activeGM) return null;
  try {
    return await socket.executeAsGM("applySf2eEffect", args);
  } catch (_error) {
    return null;
  }
}

// PLAYER → active GM: set the assisted recovery flat check DC. Resolves to { dc } or
// { cancelled: true }, or null when no GM is connected or can be asked.
export async function requestRecoveryDc(args = {}) {
  if (!socket || !globalThis.game?.users?.activeGM) return null;
  try {
    return await socket.executeAsGM("promptRecoveryDc", args);
  } catch (_error) {
    return null;
  }
}

// PLAYER → active GM: end an ally's persistent damage after a successful assisted recovery.
export async function requestEndPersistentDamage(args = {}) {
  if (!socket) return null;
  try {
    return await socket.executeAsGM("endPersistentDamage", args);
  } catch (_error) {
    return null;
  }
}

export async function requestLiveEngineMatrixPing(args = {}) {
  if (!socket) return null;
  try {
    return await socket.executeAsGM("liveEngineMatrixPing", args);
  } catch (_error) {
    return null;
  }
}

// GM → the player who rolled: show what a knowledge check revealed (fire-and-forget).
export async function requestShowKnowledgeReveal(userId, args = {}) {
  if (!socket || !userId) return false;
  try {
    await socket.executeAsUser("showKnowledgeReveal", userId, args);
    return true;
  } catch (_error) {
    return false;
  }
}

// PLAYER → active GM: record a reaction prompt row as used or skipped (players can't edit the
// GM's chat card). Resolves to true/false, or null when no GM is connected.
export async function requestReactionPromptResolve(args = {}) {
  const gm = globalThis.game?.users?.activeGM;
  if (!socket || !gm) return null;
  try {
    // executeAsGM runs on any GM's own client; only the active GM may record it.
    return await socket.executeAsUser("reactionPromptResolve", gm.id, args);
  } catch (_error) {
    return null;
  }
}

// PLAYER → all GMs: hand off a shared draft plan (fire-and-forget). Returns false when the socket
// isn't available so the caller can warn.
export function shareDraftPlan(payload) {
  if (!socket) return false;
  try {
    socket.executeForAllGMs("receiveSharedDraft", payload);
    return true;
  } catch (_error) {
    return false;
  }
}
