import assert from "node:assert/strict";
import { actorStrikeOptions } from "../../readers/action/reader.js";
import { readWeaponActions } from "../../readers/weapon-action-reader.js";
import { exploitVulnerabilityRaisesShield } from "../../rules/exploit-vulnerability.js";
import { isPlayerControlledActor } from "../../rules/player-controlled.js";
import { raisesShield } from "../action/raises-shield.js";
import { raiseShieldAfterExploit } from "../execution/exploit-shield.js";
import { isUntrackedMessage } from "../../state/untracked-uses.js";

// A thaumaturge with a shield implement (Celdar): a held shield with a +1 striking boss attached,
// a rune-less longsword worn at the hip.
const shield = { id: "shield", name: "Sturdy Shield (Minor)", type: "shield" };
const bashWeapon = { id: "shield", name: "Sturdy Shield (Minor)", type: "weapon", shield,
  system: { category: "martial", damage: { dice: 1, die: "d4", damageType: "bludgeoning" }, traits: { value: [] } } };
const bossWeapon = { id: "boss", name: "+1 Striking Shield Boss", type: "weapon", parentItem: shield,
  system: { category: "simple", damage: { dice: 2, die: "d6", damageType: "bludgeoning" }, traits: { value: ["attached-to-shield"] } } };
const longsword = { id: "longsword", name: "Longsword", type: "weapon",
  system: { category: "martial", usage: { value: "held-in-one-hand" }, equipped: { carryType: "worn", handsHeld: 0 },
    damage: { dice: 1, die: "d8", damageType: "slashing" }, traits: { value: ["versatile-p"] } } };
const greatPick = { id: "pick", name: "+1 Striking Pick", type: "weapon",
  system: { category: "martial", usage: { value: "held-in-one-hand" }, equipped: { carryType: "worn", handsHeld: 0 },
    damage: { dice: 2, die: "d6", damageType: "piercing" }, traits: { value: ["fatal-d10"] } } };

function strike(item, totalModifier, ready = true) {
  return { type: "strike", slug: item.id, label: item.name, visible: true, ready, canAttack: true, item, totalModifier,
    variants: [{ modifier: totalModifier }] };
}

function celdar({ attachedBoss = true, extraWeapons = [longsword] } = {}) {
  const actions = [strike(bashWeapon, 13), ...(attachedBoss ? [strike(bossWeapon, 14)] : []),
    ...extraWeapons.map((weapon) => strike(weapon, weapon === greatPick ? 15 : 13, false))];
  const items = [{ ...shield, system: { equipped: { carryType: "held", handsHeld: 1 } } }, ...extraWeapons];
  return { id: "celdar", type: "character", system: { actions }, items, itemTypes: { weapon: extraWeapons } };
}

const enemy = { id: "demon", name: "Unknown creature", distance: 5, disposition: -1, weaknesses: [{ type: "holy", value: 10 }] };
const context = { isGM: false, targets: [enemy], battlefield: { targets: [enemy], enemies: [enemy] } };

// 1. With a boss attached, the shield's Strike is the boss: the bare 1d4 bash is not an option.
{
  const names = actorStrikeOptions(celdar(), context).map((option) => option.name);
  assert.deepEqual(names, ["+1 Striking Shield Boss"], "bash hidden behind the attached boss");
  const bare = actorStrikeOptions(celdar({ attachedBoss: false }), context).map((option) => option.name);
  assert.deepEqual(bare, ["Sturdy Shield (Minor)"], "a shield with nothing attached still bashes");
}

// 2. Drawing a weapon no better than the ready boss stays in Browse only, with no planned Strike.
{
  const actor = celdar();
  const ready = actorStrikeOptions(actor, context);
  const all = actorStrikeOptions(actor, context, { includeUnready: true });
  const actions = readWeaponActions(actor, context, ready, all);
  const draw = actions.find((action) => action.id === "draw-weapon-longsword");
  assert.equal(draw?.combatUse, "browse-only", "Draw Longsword is not planned");
  assert.equal(actions.some((action) => action.requiresDrawnWeaponId === "longsword"), false, "no Strike with the drawn longsword");

  const better = celdar({ extraWeapons: [greatPick] });
  const betterActions = readWeaponActions(better, context, actorStrikeOptions(better, context),
    actorStrikeOptions(better, context, { includeUnready: true }));
  assert.equal(betterActions.find((action) => action.id === "draw-weapon-pick")?.combatUse, undefined, "a better weapon is still worth drawing");
  assert.equal(betterActions.some((action) => action.requiresDrawnWeaponId === "pick"), true);
}

