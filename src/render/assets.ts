import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createPainterlyMaterial } from './shader';

export interface AssetManifest {
  version: number;
  milestone: string;
  models: Record<string, { url: string | null; scale: number; yOffset: number; animations: string[] }>;
  ui: Record<string, string | null>;
  audio: {
    music: Record<string, string | null>;
    ambience: Record<string, string | null>;
    sfx: Record<string, string | null>;
  };
}

export interface MaraRig {
  root: THREE.Group;
  body: THREE.Group;
  bladePivot: THREE.Group;
  smearArc: THREE.Mesh;
  scarfSegments: THREE.Mesh[];
  deflectRing: THREE.Mesh;
  mendRing: THREE.Mesh;
}

export interface EnemyRig {
  root: THREE.Group;
  body: THREE.Group;
  telegraphHalo: THREE.Mesh;
  telegraphMat: THREE.MeshBasicMaterial;
  coreMesh: THREE.Mesh;
}

export interface BossRig {
  root: THREE.Group;
  body: THREE.Group;
  glassCore: THREE.Mesh;
  glassCoreMat: THREE.MeshStandardMaterial;
  telegraphHalo: THREE.Mesh;
  telegraphMat: THREE.MeshBasicMaterial;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  ballastMeshes: THREE.Mesh[];
  chainLine: THREE.Line;
}

export class AssetRegistry {
  public manifest: AssetManifest | null = null;
  private gltfLoader = new GLTFLoader();
  private loadedGlbs = new Map<string, THREE.Group>();

  public async loadManifest(): Promise<AssetManifest | null> {
    try {
      const res = await fetch('./assets/manifest.json');
      if (!res.ok) return null;
      this.manifest = (await res.json()) as AssetManifest;
      const entries = Object.entries(this.manifest.models).filter(([, v]) => Boolean(v.url));
      await Promise.all(
        entries.map(async ([key, cfg]) => {
          if (!cfg.url) return;
          try {
            const gltf = await this.gltfLoader.loadAsync(cfg.url);
            gltf.scene.scale.setScalar(cfg.scale ?? 1);
            gltf.scene.position.y = cfg.yOffset ?? 0;
            this.loadedGlbs.set(key, gltf.scene);
          } catch {
            // Fallback gracefully to stylized procedural rig
          }
        }),
      );
      return this.manifest;
    } catch {
      return null;
    }
  }

  public getLoadedModel(key: string): THREE.Group | null {
    const src = this.loadedGlbs.get(key);
    return src ? src.clone(true) : null;
  }
}

export function buildMaraRig(): MaraRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const ponchoMat = createPainterlyMaterial({ color: 0x26414c, rimColor: 0xffd275, rimStrength: 0.48, roughness: 0.78 });
  const brassMat = createPainterlyMaterial({ color: 0xc9923b, rimColor: 0xffe49e, rimStrength: 0.45, metalness: 0.65, roughness: 0.32 });
  const leatherMat = createPainterlyMaterial({ color: 0x3b2c24, rimColor: 0x7193a4, rimStrength: 0.25, roughness: 0.85 });
  const amberGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffc857,
    emissive: new THREE.Color(0xf4a836),
    emissiveIntensity: 1.8,
    roughness: 0.25,
  });

  const legGeo = new THREE.CapsuleGeometry(0.11, 0.45, 4, 8);
  const leftLeg = new THREE.Mesh(legGeo, leatherMat);
  leftLeg.position.set(-0.16, 0.35, 0);
  leftLeg.castShadow = true;
  const rightLeg = new THREE.Mesh(legGeo, leatherMat);
  rightLeg.position.set(0.16, 0.35, 0);
  rightLeg.castShadow = true;
  body.add(leftLeg, rightLeg);

  const poncho = new THREE.Mesh(new THREE.ConeGeometry(0.56, 1.05, 8), ponchoMat);
  poncho.position.y = 1.02;
  poncho.castShadow = true;
  body.add(poncho);

  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.08, 8, 16), brassMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 1.44;
  body.add(collar);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), ponchoMat);
  head.position.y = 1.66;
  head.castShadow = true;
  body.add(head);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.09, 0.14), amberGlowMat);
  visor.position.set(0, 1.66, 0.18);
  body.add(visor);

  const scarfSegments: THREE.Mesh[] = [];
  for (let i = 0; i < 5; i++) {
    const seg = new THREE.Mesh(new THREE.BoxGeometry(0.22 - i * 0.025, 0.06, 0.34), amberGlowMat);
    seg.position.set(0, 1.42 - i * 0.05, -0.26 - i * 0.28);
    body.add(seg);
    scarfSegments.push(seg);
  }

  const bladePivot = new THREE.Group();
  bladePivot.position.set(0.36, 1.08, 0.15);
  body.add(bladePivot);

  const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.38, 8), brassMat);
  hilt.rotation.x = Math.PI / 2;
  bladePivot.add(hilt);

  const prongL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 1.25), amberGlowMat);
  prongL.position.set(-0.05, 0, 0.78);
  const prongR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 1.25), amberGlowMat);
  prongR.position.set(0.05, 0, 0.78);
  bladePivot.add(prongL, prongR);

  const smearGeo = new THREE.RingGeometry(0.95, 2.35, 20, 1, -Math.PI * 0.45, Math.PI * 0.9);
  const smearMat = new THREE.MeshBasicMaterial({
    color: 0xffd275,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const smearArc = new THREE.Mesh(smearGeo, smearMat);
  smearArc.rotation.x = -Math.PI / 2;
  smearArc.position.y = 1.05;
  root.add(smearArc);

  const deflectRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.05, 0.07, 8, 24),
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

  return { root, body, bladePivot, smearArc, scarfSegments, deflectRing, mendRing };
}

