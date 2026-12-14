import { collectionValues } from "../foundry-data.js";

// Whether a creature is a player's: a character, or anything a non-GM user owns. The GM planning
// its turn plans with what that player's character knows, not with the GM's view of every enemy.

function ownershipLevelValue(level) {
  if (Number.isFinite(Number(level))) return Number(level);
  const levels = globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS ?? {};
  return Number(levels[String(level ?? "").toUpperCase()] ?? 0) || 0;
}

export function nonGmActorOwners(actor) {
  const document = actor?.document ?? actor;
  if (!document) return [];
  const ownerLevel = ownershipLevelValue(globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3);
  const users = collectionValues(globalThis.game?.users).filter((user) => user && user.isGM !== true);

  if (typeof document.testUserPermission === "function") {
    return users.filter((user) => document.testUserPermission(user, ownerLevel));
  }

  const ownership = document.ownership ?? {};
  return users.filter((user) => ownershipLevelValue(ownership[user.id]) >= ownerLevel);
}

export function isPlayerControlledActor(actor) {
  const document = actor?.document ?? actor;
  if (!document) return false;
  if (String(document.type ?? "").toLowerCase() === "character") return true;
  return nonGmActorOwners(document).length > 0;
}
