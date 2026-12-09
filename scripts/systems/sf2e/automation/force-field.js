// Ported from sf2e-anachronism-automation by TactiCool-HUN (MIT).
// Force Field: the "Effect: Force Field" badge is a pool of HP spent before the actor's own, it
// regenerates at the start of the owner's turn by tier, and the stronger tiers can negate a crit.
import { MODULE_ID } from "../../../constants.js";
import { t } from "../../../i18n.js";
import { SETTINGS, setting } from "../../../settings.js";
import { systemFlags } from "../../../system.js";
import { ANACHRONISM_MODULE_ID, anachronismActive, SKIPPED_FEATURES } from "./coexistence.js";
import { isPassiveWriter } from "./writer.js";

export const FORCE_FIELD_SLUG = "effect-force-field";
const FEATURE_KEY = "Sf2e.Feature.ForceField";
const ACTOR_TYPES = ["character", "npc", "hazard"];
const WRAPPED = Symbol.for("pf2e-combater.forceFieldWrapped");
const SOAKED = Symbol.for("pf2e-combater.forceFieldSoaked");

export const SOAK_TYPES = new Set([
  "bludgeoning", "piercing", "slashing",
  "acid", "cold", "electricity", "fire", "sonic",
  "vitality", "void", "positive", "negative", "force",
  "plasma", "radiation",
]);

// Keyed by the field's full HP (the badge it is created with).
export const TIERS = {
  6: { regen: 2, max: 6 },
  14: { regen: 3, max: 14 },
  20: { regen: 4, max: 20 },
  26: { regen: 5, max: 26 },
  32: { regen: 6, max: 32 },
  37: { regen: 7, max: 37 },
  42: { regen: 8, max: 42 },
};

// Flat-check DC to negate a critical hit, by the field's regeneration.
export const CRIT_DC = { 3: 20, 4: 19, 5: 18, 6: 17, 7: 16, 8: 15 };

export function soakDamage(instances, badge) {
  const pool = Math.max(Number(badge) || 0, 0);
  let absorbed = 0;
  let passedThrough = 0;
  const soaked = instances.map(({ type, total: raw }) => {
    // A negative part (e.g. 1d4-3) deals nothing; it must never refill the pool.
    const total = Math.max(Number(raw) || 0, 0);
    if (!SOAK_TYPES.has(type)) {
      passedThrough += total;
      return { type, total };
    }
    const taken = Math.max(0, Math.min(total, pool - absorbed));
    absorbed += taken;
    return { type, total: total - taken };
  });
  return { instances: soaked, absorbed, passedThrough, broke: absorbed === pool && pool > 0 };
}

export function tierFromBadge(value, max) {
  if (Number(max) > 0) return TIERS[max] ?? null;
  const exact = TIERS[value];
  if (exact) return exact;
  const badge = Number(value) || 0;
  return Object.values(TIERS).find((tier) => tier.max >= badge) ?? null;
}

export function regenBadge(current, tier) {
  return Math.min((Number(current) || 0) + tier.regen, tier.max);
}

// Every Force Field effect, in creation order: an actor can carry its own next to Iomedae's Shields.
function forceFieldEffects(actor) {
  return [...(actor?.items ?? [])].filter((item) => item.type === "effect" && item.slug === FORCE_FIELD_SLUG);
}

function isIomedaesShield(effect) {
  return Boolean(effect?.flags?.[MODULE_ID]?.iomedaesShield || effect?.flags?.[ANACHRONISM_MODULE_ID]?.iomedaesShield);
}

// The actor's own (tiered) field, never a shield someone else gave them.
function ownForceField(actor) {
  return forceFieldEffects(actor).find((effect) => !isIomedaesShield(effect)) ?? null;
}

const badgeOf = (effect) => Number(effect?.system?.badge?.value) || 0;

// The upstream module tracked the tier as an actor flag holding the regeneration.
function upstreamTier(actor) {
  const regen = Number(actor?.flags?.[ANACHRONISM_MODULE_ID]?.["force-field-regen"]) || 0;
  return Object.values(TIERS).find((tier) => tier.regen === regen) ?? null;
}

// Our tier flag: undefined = never seen (adopt on sight), null = not a tiered field.
function actorTier(actor, effect) {
  const flagged = actor?.flags?.[MODULE_ID]?.forceFieldTier;
  if (flagged !== undefined) return flagged;
  const badge = effect?.system?.badge ?? {};
  return upstreamTier(actor) ?? tierFromBadge(badge.value, badge.max);
}

// Card notes waiting for the damage-taken message, keyed by the damaged actor's uuid.
const pendingNotes = new Map();

function noteFor({ absorbed, passedThrough, broke }) {
  const lines = [];
  if (absorbed > 0) lines.push(t("Sf2e.ForceField.Absorbed", "The Force Field absorbed {amount} damage.", { amount: absorbed }));
  if (broke) lines.push(t("Sf2e.ForceField.Broke", "Breaking in the process."));
  if (passedThrough > 0) {
    lines.push(t("Sf2e.ForceField.PassedThrough", "{amount} damage passed through the Force Field due to its damage type.", { amount: passedThrough }));
  }
  return { message: lines.map((line) => `${line}<br>`).join(""), replace: !broke && passedThrough <= 0 };
}

