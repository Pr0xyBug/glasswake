import type { InputState, Platform, PlayerState, SimEvent, SimState } from './types';
import { TUNING } from './tuning';
import { getBellWorldPos } from './world';

export function createPlayer(): PlayerState {
  return {
    x: 0,
    y: 0,
    z: 1.5,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: Math.PI, // facing -Z (down the Dry Slipway)
    hp: TUNING.MAX_HP,
    maxHp: TUNING.MAX_HP,
    resonance: 3, // start with 3 pips so player can feel Mend or see the arc
    maxResonance: TUNING.MAX_RESONANCE,
    grounded: true,
    surface: 'timber',
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    airJumpAvailable: true,
    surgeTimer: 0,
    surgeCooldown: 0,
    surgeAvailable: true,
    surgeDirX: 0,
    surgeDirZ: -1,
    attackTimer: 0,
    attackCooldown: 0,
    comboStep: 0,
    comboResetTimer: 0,
    attackHitIds: [],
    snapVaultTimer: 0,
    airChainCount: 0,
    maxAirChain: 0,
    deflectTimer: 0,
    deflectCooldown: 0,
    mendTimer: 0,
    mending: false,
    invulnTimer: 0,
    hurtFlash: 0,
    dead: false,
    respawnTimer: 0,
    lastBeaconId: 'beacon_start',
  };
}

export function triggerHitStop(
  state: SimState,
  events: SimEvent[],
  tier: keyof typeof TUNING.HIT_STOP,
  x: number,
  y: number,
  z: number,
): void {
  const dur = TUNING.HIT_STOP[tier];
  const shake = TUNING.SHAKE[tier];
  if (dur > state.hitStopTimer) {
    state.hitStopTimer = dur;
  }
  events.push({ type: 'hit_stop', duration: dur, shake, tier, x, y, z });
}

export function refundSurge(p: PlayerState): void {
  p.surgeAvailable = true;
  p.surgeCooldown = 0;
}

export function damagePlayer(
  state: SimState,
  events: SimEvent[],
  amount: number,
  telegraph: 'none' | 'gold' | 'red',
  sourceX: number,
  sourceY: number,
  sourceZ: number,
  onDeflected?: () => void,
): 'deflected' | 'dodged' | 'hit' {
  const p = state.player;
  if (p.dead) return 'dodged';

  // Perfect Deflect checks ONLY gold-telegraphed attacks! Red is unblockable.
  if (p.deflectTimer > 0 && telegraph === 'gold') {
    p.deflectTimer = 0;
    p.invulnTimer = Math.max(p.invulnTimer, 0.35);
    p.resonance = Math.min(p.maxResonance, p.resonance + TUNING.DEFLECT_RESONANCE_GAIN);
    refundSurge(p);
    p.airJumpAvailable = true;
    state.onboarding.deflected = true;
    events.push({ type: 'deflect', x: p.x, y: p.y + 1.1, z: p.z });
    events.push({ type: 'hit_spark', x: p.x, y: p.y + 1.1, z: p.z, color: 'gold' });
    triggerHitStop(state, events, 'deflect', p.x, p.y + 1.1, p.z);
    if (onDeflected) onDeflected();
    return 'deflected';
  }

  // Surge i-frames or hurt invuln
  if (p.surgeTimer > 0 || p.invulnTimer > 0) {
    return 'dodged';
  }

  // Hurt cancels Mend
  p.mending = false;
  p.mendTimer = 0;
  p.hp = Math.max(0, p.hp - amount);
  p.invulnTimer = TUNING.HURT_INVULN;
  p.hurtFlash = 0.25;

  // Knockback away from source
  const dx = p.x - sourceX;
  const dz = p.z - sourceZ;
  const d = Math.hypot(dx, dz) || 1;
  p.vx = (dx / d) * 8.0;
  p.vz = (dz / d) * 8.0;
  p.vy = 5.5;
  p.grounded = false;

  events.push({ type: 'player_hurt', x: p.x, y: p.y + 1.0, z: p.z });
  events.push({ type: 'hit_spark', x: p.x, y: p.y + 1.0, z: p.z, color: 'crimson' });
  triggerHitStop(state, events, 'hurt', p.x, p.y + 1.0, p.z);

  if (p.hp <= 0) {
    p.dead = true;
    p.respawnTimer = TUNING.DEATH_RETRY_TIME;
    events.push({ type: 'player_death', x: p.x, y: p.y + 1.0, z: p.z });
  }
  return 'hit';
}

