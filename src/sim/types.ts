export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type ZoneId = 1 | 2 | 3;

export type SurfaceType = 'timber' | 'salt' | 'copper' | 'glass';

export interface Platform {
  id: string;
  zone: ZoneId;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  surface: SurfaceType;
  style?: 'pier' | 'arch' | 'aqueduct' | 'rotunda' | 'pillar' | 'step';
}

export interface SaltCurtain {
  id: string;
  zone: ZoneId;
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  shattered: boolean;
}

export interface WindUpdraft {
  id: string;
  zone: ZoneId;
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
  liftAccel: number;
}

export interface BuoyBell {
  id: string;
  zone: ZoneId;
  pivotX: number;
  pivotY: number;
  pivotZ: number;
  ropeLength: number;
  angle: number;
  angVel: number;
  ringCooldown: number;
  ringFlash: number;
  hasLantern: boolean;
}

export interface Amphora {
  id: string;
  zone: ZoneId;
  x: number;
  y: number;
  z: number;
  broken: boolean;
}

export interface Beacon {
  id: string;
  zone: ZoneId;
  name: string;
  x: number;
  y: number;
  z: number;
  lit: boolean;
}

export interface LoreItem {
  id: string;
  name: string;
  zone: ZoneId;
  x: number;
  y: number;
  z: number;
  description: string; // <= 40 words
  collected: boolean;
}

export type NpcKind = 'tamsin' | 'bell_ringer' | 'recording_buoy';

export interface NpcState {
  id: string;
  kind: NpcKind;
  name: string;
  zone: ZoneId;
  x: number;
  y: number;
  z: number;
  facingYaw: number;
  interactRadius: number;
  acted: boolean;
}

export type TelegraphKind = 'none' | 'gold' | 'red';

export type EnemyKind = 'barnacle_hulk' | 'kite_drone' | 'prism_sentinel';

export interface EnemyState {
  id: string;
  kind: EnemyKind;
  zone: ZoneId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  homeX: number;
  homeY: number;
  homeZ: number;
  yaw: number;
  hp: number;
  maxHp: number;
  radius: number;
  height: number;
  alive: boolean;
  aiState: 'idle' | 'chase' | 'windup' | 'attack' | 'recover' | 'stagger';
  aiTimer: number;
  attackKind: 'sweep' | 'slam' | 'dive' | 'bolt' | 'beam';
  telegraph: TelegraphKind;
  staggerTimer: number;
  hitFlash: number;
  attackHitDone: boolean;
  diveTargetX?: number;
  diveTargetY?: number;
  diveTargetZ?: number;
}

export interface BallastNode {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  ringFlash: number;
}

export interface BossState {
  id: string;
  name: string;
  active: boolean;
  defeated: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  phase: 1 | 2 | 3;
  aiState: 'dormant' | 'wake' | 'idle' | 'windup' | 'attack' | 'recover' | 'stagger' | 'phase_break' | 'defeated';
  aiTimer: number;
  attackKind: 'sweep' | 'gold_flail' | 'red_shockwave' | 'overhead_slam';
  telegraph: TelegraphKind;
  staggerTimer: number;
  hitFlash: number;
  attackHitDone: boolean;
  chainAngle: number;
  chainSpeed: number;
  ballastNodes: BallastNode[];
  sluicePinsBroken: number; // 0..3
}

export interface Projectile {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  telegraph: TelegraphKind;
  fromPlayer: boolean;
  life: number;
  damage: number;
}

export interface InputState {
  moveX: number; // camera-relative right (-1..1)
  moveZ: number; // camera-relative forward (-1..1)
  cameraYaw: number; // radians
  jumpHeld: boolean;
  jumpPressed: boolean;
  surgePressed: boolean;
  attackPressed: boolean;
  deflectPressed: boolean;
  mendHeld: boolean;
  interactPressed: boolean;
}

