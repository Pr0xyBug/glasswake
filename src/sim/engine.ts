import type { InputState, SimEvent, SimState, ZoneId } from './types';
import { FIXED_DT, TUNING, ZONE_TITLES } from './tuning';
import {
  createAmphorae,
  createBeacons,
  createBoss,
  createBuoyBells,
  createEnemies,
  createNpcs,
  createSaltCurtains,
  createWindUpdrafts,
  createWorldPlatforms,
  getZoneForZ,
} from './world';
import { createLoreItems, getRecordingBuoyDialogue, getTamsinDialogue } from './story';
import { createPlayer, refundSurge, stepPlayer } from './player';
import { stepEnemies } from './enemies';
import { stepBoss } from './boss';

export const EMPTY_INPUT: InputState = {
  moveX: 0,
  moveZ: 0,
  cameraYaw: 0,
  jumpHeld: false,
  jumpPressed: false,
  surgePressed: false,
  attackPressed: false,
  deflectPressed: false,
  mendHeld: false,
  interactPressed: false,
};

export interface SaveSnapshot {
  beaconId: string;
  collectedItemIds: string[];
  flags: SimState['flags'];
  hp: number;
  resonance: number;
  shatteredCurtainIds?: string[];
}

export class GameSim {
  public state: SimState;
  private accumulator = 0;
  private eventQueue: SimEvent[] = [];

  constructor(save?: SaveSnapshot) {
    this.state = this.createInitialState(save);
  }

  private createInitialState(save?: SaveSnapshot): SimState {
    const platforms = createWorldPlatforms();
    const beacons = createBeacons();
    const loreItems = createLoreItems();
    const player = createPlayer();

    const flags: SimState['flags'] = save?.flags
      ? { ...save.flags }
      : {
          talkedTamsinOnce: false,
          zone1BeaconLit: false,
          zone2SentinelDefeated: false,
          bellRingerWrenchGiven: false,
          bossDefeated: false,
          seaReturned: false,
          heardOrenBuoy: false,
        };

    if (save) {
      const b = beacons.find((x) => x.id === save.beaconId);
      if (b) {
        b.lit = true;
        player.lastBeaconId = b.id;
        player.x = b.x;
        player.y = b.y + 0.1;
        player.z = b.z + 1.2;
      }
      for (const item of loreItems) {
        if (save.collectedItemIds.includes(item.id)) item.collected = true;
      }
      player.hp = player.maxHp;
      player.resonance = Math.min(player.maxResonance, Math.max(3, save.resonance));
    }

    const enemies = createEnemies();
    if (flags.zone2SentinelDefeated) {
      const sent = enemies.find((e) => e.id === 'enemy_z2_sentinel');
      if (sent) sent.alive = false;
    }

    // GW-G16: restore shattered salt-glass curtains from the save, plus a safety fallback —
    // any curtain behind (greater z than) the active lit beacon stays shattered, so the Zone 2
    // lock curtain (z -120) can never rebuild between the camera and Mara at beacon_z2 (z -127.3).
    const curtains = createSaltCurtains();
    if (save) {
      const savedIds = new Set(save.shatteredCurtainIds ?? []);
      const activeBeacon = beacons.find((x) => x.id === save.beaconId);
      for (const c of curtains) {
        if (savedIds.has(c.id)) c.shattered = true;
        if (activeBeacon && c.z > activeBeacon.z) c.shattered = true;
      }
    }

    const boss = createBoss();
    if (flags.bossDefeated) {
      boss.defeated = true;
      boss.active = false;
      boss.hp = 0;
      boss.sluicePinsBroken = 3;
      boss.aiState = 'defeated';
    }

    return {
      tick: 0,
      time: 0,
      zone: getZoneForZ(player.z),
      hitStopTimer: 0,
      windGustPhase: 0,
      windGustStrength: 0.25,
      player,
      platforms,
      curtains,
      updrafts: createWindUpdrafts(),
      bells: createBuoyBells(),
      amphorae: createAmphorae(),
      beacons,
      loreItems,
      npcs: createNpcs(),
      enemies,
      boss,
      projectiles: [],
      flags,
      onboarding: {
        moved: false,
        jumped: false,
        attacked: false,
        surged: false,
        snapVaulted: false,
        deflected: false,
      },
      activeDialogue: null,
      endingTimer: 0,
      endingShown: Boolean(flags.bossDefeated),
    };
  }

