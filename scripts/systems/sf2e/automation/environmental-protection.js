// Ported from sf2e-anachronism-automation by TactiCool-HUN (MIT).
// Environmental Protection: worn armor holds a number of 24 hour charges (its level, at least 1).
// Turning protection on spends one and applies an effect that renews itself when it runs out. The
// pure rules (armorProtects, armorCharges, envEffectData) are separate from the actor/hook code.
import { MODULE_ID } from "../../../constants.js";
import { t } from "../../../i18n.js";
import { SETTINGS, settingOrDefault } from "../../../settings.js";
import { anachronismActive, delegateToUpstream, SKIPPED_FEATURES } from "./coexistence.js";

const FEATURE_KEY = "Sf2e.Feature.EnvironmentalProtection";
const ON_SLUG = "environmental-protection-on";
const OFF_SLUG = "environmental-protection-off";
const ON_IMG = "systems/sf2e/icons/abilities/blue-event-horizon.webp";
const OFF_IMG = "systems/sf2e/icons/abilities/blue-battery-gauge.webp";
const UPSTREAM_IMG_PREFIX = "modules/sf2e-anachronism-automation/";
const CHARGE_ROUNDS = 24 * 60 * 60 / 6;
const flagOf = (doc, key) => (typeof doc?.getFlag === "function" ? doc.getFlag(MODULE_ID, key) : doc?.flags?.[MODULE_ID]?.[key]);

// An environmental-protection subitem always protects; otherwise Exposed armor doesn't, and with
// checkPublication only Starfinder armor does.
export function armorProtects(armor, { checkPublication = false } = {}) {
  const system = armor?.system ?? {};
  if ((system.subitems ?? []).some((subitem) => String(subitem?.system?.slug ?? "").includes("environmental-protection"))) return true;
  if ((system.traits?.value ?? []).includes("exposed")) return false;
  if (checkPublication) {
    const publication = String(system.publication?.title ?? "").toLowerCase();
    return publication.includes("starfinder") || publication.includes("sf");
  }
  return true;
}

export function armorCharges(armor, opts) {
  return armorProtects(armor, opts) ? Math.max(1, Number(armor?.system?.level?.value) || 0) : 0;
}

const chargesOfEntry = (armor) => Number(armor?.charges ?? flagOf(armor, "envProtectionCharges")) || 0;

// The ON/OFF effect. wornArmor and otherArmor entries are { uuid, charges } (or armor documents).
export function envEffectData({ on, wornArmor = null, otherArmor = [], full = false, showIcon = true, deficitRounds = 0 } = {}) {
  const others = (otherArmor ?? []).map((armor) => `<br>- @UUID[${armor.uuid}]: ${t("Sf2e.EnvProtection.Charges", "{n} charges", { n: chargesOfEntry(armor) })}`).join("");
  const othersBlock = others ? `${t("Sf2e.EnvProtection.OtherArmor", "Your non-equipped armor charges are:")}${others}` : "";
  let description;
  if (on) {
    description = `${t("Sf2e.EnvProtection.WornArmor", "Worn armor:")}<br>- @UUID[${wornArmor?.uuid}]: ${t("Sf2e.EnvProtection.Active", "Active! Plus {n} remaining charges", { n: chargesOfEntry(wornArmor) })}`;
    if (othersBlock) description += `<br>${othersBlock}`;
  } else {
    description = wornArmor ? `${t("Sf2e.EnvProtection.WornArmor", "Worn armor:")}<br>- @UUID[${wornArmor.uuid}]: ${t("Sf2e.EnvProtection.Charges", "{n} charges", { n: chargesOfEntry(wornArmor) })}` : "";
    if (wornArmor && othersBlock) description += "<br>";
    description += othersBlock;
  }
  if (!description) description = t("Sf2e.EnvProtection.NoArmor", "No armor in inventory.");
  return {
    name: on ? t("Sf2e.EnvProtection.NameOn", "Environmental Protection ON") : t("Sf2e.EnvProtection.NameOff", "Environmental Protection OFF"),
    type: "effect",
    img: on ? ON_IMG : OFF_IMG,
    system: {
      slug: on ? ON_SLUG : OFF_SLUG,
      tokenIcon: { show: showIcon === true },
      duration: on ? { unit: "rounds", value: CHARGE_ROUNDS + (Number(deficitRounds) || 0) } : { unit: "unlimited" },
      start: { value: Number(globalThis.game?.time?.worldTime) || 0 },
      description: { value: description },
      rules: on && full ? [{ key: "Immunity", type: "olfactory" }] : [],
    },
  };
}

// --- actor side -------------------------------------------------------------------------------

const protectOpts = () => ({ checkPublication: settingOrDefault(SETTINGS.sf2eEnvProtectionCheckPublication, true) === true });
const notify = (level, message) => globalThis.ui?.notifications?.[level]?.(message);
const armorsOf = (actor) => [...(actor?.items ?? [])].filter((item) => item.type === "armor");
const isWorn = (armor) => armor?.system?.equipped?.inSlot === true;
const wornArmor = (actor) => armorsOf(actor).find(isWorn) ?? null;
const spareArmor = (actor) => armorsOf(actor).filter((armor) => !isWorn(armor));
const effectsOf = (actor, slug) => [...(actor?.items ?? [])].filter((item) => item.type === "effect" && (item.slug ?? item.system?.slug) === slug);