async function soakingApplyDamage(wrapped, args) {
  const damage = args?.damage;
  const instances = Array.isArray(damage?.instances) ? damage.instances : null;
  if (!instances || args[SOAKED] || !setting(SETTINGS.sf2eForceFieldSoak) || !((damage.total ?? 0) > 0)) return wrapped(args);
  // Each field with hit points left soaks in turn; what one leaves carries into the next.
  const fields = forceFieldEffects(this).filter((effect) => badgeOf(effect) > 0);
  if (!fields.length) return wrapped(args);

  let remaining = instances.map((instance) => ({ type: instance.type, total: Math.max(Math.floor(instance._total) || 0, 0) }));
  const drained = [];
  let absorbed = 0;
  let broke = false;
  let passedThrough = 0;
  for (const [index, effect] of fields.entries()) {
    const badge = badgeOf(effect);
    const result = soakDamage(remaining, badge);
    remaining = result.instances;
    if (index === 0) passedThrough = result.passedThrough;
    if (result.absorbed > 0) drained.push([effect, badge - result.absorbed]);
    absorbed += result.absorbed;
    broke ||= result.broke;
  }
  if (absorbed > 0 || passedThrough > 0) pendingNotes.set(this.uuid, noteFor({ absorbed, passedThrough, broke }));
  // Nothing soaked: leave the system's totals (and its minimum-1 rule) alone.
  if (absorbed === 0) return wrapped(args);

  args[SOAKED] = true;
  const originalTotals = instances.map((instance) => instance._total);
  const originalTotal = damage._total;
  try {
    remaining.forEach((soaked, index) => { instances[index]._total = soaked.total; });
    damage._total = remaining.reduce((sum, soaked) => sum + soaked.total, 0);
    for (const [effect, value] of drained) await effect.update({ "system.badge.value": value });
    return await wrapped(args);
  } finally {
    instances.forEach((instance, index) => { instance._total = originalTotals[index]; });
    damage._total = originalTotal;
    delete args[SOAKED];
  }
}

function wrapApplyDamage(libWrapperAdapter) {
  const classes = globalThis.CONFIG?.PF2E?.Actor?.documentClasses ?? {};
  for (const type of ACTOR_TYPES) {
    const proto = classes[type]?.prototype;
    if (!proto) continue;
    if (typeof libWrapperAdapter?.register === "function") {
      libWrapperAdapter.register(MODULE_ID, `CONFIG.PF2E.Actor.documentClasses.${type}.prototype.applyDamage`, soakingApplyDamage, "WRAPPER");
      continue;
    }
    const original = proto.applyDamage;
    if (typeof original !== "function" || original[WRAPPED]) continue;
    const wrapper = function (args) {
      return soakingApplyDamage.call(this, original.bind(this), args);
    };
    wrapper[WRAPPED] = true;
    proto.applyDamage = wrapper;
  }
}

// The damage-taken card is spoken by the damaged token; its actor uuid is linked or synthetic.
function damagedActorUuids(message, flags) {
  const uuids = [flags.appliedDamage?.uuid];
  const { scene, token, actor } = message?.speaker ?? {};
  if (actor) uuids.push(`Actor.${actor}`);
  if (scene && token && actor) uuids.push(`Scene.${scene}.Token.${token}.Actor.${actor}`);
  return uuids.filter(Boolean);
}

function onRenderChatMessage(message, html) {
  if (!pendingNotes.size) return;
  const flags = systemFlags(message);
  if (flags.context?.type !== "damage-taken") return;
  const uuid = damagedActorUuids(message, flags).find((candidate) => pendingNotes.has(candidate));
  if (!uuid) return;
  const note = pendingNotes.get(uuid);
  pendingNotes.delete(uuid);
  const statements = html?.querySelector?.(".damage-taken .statements");
  if (!statements) return;
  if (note.replace) {
    statements.innerHTML = note.message;
    html.querySelector(".damage-taken .iwr")?.remove();
  } else {
    const div = document.createElement("div");
    div.classList.add("force-field-absorption");
    div.innerHTML = ` ${note.message}`;
    statements.prepend(div);
  }
}

function tierTracked() {
  return setting(SETTINGS.sf2eForceFieldRegen) || setting(SETTINGS.sf2eForceFieldCritReminder);
}

function isTrackedField(item, userId) {
  return item?.type === "effect" && item.slug === FORCE_FIELD_SLUG && !isIomedaesShield(item)
    && userId === globalThis.game?.user?.id && Boolean(item.parent?.setFlag);
}

async function onCreateItem(item, _options, userId) {
  try {
    if (!isTrackedField(item, userId) || !tierTracked()) return;
    const badge = item.system?.badge ?? {};
    const tier = TIERS[badge.max] ?? TIERS[badge.value] ?? null;
    await item.parent.setFlag(MODULE_ID, "forceFieldTier", tier);
  } catch (err) {
    console.error("pf2e-combater | Force Field tier tracking failed", err);
  }
}