export interface PlayerState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  hp: number;
  maxHp: number;
  resonance: number;
  maxResonance: number;
  grounded: boolean;
  surface: SurfaceType;
  coyoteTimer: number;
  jumpBufferTimer: number;
  airJumpAvailable: boolean;

  // Surge (burst dash)
  surgeTimer: number;
  surgeCooldown: number;
  surgeAvailable: boolean;
  surgeDirX: number;
  surgeDirZ: number;

  // Attack / Combo / Snap-Vault
  attackTimer: number;
  attackCooldown: number;
  comboStep: 0 | 1 | 2 | 3;
  comboResetTimer: number;
  attackHitIds: string[];
  snapVaultTimer: number;
  airChainCount: number;
  maxAirChain: number;

  // Deflect (parry)
  deflectTimer: number;
  deflectCooldown: number;

  // Mend (heal)
  mendTimer: number;
  mending: boolean;

  // Invulnerability / Hurt / Death
  invulnTimer: number;
  hurtFlash: number;
  dead: boolean;
  respawnTimer: number;
  lastBeaconId: string;
}

export type SimEvent =
  | { type: 'hit_stop'; duration: number; shake: number; tier: 'clank' | 'snap_vault' | 'blade_hit' | 'deflect' | 'kill' | 'hurt' | 'boss_phase' | 'boss_defeat'; x: number; y: number; z: number }
  | { type: 'blade_swing'; step: number; x: number; y: number; z: number; yaw: number }
  | { type: 'surge'; x: number; y: number; z: number; dirX: number; dirZ: number }
  | { type: 'snap_vault'; x: number; y: number; z: number; chain: number; targetKind: 'enemy' | 'bell' | 'boss_node' }
  | { type: 'deflect'; x: number; y: number; z: number }
  | { type: 'hit_spark'; x: number; y: number; z: number; color: 'amber' | 'gold' | 'crimson' | 'salt' }
  | { type: 'kill_burst'; x: number; y: number; z: number; isBoss: boolean }
  | { type: 'bell_ring'; id: string; x: number; y: number; z: number }
  | { type: 'amphora_break'; id: string; x: number; y: number; z: number }
  | { type: 'curtain_pierce'; id: string; x: number; y: number; z: number }
  | { type: 'beacon_lit'; id: string; name: string; x: number; y: number; z: number }
  | { type: 'item_collected'; id: string; name: string }
  | { type: 'mend_complete'; x: number; y: number; z: number }
  | { type: 'player_hurt'; x: number; y: number; z: number }
  | { type: 'player_death'; x: number; y: number; z: number }
  | { type: 'player_respawn'; x: number; y: number; z: number }
  | { type: 'zone_entered'; zone: ZoneId; title: string; subtitle: string }
  | { type: 'boss_wake'; name: string }
  | { type: 'boss_reset' }
  | { type: 'wrench_handoff'; itemName: string }
  | { type: 'boss_phase'; phase: 2 | 3; x: number; y: number; z: number }
  | { type: 'boss_defeated'; x: number; y: number; z: number }
  | { type: 'dialogue'; speaker: string; lines: string[] }
  | { type: 'footstep'; surface: SurfaceType; x: number; y: number; z: number }
  | { type: 'telegraph'; color: 'gold' | 'red'; source: 'enemy' | 'boss'; x: number; y: number; z: number }
  | { type: 'hit_heavy'; x: number; y: number; z: number }
  | { type: 'jump'; x: number; y: number; z: number }
  | { type: 'land'; heavy: boolean; impactSpeed: number; x: number; y: number; z: number }
  | { type: 'mend_charge'; x: number; y: number; z: number };

export interface StoryFlags {
  talkedTamsinOnce: boolean;
  zone1BeaconLit: boolean;
  zone2SentinelDefeated: boolean;
  bellRingerWrenchGiven: boolean;
  bossDefeated: boolean;
  seaReturned: boolean;
  heardOrenBuoy: boolean;
}

export interface OnboardingUsed {
  moved: boolean;
  jumped: boolean;
  attacked: boolean;
  surged: boolean;
  snapVaulted: boolean;
  deflected: boolean;
}

export interface SimState {
  tick: number;
  time: number;
  zone: ZoneId;
  hitStopTimer: number;
  windGustPhase: number;
  windGustStrength: number;
  player: PlayerState;
  platforms: Platform[];
  curtains: SaltCurtain[];
  updrafts: WindUpdraft[];
  bells: BuoyBell[];
  amphorae: Amphora[];
  beacons: Beacon[];
  loreItems: LoreItem[];
  npcs: NpcState[];
  enemies: EnemyState[];
  boss: BossState;
  projectiles: Projectile[];
  flags: StoryFlags;
  onboarding: OnboardingUsed;
  activeDialogue: { speaker: string; lines: string[]; index: number } | null;
  endingTimer: number;
  endingShown: boolean;
}
