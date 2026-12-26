import * as THREE from 'three';
import type { Platform, SimState } from '../sim/types';
import { TUNING } from '../sim/tuning';

const CAM_XZ_MARGIN = 0.7;
const CAM_BOTTOM_MARGIN = 0.5;
const CAM_TOP_CLEARANCE = 1.35;
const UNDER_BRIDGE_SOFFIT_CLEARANCE = 0.35;
const UNDER_BRIDGE_FLOOR_CLEARANCE = 0.5;

interface ChalkArchFootprint {
  z: number;
  halfZ: number;
  innerX: number;
  outerX: number;
}

// Mirrors worldRender.ts chalk_arch placements (raw GLB X: ±3.0, Z: ±1.0)
// so the camera smoothly pulls through the open central archway without touching worldRender.ts.
const CHALK_ARCH_FOOTPRINTS: readonly ChalkArchFootprint[] = [
  { z: -20.5, halfZ: 1.35, innerX: 2.2, outerX: 4.35 },
  { z: -33.0, halfZ: 1.35, innerX: 2.2, outerX: 4.35 },
  { z: -46.0, halfZ: 1.35, innerX: 2.2, outerX: 4.35 },
  { z: -96.0, halfZ: 1.45, innerX: 2.35, outerX: 4.85 },
];

/**
 * GW-QA-R6-01: Returns the lowest overhead platform soffit (minY) above an alive player
 * standing in the salt basin (y <= -1.5), or null if no overhead deck covers (x, z).
 */
export function findOverheadSoffitMinY(
  x: number,
  z: number,
  playerY: number,
  platforms: readonly Platform[],
): number | null {
  let lowestMinY = Infinity;
  for (const plat of platforms) {
    if (
      x >= plat.minX - CAM_XZ_MARGIN &&
      x <= plat.maxX + CAM_XZ_MARGIN &&
      z >= plat.minZ - CAM_XZ_MARGIN &&
      z <= plat.maxZ + CAM_XZ_MARGIN &&
      plat.minY >= playerY + 0.7
    ) {
      lowestMinY = Math.min(lowestMinY, plat.minY);
    }
  }
  return Number.isFinite(lowestMinY) ? lowestMinY : null;
}

/**
 * GW-G18 + GW-QA-R6-01:
 * - When dead, keep the follow camera elevated cleanly above all platform/aqueduct AABBs
 *   during kill-plane falls & the 1.05 s beacon respawn delay.
 * - When alive under an overhead deck in the salt basin (playerY <= -1.5), keep the camera
 *   inside the clear under-bridge corridor below the soffit so Mara stays visible instead of
 *   being occluded behind the opaque bridge deck.
 */
export function clampCameraClearOfPlatforms(
  pos: THREE.Vector3,
  platforms: readonly Platform[],
  playerDead: boolean,
  playerY: number,
): void {
  if (playerDead) {
    let floorY = 4.2;
    for (const plat of platforms) {
      if (
        pos.x >= plat.minX - CAM_XZ_MARGIN &&
        pos.x <= plat.maxX + CAM_XZ_MARGIN &&
        pos.z >= plat.minZ - CAM_XZ_MARGIN &&
        pos.z <= plat.maxZ + CAM_XZ_MARGIN
      ) {
        floorY = Math.max(floorY, plat.maxY + 2.2);
      }
    }
    if (pos.y < floorY) pos.y = floorY;
    return;
  }

  // Alive in the salt basin under an overhead bridge/aqueduct: stay in the clear under-soffit corridor.
  if (playerY <= -1.5) {
    const overheadMinY = findOverheadSoffitMinY(pos.x, pos.z, playerY, platforms);
    if (overheadMinY !== null) {
      const maxUnderY = overheadMinY - UNDER_BRIDGE_SOFFIT_CLEARANCE;
      const minUnderY = playerY + UNDER_BRIDGE_FLOOR_CLEARANCE;
      if (maxUnderY >= minUnderY) {
        pos.y = Math.max(minUnderY, Math.min(pos.y, maxUnderY));
        return;
      }
    }
  }

  let floorY = -Infinity;
  for (const plat of platforms) {
    if (
      pos.x >= plat.minX - CAM_XZ_MARGIN &&
      pos.x <= plat.maxX + CAM_XZ_MARGIN &&
      pos.z >= plat.minZ - CAM_XZ_MARGIN &&
      pos.z <= plat.maxZ + CAM_XZ_MARGIN
    ) {
      if (pos.y >= plat.minY - CAM_BOTTOM_MARGIN && pos.y < plat.maxY + CAM_TOP_CLEARANCE) {
        floorY = Math.max(floorY, plat.maxY + CAM_TOP_CLEARANCE);
      }
    }
  }

  if (pos.y < floorY) {
    pos.y = floorY;
  }
}

/**
 * GW-QA-R6-02: Gently pull camera X inward toward the open central archway whenever the
 * camera or its sightline to Mara would pass through a chalk_arch side pillar (e.g. x=-4 at z=-96).
 */
