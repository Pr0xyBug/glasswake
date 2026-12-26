import type {
  Amphora,
  Beacon,
  BossState,
  BuoyBell,
  EnemyState,
  NpcState,
  Platform,
  SaltCurtain,
  WindUpdraft,
  ZoneId,
} from './types';
import { TUNING } from './tuning';

export function getZoneForZ(z: number): ZoneId {
  if (z > -55) return 1;
  if (z > -135) return 2;
  return 3;
}

export function createWorldPlatforms(): Platform[] {
  return [
    // ================= ZONE 1: THE DRY SLIPWAY (z: 4 -> -55) =================
    // Safe opening pier
    { id: 'z1_start_pier', zone: 1, minX: -9, maxX: 9, minY: -2, maxY: 0, minZ: -24, maxZ: 6, surface: 'timber', style: 'pier' },
    // Cracked salt basin safety floor under Zone 1
    { id: 'z1_salt_basin', zone: 1, minX: -24, maxX: 24, minY: -4.2, maxY: -2.4, minZ: -56, maxZ: 10, surface: 'salt', style: 'pier' },
    // Raised side dock (Tamsin's pier & Boiled-Dry Tin)
    { id: 'z1_west_dock', zone: 1, minX: -11, maxX: -3.5, minY: -1.5, maxY: 0.4, minZ: -46, maxZ: -23.5, surface: 'timber', style: 'pier' },
    // GW-G17: continuous center causeway connecting z1_start_pier (y=0) to z1_mid_span (y=0.4) across x=0
    { id: 'z1_mid_causeway', zone: 1, minX: -6.5, maxX: 6.5, minY: -1.8, maxY: 0.2, minZ: -29.2, maxZ: -23.4, surface: 'timber', style: 'step' },
    // GW-QA-R3-01 + GW-G17: continuous step from west dock & mid span (y=0.4) up toward beacon terrace (y=1.4); mantle limit is 0.55
    { id: 'z1_west_terrace_step', zone: 1, minX: -7.5, maxX: 6.5, minY: -1.5, maxY: 0.9, minZ: -47.6, maxZ: -41.4, surface: 'timber', style: 'step' },
    // Mid slipway bridge (teaches Jump + Surge + Snap-Vault off hanging buoy-bell)
    { id: 'z1_mid_span', zone: 1, minX: -6.5, maxX: 6.5, minY: -1.8, maxY: 0.4, minZ: -42, maxZ: -28.5, surface: 'timber', style: 'pier' },
    // Beacon #1 terrace (reachable in <90 s, guarded by Bell-Ringer lighting it)
    { id: 'z1_beacon_terrace', zone: 1, minX: -9, maxX: 9, minY: -1.5, maxY: 1.4, minZ: -56, maxZ: -45, surface: 'copper', style: 'arch' },

    // ================= ZONE 2: THE PRISM AQUEDUCT (z: -55 -> -135) =================
    // Lower copper sluice deck
    { id: 'z2_entry_deck', zone: 2, minX: -8, maxX: 8, minY: -1.0, maxY: 1.6, minZ: -74, maxZ: -55.2, surface: 'copper', style: 'aqueduct' },
    // GW-QA-R3-01: continue the raised entry deck past the salt-basin lip so x=-4 stays up through z=-80
    { id: 'z2_entry_forward_span', zone: 2, minX: -7.2, maxX: 4.5, minY: -1.0, maxY: 1.6, minZ: -82.0, maxZ: -72.8, surface: 'copper', style: 'aqueduct' },
    { id: 'z2_salt_basin', zone: 2, minX: -24, maxX: 24, minY: -4.2, maxY: -2.4, minZ: -76, maxZ: -55, surface: 'salt', style: 'pier' },
    // Salt-glass curtain bridge (dash through curtain with Surge!)
    { id: 'z2_curtain_bridge', zone: 2, minX: -5.5, maxX: 5.5, minY: 0.0, maxY: 2.4, minZ: -92, maxZ: -75.5, surface: 'glass', style: 'aqueduct' },
    // GW-QA-R4-01: intermediate terrace (top y=2.0) bridging z2_entry_forward_span (y=1.6) up onto
    // z2_curtain_bridge (y=2.4) — each 0.4 m step is within the 0.55 m ledge-mantle limit.
    { id: 'z2_entry_step_terrace', zone: 2, minX: -7.2, maxX: 4.5, minY: -1.0, maxY: 2.0, minZ: -84.0, maxZ: -80.0, surface: 'copper', style: 'step' },
    // GW-QA-R4-01: two 0.4 m step terraces bridging z2_curtain_bridge (y=2.4, z=-92) up onto z2_mid_arena (y=3.6, z=-94)
    { id: 'z2_curtain_exit_step1', zone: 2, minX: -7.2, maxX: 4.5, minY: 0.4, maxY: 2.8, minZ: -93.4, maxZ: -91.5, surface: 'copper', style: 'step' },
    { id: 'z2_curtain_exit_step2', zone: 2, minX: -7.2, maxX: 4.5, minY: 0.8, maxY: 3.2, minZ: -94.8, maxZ: -92.9, surface: 'copper', style: 'step' },
    // East elevated prism catwalk (Oren's Brass Tally)
    { id: 'z2_east_catwalk', zone: 2, minX: 4.0, maxX: 10.5, minY: 2.0, maxY: 4.2, minZ: -102, maxZ: -86, surface: 'copper', style: 'aqueduct' },
    // Mid aqueduct combat arena (Barnacle-Hulk + Kite-Drones)
    { id: 'z2_mid_arena', zone: 2, minX: -11, maxX: 11, minY: 1.2, maxY: 3.6, minZ: -116, maxZ: -94, surface: 'copper', style: 'aqueduct' },
    // High sluice approach (Prism Sentinel + Beacon #2 + Bell-Ringer wrench handoff)
    { id: 'z2_lock_approach', zone: 2, minX: -9, maxX: 9, minY: 2.0, maxY: 4.2, minZ: -136, maxZ: -119, surface: 'glass', style: 'aqueduct' },

    // ================= ZONE 3: THE TIDAL LOCK ROTUNDA (z: -135 -> -195) =================
    // Bridge into rotunda
    { id: 'z3_gate_bridge', zone: 3, minX: -5.5, maxX: 5.5, minY: 1.2, maxY: 3.4, minZ: -147, maxZ: -136, surface: 'copper', style: 'aqueduct' },
    // Sunken circular glass rotunda floor (approximated with generous main floor + flanking wings)
    { id: 'z3_rotunda_main', zone: 3, minX: -20, maxX: 20, minY: -0.5, maxY: 2.0, minZ: -186, maxZ: -146, surface: 'glass', style: 'rotunda' },
    // Elevated perimeter ledges for vertical Snap-Vault lines
    { id: 'z3_west_ledge', zone: 3, minX: -22, maxX: -15, minY: 2.0, maxY: 4.6, minZ: -175, maxZ: -157, surface: 'copper', style: 'arch' },
    { id: 'z3_east_ledge', zone: 3, minX: 15, maxX: 22, minY: 2.0, maxY: 4.6, minZ: -175, maxZ: -157, surface: 'copper', style: 'arch' },
  ];
}

