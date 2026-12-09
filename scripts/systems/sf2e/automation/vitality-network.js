// Ported from sf2e-anachronism-automation by TactiCool-HUN (MIT).
// Mystic vitality network: it recharges at the start of the owner's turn, and Transfer Vitality
// spends it to heal. The network is the resource the SpecialResource rule creates on the actor:
// SF2e stores it under the camelCased slug, actor.system.resources.vitalityNetwork.
import { t } from "../../../i18n.js";
import { SETTINGS, setting } from "../../../settings.js";
import { setTarget } from "../../../engine/execution/targets.js";
import { anachronismActive, SKIPPED_FEATURES } from "./coexistence.js";
import { isPassiveWriter } from "./writer.js";

export const VITALITY_SLUG = "vitality-network";
const RESOURCE_KEY = "vitalityNetwork";
const FEATURE_KEY = "Sf2e.Feature.VitalityRecharge";

// Spell DC proficiency rank: 1 trained .. 4 legendary.
export function rechargeAmount(spellDcRank) {
  const rank = Number(spellDcRank) || 0;
  if (rank <= 2) return 4;
  return rank === 3 ? 6 : 8;
}

// The most one Transfer Vitality heals: by level, for a mystic and for the multiclass dedication.
export function transferCap(level, isMystic) {
  const tiers = isMystic ? [10, 20, 30, 40, 50] : [10, 15, 20, 25, 30];
  const value = Number(level) || 0;
  return tiers[value < 5 ? 0 : value < 10 ? 1 : value < 15 ? 2 : value < 20 ? 3 : 4];
}

export function vitalityNetwork(actor) {
  const resource = actor?.system?.resources?.[RESOURCE_KEY];
  if (!resource) return null;
  return { slug: VITALITY_SLUG, value: Number(resource.value) || 0, max: Number(resource.max) || 0 };
}

// The best spell DC statistic's rank, else the spellcasting proficiency (older data / upstream).
export function spellDcRank(actor) {
  const rank = actor?.system?.attributes?.spellDC?.rank ?? actor?.system?.proficiencies?.spellcasting?.rank;
  return Number(rank) || 0;
}

export function actorTransferCap(actor) {
  const level = actor?.system?.details?.level?.value ?? actor?.level ?? 1;
  return transferCap(level, actor?.class?.slug === "mystic");
}

async function askAmount(max) {
  const field = new foundry.data.fields.NumberField({
    min: 1,
    max,
    integer: true,
    label: t("Sf2e.Vitality.Healing", "Healing"),
    hint: t("Sf2e.Vitality.Possible", "Possible heal: 1 - {max}", { max }),
  });
  const response = await foundry.applications.api.DialogV2.input({
    window: { title: t("Sf2e.Vitality.Title", "Vitality Network Healing"), icon: "fa-solid fa-notes-medical" },
    content: field.toFormGroup({}, { name: "healing", value: max }).outerHTML,
    rejectClose: false,
  });
  const amount = Number(response?.healing);
  return Number.isInteger(amount) && amount >= 1 ? Math.min(amount, max) : null;
}

export async function transferVitality({ actor, target = null, amount = null } = {}) {
  const network = vitalityNetwork(actor);
  if (!network || network.value <= 0) {
    globalThis.ui?.notifications?.warn?.(t("Avail.NetworkEmpty", "Your vitality network is empty."));
    return null;
  }
  const max = Math.min(network.value, actorTransferCap(actor));
  const healed = amount ?? await askAmount(max);
  if (!healed) return null;

  const DamageRoll = globalThis.CONFIG?.Dice?.rolls?.find((roll) => roll.name === "DamageRoll");
  if (!DamageRoll) {
    console.warn("pf2e-combater | Transfer Vitality: DamageRoll is not available.");
    return null;
  }
  try {
    const roll = await new DamageRoll(`${healed}[healing]`).evaluate();
    await actor.updateResource(network.slug, network.value - healed);
    if (target) setTarget(target);
    await roll.toMessage({ speaker: globalThis.ChatMessage?.getSpeaker?.({ actor }) ?? { actor: actor.id } });
    return { healed };
  } catch (err) {
    console.error("pf2e-combater | Transfer Vitality failed", err);
    return null;
  }
}

export function registerVitalityRecharge() {
  if (globalThis.game?.system?.id !== "sf2e") return;
  if (anachronismActive()) {
    SKIPPED_FEATURES.push(FEATURE_KEY);
    return;
  }
  Hooks.on("pf2e.startTurn", async (combatant) => {
    try {
      if (!setting(SETTINGS.sf2eVitalityRecharge)) return;
      const actor = combatant?.actor;
      const network = vitalityNetwork(actor);
      if (!network || !isPassiveWriter(actor)) return;
      await actor.updateResource(network.slug, Math.min(network.value + rechargeAmount(spellDcRank(actor)), network.max));
    } catch (err) {
      console.error("pf2e-combater | Vitality network recharge failed", err);
    }
  });
}
