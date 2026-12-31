# Combater scripting API

For macros and other modules. It lets a script ask Combater for plans, put one in the plan, run it one step at a time, and undo. The planner still makes every decision; a script only triggers it and reads what happened.

```js
const api = game.modules.get("pf2e-combater").api;
api.apiVersion; // "1.6.0"
```

**Experimental.** This is the first version. Check `apiVersion` before relying on it: a breaking change raises the first number and is noted in the changelog.

## How it works

- The API drives the Combater panel. A call opens the panel on the creature you name (selecting its token if another one is selected) and does what the matching button does, without the pickers and roll dialogs. The GM sees every step in the panel as it runs.
- **GM only** in this version. Every call throws for a player.
- Every method returns a Promise, `getDraft` and `suggestPlans` included: `await` it (`(await api.getDraft()).steps`, not `api.getDraft().steps`).
- Every value returned is plain JSON: ids, numbers and strings. Look documents up yourself (`canvas.tokens.get(id)`, `game.messages.get(id)`).
- `combatantId` is optional everywhere. Without it, the creature whose turn it is.
- Calls that change something (`setDraft`, `runNextStep`, `undoLastStep`, `endTurn` and the `set`/`reset` calls of the plan setup) run one at a time, in the order called.
- Wrong use throws an `Error` (not a GM, unknown combatant, unknown plan). Anything that can happen in normal play comes back as a `status`.

## Methods

### `suggestPlans({ combatantId, count = 3 })`

The planner's best full-turn plans from where the creature stands now, best first.

```js
[{
  planId: "stride-strike-strike-ogre-hook+strike-ogre-hook",
  score: 367.25,
  summary: "Stride -> Ogre Hook -> Ogre Hook",
  reasons: ["Moves into reach and attacks Hobgoblin Soldier."],
  steps: [
    { slug: "strike", label: "Ogre Hook", cost: 1, targetTokenIds: ["dp72VBB5uYfPHCvo"], destination: null, reasons: ["About 75% to hit."] },
  ],
}]
```

A plan step can be a combined activity (`Stride -> Ogre Hook`, cost 2). Writing the plan with `setDraft` splits it into single steps. `planId` is only good until the situation changes; ask again after anything moves or acts.

### `setDraft({ combatantId, planId })`

Replaces the creature's plan with that plan, as the Auto-fill button would. Without `planId`, the best plan. Returns the draft (see `getDraft`). Throws if the plan is no longer offered.

### `getDraft({ combatantId })`

```js
const draft = await api.getDraft();
// draft:
{
  combatantId: "NaZCuiE6RerBRgbH",
  planId: "stride-strike-strike-ogre-hook+strike-ogre-hook", // null for a hand-made plan
  remainingActions: 3,
  steps: [
    { instanceId: "xA6ob9Nmm91D3eYL", slug: "stride", label: "Stride", cost: 1,
      targetTokenIds: ["dp72VBB5uYfPHCvo"], destination: { x: 900, y: 400 },
      status: "pending", reasons: [] },
  ],
}
```

- `status` is `pending`, `done` or `failed`. A finished step may carry `result` (text) and a failed one `error`.
- `destination` is where the token's **centre** ends up, in canvas pixels.
- `remainingActions` is `null` when the system has no single action count (D&D 5e).

### `runNextStep({ combatantId, choices, requestId, rollDamage = false, skipDialogs = true })`

Runs the first step that is not done. A failed step is tried again.

```js
{
  status: "done", instanceId: "ktch3lX32QNCvukq", remainingActions: 1,
  chatMessageIds: ["m8AdihBD4FlJuUOw", "6tHXgZATGg40npPH"],
  rolls: [
    { messageId: "m8AdihBD4FlJuUOw", type: "attack-roll", outcome: "criticalSuccess", total: 30, dc: 18 },
    { messageId: "6tHXgZATGg40npPH", type: "damage-roll", outcome: "criticalSuccess", total: 41, dc: null },
  ],
}
```

