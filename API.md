# Combater scripting API

For macros and other modules. It lets a script ask Combater for plans, put one in the plan, run it one step at a time, and undo. The planner still makes every decision; a script only triggers it and reads what happened.

```js
const api = game.modules.get("pf2e-combater").api;
api.apiVersion; // "1.0.0"
```

**Experimental.** This is the first version. Check `apiVersion` before relying on it: a breaking change raises the first number and is noted in the changelog.

## How it works

- The API drives the Combater panel. A call opens the panel on the creature you name (selecting its token if another one is selected) and does what the matching button does, without the pickers and roll dialogs. The GM sees every step in the panel as it runs.
- **GM only** in this version. Every call throws for a player.
- Every value returned is plain JSON: ids, numbers and strings. Look documents up yourself (`canvas.tokens.get(id)`, `game.messages.get(id)`).
- `combatantId` is optional everywhere. Without it, the creature whose turn it is.
- Calls that change something (`setDraft`, `runNextStep`, `undoLastStep`) run one at a time, in the order called.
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

### `runNextStep({ combatantId, choices, requestId, skipDialogs = true })`

Runs the first step that is not done. A failed step is tried again.

```js
{ status: "done", instanceId: "ktch3lX32QNCvukq", chatMessageIds: ["0H3eK5Eidpu8eHkV"], remainingActions: 1 }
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
- `chatMessageIds` are the chat cards the step posted while it ran (the attack roll, a spell card). Read the degree of success from `game.messages.get(id).flags.pf2e.context.outcome`. Damage is not rolled for you.
- `requestId`: a repeated call with the same id returns the first call's result and does not run a second step. Use one id per intended step when a call might be retried.
- `skipDialogs: false` lets the system's roll dialog open and waits for it.

### `undoLastStep({ combatantId })`

Reverts the last step that is done, as the panel's undo does: the token moves back, spent resources and tracked chat cards are restored where Combater can.

```js
{ status: "reverted", instanceId: "ktch3lX32QNCvukq", warnings: ["Ogre Hook may have applied effects to Hobgoblin Soldier — undo them manually."], remainingActions: 2 }
```

`status` is `reverted`, `failed` or `no-executed-step`. `warnings` lists what has to be undone by hand.

## Hook

### `pf2e-combater.stepExecuted` `(combatantId, step, result)`

Fires on the client that ran the step, for every step that finishes as `done` or `failed`, whether a script or a click in the panel ran it. `step` has the shape of a `getDraft` step, `result` the shape of a `runNextStep` result without `remainingActions`.

```js
Hooks.on("pf2e-combater.stepExecuted", (combatantId, step, result) => {
  const cards = result.chatMessageIds.map((id) => game.messages.get(id));
  console.log(step.label, result.status, cards.map((card) => card?.flags?.pf2e?.context?.outcome));
});
```

## Example: run an NPC's turn

```js
const api = game.modules.get("pf2e-combater").api;
const [plan] = await api.suggestPlans({ count: 1 });
if (plan) {
  await api.setDraft({ planId: plan.planId });
  for (;;) {
    const result = await api.runNextStep();
    if (result.status !== "done") {
      if (result.status !== "no-pending-step") ui.notifications.info(`Stopped: ${result.status} ${result.reason ?? ""}`);
      break;
    }
  }
}
```

## Not in this version

A context snapshot, a player-safe view, ending the turn from a script, writing hand-built steps, and hooks for plans, undo and turn end.
