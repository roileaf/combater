export const INVENTOR_ACTIONS = [
  {
    slug: 'overdrive',
    role: 'setup',
    activityProfile: {
      includes: ['setup'],
      damageBuff: true,
    },
    targetingProfile: {
      self: true,
    },
    setupFor: ['strike', 'damage'],
    executable: 'open-item',
    confidence: 'high',
  },
  {
    slug: 'explode',
    role: 'area-damage',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['damage'],
      area: true,
    },
    targetingProfile: {
      enemy: true,
      type: 'emanation',
    },
  },
  {
    slug: 'unstable-function',
    role: 'damage',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['damage'],
    },
    targetingProfile: {
      enemy: true,
    },
  },
  {
    slug: 'searing-restoration',
    role: 'healing',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['healing'],
      unstable: true,
    },
    // "You or a living creature adjacent to you" (AoN Feats ID=3054).
    targetingProfile: {
      ally: true,
      self: true,
      reach: true,
      maxRange: 5,
    },
  },
  {
    // "An ally within your reach and one of that ally's weapons" (AoN Feats ID=3071): on a success the ally's
    // Strikes with that weapon gain your offensive boost for 1 minute. The ally Strikes, not you.
    slug: 'helpful-tinkering',
    role: 'buff',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['buff'],
      ally: true,
      damageBuff: true,
    },
    targetingProfile: {
      ally: true,
      self: false,
      reach: true,
    },
    setupFor: ['strike', 'damage'],
  },
  {
    // Free action, trigger "Your turn begins" (AoN Feats ID=3060): you become quickened this turn. The extra action
    // depends on the innovation: weapon, Strike or Reload; armor, Step or Stride; construct, Command.
    slug: 'clockwork-celerity',
    role: 'buff',
    executable: 'open-item',
    confidence: 'high',
    activityProfile: {
      includes: ['buff'],
      grantsQuickened: true,
      extraAction: true,
      turnStart: true,
      unstable: true,
      quickenedAllowedBySubclass: {
        'weapon-innovation': ['strike', 'reload'],
        'armor-innovation': ['step', 'stride'],
        'construct-innovation': ['command'],
      },
      quickenedAllowed: ['strike', 'reload', 'step', 'stride', 'command'],
    },
    targetingProfile: {
      self: true,
    },
  },
];
