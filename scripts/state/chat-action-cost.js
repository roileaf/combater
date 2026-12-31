import { isDnd5e, systemFlags } from "../system.js";
import { readDnd5eChatAction } from "../systems/dnd5e/tracker.js";
import { slugify } from "../engine/action/text.js";
import { includedActions, includedMoves as movesInText } from "./included-actions.js";

function numericCost(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 && number <= 3 ? number : null;
}

// Only read the action heading. Description text often contains OTHER actions' glyphs.
function headingData(message) {
  const html = `${message.flavor ?? ""} ${message.content ?? ""}`;
  const header = html.match(/<header\b[^>]*>[\s\S]*?<\/header>/i)?.[0];
  const heading = (header ?? html).match(/<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/i)?.[0] ?? "";
  const glyph = heading.match(/<span\b[^>]*class=["'][^"']*(?:action-glyph|pf2-icon)[^"']*["'][^>]*>([^<]*)<\/span>/i)?.[1]?.trim();
  const cost = ({ A: 1, D: 2, T: 3, R: 0, F: 0, "1": 1, "2": 2, "3": 3 })[glyph] ?? null;
  const label = heading.replace(/<span\b[\s\S]*?<\/span>/gi, "").replace(/<[^>]*>/g, "").trim();
  return { cost, label };
}

const descriptionOf = (item) => item?.system?.description?.value ?? item?.description?.value ?? "";

// A stance only says what it allows from then on.
const isStance = (item) => (item?.system?.traits?.value ?? []).includes?.("stance") === true;

// A kineticist's stance, which Channel Elements can include when it takes 1 action.
const isStanceImpulse = (item) => isStance(item) && item.system.traits.value.includes("impulse");

// The Strides (or Steps) an action makes as part of itself: Doctor's Visitation ("You Stride, then
// use Battle Medicine"), Sudden Charge ("Stride twice"). The token's move for them is the action,
// not another Stride. A Step is a walk on the canvas too, so both count as stride movement.
export function includedMoveCount(item) {
  return isStance(item) ? 0 : movesInText(descriptionOf(item));
}

// What else it makes as part of itself, by kind: Slam Down { strike: 1, trip: 1 }, Doctor's
// Visitation's Battle Medicine. Null when there is nothing.
export function includedUses(item) {
  if (!item || item.type === "spell" || isStance(item)) return null;
  const uses = includedActions(descriptionOf(item));
  delete uses[item.slug ?? item.system?.slug];
  return Object.keys(uses).length ? uses : null;
}

// Actions of the system that move the creature: the token's move is that action.
const MOVING_CHECKS = new Set(["tumble-through", "sneak", "balance", "high-jump", "long-jump", "maneuver-in-flight"]);
function movesOfCheck(slug, context) {
  if (MOVING_CHECKS.has(slug)) return 1;
  // After a Shove that worked, following the target is free.
  return slug === "shove" && /success/i.test(context.outcome ?? "") && !/failure/i.test(context.outcome) ? 1 : 0;
}

// A roll that counts toward the multiple attack penalty: any attack roll, or a check with the
// attack trait (Trip, Grapple, Escape).
const isAttackRoll = (type, options) => type.endsWith("attack-roll") || (type.endsWith("-check") && options.includes("attack"));

// Roll options another module puts on a Strike it rolls as part of an activity (Flurry of Blows,
// Bullet Split): the activity's card has paid for it, or it doesn't count toward the multiple attack penalty.
const PAID_FOR = "combater:included";
const NOT_AN_ATTACK = "combater:no-map";

// The card of a spell or ability that is itself an attack: it counts as soon as it is used.
const isAttackItem = (item) => Boolean(item?.isAttack || item?.system?.traits?.value?.includes?.("attack"));

export function readChatAction(message) {
  if (isDnd5e()) return readDnd5eChatAction(message);
  const flags = systemFlags(message) ?? {};
  const context = flags.context ?? {};
  const type = context.type ?? message?.rolls?.[0]?.options?.type ?? "";
  if (message?.isDamageRoll || message?.isReroll || context.isReroll
    || ["damage-roll", "saving-throw", "flat-check", "initiative", "initiative-roll", "recovery-check", "counteract-check"].includes(type)) return null;
  const options = Array.from(context.options ?? []);
  if (options.some((option) => /^(?:self:)?action:cost:(?:reaction|free)$/.test(option))) return null;
  const explicit = options.find((option) => /^self:action:cost:[0-3]$/.test(option))
    ?? options.find((option) => /^action:cost:[0-3]$/.test(option));
  const heading = headingData(message);
  let item;
  try { item = message.item; } catch (_error) { /* A deleted origin must not break chat. */ }
  const itemCost = item?.actionCost;
  const actionType = itemCost?.type ?? item?.system?.actionType?.value;
  if (["reaction", "free", "passive"].includes(actionType)) return null;
  const isStrike = type === "attack-roll" && (options.includes("action:strike")
    || ["weapon", "melee"].includes(item?.type));
  const cost = numericCost(explicit?.split(":").at(-1)) ?? heading.cost
    ?? numericCost(itemCost?.value ?? item?.system?.actions?.value ?? (item?.type === "spell" ? item?.system?.time?.value : null))
    ?? (isStrike ? 1 : null);
  if (!cost) return null;
  const slug = isStrike ? "strike" : options.find((option) => /^action:[^:]+$/.test(option))?.slice(7)
    ?? item?.slug ?? item?.system?.slug ?? slugify(heading.label);
  const movement = ["stride", "step", "swim", "fly", "climb", "burrow", "leap"].includes(slug);
  const includedMoves = movement || isStrike || item?.type === "spell" ? 0 : Math.max(includedMoveCount(item), movesOfCheck(slug, context));
  const includes = movement || isStrike ? null : includedUses(item);
  const phase = type.endsWith("-roll") || type.endsWith("-check") ? "roll" : "card";
  return {
    cost: options.includes(PAID_FOR) ? 0 : cost,
    slug,
    label: item?.name ?? heading.label ?? slug,
    origin: flags.origin?.uuid ?? (context.type === "self-effect" ? context.item : null),
    phase,
    spell: item?.type === "spell" || Boolean(flags.casting),
    movement,
    ...(cost === 1 && isStanceImpulse(item) ? { stanceImpulse: true } : {}),
    ...((phase === "roll" ? isAttackRoll(type, options) && !options.includes(NOT_AN_ATTACK) : isAttackItem(item)) ? { attack: true } : {}),
    ...(options.includes(NOT_AN_ATTACK) ? { noMap: true } : {}),
    ...(includedMoves ? { includedMoves } : {}),
    ...(includes && phase === "card" ? { includes } : {}),
  };
}

// A free action or reaction that has the creature do something ("You Strike"): it costs no action,
// and what it includes doesn't either.
export function readFreeActivity(message) {
  if (isDnd5e() || message?.rolls?.length || message?.isDamageRoll) return null;
  let item;
  try { item = message?.item; } catch (_error) { return null; }
  const type = item?.actionCost?.type ?? item?.system?.actionType?.value;
  if (!item || !["free", "reaction"].includes(type)) return null;
  const includes = includedUses(item);
  if (!includes) return null;
  const includedMoves = includedMoveCount(item);
  return { cost: 0, slug: item.slug ?? item.system?.slug ?? "", label: item.name ?? "", phase: "card", movement: false, includes, ...(includedMoves ? { includedMoves } : {}) };
}

// A free action that stands you up (Kip Up: "You stand up."). It costs nothing, but it is the
// Stand behind the Prone removal that follows, so that removal must not cost an action either.
export function readFreeStand(message) {
  if (isDnd5e()) return null;
  let item;
  try { item = message?.item; } catch (_error) { return null; }
  if (!item) return null;
  const actionType = item.actionCost?.type ?? item.system?.actionType?.value;
  if (actionType !== "free") return null;
  const slug = item.slug ?? item.system?.slug ?? "";
  const description = String(item.system?.description?.value ?? "");
  if (slug !== "kip-up" && !/\byou stand(?: up)?\b/i.test(description.replace(/<[^>]*>/g, " "))) return null;
  return { cost: 0, slug: "stand", label: item.name ?? "Stand", freeStand: true, phase: "card" };
}
