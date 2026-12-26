import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { createContactShadowMaterial, createTelegraphMaterial } from './shader';

export interface AssetManifest {
  version: number;
  milestone: string;
  models: Record<string, { url: string | null; scale: number; yOffset: number; animations: string[] }>;
  ui: Record<string, string | null>;
  textures?: Record<string, { albedo: string; normal: string; roughness: string }>;
  audio: {
    music: Record<string, string | null>;
    ambience: Record<string, string | null>;
    sfx: Record<string, string[] | string | null>;
  };
}

export interface LoadedGlbEntry {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

// QA P1: Load ONLY Title + Zone 1 GLBs at boot (<= 9 MB raw!)
const INITIAL_BOOT_KEYS = [
  'mara',
  'tamsin',
  'chalk_pier_segment',
  'chalk_arch',
  'buoy_bell',
  'hurricane_lantern',
  'wind_sail_banner',
  'salt_glass_amphora',
  'beacon_brazier',
  'tide_gauge',
  'dry_skiff',
  'bollard_post',
  'salt_glass_curtain',
];

const STREAMED_ZONE23_KEYS = [
  'kite_drone',
  'bell_ringer',
  'barnacle_hulk',
  'prism_sentinel',
  'vesper_ix',
  'verdigris_bridge',
  'sluice_gate',
  'prism_tower',
];

export class AnimatedGlbController {
  public readonly mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private currentName = '';

  constructor(root: THREE.Object3D, clips: THREE.AnimationClip[]) {
    this.mixer = new THREE.AnimationMixer(root);
    for (const clip of clips) {
      this.actions.set(clip.name, this.mixer.clipAction(clip));
    }
  }

  public play(name: string, loop = true, fade = 0.08): void {
    if (this.currentName === name) return;
    const next = this.actions.get(name);
    if (!next) return;
    next.reset();
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    next.clampWhenFinished = !loop;
    next.enabled = true;
    const prev = this.currentName ? this.actions.get(this.currentName) : undefined;
    if (prev && prev !== next) prev.crossFadeTo(next, fade, false);
    next.play();
    this.currentName = name;
  }

