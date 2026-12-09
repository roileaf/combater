// Ported from sf2e-anachronism-automation by TactiCool-HUN (MIT).
// Iomedae's Shield: the caster and up to five allies each get a Force Field that regenerates on the
// caster's turn (the regen itself lives in force-field.js), then a one-hour immunity effect.
import { MODULE_ID } from "../../../constants.js";
import { t } from "../../../i18n.js";
import { requestApplySf2eEffect } from "../../../socket.js";
import { anachronismActive, delegateToUpstream } from "./coexistence.js";

export const IOMEDAES_SHIELD_SLUG = "iomedaes-shield";
export const IMMUNITY_SLUG = "iomedaes-shield-immunity";
const MAX_ALLIES = 5;

export function shieldStats(level) {
  const value = Number(level) || 0;
  if (value >= 16) return { hp: 37, regen: 7 };
  if (value >= 10) return { hp: 26, regen: 5 };
  return { hp: 14, regen: 2 };
}

export function shieldEffectData(caster, { hp, regen }) {
  return {
    name: t("Sf2e.Shield.EffectName", "Effect: Iomedae's Shield"),
    type: "effect",
    img: "icons/magic/defensive/armor-green-hex.webp",
    system: {
      slug: "effect-force-field",
      context: { origin: { actor: caster.uuid } },
      tokenIcon: { show: true },
      duration: { unit: "minutes", value: 1, expiry: "turn-start" },
      badge: { type: "counter", value: hp },
      description: {
        value: t("Sf2e.Shield.EffectDescription", "Granted by Iomedae's Shield. A force field that regenerates on its creator's turn. It does not protect against critical hits."),
      },
    },
    flags: { [MODULE_ID]: { iomedaesShield: { regen, max: hp } } },
  };
}

export function shieldImmunityData() {
  return {
    name: t("Sf2e.Shield.ImmunityName", "Iomedae's Shield Immunity"),
    type: "effect",
    img: "icons/svg/shield.svg",
    system: {
      slug: IMMUNITY_SLUG,
      tokenIcon: { show: false },
      duration: { unit: "hours", value: 1, expiry: "turn-start" },
      description: { value: t("Sf2e.Shield.ImmunityDescription", "Recently protected by Iomedae's Shield. Immune to it for 1 hour.") },
    },
  };
}

// The effect for a request kind; the GM builds it itself so a player can't send arbitrary rules.
function effectForKind(kind, caster) {
  if (kind === "shield") return shieldEffectData(caster, shieldStats(caster.level ?? caster.system?.details?.level?.value));
  if (kind === "immunity") return shieldImmunityData();
  return null;
}

const hasImmunity = (actor) => [...(actor?.items ?? [])].some((item) => item.type === "effect" && item.slug === IMMUNITY_SLUG);

// GM side of the socket: put the shield or its immunity on an actor the requesting player doesn't own.
// A plain function: socketlib calls it with `this.socketdata.userId` naming the requester, who must
// own the caster. The client writes the immunity first, so a shield is refused without one and a
// second immunity is refused, which keeps a crafted request from stacking shields.
export async function applySf2eEffect({ actorUuid, casterUuid, kind } = {}) {
  try {
    if (!globalThis.game?.user?.isGM) return false;
    const actor = await globalThis.fromUuid?.(actorUuid);
    const caster = await globalThis.fromUuid?.(casterUuid);
    if (typeof actor?.createEmbeddedDocuments !== "function" || !caster) return false;
    const requester = globalThis.game.users?.get?.(this?.socketdata?.userId);
    if (!requester || !caster.testUserPermission?.(requester, "OWNER")) return false;
    if (kind === "immunity" && hasImmunity(actor)) return false;
    if (kind === "shield" && !hasImmunity(actor)) return false;
    const effectData = effectForKind(kind, caster);
    if (!effectData) return false;
    const created = await actor.createEmbeddedDocuments("Item", [effectData]);
    return created.length > 0;
  } catch (err) {
    console.error("pf2e-combater | Applying an SF2e effect failed", err);
    return false;
  }
}

async function applyEffect(recipient, kind, caster) {
  if (recipient.isOwner) {
    const created = await recipient.createEmbeddedDocuments("Item", [effectForKind(kind, caster)]);
    return created.length > 0;
  }
  return requestApplySf2eEffect({ actorUuid: recipient.uuid, casterUuid: caster.uuid, kind });
}

// Hostile: on opposite sides (PF2e alliance), or, when either has no alliance, opposite token dispositions.
function isHostile(token, caster, casterToken) {
  const theirs = token?.actor?.alliance;
  const ours = caster?.alliance;
  if (theirs && ours) return theirs !== ours;
  const disposition = Number(token?.document?.disposition ?? token?.disposition);
  const own = Number(casterToken?.document?.disposition ?? casterToken?.disposition);
  return Number.isFinite(disposition) && Number.isFinite(own) && disposition * own < 0;
}

export async function iomedaesShield({ actor, targets = [] } = {}) {
  try {
    if (!actor) return null;
    const casterToken = actor.getActiveTokens?.()[0];
    const hostile = [...targets].filter((token) => token?.actor && token.actor !== actor && isHostile(token, actor, casterToken));
    if (hostile.length) {
      const names = hostile.map((token) => token.name ?? token.actor.name).join(", ");
      globalThis.ui?.notifications?.warn?.(t("Sf2e.Shield.Hostile", "Iomedae's Shield only protects allies, so it skips: {names}.", { names }));
    }
    const friendly = [...targets].filter((token) => !hostile.includes(token));
    if (anachronismActive()) {
      if (!await delegateToUpstream("iomedaesShield", { label: t("Sf2e.Shield.Title", "Iomedae's Shield"), targets: friendly })) return null;
      return { shielded: [], skipped: [], delegated: true };
    }
    const allies = friendly.filter((token) => token?.actor && token.actor !== actor);
    if (allies.length > MAX_ALLIES) {
      globalThis.ui?.notifications?.warn?.(t("Sf2e.Shield.TooMany", "Iomedae's Shield covers at most {n} allies!", { n: MAX_ALLIES }));
      return null;
    }
    const recipients = (casterToken ? [casterToken, ...allies] : allies).map((token) => token.actor);
    if (!casterToken) recipients.unshift(actor);
    const shielded = [];
    const skipped = [];
    const unreachable = [];
    const immune = [];
    for (const recipient of recipients) {
      if (hasImmunity(recipient)) {
        skipped.push(recipient.name);
        immune.push(recipient.name);
        continue;
      }
      try {
        // Immunity first: if it can't land the shield isn't given, so a recast can't stack shields.
        const done = await applyEffect(recipient, "immunity", actor) && await applyEffect(recipient, "shield", actor);
        if (done) {
          shielded.push(recipient.name);
          continue;
        }
        if (done === null) unreachable.push(recipient.name);
      } catch (err) {
        console.error("pf2e-combater | Iomedae's Shield failed for", recipient.name, err);
      }
      skipped.push(recipient.name);
    }
    if (immune.length) {
      globalThis.ui?.notifications?.warn?.(t("Sf2e.Shield.StillImmune", "{names} still immune to Iomedae's Shield.", { names: immune.join(", ") }));
    }
    if (unreachable.length) {
      globalThis.ui?.notifications?.warn?.(t("Sf2e.Shield.NoGm", "No GM is connected, so Iomedae's Shield could not reach: {names}.", { names: unreachable.join(", ") }));
    }
    return { shielded, skipped };
  } catch (err) {
    console.error("pf2e-combater | Iomedae's Shield failed", err);
    return null;
  }
}