export function stepPlayer(state: SimState, input: InputState, dt: number, events: SimEvent[]): void {
  const p = state.player;

  // Death -> fast <= 1.2 s reform at nearest lit Beacon
  if (p.dead) {
    p.respawnTimer -= dt;
    if (p.respawnTimer <= 0) {
      const beacon = state.beacons.find((b) => b.id === p.lastBeaconId) ?? state.beacons[0];
      p.dead = false;
      p.hp = p.maxHp;
      p.resonance = Math.max(p.resonance, 3);
      p.x = beacon.x;
      p.y = beacon.y + 0.15;
      p.z = beacon.z + 1.2;
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      p.grounded = true;
      p.invulnTimer = 1.0;
      p.airChainCount = 0;
      refundSurge(p);
      p.airJumpAvailable = true;
      state.projectiles.length = 0;
      if (state.boss.active && !state.boss.defeated) {
        const b = state.boss;
        b.active = false;
        b.hp = b.maxHp;
        b.phase = 1;
        b.aiState = 'dormant';
        b.aiTimer = 0;
        b.telegraph = 'none';
        b.staggerTimer = 0;
        b.hitFlash = 0;
        b.attackHitDone = false;
        b.sluicePinsBroken = 0;
        b.chainSpeed = 1.1;
        b.x = 0;
        b.y = 2.0;
        b.z = -168.0;
        events.push({ type: 'boss_reset' });
      }
      // GW-G16 safety fallback: curtains behind the respawn beacon stay shattered.
      for (const c of state.curtains) {
        if (c.z > beacon.z) c.shattered = true;
      }
      events.push({ type: 'player_respawn', x: p.x, y: p.y + 1.0, z: p.z });
    }
    return;
  }

  // Decrement timers
  if (p.coyoteTimer > 0) p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
  if (p.jumpBufferTimer > 0) p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - dt);
  if (p.surgeTimer > 0) p.surgeTimer = Math.max(0, p.surgeTimer - dt);
  if (p.surgeCooldown > 0) {
    p.surgeCooldown = Math.max(0, p.surgeCooldown - dt);
    if (p.surgeCooldown === 0 && p.grounded) p.surgeAvailable = true;
  }
  if (p.attackTimer > 0) p.attackTimer = Math.max(0, p.attackTimer - dt);
  if (p.attackCooldown > 0) p.attackCooldown = Math.max(0, p.attackCooldown - dt);
  if (p.comboResetTimer > 0) {
    p.comboResetTimer = Math.max(0, p.comboResetTimer - dt);
    if (p.comboResetTimer === 0) p.comboStep = 0;
  }
  if (p.snapVaultTimer > 0) p.snapVaultTimer = Math.max(0, p.snapVaultTimer - dt);
  if (p.deflectTimer > 0) p.deflectTimer = Math.max(0, p.deflectTimer - dt);
  if (p.deflectCooldown > 0) p.deflectCooldown = Math.max(0, p.deflectCooldown - dt);
  if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
  if (p.hurtFlash > 0) p.hurtFlash = Math.max(0, p.hurtFlash - dt);

  // Camera-relative movement vector
  // Camera looks along (-sin(yaw), -cos(yaw)) when yaw=0 -> -Z forward
  const sinY = Math.sin(input.cameraYaw);
  const cosY = Math.cos(input.cameraYaw);
  const fwdX = -sinY;
  const fwdZ = -cosY;
  const rightX = cosY;
  const rightZ = -sinY;

  let wishX = rightX * input.moveX + fwdX * input.moveZ;
  let wishZ = rightZ * input.moveX + fwdZ * input.moveZ;
  const wishMag = Math.hypot(wishX, wishZ);
  if (wishMag > 1) {
    wishX /= wishMag;
    wishZ /= wishMag;
  }
  if (wishMag > 0.15) {
    state.onboarding.moved = true;
  }

  // Mend (Heal) — hold 0.95 s, spend 3 Resonance -> +1 Glass Pip
  const canMend = p.grounded && p.hp < p.maxHp && p.resonance >= TUNING.MEND_COST && p.surgeTimer === 0 && p.attackTimer === 0;
  if (input.mendHeld && canMend && wishMag < 0.25) {
    if (!p.mending) events.push({ type: 'mend_charge', x: p.x, y: p.y + 1.0, z: p.z });
    p.mending = true;
    p.mendTimer += dt;
    if (p.mendTimer >= TUNING.MEND_HOLD) {
      p.mendTimer = 0;
      p.mending = false;
      p.resonance -= TUNING.MEND_COST;
      p.hp = Math.min(p.maxHp, p.hp + 1);
      events.push({ type: 'mend_complete', x: p.x, y: p.y + 1.0, z: p.z });
    }
  } else {
    p.mending = false;
    p.mendTimer = 0;
  }

  // Jump buffer
  if (input.jumpPressed) {
    p.jumpBufferTimer = TUNING.JUMP_BUFFER;
  }

  // Deflect (9-frame / 150 ms active window)
  if (input.deflectPressed && p.deflectCooldown <= 0 && p.surgeTimer <= 0) {
    p.deflectTimer = TUNING.DEFLECT_WINDOW;
    p.deflectCooldown = TUNING.DEFLECT_COOLDOWN;
    p.mending = false;
    p.mendTimer = 0;
  }

  // Surge (Burst Dash: 37.0 m/s = 3.36x run speed for 0.19 s)
  if (input.surgePressed && p.surgeAvailable && p.surgeCooldown <= 0) {
    let dirX = wishMag > 0.1 ? wishX / wishMag : Math.sin(p.yaw);
    let dirZ = wishMag > 0.1 ? wishZ / wishMag : Math.cos(p.yaw);
    const mag = Math.hypot(dirX, dirZ) || 1;
    dirX /= mag;
    dirZ /= mag;

    p.surgeDirX = dirX;
    p.surgeDirZ = dirZ;
    p.yaw = Math.atan2(dirX, dirZ);
    p.surgeTimer = TUNING.SURGE_DURATION;
    p.surgeCooldown = TUNING.SURGE_COOLDOWN;
    p.surgeAvailable = false;
    p.vy = Math.max(0, p.vy * 0.2);
    p.mending = false;
    p.mendTimer = 0;
    state.onboarding.surged = true;
    events.push({ type: 'surge', x: p.x, y: p.y + 0.9, z: p.z, dirX, dirZ });
  }

  // Attack / Snap-Vault
  if (input.attackPressed && p.attackCooldown <= 0) {
    p.mending = false;
    p.mendTimer = 0;
    state.onboarding.attacked = true;

    // Check Snap-Vault first when airborne (or near an aerial bell/enemy/boss node)
    const vaulted = !p.grounded ? trySnapVault(state, wishX, wishZ, wishMag, events) : false;
    if (!vaulted) {
      // Ground or air 3-hit Tuning-Blade combo
      p.comboStep = ((p.comboStep % 3) + 1) as 1 | 2 | 3;
      p.attackTimer = TUNING.ATTACK_DURATION;
      p.attackCooldown = TUNING.ATTACK_COOLDOWN;
      p.comboResetTimer = TUNING.COMBO_RESET;
      p.attackHitIds = [];
      if (wishMag > 0.1) {
        p.yaw = Math.atan2(wishX, wishZ);
      }
      // Subtle forward lunge on blade swing
      p.vx += Math.sin(p.yaw) * 3.5;
      p.vz += Math.cos(p.yaw) * 3.5;
      events.push({ type: 'blade_swing', step: p.comboStep, x: p.x, y: p.y + 1.0, z: p.z, yaw: p.yaw });
    }
  }

  // Horizontal velocity: <= 2 frames (60 Hz) to top speed & 180 deg reversal!
  if (p.surgeTimer > 0) {
    p.vx = p.surgeDirX * TUNING.SURGE_SPEED;
    p.vz = p.surgeDirZ * TUNING.SURGE_SPEED;
  } else {
    const targetVx = wishX * TUNING.RUN_SPEED;
    const targetVz = wishZ * TUNING.RUN_SPEED;
    // In 2 frames at 60 Hz (1/30 s = 4 ticks at 120 Hz), full 180 deg reversal (22 m/s delta) completes!
    // accel = (2 * RUN_SPEED) / (2/60) = 660 m/s^2 -> guarantees <= 2 frames for both 0->top and 180 reversal.
    const maxDelta = (TUNING.RUN_SPEED * 2) / (TUNING.ACCEL_FRAMES_60 / 60) * dt;
    const dvx = targetVx - p.vx;
    const dvz = targetVz - p.vz;
    const dvMag = Math.hypot(dvx, dvz);
    if (dvMag <= maxDelta) {
      p.vx = targetVx;
      p.vz = targetVz;
    } else {
      p.vx += (dvx / dvMag) * maxDelta;
      p.vz += (dvz / dvMag) * maxDelta;
    }
    if (wishMag > 0.1 && p.attackTimer <= 0) {
      p.yaw = Math.atan2(wishX, wishZ);
    }
  }

  // Jump execution (coyote + buffer + air jump)
  if (p.jumpBufferTimer > 0) {
    if (p.grounded || p.coyoteTimer > 0) {
      p.vy = TUNING.JUMP_SPEED;
      p.grounded = false;
      p.coyoteTimer = 0;
      p.jumpBufferTimer = 0;
      state.onboarding.jumped = true;
      events.push({ type: 'jump', x: p.x, y: p.y, z: p.z });
    } else if (p.airJumpAvailable) {
      p.vy = TUNING.AIR_JUMP_SPEED;
      p.airJumpAvailable = false;
      p.jumpBufferTimer = 0;
      state.onboarding.jumped = true;
      events.push({ type: 'jump', x: p.x, y: p.y, z: p.z });
    }
  }

  // Variable jump-cut on release
  if (!input.jumpHeld && p.vy > 3.5 && p.snapVaultTimer <= 0) {
    p.vy *= Math.pow(TUNING.JUMP_CUT_MULT, dt * 18);
  }

  // Gravity (apex hang 0.5x near apex, 1.45x faster fall)
  if (p.surgeTimer <= 0) {
    let gMult = 1.0;
    if (Math.abs(p.vy) < TUNING.APEX_VEL_THRESHOLD && !p.grounded) {
      gMult = TUNING.APEX_GRAVITY_MULT;
    } else if (p.vy < 0) {
      gMult = TUNING.FALL_GRAVITY_MULT;
    }
    p.vy -= TUNING.GRAVITY * gMult * dt;
    if (p.vy < -32) p.vy = -32;
  }

  // Wind updrafts
  for (const u of state.updrafts) {
    const dx = p.x - u.x;
    const dz = p.z - u.z;
    if (dx * dx + dz * dz <= u.radius * u.radius && p.y >= u.y - 0.5 && p.y <= u.y + u.height) {
      p.vy = Math.min(13.5, p.vy + u.liftAccel * dt);
      p.grounded = false;
    }
  }

  // Integrate position & collide with platforms + salt curtains
  const prevY = p.y;
  p.x += p.vx * dt;
  p.z += p.vz * dt;
  p.y += p.vy * dt;

  // Salt-glass curtains: block normal walk, shatter & pass through on Surge!
  for (const c of state.curtains) {
    if (c.shattered) continue;
    const halfW = c.width * 0.5 + TUNING.PLAYER_RADIUS;
    const halfD = c.depth * 0.5 + TUNING.PLAYER_RADIUS;
    if (
      Math.abs(p.x - c.x) < halfW &&
      Math.abs(p.z - c.z) < halfD &&
      p.y + TUNING.PLAYER_HEIGHT > c.y - c.height * 0.5 &&
      p.y < c.y + c.height * 0.5
    ) {
      if (p.surgeTimer > 0) {
        c.shattered = true;
        events.push({ type: 'curtain_pierce', id: c.id, x: c.x, y: c.y, z: c.z });
        events.push({ type: 'hit_spark', x: c.x, y: c.y, z: c.z, color: 'salt' });
        triggerHitStop(state, events, 'clank', c.x, c.y, c.z);
      } else {
        // Push back on Z
        if (p.z >= c.z) {
          p.z = c.z + halfD;
        } else {
          p.z = c.z - halfD;
        }
        p.vz = 0;
      }
    }
  }

  // Platform collision & 0.55 m ledge-mantle assist
  const wasGrounded = p.grounded;
  const impactVy = p.vy;
  p.grounded = false;
  resolvePlatforms(p, state.platforms, prevY);

  if (p.grounded) {
    p.coyoteTimer = TUNING.COYOTE_TIME;
    p.airJumpAvailable = true;
    if (!wasGrounded) {
      // Landing refunds Surge & resets air chain
      refundSurge(p);
      p.airChainCount = 0;
      // AUD-R1-05: landing foley — heavy when the downward impact speed exceeds ~16 m/s (high falls).
      const impactSpeed = Math.max(0, -impactVy);
      events.push({ type: 'land', heavy: impactSpeed >= 16.0, impactSpeed, x: p.x, y: p.y, z: p.z });
      events.push({ type: 'footstep', surface: p.surface, x: p.x, y: p.y, z: p.z });
    }
  }

  // GW-G17: Fall below salt-basin plane (y = -2.4) -> respawn immediately before camera can clip under aqueduct
  if (p.y < -3.5) {
    damagePlayer(state, events, p.hp, 'none', p.x, p.y, p.z);
  }

  // Active blade hitbox
  if (p.attackTimer > 0) {
    processBladeHits(state, events);
  }
}