export function buildEnemyRig(kind: 'barnacle_hulk' | 'kite_drone' | 'prism_sentinel'): EnemyRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const copperMat = createPainterlyMaterial({ color: 0x2d4a44, rimColor: 0x7193a4, rimStrength: 0.42, metalness: 0.45, roughness: 0.55 });
  const brassMat = createPainterlyMaterial({ color: 0xb88635, rimColor: 0xffd275, rimStrength: 0.4, metalness: 0.6, roughness: 0.35 });
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0xffc857,
    emissive: new THREE.Color(0xf4a836),
    emissiveIntensity: 1.7,
  });

  let coreMesh: THREE.Mesh;

  if (kind === 'barnacle_hulk') {
    const torso = new THREE.Mesh(new THREE.DodecahedronGeometry(0.95, 0), copperMat);
    torso.position.y = 1.3;
    torso.scale.set(1.15, 1.1, 0.95);
    torso.castShadow = true;
    body.add(torso);

    const shield = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.4, 0.35), brassMat);
    shield.position.set(0, 1.2, 0.72);
    shield.castShadow = true;
    body.add(shield);

    coreMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), coreMat);
    coreMesh.position.set(0, 1.7, 0.78);
    body.add(coreMesh);
  } else if (kind === 'kite_drone') {
    const hull = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.1, 6), brassMat);
    hull.rotation.x = Math.PI / 2;
    hull.castShadow = true;
    body.add(hull);

    const wings = new THREE.Mesh(
      new THREE.BoxGeometry(2.3, 0.06, 0.75),
      createPainterlyMaterial({ color: 0xc5beb0, rimColor: 0xffd275, rimStrength: 0.35 }),
    );
    wings.position.y = 0.1;
    body.add(wings);

    coreMesh = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 10), coreMat);
    coreMesh.position.set(0, -0.05, 0.45);
    body.add(coreMesh);
  } else {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.7, 6), copperMat);
      leg.position.set(Math.cos(a) * 0.55, 0.85, Math.sin(a) * 0.55);
      leg.rotation.z = Math.cos(a) * 0.25;
      leg.rotation.x = -Math.sin(a) * 0.25;
      body.add(leg);
    }
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.09, 8, 16), brassMat);
    crown.position.y = 1.9;
    body.add(crown);

    coreMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.48, 0), coreMat);
    coreMesh.position.y = 1.9;
    body.add(coreMesh);
  }

  const telegraphMat = new THREE.MeshBasicMaterial({
    color: 0xffd275,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const telegraphHalo = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.55, 24), telegraphMat);
  telegraphHalo.rotation.x = -Math.PI / 2;
  telegraphHalo.position.y = kind === 'kite_drone' ? 0 : 0.2;
  root.add(telegraphHalo);

  return { root, body, telegraphHalo, telegraphMat, coreMesh };
}