  public update(dt: number): void {
    this.mixer.update(dt);
  }
}

export function harmonizeGlbMaterials(
  root: THREE.Object3D,
  opts: { isHero?: boolean; isMobile?: boolean; castShadow?: boolean; windUniforms?: { uTime: { value: number }; uWind: { value: number } } } = {},
): void {
  const rimCol = new THREE.Color(opts.isHero ? 0xffd275 : 0x7da3b5);
  const rimStr = opts.isHero ? 0.30 : 0.18;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = Boolean(opts.castShadow) && !opts.isMobile;
    mesh.receiveShadow = true;

    const nameLower = (mesh.name || '').toLowerCase();
    // GW-M02 / GW-A05: STRICT emissive allowlist — NEVER matches stone/brass masonry like 'prism_tower'!
    const isStrictEmissive = nameLower.includes('beacon_flame') || nameLower.includes('emissive_core');

    // GW-M07: Cloth-only wind (NEVER sways banner_frame / mast!)
    const isBannerCloth = nameLower.includes('banner_cloth') || nameLower === 'cloth';

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const clonedMats = mats.map((orig) => {
      const m = orig.clone() as THREE.MeshStandardMaterial;
      if (m.isMeshStandardMaterial) {
        m.envMapIntensity = 0.88;
        if (m.metalness > 0.85) m.metalness = 0.78;
        if (m.roughness < 0.18) m.roughness = 0.22;

        const matIsEmissiveCore = (m.name || '').toLowerCase() === 'emissive_core';
        if (matIsEmissiveCore || isStrictEmissive) {
          if (m.emissive.getHex() === 0x000000) m.emissive.setHex(0xf4a836);
          m.emissiveIntensity = Math.min(1.65, Math.max(m.emissiveIntensity || 1.25, 1.45));
        } else if (m.emissiveMap) {
          // GW-M17: Preserve authored emissiveMap accents (Mara scarf/blade, enemy accents) safely below bloom threshold (1.15)!
          if (m.emissive.getHex() === 0x000000) m.emissive.setHex(0xffffff);
          m.emissiveIntensity = Math.min(m.emissiveIntensity || 0.65, 0.75);
        } else if (m.emissive && m.emissive.getHex() !== 0x000000) {
          m.emissive.setHex(0x000000);
          m.emissiveIntensity = 0;
        }

        if (opts.windUniforms && isBannerCloth) {
          m.side = THREE.DoubleSide;
          const wu = opts.windUniforms;
          m.onBeforeCompile = (shader) => {
            shader.uniforms.uTime = wu.uTime;
            shader.uniforms.uWind = wu.uWind;
            shader.vertexShader = shader.vertexShader
              .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWind;')
              .replace(
                '#include <begin_vertex>',
                [
                  '#include <begin_vertex>',
                  'float sailFlex = clamp((3.8 - transformed.y) / 3.4, 0.0, 1.0);',
                  'float sway = sin(transformed.y * 2.2 + uTime * (2.8 + uWind * 3.2)) * (0.10 + uWind * 0.28);',
                  'transformed.z += sway * sailFlex * sailFlex;',
                ].join('\n'),
              );
          };
          m.customProgramCacheKey = () => 'glasswake_wind_cloth_v2';
        } else {
          m.onBeforeCompile = (shader) => {
            shader.uniforms.uRimColor = { value: rimCol };
            shader.uniforms.uRimStrength = { value: rimStr };
            shader.fragmentShader = shader.fragmentShader
              .replace('#include <common>', '#include <common>\nuniform vec3 uRimColor;\nuniform float uRimStrength;')
              .replace(
                '#include <dithering_fragment>',
                [
                  'vec3 vDir = normalize(vViewPosition);',
                  'float fr = pow(1.0 - max(dot(normalize(vNormal), vDir), 0.0), 3.0);',
                  'gl_FragColor.rgb += uRimColor * fr * uRimStrength;',
                  '#include <dithering_fragment>',
                ].join('\n'),
              );
          };
          m.customProgramCacheKey = () => 'glasswake_rim_v2_' + (opts.isHero ? 'hero' : 'env');
        }
      }
      return m;
    });
    mesh.material = Array.isArray(mesh.material) ? clonedMats : clonedMats[0];
  });
}

export class AssetRegistry {
  public manifest: AssetManifest | null = null;
  public ready = false;
  public zone23Ready = false;
  private gltfLoader = new GLTFLoader();
  private texLoader = new THREE.TextureLoader();
  private loaded = new Map<string, LoadedGlbEntry>();
  private zone23Promise: Promise<void> | null = null;

  public async loadManifestAndModels(): Promise<AssetManifest | null> {
    try {
      const res = await fetch('./assets/manifest.json');
      if (!res.ok) return null;
      this.manifest = (await res.json()) as AssetManifest;
      await this.loadKeys(INITIAL_BOOT_KEYS);
      this.ready = true;
      return this.manifest;
    } catch {
      return null;
    }
  }

  public loadZone2And3(): Promise<void> {
    if (this.zone23Ready) return Promise.resolve();
    if (!this.zone23Promise) {
      this.zone23Promise = this.loadKeys(STREAMED_ZONE23_KEYS).then(() => {
        this.zone23Ready = true;
      });
    }
    return this.zone23Promise;
  }

  private async loadKeys(keys: string[]): Promise<void> {
    if (!this.manifest) return;
    await Promise.all(
      keys.map(async (key) => {
        if (this.loaded.has(key)) return;
        const cfg = this.manifest!.models[key];
        if (!cfg?.url) return;
        try {
          const gltf: GLTF = await this.gltfLoader.loadAsync(cfg.url);
          this.loaded.set(key, { scene: gltf.scene, animations: gltf.animations ?? [] });
        } catch (err) {
          console.warn('Failed to load GLB:', key, err);
        }
      }),
    );
  }

