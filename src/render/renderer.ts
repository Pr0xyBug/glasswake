import * as THREE from 'three';
import type { SimEvent, SimState } from '../sim/types';
import {
  AssetRegistry,
  type BossRig,
  type EnemyRig,
  type MaraRig,
  buildBossRig,
  buildEnemyRig,
  buildMaraRig,
  buildNpcRig,
} from './assets';
import { WorldRenderer } from './worldRender';
import { GlasswakeVfx } from './vfx';
import { KineticCamera } from './camera';
import { PostPipeline } from './post';

export class GameRenderer {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly kineticCam = new KineticCamera();
  public readonly assets = new AssetRegistry();
  public readonly vfx: GlasswakeVfx;

  private world: WorldRenderer;
  private post: PostPipeline;
  private mara: MaraRig;
  private enemyRigs = new Map<string, EnemyRig>();
  private bossRig: BossRig;
  private npcMeshes = new Map<string, THREE.Group>();
  private projMeshes = new Map<string, THREE.Mesh>();
  private projGeo = new THREE.OctahedronGeometry(0.35, 0);
  private projGoldMat = new THREE.MeshStandardMaterial({
    color: 0xffd275,
    emissive: new THREE.Color(0xf4a836),
    emissiveIntensity: 2.2,
  });

  private sunLight: THREE.DirectionalLight;
  private killFlashEl: HTMLElement | null;
  private killFlashTimer = 0;
  private fpsSamples: number[] = [];
  public lastFps = 60;
  public isMobileViewport = false;
  private lastDrawCalls = 0;
  private lastTriangles = 0;

  constructor(canvas: HTMLCanvasElement, initialState: SimState) {
    this.isMobileViewport = window.innerWidth <= 920;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.isMobileViewport, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isMobileViewport ? 1.25 : 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = !this.isMobileViewport;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // 70% Dominant Coastal Slate-Teal atmosphere + height/distance fog
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1b2d38);
    this.scene.fog = new THREE.FogExp2(0x28404e, 0.0145);