export function createSaltCurtains(): SaltCurtain[] {
  return [
    { id: 'curtain_z1_exit', zone: 1, x: 0, y: 3.4, z: -55.2, width: 8.5, height: 4.2, depth: 0.5, shattered: false },
    { id: 'curtain_z2_bridge', zone: 2, x: 0, y: 4.4, z: -83.5, width: 9.0, height: 4.2, depth: 0.5, shattered: false },
    { id: 'curtain_z2_lock', zone: 2, x: 0, y: 6.2, z: -120.0, width: 9.5, height: 4.2, depth: 0.5, shattered: false },
  ];
}

export function createWindUpdrafts(): WindUpdraft[] {
  return [
    { id: 'updraft_z2_east', zone: 2, x: 7.0, y: 2.0, z: -85.0, radius: 2.8, height: 7.5, liftAccel: 46.0 },
    { id: 'updraft_z2_gap', zone: 2, x: 0.0, y: 1.5, z: -117.5, radius: 3.2, height: 7.5, liftAccel: 48.0 },
    { id: 'updraft_z3_west', zone: 3, x: -13.5, y: 2.0, z: -166.0, radius: 2.6, height: 7.0, liftAccel: 44.0 },
    { id: 'updraft_z3_east', zone: 3, x: 13.5, y: 2.0, z: -166.0, radius: 2.6, height: 7.0, liftAccel: 44.0 },
  ];
}

