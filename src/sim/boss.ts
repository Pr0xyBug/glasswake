import type { SimEvent, SimState } from './types';
import { TUNING } from './tuning';
import { damagePlayer } from './player';

export function stepBoss(state: SimState, dt: number, events: SimEvent[]): void {
  const b = state.boss;
  const p = state.player;
  if (b.defeated) return;

  if (b.hitFlash > 0) b.hitFlash = Math.max(0, b.hitFlash - dt);

  // Wake Vesper-IX when Mara enters the Tidal Lock Rotunda
  if (b.aiState === 'dormant') {
    if (p.z <= TUNING.BOSS_WAKE_Z) {
      b.active = true;
      b.aiState = 'wake';
      b.aiTimer = 1.2;
      events.push({ type: 'boss_wake', name: b.name });
    }
    updateBallastNodes(b, dt);
    return;
  }

  // Update swinging bronze ballast-chain Snap-Vault highway
  updateBallastNodes(b, dt);

  if (p.dead) return;

  if (b.staggerTimer > 0) {
    b.staggerTimer = Math.max(0, b.staggerTimer - dt);
    b.telegraph = 'none';
    b.aiState = 'stagger';
    if (b.staggerTimer === 0) {
      b.aiState = 'idle';
      b.aiTimer = 0.5;
    }
    return;
  }

  const dx = p.x - b.x;
  const dz = p.z - b.z;
  const distXZ = Math.hypot(dx, dz);
  b.yaw = Math.atan2(dx, dz);
  b.aiTimer -= dt;

  if (b.aiState === 'wake' || b.aiState === 'phase_break') {
    if (b.aiTimer <= 0) {
      b.aiState = 'idle';
      b.aiTimer = 0.55;
    }
    return;
  }

  if (b.aiState === 'idle') {
    // Gentle stalk toward Mara inside rotunda
    if (distXZ > 5.2) {
      const moveSpeed = b.phase === 3 ? 5.2 : b.phase === 2 ? 4.2 : 3.2;
      b.x += (dx / (distXZ || 1)) * moveSpeed * dt;
      b.z += (dz / (distXZ || 1)) * moveSpeed * dt;
      // Keep inside rotunda
      const rdx = b.x;
      const rdz = b.z - (-166);
      const rDist = Math.hypot(rdx, rdz);
      if (rDist > 12) {
        b.x = (rdx / rDist) * 12;
        b.z = -166 + (rdz / rDist) * 12;
      }
    }

    if (b.aiTimer <= 0) {
      b.aiState = 'windup';
      b.attackHitDone = false;
      // Cycle readable Gold-deflectable & Red unblockable attacks
      const seq: Array<'gold_flail' | 'sweep' | 'red_shockwave' | 'overhead_slam'> =
        b.phase === 1
          ? ['gold_flail', 'sweep', 'red_shockwave']
          : b.phase === 2
            ? ['gold_flail', 'red_shockwave', 'overhead_slam']
            : ['gold_flail', 'red_shockwave', 'gold_flail', 'overhead_slam'];
      const idx = Math.floor(state.time * 1.7) % seq.length;
      b.attackKind = seq[idx];
      b.telegraph = b.attackKind === 'gold_flail' || b.attackKind === 'sweep' ? 'gold' : 'red';
      b.aiTimer = Math.max(TUNING.TELEGRAPH_MIN, b.phase === 3 ? 0.58 : 0.72);
    }
    if (b.aiState === 'windup' && (b.telegraph === 'gold' || b.telegraph === 'red')) {
      events.push({ type: 'telegraph', color: b.telegraph, source: 'boss', x: b.x, y: b.y + 2.5, z: b.z });
    }
  } else if (b.aiState === 'windup') {
    if (b.aiTimer <= 0) {
      b.aiState = 'attack';
      b.aiTimer = 0.28;
    }
  } else if (b.aiState === 'attack') {
    if (!b.attackHitDone) {
      const hitRange = b.attackKind === 'red_shockwave' ? 9.5 : 6.4;
      const airborneSafe = b.attackKind === 'red_shockwave' && p.y > b.y + 1.8;
      if (distXZ <= hitRange && !airborneSafe) {
        b.attackHitDone = true;
        damagePlayer(state, events, 1, b.telegraph, b.x, b.y + 2.0, b.z, () => {
          b.staggerTimer = TUNING.STAGGER_DURATION;
          b.aiState = 'stagger';
          b.telegraph = 'none';
        });
      }
    }
    if (b.aiTimer <= 0) {
      b.aiState = 'recover';
      b.telegraph = 'none';
      b.aiTimer = b.phase === 3 ? 0.65 : 0.95;
    }
  } else if (b.aiState === 'recover') {
    if (b.aiTimer <= 0) {
      b.aiState = 'idle';
      b.aiTimer = 0.35;
    }
  }
}

function updateBallastNodes(b: SimState['boss'], dt: number): void {
  b.chainAngle += b.chainSpeed * dt;
  const radii = [6.0, 9.5, 13.0];
  const heights = [3.4, 4.4, 3.6];
  for (let i = 0; i < b.ballastNodes.length; i++) {
    const n = b.ballastNodes[i];
    const a = b.chainAngle + i * 0.22;
    n.x = b.x + Math.cos(a) * radii[i];
    n.z = b.z + Math.sin(a) * radii[i];
    n.y = b.y + heights[i] + Math.sin(b.chainAngle * 2 + i) * 0.45;
    if (n.ringFlash > 0) n.ringFlash = Math.max(0, n.ringFlash - dt);
  }
}
