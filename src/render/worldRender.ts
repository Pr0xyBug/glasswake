import * as THREE from 'three';
import type { SimState, ZoneId } from '../sim/types';
import { getBellWorldPos } from '../sim/world';
import type { AssetRegistry } from './assets';
import {
  createPainterlyMaterial,
  createStormOceanMaterial,
  createSunShaftMaterial,
} from './shader';

export class WorldRenderer {
  public readonly group = new THREE.Group();
  private zoneGroups: Record<ZoneId, THREE.Group> = {
    1: new THREE.Group(),
    2: new THREE.Group(),
    3: new THREE.Group(),
  };

  private stormOceanMat: THREE.ShaderMaterial;
  private stormOceanMesh: THREE.Mesh;
  private windUniforms = { uTime: { value: 0 }, uWind: { value: 0.35 } };

  private bellMeshes = new Map<string, { pivot: THREE.Group; light?: THREE.PointLight; zone: ZoneId }>();
  private lanternPivots: { pivot: THREE.Group; phase: number; light?: THREE.PointLight; zone: ZoneId }[] = [];
  private amphoraMeshes = new Map<string, THREE.Object3D>();
  private curtainMeshes = new Map<string, THREE.Object3D>();
  private beaconMeshes = new Map<string, { flame: THREE.Object3D | null; light: THREE.PointLight }>();
  private loreMeshes = new Map<string, THREE.Mesh>();
  private sluicePins: THREE.Object3D[] = [];
  private updraftRibbons: THREE.Mesh[] = [];

