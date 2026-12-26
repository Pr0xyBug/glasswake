import * as THREE from 'three';
import type { SimState, ZoneId } from '../sim/types';
import { getBellWorldPos } from '../sim/world';
import type { AssetRegistry } from './assets';
import {
  createPainterlyMaterial,
  createPainterlySkydomeMaterial,
  createStormOceanMaterial,
  createSunShaftMaterial,
  createWindRibbonMaterial,
} from './shader';

export class WorldRenderer {
  public readonly group = new THREE.Group();
  private zoneGroups: Record<ZoneId, THREE.Group> = {
    1: new THREE.Group(),
    2: new THREE.Group(),
    3: new THREE.Group(),
  };

  private skydomeMat: THREE.ShaderMaterial;
  private stormOceanMat: THREE.ShaderMaterial;
  private stormOceanMesh: THREE.Mesh;
  private oceanFoamSkirtMat!: THREE.ShaderMaterial;
  private windRibbonMat: THREE.ShaderMaterial;
  private windUniforms = { uTime: { value: 0 }, uWind: { value: 0.35 } };
  private stormRain: THREE.Points;

  private bellMeshes = new Map<string, { pivot: THREE.Group; light?: THREE.PointLight; zone: ZoneId }>();
  private lanternPivots: { pivot: THREE.Group; phase: number; zone: ZoneId }[] = [];
  private amphoraMeshes = new Map<string, THREE.Object3D>();
  private curtainMeshes = new Map<string, THREE.Object3D>();
  private beaconMeshes = new Map<string, { flame: THREE.Object3D | null; light: THREE.PointLight }>();
  private loreMeshes = new Map<string, THREE.Mesh>();
  private sluicePins: THREE.Object3D[] = [];
  private updraftRibbons: THREE.Mesh[] = [];
  private zone23Attached = false;
  private copperMat!: THREE.MeshStandardMaterial;
  private glassFloorMat!: THREE.MeshStandardMaterial;