function resolvePlatforms(p: PlayerState, platforms: Platform[], prevY: number): void {
  const r = TUNING.PLAYER_RADIUS;
  for (const plat of platforms) {
    const insideXZ = p.x + r > plat.minX && p.x - r < plat.maxX && p.z + r > plat.minZ && p.z - r < plat.maxZ;
    if (!insideXZ) continue;

    // Standing / landing on top
    if (p.vy <= 0 && prevY >= plat.maxY - 0.12 && p.y <= plat.maxY + 0.02) {
      p.y = plat.maxY;
      p.vy = 0;
      p.grounded = true;
      p.surface = plat.surface;
      continue;
    }

    // 0.55 m ledge-mantle assist when approaching a ledge lip near feet
    const stepHeight = plat.maxY - p.y;
    if (stepHeight > 0 && stepHeight <= TUNING.LEDGE_MANTLE_MAX && p.vy >= -8) {
      p.y = plat.maxY;
      p.vy = Math.max(0, p.vy);
      p.grounded = true;
      p.surface = plat.surface;
      continue;
    }
  }
}

function trySnapVault(
  state: SimState,
  wishX: number,
  wishZ: number,
  wishMag: number,
  events: SimEvent[],
): boolean {
  const p = state.player;
  let bestDist: number = TUNING.SNAP_VAULT_RANGE;
  let bestTarget:
    | { kind: 'enemy'; id: string; x: number; y: number; z: number }
    | { kind: 'bell'; id: string; x: number; y: number; z: number }
    | { kind: 'boss_node'; id: string; x: number; y: number; z: number }
    | null = null;

  // Check enemies
  for (const e of state.enemies) {
    if (!e.alive) continue;
    const dx = e.x - p.x;
    const dy = (e.y + e.height * 0.5) - (p.y + 0.6);
    const dz = e.z - p.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < bestDist) {
      bestDist = d;
      bestTarget = { kind: 'enemy', id: e.id, x: e.x, y: e.y + e.height * 0.5, z: e.z };
    }
  }

  // Check hanging buoy-bells
  for (const b of state.bells) {
    const pos = getBellWorldPos(b);
    const dx = pos.x - p.x;
    const dy = pos.y - (p.y + 0.6);
    const dz = pos.z - p.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < bestDist) {
      bestDist = d;
      bestTarget = { kind: 'bell', id: b.id, x: pos.x, y: pos.y, z: pos.z };
    }
  }

  // Check Vesper-IX ballast-chain Snap-Vault nodes & boss body
  if (state.boss.active && !state.boss.defeated) {
    for (const node of state.boss.ballastNodes) {
      const dx = node.x - p.x;
      const dy = node.y - (p.y + 0.6);
      const dz = node.z - p.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < bestDist) {
        bestDist = d;
        bestTarget = { kind: 'boss_node', id: node.id, x: node.x, y: node.y, z: node.z };
      }
    }
    const bdx = state.boss.x - p.x;
    const bdy = (state.boss.y + 2.4) - (p.y + 0.6);
    const bdz = state.boss.z - p.z;
    const bd = Math.hypot(bdx, bdy, bdz);
    if (bd < bestDist + 1.2) {
      bestDist = bd;
      bestTarget = { kind: 'boss_node', id: state.boss.id, x: state.boss.x, y: state.boss.y + 2.4, z: state.boss.z };
    }
  }

  if (!bestTarget) return false;

  // Execute Snap-Vault!
  p.vy = TUNING.SNAP_VAULT_UP;
  const dirX = wishMag > 0.1 ? wishX / wishMag : Math.sin(p.yaw);
  const dirZ = wishMag > 0.1 ? wishZ / wishMag : Math.cos(p.yaw);
  p.vx = dirX * TUNING.SNAP_VAULT_FWD;
  p.vz = dirZ * TUNING.SNAP_VAULT_FWD;
  p.yaw = Math.atan2(dirX, dirZ);
  p.snapVaultTimer = TUNING.SNAP_VAULT_DURATION;
  p.attackCooldown = TUNING.ATTACK_COOLDOWN;
  p.airChainCount += 1;
  if (p.airChainCount > p.maxAirChain) p.maxAirChain = p.airChainCount;

  // Instant refund of Surge + Air-Jump!
  refundSurge(p);
  p.airJumpAvailable = true;
  p.resonance = Math.min(p.maxResonance, p.resonance + 1);
  state.onboarding.snapVaulted = true;

  if (bestTarget.kind === 'enemy') {
    const enemy = state.enemies.find((e) => e.id === bestTarget!.id);
    if (enemy && enemy.alive) {
      const mult = enemy.staggerTimer > 0 ? TUNING.STAGGER_DAMAGE_MULT : 1.0;
      enemy.hp -= TUNING.SNAP_VAULT_DAMAGE * mult;
      enemy.hitFlash = 0.16;
      events.push({ type: 'hit_spark', x: bestTarget.x, y: bestTarget.y, z: bestTarget.z, color: 'amber' });
      if (enemy.hp <= 0) {
        enemy.alive = false;
        if (enemy.id === 'enemy_z2_sentinel') state.flags.zone2SentinelDefeated = true;
        events.push({ type: 'kill_burst', x: bestTarget.x, y: bestTarget.y, z: bestTarget.z, isBoss: false });
        triggerHitStop(state, events, 'kill', bestTarget.x, bestTarget.y, bestTarget.z);
      } else {
        triggerHitStop(state, events, 'snap_vault', bestTarget.x, bestTarget.y, bestTarget.z);
      }
    }
  } else if (bestTarget.kind === 'bell') {
    const bell = state.bells.find((b) => b.id === bestTarget!.id);
    if (bell) {
      bell.angVel += (p.vx >= 0 ? 1 : -1) * 3.8;
      bell.ringFlash = 0.45;
      bell.ringCooldown = 0.25;
      events.push({ type: 'bell_ring', id: bell.id, x: bestTarget.x, y: bestTarget.y, z: bestTarget.z });
      events.push({ type: 'hit_spark', x: bestTarget.x, y: bestTarget.y, z: bestTarget.z, color: 'gold' });
      triggerHitStop(state, events, 'snap_vault', bestTarget.x, bestTarget.y, bestTarget.z);
    }
  } else if (bestTarget.kind === 'boss_node') {
    const node = state.boss.ballastNodes.find((n) => n.id === bestTarget!.id);
    if (node) node.ringFlash = 0.4;
    applyBossDamage(state, TUNING.SNAP_VAULT_DAMAGE, bestTarget.x, bestTarget.y, bestTarget.z, events);
    triggerHitStop(state, events, 'snap_vault', bestTarget.x, bestTarget.y, bestTarget.z);
  }

  events.push({
    type: 'snap_vault',
    x: bestTarget.x,
    y: bestTarget.y,
    z: bestTarget.z,
    chain: p.airChainCount,
    targetKind: bestTarget.kind,
  });
  return true;
}

