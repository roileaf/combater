import { t } from "../../i18n.js";
import { itemCarryState } from "../equipment-items.js";
import { executeDrawWeapon } from "./equipment.js";
import { attachRevertOp, executionPatch } from "./results.js";
import { executeStrike } from "./strike.js";
import { resolveTarget } from "./targets.js";

const failed = (error) => ({ status: "failed", patch: executionPatch({}, "failed", { error }), error });

// An activity that draws a bomb and Strikes with it in one action (Quick Bomber): the bomb it was planned with.
export function throwsDrawnBomb(action) {
  const profile = action?.activityProfile;
  return Boolean(profile?.bomb === true && profile.includesStrike === true && profile.backingStrike?.item);
}

// Draws the bomb unless it is in hand already, then rolls its Strike. Undo puts the bomb back.
export async function executeDrawAndThrow({ actor, step, action, event, choices = {} }) {
  const planned = action.activityProfile.backingStrike.item;
  const item = actor?.items?.get?.(planned.id) ?? planned;
  // Asked for before the bomb is out: a cancelled choice changes nothing.
  if (!resolveTarget(step, action, choices)) return { status: "needs-choice", choices: ["target"], patch: {} };

  let drawOp = null;
  if (itemCarryState(item).carryType !== "held") {
    const handsFree = Number(actor?.handsFree);
    if (Number.isFinite(handsFree) && handsFree < 1) {
      return failed(t("Exec.NoFreeHandToDraw", "No free hand to draw {name}.", { name: item.name ?? "" }));
    }
    const drawn = await executeDrawWeapon({ actor, action: { item } });
    if (drawn.status !== "done") return drawn;
    drawOp = drawn.patch.execution.revert?.ops?.[0] ?? null;
  }

  // Only once it is held does the sheet have a Strike that can be rolled.
  const strike = (actor?.system?.actions ?? []).find((entry) => entry?.type === "strike" && entry.item?.id === item.id);
  if (!strike) return failed(t("Exec.StrikeNotAvailableYet", "{name} isn't available on the sheet yet.", { name: item.name ?? "" }));
  const result = await executeStrike({ actor, step, event, choices, action: { ...action, item, strike, variants: strike.variants } });
  return attachRevertOp(result, drawOp);
}