  constructor(state: SimState, private assets: AssetRegistry, private isMobile: boolean) {
    this.group.add(this.zoneGroups[1], this.zoneGroups[2], this.zoneGroups[3]);

    // GW-A02 + GW-G09: Luminous Painterly Coastal Skydome (1 draw call!)
    this.skydomeMat = createPainterlySkydomeMaterial();
    const skydome = new THREE.Mesh(new THREE.SphereGeometry(230, 26, 18), this.skydomeMat);
    skydome.frustumCulled = false;
    this.group.add(skydome);

    this.windRibbonMat = createWindRibbonMaterial();

    // GW-A01: Artist's Round 2 hand-painted tileable WebP floor textures!
    const pierTex = assets.loadTextureSet('pier_timber', 1, 1);
    // Defer rotunda_flagstone (0.9 MB) until Zone 2/3 stream so initial Title boot stays <= 9.5 MB!
    const saltTex = assets.loadTextureSet('salt_basin', 1, 1);

    const timberMat = createPainterlyMaterial({
      color: 0xd8d0c2,
      map: pierTex.map,
      normalMap: pierTex.normalMap,
      roughnessMap: pierTex.roughnessMap,
      rimColor: 0xffd275,
      rimStrength: 0.16,
      roughness: 0.86,
    });
    const saltMat = createPainterlyMaterial({
      color: 0xcbd8dc,
      map: saltTex.map,
      normalMap: saltTex.normalMap,
      roughnessMap: saltTex.roughnessMap,
      rimColor: 0x9bb8c7,
      rimStrength: 0.20,
      roughness: 0.84,
    });
    const copperMat = createPainterlyMaterial({
      color: 0xb7c9c3,
      rimColor: 0x7193a4,
      rimStrength: 0.26,
      metalness: 0.28,
      roughness: 0.62,
    });
    const glassFloorMat = createPainterlyMaterial({
      color: 0xd2dad8,
      rimColor: 0xffd275,
      rimStrength: 0.22,
      metalness: 0.18,
      roughness: 0.42,
    });
    const postWoodMat = createPainterlyMaterial({ color: 0x564234, roughness: 0.88, rimStrength: 0.12 });
    const postBrassMat = createPainterlyMaterial({ color: 0x9c7638, metalness: 0.65, roughness: 0.36, rimStrength: 0.24 });
    const lanternGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffd275,
      emissive: new THREE.Color(0xf4a836),
      emissiveIntensity: 1.5,
    });
    this.copperMat = copperMat;
    this.glassFloorMat = glassFloorMat;
    const surfaceMat = { timber: timberMat, salt: saltMat, copper: copperMat, glass: glassFloorMat };

    // Helper: World-scale per-face BoxGeometry UVs so vertical retaining walls NEVER stretch (GW-A15)!
    const createWorldUvBox = (w: number, h: number, d: number, tileM = 4.0): THREE.BoxGeometry => {
      const geo = new THREE.BoxGeometry(w, h, d);
      const pos = geo.attributes.position;
      const norm = geo.attributes.normal;
      const uv = geo.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        const nx = Math.abs(norm.getX(i));
        const ny = Math.abs(norm.getY(i));
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        if (ny > 0.5) uv.setXY(i, x / tileM, z / tileM);
        else if (nx > 0.5) uv.setXY(i, z / tileM, y / tileM);
        else uv.setXY(i, x / tileM, y / tileM);
      }
      uv.needsUpdate = true;
      return geo;
    };

    // 1. Grounded platforms + pier curb trim (GW-A01 / GW-A15)
    for (const plat of state.platforms) {
      const w = plat.maxX - plat.minX;
      const h = plat.maxY - plat.minY;
      const d = plat.maxZ - plat.minZ;
      const cx = (plat.minX + plat.maxX) * 0.5;
      const cy = (plat.minY + plat.maxY) * 0.5;
      const cz = (plat.minZ + plat.maxZ) * 0.5;
      // GW-A16: one hand-painted tile spans tileM metres (repeat is 1x1) — large crisp flagstones/planks/salt crust
      const tileM = plat.surface === 'salt' ? 7.0 : plat.surface === 'timber' ? 5.0 : 5.0;
      const mesh = new THREE.Mesh(createWorldUvBox(w, h, d, tileM), surfaceMat[plat.surface]);
      mesh.position.set(cx, cy, cz);
      mesh.receiveShadow = true;
      this.zoneGroups[plat.zone].add(mesh);

      if (plat.surface === 'timber' && !isMobile) {
        const curbL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.20, d), postWoodMat);
        curbL.position.set(plat.minX + 0.14, plat.maxY + 0.08, cz);
        const curbR = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.20, d), postWoodMat);
        curbR.position.set(plat.maxX - 0.14, plat.maxY + 0.08, cz);
        this.zoneGroups[plat.zone].add(curbL, curbR);
      }
    }

    // GW-A02: soft alpha-faded sea-mist skirts along the outer salt-basin slab edges (no sharp straight cuts)
    const mistEdgeMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0xd8d4bc) } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: [
        'uniform vec3 uColor;',
        'varying vec2 vUv;',
        'void main() {',
        '  float across = smoothstep(0.0, 0.42, vUv.y) * (1.0 - smoothstep(0.58, 1.0, vUv.y));',
        '  float along = smoothstep(0.0, 0.10, vUv.x) * (1.0 - smoothstep(0.90, 1.0, vUv.x));',
        '  gl_FragColor = vec4(uColor, across * along * 0.92);',
        '  // GW-A18: apply the renderer output transform so the direct mobile path (no composer/OutputPass)',
        '  // encodes linear -> sRGB exactly like built-in materials; on desktop the composer target is linear (no-op).',
        '  #include <tonemapping_fragment>',
        '  #include <colorspace_fragment>',
        '}',
      ].join('\n'),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const addMistSkirt = (zone: 1 | 2, cx: number, cz: number, len: number, width: number, rotY: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, width), mistEdgeMat);
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = rotY;
      m.position.set(cx, -2.32, cz);
      m.renderOrder = 2;
      this.zoneGroups[zone].add(m);
    };
    // z1_salt_basin spans x -24..24, z -56..10 (top y -2.4)
    addMistSkirt(1, -24, -23, 70, 16, Math.PI / 2);
    addMistSkirt(1, 24, -23, 70, 16, Math.PI / 2);
    addMistSkirt(1, 0, 10, 52, 16, 0);
    addMistSkirt(1, 0, -56, 52, 16, 0);

    // 2. Zone 1 Modular Environment GLBs (strictly grounded, zero clipping! GW-M05)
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

    // Zone 1: The Dry Slipway
    addEnv(1, 'chalk_pier_segment', 0, -1.98, -4, 0, 1.0);
    if (!this.isMobile) addEnv(1, 'chalk_pier_segment', 0, -1.98, -16, 0, 1.0);
    addEnv(1, 'chalk_pier_segment', 0, -1.58, -35, 0, 1.0);
    // GW-M05: Offset Zone 1 chalk_arch to z=-20.5 clear of chalk_pier_segment parapet rails!
    addEnv(1, 'chalk_arch', 0, 0, -20.5, 0, 1.35);
    if (!this.isMobile) addEnv(1, 'chalk_arch', 0, 0.4, -33, 0, 1.35);
    if (!this.isMobile) addEnv(1, 'chalk_arch', 0, 1.4, -46, 0, 1.35);
    addEnv(1, 'tide_gauge', -6.8, 0, -12.5, Math.PI * 0.25, 1.15);
    // GW-M05: Ground dry_skiff onto a salt-crust shelf so it never floats in mid-air!
    const skiffShelf = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.5, 1.6, 10), saltMat);
    skiffShelf.position.set(11.6, -2.9, -14.0);
    this.zoneGroups[1].add(skiffShelf);
    addEnv(1, 'dry_skiff', 11.6, -2.18, -14.0, -0.42, 1.2);
    addEnv(1, 'bollard_post', -6.8, 0, -2.0, 0, 1.0);
    if (!this.isMobile) addEnv(1, 'bollard_post', 6.8, 0, -2.0, 0.8, 1.0);
    // GW-M05: Place wind_sail_banner ON the solid pier deck (x=+-6.2)
    addEnv(1, 'wind_sail_banner', -6.2, 0, -18.5, Math.PI * 0.12, 1.15, true);
    if (!this.isMobile) addEnv(1, 'wind_sail_banner', 6.2, 0.4, -36.0, -Math.PI * 0.15, 1.15, true);

    // Zone 2 & 3 shared banners & chalk arches (already in boot set!)
    const z2ArenaArch = addEnv(2, 'chalk_arch', 0, 3.6, -96, 0, 1.45);
    if (z2ArenaArch) z2ArenaArch.scale.x = 3.3; // GW-QA-R6-02: columns at |x|=5.3..9.9 on +-11 arena, keeping x=-4 wide open
    addEnv(2, 'wind_sail_banner', -6.8, 3.6, -102, Math.PI * 0.1, 1.15, true);
    if (!this.isMobile) addEnv(2, 'wind_sail_banner', 6.8, 4.2, -124, -Math.PI * 0.12, 1.15, true);
    // GW-M05: Place Zone 3 flanking arches cleanly on clear rotunda floor (zero ledge clipping!)
    addEnv(3, 'chalk_arch', -11.2, 2.0, -180.5, Math.PI * 0.16, 1.25);
    addEnv(3, 'chalk_arch', 11.2, 2.0, -180.5, -Math.PI * 0.16, 1.25);

    // 3. Bottom-Faded Volumetric Sun-Shaft Cones (GW-A06 — ZERO flat grey floor discs!)
    const shaftMat = createSunShaftMaterial(0xffd275, isMobile ? 0.06 : 0.085);
    const shaftGeo = new THREE.CylinderGeometry(1.4, 4.6, 22, 12, 1, true);
    for (const [zId, x, y, z] of [
      [1, -2, 10.5, -14],
      [2, 2, 13.5, -104],
      [3, 0, 15.0, -166],
    ] as [ZoneId, number, number, number][]) {
      const shaft = new THREE.Mesh(shaftGeo, shaftMat);
      shaft.position.set(x, y, z);
      shaft.rotation.z = -0.24;
      shaft.rotation.x = 0.12;
      this.zoneGroups[zId].add(shaft);
    }

    // 4. Hanging Bronze Buoy-Bells (GW-M01: NEVER non-uniformly stretch bell_body! Only scale bell_rope!)
    let activeLights = 0;
    const maxLanternLights = isMobile ? 2 : 4;
    for (const b of state.bells) {
      const pivot = new THREE.Group();
      pivot.position.set(b.pivotX, b.pivotY, b.pivotZ);
      const bellModel = assets.cloneStatic('buoy_bell', { isMobile });
      if (bellModel) {
        bellModel.scale.setScalar(1.0); // Uniform scale — bell_body stays 100% sculptural!
        const rope = bellModel.getObjectByName('bell_rope');
        const body = bellModel.getObjectByName('bell_body');
        if (rope) {
          // GW-M01: bell_rope spans exact 0.839m (-0.839 -> 0.000); bell_body connects flush to chain tip!
          const ropeScale = Math.max(0.7, (b.ropeLength - 1.375) / 0.839);
          rope.scale.y = ropeScale;
          if (body && body.parent === rope.parent) {
            body.position.y -= (ropeScale - 1.0) * 0.839;
          }
        }
        pivot.add(bellModel);
      }
      this.zoneGroups[b.zone].add(pivot);

      let light: THREE.PointLight | undefined;
      if (b.hasLantern && activeLights < maxLanternLights) {
        light = new THREE.PointLight(0xf4a836, 4.8, 16, 1.8);
        this.zoneGroups[b.zone].add(light);
        activeLights++;
      }
      this.bellMeshes.set(b.id, { pivot, light, zone: b.zone });
    }

    // 5. Grounded Hurricane Lantern Posts (GW-M05: ZERO floating lanterns!)
    const lanternSpots: [ZoneId, number, number, number, number][] = [
      [1, -5.8, 0.0, 3.6, -11.5],
      [1, 3.4, 1.4, 4.6, -50.0],
      [2, -5.8, 1.8, 5.0, -68.5],
      [3, -12.0, 2.0, 5.8, -154.0],
    ];
    lanternSpots.forEach(([zId, x, floorY, topY, z], idx) => {
      const postH = topY - floorY;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, postH, 8), postWoodMat);
      post.position.set(x - 0.38, floorY + postH * 0.5, z);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.08), postBrassMat);
      arm.position.set(x - 0.14, topY, z);
      this.zoneGroups[zId].add(post, arm);

      const pivot = new THREE.Group();
      pivot.position.set(x, topY, z);
      const lm = assets.cloneStatic('hurricane_lantern', { isMobile });
      if (lm) {
        lm.scale.setScalar(1.1);
        pivot.add(lm);
      }
      this.zoneGroups[zId].add(pivot);
      this.lanternPivots.push({ pivot, phase: idx * 1.4, zone: zId });
    });

    // 6. Breakable Salt-Glass Amphorae
    state.amphorae.forEach((a, idx) => {
      if (isMobile && idx % 2 === 1) return;
      const m = assets.cloneStatic('salt_glass_amphora', { isMobile });
      if (m) {
        m.position.set(a.x, a.y, a.z);
        this.zoneGroups[a.zone].add(m);
        this.amphoraMeshes.set(a.id, m);
      }
    });

    // 7. Surge-Breakable Salt-Glass Curtains (GW-M05: uniform scale preserves bracket proportions!)
    for (const c of state.curtains) {
      const m = assets.cloneStatic('salt_glass_curtain', { isMobile });
      if (m) {
        m.position.set(c.x, c.y - c.height * 0.5, c.z);
        const s = Math.min(c.width / 4.0, c.height / 3.6);
        m.scale.setScalar(Math.max(0.85, s));
        this.zoneGroups[c.zone].add(m);
        this.curtainMeshes.set(c.id, m);
      }
    }

    // 8. Swirling Wind-Ribbon Updrafts (GW-A06 — replaces flat cyan CylinderGeometry tubes!)
    for (const u of state.updrafts) {
      const cyl = new THREE.Mesh(
        new THREE.CylinderGeometry(u.radius * 0.85, u.radius * 0.62, u.height, 18, 1, true),
        this.windRibbonMat,
      );
      cyl.position.set(u.x, u.y + u.height * 0.5, u.z);
      this.zoneGroups[u.zone].add(cyl);
      this.updraftRibbons.push(cyl);
    }

    // 9. Beacons — GW-M05: Align PointLight EXACTLY with beacon_brazier mesh at bx!
    for (const b of state.beacons) {
      const bx = b.id === 'beacon_start' ? 4.0 : b.x;
      const m = assets.cloneStatic('beacon_brazier', { isMobile });
      let flame: THREE.Object3D | null = null;
      if (m) {
        m.position.set(bx, b.y, b.z);
        flame = m.getObjectByName('beacon_flame') ?? null;
        if (flame) {
          flame.visible = b.lit;
          flame.traverse((fo) => {
            const fm = (fo as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
            if (fm && (fm as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              fm.emissive.setHex(0xff9a2e);
              fm.emissiveIntensity = 0.95;
              fm.color.setHex(0xffb347);
              fm.toneMapped = true;
            }
          });
        }
        this.zoneGroups[b.zone].add(m);
      }
      const light = new THREE.PointLight(0xffb84d, b.lit ? 5.5 : 0, 18, 1.7);
      light.position.set(bx, b.y + 2.4, b.z);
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

    // 11. Zone 3 Towering Suspended Storm-Ocean Wall + Phase 2/3 Storm Rain (GW-A02 / GW-A07)
    this.stormOceanMat = createStormOceanMaterial();
    this.stormOceanMesh = new THREE.Mesh(new THREE.PlaneGeometry(116, 56, 32, 18), this.stormOceanMat);
    this.stormOceanMesh.position.set(0, 23, -193);
    this.zoneGroups[3].add(this.stormOceanMesh);

    // GW-A15: Stone parapet + misty foam spray skirt along Zone 3 back floor edge (z=-186) hiding floor-to-sky seam!
    const backParapet = new THREE.Mesh(createWorldUvBox(42, 1.6, 1.8, 4.0), copperMat);
    backParapet.position.set(0, 2.4, -186.2);
    this.zoneGroups[3].add(backParapet);
    // GW-A15: soft-edged foam skirt — alpha feathers to 0 at the top/left/right so the quad never shows a
    // horizontal seam or trapezoid side edges; animated cresting foam gathers at the parapet base (vUv.y = 0).
    this.oceanFoamSkirtMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x9fc2cc) } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: [
        'uniform float uTime;',
        'uniform vec3 uColor;',
        'varying vec2 vUv;',
        'float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
        'float noise(vec2 p) {',
        '  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);',
        '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);',
        '}',
        'void main() {',
        '  // PlaneGeometry: vUv.y = 0 at the bottom (parapet base), 1 at the top; vUv.x runs left -> right.',
        '  float wob = (noise(vec2(vUv.x * 9.0 + uTime * 0.12, uTime * 0.05)) - 0.5) * 0.10;',
        '  float topFade = 1.0 - smoothstep(0.10, 0.92, vUv.y + wob);',
        '  float sideFade = smoothstep(0.0, 0.30, vUv.x) * (1.0 - smoothstep(0.70, 1.0, vUv.x));',
        '  float baseFade = smoothstep(0.0, 0.05, vUv.y);',
        '  // Cresting-foam noise concentrated near the parapet base',
        '  float n1 = noise(vec2(vUv.x * 26.0 + uTime * 0.35, vUv.y * 7.0 - uTime * 0.55));',
        '  float n2 = noise(vec2(vUv.x * 58.0 - uTime * 0.6, vUv.y * 14.0 + uTime * 0.3));',
        '  float crest = smoothstep(0.42, 0.80, n1 * 0.62 + n2 * 0.38);',
        '  float nearBase = 1.0 - smoothstep(0.0, 0.38, vUv.y);',
        '  float foam = crest * nearBase;',
        '  float alpha = topFade * sideFade * baseFade * (0.30 + foam * 0.22);',
        '  vec3 col = mix(uColor, vec3(0.80, 0.90, 0.92), foam * 0.6);',
        '  gl_FragColor = vec4(col, alpha);',
        '  #include <tonemapping_fragment>',
        '  #include <colorspace_fragment>',
        '}',
      ].join('\n'),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const mistSkirt = new THREE.Mesh(new THREE.PlaneGeometry(56, 8.5), this.oceanFoamSkirtMat);
    mistSkirt.position.set(0, 4.6, -188.5);
    this.zoneGroups[3].add(mistSkirt);

    const rainCount = isMobile ? 80 : 180;
    const rainPos = new Float32Array(rainCount * 3);
    for (let i = 0; i < rainCount; i++) {
      rainPos[i * 3] = (Math.random() - 0.5) * 44;
      rainPos[i * 3 + 1] = 2 + Math.random() * 20;
      rainPos[i * 3 + 2] = -146 - Math.random() * 48;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    this.stormRain = new THREE.Points(
      rainGeo,
      new THREE.PointsMaterial({ color: 0xcbe8f2, size: 0.16, transparent: true, opacity: 0.0 }),
    );
    this.zoneGroups[3].add(this.stormRain);

    if (assets.zone23Ready) {
      this.attachZone2And3Props();
    }
  }

  /**
   * QA P1: Hot-attaches Zone 2 & 3 static GLBs (verdigris_bridge, prism_tower, sluice_gate)
   * after background streaming finishes! Grounded masonry plinths under every prism_tower (GW-M05).
   */
  public attachZone2And3Props(): void {
    if (this.zone23Attached) return;
    this.zone23Attached = true;
    const rotundaTex = this.assets.loadTextureSet('rotunda_flagstone', 1, 1);
    for (const m of [this.copperMat, this.glassFloorMat]) {
      if (rotundaTex.map) m.map = rotundaTex.map;
      if (rotundaTex.normalMap) m.normalMap = rotundaTex.normalMap;
      if (rotundaTex.roughnessMap) m.roughnessMap = rotundaTex.roughnessMap;
      m.needsUpdate = true;
    }

    const plinthMat = createPainterlyMaterial({ color: 0xa69d8e, roughness: 0.88, rimStrength: 0.14 });
    const addEnv = (zone: ZoneId, key: string, x: number, y: number, z: number, ry = 0, scale = 1) => {
      const obj = this.assets.cloneStatic(key, { isMobile: this.isMobile });
      if (!obj) return null;
      obj.position.set(x, y, z);
      obj.rotation.y = ry;
      obj.scale.setScalar(scale);
      this.zoneGroups[zone].add(obj);
      return obj;
    };

    // Zone 2: Verdigris Bridges, Grounded Prism Towers (with plinths!), Sluice Gate
    addEnv(2, 'verdigris_bridge', 0, 1.8, -65, 0, 1.15);
    if (!this.isMobile) addEnv(2, 'verdigris_bridge', 0, 2.4, -84, 0, 1.15);

    const addTowerWithPlinth = (zone: ZoneId, x: number, y: number, z: number, ry: number, scale: number) => {
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.6, 10.0, 4.6), plinthMat);
      plinth.position.set(x, y - 5.0, z);
      this.zoneGroups[zone].add(plinth);
      addEnv(zone, 'prism_tower', x, y, z, ry, scale);
    };

    if (!this.isMobile) addTowerWithPlinth(2, -9.2, 1.8, -72, 0.3, 1.05);
    addTowerWithPlinth(2, 9.2, 3.6, -106, -0.4, 1.05);
    addEnv(2, 'sluice_gate', 0, 4.2, -134.5, 0, 1.25);

    // Zone 3: Twin Grounded Prism Towers + 3 Grounded Sluice Gates at floor y=2.0
    addTowerWithPlinth(3, -17.5, 2.0, -158, 0.5, 1.12);
    addTowerWithPlinth(3, 17.5, 2.0, -158, -0.5, 1.12);
    for (const px of [-13, 0, 13]) {
      const gate = addEnv(3, 'sluice_gate', px, 2.0, -189, 0, 1.65);
      if (gate) this.sluicePins.push(gate);
    }
  }

  public update(state: SimState, time: number, dt = 0.016): void {
    // QA P2: STRICT ZONE CULLING! Keeps Desktop < 145 and Mobile < 90 draw calls across ALL 3 zones!
    const z = state.zone;
    this.zoneGroups[1].visible = z === 1;
    this.zoneGroups[2].visible = z === 2;
    this.zoneGroups[3].visible = z === 3;

    // GW-A07: Phase 1 -> 2 -> 3 storm escalation in Zone 3!
    const stormTarget =
      z === 3 ? (state.boss.defeated ? 0.05 : state.boss.active ? (state.boss.phase - 1) * 0.45 + 0.15 : 0.12) : 0.0;
    const curStorm = this.skydomeMat.uniforms.uStorm.value as number;
    this.skydomeMat.uniforms.uStorm.value = curStorm + (stormTarget - curStorm) * Math.min(1, dt * 2.5);
    this.skydomeMat.uniforms.uTime.value = time;

    this.windUniforms.uTime.value = time;
    this.windUniforms.uWind.value = state.windGustStrength;
    this.windRibbonMat.uniforms.uTime.value = time;

    this.stormOceanMat.uniforms.uTime.value = time;
    this.oceanFoamSkirtMat.uniforms.uTime.value = time;
    this.stormOceanMat.uniforms.uPhase.value = state.boss.active ? state.boss.phase : 1;
    this.stormOceanMat.uniforms.uRelease.value = state.flags.seaReturned ? Math.min(1, state.endingTimer * 0.35) : 0;

    if (state.flags.seaReturned) {
      this.stormOceanMesh.position.z = -196 + Math.min(12, state.endingTimer * 2.2);
    }

    // Storm rain particles intensify in Phases 2 & 3
    const rainMat = this.stormRain.material as THREE.PointsMaterial;
    const targetRain = z === 3 && state.boss.active && !state.boss.defeated ? (state.boss.phase - 1) * 0.38 : 0;
    rainMat.opacity += (targetRain - rainMat.opacity) * Math.min(1, dt * 3);
    if (rainMat.opacity > 0.02) {
      const rp = this.stormRain.geometry.attributes.position as THREE.BufferAttribute;
      const spd = 16 + state.boss.phase * 8;
      for (let i = 0; i < rp.count; i++) {
        let y = rp.getY(i) - spd * dt;
        if (y < 2.2) y = 22;
        rp.setY(i, y);
      }
      rp.needsUpdate = true;
    }

    // Swinging buoy-bells (distance culled)
    for (const b of state.bells) {
      const entry = this.bellMeshes.get(b.id);
      if (!entry || !this.zoneGroups[entry.zone].visible) continue;
      const nearBell = Math.abs(b.pivotZ - state.player.z) < 40;
      entry.pivot.visible = nearBell;
      if (entry.light) entry.light.visible = nearBell;
      if (!nearBell) continue;
      entry.pivot.rotation.z = b.angle;
      const pulse = 1 + b.ringFlash * 0.16;
      entry.pivot.scale.set(pulse, 1, pulse);

      if (entry.light) {
        const pos = getBellWorldPos(b);
        entry.light.position.set(pos.x, pos.y - 0.5, pos.z);
        entry.light.intensity = 4.5 + Math.sin(time * 7.5 + b.pivotZ) * 0.5 + b.ringFlash * 5.0;
      }
    }

    // Swinging hurricane lanterns
    for (const lan of this.lanternPivots) {
      if (!this.zoneGroups[lan.zone].visible) continue;
      const nearLan = Math.abs(lan.pivot.position.z - state.player.z) < 38;
      lan.pivot.visible = nearLan;
      if (!nearLan) continue;
      lan.pivot.rotation.z = Math.sin(time * 2.1 + lan.phase) * (0.08 + state.windGustStrength * 0.15);
    }

    // Amphorae & curtains
    for (const a of state.amphorae) {
      const m = this.amphoraMeshes.get(a.id);
      if (m) m.visible = !a.broken && Math.abs(a.z - state.player.z) < 38;
    }
    for (const c of state.curtains) {
      const m = this.curtainMeshes.get(c.id);
      if (m) m.visible = !c.shattered;
    }

    // Updraft wind ribbons
    for (let i = 0; i < this.updraftRibbons.length; i++) {
      this.updraftRibbons[i].rotation.y = time * 1.4 + i;
    }

    // Beacons
    for (const b of state.beacons) {
      const entry = this.beaconMeshes.get(b.id);
      if (!entry) continue;
      const nearB = Math.abs(b.z - state.player.z) < 42;
      if (entry.flame) {
        entry.flame.visible = b.lit && nearB;
        if (b.lit && nearB) entry.flame.rotation.y = time * 2.2;
      }
      entry.light.intensity = b.lit && nearB ? 5.5 + Math.sin(time * 8) * 0.6 : 0;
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

    // Sluice gates break across Vesper-IX phases
    for (let i = 0; i < this.sluicePins.length; i++) {
      this.sluicePins[i].visible = i >= state.boss.sluicePinsBroken;
    }
  }
}
