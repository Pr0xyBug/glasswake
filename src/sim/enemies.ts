import type { SimEvent, SimState } from './types';
import { TUNING } from './tuning';
import { damagePlayer } from './player';

export function stepEnemies(state: SimState, dt: number, events: SimEvent[]): void {
  const p = state.player;
  if (p.dead) return;

  for (const e of state.enemies) {
    if (!e.alive) continue;
    if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);

    if (e.staggerTimer > 0) {
      e.staggerTimer = Math.max(0, e.staggerTimer - dt);
      e.telegraph = 'none';
      e.aiState = 'stagger';
      if (e.staggerTimer === 0) {
        e.aiState = 'idle';
        e.aiTimer = 0.4;
      }
      continue;
    }

    const dx = p.x - e.x;
    const dy = p.y - e.y;
    const dz = p.z - e.z;
    const distXZ = Math.hypot(dx, dz);
    const aggroRange = e.kind === 'prism_sentinel' ? 18 : 15;

    if (distXZ > aggroRange && e.aiState === 'idle') {
      // Gentle hover bob for Kite-Drone
      if (e.kind === 'kite_drone') {
        e.y = e.homeY + Math.sin(state.time * 2.4 + e.homeX) * 0.35;
      }
      continue;
    }

    e.yaw = Math.atan2(dx, dz);
    e.aiTimer -= dt;

    if (e.aiState === 'idle' || e.aiState === 'chase') {
      if (e.kind === 'barnacle_hulk') {
        if (distXZ > 3.2) {
          e.aiState = 'chase';
          const speed = 3.8;
          const nx = e.x + (dx / (distXZ || 1)) * speed * dt;
          const nz = e.z + (dz / (distXZ || 1)) * speed * dt;
          const homePlat = state.platforms.find(
            (pl) => e.homeX >= pl.minX && e.homeX <= pl.maxX && e.homeZ >= pl.minZ && e.homeZ <= pl.maxZ,
          );
          if (homePlat) {
            e.x = Math.max(homePlat.minX + 1.2, Math.min(homePlat.maxX - 1.2, nx));
            e.z = Math.max(homePlat.minZ + 1.2, Math.min(homePlat.maxZ - 1.2, nz));
            e.y = homePlat.maxY;
          } else {
            e.x = nx;
            e.z = nz;
          }
        } else if (e.aiTimer <= 0) {
          e.aiState = 'windup';
          // Alternate Gold-deflectable sweep and Red unblockable overhead slam
          e.attackKind = e.attackKind === 'sweep' ? 'slam' : 'sweep';
          e.telegraph = e.attackKind === 'sweep' ? 'gold' : 'red';
          e.aiTimer = Math.max(TUNING.TELEGRAPH_MIN, e.attackKind === 'sweep' ? 0.62 : 0.72);
          e.attackHitDone = false;
        }
        if (e.aiState === 'windup' && (e.telegraph === 'gold' || e.telegraph === 'red')) {
          events.push({ type: 'telegraph', color: e.telegraph, source: 'enemy', x: e.x, y: e.y + 1.2, z: e.z });
        }
      } else if (e.kind === 'kite_drone') {
        e.y = e.homeY + Math.sin(state.time * 3.0 + e.homeX) * 0.4;
        if (distXZ > 8.5) {
          e.aiState = 'chase';
          e.x += (dx / (distXZ || 1)) * 5.2 * dt;
          e.z += (dz / (distXZ || 1)) * 5.2 * dt;
        } else if (e.aiTimer <= 0) {
          e.aiState = 'windup';
          e.attackKind = 'dive';
          e.telegraph = 'gold';
          e.aiTimer = 0.60;
          e.attackHitDone = false;
          e.diveTargetX = p.x;
          e.diveTargetY = p.y + 1.1;
          e.diveTargetZ = p.z;
        }
        if (e.aiState === 'windup' && (e.telegraph === 'gold' || e.telegraph === 'red')) {
          events.push({ type: 'telegraph', color: e.telegraph, source: 'enemy', x: e.x, y: e.y + 1.2, z: e.z });
        }
      } else if (e.kind === 'prism_sentinel') {
        if (e.aiTimer <= 0) {
          e.aiState = 'windup';
          e.attackKind = e.attackKind === 'bolt' ? 'beam' : 'bolt';
          e.telegraph = e.attackKind === 'bolt' ? 'gold' : 'red';
          e.aiTimer = e.attackKind === 'bolt' ? 0.58 : 0.78;
          e.attackHitDone = false;
        }
        if (e.aiState === 'windup' && (e.telegraph === 'gold' || e.telegraph === 'red')) {
          events.push({ type: 'telegraph', color: e.telegraph, source: 'enemy', x: e.x, y: e.y + 1.2, z: e.z });
        }
      }
    } else if (e.aiState === 'windup') {
      if (e.aiTimer <= 0) {
        e.aiState = 'attack';
        e.aiTimer = 0.24;
        if (e.kind === 'prism_sentinel' && e.attackKind === 'bolt') {
          const speed = 17.0;
          const d = Math.hypot(dx, dy, dz) || 1;
          state.projectiles.push({
            id: 'proj_' + state.tick + '_' + e.id,
            x: e.x,
            y: e.y + 1.5,
            z: e.z,
            vx: (dx / d) * speed,
            vy: ((dy + 0.5) / d) * speed,
            vz: (dz / d) * speed,
            radius: 0.45,
            telegraph: 'gold',
            fromPlayer: false,
            life: 2.8,
            damage: 1,
          });
          e.attackHitDone = true;
        }
      }
    } else if (e.aiState === 'attack') {
      if (e.kind === 'kite_drone' && e.diveTargetX !== undefined && e.diveTargetY !== undefined && e.diveTargetZ !== undefined) {
        const ddx = e.diveTargetX - e.x;
        const ddy = e.diveTargetY - e.y;
        const ddz = e.diveTargetZ - e.z;
        const dd = Math.hypot(ddx, ddy, ddz) || 1;
        const diveSpeed = 16.5;
        e.x += (ddx / dd) * Math.min(dd, diveSpeed * dt);
        e.y += (ddy / dd) * Math.min(dd, diveSpeed * dt);
        e.z += (ddz / dd) * Math.min(dd, diveSpeed * dt);
      }
      if (!e.attackHitDone) {
        const hitRange = e.attackKind === 'beam' ? 7.5 : e.kind === 'kite_drone' ? 3.2 : 3.6;
        if (distXZ <= hitRange && Math.abs(dy) < 2.6) {
          e.attackHitDone = true;
          damagePlayer(state, events, 1, e.telegraph, e.x, e.y + 1.0, e.z, () => {
            e.staggerTimer = TUNING.STAGGER_DURATION;
            e.aiState = 'stagger';
            e.telegraph = 'none';
          });
        }
      }
      if (e.aiTimer <= 0) {
        e.aiState = 'recover';
        e.telegraph = 'none';
        e.aiTimer = 0.85;
      }
    } else if (e.aiState === 'recover') {
      if (e.kind === 'kite_drone') {
        e.y += (e.homeY - e.y) * Math.min(1, dt * 4.5);
      }
      if (e.aiTimer <= 0) {
        e.aiState = 'idle';
        e.aiTimer = 0.45;
      }
    }
  }

  // Step projectiles
  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const pr = state.projectiles[i];
    pr.life -= dt;
    pr.x += pr.vx * dt;
    pr.y += pr.vy * dt;
    pr.z += pr.vz * dt;

    if (pr.life <= 0) {
      state.projectiles.splice(i, 1);
      continue;
    }

    if (!pr.fromPlayer) {
      const d = Math.hypot(pr.x - p.x, pr.y - (p.y + 1.0), pr.z - p.z);
      if (d <= pr.radius + TUNING.PLAYER_RADIUS + 0.35) {
        const res = damagePlayer(state, events, pr.damage, pr.telegraph, pr.x, pr.y, pr.z, () => {
          // Deflected amber bolt reflects back!
          pr.fromPlayer = true;
          pr.vx = -pr.vx * 1.4;
          pr.vy = -pr.vy * 1.4;
          pr.vz = -pr.vz * 1.4;
          pr.life = 2.0;
        });
        if (res !== 'deflected') {
          state.projectiles.splice(i, 1);
        }
      }
    } else {
      // Reflected bolt hits enemies
      for (const e of state.enemies) {
        if (!e.alive) continue;
        const d = Math.hypot(pr.x - e.x, pr.y - (e.y + 1.2), pr.z - e.z);
        if (d <= pr.radius + e.radius + 0.4) {
          e.hp -= 44;
          e.staggerTimer = TUNING.STAGGER_DURATION;
          e.hitFlash = 0.2;
          events.push({ type: 'hit_spark', x: e.x, y: e.y + 1.2, z: e.z, color: 'gold' });
          if (e.hp <= 0) {
            e.alive = false;
            if (e.id === 'enemy_z2_sentinel') state.flags.zone2SentinelDefeated = true;
            events.push({ type: 'kill_burst', x: e.x, y: e.y + 1.2, z: e.z, isBoss: false });
          }
          state.projectiles.splice(i, 1);
          break;
        }
      }
    }
  }
}
