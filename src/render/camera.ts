import * as THREE from 'three';
import type { Platform, SimState } from '../sim/types';
import { TUNING } from '../sim/tuning';

const CAM_XZ_MARGIN = 0.7;
const CAM_BOTTOM_MARGIN = 0.5;
const CAM_TOP_CLEARANCE = 1.35;
const UNDER_BRIDGE_SOFFIT_CLEARANCE = 0.35;
const UNDER_BRIDGE_FLOOR_CLEARANCE = 0.5;

export interface CameraObstacleAabb {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

interface ChalkArchFootprint {
  id: string;
  z: number;
  baseY: number;
  topY: number;
  halfZ: number;
  innerX: number;
  outerX: number;
}

// Mirrors worldRender.ts chalk_arch placements (raw GLB X: ±3.0, Z: ±1.0)
// so camera position & 3D sightline clear side pillars without touching worldRender.ts.
const CHALK_ARCH_FOOTPRINTS: readonly ChalkArchFootprint[] = [
  { id: 'arch_z1_1', z: -20.5, baseY: 0.0, topY: 9.2, halfZ: 1.35, innerX: 2.2, outerX: 4.15 },
  { id: 'arch_z1_2', z: -33.0, baseY: 0.4, topY: 9.6, halfZ: 1.35, innerX: 2.2, outerX: 4.15 },
  { id: 'arch_z1_3', z: -46.0, baseY: 1.4, topY: 10.6, halfZ: 1.35, innerX: 2.2, outerX: 4.15 },
  { id: 'arch_z2_1', z: -96.0, baseY: 3.6, topY: 13.5, halfZ: 1.45, innerX: 2.35, outerX: 4.45 },
];

export const CHALK_ARCH_PILLAR_AABBS: readonly CameraObstacleAabb[] = CHALK_ARCH_FOOTPRINTS.flatMap((a) => [
  {
    id: `${a.id}_left`,
    minX: -a.outerX,
    maxX: -a.innerX,
    minY: a.baseY,
    maxY: a.topY,
    minZ: a.z - a.halfZ,
    maxZ: a.z + a.halfZ,
  },
  {
    id: `${a.id}_right`,
    minX: a.innerX,
    maxX: a.outerX,
    minY: a.baseY,
    maxY: a.topY,
    minZ: a.z - a.halfZ,
    maxZ: a.z + a.halfZ,
  },
]);

// GW-QA-R7-01: Mirrors worldRender.ts decorative prism_tower masonry plinths (BoxGeometry(4.6, 10, 4.6) at y - 5)
// without touching worldRender.ts.
export const DECORATIVE_PLINTH_AABBS: readonly CameraObstacleAabb[] = [
  { id: 'plinth_z2_west', minX: -11.5, maxX: -6.9, minY: -8.2, maxY: 1.8, minZ: -74.3, maxZ: -69.7 },
  { id: 'plinth_z2_east', minX: 6.9, maxX: 11.5, minY: -6.4, maxY: 3.6, minZ: -108.3, maxZ: -103.7 },
  { id: 'plinth_z3_west', minX: -19.8, maxX: -15.2, minY: -8.0, maxY: 2.0, minZ: -160.3, maxZ: -155.7 },
  { id: 'plinth_z3_east', minX: 15.2, maxX: 19.8, minY: -8.0, maxY: 2.0, minZ: -160.3, maxZ: -155.7 },
];

/**
 * Slab-method 3D segment vs AABB intersection test.
 * Returns earliest entry t in [tStart, tEnd] where segment a -> b intersects box (expanded by pad),
 * or null if completely clear.
 */
export function segmentIntersectsAabb(
  a: THREE.Vector3,
  b: THREE.Vector3,
  box: CameraObstacleAabb,
  pad = 0,
  tStart = 0,
  tEnd = 1,
): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  let tMin = tStart;
  let tMax = tEnd;

  const slabs: [number, number, number, number][] = [
    [a.x, dx, box.minX - pad, box.maxX + pad],
    [a.y, dy, box.minY - pad, box.maxY + pad],
    [a.z, dz, box.minZ - pad, box.maxZ + pad],
  ];

  for (const [origin, dir, minB, maxB] of slabs) {
    if (Math.abs(dir) < 1e-8) {
      if (origin < minB || origin > maxB) return null;
    } else {
      let t1 = (minB - origin) / dir;
      let t2 = (maxB - origin) / dir;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return null;
    }
  }
  return tMin;
}

function pointInsideAabb(p: THREE.Vector3, box: CameraObstacleAabb, pad = 0): boolean {
  return (
    p.x >= box.minX - pad &&
    p.x <= box.maxX + pad &&
    p.y >= box.minY - pad &&
    p.y <= box.maxY + pad &&
    p.z >= box.minZ - pad &&
    p.z <= box.maxZ + pad
  );
}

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
 * GW-QA-R6-02 + GW-QA-R7-01:
 * Resolves camera position AND the 3D sightline segment (target -> pos) against all
 * chalk_arch pillar AABBs and decorative prism_tower plinth AABBs (plus nearby platforms
 * when alive in the salt basin). Tries clean lateral offsets first and falls back to
 * spring-arm pull-in so there is zero AABB occlusion between lens and Mara.
 */
