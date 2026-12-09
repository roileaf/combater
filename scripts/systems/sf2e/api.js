// Macro-facing SF2e automation functions, exposed as `game.modules.get("pf2e-combater").api.sf2e`.
// They replace the macros of sf2e-anachronism-automation (by TactiCool-HUN, MIT).
import { t } from "../../i18n.js";
import { transferVitality } from "./automation/vitality-network.js";
import { iomedaesShield } from "./automation/iomedaes-shield.js";
import { resetEnvironmentalProtection, toggleEnvironmentalProtection } from "./automation/environmental-protection.js";

// The actor comes from the id, else the controlled token, else the user's character.
function resolveActor(actorId) {
  if (actorId) return globalThis.game?.actors?.get?.(actorId) ?? null;
  return globalThis.canvas?.tokens?.controlled?.[0]?.actor ?? globalThis.game?.user?.character ?? null;
}

function withActor(actorId, run) {
  const actor = resolveActor(actorId);
  if (!actor) {
    globalThis.ui?.notifications?.warn?.(t("Sf2e.Api.NoActor", "Select a token or pass an actor id."));
    return undefined;
  }
  return run(actor);
}

const userTargets = () => [...(globalThis.game?.user?.targets ?? [])];

export function createSf2eApi() {
  return {
    transferVitality: (actorId) => withActor(actorId, (actor) => {
      const targets = userTargets();
      return transferVitality({ actor, target: targets.length === 1 ? targets[0] : null });
    }),
    iomedaesShield: (actorId) => withActor(actorId, (actor) => iomedaesShield({ actor, targets: userTargets() })),
    toggleEnvironmentalProtection: (actorId) => withActor(actorId, (actor) => toggleEnvironmentalProtection({ actor })),
    resetEnvironmentalProtection: (actorId) => withActor(actorId, (actor) => resetEnvironmentalProtection({ actor })),
  };
}
