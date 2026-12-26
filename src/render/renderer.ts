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
  createContactShadow,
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
    emissiveIntensity: 1.8,
  });

  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private killFlashEl: HTMLElement | null;
  private killFlashTimer = 0;
  private reformTimer = 0;
  private fpsSamples: number[] = [];
  public lastFps = 60;
  public isMobileViewport = false;
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private zone23Attached = false;
  private tmpMat = new THREE.Matrix4();
  private tmpPos = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpScale = new THREE.Vector3(1, 1, 1);

  constructor(canvas: HTMLCanvasElement) {
    this.isMobileViewport = window.innerWidth <= 920;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.isMobileViewport, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isMobileViewport ? 1.25 : 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = !this.isMobileViewport;
    // GW-A13 / GW-M16: Replace deprecated PCFSoftShadowMap with PCFShadowMap (0 warnings!)
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x284754);
    // GW-A02: Lighter warm coastal mist so Desktop showcases the golden sunset horizon cleanly!
    this.scene.fog = new THREE.FogExp2(0x7c9294, 0.0046);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.65;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.2, 260);

    this.hemiLight = new THREE.HemisphereLight(0xb2d5e4, 0x30454f, 1.12);
    this.scene.add(this.hemiLight);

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
    this.scene.add(this.bossVisual.root, this.bossVisual.chainLinks, ...this.bossVisual.ballastMeshes);

    for (const npc of initialState.npcs) {
      if (npc.kind === 'tamsin' || npc.kind === 'bell_ringer') {
        const rigged = this.assets.cloneRigged(npc.kind, { isMobile: this.isMobileViewport });
        if (!rigged) {
          const placeholder = new THREE.Group();
          placeholder.add(createContactShadow(0.85));
          placeholder.position.set(npc.x, npc.y, npc.z);
          placeholder.rotation.y = npc.facingYaw;
          this.scene.add(placeholder);
          this.npcVisuals.set(npc.id, { root: placeholder, anim: null });
        }
        if (rigged) {
          rigged.root.add(createContactShadow(0.85));
          rigged.root.position.set(npc.x, npc.y, npc.z);
          rigged.root.rotation.y = npc.facingYaw;
          rigged.anim.play('Idle', true, 0);
          this.scene.add(rigged.root);
          this.npcVisuals.set(npc.id, { root: rigged.root, anim: rigged.anim });
        }
      } else {
        const buoyGroup = new THREE.Group();
        buoyGroup.add(createContactShadow(0.65));
        const post = this.assets.cloneStatic('bollard_post', { isMobile: this.isMobileViewport });
        if (post) buoyGroup.add(post);
        const orb = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.26, 0),
          new THREE.MeshStandardMaterial({ color: 0xffd275, emissive: new THREE.Color(0xf4a836), emissiveIntensity: 1.55 }),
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

  /**
   * QA P1: Streams Zone 2 & 3 GLBs asynchronously AFTER Start Run, hot-attaching meshes seamlessly!
   */
  public preloadZone2And3(): Promise<void> {
    return this.assets.loadZone2And3().then(() => {
      if (this.zone23Attached) return;
      this.zone23Attached = true;

      if (this.world) this.world.attachZone2And3Props();

      // Hot-attach Vesper-IX rigged model
      if (this.bossVisual && !this.bossVisual.model) {
        const rigged = this.assets.cloneRigged('vesper_ix', { isHero: true, isMobile: this.isMobileViewport });
        if (rigged) {
          this.bossVisual.model = rigged.root;
          this.bossVisual.anim = rigged.anim;
          rigged.anim.play('Idle', true, 0);
          this.bossVisual.coreP1 = rigged.root.getObjectByName('core_phase1_intact') ?? null;
          this.bossVisual.coreP2 = rigged.root.getObjectByName('core_phase2_cracked') ?? null;
          this.bossVisual.coreP3 = rigged.root.getObjectByName('core_phase3_shattered') ?? null;
          if (this.bossVisual.coreP1) this.bossVisual.coreP1.visible = true;
          if (this.bossVisual.coreP2) this.bossVisual.coreP2.visible = false;
          if (this.bossVisual.coreP3) this.bossVisual.coreP3.visible = false;
          this.bossVisual.root.add(rigged.root);
        }
      }

      // Hot-attach bell_ringer NPC if streamed
      for (const [id, nv] of this.npcVisuals) {
        if (!nv.anim && id.includes('bell_ringer')) {
          const rigged = this.assets.cloneRigged('bell_ringer', { isMobile: this.isMobileViewport });
          if (rigged) {
            rigged.anim.play('Idle', true, 0);
            nv.root.add(rigged.root);
            nv.anim = rigged.anim;
          }
        }
      }

      // Hot-attach Zone 2 & 3 enemy rigged models
      for (const [, ev] of this.enemyVisuals) {
        if (!ev.model) {
          const rigged = this.assets.cloneRigged(ev.kind, { isMobile: this.isMobileViewport });
          if (rigged) {
            ev.model = rigged.root;
            ev.anim = rigged.anim;
            rigged.anim.play(ev.kind === 'kite_drone' ? 'Hover' : 'Idle', true, 0);
            ev.root.add(rigged.root);
          }
        }
      }
    });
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
          this.vfx.spawnShards(ev.x, ev.y + 0.6, ev.z, ev.type === 'curtain_pierce' ? 22 : 12);
          this.vfx.spawnSparks(ev.x, ev.y + 0.8, ev.z, 'amber', 14, 7);
          break;
        case 'mend_complete':
          this.vfx.spawnRing(ev.x, ev.y + 0.5, ev.z, 'verdigris', 4.2, 0.45);
          break;
        case 'player_respawn':
          this.reformTimer = 0.75; // GW-M10: trigger Mara's authored Reform clip!
          break;
        default:
          break;
      }
    }
  }

  private triggerKillFlash(duration: number): void {
    this.killFlashTimer = duration;
    if (this.killFlashEl) this.killFlashEl.classList.add('active');
  }

  public render(state: SimState, dt: number, isTitleMode: boolean): void {
    if (dt > 0) {
      this.fpsSamples.push(1 / dt);
      if (this.fpsSamples.length > 30) this.fpsSamples.shift();
      this.lastFps = Math.round(this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length);
    }

    if (this.killFlashTimer > 0) {
      this.killFlashTimer -= dt;
      if (this.killFlashTimer <= 0 && this.killFlashEl) {
        this.killFlashEl.classList.remove('active');
      }
    }
    if (this.reformTimer > 0) this.reformTimer = Math.max(0, this.reformTimer - dt);

    const p = state.player;

    // GW-A07: Zone 3 dynamic lighting & fog escalation across Vesper-IX Phases 1 -> 2 -> 3!
    if (state.zone === 3 && state.boss.active && !state.boss.defeated) {
      const pFactor = (state.boss.phase - 1) * 0.5;
      this.sunLight.color.setHex(state.boss.phase === 3 ? 0xff7e60 : state.boss.phase === 2 ? 0xffb870 : 0xffe1b5);
      (this.scene.fog as THREE.FogExp2).color.setHex(state.boss.phase === 3 ? 0x262432 : 0x3b5866);
      (this.scene.fog as THREE.FogExp2).density = 0.0085 + pFactor * 0.004;
    } else {
      this.sunLight.color.setHex(0xffe1b5);
      (this.scene.fog as THREE.FogExp2).color.setHex(0x7c9294);
      (this.scene.fog as THREE.FogExp2).density = 0.0046;
    }

    this.sunLight.position.set(p.x + 18, p.y + 32, p.z + 16);
    this.sunLight.target.position.set(p.x, p.y, p.z);

    // 1. Sync Mara (GW-M03: ADDITIVE scarf sway AFTER anim.update! GW-M10: Reform clip!)
    if (this.mara) {
      this.mara.root.position.set(p.x, p.y, p.z);
      this.mara.root.rotation.y = p.yaw;
      const speedXZ = Math.hypot(p.vx, p.vz);

      if (this.mara.anim) {
        if (this.reformTimer > 0) this.mara.anim.play('Reform', false, 0.06);
        else if (p.invulnTimer > 0.55) this.mara.anim.play('Hurt', false, 0.06);
        else if (p.mending) this.mara.anim.play('Mend', true, 0.08);
        else if (p.deflectTimer > 0) this.mara.anim.play('Deflect', false, 0.05);
        else if (p.attackTimer > 0) {
          const clip = p.comboStep === 1 ? 'Combo1' : p.comboStep === 2 ? 'Combo2' : 'Combo3';
          this.mara.anim.play(clip, false, 0.05);
        } else if (p.snapVaultTimer > 0) this.mara.anim.play('SnapVault', false, 0.06);
        else if (p.surgeTimer > 0) this.mara.anim.play('Surge', false, 0.05);
        else if (!p.grounded) this.mara.anim.play(p.vy > 0.5 ? 'Jump' : 'Fall', true, 0.08);
        else if (speedXZ > 0.8) this.mara.anim.play('Run', true, 0.08);
        else this.mara.anim.play('Idle', true, 0.14);
        this.mara.anim.update(dt);
      }

      // GW-M03: Additive scarf wind sway AFTER anim.update(dt)!
      const windAmp = 0.07 + state.windGustStrength * 0.12 + Math.min(0.14, speedXZ * 0.015);
      for (let i = 0; i < this.mara.scarfBones.length; i++) {
        const bone = this.mara.scarfBones[i];
        bone.rotation.x += Math.sin(state.time * 5.2 - i * 0.85) * windAmp;
        bone.rotation.z += Math.cos(state.time * 4.0 - i * 0.7) * windAmp * 0.55;
      }

      const smearMat = this.mara.smearArc.material as THREE.MeshBasicMaterial;
      smearMat.opacity = p.attackTimer > 0.08 ? 0.85 : 0;
      this.mara.smearArc.rotation.z = p.comboStep === 2 ? Math.PI : 0;

      const defMat = this.mara.deflectRing.material as THREE.MeshBasicMaterial;
      defMat.opacity = p.deflectTimer > 0 ? 0.9 : 0;

      const mendMat = this.mara.mendRing.material as THREE.MeshBasicMaterial;
      mendMat.opacity = p.mending ? 0.75 : 0;
      this.mara.mendRing.scale.setScalar(1 + p.mendTimer * 0.5);
    }

    // 2. Sync Enemies (strict zone culling + GW-M10 Death clip + GW-A07 dark-backed telegraphs!)
    for (const e of state.enemies) {
      const vis = this.enemyVisuals.get(e.id);
      if (!vis) continue;
      const inRange = e.zone === state.zone && Math.abs(e.z - p.z) < 42;
      if (!inRange) {
        vis.root.visible = false;
        continue;
      }
      if (!e.alive) {
        if (vis.deathTimer < 0.75) {
          vis.deathTimer += dt;
          vis.root.visible = true;
          vis.telegraphHalo.visible = false;
          if (vis.anim) {
            vis.anim.play('Death', false, 0.06);
            vis.anim.update(dt);
          }
        } else {
          vis.root.visible = false;
        }
        continue;
      }

      vis.deathTimer = 0;
      vis.root.visible = true;
      vis.root.position.set(e.x, e.y, e.z);
      vis.root.rotation.y = e.yaw;

      if (vis.anim) {
        if (e.staggerTimer > 0) vis.anim.play('Stagger', true, 0.08);
        else if (e.aiState === 'windup' || e.aiState === 'attack') {
          vis.anim.play(e.kind === 'kite_drone' ? 'GoldDive' : e.kind === 'prism_sentinel' ? 'BoltCast' : 'Slam', false, 0.06);
        } else if (e.aiState === 'chase') {
          vis.anim.play(e.kind === 'kite_drone' ? 'Glide' : e.kind === 'prism_sentinel' ? 'Strafe' : 'Walk', true, 0.1);
        } else {
          vis.anim.play(e.kind === 'kite_drone' ? 'Hover' : 'Idle', true, 0.12);
        }
        vis.anim.update(dt);
      }

      if (e.telegraph === 'gold' || e.telegraph === 'red') {
        vis.telegraphHalo.visible = true;
        vis.telegraphMat.uniforms.uColor.value.setHex(e.telegraph === 'red' ? 0xe8312a : 0xffb830);
        vis.telegraphMat.uniforms.uOpacity.value = 0.92;
        vis.telegraphMat.uniforms.uProgress.value = 0.55 + Math.sin(state.time * 14) * 0.25;
      } else {
        vis.telegraphHalo.visible = false;
      }
    }

    // 3. Sync Boss (Vesper-IX — GW-M10 Defeat clip, GW-A06/M08 3D Instanced Brass Chain Links!)
    if (this.bossVisual) {
      const b = state.boss;
      const inZone3 = state.zone === 3;
      this.bossVisual.root.visible = inZone3;
      // GW-M08: Keep Vesper-IX's 3 golden ballast rings visibly tethered by their brass chains!
      this.bossVisual.chainLinks.visible = inZone3 && !b.defeated;
      for (const bm of this.bossVisual.ballastMeshes) bm.visible = inZone3 && !b.defeated;

      if (inZone3) {
        // GW-G15: Slump/collapse Vesper-IX onto the flagstones when defeated so he never stands upright!
        this.bossVisual.root.position.set(b.x, b.defeated ? b.y - 0.55 : b.y, b.z);
        this.bossVisual.root.rotation.set(b.defeated ? 0.45 : 0, b.yaw, b.defeated ? 0.14 : 0);

        if (this.bossVisual.coreP1) this.bossVisual.coreP1.visible = b.phase === 1 && !b.defeated;
        if (this.bossVisual.coreP2) this.bossVisual.coreP2.visible = b.phase === 2 && !b.defeated;
        if (this.bossVisual.coreP3) this.bossVisual.coreP3.visible = b.phase === 3 || b.defeated;

        if (this.bossVisual.anim) {
          if (b.defeated) this.bossVisual.anim.play('Defeat', false, 0.12);
          else if (b.aiState === 'phase_break') this.bossVisual.anim.play('PhaseBreak', false, 0.08);
          else if (b.staggerTimer > 0) this.bossVisual.anim.play('Stagger', true, 0.08);
          else if (b.aiState === 'windup' || b.aiState === 'attack') {
            this.bossVisual.anim.play(b.attackKind === 'gold_flail' || b.attackKind === 'sweep' ? 'FlailSweep' : 'Slam', false, 0.08);
          } else if (b.active) this.bossVisual.anim.play('Walk', true, 0.12);
          else this.bossVisual.anim.play('Idle', true, 0.12);
          this.bossVisual.anim.update(dt);
        }

        if (!b.defeated && (b.telegraph === 'gold' || b.telegraph === 'red')) {
          this.bossVisual.telegraphHalo.visible = true;
          this.bossVisual.telegraphMat.uniforms.uColor.value.setHex(b.telegraph === 'red' ? 0xe8312a : 0xffb830);
          this.bossVisual.telegraphMat.uniforms.uOpacity.value = 0.94;
          this.bossVisual.telegraphMat.uniforms.uProgress.value = 0.55 + Math.sin(state.time * 16) * 0.25;
        } else {
          this.bossVisual.telegraphHalo.visible = false;
        }

        if (!b.defeated) {
          let linkIdx = 0;
          const zeroM = new THREE.Matrix4().makeScale(0, 0, 0);
          for (let i = 0; i < b.ballastNodes.length && i < 3; i++) {
            const n = b.ballastNodes[i];
            const m = this.bossVisual.ballastMeshes[i];
            m.position.set(n.x, n.y, n.z);
            m.rotation.y = state.time * 3 + i;
            m.scale.setScalar(1 + n.ringFlash * 0.4);

            // 8 sculpted 3D brass chain links per ballast weight
            const ang = Math.atan2(n.z - b.z, n.x - b.x);
            for (let k = 1; k <= 8; k++) {
              const frac = k / 9;
              const lx = b.x + (n.x - b.x) * frac;
              const ly = b.y + 3.4 + (n.y - (b.y + 3.4)) * frac - Math.sin(frac * Math.PI) * 0.6;
              const lz = b.z + (n.z - b.z) * frac;
              this.tmpPos.set(lx, ly, lz);
              this.tmpQuat.setFromEuler(new THREE.Euler(k % 2 === 0 ? 0.3 : 1.5, -ang, 0));
              this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
              this.bossVisual.chainLinks.setMatrixAt(linkIdx++, this.tmpMat);
            }
          }
          for (let k = linkIdx; k < 24; k++) this.bossVisual.chainLinks.setMatrixAt(k, zeroM);
          this.bossVisual.chainLinks.instanceMatrix.needsUpdate = true;
        }
      }
    }

    // 4. Sync NPCs (GW-M10: Interact clip + zone culling)
    for (const npc of state.npcs) {
      const vis = this.npcVisuals.get(npc.id);
      if (!vis) continue;
      vis.root.visible = npc.zone === state.zone && Math.abs(npc.z - p.z) < 36;
      if (!vis.root.visible) continue;
      if (vis.anim) {
        const dist = Math.hypot(npc.x - p.x, npc.z - p.z);
        if (npc.kind === 'tamsin') {
          if (state.activeDialogue?.speaker === npc.name) vis.anim.play('Talk', true, 0.12);
          else if (dist < 6.5) vis.anim.play('Wave', true, 0.15);
          else vis.anim.play('Idle', true, 0.15);
        } else if (npc.kind === 'bell_ringer') {
          if (state.activeDialogue?.speaker === npc.name) vis.anim.play('Interact', false, 0.1);
          else if (npc.acted) vis.anim.play('RingBell', true, 0.12);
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
    if (this.world) this.world.update(state, state.time, dt);
    this.vfx.update(dt, state.time, state.windGustStrength, p.z);

    if (isTitleMode) {
      this.kineticCam.updateTitleVista(this.camera, state.time);
    } else {
      this.kineticCam.updateGameplay(this.camera, state, dt);
    }

    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.post.render(state.time);
    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastTriangles = this.renderer.info.render.triangles;
  }

  public getStats(): { drawCalls: number; triangles: number; fps: number; assetsReady: boolean; zone23Ready: boolean } {
    return {
      drawCalls: this.lastDrawCalls,
      triangles: this.lastTriangles,
      fps: this.lastFps,
      assetsReady: this.assets.ready,
      zone23Ready: this.assets.zone23Ready,
    };
  }
}
