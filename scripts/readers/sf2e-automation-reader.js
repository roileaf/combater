// Ported from sf2e-anachronism-automation by TactiCool-HUN (MIT).
// Starfinder 2e automation features that the planner offers as actions.
import { t } from "../i18n.js";
import { isProtectionOn, wornArmorProtects } from "../systems/sf2e/automation/environmental-protection.js";
import { IOMEDAES_SHIELD_SLUG } from "../systems/sf2e/automation/iomedaes-shield.js";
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

function readIomedaesShield(actor) {
  const item = itemBySlug(actor, IOMEDAES_SHIELD_SLUG);
  if (!item) return [];
  return [{
    id: IOMEDAES_SHIELD_SLUG,
    name: item.name ?? t("Sf2e.Shield.Title", "Iomedae's Shield"),
    slug: IOMEDAES_SHIELD_SLUG,
    tacticSlug: IOMEDAES_SHIELD_SLUG,
    actionCost: Number(item.system?.actions?.value) || 1,
    actionType: "action",
    executable: "iomedaes-shield",
    source: "custom-curated",
    confidence: "high",
    detected: true,
    role: "defense",
    item,
    targetingProfile: { ally: true, self: true, maxTargets: 5 },
    available: true,
  }];
}

// A free toggle the user presses by hand: "browse-only" keeps it out of the planner and auto-fill.
function readEnvironmentalProtection(actor) {
  if (!wornArmorProtects(actor)) return [];
  const on = isProtectionOn(actor);
  return [{
    id: "environmental-protection",
    name: on ? t("Action.EnvProtectionOff", "Turn Off Environmental Protection") : t("Action.EnvProtectionOn", "Turn On Environmental Protection"),
    slug: "environmental-protection",
    tacticSlug: "environmental-protection",
    actionCost: 0,
    actionType: "free",
    executable: "environmental-protection",
    source: "custom-curated",
    confidence: "high",
    detected: true,
    role: "utility",
    combatUse: "browse-only",
    targetingProfile: { self: true },
    activityProfile: { includes: ["utility"], manualOnly: true },
    available: true,
  }];
}

export function readSf2eAutomationActions(actor) {
  if (globalThis.game?.system?.id !== "sf2e") return [];
  return [...readTransferVitality(actor), ...readIomedaesShield(actor), ...readEnvironmentalProtection(actor)];
}