  public toSaveSnapshot(): SaveSnapshot {
    return {
      beaconId: this.state.player.lastBeaconId,
      collectedItemIds: this.state.loreItems.filter((i) => i.collected).map((i) => i.id),
      flags: { ...this.state.flags },
      hp: this.state.player.hp,
      resonance: this.state.player.resonance,
      shatteredCurtainIds: this.state.curtains.filter((c) => c.shattered).map((c) => c.id),
    };
  }

  public advance(frameDt: number, input: InputState): SimEvent[] {
    const clamped = Math.min(frameDt, 0.05);
    this.accumulator += clamped;
    let first = true;
    while (this.accumulator >= FIXED_DT) {
      this.stepFixed(
        first
          ? input
          : {
              ...input,
              jumpPressed: false,
              surgePressed: false,
              attackPressed: false,
              deflectPressed: false,
              interactPressed: false,
            },
      );
      first = false;
      this.accumulator -= FIXED_DT;
    }
    const out = this.eventQueue;
    this.eventQueue = [];
    return out;
  }

  public stepFixed(input: InputState): void {
    const s = this.state;
    s.tick += 1;
    s.time += FIXED_DT;

    // Traveling coastal wind gusts every ~7 s
    s.windGustPhase = (s.time / 7.0) % 1.0;
    const gustPulse = Math.max(0, Math.sin(s.windGustPhase * Math.PI * 2 - 0.8));
    s.windGustStrength = 0.22 + gustPulse * 0.78;

    // Real pendulum physics on hanging bronze buoy-bells
    for (const b of s.bells) {
      const windTorque = (s.windGustStrength - 0.25) * 1.45 * Math.cos(b.angle);
      const gravTorque = -(9.81 / b.ropeLength) * Math.sin(b.angle);
      b.angVel += (gravTorque + windTorque) * FIXED_DT;
      b.angVel *= Math.pow(0.92, FIXED_DT * 10);
      b.angle += b.angVel * FIXED_DT;
      if (b.ringCooldown > 0) b.ringCooldown = Math.max(0, b.ringCooldown - FIXED_DT);
      if (b.ringFlash > 0) b.ringFlash = Math.max(0, b.ringFlash - FIXED_DT);
    }

    // Hit-stop freezes combat & movement cleanly for crisp impact feel
    if (s.hitStopTimer > 0) {
      s.hitStopTimer = Math.max(0, s.hitStopTimer - FIXED_DT);
      return;
    }

    // Dialogue advance
    if (s.activeDialogue && input.interactPressed) {
      s.activeDialogue.index += 1;
      if (s.activeDialogue.index >= s.activeDialogue.lines.length) {
        s.activeDialogue = null;
      }
      return;
    }

    stepPlayer(s, input, FIXED_DT, this.eventQueue);
    stepEnemies(s, FIXED_DT, this.eventQueue);
    stepBoss(s, FIXED_DT, this.eventQueue);

    if (!s.player.dead) this.stepWorldInteractions(input);

    if (s.boss.active && s.activeDialogue) {
      s.activeDialogue = null;
    }
    const newZone = getZoneForZ(s.player.z);
    if (newZone !== s.zone) {
      s.zone = newZone;
      s.activeDialogue = null;
      const meta = ZONE_TITLES[newZone];
      this.eventQueue.push({ type: 'zone_entered', zone: newZone, title: meta.title, subtitle: meta.subtitle });
    }

    if (s.endingTimer > 0) {
      s.endingTimer += FIXED_DT;
    }
  }

