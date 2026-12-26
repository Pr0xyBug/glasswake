
import { describe, expect, it } from 'vitest';
import {
  AUDIO_SETTINGS_KEY,
  DEFAULT_AUDIO_SETTINGS,
  decideMusicSwitch,
  loadAudioSettings,
  microVariation,
  perceptualGain,
  pickVariantIndex,
  saveAudioSettings,
  tierForAudioUrl,
} from '../../audio/audio';
import { EMPTY_INPUT, GameSim } from '../engine';
import type { SimEvent } from '../types';

function memStorage(initial?: Record<string, string>) {
  const m = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    dump: () => Object.fromEntries(m),
  };
}

describe('AUD-R1-01 switchLoopMusic preload race / pendingMusicKey recovery', () => {
  it('defers (does not commit) when the buffer is not decoded yet, then starts once decoded', () => {
    // First frame on Title: mus_title still decoding -> defer, current key untouched.
    expect(decideMusicSwitch({ currentKey: '', currentPlaying: false, requested: 'title', bufferReady: false, ctxRunning: true })).toBe('defer');
    // Buffer finishes decoding -> start.
    expect(decideMusicSwitch({ currentKey: '', currentPlaying: false, requested: 'title', bufferReady: true, ctxRunning: true })).toBe('start');
    // Already playing -> noop.
    expect(decideMusicSwitch({ currentKey: 'title', currentPlaying: true, requested: 'title', bufferReady: true, ctxRunning: true })).toBe('noop');
  });

  it('defers while the AudioContext is not running and recovers after unlock', () => {
    expect(decideMusicSwitch({ currentKey: '', currentPlaying: false, requested: 'title', bufferReady: true, ctxRunning: false })).toBe('defer');
    expect(decideMusicSwitch({ currentKey: '', currentPlaying: false, requested: 'title', bufferReady: true, ctxRunning: true })).toBe('start');
  });

  it('retries a key that was recorded but never actually started (old race symptom)', () => {
    expect(decideMusicSwitch({ currentKey: 'title', currentPlaying: false, requested: 'title', bufferReady: true, ctxRunning: true })).toBe('start');
  });

  it('intentional silence is allowed and idempotent', () => {
    expect(decideMusicSwitch({ currentKey: 'zone2_aqueduct', currentPlaying: true, requested: '', bufferReady: false, ctxRunning: true })).toBe('silence');
    expect(decideMusicSwitch({ currentKey: '', currentPlaying: false, requested: '', bufferReady: false, ctxRunning: true })).toBe('noop');
  });
});

describe('AUD-R1-04 audio settings persistence + mute', () => {
  it('returns defaults for fresh / cleared storage', () => {
    expect(loadAudioSettings(memStorage())).toEqual(DEFAULT_AUDIO_SETTINGS);
    expect(loadAudioSettings(null)).toEqual(DEFAULT_AUDIO_SETTINGS);
  });

  it('round-trips master/music/sfx/muted through glasswake_audio_v1', () => {
    const st = memStorage();
    saveAudioSettings({ master: 0.35, music: 0.5, sfx: 1, muted: true }, st);
    expect(JSON.parse(st.dump()[AUDIO_SETTINGS_KEY])).toEqual({ master: 0.35, music: 0.5, sfx: 1, muted: true });
    expect(loadAudioSettings(st)).toEqual({ master: 0.35, music: 0.5, sfx: 1, muted: true });
  });

  it('falls back safely on corrupt JSON and clamps out-of-range values', () => {
    expect(loadAudioSettings(memStorage({ [AUDIO_SETTINGS_KEY]: '{nope' }))).toEqual(DEFAULT_AUDIO_SETTINGS);
    expect(loadAudioSettings(memStorage({ [AUDIO_SETTINGS_KEY]: JSON.stringify({ master: 4, music: -2, sfx: 'x', muted: 'yes' }) }))).toEqual({
      master: 1,
      music: 0,
      sfx: DEFAULT_AUDIO_SETTINGS.sfx,
      muted: false,
    });
  });
});

describe('AUD-R1-07 anti-repeat variant selection & micro-variation', () => {
  it('never repeats the same variant twice in a row for groups with >= 2 variants', () => {
    for (const len of [2, 3, 4, 8]) {
      let last = -1;
      let seed = 12345;
      const rand = () => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed / 2147483648;
      };
      const seen = new Set<number>();
      for (let i = 0; i < 500; i++) {
        const idx = pickVariantIndex(len, last, rand);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(len);
        if (last >= 0) expect(idx).not.toBe(last);
        seen.add(idx);
        last = idx;
      }
      expect(seen.size).toBe(len);
    }
  });

  it('single-variant groups always return 0 and micro-variation stays within +/-4% and +/-0.8 dB', () => {
    expect(pickVariantIndex(1, 0)).toBe(0);
    for (let i = 0; i <= 20; i++) {
      const mv = microVariation(() => i / 20);
      expect(mv.rate).toBeGreaterThanOrEqual(0.96 - 1e-9);
      expect(mv.rate).toBeLessThanOrEqual(1.04 + 1e-9);
      const db = 20 * Math.log10(mv.gain);
      expect(Math.abs(db)).toBeLessThanOrEqual(0.8 + 1e-9);
    }
  });
});