export function buildBossRig(): BossRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const bellBronze = createPainterlyMaterial({ color: 0x3b4942, rimColor: 0xffd275, rimStrength: 0.52, metalness: 0.58, roughness: 0.38 });
  const brightBrass = createPainterlyMaterial({ color: 0xc9923b, rimColor: 0xffe49e, rimStrength: 0.48, metalness: 0.7, roughness: 0.28 });

  const dome = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.3, 3.8, 12), bellBronze);
  dome.position.y = 2.6;
  dome.castShadow = true;
  body.add(dome);

  const cap = new THREE.Mesh(new THREE.SphereGeometry(1.7, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), brightBrass);
  cap.position.y = 4.5;
  cap.castShadow = true;
  body.add(cap);

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.28, 4.1, 0.38), brightBrass);
    rib.position.set(Math.cos(a) * 1.95, 2.6, Math.sin(a) * 1.95);
    rib.rotation.y = -a;
    body.add(rib);
  }

  const glassCoreMat = new THREE.MeshStandardMaterial({
    color: 0xffd275,
    emissive: new THREE.Color(0xf4a836),
    emissiveIntensity: 2.1,
    roughness: 0.15,
  });
  const glassCore = new THREE.Mesh(new THREE.OctahedronGeometry(1.05, 1), glassCoreMat);
  glassCore.position.set(0, 3.0, 1.55);
  body.add(glassCore);

  const leftArm = new THREE.Group();
  leftArm.position.set(-2.4, 3.4, 0);
  const lMesh = new THREE.Mesh(new THREE.BoxGeometry(0.75, 2.8, 0.75), brightBrass);
  lMesh.position.y = -1.2;
  leftArm.add(lMesh);
  body.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(2.4, 3.4, 0);
  const rMesh = new THREE.Mesh(new THREE.BoxGeometry(0.75, 2.8, 0.75), brightBrass);
  rMesh.position.y = -1.2;
  rightArm.add(rMesh);
  body.add(rightArm);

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
    emissiveIntensity: 1.65,
    metalness: 0.5,
    roughness: 0.25,
  });
  for (let i = 0; i < 3; i++) {
    ballastMeshes.push(new THREE.Mesh(new THREE.OctahedronGeometry(0.68, 0), nodeMat));
  }
  const chainGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ]);
  const chainLine = new THREE.Line(chainGeo, new THREE.LineBasicMaterial({ color: 0xd9a14a }));

  return { root, body, glassCore, glassCoreMat, telegraphHalo, telegraphMat, leftArm, rightArm, ballastMeshes, chainLine };
}

export function buildNpcRig(kind: 'tamsin' | 'bell_ringer' | 'recording_buoy'): THREE.Group {
  const g = new THREE.Group();
  const brass = createPainterlyMaterial({ color: 0xc9923b, rimColor: 0xffd275, rimStrength: 0.45, metalness: 0.6 });
  const coat = createPainterlyMaterial({ color: 0x3b4d54, rimColor: 0x7193a4, rimStrength: 0.35 });
  const glow = new THREE.MeshStandardMaterial({ color: 0xffd275, emissive: new THREE.Color(0xf4a836), emissiveIntensity: 1.7 });

  if (kind === 'tamsin') {
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.46, 1.0, 8), coat);
    body.position.y = 0.65;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), createPainterlyMaterial({ color: 0xd4a684 }));
    head.position.y = 1.28;
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 10), brass);
    helmet.position.set(0.62, 0.26, 0.25);
    g.add(body, head, helmet);
  } else if (kind === 'bell_ringer') {
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.85, 8), brass);
    torso.position.y = 0.72;
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 10), glow);
    lens.position.set(0, 0.92, 0.26);
    const bellHat = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.35, 8), brass);
    bellHat.position.y = 1.32;
    g.add(torso, lens, bellHat);
  } else {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.35, 1.4, 8), brass);
    post.position.y = 0.7;
    const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), glow);
    orb.position.y = 1.6;
    g.add(post, orb);
  }
  return g;
}
