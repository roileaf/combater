# Combater scripting API

For macros and other modules. It lets a script ask Combater for plans, put one in the plan, run it one step at a time, and undo. The planner still makes every decision; a script only triggers it and reads what happened.

```js
const api = game.modules.get("pf2e-combater").api;
api.apiVersion; // "1.1.0"
```

**Experimental.** This is the first version. Check `apiVersion` before relying on it: a breaking change raises the first number and is noted in the changelog.

## How it works

- The API drives the Combater panel. A call opens the panel on the creature you name (selecting its token if another one is selected) and does what the matching button does, without the pickers and roll dialogs. The GM sees every step in the panel as it runs.
- **GM only** in this version. Every call throws for a player.
- Every value returned is plain JSON: ids, numbers and strings. Look documents up yourself (`canvas.tokens.get(id)`, `game.messages.get(id)`).
- `combatantId` is optional everywhere. Without it, the creature whose turn it is.
- Calls that change something (`setDraft`, `runNextStep`, `undoLastStep`, `endTurn`) run one at a time, in the order called.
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

Reverts the last step that is done, as the panel's undo does: the token moves back, spent resources and tracked chat cards are restored where Combater can.

```js
{ status: "reverted", instanceId: "ktch3lX32QNCvukq", warnings: ["Ogre Hook may have applied effects to Hobgoblin Soldier — undo them manually."], remainingActions: 2 }
```

`status` is `reverted`, `failed` or `no-executed-step`. `warnings` lists what has to be undone by hand.

### `endTurn({ combatantId })`

Since 1.1.0. Ends the turn, as the panel's End turn button does. Only for the creature whose turn it is.

```js
{ status: "ended", combatantId: "HWjkFRBVCG7PoH17", round: 1, nextCombatantId: "FmzVLX9FXGP83LZL" }
```

`status` is `ended`, `not-current` (it is another creature's turn; nothing happened) or `failed` (`reason` says why). `nextCombatantId` is the creature whose turn it is after the call.

## Hook

### `pf2e-combater.stepExecuted` `(combatantId, step, result)`

Fires on the client that ran the step, for every step that finishes as `done` or `failed`, whether a script or a click in the panel ran it. `step` has the shape of a `getDraft` step, `result` the shape of a `runNextStep` result without `remainingActions`.

```js
Hooks.on("pf2e-combater.stepExecuted", (combatantId, step, result) => {
  console.log(step.label, result.status, result.rolls.map((roll) => `${roll.type} ${roll.total} ${roll.outcome ?? ""}`));
});
```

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

- **1.1.0** — `endTurn`; `rolls` on `runNextStep` results and the `stepExecuted` hook; `rollDamage` option.
- **1.0.0** — `suggestPlans`, `setDraft`, `getDraft`, `runNextStep`, `undoLastStep`, `stepExecuted`.