export function createBuoyBells(): BuoyBell[] {
  return [
    // Zone 1: hanging bells for wordless Snap-Vault practice
    { id: 'bell_z1_1', zone: 1, pivotX: 0, pivotY: 7.2, pivotZ: -26.2, ropeLength: 4.2, angle: 0.12, angVel: 0, ringCooldown: 0, ringFlash: 0, hasLantern: true },
    { id: 'bell_z1_2', zone: 1, pivotX: 0, pivotY: 7.8, pivotZ: -43.5, ropeLength: 4.2, angle: -0.1, angVel: 0, ringCooldown: 0, ringFlash: 0, hasLantern: true },
    // Zone 2: aerial highway over the aqueduct
    { id: 'bell_z2_1', zone: 2, pivotX: -3.2, pivotY: 9.2, pivotZ: -74.8, ropeLength: 4.0, angle: 0.15, angVel: 0, ringCooldown: 0, ringFlash: 0, hasLantern: true },
    { id: 'bell_z2_2', zone: 2, pivotX: 3.2, pivotY: 9.6, pivotZ: -93.0, ropeLength: 4.0, angle: -0.14, angVel: 0, ringCooldown: 0, ringFlash: 0, hasLantern: true },
    { id: 'bell_z2_3', zone: 2, pivotX: 0.0, pivotY: 10.6, pivotZ: -105.0, ropeLength: 4.2, angle: 0.08, angVel: 0, ringCooldown: 0, ringFlash: 0, hasLantern: false },
    { id: 'bell_z2_4', zone: 2, pivotX: 0.0, pivotY: 10.8, pivotZ: -117.5, ropeLength: 4.0, angle: -0.12, angVel: 0, ringCooldown: 0, ringFlash: 0, hasLantern: true },
    // Zone 3: flanking bells in the rotunda
    { id: 'bell_z3_1', zone: 3, pivotX: -9.5, pivotY: 10.0, pivotZ: -158.0, ropeLength: 4.4, angle: 0.1, angVel: 0, ringCooldown: 0, ringFlash: 0, hasLantern: true },
    { id: 'bell_z3_2', zone: 3, pivotX: 9.5, pivotY: 10.0, pivotZ: -158.0, ropeLength: 4.4, angle: -0.1, angVel: 0, ringCooldown: 0, ringFlash: 0, hasLantern: true },
  ];
}

export function createAmphorae(): Amphora[] {
  return [
    { id: 'amp_1', zone: 1, x: -3.8, y: 0, z: -8.5, broken: false },
    { id: 'amp_2', zone: 1, x: -4.5, y: 0, z: -9.4, broken: false },
    { id: 'amp_3', zone: 1, x: 4.4, y: 0, z: -13.0, broken: false },
    { id: 'amp_4', zone: 1, x: 3.6, y: 0.4, z: -33.5, broken: false },
    { id: 'amp_5', zone: 1, x: -5.2, y: 1.4, z: -48.0, broken: false },
    { id: 'amp_6', zone: 2, x: -5.5, y: 1.8, z: -63.0, broken: false },
    { id: 'amp_7', zone: 2, x: 5.5, y: 1.8, z: -64.0, broken: false },
    { id: 'amp_8', zone: 2, x: -8.0, y: 3.6, z: -101.0, broken: false },
    { id: 'amp_9', zone: 2, x: 8.0, y: 3.6, z: -108.0, broken: false },
    { id: 'amp_10', zone: 3, x: -12.0, y: 2.0, z: -152.0, broken: false },
    { id: 'amp_11', zone: 3, x: 12.0, y: 2.0, z: -152.0, broken: false },
  ];
}

