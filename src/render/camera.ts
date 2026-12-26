import * as THREE from 'three';
import type { Platform, SimState } from '../sim/types';
import { TUNING } from '../sim/tuning';

const CAM_XZ_MARGIN = 0.7;
const CAM_BOTTOM_MARGIN = 0.5;
const CAM_TOP_CLEARANCE = 1.35;

/**
 * GW-G18: Ensure the follow camera never enters any platform/aqueduct AABB or sits
 * buried inside overhead stone/salt geometry (especially during kill-plane falls &
 * the 1.05 s beacon respawn delay).
 */
export function clampCameraClearOfPlatforms(
  pos: THREE.Vector3,
  platforms: readonly Platform[],
  playerDead: boolean,
  playerY: number,
): void {
  const belowBasin = playerDead || playerY <= -1.5;
  let floorY = belowBasin ? 4.2 : -Infinity;

  for (const plat of platforms) {
    if (
      pos.x >= plat.minX - CAM_XZ_MARGIN &&
      pos.x <= plat.maxX + CAM_XZ_MARGIN &&
      pos.z >= plat.minZ - CAM_XZ_MARGIN &&
      pos.z <= plat.maxZ + CAM_XZ_MARGIN
    ) {
      if (belowBasin) {
        floorY = Math.max(floorY, plat.maxY + 2.2);
      } else if (pos.y >= plat.minY - CAM_BOTTOM_MARGIN && pos.y < plat.maxY + CAM_TOP_CLEARANCE) {
        floorY = Math.max(floorY, plat.maxY + CAM_TOP_CLEARANCE);
      }
    }
  }

  if (pos.y < floorY) {
    pos.y = floorY;
  }
}

export class KineticCamera {
  public yaw = 0;
  public pitch = 0.24;
  private currentPos = new THREE.Vector3(0, 4.5, 9.5);
  private currentLook = new THREE.Vector3(0, 1.5, -2);
  private shakeIntensity = 0;
  private reducedMotion = false;

  public setReducedMotion(v: boolean): void {
    this.reducedMotion = v;
  }

  public addShake(amount: number): void {
    if (this.reducedMotion) return;
    this.shakeIntensity = Math.min(1.0, Math.max(this.shakeIntensity, amount));
  }

  public snapTo(state: SimState): void {
    const p = state.player;
    this.yaw = 0;
    this.currentPos.set(p.x, p.y + 3.8, p.z + 8.6);
    clampCameraClearOfPlatforms(this.currentPos, state.platforms, p.dead, p.y);
    this.currentLook.set(p.x, p.y + 1.6, p.z - 2.0);
  }

  public orbit(dx: number, dy: number): void {
    this.yaw -= dx;
    this.pitch = Math.max(-0.15, Math.min(0.68, this.pitch + dy));
  }

  public updateTitleVista(camera: THREE.PerspectiveCamera, time: number): void {
    const sway = Math.sin(time * 0.28) * 2.4;
    camera.position.set(sway + 4.5, 5.2 + Math.sin(time * 0.4) * 0.25, 8.5);
    camera.lookAt(0, 2.1, -34);
    camera.fov = 52;
    camera.updateProjectionMatrix();
  }

  public updateGameplay(camera: THREE.PerspectiveCamera, state: SimState, dt: number): void {
    const p = state.player;
    const speedXZ = Math.hypot(p.vx, p.vz);

    // Speed-scaled FOV (54 deg run -> 64 deg Surge!)
    const targetFov = this.reducedMotion
      ? 55
      : p.surgeTimer > 0
        ? 64
        : 54 + Math.min(1, speedXZ / TUNING.RUN_SPEED) * 3.5;
    camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 10);
    camera.updateProjectionMatrix();

    // Directional velocity look-ahead
    const lookAheadX = p.dead ? 0 : p.vx * 0.14;
    const lookAheadZ = p.dead ? 0 : p.vz * 0.14;

    // Gentle Boss Intro / active boss soft-framing
    let bossBiasX = 0;
    let bossBiasZ = 0;
    let dist = 8.4;
    let height = 3.4;
    if (state.boss.active && !state.boss.defeated) {
      bossBiasX = (state.boss.x - p.x) * 0.22;
      bossBiasZ = (state.boss.z - p.z) * 0.22;
      dist = state.boss.aiState === 'wake' ? 7.2 : 9.8;
      height = 4.2;
    }

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const desiredPos = new THREE.Vector3(
      p.x + sinY * dist * Math.cos(this.pitch) + lookAheadX * 0.3,
      p.y + height + Math.sin(this.pitch) * dist * 0.65,
      p.z + cosY * dist * Math.cos(this.pitch) + lookAheadZ * 0.3,
    );
    clampCameraClearOfPlatforms(desiredPos, state.platforms, p.dead, p.y);

    const lookY = p.dead || p.y <= -1.5 ? Math.max(1.2, p.y + 3.2) : p.y + 1.55;
    const desiredLook = new THREE.Vector3(
      p.x + lookAheadX + bossBiasX,
      lookY,
      p.z + lookAheadZ + bossBiasZ - 1.2,
    );

    const smooth = Math.min(1, dt * 12);
    this.currentPos.lerp(desiredPos, smooth);
    clampCameraClearOfPlatforms(this.currentPos, state.platforms, p.dead, p.y);
    this.currentLook.lerp(desiredLook, smooth);

    // Screen shake decay
    let sx = 0;
    let sy = 0;
    if (this.shakeIntensity > 0.005) {
      const mag = this.shakeIntensity * 0.45;
      sx = (Math.random() - 0.5) * mag;
      sy = (Math.random() - 0.5) * mag;
      this.shakeIntensity *= Math.pow(0.04, dt);
    } else {
      this.shakeIntensity = 0;
    }

    const finalY = this.currentPos.y + sy;
    const finalPos = new THREE.Vector3(this.currentPos.x + sx, finalY, this.currentPos.z);
    clampCameraClearOfPlatforms(finalPos, state.platforms, p.dead, p.y);

    camera.position.copy(finalPos);
    camera.lookAt(this.currentLook.x, this.currentLook.y, this.currentLook.z);
  }
}