// Sync read: on when flagged on, or (before the flag exists) when an ON effect is present.
export function isProtectionOn(actor) {
  const flag = flagOf(actor, "envProtectionOn");
  return flag === undefined ? effectsOf(actor, ON_SLUG).length > 0 : flag === true;
}

// Whether the worn armor can protect: used by the reader to offer the toggle.
export function wornArmorProtects(actor) {
  const worn = wornArmor(actor);
  return worn ? armorProtects(worn, protectOpts()) : false;
}

async function resetArmor(armor) {
  await armor.setFlag(MODULE_ID, "envProtectionCharges", armorCharges(armor, protectOpts()));
}

async function chargesLeft(armor) {
  const stored = flagOf(armor, "envProtectionCharges");
  if (stored === undefined) {
    await resetArmor(armor);
    return flagOf(armor, "envProtectionCharges") ?? 0;
  }
  return Number(stored) || 0;
}

// First touch adopts an existing ON effect (e.g. from the upstream module) without changing it.
async function protectionState(actor) {
  const flag = flagOf(actor, "envProtectionOn");
  if (flag !== undefined) return flag === true;
  const on = effectsOf(actor, ON_SLUG).length > 0;
  await actor.setFlag(MODULE_ID, "envProtectionOn", on);
  return on;
}

// Deletions we make ourselves carry this option so the deleteItem hook leaves state to the caller;
// Foundry doesn't await hooks, so a hook-driven write would race the caller's own.
const OWN_DELETE = { pf2eCombaterEnvToggle: true };

async function deleteAll(effects) {
  for (const effect of effects) await effect.delete(OWN_DELETE);
}

async function summarize(armor) {
  return { uuid: armor.uuid, charges: await chargesLeft(armor) };
}

async function syncDisplay(actor, deficit = 0) {
  const opts = protectOpts();
  const armors = armorsOf(actor);
  for (const armor of armors) if (!armorProtects(armor, opts)) await resetArmor(armor);
  const onEffects = effectsOf(actor, ON_SLUG);
  const offEffects = effectsOf(actor, OFF_SLUG);
  if (!armors.some((armor) => armorProtects(armor, opts))) {
    await deleteAll([...offEffects, ...onEffects]);
    if (flagOf(actor, "envProtectionOn") === true) await actor.setFlag(MODULE_ID, "envProtectionOn", false);
    return;
  }
  const worn = wornArmor(actor);
  const adopting = flagOf(actor, "envProtectionOn") === undefined && onEffects.length > 0;
  let on = await protectionState(actor);
  if (adopting) return; // an existing ON effect is adopted as it is
  let spent = false;
  if (on) {
    if (!worn) {
      notify("warn", t("Sf2e.EnvProtection.NoEquipped", "No equipped armor!"));
      return;
    }
    if (!onEffects.length) {
      const charges = await chargesLeft(worn);
      if (charges <= 0) {
        notify("warn", t("Sf2e.EnvProtection.OutOfCharges", "Your armor has run out of charges for its Environmental Protection OR it is Exposed."));
        await actor.setFlag(MODULE_ID, "envProtectionOn", false);
        on = false;
      } else {
        if (charges === 1) notify("warn", t("Sf2e.EnvProtection.FinalCharge", "Your armor is using its final charge of Environmental Protection"));
        else notify("info", t("Sf2e.EnvProtection.ChargesLeft", "Your armor has {n} charges remaining.", { n: charges - 1 }));
        await worn.setFlag(MODULE_ID, "envProtectionCharges", charges - 1);
        spent = true;
      }
    }
  }
  const data = envEffectData({
    on,
    wornArmor: worn ? await summarize(worn) : null,
    otherArmor: await Promise.all(spareArmor(actor).map(summarize)),
    full: settingOrDefault(SETTINGS.sf2eEnvProtectionFull, false) === true,
    showIcon: settingOrDefault(SETTINGS.sf2eEnvProtectionIcon, true) === true,
    deficitRounds: deficit,
  });
  await deleteAll(on ? offEffects : onEffects);
  const existing = (on ? onEffects : offEffects)[0];
  if (!existing || spent) {
    await actor.createEmbeddedDocuments("Item", [data]);
    return;
  }
  // A running ON effect keeps its clock; only what it shows is refreshed.
  const { duration, start, ...system } = data.system;
  const patch = on ? system : { ...system, duration, start };
  const same = existing.name === data.name && existing.img === data.img
    && existing.system?.description?.value === system.description.value && existing.system?.tokenIcon?.show === system.tokenIcon.show;
  if (!same) await existing.update({ name: data.name, img: data.img, system: patch });
}