export function applyBossDamage(
  state: SimState,
  baseDamage: number,
  x: number,
  y: number,
  z: number,
  events: SimEvent[],
): void {
  const b = state.boss;
  if (!b.active || b.defeated) return;
  const mult = b.staggerTimer > 0 ? TUNING.STAGGER_DAMAGE_MULT : 1.0;
  b.hp = Math.max(0, b.hp - baseDamage * mult);
  b.hitFlash = 0.16;
  events.push({ type: 'hit_spark', x, y, z, color: 'amber' });

  const ratio = b.hp / b.maxHp;
  if (b.hp <= 0) {
    b.defeated = true;
    b.active = false;
    b.aiState = 'defeated';
    b.telegraph = 'none';
    b.sluicePinsBroken = 3;
    state.flags.bossDefeated = true;
    state.flags.seaReturned = true;
    state.endingTimer = 0.01;
    events.push({ type: 'kill_burst', x: b.x, y: b.y + 2.5, z: b.z, isBoss: true });
    events.push({ type: 'boss_defeated', x: b.x, y: b.y + 2.5, z: b.z });
    triggerHitStop(state, events, 'boss_defeat', b.x, b.y + 2.5, b.z);
  } else if (b.phase === 1 && ratio <= TUNING.BOSS_PHASE2_RATIO) {
    b.phase = 2;
    b.aiState = 'phase_break';
    b.aiTimer = 0.9;
    b.telegraph = 'none';
    b.sluicePinsBroken = 1;
    b.chainSpeed = 1.55;
    events.push({ type: 'boss_phase', phase: 2, x: b.x, y: b.y + 2.5, z: b.z });
    triggerHitStop(state, events, 'boss_phase', b.x, b.y + 2.5, b.z);
  } else if (b.phase === 2 && ratio <= TUNING.BOSS_PHASE3_RATIO) {
    b.phase = 3;
    b.aiState = 'phase_break';
    b.aiTimer = 0.95;
    b.telegraph = 'none';
    b.sluicePinsBroken = 2;
    b.chainSpeed = 2.05;
    events.push({ type: 'boss_phase', phase: 3, x: b.x, y: b.y + 2.5, z: b.z });
    triggerHitStop(state, events, 'boss_phase', b.x, b.y + 2.5, b.z);
  }
}

