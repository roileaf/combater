// Ported from sf2e-anachronism-automation by TactiCool-HUN (MIT).
// Kill Steal triggers when an ally ends their turn having hit one creature twice (a critical hit
// counts as two). This keeps a per-combatant tally of the hits made during that creature's own turn
// so the reaction engine's curated "kill-steal" rule can read it. It writes nothing, so it runs on
// every client (the one that matches reactions needs the tally) and does not stand down for the
// upstream module.
import { systemFlags } from "../../../system.js";
import { combatForMessage } from "../../../rules/observed-intel.js";

const ATTACK_TYPES = new Set(["attack-roll", "spell-attack-roll"]);
const HITS = { success: 1, criticalSuccess: 2 };

// combatant id -> (target token uuid -> hits). A combatant's tally is cleared when its own next
// turn starts (updateCombat), never when the previous turn ends, so the turn-end reaction can read it
// whichever of the engine's turn event and the system's turn hooks runs first.
const TALLIES = new Map();

export function recordHit(tally, targetTokenUuid, outcome) {
  const hits = HITS[outcome] ?? 0;
  if (!hits || !targetTokenUuid) return;
  tally.set(targetTokenUuid, (tally.get(targetTokenUuid) ?? 0) + hits);
}

export function killStealReady(tally) {
  return [...(tally?.values?.() ?? [])].some((hits) => hits >= 2);
}

export function turnHitTally(combatantId) {
  const key = String(combatantId ?? "");
  if (!TALLIES.has(key)) TALLIES.set(key, new Map());
  return TALLIES.get(key);
}

export function resetTurnTally(combatantId) {
  TALLIES.delete(String(combatantId ?? ""));
}

function lastId(uuid) {
  return uuid ? String(uuid).split(".").at(-1) : null;
}

function onAttackMessage(message) {
  if (globalThis.game?.system?.id !== "sf2e") return;
  const context = systemFlags(message).context;
  if (!ATTACK_TYPES.has(context?.type)) return;
  const tokenId = message?.speaker?.token ?? lastId(context?.token);
  if (!tokenId) return;
  const combat = combatForMessage(message);
  const current = combat?.combatant;
  if (!combat?.started || !current || current.tokenId !== tokenId) return;
  recordHit(turnHitTally(current.id), context.target?.token ?? context.target?.actor ?? null, context.outcome);
}

function onCombatUpdate(combat, changed) {
  if (globalThis.game?.system?.id !== "sf2e") return;
  if (!changed || !("turn" in changed || "round" in changed)) return;
  if (combat?.combatant?.id) resetTurnTally(combat.combatant.id);
}

export function registerKillSteal() {
  if (globalThis.game?.system?.id !== "sf2e") return;
  const Hooks = globalThis.Hooks;
  if (!Hooks) return;
  Hooks.on("createChatMessage", onAttackMessage);
  Hooks.on("updateCombat", onCombatUpdate);
}