    this.camera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.2, 260);

    // Coastal Hemisphere + Warm Directional Sunlight
    const hemi = new THREE.HemisphereLight(0x88aec0, 0x223038, 1.05);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xffdfb0, 1.65);
    this.sunLight.position.set(18, 32, 16);
    this.sunLight.castShadow = !this.isMobileViewport;
    if (this.sunLight.castShadow) {
      this.sunLight.shadow.mapSize.set(1024, 1024);
      this.sunLight.shadow.camera.near = 2;
      this.sunLight.shadow.camera.far = 90;
      const d = 26;
      this.sunLight.shadow.camera.left = -d;
      this.sunLight.shadow.camera.right = d;
      this.sunLight.shadow.camera.top = d;
      this.sunLight.shadow.camera.bottom = -d;
    }
    this.scene.add(this.sunLight, this.sunLight.target);

    // World, VFX, Hero, Enemies, Boss, NPCs
    this.world = new WorldRenderer(initialState, this.isMobileViewport);
    this.scene.add(this.world.group);

    this.vfx = new GlasswakeVfx();
    this.scene.add(this.vfx.group);

    this.mara = buildMaraRig();
    this.scene.add(this.mara.root);

    for (const e of initialState.enemies) {
      const rig = buildEnemyRig(e.kind);
      this.scene.add(rig.root);
      this.enemyRigs.set(e.id, rig);
    }

    this.bossRig = buildBossRig();
    this.scene.add(this.bossRig.root, this.bossRig.chainLine, ...this.bossRig.ballastMeshes);

    for (const npc of initialState.npcs) {
      const rig = buildNpcRig(npc.kind);
      rig.position.set(npc.x, npc.y, npc.z);
      rig.rotation.y = npc.facingYaw;
      this.scene.add(rig);
      this.npcMeshes.set(npc.id, rig);
    }

    this.post = new PostPipeline(this.renderer, this.scene, this.camera, this.isMobileViewport);
    this.killFlashEl = document.getElementById('kill-flash');

    void this.assets.loadManifest();
  }

  public setQuality(mode: 'auto' | 'high' | 'mobile'): void {
    const mobileLike = mode === 'mobile' || (mode === 'auto' && this.isMobileViewport);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobileLike ? 1.15 : 1.5));
    this.post.setQuality(mode, this.isMobileViewport);
  }

  public resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.isMobileViewport = w <= 920;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.post.resize(w, h);
  }

  public handleEvents(events: SimEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'hit_stop':
          this.kineticCam.addShake(ev.shake);
          if (ev.tier === 'boss_phase' || ev.tier === 'boss_defeat') {
            this.triggerKillFlash(ev.tier === 'boss_defeat' ? 0.36 : 0.22);
          }
          break;
        case 'hit_spark':
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, ev.color, 18, 9);
          break;
        case 'surge':
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 'amber', 14, 7);
          this.vfx.spawnRing(ev.x, ev.y, ev.z, 'amber', 3.0, 0.24);
          break;
        case 'snap_vault':
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 'gold', 22, 10);
          this.vfx.spawnRing(ev.x, ev.y, ev.z, 'gold', 4.4, 0.34);
          break;
        case 'deflect':
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 'gold', 28, 12);
          this.vfx.spawnRing(ev.x, ev.y, ev.z, 'gold', 5.2, 0.36);
          break;
        case 'kill_burst':
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 'amber', ev.isBoss ? 50 : 26, ev.isBoss ? 14 : 10);
          this.vfx.spawnRing(ev.x, ev.y, ev.z, 'gold', ev.isBoss ? 9.5 : 4.8, 0.42);
          this.vfx.spawnShards(ev.x, ev.y, ev.z, ev.isBoss ? 28 : 14);
          break;
        case 'bell_ring':
          this.vfx.spawnRing(ev.x, ev.y, ev.z, 'gold', 4.8, 0.40);
          break;
        case 'amphora_break':
        case 'curtain_pierce':
          this.vfx.spawnShards(ev.x, ev.y, ev.z, 18);
          this.vfx.spawnRing(ev.x, ev.y, ev.z, 'salt', 3.4, 0.28);
          break;
        case 'beacon_lit':
          this.vfx.spawnSparks(ev.x, ev.y, ev.z, 'gold', 30, 8);
          this.vfx.spawnRing(ev.x, ev.y, ev.z, 'gold', 6.0, 0.45);
          break;
        case 'mend_complete':
          this.vfx.spawnRing(ev.x, ev.y, ev.z, 'verdigris', 3.8, 0.38);
          break;
        case 'boss_phase':
          this.vfx.spawnRing(ev.x, ev.y, ev.z, 'crimson', 8.5, 0.48);
          this.vfx.spawnShards(ev.x, ev.y, ev.z, 24);
          break;
        default:
          break;
      }
    }
  }

  private triggerKillFlash(duration: number): void {
    this.killFlashTimer = duration;
    if (this.killFlashEl) {
      this.killFlashEl.style.opacity = '0.72';
    }
  }

  public render(state: SimState, dt: number, isTitleMode: boolean): void {
    // FPS tracker
    if (dt > 0.0001) {
      this.fpsSamples.push(1 / dt);
      if (this.fpsSamples.length > 30) this.fpsSamples.shift();
      this.lastFps = Math.round(this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length);
    }

    // Kill-flash fade
    if (this.killFlashTimer > 0) {
      this.killFlashTimer = Math.max(0, this.killFlashTimer - dt);
      if (this.killFlashEl) {
        this.killFlashEl.style.opacity = String(Math.min(0.72, this.killFlashTimer * 2.4));
      }
    }

    // Follow player with shadow camera
    this.sunLight.position.set(state.player.x + 18, state.player.y + 30, state.player.z + 16);
    this.sunLight.target.position.set(state.player.x, state.player.y, state.player.z);

    // Sync Mara rig
    const p = state.player;
    this.mara.root.visible = !p.dead;
    this.mara.root.position.set(p.x, p.y, p.z);
    this.mara.body.rotation.y = p.yaw;

    const speed = Math.hypot(p.vx, p.vz);
    this.mara.body.rotation.x = p.surgeTimer > 0 ? 0.36 : Math.min(0.18, speed * 0.015);
    this.mara.body.position.y = p.grounded && speed > 1 ? Math.abs(Math.sin(state.time * 14)) * 0.12 : 0;

    // Flowing scarf trail
    for (let i = 0; i < this.mara.scarfSegments.length; i++) {
      const seg = this.mara.scarfSegments[i];
      const wave = Math.sin(state.time * (8 + speed * 0.4) - i * 0.9) * (0.06 + i * 0.03);
      seg.position.x = wave;
      seg.position.y = 1.42 - i * 0.04 + (p.surgeTimer > 0 ? 0.08 : 0);
    }

    // Blade swing & smear arc
    const smearMat = this.mara.smearArc.material as THREE.MeshBasicMaterial;
    if (p.attackTimer > 0) {
      const prog = 1 - p.attackTimer / 0.18;
      const swingDir = p.comboStep === 2 ? -1 : 1;
      this.mara.bladePivot.rotation.y = swingDir * (-1.3 + prog * 2.6);
      this.mara.smearArc.rotation.z = p.yaw + Math.PI / 2;
      smearMat.opacity = Math.sin(prog * Math.PI) * 0.72;
    } else {
      this.mara.bladePivot.rotation.y = 0.25;
      smearMat.opacity = 0;
    }

    // Deflect & Mend rings
    (this.mara.deflectRing.material as THREE.MeshBasicMaterial).opacity = p.deflectTimer > 0 ? 0.85 : 0;
    this.mara.deflectRing.rotation.y = state.time * 6;
    (this.mara.mendRing.material as THREE.MeshBasicMaterial).opacity = p.mending ? 0.55 + Math.sin(state.time * 12) * 0.2 : 0;

    // Sync Enemies
    for (const e of state.enemies) {
      const rig = this.enemyRigs.get(e.id);
      if (!rig) continue;
      rig.root.visible = e.alive;
      if (!e.alive) continue;
      rig.root.position.set(e.x, e.y, e.z);
      rig.body.rotation.y = e.yaw;
      rig.coreMesh.rotation.y = state.time * 2.5;

      // Telegraph Gold vs Crimson halo!
      if (e.telegraph === 'gold') {
        rig.telegraphMat.color.setHex(0xffd275);
        rig.telegraphMat.opacity = 0.65 + Math.sin(state.time * 26) * 0.25;
        rig.telegraphHalo.scale.setScalar(1.0 + Math.sin(state.time * 18) * 0.12);
      } else if (e.telegraph === 'red') {
        rig.telegraphMat.color.setHex(0xe84855);
        rig.telegraphMat.opacity = 0.72 + Math.sin(state.time * 30) * 0.25;
        rig.telegraphHalo.scale.setScalar(1.1 + Math.sin(state.time * 20) * 0.15);
      } else if (e.staggerTimer > 0) {
        rig.telegraphMat.color.setHex(0x7be0c3);
        rig.telegraphMat.opacity = 0.45;
      } else {
        rig.telegraphMat.opacity = 0;
      }
    }

    // Sync Boss Vesper-IX
    const b = state.boss;
    this.bossRig.root.visible = !b.defeated;
    this.bossRig.chainLine.visible = b.active && !b.defeated;
    for (const bm of this.bossRig.ballastMeshes) bm.visible = b.active && !b.defeated;

    if (!b.defeated) {
      this.bossRig.root.position.set(b.x, b.y, b.z);
      this.bossRig.body.rotation.y = b.yaw;
      this.bossRig.glassCore.rotation.y = state.time * (1.2 + b.phase * 0.8);
      this.bossRig.glassCore.rotation.x = state.time * 0.7;

      // Cracking glass core shifts brighter/hotter across Phases 1 -> 2 -> 3
      if (b.phase === 3) {
        this.bossRig.glassCoreMat.emissive.setHex(0xe84855);
        this.bossRig.glassCoreMat.emissiveIntensity = 2.6;
      } else if (b.phase === 2) {
        this.bossRig.glassCoreMat.emissive.setHex(0xff8c2b);
        this.bossRig.glassCoreMat.emissiveIntensity = 2.3;
      } else {
        this.bossRig.glassCoreMat.emissive.setHex(0xf4a836);
        this.bossRig.glassCoreMat.emissiveIntensity = 1.9;
      }

      // Arms animate during windup/attack
      const armPitch = b.aiState === 'windup' ? -1.4 : b.aiState === 'attack' ? 0.9 : Math.sin(state.time * 2) * 0.15;
      this.bossRig.leftArm.rotation.x = armPitch;
      this.bossRig.rightArm.rotation.x = -armPitch * 0.8;

      if (b.telegraph === 'gold') {
        this.bossRig.telegraphMat.color.setHex(0xffd275);
        this.bossRig.telegraphMat.opacity = 0.7 + Math.sin(state.time * 24) * 0.25;
      } else if (b.telegraph === 'red') {
        this.bossRig.telegraphMat.color.setHex(0xe84855);
        this.bossRig.telegraphMat.opacity = 0.78 + Math.sin(state.time * 28) * 0.2;
      } else {
        this.bossRig.telegraphMat.opacity = 0;
      }

      // Update swinging bronze ballast-chain nodes
      const pts: THREE.Vector3[] = [new THREE.Vector3(b.x, b.y + 3.4, b.z)];
      for (let i = 0; i < b.ballastNodes.length; i++) {
        const n = b.ballastNodes[i];
        const m = this.bossRig.ballastMeshes[i];
        m.position.set(n.x, n.y, n.z);
        m.rotation.y = state.time * 3 + i;
        m.scale.setScalar(1 + n.ringFlash * 0.5);
        pts.push(new THREE.Vector3(n.x, n.y, n.z));
      }
      this.bossRig.chainLine.geometry.setFromPoints(pts);
    }

    // Sync Projectiles
    const activeIds = new Set<string>();
    for (const pr of state.projectiles) {
      activeIds.add(pr.id);
      let m = this.projMeshes.get(pr.id);
      if (!m) {
        m = new THREE.Mesh(this.projGeo, this.projGoldMat);
        this.scene.add(m);
        this.projMeshes.set(pr.id, m);
      }
      m.position.set(pr.x, pr.y, pr.z);
      m.rotation.y = state.time * 8;
    }
    for (const [id, m] of this.projMeshes) {
      if (!activeIds.has(id)) {
        this.scene.remove(m);
        this.projMeshes.delete(id);
      }
    }

    // Update World & VFX
    this.world.update(state, state.time);
    this.vfx.update(dt, state.time, state.windGustStrength, p.z);

    // Update Camera
    if (isTitleMode) {
      this.kineticCam.updateTitleVista(this.camera, state.time);
    } else {
      this.kineticCam.updateGameplay(this.camera, state, dt);
    }

    // Zone-distance visibility culling keeps mobile & desktop draw calls super tight!
    for (const e of state.enemies) {
      const rig = this.enemyRigs.get(e.id);
      if (rig && e.alive) {
        rig.root.visible = Math.abs(e.z - p.z) < 55;
      }
    }
    if (!b.defeated) {
      const bossNear = Math.abs(b.z - p.z) < 68;
      this.bossRig.root.visible = bossNear;
      this.bossRig.chainLine.visible = bossNear && b.active;
      for (const bm of this.bossRig.ballastMeshes) bm.visible = bossNear && b.active;
    }

    // Track true total draw calls for the frame (autoReset=false -> reset once per frame)
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.post.render(state.time);
    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastTriangles = this.renderer.info.render.triangles;
  }

  public getStats(): { drawCalls: number; triangles: number; fps: number } {
    return {
      drawCalls: this.lastDrawCalls,
      triangles: this.lastTriangles,
      fps: this.lastFps,
    };
  }
}
