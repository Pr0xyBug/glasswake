import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface AssetManifest {
  version: number;
  milestone: string;
  models: Record<string, { url: string | null; scale: number; yOffset: number; animations: string[] }>;
  ui: Record<string, string | null>;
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
    if (prev && prev !== next) {
      prev.crossFadeTo(next, fade, false);
    }
    next.play();
    this.currentName = name;
  }

  public update(dt: number): void {
    this.mixer.update(dt);
  }
}

/**
 * Harmonizes loaded GLB materials into GLASSWAKE's warm 70/20/10 painterly coastal palette
 * while preserving all WebP albedo/normal/emissive maps AND SkinnedMesh skinning.
 */
export function harmonizeGlbMaterials(
  root: THREE.Object3D,
  opts: { isHero?: boolean; isMobile?: boolean; castShadow?: boolean; windUniforms?: { uTime: { value: number }; uWind: { value: number } } } = {},
): void {
  const rimCol = new THREE.Color(opts.isHero ? 0xffd275 : 0x7da3b5);
  const rimStr = opts.isHero ? 0.34 : 0.22;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = Boolean(opts.castShadow) && !opts.isMobile;
    mesh.receiveShadow = true;

    const nameLower = (mesh.name || '').toLowerCase();
    const isEmissiveNode =
      nameLower.includes('flame') ||
      nameLower.includes('core') ||
      nameLower.includes('prism') ||
      nameLower.includes('lens') ||
      nameLower.includes('globe') ||
      nameLower.includes('blade');

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const clonedMats = mats.map((orig) => {
      const m = orig.clone() as THREE.MeshStandardMaterial;
      if (m.isMeshStandardMaterial) {
        // Ensure metallic brass/copper catches coastal environment light and never renders black
        m.envMapIntensity = 0.95;
        if (m.metalness > 0.85) m.metalness = 0.78;
        if (m.roughness < 0.18) m.roughness = 0.22;

        // Selective bloom (> 1.05) on lanterns, flames, prism cores, lenses, and tuning-blade
        if (isEmissiveNode || (m.emissive && m.emissive.getHex() !== 0x000000)) {
          if (m.emissive.getHex() === 0x000000) {
            m.emissive.setHex(0xf4a836);
          }
          m.emissiveIntensity = Math.max(m.emissiveIntensity || 1.0, 1.75);
        }

        // Optional traveling vertex-cloth wind sway for wind_sail_banner.glb
        if (opts.windUniforms && (nameLower.includes('sail') || nameLower.includes('cloth') || nameLower.includes('banner'))) {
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
                  'float sway = sin(transformed.y * 2.2 + uTime * (2.8 + uWind * 3.2)) * (0.12 + uWind * 0.34);',
                  'transformed.z += sway * sailFlex * sailFlex;',
                ].join('\n'),
              );
          };
          m.customProgramCacheKey = () => 'glasswake_wind_cloth';
        } else {
          // Subtle coastal Fresnel rim lighting preserving WebP maps & SkinnedMesh skinning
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
          m.customProgramCacheKey = () => 'glasswake_rim_' + (opts.isHero ? 'hero' : 'env');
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
  private gltfLoader = new GLTFLoader();
  private loaded = new Map<string, LoadedGlbEntry>();

  public async loadManifestAndModels(): Promise<AssetManifest | null> {
    try {
      const res = await fetch('./assets/manifest.json');
      if (!res.ok) return null;
      this.manifest = (await res.json()) as AssetManifest;

      const entries = Object.entries(this.manifest.models).filter(([, cfg]) => Boolean(cfg.url));
      await Promise.all(
        entries.map(async ([key, cfg]) => {
          if (!cfg.url) return;
          try {
            const gltf: GLTF = await this.gltfLoader.loadAsync(cfg.url);
            this.loaded.set(key, {
              scene: gltf.scene,
              animations: gltf.animations ?? [],
            });
          } catch (err) {
            console.warn('Failed to load GLB:', key, err);
          }
        }),
      );
      this.ready = true;
      return this.manifest;
    } catch {
      return null;
    }
  }

  public getEntry(key: string): LoadedGlbEntry | null {
    return this.loaded.get(key) ?? null;
  }

  /**
   * Clones any rigged/skinned GLB safely via SkeletonUtils.clone so skeletons and
   * AnimationMixer instances never collide.
   */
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

  /**
   * Clones a static modular environment/prop GLB with harmonized materials.
   */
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
  model: THREE.Group | null;
  anim: AnimatedGlbController | null;
  telegraphHalo: THREE.Mesh;
  telegraphMat: THREE.MeshBasicMaterial;
}

export interface BossVisual {
  root: THREE.Group;
  model: THREE.Group | null;
  anim: AnimatedGlbController | null;
  coreP1: THREE.Object3D | null;
  coreP2: THREE.Object3D | null;
  coreP3: THREE.Object3D | null;
  telegraphHalo: THREE.Mesh;
  telegraphMat: THREE.MeshBasicMaterial;
  ballastMeshes: THREE.Mesh[];
  chainLine: THREE.Line;
}

export function createMaraVisual(assets: AssetRegistry, isMobile: boolean): MaraVisual {
  const root = new THREE.Group();
  let model: THREE.Group | null = null;
  let anim: AnimatedGlbController | null = null;
  const scarfBones: THREE.Object3D[] = [];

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

  const rigged = assets.cloneRigged(kind, { isMobile });
  if (rigged) {
    model = rigged.root;
    anim = rigged.anim;
    anim.play(kind === 'kite_drone' ? 'Hover' : 'Idle', true, 0);
    root.add(model);
  }

  const telegraphMat = new THREE.MeshBasicMaterial({
    color: 0xffd275,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const telegraphHalo = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.6, 24), telegraphMat);
  telegraphHalo.rotation.x = -Math.PI / 2;
  telegraphHalo.position.y = kind === 'kite_drone' ? 0 : 0.18;
  root.add(telegraphHalo);

  return { root, model, anim, telegraphHalo, telegraphMat };
}

export function createBossVisual(assets: AssetRegistry, isMobile: boolean): BossVisual {
  const root = new THREE.Group();
  let model: THREE.Group | null = null;
  let anim: AnimatedGlbController | null = null;
  let coreP1: THREE.Object3D | null = null;
  let coreP2: THREE.Object3D | null = null;
  let coreP3: THREE.Object3D | null = null;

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

  const telegraphMat = new THREE.MeshBasicMaterial({
    color: 0xffd275,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const telegraphHalo = new THREE.Mesh(new THREE.RingGeometry(2.8, 3.6, 32), telegraphMat);
  telegraphHalo.rotation.x = -Math.PI / 2;
  telegraphHalo.position.y = 0.25;
  root.add(telegraphHalo);

  const ballastMeshes: THREE.Mesh[] = [];
  const nodeMat = new THREE.MeshStandardMaterial({
    color: 0xffd275,
    emissive: new THREE.Color(0xf4a836),
    emissiveIntensity: 1.75,
    metalness: 0.5,
    roughness: 0.25,
  });
  for (let i = 0; i < 3; i++) {
    ballastMeshes.push(new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 0), nodeMat));
  }
  const chainGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ]);
  const chainLine = new THREE.Line(chainGeo, new THREE.LineBasicMaterial({ color: 0xd9a14a }));

  return { root, model, anim, coreP1, coreP2, coreP3, telegraphHalo, telegraphMat, ballastMeshes, chainLine };
}
