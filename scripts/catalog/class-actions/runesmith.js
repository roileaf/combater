export const RUNESMITH_ACTIONS = [
  {
    slug: 'trace-rune',
    role: 'setup',
    activityProfile: {
      includes: ['setup'],
      targetMark: 'traced-rune',
    },
    targetingProfile: {
      enemy: true,
      // "You apply one rune to an adjacent target"; the 30-ft Trace costs 2 actions.
      maxRange: 5,
    },
    setupFor: ['invoke-rune', 'damage', 'control'],
    executable: 'open-item',
    confidence: 'high',
  },
  {
    slug: 'invoke-rune',
    role: 'damage',
    activityProfile: {
      includes: ['damage'],
      invokesRune: true,
      // Invoke Rune needs a rune on the target: Trace Rune earlier in the plan, or one already there.
      requiresTargetCondition: 'traced-rune',
    },
    targetingProfile: {
      enemy: true,
      // "up to two of your runes within 30 feet"
      maxRange: 30,
    },
    executable: 'open-item',
    confidence: 'high',
  },
  {
    slug: 'etched-rune',
    role: 'setup',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['setup'],
    },
    targetingProfile: {
      enemy: true,
    },
  },
];