export function clampCameraClearOfArchPillars(
  pos: THREE.Vector3,
  playerX: number,
  playerZ: number,
): void {
  const zFalloff = 3.2;
  for (const arch of CHALK_ARCH_FOOTPRINTS) {
    const camDz = Math.abs(pos.z - arch.z);
    const camInPillarBand = camDz <= arch.halfZ + zFalloff;

    // Also detect when the arch sits on/near the sightline between camera and player
    const sightMinZ = Math.min(pos.z, playerZ) - 1.5;
    const sightMaxZ = Math.max(pos.z, playerZ) + 1.5;
    const sightCrossesArch = arch.z >= sightMinZ && arch.z <= sightMaxZ;

    if (!camInPillarBand && !sightCrossesArch) continue;

    // Sample X at the arch plane along the camera->player sightline (or camera X directly)
    let sampleX = pos.x;
    const dz = pos.z - playerZ;
    if (sightCrossesArch && Math.abs(dz) > 0.01) {
      const t = Math.max(0, Math.min(1, (arch.z - playerZ) / dz));
      sampleX = playerX + (pos.x - playerX) * t;
    }

    const absCamX = Math.abs(pos.x);
    const absSampleX = Math.abs(sampleX);
    const hitsPillar =
      (absCamX >= arch.innerX - 0.35 && absCamX <= arch.outerX + 0.45) ||
      (absSampleX >= arch.innerX - 0.35 && absSampleX <= arch.outerX + 0.45);
    if (!hitsPillar) continue;

    // Full pull when camera is inside the pillar Z footprint or sightline crosses the arch
    let weight = 1;
    if (!sightCrossesArch && camDz > arch.halfZ + 0.6) {
      weight = Math.max(0, 1 - (camDz - (arch.halfZ + 0.6)) / (zFalloff - 0.6));
    }
    const sign = pos.x === 0 ? Math.sign(playerX || -1) : Math.sign(pos.x);
    const safeInnerX = sign * (arch.innerX - 0.7);
    if (Math.abs(pos.x) > Math.abs(safeInnerX)) {
      pos.x = pos.x + (safeInnerX - pos.x) * weight;
    }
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
    const underBridge =
      !p.dead &&
      p.y <= -1.5 &&
      findOverheadSoffitMinY(p.x, p.z, p.y, state.platforms) !== null;
    if (underBridge) {
      this.currentPos.set(p.x, p.y + 0.95, p.z + 4.6);
    } else {
      this.currentPos.set(p.x, p.y + 3.8, p.z + 8.6);
    }
    clampCameraClearOfArchPillars(this.currentPos, p.x, p.z);
    clampCameraClearOfPlatforms(this.currentPos, state.platforms, p.dead, p.y);
    this.currentLook.set(p.x, underBridge ? p.y + 1.0 : p.y + 1.6, p.z - (underBridge ? 0.6 : 2.0));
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

    // GW-QA-R6-01: When alive under an overhead aqueduct/pier deck in the salt basin,
    // pull the camera closer in the clear under-bridge corridor so Mara stays cleanly visible.
    const aliveUnderBridge =
      !p.dead &&
      p.y <= -1.5 &&
      (findOverheadSoffitMinY(p.x, p.z, p.y, state.platforms) !== null ||
        findOverheadSoffitMinY(p.x + sinY * 4.6, p.z + cosY * 4.6, p.y, state.platforms) !== null);

    let desiredPos: THREE.Vector3;
    if (aliveUnderBridge) {
      const underDist = 4.6;
      desiredPos = new THREE.Vector3(
        p.x + sinY * underDist + lookAheadX * 0.2,
        p.y + 0.95,
        p.z + cosY * underDist + lookAheadZ * 0.2,
      );
    } else {
      desiredPos = new THREE.Vector3(
        p.x + sinY * dist * Math.cos(this.pitch) + lookAheadX * 0.3,
        p.y + height + Math.sin(this.pitch) * dist * 0.65,
        p.z + cosY * dist * Math.cos(this.pitch) + lookAheadZ * 0.3,
      );
    }
    clampCameraClearOfArchPillars(desiredPos, p.x, p.z);
    clampCameraClearOfPlatforms(desiredPos, state.platforms, p.dead, p.y);

    const lookY = p.dead
      ? Math.max(1.2, p.y + 3.2)
      : aliveUnderBridge
        ? p.y + 1.0
        : p.y + 1.55;
    const desiredLook = new THREE.Vector3(
      p.x + lookAheadX + bossBiasX,
      lookY,
      p.z + lookAheadZ + bossBiasZ - (aliveUnderBridge ? 0.6 : 1.2),
    );

    const smooth = Math.min(1, dt * 12);
    this.currentPos.lerp(desiredPos, smooth);
    clampCameraClearOfArchPillars(this.currentPos, p.x, p.z);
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
    clampCameraClearOfArchPillars(finalPos, p.x, p.z);
    clampCameraClearOfPlatforms(finalPos, state.platforms, p.dead, p.y);

    camera.position.copy(finalPos);
    camera.lookAt(this.currentLook.x, this.currentLook.y, this.currentLook.z);
  }
}