export function createBeacons(): Beacon[] {
  return [
    { id: 'beacon_start', zone: 1, name: 'Slipway Bollard', x: 0, y: 0, z: 1.5, lit: true },
    { id: 'beacon_z1', zone: 1, name: 'Dry Slipway Beacon', x: 0, y: 1.4, z: -50.5, lit: false },
    { id: 'beacon_z2', zone: 2, name: 'Aqueduct Sluice Beacon', x: 0, y: 4.2, z: -128.5, lit: false },
  ];
}

export function createNpcs(): NpcState[] {
  return [
    {
      id: 'npc_tamsin',
      kind: 'tamsin',
      name: 'Tamsin',
      zone: 1,
      x: -5.6,
      y: 0,
      z: -11.5,
      facingYaw: Math.PI * 0.35,
      interactRadius: 4.2,
      acted: false,
    },
    {
      id: 'npc_bell_ringer_z1',
      kind: 'bell_ringer',
      name: 'The Bell-Ringer',
      zone: 1,
      x: 2.8,
      y: 1.4,
      z: -50.2,
      facingYaw: -Math.PI * 0.25,
      interactRadius: 3.6,
      acted: false,
    },
    {
      id: 'npc_oren_buoy',
      kind: 'recording_buoy',
      name: 'Oren’s Recording Buoy',
      zone: 2,
      x: -6.2,
      y: 1.8,
      z: -68.5,
      facingYaw: Math.PI * 0.25,
      interactRadius: 4.0,
      acted: false,
    },
    {
      id: 'npc_bell_ringer_z2',
      kind: 'bell_ringer',
      name: 'The Bell-Ringer',
      zone: 2,
      x: -2.6,
      y: 4.2,
      z: -132.5,
      facingYaw: Math.PI * 0.15,
      interactRadius: 4.0,
      acted: false,
    },
  ];
}