async function setProtectionState(actor, setTo, deficit = 0) {
  if (setTo) {
    const worn = wornArmor(actor);
    if (!worn || !armorProtects(worn, protectOpts())) {
      notify("warn", t("Sf2e.EnvProtection.Exposed", "Armor is exposed!"));
      return false;
    }
    if (await chargesLeft(worn) <= 0) {
      notify("warn", t("Sf2e.EnvProtection.NoCharge", "Armor has no charge!"));
      return false;
    }
  }
  await actor.setFlag(MODULE_ID, "envProtectionOn", setTo);
  await syncDisplay(actor, deficit);
  return true;
}

export async function toggleEnvironmentalProtection({ actor } = {}) {
  if (!actor) return null;
  if (anachronismActive()) {
    const label = t("Sf2e.EnvProtection.Title", "Environmental Protection");
    return await delegateToUpstream("toggleEnvironmentalProtection", { label, actor }) ? { delegated: true } : null;
  }
  try {
    if (!wornArmor(actor)) {
      notify("warn", t("Sf2e.EnvProtection.NoEquipped", "No equipped armor!"));
      return null;
    }
    if (await protectionState(actor)) {
      await endProtection(actor);
      return { on: false };
    }
    return await setProtectionState(actor, true) ? { on: true } : null;
  } catch (err) {
    console.error("pf2e-combater | Environmental Protection toggle failed", err);
    return null;
  }
}

export async function resetEnvironmentalProtection({ actor } = {}) {
  if (!actor) return null;
  if (anachronismActive()) {
    const label = t("Sf2e.EnvProtection.Title", "Environmental Protection");
    return await delegateToUpstream("resetEnvironmentalProtection", { label, actor }) ? { delegated: true } : null;
  }
  try {
    for (const armor of armorsOf(actor)) await resetArmor(armor);
    if (await protectionState(actor)) {
      // The running charge stays spent: a new day starts with it already in use.
      const worn = wornArmor(actor);
      if (worn) await worn.setFlag(MODULE_ID, "envProtectionCharges", Math.max(0, (await chargesLeft(worn)) - 1));
      const effect = effectsOf(actor, ON_SLUG)[0];
      if (effect) await effect.update({ system: { start: { value: Number(globalThis.game?.time?.worldTime) || 0 } } });
    }
    await syncDisplay(actor);
    return { reset: true };
  } catch (err) {
    console.error("pf2e-combater | Environmental Protection reset failed", err);
    return null;
  }
}

// --- hooks ------------------------------------------------------------------------------------

const guarded = (name, body) => async (item, ...rest) => {
  try {
    const userId = rest[rest.length - 1];
    if (globalThis.game?.system?.id !== "sf2e" || userId !== globalThis.game.user.id || !item?.parent?.items) return;
    if (rest[0]?.pf2eCombaterEnvToggle === true) return;
    await body(item, ...rest);
  } catch (err) {
    console.error(`pf2e-combater | Environmental Protection ${name} hook failed`, err);
  }
};

// An expired ON effect renews with the next charge while there is one; anything else turns it off.
async function onEffectDeleted(effect) {
  const actor = effect.parent;
  const worn = wornArmor(actor);
  const renew = settingOrDefault(SETTINGS.sf2eEnvProtectionAutoRenew, true) === true && effect.system?.expired === true
    && worn && armorProtects(worn, protectOpts()) && await chargesLeft(worn) > 0;
  if (!renew) {
    await setProtectionState(actor, false);
    return;
  }
  const overdue = (Number(effect.system.start?.value) || 0) + (Number(effect.system.duration?.value) || 0) * 6 - (Number(globalThis.game.time?.worldTime) || 0);
  await setProtectionState(actor, true, Math.min(0, Math.ceil(overdue / 6)));
}

// Turn protection off by intent: drop the ON effect and write the state ourselves (one code path).
async function endProtection(actor) {
  await deleteAll(effectsOf(actor, ON_SLUG));
  await setProtectionState(actor, false);
}

export function registerEnvironmentalProtection() {
  if (globalThis.game?.system?.id !== "sf2e") return;
  if (anachronismActive()) {
    SKIPPED_FEATURES.push(FEATURE_KEY);
    return;
  }
  Hooks.on("createItem", guarded("create", async (item) => {
    if (item.type === "armor") await syncDisplay(item.parent);
  }));
  Hooks.on("deleteItem", guarded("delete", async (item) => {
    if (item.type === "effect" && (item.slug ?? item.system?.slug) === ON_SLUG) await onEffectDeleted(item);
    else if (item.type === "armor") {
      if (isWorn(item) && await protectionState(item.parent)) await endProtection(item.parent);
      else await syncDisplay(item.parent);
    }
  }));
  Hooks.on("updateItem", guarded("update", async (item, update) => {
    if (item.type !== "armor") return;
    const actor = item.parent;
    const slot = update.system?.equipped?.inSlot;
    if (slot === true) await syncDisplay(actor);
    else if (slot === false) {
      if (await protectionState(actor)) await endProtection(actor);
      else await syncDisplay(actor);
    } else if (update.system?.subitems) {
      await resetArmor(item);
      if (isWorn(item) && !armorProtects(item, protectOpts()) && await protectionState(actor)) await endProtection(actor);
      else await syncDisplay(actor);
    }
  }));
}
