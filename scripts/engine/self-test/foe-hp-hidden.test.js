import assert from "node:assert/strict";
import { readCombatContext } from "../../state/combat-context.js";

// A player sees a foe's health bar, never its exact Hit Points: only the GM planning an NPC plans
// with the HP a wounded creature has left.
const previousGame = globalThis.game;
const previousCanvas = globalThis.canvas;
try {
  const actor = (id, type, hp) => ({
    id, uuid: `Actor.${id}`, name: id, type, isOwner: true, items: [], itemTypes: { condition: [] },
    system: { attributes: { hp: { value: hp, max: 40 }, ac: { value: 20 } }, saves: {}, perception: { dc: 20, mod: 10 }, traits: { value: [] }, skills: {}, abilities: {} },
  });
  const token = (a, disposition, x) => ({
    id: `token-${a.id}`, name: a.name, actor: a, x, y: 0,
    document: { id: `token-${a.id}`, uuid: `Scene.t.Token.${a.id}`, actor: a, baseActor: a, disposition, x, y: 0, width: 1, height: 1, texture: {} },
  });
  const pc = actor("pc", "character", 40);
  const npc = actor("npc", "npc", 12);
  const pcToken = token(pc, 1, 0);
  const npcToken = token(npc, -1, 5);
  const combatant = (t) => ({ id: `combatant-${t.id}`, actor: t.actor, tokenId: t.id, token: { id: t.id, object: t } });
  const selected = combatant(pcToken);
  globalThis.game = {
    user: { isGM: false, targets: new Set([npcToken]) },
    combat: { id: "hp-test", started: true, round: 1, turn: 0, combatant: selected, combatants: [selected, combatant(npcToken)] },
    modules: new Map(),
  };
  globalThis.canvas = { grid: { size: 1, measurePath: ([a, b]) => Math.abs(a.x - b.x) }, tokens: { placeables: [pcToken, npcToken] } };
  const foe = () => readCombatContext("hp-test").battlefield.targets[0];

  const seenByPlayer = foe();
  assert.equal(seenByPlayer.hpPercent, 0.3, "the health bar is visible");
  assert.equal(seenByPlayer.hpValue, undefined, "a player's plan never sees the foe's exact HP");

  globalThis.game.user.isGM = true;
  assert.equal(foe().hpValue, undefined, "the GM planning a player's character plans with what that character knows");
  pc.type = "npc";
  assert.equal(foe().hpValue, 12, "the GM planning an NPC sees the HP left");
} finally {
  globalThis.game = previousGame;
  globalThis.canvas = previousCanvas;
}
console.log("Foe HP visibility tests passed.");