  public loadTextureSet(
    key: 'pier_timber' | 'rotunda_flagstone' | 'salt_basin',
    repeatX: number,
    repeatY: number,
  ): { map: THREE.Texture | null; normalMap: THREE.Texture | null; roughnessMap: THREE.Texture | null } {
    const cfg = this.manifest?.textures?.[key];
    if (!cfg) return { map: null, normalMap: null, roughnessMap: null };
    const mk = (url: string, isColor: boolean) => {
      const t = this.texLoader.load(url);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeatX, repeatY);
      if (isColor) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    return {
      map: mk(cfg.albedo, true),
      normalMap: mk(cfg.normal, false),
      roughnessMap: mk(cfg.roughness, false),
    };
  }

  public cloneRigged(
    key: string,
    opts: { isHero?: boolean; isMobile?: boolean } = {},
  ): { root: THREE.Group; anim: AnimatedGlbController } | null {
    const entry = this.loaded.get(key);
    if (!entry) return null;
    const cloned = SkeletonUtils.clone(entry.scene) as THREE.Group;
    harmonizeGlbMaterials(cloned, { ...opts, castShadow: true });
    const anim = new AnimatedGlbController(cloned, entry.animations);
    return { root: cloned, anim };
  }

  public cloneStatic(
    key: string,
    opts: { isMobile?: boolean; windUniforms?: { uTime: { value: number }; uWind: { value: number } } } = {},
  ): THREE.Group | null {
    const entry = this.loaded.get(key);
    if (!entry) return null;
    const cloned = entry.scene.clone(true);
    harmonizeGlbMaterials(cloned, opts);
    return cloned;
  }
}

export function createContactShadow(radius = 0.85): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), createContactShadowMaterial());
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.03;
  return m;
}

export interface MaraVisual {
  root: THREE.Group;
  model: THREE.Group | null;
  anim: AnimatedGlbController | null;
  scarfBones: THREE.Object3D[];
  smearArc: THREE.Mesh;
  deflectRing: THREE.Mesh;
  mendRing: THREE.Mesh;
}

export interface EnemyVisual {
  root: THREE.Group;
  kind: 'barnacle_hulk' | 'kite_drone' | 'prism_sentinel';
  model: THREE.Group | null;
  anim: AnimatedGlbController | null;
  telegraphHalo: THREE.Mesh;
  telegraphMat: THREE.ShaderMaterial;
  deathTimer: number;
}

export interface BossVisual {
  root: THREE.Group;
  model: THREE.Group | null;
  anim: AnimatedGlbController | null;
  coreP1: THREE.Object3D | null;
  coreP2: THREE.Object3D | null;
  coreP3: THREE.Object3D | null;
  telegraphHalo: THREE.Mesh;
  telegraphMat: THREE.ShaderMaterial;
  ballastMeshes: THREE.Group[];
  chainLinks: THREE.InstancedMesh;
}