function processBladeHits(state: SimState, events: SimEvent[]): void {
  const p = state.player;
  const dmg = TUNING.ATTACK_DAMAGE[Math.max(0, p.comboStep - 1)] ?? 18;
  const fx = Math.sin(p.yaw);
  const fz = Math.cos(p.yaw);

  // Enemies
  for (const e of state.enemies) {
    if (!e.alive || p.attackHitIds.includes(e.id)) continue;
    const dx = e.x - p.x;
    const dy = (e.y + e.height * 0.5) - (p.y + 1.0);
    const dz = e.z - p.z;
    const horiz = Math.hypot(dx, dz);
    if (horiz > TUNING.ATTACK_RANGE + e.radius || Math.abs(dy) > 2.2) continue;
    const dot = horiz > 0.01 ? (dx * fx + dz * fz) / horiz : 1;
    if (dot < TUNING.ATTACK_ARC_COS) continue;

    p.attackHitIds.push(e.id);
    p.resonance = Math.min(p.maxResonance, p.resonance + 1);
    const mult = e.staggerTimer > 0 ? TUNING.STAGGER_DAMAGE_MULT : 1.0;
    e.hp -= dmg * mult;
    e.hitFlash = 0.16;
    events.push({ type: 'hit_spark', x: e.x, y: e.y + 1.0, z: e.z, color: 'amber' });
    // AUD-R1-05: 3rd-combo finisher or deflect-counter (staggered target) lands as a heavy hit.
    if (p.comboStep === 3 || e.staggerTimer > 0) {
      events.push({ type: 'hit_heavy', x: e.x, y: e.y + 1.0, z: e.z });
    }

    if (e.hp <= 0) {
      e.alive = false;
      if (e.id === 'enemy_z2_sentinel') state.flags.zone2SentinelDefeated = true;
      events.push({ type: 'kill_burst', x: e.x, y: e.y + 1.0, z: e.z, isBoss: false });
      triggerHitStop(state, events, 'kill', e.x, e.y + 1.0, e.z);
    } else {
      triggerHitStop(state, events, 'blade_hit', e.x, e.y + 1.0, e.z);
    }
  }

  // Boss
  const b = state.boss;
  if (b.active && !b.defeated && !p.attackHitIds.includes(b.id)) {
    const dx = b.x - p.x;
    const dz = b.z - p.z;
    const horiz = Math.hypot(dx, dz);
    if (horiz <= TUNING.ATTACK_RANGE + 2.4 && Math.abs(b.y - p.y) < 3.6) {
      p.attackHitIds.push(b.id);
      p.resonance = Math.min(p.maxResonance, p.resonance + 1);
      applyBossDamage(state, dmg, b.x, b.y + 2.0, b.z, events);
      if (p.comboStep === 3 || b.staggerTimer > 0) {
        events.push({ type: 'hit_heavy', x: b.x, y: b.y + 2.0, z: b.z });
      }
      if (!b.defeated && b.aiState !== 'phase_break') {
        triggerHitStop(state, events, 'blade_hit', b.x, b.y + 2.0, b.z);
      }
    }
  }

  // Hanging Buoy-Bells (striking rings & swings them!)
  for (const bell of state.bells) {
    if (p.attackHitIds.includes(bell.id)) continue;
    const pos = getBellWorldPos(bell);
    const d = Math.hypot(pos.x - p.x, pos.y - (p.y + 1.1), pos.z - p.z);
    if (d <= TUNING.ATTACK_RANGE + 0.9) {
      p.attackHitIds.push(bell.id);
      bell.angVel += (fx >= 0 ? 1 : -1) * 4.2;
      bell.ringFlash = 0.5;
      events.push({ type: 'bell_ring', id: bell.id, x: pos.x, y: pos.y, z: pos.z });
      events.push({ type: 'hit_spark', x: pos.x, y: pos.y, z: pos.z, color: 'gold' });
      triggerHitStop(state, events, 'clank', pos.x, pos.y, pos.z);
    }
  }

  // Breakable Salt-Glass Amphorae
  for (const a of state.amphorae) {
    if (a.broken || p.attackHitIds.includes(a.id)) continue;
    const d = Math.hypot(a.x - p.x, a.z - p.z);
    if (d <= TUNING.ATTACK_RANGE + 0.5 && Math.abs(a.y - p.y) < 1.8) {
      p.attackHitIds.push(a.id);
      a.broken = true;
      p.resonance = Math.min(p.maxResonance, p.resonance + 1);
      events.push({ type: 'amphora_break', id: a.id, x: a.x, y: a.y + 0.6, z: a.z });
      events.push({ type: 'hit_spark', x: a.x, y: a.y + 0.6, z: a.z, color: 'salt' });
      triggerHitStop(state, events, 'clank', a.x, a.y + 0.6, a.z);
    }
  }
}
