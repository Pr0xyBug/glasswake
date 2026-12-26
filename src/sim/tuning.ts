export const FIXED_DT = 1 / 120;
export const FRAME60 = 1 / 60;

export const TUNING = {
  // Movement (exact numbers from concept-pitch.md)
  RUN_SPEED: 11.0, // m/s
  ACCEL_FRAMES_60: 2, // <= 2 frames (60 Hz) to top speed & 180 deg reversal
  PLAYER_RADIUS: 0.48,
  PLAYER_HEIGHT: 1.75,

  // Jump & Air feel
  JUMP_SPEED: 12.2,
  AIR_JUMP_SPEED: 11.4,
  GRAVITY: 32.0,
  APEX_VEL_THRESHOLD: 2.2,
  APEX_GRAVITY_MULT: 0.5,
  FALL_GRAVITY_MULT: 1.45,
  JUMP_CUT_MULT: 0.48,
  COYOTE_TIME: 5 * FRAME60, // 83.3 ms
  JUMP_BUFFER: 5 * FRAME60, // 83.3 ms
  LEDGE_MANTLE_MAX: 0.55, // m

  // Surge (Burst Dash)
  SURGE_SPEED: 37.0, // 3.3636x RUN_SPEED
  SURGE_DURATION: 0.19, // s
  SURGE_COOLDOWN: 0.55, // s

  // Blade Combo
  ATTACK_DURATION: 0.18,
  ATTACK_COOLDOWN: 0.22,
  COMBO_RESET: 0.72,
  ATTACK_RANGE: 2.85,
  ATTACK_ARC_COS: -0.15,
  ATTACK_DAMAGE: [18, 22, 32] as readonly number[],

  // Snap-Vault (3D Aerial Chain Verb)
  SNAP_VAULT_UP: 14.5, // m/s upward launch
  SNAP_VAULT_FWD: 9.5, // m/s forward momentum
  SNAP_VAULT_RANGE: 5.2, // generous 3D magnetism cone
  SNAP_VAULT_DAMAGE: 24,
  SNAP_VAULT_DURATION: 0.22,

  // Perfect Deflect (Parry)
  DEFLECT_WINDOW: 9 * FRAME60, // 150 ms
  DEFLECT_COOLDOWN: 0.38,
  DEFLECT_RESONANCE_GAIN: 2,
  STAGGER_DURATION: 2.6,
  STAGGER_DAMAGE_MULT: 2.0,

  // Mend (Heal)
  MEND_HOLD: 0.95, // s
  MEND_COST: 3, // Resonance pips
  MAX_RESONANCE: 9,
  MAX_HP: 5,

  // Invulnerability & Death->Retry
  HURT_INVULN: 0.95,
  DEATH_RETRY_TIME: 1.05, // <= 1.2 s reform at nearest lit Beacon

  // Telegraphs
  TELEGRAPH_MIN: 0.55, // >= 0.55 s readable wind-up

  // Hit-Stop & Shake Ladder (exact ms from concept-pitch.md)
  HIT_STOP: {
    clank: 0.035,
    snap_vault: 0.080,
    blade_hit: 0.090,
    deflect: 0.110,
    kill: 0.115,
    hurt: 0.100,
    boss_phase: 0.260,
    boss_defeat: 0.420,
  },
  SHAKE: {
    clank: 0.12,
    snap_vault: 0.24,
    blade_hit: 0.22,
    deflect: 0.38,
    kill: 0.42,
    hurt: 0.45,
    boss_phase: 0.65,
    boss_defeat: 0.95,
  },

  // Boss Vesper-IX
  BOSS_MAX_HP: 540,
  BOSS_PHASE2_RATIO: 0.65,
  BOSS_PHASE3_RATIO: 0.30,
  BOSS_WAKE_Z: -146,
} as const;

export const ZONE_TITLES: Record<1 | 2 | 3, { title: string; subtitle: string }> = {
  1: { title: 'THE DRY SLIPWAY', subtitle: 'Lower Meridian Basin · 0.00 m' },
  2: { title: 'THE PRISM AQUEDUCT', subtitle: 'Oxidized Sluice Conduits' },
  3: { title: 'THE TIDAL LOCK', subtitle: 'Rotunda of Vesper-IX' },
};
