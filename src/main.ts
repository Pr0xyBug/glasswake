import './ui/styles.css';
import { EMPTY_INPUT, GameSim, type SaveSnapshot, ZONE_TITLES } from './sim/engine';
import type { ZoneId } from './sim/types';
import { GameRenderer } from './render/renderer';
import { AudioManager } from './audio/audio';
import { InputManager } from './ui/input';
import { HudController } from './ui/hud';

const SAVE_KEY = 'glasswake_save_v1';

function loadSave(): SaveSnapshot | undefined {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? (JSON.parse(raw) as SaveSnapshot) : undefined;
  } catch {
    return undefined;
  }
}

function writeSave(snap: SaveSnapshot): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(snap));
  } catch {
    // ignore
  }
}

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const hudRoot = document.getElementById('hud-root') as HTMLElement;

let sim = new GameSim(loadSave());
let isTitleMode = true;

const renderer = new GameRenderer(canvas);
const audio = new AudioManager();
const input = new InputManager(canvas);

// Load all 21 rigged & modular GLBs and pass manifest to AudioManager
void renderer.initAssets(sim.state).then(() => {
  audio.setManifest(renderer.assets.manifest);
});

const hud = new HudController(hudRoot, input, {
  onStartNewRun: () => {
    audio.unlock();
    audio.resetRunAudio();
    audio.beginRunPreload();
    sim = new GameSim();
    isTitleMode = false;
    hud.setTitleMode(false, true);
    void renderer.preloadZone2And3();
    hud.showZoneCard(ZONE_TITLES[1].title, ZONE_TITLES[1].subtitle);
    renderer.kineticCam.snapTo(sim.state);
    writeSave(sim.toSaveSnapshot());
  },
  onContinueRun: () => {
    audio.unlock();
    audio.resetRunAudio();
    audio.beginRunPreload();
    sim = new GameSim(loadSave());
    isTitleMode = false;
    hud.setTitleMode(false, true);
    void renderer.preloadZone2And3();
    const meta = ZONE_TITLES[sim.state.zone];
    hud.showZoneCard(meta.title, meta.subtitle);
    renderer.kineticCam.snapTo(sim.state);
  },
  onReturnToTitle: () => {
    writeSave(sim.toSaveSnapshot());
    audio.resetRunAudio();
    isTitleMode = true;
    hud.setTitleMode(true, Boolean(loadSave()));
  },
  onVolumesChange: (m, mu, s, muted) => audio.setVolumes(m, mu, s, muted),
  onSensitivityChange: (sens) => {
    input.cameraSensitivity = sens;
  },
  onReducedMotionChange: (r) => renderer.kineticCam.setReducedMotion(r),
  onQualityChange: (q) => renderer.setQuality(q),
  onAdvanceDialogue: () => {
    if (sim.state.activeDialogue) {
      sim.state.activeDialogue.index += 1;
      if (sim.state.activeDialogue.index >= sim.state.activeDialogue.lines.length) {
        sim.state.activeDialogue = null;
      }
    }
  },
  onPauseChanged: (paused) => audio.setPaused(paused),
  onUiSound: (kind) => audio.playUi(kind),
});

hud.setTitleMode(true, Boolean(loadSave()));

input.onOrbitDelta = (dx, dy) => {
  if (!isTitleMode && !hud.isPaused()) {
    renderer.kineticCam.orbit(dx, dy);
  }
};
input.onTogglePause = () => hud.togglePause();
input.onToggleInventory = () => hud.toggleInventory(sim.state);
input.onAnyInteract = () => audio.unlock();

window.addEventListener('resize', () => renderer.resize());

// Deterministic Playwright / QA verification hook
interface GlasswakeTestHook {
  getState: () => typeof sim.state;
  getRenderStats: () => ReturnType<typeof renderer.getStats>;
  startNewRun: () => void;
  teleportToZone: (z: ZoneId) => void;
  setBossPhase: (phase: 1 | 2 | 3) => void;
  triggerVfxDemo: () => void;
  openTamsinDialogue: () => void;
  openOptions: () => void;
  getAudioDebug: () => ReturnType<typeof audio.getMusicDebug>;
  unlockAudio: () => void;
}

