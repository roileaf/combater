// Marks Mods opens a window before Force Barrage is cast, to split the missiles. Firing casts the spell
// and rolls its damage there; closing it spends nothing. Other modules around the cast can make it
// return while that window is still open, so the window is what says when the cast is over.
import { systemFlags } from "../system.js";

const MODULE_ID = "marks-mods";
const WINDOW_CLASS = "marks-mods-barrage";
const POLL_MS = 100;
const OPEN_WAIT_MS = 3000;

function setting(key) {
  try {
    return globalThis.game?.settings?.get?.(MODULE_ID, key);
  } catch {
    return undefined;
  }
}

function isForceBarrage(item) {
  const spell = item?.type === "consumable" ? (item.embeddedSpell ?? item.system?.spell) : item;
  return (spell?.slug ?? spell?.system?.slug) === "force-barrage";
}

export function marksModsAsksForBarrage(item) {
  return globalThis.game?.modules?.get?.(MODULE_ID)?.active === true
    && setting("featureBarrage") !== false
    && isForceBarrage(item);
}

function barrageWindows() {
  const instances = globalThis.foundry?.applications?.instances;
  return instances ? [...instances.values()].filter((app) => app?.options?.classes?.includes?.(WINDOW_CLASS)) : [];
}

// The window starts at 3 actions; the plan may have set aside fewer.
function choosePlannedActions(app, actions) {
  const buttons = app?.element?.querySelectorAll?.(".actions button");
  if (buttons?.length !== 3 || !(actions >= 1 && actions <= 3)) return false;
  buttons[actions - 1].click();
  return true;
}

// Run `cast` and wait until the window it opens is closed. Returns `{ returned, opened, card, damageMessageIds }`;
// opened without a card means the player closed the window and nothing was cast.
export async function castThroughBarrageWindow({ actor, actions = null, openWaitMs = OPEN_WAIT_MS, cast }) {
  const before = new Set(barrageWindows());
  const hooks = globalThis.Hooks;
  let card = null;
  const damageMessageIds = [];
  const hookId = hooks?.on?.("createChatMessage", (message) => {
    if (!actor?.id || message?.speaker?.actor !== actor.id) return;
    const flags = systemFlags(message);
    if (flags?.context?.type === "damage-roll") damageMessageIds.push(message.id);
    else if (!card && flags?.origin) card = message;
  }) ?? null;

  let app = null;
  let chosen = false;
  let returnedAt = null;
  const look = () => {
    app ??= barrageWindows().find((candidate) => !before.has(candidate)) ?? null;
    if (app && !chosen) chosen = choosePlannedActions(app, Number(actions));
  };
  const closed = (async () => {
    for (;;) {
      look();
      if (app && !barrageWindows().includes(app)) return;
      if (!app && returnedAt !== null && (card || Date.now() - returnedAt >= openWaitMs)) return;
      await new Promise((resolve) => { globalThis.setTimeout(resolve, POLL_MS); });
    }
  })();

  try {
    const returned = await cast();
    returnedAt = Date.now();
    await closed;
    return { returned, opened: Boolean(app), card, damageMessageIds };
  } finally {
    returnedAt ??= 0;
    if (hookId != null) hooks?.off?.("createChatMessage", hookId);
  }
}