| `status` | Meaning |
| --- | --- |
| `done` | The step ran. |
| `failed` | It could not run; `reason` says why. The step stays pending-to-retry. |
| `needs-choice` | Nothing ran. `choices` lists what is missing: `target`, `destination`, `area`, `swap-items`, or a GM ruling such as `retch-dc`. `reason` may explain (the planned target is down). |
| `unsupported` | The step needs the panel's own dialogs (Recall Knowledge, a commanded minion, an unpicked Sustain). Run it from the panel, then continue. |
| `cancelled` | The step was cancelled before it did anything. |
| `no-pending-step` | Every step is done, or the plan is empty. |

- `choices` you can supply: `{ targetTokenIds: ["tokenId"], destination: { x, y } }`. Call again with them after a `needs-choice` for `target` or `destination`. Other choices are made in the panel.
- `chatMessageIds` are the chat cards the step posted while it ran (the attack roll, a spell card).
- `rolls` (since 1.1.0) are the rolls on those cards. `type` is the system's own name for the roll (`attack-roll`, `damage-roll`, `saving-throw`, `skill-check` in PF2e and Starfinder 2e; `attack`, `damage` in D&D 5e). `outcome` is `criticalSuccess`, `success`, `failure`, `criticalFailure`, or `null` when the system records none (D&D 5e, or a roll with no DC). `dc` is the DC or AC rolled against, when there was one.
- `rollDamage: true` (since 1.1.0): a Strike that hits also rolls its damage, critical damage on a critical hit. Nothing is applied to the target; the damage card is removed if the step is undone. Strikes only: spells and other attacks leave damage to you. PF2e and Starfinder 2e.
- `requestId`: a repeated call with the same id returns the first call's result and does not run a second step. Use one id per intended step when a call might be retried.
- `skipDialogs: false` lets the system's roll dialog open and waits for it.

### `undoLastStep({ combatantId })`

Reverts the last step that is done, as the panel's undo does: the token moves back, the action is refunded, spent resources are restored where Combater can, and the chat cards the step posted (the ones in its `chatMessageIds`, a Strike's attack card included) are deleted. Run the step again and it spends its action again.

```js
{ status: "reverted", instanceId: "ktch3lX32QNCvukq", warnings: ["Ogre Hook may have applied effects to Hobgoblin Soldier — undo them manually."], remainingActions: 2 }
```

`status` is `reverted`, `failed` or `no-executed-step`. `warnings` lists what has to be undone by hand.

### `endTurn({ combatantId })`

Since 1.1.0. Ends the turn, as the panel's End turn button does. Only for the creature whose turn it is.

```js
{ status: "ended", combatantId: "HWjkFRBVCG7PoH17", round: 1, nextCombatantId: "FmzVLX9FXGP83LZL" }
```