(window as unknown as { __glasswakeTest: GlasswakeTestHook }).__glasswakeTest = {
  getState: () => sim.state,
  getRenderStats: () => renderer.getStats(),
  startNewRun: () => {
    audio.resetRunAudio();
    audio.beginRunPreload();
    sim = new GameSim();
    void renderer.preloadZone2And3();
    isTitleMode = false;
    hud.setTitleMode(false, true);
    hud.showZoneCard(ZONE_TITLES[1].title, ZONE_TITLES[1].subtitle);
    renderer.kineticCam.snapTo(sim.state);
  },
  teleportToZone: (z: ZoneId) => {
    if (isTitleMode) {
      isTitleMode = false;
      hud.setTitleMode(false, true);
    }
    void renderer.preloadZone2And3();
    sim.teleportToZone(z);
    for (let i = 0; i < 6; i++) sim.stepFixed(EMPTY_INPUT);
    renderer.kineticCam.snapTo(sim.state);
    const meta = ZONE_TITLES[z];
    hud.showZoneCard(meta.title, meta.subtitle);
  },
  setBossPhase: (phase: 1 | 2 | 3) => {
    sim.state.boss.active = true;
    sim.state.boss.phase = phase;
    sim.state.boss.sluicePinsBroken = phase - 1;
    sim.state.boss.hp = Math.round(sim.state.boss.maxHp * (phase === 1 ? 1.0 : phase === 2 ? 0.55 : 0.22));
  },
  triggerVfxDemo: () => {
    const p = sim.state.player;
    renderer.vfx.spawnSparks(p.x, p.y + 1.4, p.z - 2.2, 'amber', 32, 9);
    renderer.vfx.spawnSparks(p.x - 1.2, p.y + 1.6, p.z - 2.5, 'crimson', 20, 8);
    renderer.vfx.spawnRing(p.x, p.y + 0.8, p.z - 2.2, 'gold', 4.6, 0.7);
    renderer.vfx.spawnShards(p.x + 1.0, p.y + 1.2, p.z - 2.4, 18);
  },
  openTamsinDialogue: () => {
    const tamsin = sim.state.npcs.find((n) => n.kind === 'tamsin');
    if (tamsin) {
      sim.state.player.x = tamsin.x + 1.6;
      sim.state.player.y = tamsin.y;
      sim.state.player.z = tamsin.z + 1.4;
      renderer.kineticCam.snapTo(sim.state);
      sim.stepFixed({ ...EMPTY_INPUT, interactPressed: true });
    }
  },
  openOptions: () => hud.openOptions(),
  getAudioDebug: () => audio.getMusicDebug(),
  unlockAudio: () => audio.unlock(),
};

let lastTime = performance.now();

function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (isTitleMode) {
    sim.state.time += dt;
    sim.state.windGustPhase = (sim.state.time / 7.0) % 1.0;
    sim.state.windGustStrength = 0.25 + Math.max(0, Math.sin(sim.state.windGustPhase * Math.PI * 2)) * 0.7;
    audio.updateAmbience(sim.state, true);
    renderer.render(sim.state, dt, true);
    return;
  }

  if (!hud.isPaused()) {
    const inp = input.poll(renderer.kineticCam.yaw, dt);
    const events = sim.advance(dt, inp);
    if (events.length > 0) {
      renderer.handleEvents(events);
      audio.handleEvents(events);
      for (const ev of events) {
        if (ev.type === 'zone_entered') {
          audio.onZoneEntered(ev.zone);
          hud.showZoneCard(ev.title, ev.subtitle);
        } else if (ev.type === 'beacon_lit' || ev.type === 'item_collected' || ev.type === 'boss_defeated' || ev.type === 'curtain_pierce') {
          writeSave(sim.toSaveSnapshot());
        } else if (ev.type === 'wrench_handoff') {
          hud.showToast('Obtained: Counterweight Wrench — Bell-Ringer\'s cracked lens broke Oren\'s lock.');
        } else if (ev.type === 'hit_stop') {
          input.rumble(Math.min(1, ev.shake), Math.round(ev.duration * 1000));
        }
      }
    }
    audio.updateAmbience(sim.state, false);
  }

  renderer.render(sim.state, dt, false);
  hud.update(sim.state, dt, sim.getNearestInteractable());
}

requestAnimationFrame(frame);
