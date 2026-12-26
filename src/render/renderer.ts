import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { SimEvent, SimState } from '../sim/types';
import {
  AnimatedGlbController,
  AssetRegistry,
  type BossVisual,
  type EnemyVisual,
  type MaraVisual,
  createBossVisual,
  createEnemyVisual,
  createMaraVisual,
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

  private world: WorldRenderer | null = null;
  private post: PostPipeline;
  private mara: MaraVisual | null = null;
  private enemyVisuals = new Map<string, EnemyVisual>();
  private bossVisual: BossVisual | null = null;
  private npcVisuals = new Map<string, { root: THREE.Group; anim: AnimatedGlbController | null }>();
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

  constructor(canvas: HTMLCanvasElement) {
    this.isMobileViewport = window.innerWidth <= 920;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.isMobileViewport, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isMobileViewport ? 1.25 : 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = !this.isMobileViewport;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1b2d38);
    this.scene.fog = new THREE.FogExp2(0x28404e, 0.0135);

    // Coastal PMREM environment map so metallic brass/copper GLBs catch warm/cool reflections (never black!)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.65;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.2, 260);

    const hemi = new THREE.HemisphereLight(0x9ac0d2, 0x26353e, 1.15);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xffe1b5, 1.75);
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

    this.vfx = new GlasswakeVfx();
    this.scene.add(this.vfx.group);

    this.post = new PostPipeline(this.renderer, this.scene, this.camera, this.isMobileViewport);
    this.killFlashEl = document.getElementById('kill-flash');
  }

  public async initAssets(initialState: SimState): Promise<void> {
    await this.assets.loadManifestAndModels();

    this.world = new WorldRenderer(initialState, this.assets, this.isMobileViewport);
    this.scene.add(this.world.group);

    this.mara = createMaraVisual(this.assets, this.isMobileViewport);
    this.scene.add(this.mara.root);

    for (const e of initialState.enemies) {
      const vis = createEnemyVisual(e.kind, this.assets, this.isMobileViewport);
      this.scene.add(vis.root);
      this.enemyVisuals.set(e.id, vis);
    }

    this.bossVisual = createBossVisual(this.assets, this.isMobileViewport);
    this.scene.add(this.bossVisual.root, this.bossVisual.chainLine, ...this.bossVisual.ballastMeshes);

    for (const npc of initialState.npcs) {
      if (npc.kind === 'tamsin' || npc.kind === 'bell_ringer') {
        const rigged = this.assets.cloneRigged(npc.kind, { isMobile: this.isMobileViewport });
        if (rigged) {
          rigged.root.position.set(npc.x, npc.y, npc.z);
          rigged.root.rotation.y = npc.facingYaw;
          rigged.anim.play('Idle', true, 0);
          this.scene.add(rigged.root);
          this.npcVisuals.set(npc.id, { root: rigged.root, anim: rigged.anim });
        }
      } else {
        // Recording buoy uses bollard_post + glowing amber orb
        const buoyGroup = new THREE.Group();
        const post = this.assets.cloneStatic('bollard_post', { isMobile: this.isMobileViewport });
        if (post) buoyGroup.add(post);
        const orb = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.26, 0),
          new THREE.MeshStandardMaterial({ color: 0xffd275, emissive: new THREE.Color(0xf4a836), emissiveIntensity: 2.0 }),
        );
        orb.position.y = 1.45;
        buoyGroup.add(orb);
        buoyGroup.position.set(npc.x, npc.y, npc.z);
        buoyGroup.rotation.y = npc.facingYaw;
        this.scene.add(buoyGroup);
        this.npcVisuals.set(npc.id, { root: buoyGroup, anim: null });
      }
    }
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
    if (dt > 0.0001) {
      this.fpsSamples.push(1 / dt);
      if (this.fpsSamples.length > 30) this.fpsSamples.shift();
      this.lastFps = Math.round(this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length);
    }

    if (this.killFlashTimer > 0) {
      this.killFlashTimer = Math.max(0, this.killFlashTimer - dt);
      if (this.killFlashEl) {
        this.killFlashEl.style.opacity = String(Math.min(0.72, this.killFlashTimer * 2.4));
      }
    }

    const p = state.player;
    this.sunLight.position.set(p.x + 18, p.y + 30, p.z + 16);
    this.sunLight.target.position.set(p.x, p.y, p.z);

    // 1. Sync Mara rigged GLB + 13 Animation Clips + secondary scarf bone sway
    if (this.mara) {
      this.mara.root.visible = !p.dead;
      this.mara.root.position.set(p.x, p.y, p.z);
      if (this.mara.model) {
        this.mara.model.rotation.y = p.yaw;
      }
      const speed = Math.hypot(p.vx, p.vz);
      if (this.mara.anim) {
        if (p.hurtFlash > 0) this.mara.anim.play('Hurt', false, 0.05);
        else if (p.surgeTimer > 0) this.mara.anim.play('Surge', false, 0.05);
        else if (p.snapVaultTimer > 0) this.mara.anim.play('SnapVault', false, 0.05);
        else if (p.deflectTimer > 0) this.mara.anim.play('Deflect', false, 0.05);
        else if (p.attackTimer > 0) {
          const clip = p.comboStep === 3 ? 'Combo3' : p.comboStep === 2 ? 'Combo2' : 'Combo1';
          this.mara.anim.play(clip, false, 0.05);
        } else if (p.mending) this.mara.anim.play('Mend', true, 0.1);
        else if (!p.grounded) this.mara.anim.play(p.vy > 0.5 ? 'Jump' : 'Fall', true, 0.08);
        else if (speed > 0.8) this.mara.anim.play('Run', true, 0.08);
        else this.mara.anim.play('Idle', true, 0.12);
        this.mara.anim.update(dt);
      }
      // Subtle secondary wind/velocity sway on Scarf_01..Scarf_04
      for (let i = 0; i < this.mara.scarfBones.length; i++) {
        this.mara.scarfBones[i].rotation.x = Math.sin(state.time * (5 + speed * 0.4) - i * 0.7) * (0.08 + state.windGustStrength * 0.12);
      }

      const smearMat = this.mara.smearArc.material as THREE.MeshBasicMaterial;
      if (p.attackTimer > 0) {
        const prog = 1 - p.attackTimer / 0.18;
        this.mara.smearArc.rotation.z = p.yaw + Math.PI / 2;
        smearMat.opacity = Math.sin(prog * Math.PI) * 0.72;
      } else {
        smearMat.opacity = 0;
      }
      (this.mara.deflectRing.material as THREE.MeshBasicMaterial).opacity = p.deflectTimer > 0 ? 0.85 : 0;
      this.mara.deflectRing.rotation.y = state.time * 6;
      (this.mara.mendRing.material as THREE.MeshBasicMaterial).opacity = p.mending ? 0.55 + Math.sin(state.time * 12) * 0.2 : 0;
    }

    // 2. Sync Rigged Enemies + Zone culling
    for (const e of state.enemies) {
      const vis = this.enemyVisuals.get(e.id);
      if (!vis) continue;
      const inZone = e.zone === state.zone || (!this.isMobileViewport && Math.abs(e.z - p.z) < 48);
      vis.root.visible = e.alive && inZone;
      if (!vis.root.visible) continue;

      vis.root.position.set(e.x, e.y, e.z);
      if (vis.model) vis.model.rotation.y = e.yaw;

      if (vis.anim) {
        if (e.staggerTimer > 0) vis.anim.play('Stagger', true, 0.08);
        else if (e.hitFlash > 0) vis.anim.play('Hurt', false, 0.05);
        else if (e.aiState === 'windup' || e.aiState === 'attack') {
          if (e.kind === 'barnacle_hulk') vis.anim.play(e.attackKind === 'slam' ? 'Slam' : 'Sweep', false, 0.08);
          else if (e.kind === 'kite_drone') vis.anim.play('GoldDive', false, 0.08);
          else vis.anim.play(e.attackKind === 'beam' ? 'BeamSweep' : 'BoltCast', false, 0.08);
        } else if (e.aiState === 'chase') {
          vis.anim.play(e.kind === 'kite_drone' ? 'Glide' : e.kind === 'prism_sentinel' ? 'Strafe' : 'Walk', true, 0.1);
        } else {
          vis.anim.play(e.kind === 'kite_drone' ? 'Hover' : 'Idle', true, 0.12);
        }
        vis.anim.update(dt);
      }

      if (e.telegraph === 'gold') {
        vis.telegraphMat.color.setHex(0xffd275);
        vis.telegraphMat.opacity = 0.65 + Math.sin(state.time * 26) * 0.25;
      } else if (e.telegraph === 'red') {
        vis.telegraphMat.color.setHex(0xe84855);
        vis.telegraphMat.opacity = 0.72 + Math.sin(state.time * 30) * 0.25;
      } else if (e.staggerTimer > 0) {
        vis.telegraphMat.color.setHex(0x7be0c3);
        vis.telegraphMat.opacity = 0.45;
      } else {
        vis.telegraphMat.opacity = 0;
      }
    }

    // 3. Sync Vesper-IX Boss + Phase 1/2/3 Chest Core Fracture Nodes!
    const b = state.boss;
    if (this.bossVisual) {
      const bossVisible = !b.defeated && state.zone === 3;
      this.bossVisual.root.visible = bossVisible;
      this.bossVisual.chainLine.visible = bossVisible && b.active;
      for (const bm of this.bossVisual.ballastMeshes) bm.visible = bossVisible && b.active;

      if (bossVisible) {
        this.bossVisual.root.position.set(b.x, b.y, b.z);
        if (this.bossVisual.model) this.bossVisual.model.rotation.y = b.yaw;

        // Strictly toggle chest glass-core fracture nodes by Vesper-IX phase (1 / 2 / 3)!
        if (this.bossVisual.coreP1) this.bossVisual.coreP1.visible = b.phase === 1;
        if (this.bossVisual.coreP2) this.bossVisual.coreP2.visible = b.phase === 2;
        if (this.bossVisual.coreP3) this.bossVisual.coreP3.visible = b.phase === 3;

        if (this.bossVisual.anim) {
          if (b.aiState === 'phase_break') this.bossVisual.anim.play('PhaseBreak', false, 0.08);
          else if (b.staggerTimer > 0) this.bossVisual.anim.play('Stagger', true, 0.08);
          else if (b.aiState === 'windup' || b.aiState === 'attack') {
            this.bossVisual.anim.play(b.attackKind === 'gold_flail' || b.attackKind === 'sweep' ? 'FlailSweep' : 'Slam', false, 0.08);
          } else if (b.active) this.bossVisual.anim.play('Walk', true, 0.12);
          else this.bossVisual.anim.play('Idle', true, 0.12);
          this.bossVisual.anim.update(dt);
        }

        if (b.telegraph === 'gold') {
          this.bossVisual.telegraphMat.color.setHex(0xffd275);
          this.bossVisual.telegraphMat.opacity = 0.7 + Math.sin(state.time * 24) * 0.25;
        } else if (b.telegraph === 'red') {
          this.bossVisual.telegraphMat.color.setHex(0xe84855);
          this.bossVisual.telegraphMat.opacity = 0.78 + Math.sin(state.time * 28) * 0.2;
        } else {
          this.bossVisual.telegraphMat.opacity = 0;
        }

        const pts: THREE.Vector3[] = [new THREE.Vector3(b.x, b.y + 3.4, b.z)];
        for (let i = 0; i < b.ballastNodes.length; i++) {
          const n = b.ballastNodes[i];
          const m = this.bossVisual.ballastMeshes[i];
          m.position.set(n.x, n.y, n.z);
          m.rotation.y = state.time * 3 + i;
          m.scale.setScalar(1 + n.ringFlash * 0.5);
          pts.push(new THREE.Vector3(n.x, n.y, n.z));
        }
        this.bossVisual.chainLine.geometry.setFromPoints(pts);
      }
    }

    // 4. Sync NPCs (Tamsin & Bell-Ringer clips + zone culling)
    for (const npc of state.npcs) {
      const vis = this.npcVisuals.get(npc.id);
      if (!vis) continue;
      vis.root.visible = npc.zone === state.zone && Math.abs(npc.z - p.z) < 36;
      if (!vis.root.visible) continue;
      if (vis.anim) {
        const dist = Math.hypot(p.x - npc.x, p.z - npc.z);
        if (npc.kind === 'tamsin') {
          if (state.activeDialogue?.speaker === npc.name) vis.anim.play('Talk', true, 0.12);
          else if (dist < 6.5) vis.anim.play('Wave', true, 0.15);
          else vis.anim.play('Idle', true, 0.15);
        } else if (npc.kind === 'bell_ringer') {
          if (npc.acted) vis.anim.play('RingBell', true, 0.12);
          else if (dist < 8.0) vis.anim.play('Wave', true, 0.15);
          else vis.anim.play('Idle', true, 0.15);
        }
        vis.anim.update(dt);
      }
    }

    // 5. Sync Projectiles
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

    // 6. Update World, VFX & Camera
    if (this.world) this.world.update(state, state.time);
    this.vfx.update(dt, state.time, state.windGustStrength, p.z);

    if (isTitleMode) {
      this.kineticCam.updateTitleVista(this.camera, state.time);
    } else {
      this.kineticCam.updateGameplay(this.camera, state, dt);
    }

    // Measure true total frame draw calls
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.post.render(state.time);
    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastTriangles = this.renderer.info.render.triangles;
  }

  public getStats(): { drawCalls: number; triangles: number; fps: number; assetsReady: boolean } {
    return {
      drawCalls: this.lastDrawCalls,
      triangles: this.lastTriangles,
      fps: this.lastFps,
      assetsReady: this.assets.ready,
    };
  }
}
