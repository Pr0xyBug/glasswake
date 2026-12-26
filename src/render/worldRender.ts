import * as THREE from 'three';
import type { SimState } from '../sim/types';
import { getBellWorldPos } from '../sim/world';
import {
  createPainterlyMaterial,
  createStormOceanMaterial,
  createSunShaftMaterial,
  createWindClothMaterial,
} from './shader';

export class WorldRenderer {
  public readonly group = new THREE.Group();

  private stormOceanMat: THREE.ShaderMaterial;
  private stormOceanMesh: THREE.Mesh;
  private clothMat: THREE.ShaderMaterial;

  private bellMeshes = new Map<string, { bell: THREE.Group; chain: THREE.Mesh; light?: THREE.PointLight }>();
  private amphoraInst!: THREE.InstancedMesh;
  private ampDummy = new THREE.Object3D();
  private ampZero = new THREE.Matrix4().makeScale(0, 0, 0);
  private curtainMeshes = new Map<string, THREE.Mesh>();
  private beaconMeshes = new Map<string, { flame: THREE.Mesh; light: THREE.PointLight }>();
  private loreMeshes = new Map<string, THREE.Mesh>();
  private sluicePins: THREE.Mesh[] = [];
  private updraftRibbons: THREE.Mesh[] = [];

  constructor(state: SimState, isMobile: boolean) {
    // 70 / 20 / 10 Palette materials
    const timberMat = createPainterlyMaterial({ color: 0x4b3b2f, rimColor: 0x7193a4, rimStrength: 0.28, roughness: 0.85 });
    const saltMat = createPainterlyMaterial({ color: 0x627c89, rimColor: 0x9bb8c7, rimStrength: 0.22, roughness: 0.92 });
    const copperMat = createPainterlyMaterial({ color: 0x2f4d47, rimColor: 0x7193a4, rimStrength: 0.36, metalness: 0.38, roughness: 0.55 });
    const glassFloorMat = createPainterlyMaterial({ color: 0x2d4a5a, rimColor: 0xffd275, rimStrength: 0.32, metalness: 0.22, roughness: 0.26 });
    const chalkMat = createPainterlyMaterial({ color: 0x7a95a3, rimColor: 0xb6ccd6, rimStrength: 0.30, roughness: 0.82 });
    const brassMat = createPainterlyMaterial({ color: 0xc9923b, rimColor: 0xffd275, rimStrength: 0.45, metalness: 0.65, roughness: 0.32 });
    const lanternGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffd275,
      emissive: new THREE.Color(0xf4a836),
      emissiveIntensity: 2.0, // > 1.0 selective bloom!
    });

    const surfaceMat = {
      timber: timberMat,
      salt: saltMat,
      copper: copperMat,
      glass: glassFloorMat,
    };

    // 1. Platforms (14 meshes total — low draw-call!)
    for (const plat of state.platforms) {
      const w = plat.maxX - plat.minX;
      const h = plat.maxY - plat.minY;
      const d = plat.maxZ - plat.minZ;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), surfaceMat[plat.surface]);
      mesh.position.set((plat.minX + plat.maxX) * 0.5, (plat.minY + plat.maxY) * 0.5, (plat.minZ + plat.maxZ) * 0.5);
      mesh.receiveShadow = true;
      mesh.castShadow = !isMobile;
      this.group.add(mesh);
    }

    // 2. Instanced Architectural Kit (chalk arches, pier pilings, aqueduct columns) -> 2 draw calls total!
    const dummy = new THREE.Object3D();
    const pillarPositions: [number, number, number, number, number][] = [];
    // Zone 1 tilted boatyard arches & pilings
    for (let z = 2; z >= -52; z -= 9) {
      pillarPositions.push([-8.5, 2.5, z, 0.9, 10]);
      pillarPositions.push([8.5, 2.5, z, 0.9, 10]);
    }
    // Zone 2 prism aqueduct columns
    for (let z = -60; z >= -132; z -= 10) {
      pillarPositions.push([-9.5, 5.5, z, 1.2, 14]);
      pillarPositions.push([9.5, 5.5, z, 1.2, 14]);
    }
    // Zone 3 rotunda perimeter colonnade
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + Math.PI / 12;
      // Keep north/south rotunda sightlines open
      if (Math.abs(Math.cos(a)) < 0.35 && Math.sin(a) > 0.5) continue;
      pillarPositions.push([Math.cos(a) * 19.5, 7.5, -166 + Math.sin(a) * 19.5, 1.35, 16]);
    }

    const pillarInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.55, 0.72, 1, 7), chalkMat, pillarPositions.length);
    const initColor = new THREE.Color(0xffffff);
    pillarInst.setColorAt(0, initColor);
    if (pillarInst.instanceColor) pillarInst.instanceColor.needsUpdate = true;
    pillarPositions.forEach(([x, y, z, r, h], i) => {
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, 0, (i % 5 === 0 ? 0.05 : -0.03));
      dummy.scale.set(r, h, r);
      dummy.updateMatrix();
      pillarInst.setMatrixAt(i, dummy.matrix);
      pillarInst.setColorAt(i, i % 3 === 0 ? new THREE.Color(0x88a4b2) : new THREE.Color(0x6d8997));
    });
    pillarInst.instanceMatrix.needsUpdate = true;
    if (pillarInst.instanceColor) pillarInst.instanceColor.needsUpdate = true;
    pillarInst.receiveShadow = true;
    this.group.add(pillarInst);

    // Instanced overhead arch lintels (1 draw call!)
    const lintelZs = [-10, -26, -43, -64, -84, -104, -124, -142];
    const lintelInst = new THREE.InstancedMesh(new THREE.BoxGeometry(19.5, 1.2, 1.4), copperMat, lintelZs.length);
    lintelInst.setColorAt(0, initColor);
    if (lintelInst.instanceColor) lintelInst.instanceColor.needsUpdate = true;
    lintelZs.forEach((z, i) => {
      const y = z > -55 ? 8.0 : z > -135 ? 11.4 : 12.8;
      dummy.position.set(0, y, z);
      dummy.rotation.set(0, 0, (i % 2 === 0 ? 0.03 : -0.03));
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lintelInst.setMatrixAt(i, dummy.matrix);
      lintelInst.setColorAt(i, initColor);
    });
    lintelInst.instanceMatrix.needsUpdate = true;
    if (lintelInst.instanceColor) lintelInst.instanceColor.needsUpdate = true;
    this.group.add(lintelInst);

    // 3. Billowing Vertex-Cloth Sail Banners (traveling wind gusts!)
    this.clothMat = createWindClothMaterial(0xc5beb0);
    const sailGeo = new THREE.PlaneGeometry(2.6, 5.0, 6, 10);
    const sailPositions: [number, number, number][] = [
      [-8.2, 5.2, -10],
      [8.2, 5.2, -26],
      [-8.2, 5.6, -43],
      [9.0, 8.2, -64],
      [-9.0, 8.6, -104],
      [9.0, 8.6, -124],
    ];
    for (const [x, y, z] of sailPositions) {
      const sail = new THREE.Mesh(sailGeo, this.clothMat);
      sail.position.set(x, y, z);
      this.group.add(sail);
    }

    // 4. Additive Volumetric Sun-Shaft Cones
    const shaftMat = createSunShaftMaterial(0xffd275, 0.11);
    const shaftGeo = new THREE.CylinderGeometry(1.4, 4.6, 22, 12, 1, true);
    const shaftCoords: [number, number, number][] = [
      [-2, 9.5, -14],
      [3, 10.5, -48],
      [-3, 12.0, -82],
      [2, 13.0, -112],
      [0, 14.0, -166],
    ];
    for (const [x, y, z] of shaftCoords) {
      const shaft = new THREE.Mesh(shaftGeo, shaftMat);
      shaft.position.set(x, y, z);
      shaft.rotation.z = -0.24;
      shaft.rotation.x = 0.12;
      this.group.add(shaft);
    }

    // 5. Hanging Bronze Buoy-Bells with Real Pendulum Physics & Live Moving Hurricane Lantern Point Lights!
    const bellGeo = new THREE.ConeGeometry(0.62, 0.95, 10);
    const chainGeo = new THREE.CylinderGeometry(0.04, 0.04, 1, 6);
    const lanternGeo = new THREE.OctahedronGeometry(0.26, 0);
    let activeLights = 0;
    const maxLanternLights = isMobile ? 2 : 4;

    for (const b of state.bells) {
      const bellGroup = new THREE.Group();
      const bellMesh = new THREE.Mesh(bellGeo, brassMat);
      bellGroup.add(bellMesh);

      if (b.hasLantern) {
        const lan = new THREE.Mesh(lanternGeo, lanternGlowMat);
        lan.position.y = -0.62;
        bellGroup.add(lan);
      }

      const chain = new THREE.Mesh(chainGeo, brassMat);
      chain.scale.y = b.ropeLength;
      this.group.add(bellGroup, chain);

      let light: THREE.PointLight | undefined;
      if (b.hasLantern && activeLights < maxLanternLights) {
        light = new THREE.PointLight(0xf4a836, 5.5, 16, 1.8);
        this.group.add(light);
        activeLights++;
      }
      this.bellMeshes.set(b.id, { bell: bellGroup, chain, light });
    }

    // 6. Breakable Salt-Glass Amphorae (single InstancedMesh -> 1 draw call!)
    const ampGeo = new THREE.CylinderGeometry(0.22, 0.34, 0.95, 8);
    const ampMat = createPainterlyMaterial({ color: 0x7cb0bd, rimColor: 0xffd275, rimStrength: 0.45, roughness: 0.28, metalness: 0.15 });
    this.amphoraInst = new THREE.InstancedMesh(ampGeo, ampMat, state.amphorae.length);
    this.amphoraInst.setColorAt(0, initColor);
    if (this.amphoraInst.instanceColor) this.amphoraInst.instanceColor.needsUpdate = true;
    state.amphorae.forEach((a, i) => {
      this.ampDummy.position.set(a.x, a.y + 0.48, a.z);
      this.ampDummy.scale.setScalar(1);
      this.ampDummy.updateMatrix();
      this.amphoraInst.setMatrixAt(i, this.ampDummy.matrix);
      this.amphoraInst.setColorAt(i, initColor);
    });
    this.amphoraInst.instanceMatrix.needsUpdate = true;
    if (this.amphoraInst.instanceColor) this.amphoraInst.instanceColor.needsUpdate = true;
    this.group.add(this.amphoraInst);

    // 7. Dash-Through Salt-Glass Curtains
    const curtainMat = new THREE.MeshStandardMaterial({
      color: 0x9cd2e0,
      emissive: new THREE.Color(0x52a8b8),
      emissiveIntensity: 0.75,
      transparent: true,
      opacity: 0.48,
      roughness: 0.15,
      side: THREE.DoubleSide,
    });
    for (const c of state.curtains) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(c.width, c.height, c.depth), curtainMat);
      m.position.set(c.x, c.y, c.z);
      this.group.add(m);
      this.curtainMeshes.set(c.id, m);
    }

    // 8. Wind Updraft Ribbons
    const updraftMat = new THREE.MeshBasicMaterial({
      color: 0x9cd2e0,
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (const u of state.updrafts) {
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(u.radius * 0.75, u.radius * 0.9, u.height, 12, 1, true), updraftMat);
      cyl.position.set(u.x, u.y + u.height * 0.5, u.z);
      this.group.add(cyl);
      this.updraftRibbons.push(cyl);
    }

    // 9. Beacons (Checkpoint Lantern Pedestals)
    for (const b of state.beacons) {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.72, 1.5, 8), brassMat);
      base.position.set(b.x, b.y + 0.75, b.z);
      this.group.add(base);

      const flame = new THREE.Mesh(new THREE.OctahedronGeometry(0.38, 0), lanternGlowMat.clone());
      flame.position.set(b.x, b.y + 1.95, b.z);
      flame.visible = b.lit;
      this.group.add(flame);

      const light = new THREE.PointLight(0xffb84d, b.lit ? 6.5 : 0, 18, 1.7);
      light.position.set(b.x, b.y + 2.3, b.z);
      this.group.add(light);
      this.beaconMeshes.set(b.id, { flame, light });
    }

    // 10. Collectible Lore Item Glints (subtle glowing amber brass tokens)
    const loreGeo = new THREE.OctahedronGeometry(0.28, 0);
    for (const item of state.loreItems) {
      const m = new THREE.Mesh(loreGeo, lanternGlowMat);
      m.position.set(item.x, item.y + 0.55, item.z);
      this.group.add(m);
      this.loreMeshes.set(item.id, m);
    }

    // 11. Zone 3: Towering Suspended Storm-Ocean Wall + 3 Colossal Brass Sluice-Pins!
    this.stormOceanMat = createStormOceanMaterial();
    this.stormOceanMesh = new THREE.Mesh(new THREE.PlaneGeometry(110, 56, 28, 16), this.stormOceanMat);
    this.stormOceanMesh.position.set(0, 24, -196);
    this.group.add(this.stormOceanMesh);

    const pinGeo = new THREE.CylinderGeometry(1.1, 1.3, 18, 10);
    const pinXs = [-14, 0, 14];
    for (const px of pinXs) {
      const pin = new THREE.Mesh(pinGeo, brassMat);
      pin.position.set(px, 11, -191);
      this.group.add(pin);
      this.sluicePins.push(pin);
    }
  }

  public update(state: SimState, time: number): void {
    // Wind cloth & ocean wall shaders
    this.clothMat.uniforms.uTime.value = time;
    this.clothMat.uniforms.uWind.value = state.windGustStrength;
    this.stormOceanMat.uniforms.uTime.value = time;
    this.stormOceanMat.uniforms.uRelease.value = state.flags.seaReturned ? Math.min(1, state.endingTimer * 0.35) : 0;

    // When Sea Returns, gently roll the ocean wall forward as golden light rises!
    if (state.flags.seaReturned) {
      this.stormOceanMesh.position.z = -196 + Math.min(12, state.endingTimer * 2.2);
    }

    // Update swinging pendulum buoy-bells & live moving warm lights
    for (const b of state.bells) {
      const entry = this.bellMeshes.get(b.id);
      if (!entry) continue;
      const pos = getBellWorldPos(b);
      const bellVisible = Math.abs(b.pivotZ - state.player.z) < 68;
      entry.bell.visible = bellVisible;
      entry.chain.visible = bellVisible;
      if (entry.light) entry.light.visible = bellVisible;
      if (!bellVisible) continue;
      entry.bell.position.set(pos.x, pos.y, pos.z);
      entry.bell.rotation.z = b.angle;
      const pulse = 1 + b.ringFlash * 0.35;
      entry.bell.scale.setScalar(pulse);

      entry.chain.position.set((b.pivotX + pos.x) * 0.5, (b.pivotY + pos.y) * 0.5, b.pivotZ);
      entry.chain.rotation.z = b.angle;

      if (entry.light) {
        entry.light.position.set(pos.x, pos.y - 0.55, pos.z);
        entry.light.intensity = 5.0 + Math.sin(time * 7.5 + b.pivotZ) * 0.6 + b.ringFlash * 6.0;
      }
    }

    // Amphorae instanced visibility
    for (let i = 0; i < state.amphorae.length; i++) {
      const a = state.amphorae[i];
      if (a.broken) {
        this.amphoraInst.setMatrixAt(i, this.ampZero);
      } else {
        this.ampDummy.position.set(a.x, a.y + 0.48, a.z);
        this.ampDummy.scale.setScalar(1);
        this.ampDummy.updateMatrix();
        this.amphoraInst.setMatrixAt(i, this.ampDummy.matrix);
      }
    }
    this.amphoraInst.instanceMatrix.needsUpdate = true;

    // Salt curtains visibility
    for (const c of state.curtains) {
      const m = this.curtainMeshes.get(c.id);
      if (m) m.visible = !c.shattered;
    }

    // Updraft shimmer
    for (let i = 0; i < this.updraftRibbons.length; i++) {
      this.updraftRibbons[i].rotation.y = time * 1.6 + i;
    }

    // Beacons
    for (const b of state.beacons) {
      const entry = this.beaconMeshes.get(b.id);
      if (!entry) continue;
      entry.flame.visible = b.lit;
      if (b.lit) {
        entry.flame.rotation.y = time * 2.2;
        entry.flame.position.y = b.y + 1.95 + Math.sin(time * 4) * 0.08;
        entry.light.intensity = 6.5 + Math.sin(time * 8) * 0.7;
      } else {
        entry.light.intensity = 0;
      }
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

    // 3 Colossal Sluice-Pins break across Vesper-IX phases!
    for (let i = 0; i < this.sluicePins.length; i++) {
      this.sluicePins[i].visible = i >= state.boss.sluicePinsBroken;
    }
  }
}
