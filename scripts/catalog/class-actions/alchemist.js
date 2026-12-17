export const ALCHEMIST_ACTIONS = [
  {
    slug: 'quick-alchemy',
    role: 'setup',
    activityProfile: {
      includes: ['setup'],
      createsConsumable: true,
      // The item it makes doesn't exist until it's made, so Auto-fill can't plan the throw or
      // drink that pays for it: alone it's a wasted action. Browse keeps it for the player.
      combatUse: 'browse-only',
    },
    targetingProfile: {
      self: true,
    },
    setupFor: ['damage', 'healing', 'debuff', 'control'],
    executable: 'open-item',
    confidence: 'high',
  },
  {
    slug: 'quick-bomber',
    role: 'damage',
    activityProfile: {
      includes: ['strike'],
      includesStrike: true,
      bomb: true,
      ranged: true,
      // 1 action, no frequency (Player Core 2): throw a bomb with each action you spend on it.
      repeatsLikeStrike: true,
    },
    targetingProfile: {
      enemy: true,
      // A bomb's range increment; the carried bomb's own range replaces it (withBombBackingStrike).
      maxRange: 20,
    },
    executable: 'open-item',
    confidence: 'high',
  },
];