async function onDeleteItem(item, _options, userId) {
  try {
    // Always, whatever the settings: a stale tier would be applied to the next field.
    if (!isTrackedField(item, userId)) return;
    await item.parent.unsetFlag(MODULE_ID, "forceFieldTier");
  } catch (err) {
    console.error("pf2e-combater | Force Field tier tracking failed", err);
  }
}

// Start of turn: adopt a field Combater has not seen yet, then regenerate it.
async function regenForceField(actor) {
  if (!setting(SETTINGS.sf2eForceFieldRegen)) return;
  for (const field of forceFieldEffects(actor)) {
    const upstreamShield = field.flags?.[ANACHRONISM_MODULE_ID]?.iomedaesShield;
    if (upstreamShield && !field.flags?.[MODULE_ID]?.iomedaesShield) await field.setFlag(MODULE_ID, "iomedaesShield", upstreamShield);
  }
  const effect = ownForceField(actor);
  if (!effect) return;
  let tier = actor.flags?.[MODULE_ID]?.forceFieldTier;
  if (tier === undefined) {
    tier = actorTier(actor, effect);
    await actor.setFlag(MODULE_ID, "forceFieldTier", tier);
  }
  if (!tier) return;
  const current = badgeOf(effect);
  const next = regenBadge(current, tier);
  if (next !== current) await effect.update({ "system.badge.value": next });
}

// Iomedae's Shields regenerate on their creator's turn, wherever the holder is on the scene.
async function regenIomedaesShields(creator, combatant) {
  if (!setting(SETTINGS.sf2eForceFieldRegen)) return;
  const tokens = combatant?.combat?.scene?.tokens ?? globalThis.canvas?.tokens?.placeables ?? [];
  for (const token of tokens) {
    const holder = token?.actor;
    if (!holder || !isPassiveWriter(holder)) continue;
    // A holder can carry their own Force Field next to a shield: regen only the shield effects.
    for (const effect of [...(holder.items ?? [])]) {
      if (effect.type !== "effect" || effect.slug !== FORCE_FIELD_SLUG) continue;
      const info = effect.flags?.[MODULE_ID]?.iomedaesShield ?? effect.flags?.[ANACHRONISM_MODULE_ID]?.iomedaesShield;
      if (!info || effect.system?.context?.origin?.actor !== creator.uuid) continue;
      const current = Number(effect.system?.badge?.value) || 0;
      const next = regenBadge(current, info);
      if (next !== current) await effect.update({ "system.badge.value": next });
    }
  }
}

// Each step runs on its own so one failure doesn't skip the rest.
const START_TURN_STEPS = [regenForceField, regenIomedaesShields];

async function onStartTurn(combatant) {
  const actor = combatant?.actor;
  if (!actor || !isPassiveWriter(actor)) return;
  for (const step of START_TURN_STEPS) {
    try {
      await step(actor, combatant);
    } catch (err) {
      console.error("pf2e-combater | Force Field start-of-turn step failed", err);
    }
  }
}

async function onCreateChatMessage(message) {
  try {
    if (!message?.author?.isSelf || !setting(SETTINGS.sf2eForceFieldCritReminder)) return;
    const context = systemFlags(message).context;
    if (context?.type !== "attack-roll" || context.outcome !== "criticalSuccess") return;
    const tokenUuid = context.target?.token;
    if (!tokenUuid) return;
    const tokenDoc = await globalThis.fromUuid?.(tokenUuid);
    const actor = tokenDoc?.actor;
    const effect = ownForceField(actor);
    if (!effect) return;
    const dc = CRIT_DC[actorTier(actor, effect)?.regen];
    if (!dc) return;
    const whisper = [...(globalThis.game?.users ?? [])].filter((user) => actor.testUserPermission?.(user, "OWNER")).map((user) => user.id);
    await globalThis.ChatMessage.create({
      content: t("Sf2e.ForceFieldCrit", "Your Force Field might negate the crit! Flat check: @Check[flat|dc:{dc}]", { dc }),
      whisper,
    });
  } catch (err) {
    console.error("pf2e-combater | Force Field crit reminder failed", err);
  }
}

export function registerForceField(libWrapperAdapter = globalThis.libWrapper) {
  if (globalThis.game?.system?.id !== "sf2e") return;
  if (anachronismActive()) {
    if (!SKIPPED_FEATURES.includes(FEATURE_KEY)) SKIPPED_FEATURES.push(FEATURE_KEY);
    return;
  }
  wrapApplyDamage(libWrapperAdapter);
  Hooks.on("renderChatMessageHTML", onRenderChatMessage);
  Hooks.on("createItem", onCreateItem);
  Hooks.on("deleteItem", onDeleteItem);
  Hooks.on("pf2e.startTurn", onStartTurn);
  Hooks.on("createChatMessage", onCreateChatMessage);
}