`status` is `ended`, `not-current` (it is another creature's turn; nothing happened) or `failed` (`reason` says why). `nextCombatantId` is the creature whose turn it is after the call. A Combater window that showed the creature moves on to that one (since 1.5.0).

### `simulateEncounter({ combatId, runs = 400, seed })`

Plays the combat (default: the active one) out `runs` times (capped at 5000) and returns `{ runs, winRate, timeoutRate, averageRounds, hpLost, partyDowns, tripRate, standBlockRate, strikesPerFight, band, party, foes }`. A fight still running after 12 rounds goes to the side with the larger share of its HP left. PF2e and SF2e only. `band` is `"trivial"`, `"easy"`, `"balanced"`, `"hard"` or `"deadly"`. Read-only. Sides follow token disposition (friendly: party, hostile: foe); neutral tokens fall back to party alliance or player ownership and otherwise sit out. A fixed `seed` repeats the same result.

## Plan setup

Since 1.5.0. What the planner plans by: the creature's tactic, its resource horizon and its turn intent, the three things the panel's plan setup menu sets. You decide what a creature wants; the planner still picks every move. Each setter plans again at once, so the next `suggestPlans` reflects it, and returns the new value. Values are checked as Combater's own windows check them: anything unknown throws.

### `tacticOptions({ combatantId })`

Every choice the other plan setup calls accept for this creature, each with what it changes:

```js
{
  tactic: {
    roles: [{ id: "boss", label: "Boss", description: "Big threat, uses its best tricks" }, ...],
    temperaments: [{ id: "berserker", label: "Berserker", description: "Ignores its own safety" }, ...],
    actionSliders: [{ id: "damage", label: "Damage pressure", min: -3, max: 3 }, ...],
    targetSliders: [{ id: "finishWounded", label: "Finish wounded", min: -3, max: 3 }, ...],
    scopes: ["token", "actor"],
  },
  resourceHorizon: { modes: [{ id: "burst", label: "Burst", description: "..." }, ...] },
  turnIntent: {
    fields: [{ id: "stayRanged", description: "Attack only from range." }, ...],
    actions: [{ key: "strike-jaws", label: "Jaws", cost: 1 }, ...], // for requiredActionKey
    targets: [{ tokenId: "dp72VBB5uYfPHCvo", name: "Fighter" }],     // for lockedTargetIds
  },
}
```

An NPC is offered the NPC roles (Auto, Boss to Support), the temperaments and the sliders. A character is offered the character roles only, and its temperament is always `auto`.

### `getTactic({ combatantId })`

```js
{
  label: "Berserker Boss", shortLabel: "Boss",
  role: "boss", temperament: "berserker",                 // what is set; "auto" reads the creature
  effectiveRole: "boss", effectiveTemperament: "berserker", // what Auto-fill plans by
  inferredRole: "brute", inferredTemperament: "aggressive", // what "auto" would read
  customEnabled: false, custom: null,                     // or { action: { damage: 2, ... }, target: { ... } }
  source: "token",                                        // "token", "actor" or "default"
}
```

### `setTactic({ combatantId, tactic, scope = "token" })` and `resetTactic({ combatantId, scope = "token" })`

`tactic` is `{ role, temperament, customEnabled, custom }`, any of them: the fields you leave out keep their value. `custom` is `{ action: { damage: 2 }, target: { finishWounded: 3 } }`; sliders left out keep theirs, and each is a whole number from -3 to 3. `customEnabled` turns the sliders on.

- `scope: "token"` sets this token only and lasts until changed or reset; use it for a story change during a fight. `"actor"` sets the default for every token of the actor. A token's own tactic wins over the actor's, as in the tactic window.
- `resetTactic` removes the tactic at that scope, so the actor default (or the creature's own reading) shows through.
- Both return the tactic in effect afterwards (see `getTactic`) and fire `pf2e-combater.tacticChanged`.

```js
await api.setTactic({ combatantId, tactic: { temperament: "coward" } }); // the leader fell
```

### `getResourceHorizon({ combatantId })` and `setResourceHorizon({ combatantId, mode })`

`"conserve"`, `"normal"` or `"burst"`: how freely the planner spends spell slots, focus points, consumables and limited uses. A creature set from a script keeps its own horizon for the rest of the encounter (it is stored on its combatant), so a boss can burst while its minions conserve. A creature without one follows the panel's horizon button, which is one setting for the panel. `mode: null` goes back to the panel's. While a creature has its own, the panel's button changes that one.

### `getTurnIntent({ combatantId })` and `setTurnIntent({ combatantId, intent })`

Rules the planner must follow on this turn, the fields of the turn-intent window:

```js
{
  lockedTargetIds: ["dp72VBB5uYfPHCvo"], // token ids from tacticOptions().turnIntent.targets
  requiredActionKey: "strike-jaws",      // a key from tacticOptions().turnIntent.actions, or ""
  noSpellSlots: false, stayRanged: false, endInCover: false, preserveFinalAction: false,
  decisionLocks: { lockedTargetIds: true, noSpellSlots: false, stayRanged: false, endInCover: false, preserveFinalAction: false },
}
```

`setTurnIntent` merges the fields you give onto the current intent and returns the result. Set it on the creature's own turn: an intent lasts for the turn it was set in; a field whose `decisionLocks` entry is `true` carries into the creature's later turns until the encounter ends, as "Keep" does in the window.

## Hooks

### `pf2e-combater.stepExecuted` `(combatantId, step, result)`

Fires on the client that ran the step, for every step that finishes as `done` or `failed`, whether a script or a click in the panel ran it. `step` has the shape of a `getDraft` step, `result` the shape of a `runNextStep` result without `remainingActions`.

```js
Hooks.on("pf2e-combater.stepExecuted", (combatantId, step, result) => {
  console.log(step.label, result.status, result.rolls.map((roll) => `${roll.type} ${roll.total} ${roll.outcome ?? ""}`));
});
```

### `pf2e-combater.tacticChanged` `(combatantId, tactic)`

Since 1.5.0. Fires on the client that made the change, when `setTactic` or `resetTactic` runs or the tactic window saves for the creature it shows. `tactic` has the shape of `getTactic`.

## Example: run an NPC's turn

```js
const api = game.modules.get("pf2e-combater").api;
const [plan] = await api.suggestPlans({ count: 1 });
if (plan) {
  await api.setDraft({ planId: plan.planId });
  for (;;) {
    const result = await api.runNextStep({ rollDamage: true });
    if (result.status === "no-pending-step") {
      await api.endTurn();
      break;
    }
    if (result.status !== "done") {
      ui.notifications.info(`Stopped: ${result.status} ${result.reason ?? ""}`);
      break;
    }
  }
}
```

## SF2e macros (`api.sf2e`)

Only present in Starfinder 2e worlds. These replace the macros of the SF2e Anachronism Automation module, so a world that used them can switch to Combater. They are separate from the GM-only planner methods above: players can call them too.

```js
const sf2e = game.modules.get("pf2e-combater").api.sf2e;
await sf2e.transferVitality();
```

Every function takes an optional `actorId`. Without it, the actor is the controlled token's, else your assigned character. With neither, you get a warning and nothing happens. Functions that need targets read your current targets (`game.user.targets`).

| Upstream | Combater |
| --- | --- |
| `game.modules.get("sf2e-anachronism-automation").macros.transferVitality()` | `game.modules.get("pf2e-combater").api.sf2e.transferVitality(actorId?)` |
| `game.modules.get("sf2e-anachronism-automation").macros.iomedaesShield()` | `game.modules.get("pf2e-combater").api.sf2e.iomedaesShield(actorId?)` |
| `game.modules.get("sf2e-anachronism-automation").macros.toggleEnvironmentalProtection()` | `game.modules.get("pf2e-combater").api.sf2e.toggleEnvironmentalProtection(actorId?)` |
| `game.modules.get("sf2e-anachronism-automation").macros.resetEnvironmentalProtection()` | `game.modules.get("pf2e-combater").api.sf2e.resetEnvironmentalProtection(actorId?)` |
| `game.modules.get("sf2e-anachronism-automation").macros.getEm()` | No equivalent. The Combater panel's Get 'Em! action already applies the effect, including Lead by Example. |

- `transferVitality` opens the healing dialog. With exactly one target, the heal is aimed at it; otherwise the dialog still runs and the card has no target. It returns `{ healed }`, or `null` when nothing was healed.
- `iomedaesShield` shields the caster and every targeted ally (at most 5 allies: more warns and returns `null`). Targeted enemies are skipped with a warning. A player's shield on an ally they do not own is applied by the GM. It returns `{ shielded, skipped }` (creature names), or `null`. `{ shielded: [], skipped: [], delegated: true }` means SF2e Anachronism Automation is active and its macro ran instead.
- `toggleEnvironmentalProtection` turns the protection effect on or off. It returns `{ on }` (the new state), `{ delegated: true }` or `null`.
- `resetEnvironmentalProtection` refills the charges. It returns `{ reset: true }`, `{ delegated: true }` or `null`.
- While SF2e Anachronism Automation is active, `iomedaesShield`, `toggleEnvironmentalProtection` and `resetEnvironmentalProtection` hand off to that module's macros (`delegated: true`). `transferVitality` does not; it always runs Combater's.

## Not in this version

A context snapshot, a player-safe view, writing hand-built steps, and hooks for plans, undo and turn end.

## Versions

- **1.6.0** — `api.turn.untracked`: run your own use of an action without Combater counting its chat cards.
- **1.5.0** — Plan setup: `tacticOptions`, `getTactic`, `setTactic`, `resetTactic`, `getResourceHorizon`, `setResourceHorizon`, `getTurnIntent`, `setTurnIntent`; the `tacticChanged` hook.
- **1.1.0** — `endTurn`; `rolls` on `runNextStep` results and the `stepExecuted` hook; `rollDamage` option.
- **1.0.0** — `suggestPlans`, `setDraft`, `getDraft`, `runNextStep`, `undoLastStep`, `stepExecuted`.

## Turn state (`api.turn`)

For HUDs that show a creature's actions. It reads and changes the count Combater's own tracker shows, so a second display never drifts from it. Unlike the rest of the API, **players can use it** for creatures they own. Added in 1.2.0.

- `state(combatantId)`: the count, or `null` when Combater is not tracking that creature for this user (no encounter, tracker switched off, not an owner, D&D 5e).
  ```js
  {
    combatantId: "NaZCuiE6RerBRgbH",
    ownTurn: true,      // false: the forecast for its next turn
    turnKey: "QdOWCSwvgvHDoZg6", // changes every turn; null off its turn
    total: 3, spent: 1, // spent can go past total
    included: 1,        // actions not spent because they were part of another one, such as Slam Down's Trip (3.18.0)
    covers: { id: "m2Xq", worth: 2, left: { strike: 0, trip: 1 } }, // what the latest action still includes, or null (3.18.0)
    attacks: 1,         // attacks made this turn that count toward the multiple attack penalty
    reaction: { used: false, blocked: false, label: "Reaction available", guardian: false,
    extras: [{ id, name: "Quick Shield Block", left: 1, total: 1 }] }, // or null. extras (3.23.0): extra reactions from feats; left and total are null when nobody can count them (a hydra's heads)
    canAdjust: true,    // this user may correct the count by clicking glyphs (the GM)
  }
  ```
- `spend(combatantId, amount)`: spends actions on the running turn; a negative amount gives them back. Use it for actions that post nothing in chat; Combater counts chat cards and movement itself.
- `untracked(combatantId, use)` (1.6.0): runs `use`, your module's own use of an action (an async function), without Combater counting it: the chat cards the creature posts while it runs spend no action and no reaction, and stay uncounted afterwards. Returns what `use` returns. Charge the action yourself with `spend` if it should cost one. For a creature this user doesn't own, `use` still runs and its cards count as usual.
  ```js
  // Battle Medicine through PF2e Workbench's macro, charged once by your HUD.
  await api.turn.untracked(combatant.id, () => game.macros.getName("Treat Wounds and Battle Medicine").execute());
  await api.turn.spend(combatant.id, 1);
  ```
- `setReaction(combatantId, used)`: spends or gives back the reaction. Needs a GM connected. A guardian tracked by PF2e Guarder has several: each call spends or gives back one. Extra reactions from feats (`reaction.extras`) are not touched.
- `shown(combatantId)`: `{ actions, reaction, endTurn, plan, turnMenu, autoFill }`, what Combater's open window shows for that creature.
- `verdicts(combatantId)` (1.3.0): on its own turn, whether each action works from where the creature stands, or `null`. One entry per button (an item with several activations gets its best one):
  ```js
  {
    kind: "strike", itemId: "etZrAnC2RcwuYyni", slug: "dagger", altUsage: "thrown", // or kind "item" + itemId, or "action" + slug
    state: "yes",          // "no": can't be used now; "poor": legal, but Combater would not pick it
    reasons: ["Target is in range."],
    target: { id: "16UUBOJvGIrFlVo9", name: "Ogre" }, // the suggested enemy, or null
    averageDamage: 2.5, rangePenalty: 2,
  }
  ```
  It reads the whole battlefield (about 30 ms): call it after changes settle, not on every render.
- `plan(combatantId)` (1.3.0): the planned steps, `[{ instanceId, label, cost, target, status }]`, or `null` when this user may not plan for it. Since 3.12.0 a plan can be made ahead of the creature's turn, for the actions it will have then: `plan`, `planDetails`, `planTools`, `tactic`, `autoFill`, `addStep`, `moveStep`, `clearPlan` and the step tools that make a choice all work off its turn. Running or undoing a step waits for its turn: `runStep` then only asks for a missing target, area or destination.
- `planDetails(combatantId)` (1.3.0): a promise of what each step offers, `{ steps, cycle, why, setup }`. `steps[instanceId]` is `{ click, icon, tooltip, title, map, needsChoice, blocked, next, tools }`, each tool `{ id, icon, tooltip, text, needed, run, danger, disabled, choices }`, where `choices` (1.4.0) is `{ position, total, detail }` for a tool that steps through recommended spots (`position` 0: placed by hand) and `null` for the others; `cycle` is `{ position, total }`; `setup` lists the plan setup windows `{ id, label, tooltip, active }`. Reuses the plans already worked out (3.7.1), so `cycle` can lag until Auto-fill or another plan; the first ask plans the turn (about 80 ms): ask after changes settle.
- `runStep(combatantId, instanceId, event)` (1.3.0): what a click on the step does in Combater's bar. It asks on the canvas for a missing target, area or destination, runs the step, or undoes it once done. Combater's window stays closed.
- `stepTool(combatantId, instanceId, toolId, event)` (1.3.0): uses one of the step's `tools`. With `event.shiftKey`, a tool that has `choices` goes back instead of on (the area spots since 1.4.0).
- `moveStep(combatantId, instanceId, otherId)` (1.3.0): swaps two steps.
- `previewStep(combatantId, instanceId)` (1.3.0): shows the step's target, path, area or range on the canvas; call it without an id to clear.
- `planTools(combatantId)` (1.3.0): the planning buttons this user may use now, `{ autoFill, next, clear, undoClear, ownTurn }` (booleans), or `null`. `ownTurn` (3.12.0) is false while planning ahead of its turn. Follows the world's Auto-fill limits for players.
- `tactic(combatantId)` (1.4.0): the tactic Auto-fill plans by, `{ label, tooltip }` (`label` is one role, like "Boss"), or `null` when this user can't use Auto-fill or may not see it (players never see an NPC's). May read the battlefield (about 30 ms): ask after changes settle. `planSetup(combatantId, "tactic")` opens its window.
- `autoFill(combatantId, { cycle, full })` (1.3.0): fills the plan as the Auto-fill button does, keeping steps planned by hand; `full: true` plans the whole turn anew. `cycle: 1` or `-1` takes the next or previous plan instead.
- `clearPlan(combatantId)` and `undoClear(combatantId)` (1.3.0): removes the steps not done yet, and puts them back.
- `planSetup(combatantId, id)` (1.3.0): opens a window from `setup`, or Combater's own window (`"window"`).
- `addOptions(combatantId, button)` (1.3.0): a promise of what can be planned from a button, `[{ id, label, cost, rank, disabled, hint }]`: a spell's ranks and action costs, an item's activations. `button` is `{ kind, itemId, slug, altUsage, rank }` with the kinds of `verdicts`, or kind `"weapon"` with slug `"draw"`, `"sheathe"` or `"release"`.
- `addStep(combatantId, optionId)` (1.3.0): adds one to the end of the plan without running it. A move asks for its destination on the canvas.
- `controls(combatantId)` (1.3.0): `{ delay, ready }`, each `{ enabled, label, hint }`, or `null` off its turn.
- `control(combatantId, "delay" | "ready", event)` (1.3.0): runs it, with Combater's own dialogs.
- `waiting(combatantId)` (3.11.0): while the creature delays, `{ label, hint, rejoin }`: what it waits for ("Delaying", "Delaying · after Goblin") and `rejoin`, `{ label, hint }` for Jump in, or `null` when it can't jump in now (on the turn it already returns after, or with no GM connected). `null` while it isn't delaying.
- `rejoin(combatantId)` (3.11.0): a promise that runs Jump in: the delaying creature takes its turn when the current one ends. Resolves `false` when it can't now.
- `readied(combatantId)` (3.16.0): the readied action or prepared Aid a creature still holds, `{ label, strike, mapIndex, round, aid }`, or `null`. `strike` is the Strike's slug and `mapIndex` the multiple attack penalty step it keeps (0 to 2); `aid` is `{ allyUuid, allyName }` for Prepare to Aid, else `null`. For the creature's owner and the GM.
- `useReadied(combatantId, event)` (3.16.0): a promise that uses it as the creature's reaction, as *Use* in the panel does. Resolves `false` when it is still held afterwards (a roll window was closed, no GM connected).
- `clearReadied(combatantId)` (3.16.0): a promise that lets it go without spending the reaction.
- `prepareAid(combatantId, { allyUuid, allyName })` (3.16.0): a promise that leaves an Aid reaction waiting for that ally, as *Prepare to Aid* does. The action is the caller's to spend.
- `reactionPrompts()` (3.20.0): the reaction prompts of the turn under way that this user may see, the same as the cards in chat, oldest first. Empty when prompts are switched off, for the world or for this user. One entry per creature:
  ```js
  {
    messageId: "kX2b", combatantId: "NaZCuiE6RerBRgbH", tokenId: "16UUBOJvGIrFlVo9", name: "Valeros", img: "...",
    sentence: "Goblin Warrior moves out of reach.", // already without what this reader could not see
    state: "pending",  // or "used", "skipped", "expired"
    usedName: "",      // the reaction used
    asked: true,       // false: the GM sees that a player was asked
    canUse: true,
    options: [{
      reactionId: "a1B2", slug: "reactive-strike", name: "Reactive Strike",
      certain: true,   // false: "May apply", judged from its trigger text
      note: "", trigger: "", target: "Goblin Warrior", targetTokenId: "9sKd",
      strikes: [{ id: "strike-longsword", label: "Longsword", bonus: 15 }], // best first; empty when it is no Strike
    }],
  }
  ```
  Read it again when a chat message is created or changed, and on `turnStateChanged`.
- `useReactionPrompt(messageId, combatantId, reactionId, { strikeId, event })` (3.20.0): a promise that uses it as the card's *Use* does, spending the reaction. Resolves `false` when nothing came of it (a roll window was closed, the prompt is over).
- `skipReactionPrompt(messageId, combatantId)` (3.20.0): a promise that skips it as the card's *Skip* does.
- `intel(token)` (1.3.0): what this user has learned about a token's creature, `{ facts: [{ id, label, values }], note }`, or `null`. Never holds anything unrevealed.
- `showIntel(token)` (3.10.0): a promise that opens Combater's read-only Intel window on what this user has learned about a token's creature, the window the brain on the combat tracker opens. Resolves `false`, opening nothing, when nothing about it has been revealed to them (or under D&D 5e).
- `canEditIntel(actor)` (3.14.0): whether this user can open the Intel editor for that actor: the GM, for an NPC, with Intel switched on (never under D&D 5e). Synchronous and cheap enough for every render.
- `editIntel(actor)` (3.14.0): a promise that opens the GM's Intel editor for that actor, the window the GM's brain on the combat tracker opens. Pass a token's own actor for an unlinked token. Resolves `false`, opening nothing, when `canEditIntel` is false.
- `recallOffer(actorUuid, tokenUuid)` (1.3.0): whether this user can have Combater run Recall Knowledge with that actor about that token's creature, in or out of combat: `{ blocked, attempts, hint }`, or `null` when it is not offered (D&D 5e, Intel switched off, not an owner, not an NPC, a document that is not loaded). `blocked` is true after a failed check, and `hint` then says so. A critical failure does not block, so that nothing tells the player their information was false. Synchronous and cheap enough for every render.
- `recall(actorUuid, tokenUuid)` (1.3.0): a promise that runs it: Combater's question, one secret d20 against every skill, then the GM's ruling. Resolves `true` as soon as the roll is posted, without waiting for the ruling, whose notices follow and which fires `turnStateChanged` when it is done. Resolves `false` when nothing was rolled: the question was closed or is already open, the creature is blocked, no GM is connected, or the roll failed. **It spends no action**, and Combater does not count the roll's chat card either: call `spend` yourself.
- `Hooks.on("pf2e-combater.turnStateChanged", ...)`: something in the count may have changed; read `state` again.