export function createEnemies(): EnemyState[] {
  return [
    // Zone 1 warm-up Kite-Drone above the mid-span (teaches Snap-Vault cleanly!)
    {
      id: 'enemy_z1_kite',
      kind: 'kite_drone',
      zone: 1,
      x: 0,
      y: 3.4,
      z: -35.5,
      vx: 0,
      vy: 0,
      vz: 0,
      homeX: 0,
      homeY: 3.4,
      homeZ: -35.5,
      yaw: 0,
      hp: 42,
      maxHp: 42,
      radius: 0.9,
      height: 1.3,
      alive: true,
      aiState: 'idle',
      aiTimer: 0.6,
      attackKind: 'dive',
      telegraph: 'none',
      staggerTimer: 0,
      hitFlash: 0,
      attackHitDone: false,
    },
    // Zone 2 entry Barnacle-Hulk
    {
      id: 'enemy_z2_hulk_1',
      kind: 'barnacle_hulk',
      zone: 2,
      x: 0,
      y: 1.8,
      z: -66.5,
      vx: 0,
      vy: 0,
      vz: 0,
      homeX: 0,
      homeY: 1.8,
      homeZ: -66.5,
      yaw: 0,
      hp: 96,
      maxHp: 96,
      radius: 1.15,
      height: 2.3,
      alive: true,
      aiState: 'idle',
      aiTimer: 0.5,
      attackKind: 'sweep',
      telegraph: 'none',
      staggerTimer: 0,
      hitFlash: 0,
      attackHitDone: false,
    },
    // Zone 2 aerial Kite-Drones
    {
      id: 'enemy_z2_kite_1',
      kind: 'kite_drone',
      zone: 2,
      x: -4.2,
      y: 6.4,
      z: -102.0,
      vx: 0,
      vy: 0,
      vz: 0,
      homeX: -4.2,
      homeY: 6.4,
      homeZ: -102.0,
      yaw: 0,
      hp: 48,
      maxHp: 48,
      radius: 0.9,
      height: 1.3,
      alive: true,
      aiState: 'idle',
      aiTimer: 0.4,
      attackKind: 'dive',
      telegraph: 'none',
      staggerTimer: 0,
      hitFlash: 0,
      attackHitDone: false,
    },
    {
      id: 'enemy_z2_kite_2',
      kind: 'kite_drone',
      zone: 2,
      x: 4.5,
      y: 6.8,
      z: -108.0,
      vx: 0,
      vy: 0,
      vz: 0,
      homeX: 4.5,
      homeY: 6.8,
      homeZ: -108.0,
      yaw: 0,
      hp: 48,
      maxHp: 48,
      radius: 0.9,
      height: 1.3,
      alive: true,
      aiState: 'idle',
      aiTimer: 0.8,
      attackKind: 'dive',
      telegraph: 'none',
      staggerTimer: 0,
      hitFlash: 0,
      attackHitDone: false,
    },
    // Zone 2 mid-arena Barnacle-Hulk
    {
      id: 'enemy_z2_hulk_2',
      kind: 'barnacle_hulk',
      zone: 2,
      x: 0.5,
      y: 3.6,
      z: -106.0,
      vx: 0,
      vy: 0,
      vz: 0,
      homeX: 0.5,
      homeY: 3.6,
      homeZ: -106.0,
      yaw: 0,
      hp: 108,
      maxHp: 108,
      radius: 1.15,
      height: 2.3,
      alive: true,
      aiState: 'idle',
      aiTimer: 0.6,
      attackKind: 'sweep',
      telegraph: 'none',
      staggerTimer: 0,
      hitFlash: 0,
      attackHitDone: false,
    },
    // Zone 2 Prism Sentinel (defeating unlocks Tamsin's flag-driven dialogue!)
    {
      id: 'enemy_z2_sentinel',
      kind: 'prism_sentinel',
      zone: 2,
      x: 0,
      y: 4.2,
      z: -124.5,
      vx: 0,
      vy: 0,
      vz: 0,
      homeX: 0,
      homeY: 4.2,
      homeZ: -124.5,
      yaw: 0,
      hp: 120,
      maxHp: 120,
      radius: 1.05,
      height: 2.6,
      alive: true,
      aiState: 'idle',
      aiTimer: 0.6,
      attackKind: 'bolt',
      telegraph: 'none',
      staggerTimer: 0,
      hitFlash: 0,
      attackHitDone: false,
    },
  ];
}

export function createBoss(): BossState {
  const bx = 0;
  const by = 2.0;
  const bz = -168.0;
  return {
    id: 'boss_vesper_ix',
    name: 'THE LOCKKEEPER, VESPER-IX',
    active: false,
    defeated: false,
    x: bx,
    y: by,
    z: bz,
    yaw: 0,
    hp: TUNING.BOSS_MAX_HP,
    maxHp: TUNING.BOSS_MAX_HP,
    phase: 1,
    aiState: 'dormant',
    aiTimer: 0,
    attackKind: 'sweep',
    telegraph: 'none',
    staggerTimer: 0,
    hitFlash: 0,
    attackHitDone: false,
    chainAngle: 0,
    chainSpeed: 1.1,
    ballastNodes: [
      { id: 'ballast_0', x: bx + 6, y: by + 3.2, z: bz, radius: 1.1, ringFlash: 0 },
      { id: 'ballast_1', x: bx + 9.5, y: by + 4.2, z: bz, radius: 1.1, ringFlash: 0 },
      { id: 'ballast_2', x: bx + 13.0, y: by + 3.4, z: bz, radius: 1.25, ringFlash: 0 },
    ],
    sluicePinsBroken: 0,
  };
}

export function getBellWorldPos(b: BuoyBell): { x: number; y: number; z: number } {
  return {
    x: b.pivotX + Math.sin(b.angle) * b.ropeLength,
    y: b.pivotY - Math.cos(b.angle) * b.ropeLength,
    z: b.pivotZ,
  };
}
