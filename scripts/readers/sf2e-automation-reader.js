// Ported from sf2e-anachronism-automation by TactiCool-HUN (MIT).
// Starfinder 2e automation features that the planner offers as actions.
import { t } from "../i18n.js";
import { actorTransferCap, vitalityNetwork } from "../systems/sf2e/automation/vitality-network.js";

const itemBySlug = (actor, slug) => [...(actor?.items ?? [])].find((item) => (item?.slug ?? item?.system?.slug) === slug) ?? null;

function readTransferVitality(actor) {
  const item = itemBySlug(actor, "transfer-vitality");
  const network = vitalityNetwork(actor);
  if (!item || !network) return [];
  return [{
    id: "transfer-vitality",
    name: item.name ?? t("Sf2e.Vitality.Title", "Vitality Network Healing"),
    slug: "transfer-vitality",
    tacticSlug: "transfer-vitality",
    actionCost: 1,
    actionType: "action",
    executable: "transfer-vitality",
    source: "custom-curated",
    confidence: "high",
    detected: true,
    role: "heal",
    item,
    targetingProfile: { ally: true, self: true, range: 60 },
    activityProfile: { includes: ["heal"], healAmount: actorTransferCap(actor) },
    available: network.value > 0,
    unavailableReason: network.value > 0 ? "" : t("Avail.NetworkEmpty", "Your vitality network is empty."),
  }];
}

export function readSf2eAutomationActions(actor) {
  return [...readTransferVitality(actor)];
}