  private stepWorldInteractions(input: InputState): void {
    const s = this.state;
    const p = s.player;

    // Auto-light Beacons when approaching (Bell-Ringer lights Beacon #1 ahead of you!)
    for (const b of s.beacons) {
      const d = Math.hypot(p.x - b.x, p.z - b.z);
      if (d <= 4.2 && !b.lit) {
        b.lit = true;
        p.lastBeaconId = b.id;
        p.hp = p.maxHp;
        if (b.id === 'beacon_z1') s.flags.zone1BeaconLit = true;
        this.eventQueue.push({ type: 'beacon_lit', id: b.id, name: b.name, x: b.x, y: b.y + 1.4, z: b.z });
      } else if (d <= 3.5 && b.lit && p.lastBeaconId !== b.id) {
        p.lastBeaconId = b.id;
      }
    }

    // Collectible Lore Items (silently added to inventory, never pickup popups!)
    for (const item of s.loreItems) {
      if (item.collected || item.id === 'last_release_key') continue;
      const d = Math.hypot(p.x - item.x, p.z - item.z);
      if (d <= 2.2 && Math.abs(p.y - item.y) < 2.2) {
        item.collected = true;
        this.eventQueue.push({ type: 'item_collected', id: item.id, name: item.name });
      }
    }

    // Silent Bell-Ringer actions
    for (const npc of s.npcs) {
      const d = Math.hypot(p.x - npc.x, p.z - npc.z);
      if (npc.kind === 'bell_ringer' && d <= 6.5 && !npc.acted) {
        npc.acted = true;
        if (npc.id === 'npc_bell_ringer_z2') {
          s.flags.bellRingerWrenchGiven = true;
          const wrench = s.loreItems.find((i) => i.id === 'last_release_key');
          if (wrench && !wrench.collected) {
            wrench.collected = true;
            this.eventQueue.push({ type: 'item_collected', id: wrench.id, name: wrench.name });
            this.eventQueue.push({ type: 'wrench_handoff', itemName: wrench.name });
          }
        }
      }

      if (input.interactPressed && d <= npc.interactRadius && !s.activeDialogue) {
        if (npc.kind === 'tamsin') {
          const lines = getTamsinDialogue(s.flags);
          s.flags.talkedTamsinOnce = true;
          s.activeDialogue = { speaker: npc.name, lines, index: 0 };
          this.eventQueue.push({ type: 'dialogue', speaker: npc.name, lines });
        } else if (npc.kind === 'recording_buoy') {
          const lines = getRecordingBuoyDialogue();
          s.flags.heardOrenBuoy = true;
          s.activeDialogue = { speaker: npc.name, lines, index: 0 };
          this.eventQueue.push({ type: 'dialogue', speaker: npc.name, lines });
        }
      }
    }
  }

  public getNearestInteractable(): { id: string; name: string; x: number; y: number; z: number } | null {
    const p = this.state.player;
    for (const npc of this.state.npcs) {
      if (npc.kind === 'bell_ringer') continue;
      const d = Math.hypot(p.x - npc.x, p.z - npc.z);
      if (d <= npc.interactRadius) {
        return { id: npc.id, name: npc.name, x: npc.x, y: npc.y + 2.0, z: npc.z };
      }
    }
    return null;
  }

  public teleportToZone(zone: ZoneId): void {
    const p = this.state.player;
    p.dead = false;
    p.hp = p.maxHp;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.grounded = true;
    refundSurge(p);
    p.airJumpAvailable = true;
    if (zone === 1) {
      p.x = 0;
      p.y = 0.05;
      p.z = -4.0;
      p.yaw = Math.PI;
    } else if (zone === 2) {
      p.x = 0;
      p.y = 3.65;
      p.z = -97.0;
      p.yaw = Math.PI;
    } else {
      p.x = 0;
      p.y = 2.05;
      p.z = -152.0;
      p.yaw = Math.PI;
    }
    this.state.zone = zone;
  }

  public consumeEvents(): SimEvent[] {
    const out = this.eventQueue;
    this.eventQueue = [];
    return out;
  }
}

export { TUNING, FIXED_DT, ZONE_TITLES };