export function resolveCameraSightline(
  pos: THREE.Vector3,
  playerX: number,
  playerY: number,
  playerZ: number,
  playerDead: boolean,
  platforms: readonly Platform[],
): void {
  if (playerDead) return;

  // Keep sightline target strictly below any overhead soffit when alive in the salt basin
  const overheadAtPlayer = playerY <= -1.5 ? findOverheadSoffitMinY(playerX, playerZ, playerY, platforms) : null;
  const targetY =
    overheadAtPlayer !== null
      ? Math.min(playerY + 0.85, overheadAtPlayer - UNDER_BRIDGE_SOFFIT_CLEARANCE)
      : playerY + 1.15;
  const target = new THREE.Vector3(playerX, targetY, playerZ);

  const obstacles: CameraObstacleAabb[] = [
    ...CHALK_ARCH_PILLAR_AABBS,
    ...DECORATIVE_PLINTH_AABBS,
  ];
  if (playerY <= -1.5) {
    for (const plat of platforms) {
      if (plat.maxY > playerY + 0.25) {
        obstacles.push(plat);
      }
    }
  }

  const findBlockingHit = (cand: THREE.Vector3): { box: CameraObstacleAabb; t: number } | null => {
    let best: { box: CameraObstacleAabb; t: number } | null = null;
    for (const box of obstacles) {
      // Use tighter 0.12 m pad for overhead/adjacent platforms (already given 0.35 m soffit clearance)
      const isProp = !box.id.startsWith('z');
      const insidePad = isProp ? 0.35 : 0.12;
      if (pointInsideAabb(cand, box, insidePad)) {
        return { box, t: 0.05 };
      }
      if (pointInsideAabb(target, box, 0.05)) {
        const t = segmentIntersectsAabb(target, cand, box, 0.05, 0.35, 1.0);
        if (t !== null && (best === null || t < best.t)) {
          best = { box, t };
        }
        continue;
      }
      const t = segmentIntersectsAabb(target, cand, box, isProp ? 0.12 : 0.05, 0.02, 1.0);
      if (t !== null && (best === null || t < best.t)) {
        best = { box, t };
      }
    }
    return best;
  };

  const firstHit = findBlockingHit(pos);
  if (!firstHit) return;

  const hitBox = firstHit.box;
  const boxCenterX = (hitBox.minX + hitBox.maxX) * 0.5;
  const innerX = boxCenterX < 0 ? hitBox.maxX + 0.75 : hitBox.minX - 0.75;
  const outerX = boxCenterX < 0 ? hitBox.minX - 0.95 : hitBox.maxX + 0.95;

  const preferOuter = Math.abs(playerX - outerX) < Math.abs(playerX - innerX);
  const lateralXs = preferOuter ? [outerX, innerX] : [innerX, outerX];

  const candidates: THREE.Vector3[] = [];
  for (const lx of lateralXs) {
    candidates.push(new THREE.Vector3(lx, pos.y, pos.z));
    candidates.push(
      new THREE.Vector3(
        lx,
        playerY <= -1.5 ? pos.y : THREE.MathUtils.lerp(target.y + 0.8, pos.y, 0.55),
        THREE.MathUtils.lerp(target.z, pos.z, 0.52),
      ),
    );
    candidates.push(
      new THREE.Vector3(
        lx,
        playerY <= -1.5 ? pos.y : THREE.MathUtils.lerp(target.y + 0.6, pos.y, 0.35),
        THREE.MathUtils.lerp(target.z, pos.z, 0.30),
      ),
    );
    // Side-on shoulder clearance on Mara's own Z side when she stands just behind a pillar face (e.g. z=-97.5)
    candidates.push(
      new THREE.Vector3(
        lx,
        playerY <= -1.5 ? pos.y : target.y + 1.35,
        Math.min(target.z, hitBox.minZ - 0.55),
      ),
    );
    candidates.push(
      new THREE.Vector3(
        lx,
        playerY <= -1.5 ? pos.y : target.y + 1.35,
        Math.max(target.z, hitBox.maxZ + 0.55),
      ),
    );
  }

  for (const cand of candidates) {
    clampCameraClearOfPlatforms(cand, platforms, playerDead, playerY);
    if (!findBlockingHit(cand)) {
      pos.copy(cand);
      return;
    }
  }

  // Spring-arm fallback: pull camera strictly in front of the nearest blocking AABB along target -> pos
  const safeT = Math.max(0.05, Math.min(firstHit.t - 0.06, 0.92));
  pos.lerpVectors(target, pos, safeT);
  clampCameraClearOfPlatforms(pos, platforms, playerDead, playerY);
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
    clampCameraClearOfPlatforms(this.currentPos, state.platforms, p.dead, p.y);
    resolveCameraSightline(this.currentPos, p.x, p.y, p.z, p.dead, state.platforms);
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
    clampCameraClearOfPlatforms(desiredPos, state.platforms, p.dead, p.y);
    resolveCameraSightline(desiredPos, p.x, p.y, p.z, p.dead, state.platforms);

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
    clampCameraClearOfPlatforms(this.currentPos, state.platforms, p.dead, p.y);
    resolveCameraSightline(this.currentPos, p.x, p.y, p.z, p.dead, state.platforms);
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
    resolveCameraSightline(finalPos, p.x, p.y, p.z, p.dead, state.platforms);

    camera.position.copy(finalPos);
    camera.lookAt(this.currentLook.x, this.currentLook.y, this.currentLook.z);
  }
}
