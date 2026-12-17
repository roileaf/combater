// Confirmed audit false positives: "<slug>": "<flag id>: <why it is fine>". auditItems drops the
// listed slug+flag pair; any other flag on the same slug still counts. A slug may list an array.
export const AUDIT_ALLOW = {
  "reload": "reload-missing: commander tactic; the squadmates reload, not the commander",
  "alley-oop": "reload-missing: commander tactic about tossing a consumable; mentions reloading only as an example of what a squadmate may do",
  "ready-aim-fire": [
    "reload-missing: commander tactic; the squadmates reload as a free action, not the commander",
    "ranged-read-as-melee: the squadmates make the ranged Strikes; the commander makes no Strike of their own",
  ],
  "bullet-and-a-broadside": "reload-missing: the reload is only in the two-action version; Combater reads the one-action Launch + Strike version",
  "seize-an-advantage": "reload-missing: 'make a ranged Strike or Interact to Reload' is an either/or; read as the Strike",
  "corpse-crenellation": "ranged-read-as-melee: squadmates choose a melee or ranged Strike; neither is the commander's",
  "restorative-strike": "self-read-as-other: heals the caster with the spell and Strikes a foe; the target read is the Strike's (the self-heal half is also unmodeled)",
};