// 3. A GM planning a player's character plans with that character's knowledge.
{
  assert.equal(isPlayerControlledActor({ type: "character" }), true);
  assert.equal(isPlayerControlledActor({ type: "npc", ownership: {} }), false);
}

// 4. Shield implement initiate benefit: Exploit Vulnerability Raises the Shield from 5th level.
{
  const benefit = { name: "Initiate Benefit (Shield)", system: { slug: "initiate-benefit-shield" } };
  assert.equal(exploitVulnerabilityRaisesShield({ system: { details: { level: { value: 5 } } }, items: [benefit] }), true);
  assert.equal(exploitVulnerabilityRaisesShield({ system: { details: { level: { value: 4 } } }, items: [benefit] }), false, "not before 5th level");
  assert.equal(exploitVulnerabilityRaisesShield({ system: { details: { level: { value: 7 } } }, items: [] }), false);
  assert.equal(raisesShield({ slug: "exploit-vulnerability", activityProfile: { raisesShield: true } }), true,
    "the planner treats it as Raising the Shield, so a plain Raise a Shield after it is wasted");
}

// 5. Running Exploit Vulnerability with the benefit Raises the Shield for free, and Undo lowers it.
{
  const benefit = { name: "Initiate Benefit (Shield)", system: { slug: "initiate-benefit-shield" } };
  const done = () => ({ status: "done", patch: { execution: { status: "done" } } });
  const thaumaturge = ({ level = 5, raised = false, heldShield = { isBroken: false } } = {}) => {
    const effects = [];
    return {
      id: "celdar", calls: 0, effects, level, heldShield, items: [benefit],
      system: { attributes: { shield: { raised } } },
      itemTypes: { effect: effects },
    };
  };
  const exploit = { slug: "exploit-vulnerability" };
  const previousGame = globalThis.game;
  globalThis.game = { pf2e: { actions: { raiseAShield: async ({ actors: [actor] }) => {
    actor.calls += 1;
    actor.cardFree = isUntrackedMessage({ speaker: { actor: actor.id } });
    actor.effects.push({ id: `e${actor.calls}`, slug: "raise-a-shield", uuid: `Actor.a.Item.e${actor.calls}` });
  } } } };
  try {
    const actor = thaumaturge();
    const out = await raiseShieldAfterExploit({ actor, action: exploit, result: done() });
    assert.equal(actor.calls, 1, "the shield goes up through PF2e's Raise a Shield");
    assert.equal(actor.cardFree, true, "its chat card spends no action");
    assert.equal(isUntrackedMessage({ speaker: { actor: actor.id } }), false, "later cards count again");
    assert.deepEqual(out.patch.execution.revert.ops[0], { kind: "effect", effectUuid: "Actor.a.Item.e1" }, "Undo lowers it");

    for (const [label, who, action, result] of [
      ["before 5th level", thaumaturge({ level: 4 }), exploit, done()],
      ["already raised", thaumaturge({ raised: true }), exploit, done()],
      ["no shield in hand", thaumaturge({ heldShield: null }), exploit, done()],
      ["a broken shield", thaumaturge({ heldShield: { isBroken: true } }), exploit, done()],
      ["another action", thaumaturge(), { slug: "intensify-vulnerability" }, done()],
      ["a failed step", thaumaturge(), exploit, { status: "failed" }],
    ]) {
      await raiseShieldAfterExploit({ actor: who, action, result });
      assert.equal(who.calls, 0, `no free Raise a Shield: ${label}`);
    }
  } finally {
    globalThis.game = previousGame;
  }
}

console.log("Thaumaturge shield plan tests passed.");
