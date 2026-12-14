import { MODULE_ID } from "../constants.js";

// Uses another module asks Combater not to count (API.md, "untracked"): while one runs, the chat
// cards its creature posts on this client spend no action and no reaction. Open scopes, by speaker.
const scopes = new Set();

// Opens a scope for a creature (`{ actorId, tokenId }`). Returns the function that closes it.
export function beginUntracked({ actorId = null, tokenId = null } = {}) {
  if (!actorId && !tokenId) return () => {};
  const scope = { actorId, tokenId };
  scopes.add(scope);
  return () => { scopes.delete(scope); };
}

function speakerInScope(message) {
  const speaker = message?.speaker ?? {};
  for (const scope of scopes) {
    if (speaker.token && scope.tokenId) {
      if (speaker.token === scope.tokenId) return true;
    } else if (speaker.actor && speaker.actor === scope.actorId) return true;
  }
  return false;
}

// Whether a chat card was posted untracked: marked so already, or posted inside an open scope.
export function isUntrackedMessage(message) {
  return message?.flags?.[MODULE_ID]?.untracked === true || speakerInScope(message);
}