describe('AUD-R1-09 tiered preload classification', () => {
  it('keeps Title music + UI SFX in tier 0 and pushes Zone 2 / boss audio later', () => {
    expect(tierForAudioUrl('music', 'title')).toBe(0);
    expect(tierForAudioUrl('sfx', 'ui_hover')).toBe(0);
    expect(tierForAudioUrl('music', 'zone1_vista')).toBe(1);
    expect(tierForAudioUrl('sfx', 'jump')).toBe(1);
    expect(tierForAudioUrl('ambience', 'wind_coastal')).toBe(1);
    expect(tierForAudioUrl('music', 'zone2_aqueduct')).toBe(2);
    expect(tierForAudioUrl('music', 'boss_p1')).toBe(3);
    expect(tierForAudioUrl('music', 'boss_p3')).toBe(3);
    expect(tierForAudioUrl('sfx', 'boss_wake')).toBe(3);
  });
});

describe('AUD-R1-10 perceptual volume curve', () => {
  it('uses a quadratic taper, is monotonic, and clamps', () => {
    expect(perceptualGain(0)).toBe(0);
    expect(perceptualGain(1)).toBe(1);
    expect(perceptualGain(0.5)).toBeCloseTo(0.25, 6);
    expect(perceptualGain(0.8)).toBeCloseTo(0.64, 6);
    expect(perceptualGain(-1)).toBe(0);
    expect(perceptualGain(2)).toBe(1);
    let prev = -1;
    for (let v = 0; v <= 1.0001; v += 0.05) {
      const g = perceptualGain(v);
      expect(g).toBeGreaterThanOrEqual(prev);
      prev = g;
    }
  });
});

describe('AUD-R1-03 Gold/Red telegraph events', () => {
  it('Barnacle-Hulk emits telegraph events when it begins windup', () => {
    const sim = new GameSim();
    sim.teleportToZone(2);
    const hulk = sim.state.enemies.find((e) => e.id === 'enemy_z2_hulk_1')!;
    sim.state.player.x = hulk.x;
    sim.state.player.y = hulk.y;
    sim.state.player.z = hulk.z + 2.4;
    hulk.hp = 1e6;
    const tells: SimEvent[] = [];
    for (let i = 0; i < 120 * 12; i++) {
      const evs = sim.advance(1 / 120, EMPTY_INPUT);
      for (const e of evs) if (e.type === 'telegraph') tells.push(e);
      sim.state.player.hp = sim.state.player.maxHp;
      sim.state.player.dead = false;
      if (tells.length >= 2) break;
    }
    expect(tells.length).toBeGreaterThanOrEqual(2);
    const colors = new Set(tells.map((t) => (t as { color: string }).color));
    expect(colors.has('gold')).toBe(true);
    expect(colors.has('red')).toBe(true);
    expect(tells.every((t) => (t as { source: string }).source === 'enemy')).toBe(true);
  });

  it('Vesper-IX emits telegraph events when it begins windup', () => {
    const sim = new GameSim();
    sim.teleportToZone(3);
    const b = sim.state.boss;
    const tells: SimEvent[] = [];
    for (let i = 0; i < 120 * 15; i++) {
      // Keep Mara close to the boss so it engages
      sim.state.player.x = b.x;
      sim.state.player.z = b.z + 4.0;
      sim.state.player.hp = sim.state.player.maxHp;
      sim.state.player.dead = false;
      b.hp = b.maxHp;
      const evs = sim.advance(1 / 120, EMPTY_INPUT);
      for (const e of evs) if (e.type === 'telegraph') tells.push(e);
      if (tells.length >= 2) break;
    }
    expect(b.active).toBe(true);
    expect(tells.length).toBeGreaterThanOrEqual(2);
    expect(tells.every((t) => (t as { source: string }).source === 'boss')).toBe(true);
  });
});

describe('AUD-R1-05 jump / land / mend_charge events', () => {
  it('emits mend_charge once when Mara begins holding Mend', () => {
    const sim = new GameSim();
    const p = sim.state.player;
    p.hp = 2;
    p.resonance = 3;
    let charges = 0;
    for (let i = 0; i < 60; i++) {
      for (const e of sim.advance(1 / 120, { ...EMPTY_INPUT, mendHeld: true })) if (e.type === 'mend_charge') charges++;
    }
    expect(charges).toBe(1);
  });

  it('emits jump on takeoff and land on touchdown', () => {
    const sim = new GameSim();
    const got: string[] = [];
    for (const e of sim.advance(1 / 120, { ...EMPTY_INPUT, jumpPressed: true, jumpHeld: true })) got.push(e.type);
    for (let i = 0; i < 240; i++) {
      const evs = sim.advance(1 / 120, { ...EMPTY_INPUT, jumpHeld: true });
      for (const e of evs) got.push(e.type === 'land' ? (e.heavy ? 'land_heavy' : 'land_light') : e.type);
      if (got.includes('land_light') || got.includes('land_heavy')) break;
    }
    // The jump event is emitted on the tick the buffered jump executes (first step above).
    expect(got.includes('jump')).toBe(true);
    expect(got.includes('land_light')).toBe(true);

    // High fall -> heavy landing
    const sim2 = new GameSim();
    sim2.state.player.y = 14;
    sim2.state.player.grounded = false;
    sim2.state.player.coyoteTimer = 0;
    let heavy: boolean | null = null;
    for (let i = 0; i < 480 && heavy === null; i++) {
      for (const e of sim2.advance(1 / 120, EMPTY_INPUT)) if (e.type === 'land') heavy = e.heavy;
    }
    expect(heavy).toBe(true);
  });
});