  constructor(state: SimState, assets: AssetRegistry, private isMobile: boolean) {
    this.group.add(this.zoneGroups[1], this.zoneGroups[2], this.zoneGroups[3]);

    const timberMat = createPainterlyMaterial({ color: 0x4b3b2f, rimColor: 0x7193a4, rimStrength: 0.25, roughness: 0.85 });
    const saltMat = createPainterlyMaterial({ color: 0x627c89, rimColor: 0x9bb8c7, rimStrength: 0.2, roughness: 0.92 });
    const copperMat = createPainterlyMaterial({ color: 0x2f4d47, rimColor: 0x7193a4, rimStrength: 0.34, metalness: 0.38, roughness: 0.55 });
    const glassFloorMat = createPainterlyMaterial({ color: 0x2d4a5a, rimColor: 0xffd275, rimStrength: 0.3, metalness: 0.22, roughness: 0.26 });
    const lanternGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffd275,
      emissive: new THREE.Color(0xf4a836),
      emissiveIntensity: 2.0,
    });
    const surfaceMat = { timber: timberMat, salt: saltMat, copper: copperMat, glass: glassFloorMat };

    // 1. Platforms (collision-matched base decks)
    for (const plat of state.platforms) {
      const w = plat.maxX - plat.minX;
      const h = plat.maxY - plat.minY;
      const d = plat.maxZ - plat.minZ;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), surfaceMat[plat.surface]);
      mesh.position.set((plat.minX + plat.maxX) * 0.5, (plat.minY + plat.maxY) * 0.5, (plat.minZ + plat.maxZ) * 0.5);
      mesh.receiveShadow = true;
      this.zoneGroups[plat.zone].add(mesh);
    }

    // 2. Modular 3D Environment GLBs — placed cleanly per zone for rich silhouette AND tight draw-call budget!
    const addEnv = (zone: ZoneId, key: string, x: number, y: number, z: number, ry = 0, scale = 1, isWind = false) => {
      const obj = assets.cloneStatic(key, {
        isMobile: this.isMobile,
        windUniforms: isWind ? this.windUniforms : undefined,
      });
      if (!obj) return null;
      obj.position.set(x, y, z);
      obj.rotation.y = ry;
      obj.scale.setScalar(scale);
      this.zoneGroups[zone].add(obj);
      return obj;
    };

    // --- ZONE 1: THE DRY SLIPWAY ---
    addEnv(1, 'chalk_pier_segment', 0, -1.98, -4, 0, 1.0);
    if (!this.isMobile) addEnv(1, 'chalk_pier_segment', 0, -1.98, -16, 0, 1.0);
    addEnv(1, 'chalk_pier_segment', 0, -1.58, -35, 0, 1.0);
    // Majestic chalk arches framing the slipway (z=-17 keeps Tamsin+Mara completely clear!)
    addEnv(1, 'chalk_arch', 0, 0, -17, 0, 1.35);
    if (!this.isMobile) addEnv(1, 'chalk_arch', 0, 0.4, -33, 0, 1.35);
    if (!this.isMobile) addEnv(1, 'chalk_arch', 0, 1.4, -46, 0, 1.35);
    // Storytelling props
    addEnv(1, 'tide_gauge', -7.2, 0, -12.5, Math.PI * 0.25, 1.15);
    addEnv(1, 'dry_skiff', 12.2, -2.4, -14.0, -0.42, 1.25);
    addEnv(1, 'bollard_post', -7.6, 0, -2.0, 0, 1.0);
    if (!this.isMobile) addEnv(1, 'bollard_post', 7.6, 0, -2.0, 0.8, 1.0);
    addEnv(1, 'wind_sail_banner', -7.8, 0, -18.5, Math.PI * 0.12, 1.2, true);
    if (!this.isMobile) addEnv(1, 'wind_sail_banner', 7.8, 0.4, -36.0, -Math.PI * 0.15, 1.2, true);

    // --- ZONE 2: THE PRISM AQUEDUCT ---
    addEnv(2, 'verdigris_bridge', 0, 1.8, -65, 0, 1.15);
    if (!this.isMobile) addEnv(2, 'verdigris_bridge', 0, 2.4, -84, 0, 1.15);
    if (!this.isMobile) addEnv(2, 'prism_tower', -9.2, 1.8, -72, 0.3, 1.05);
    addEnv(2, 'prism_tower', 9.2, 3.6, -106, -0.4, 1.05);
    addEnv(2, 'chalk_arch', 0, 3.6, -96, 0, 1.45);
    addEnv(2, 'sluice_gate', 0, 4.2, -134.5, 0, 1.25);
    addEnv(2, 'wind_sail_banner', -8.8, 3.6, -102, Math.PI * 0.1, 1.2, true);
    if (!this.isMobile) addEnv(2, 'wind_sail_banner', 8.8, 4.2, -124, -Math.PI * 0.12, 1.2, true);

    // --- ZONE 3: THE TIDAL LOCK ROTUNDA ---
    addEnv(3, 'prism_tower', -17.5, 2.0, -158, 0.5, 1.15);
    addEnv(3, 'prism_tower', 17.5, 2.0, -158, -0.5, 1.15);
    addEnv(3, 'chalk_arch', -16.5, 2.0, -174, Math.PI * 0.35, 1.35);
    addEnv(3, 'chalk_arch', 16.5, 2.0, -174, -Math.PI * 0.35, 1.35);

    // 3 Colossal Sluice-Gates / Pins holding back the Storm-Ocean Wall!
    for (const px of [-13, 0, 13]) {
      const gate = addEnv(3, 'sluice_gate', px, 2.0, -189, 0, 1.65);
      if (gate) this.sluicePins.push(gate);
    }

    // 3. Additive Volumetric Sun-Shaft Cones (1 per zone on mobile, 2 on desktop)
    const shaftMat = createSunShaftMaterial(0xffd275, 0.10);
    const shaftGeo = new THREE.CylinderGeometry(1.4, 4.6, 22, 12, 1, true);
    const shaftCoords: [ZoneId, number, number, number][] = [
      [1, -2, 9.5, -14],
      [2, 2, 12.5, -104],
      [3, 0, 14.0, -166],
    ];
    for (const [zId, x, y, z] of shaftCoords) {
      const shaft = new THREE.Mesh(shaftGeo, shaftMat);
      shaft.position.set(x, y, z);
      shaft.rotation.z = -0.24;
      shaft.rotation.x = 0.12;
      this.zoneGroups[zId].add(shaft);
    }

    // 4. Hanging Bronze Buoy-Bells (buoy_bell.glb: TOP PIVOT (0,0,0), hangs -2.20m in -Y!)
    let activeLights = 0;
    const maxLanternLights = isMobile ? 2 : 4;
    for (const b of state.bells) {
      const pivot = new THREE.Group();
      pivot.position.set(b.pivotX, b.pivotY, b.pivotZ);
      const bellModel = assets.cloneStatic('buoy_bell', { isMobile });
      if (bellModel) {
        // Scale rope length proportionally so bell hangs cleanly at Snap-Vault height
        const s = b.ropeLength / 2.2;
        bellModel.scale.set(1.1, s, 1.1);
        pivot.add(bellModel);
      }
      this.zoneGroups[b.zone].add(pivot);

      let light: THREE.PointLight | undefined;
      if (b.hasLantern && activeLights < maxLanternLights) {
        light = new THREE.PointLight(0xf4a836, 5.5, 16, 1.8);
        this.zoneGroups[b.zone].add(light);
        activeLights++;
      }
      this.bellMeshes.set(b.id, { pivot, light, zone: b.zone });
    }

    // 5. Swinging Hurricane Lanterns (hurricane_lantern.glb: TOP PIVOT (0,0,0), hangs -0.95m in -Y!)
    const lanternSpots: [ZoneId, number, number, number][] = [
      [1, -5.8, 3.8, -11.5],
      [1, 3.4, 4.8, -50.0],
      [2, -6.0, 5.2, -68.5],
      [3, -12.0, 6.2, -154.0],
    ];
    lanternSpots.forEach(([zId, x, y, z], idx) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, z);
      const lm = assets.cloneStatic('hurricane_lantern', { isMobile });
      if (lm) {
        lm.scale.setScalar(1.25);
        pivot.add(lm);
      }
      this.zoneGroups[zId].add(pivot);
      this.lanternPivots.push({ pivot, phase: idx * 1.4, zone: zId });
    });

    // 6. Breakable Salt-Glass Amphorae (keep every second amphora on mobile to save draw calls)
    state.amphorae.forEach((a, idx) => {
      if (isMobile && idx % 2 === 1) return;
      const m = assets.cloneStatic('salt_glass_amphora', { isMobile });
      if (m) {
        m.position.set(a.x, a.y, a.z);
        this.zoneGroups[a.zone].add(m);
        this.amphoraMeshes.set(a.id, m);
      }
    });

    // 7. Surge-Breakable Salt-Glass Curtains (salt_glass_curtain.glb)
    for (const c of state.curtains) {
      const m = assets.cloneStatic('salt_glass_curtain', { isMobile });
      if (m) {
        m.position.set(c.x, c.y - c.height * 0.5, c.z);
        m.scale.set(c.width / 4.0, c.height / 3.6, 1.0);
        this.zoneGroups[c.zone].add(m);
        this.curtainMeshes.set(c.id, m);
      }
    }

    // 8. Wind Updraft Ribbons
    const updraftMat = new THREE.MeshBasicMaterial({
      color: 0x9cd2e0,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (const u of state.updrafts) {
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(u.radius * 0.75, u.radius * 0.9, u.height, 12, 1, true), updraftMat);
      cyl.position.set(u.x, u.y + u.height * 0.5, u.z);
      this.zoneGroups[u.zone].add(cyl);
      this.updraftRibbons.push(cyl);
    }

    // 9. Beacons (beacon_brazier.glb — offset start brazier to x=4.0 so Mara spawns cleanly beside it!)
    for (const b of state.beacons) {
      const bx = b.id === 'beacon_start' ? 4.0 : b.x;
      const m = assets.cloneStatic('beacon_brazier', { isMobile });
      let flame: THREE.Object3D | null = null;
      if (m) {
        m.position.set(bx, b.y, b.z);
        flame = m.getObjectByName('beacon_flame') ?? null;
        if (flame) flame.visible = b.lit;
        this.zoneGroups[b.zone].add(m);
      }
      const light = new THREE.PointLight(0xffb84d, b.lit ? 6.5 : 0, 18, 1.7);
      light.position.set(b.x, b.y + 2.4, b.z);
      this.zoneGroups[b.zone].add(light);
      this.beaconMeshes.set(b.id, { flame, light });
    }

    // 10. Collectible Lore Item Glints
    const loreGeo = new THREE.OctahedronGeometry(0.28, 0);
    for (const item of state.loreItems) {
      const m = new THREE.Mesh(loreGeo, lanternGlowMat);
      m.position.set(item.x, item.y + 0.55, item.z);
      this.zoneGroups[item.zone].add(m);
      this.loreMeshes.set(item.id, m);
    }

    // 11. Zone 3 Towering Suspended Storm-Ocean Wall
    this.stormOceanMat = createStormOceanMaterial();
    this.stormOceanMesh = new THREE.Mesh(new THREE.PlaneGeometry(110, 56, 28, 16), this.stormOceanMat);
    this.stormOceanMesh.position.set(0, 24, -196);
    this.zoneGroups[3].add(this.stormOceanMesh);
  }

  public update(state: SimState, time: number): void {
    // STRICT ZONE VISIBILITY CULLING: keeps Desktop <= 180 and Mobile Landscape <= 110 draw calls!
    const z = state.zone;
    this.zoneGroups[1].visible = z === 1;
    this.zoneGroups[2].visible = z === 2;
    this.zoneGroups[3].visible = z === 3;

    // Wind cloth & ocean wall shaders
    this.windUniforms.uTime.value = time;
    this.windUniforms.uWind.value = state.windGustStrength;
    this.stormOceanMat.uniforms.uTime.value = time;
    this.stormOceanMat.uniforms.uRelease.value = state.flags.seaReturned ? Math.min(1, state.endingTimer * 0.35) : 0;

    if (state.flags.seaReturned) {
      this.stormOceanMesh.position.z = -196 + Math.min(12, state.endingTimer * 2.2);
    }

    // Swinging pendulum buoy-bells (with distance culling for tight draw-call budget!)
    for (const b of state.bells) {
      const entry = this.bellMeshes.get(b.id);
      if (!entry || !this.zoneGroups[entry.zone].visible) continue;
      const nearBell = Math.abs(b.pivotZ - state.player.z) < 40;
      entry.pivot.visible = nearBell;
      if (entry.light) entry.light.visible = nearBell;
      if (!nearBell) continue;
      entry.pivot.rotation.z = b.angle;
      const pulse = 1 + b.ringFlash * 0.18;
      entry.pivot.scale.set(pulse, 1, pulse);

      if (entry.light) {
        const pos = getBellWorldPos(b);
        entry.light.position.set(pos.x, pos.y - 0.5, pos.z);
        entry.light.intensity = 5.0 + Math.sin(time * 7.5 + b.pivotZ) * 0.6 + b.ringFlash * 6.0;
      }
    }

    // Swinging hurricane lanterns (distance culled)
    for (const lan of this.lanternPivots) {
      if (!this.zoneGroups[lan.zone].visible) continue;
      const nearLan = Math.abs(lan.pivot.position.z - state.player.z) < 38;
      lan.pivot.visible = nearLan;
      if (!nearLan) continue;
      lan.pivot.rotation.z = Math.sin(time * 2.1 + lan.phase) * (0.08 + state.windGustStrength * 0.16);
    }

    // Amphorae & curtains (distance culled)
    for (const a of state.amphorae) {
      const m = this.amphoraMeshes.get(a.id);
      if (m) m.visible = !a.broken && Math.abs(a.z - state.player.z) < 38;
    }
    for (const c of state.curtains) {
      const m = this.curtainMeshes.get(c.id);
      if (m) m.visible = !c.shattered;
    }

    // Updrafts
    for (let i = 0; i < this.updraftRibbons.length; i++) {
      this.updraftRibbons[i].rotation.y = time * 1.6 + i;
    }

    // Beacons (toggle beacon_flame + distance cull far beacons)
    for (const b of state.beacons) {
      const entry = this.beaconMeshes.get(b.id);
      if (!entry) continue;
      const nearB = Math.abs(b.z - state.player.z) < 42;
      if (entry.flame) {
        entry.flame.visible = b.lit && nearB;
        if (b.lit && nearB) entry.flame.rotation.y = time * 2.2;
      }
      entry.light.intensity = b.lit && nearB ? 6.5 + Math.sin(time * 8) * 0.7 : 0;
    }

    // Lore glints
    for (const item of state.loreItems) {
      const m = this.loreMeshes.get(item.id);
      if (!m) continue;
      m.visible = !item.collected;
      if (!item.collected) {
        m.rotation.y = time * 2.0;
        m.position.y = item.y + 0.58 + Math.sin(time * 3.2) * 0.1;
      }
    }

    // Sluice gates/pins break across Vesper-IX phases!
    for (let i = 0; i < this.sluicePins.length; i++) {
      this.sluicePins[i].visible = i >= state.boss.sluicePinsBroken;
    }
  }
}
