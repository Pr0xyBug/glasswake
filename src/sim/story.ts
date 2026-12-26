import type { LoreItem, StoryFlags } from './types';

export function createLoreItems(): LoreItem[] {
  // Every item description is strictly <= 40 words, dry & grounded human voice.
  return [
    {
      id: 'harbor_tide_key',
      name: 'Harbor Tide-Key',
      zone: 1,
      x: 4.2,
      y: 0.7,
      z: -16.5,
      description: 'Stamped for the lower slipway. The salt ate the tooth off the back edge, so it only turns one way now — open.',
      collected: false,
    },
    {
      id: 'boiled_dry_tin',
      name: 'Boiled-Dry Tin',
      zone: 1,
      x: -5.4,
      y: 1.5,
      z: -36.0,
      description: 'Oren’s ration tin, scratched with chalk tallies beside the bolted 0.00 m gauge. Thirty winters of holding back a tide nobody stayed to see.',
      collected: false,
    },
    {
      id: 'orens_brass_tally',
      name: 'Oren’s Brass Tally',
      zone: 2,
      x: 6.0,
      y: 4.8,
      z: -94.0,
      description: 'A hydrographer’s shift tag. On the back, in hurried burin marks: "Harbor evacuated to Ridgeway. Do not open before spring." Dated twenty-two years ago.',
      collected: false,
    },
    {
      id: 'last_release_key',
      name: 'Counterweight Wrench',
      zone: 2,
      x: -2.2,
      y: 4.9,
      z: -131.5,
      description: 'Heavy brass spanner handed over by the Bell-Ringer. Its cracked lens broke Oren’s lock directive, leaving it the only automaton that still opens the sluice-pins.',
      collected: false,
    },
  ];
}

export function getTamsinDialogue(flags: StoryFlags): string[] {
  if (flags.seaReturned) {
    return [
      'Hear that? Salt water hitting dry chalk.',
      'Guess I owe the gulls an apology. Keep your boots dry, courier.',
    ];
  }
  if (flags.zone2SentinelDefeated) {
    return [
      'Heard that from down here. Either the gears finally gave out, or you’ve got worse manners than the gulls.',
      'The town below packed up twenty years back. Whatever Oren’s lock is guarding, it’s empty.',
    ];
  }
  if (flags.talkedTamsinOnce) {
    return [
      'Still here? Ring the hanging bells if you need air — brass holds better than salt-glass.',
    ];
  }
  return [
    'You’re late. The sea left thirty years ago and didn’t leave a forwarding address.',
    'Bell-Ringer up the pier lit your first Beacon. Try not to break the aqueduct on your way to the Lock.',
  ];
}

export function getRecordingBuoyDialogue(): string[] {
  return [
    '[Crackle of brass wire] "Day 1,094. Gauge bolted at 0.00 m. Vesper-IX holds the sluice-pins."',
    '"If the town lamps are dark, it only means the fog is thick. Keep the sea out."',
  ];
}