export function createMaraVisual(assets: AssetRegistry, isMobile: boolean): MaraVisual {
  const root = new THREE.Group();
  let model: THREE.Group | null = null;
  let anim: AnimatedGlbController | null = null;
  const scarfBones: THREE.Object3D[] = [];

  root.add(createContactShadow(0.75));

  const rigged = assets.cloneRigged('mara', { isHero: true, isMobile });
  if (rigged) {
    model = rigged.root;
    anim = rigged.anim;
    anim.play('Idle', true, 0);
    root.add(model);
    for (const bName of ['Scarf_01', 'Scarf_02', 'Scarf_03', 'Scarf_04']) {
      const b = model.getObjectByName(bName);
      if (b) scarfBones.push(b);
    }
  }

  const smearArc = new THREE.Mesh(
    new THREE.RingGeometry(0.95, 2.35, 20, 1, -Math.PI * 0.45, Math.PI * 0.9),
    new THREE.MeshBasicMaterial({
      color: 0xffd275,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  smearArc.rotation.x = -Math.PI / 2;
  smearArc.position.y = 1.05;
  root.add(smearArc);

  const deflectRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.05, 0.06, 8, 24),
    new THREE.MeshBasicMaterial({ color: 0xffd275, transparent: true, opacity: 0, blending: THREE.AdditiveBlending }),
  );
  deflectRing.position.y = 1.05;
  root.add(deflectRing);

  const mendRing = new THREE.Mesh(
    new THREE.RingGeometry(0.7, 0.92, 24),
    new THREE.MeshBasicMaterial({ color: 0x7be0c3, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
  );
  mendRing.rotation.x = -Math.PI / 2;
  mendRing.position.y = 0.08;
  root.add(mendRing);

  return { root, model, anim, scarfBones, smearArc, deflectRing, mendRing };
}

export function createEnemyVisual(
  kind: 'barnacle_hulk' | 'kite_drone' | 'prism_sentinel',
  assets: AssetRegistry,
  isMobile: boolean,
): EnemyVisual {
  const root = new THREE.Group();
  let model: THREE.Group | null = null;
  let anim: AnimatedGlbController | null = null;

  if (kind !== 'kite_drone') {
    root.add(createContactShadow(kind === 'barnacle_hulk' ? 1.3 : 1.1));
  }

  const rigged = assets.cloneRigged(kind, { isMobile });
  if (rigged) {
    model = rigged.root;
    anim = rigged.anim;
    anim.play(kind === 'kite_drone' ? 'Hover' : 'Idle', true, 0);
    root.add(model);
  }

  const telegraphMat = createTelegraphMaterial();
  const size = kind === 'barnacle_hulk' ? 4.2 : 3.2;
  const telegraphHalo = new THREE.Mesh(new THREE.PlaneGeometry(size, size), telegraphMat);
  telegraphHalo.rotation.x = -Math.PI / 2;
  telegraphHalo.position.y = kind === 'kite_drone' ? -0.35 : 0.08;
  root.add(telegraphHalo);

  return { root, kind, model, anim, telegraphHalo, telegraphMat, deathTimer: 0 };
}

export function createBossVisual(assets: AssetRegistry, isMobile: boolean): BossVisual {
  const root = new THREE.Group();
  let model: THREE.Group | null = null;
  let anim: AnimatedGlbController | null = null;
  let coreP1: THREE.Object3D | null = null;
  let coreP2: THREE.Object3D | null = null;
  let coreP3: THREE.Object3D | null = null;

  root.add(createContactShadow(2.6));

  const rigged = assets.cloneRigged('vesper_ix', { isHero: true, isMobile });
  if (rigged) {
    model = rigged.root;
    anim = rigged.anim;
    anim.play('Idle', true, 0);
    coreP1 = model.getObjectByName('core_phase1_intact') ?? null;
    coreP2 = model.getObjectByName('core_phase2_cracked') ?? null;
    coreP3 = model.getObjectByName('core_phase3_shattered') ?? null;
    if (coreP1) coreP1.visible = true;
    if (coreP2) coreP2.visible = false;
    if (coreP3) coreP3.visible = false;
    root.add(model);
  }

  const telegraphMat = createTelegraphMaterial();
  const telegraphHalo = new THREE.Mesh(new THREE.PlaneGeometry(8.0, 8.0), telegraphMat);
  telegraphHalo.rotation.x = -Math.PI / 2;
  telegraphHalo.position.y = 0.09;
  root.add(telegraphHalo);

  // GW-A06 / GW-M08: Sculpted bronze censer weights + 3D Instanced Brass Chain Links!
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xb88635, metalness: 0.72, roughness: 0.32 });
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0xffd275,
    emissive: new THREE.Color(0xf4a836),
    emissiveIntensity: 1.45,
    roughness: 0.2,
  });
  const ballastMeshes: THREE.Group[] = [];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.07, 8, 18), brassMat);
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 1), glowMat);
    g.add(ring, core);
    ballastMeshes.push(g);
  }

  const chainLinks = new THREE.InstancedMesh(new THREE.TorusGeometry(0.18, 0.055, 6, 12), brassMat, 24);
  const initCol = new THREE.Color(0xd9a14a);
  const zeroM = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < 24; i++) {
    chainLinks.setMatrixAt(i, zeroM);
    chainLinks.setColorAt(i, initCol);
  }
  chainLinks.instanceMatrix.needsUpdate = true;
  if (chainLinks.instanceColor) chainLinks.instanceColor.needsUpdate = true;
  chainLinks.frustumCulled = false;

  return { root, model, anim, coreP1, coreP2, coreP3, telegraphHalo, telegraphMat, ballastMeshes, chainLinks };
}
