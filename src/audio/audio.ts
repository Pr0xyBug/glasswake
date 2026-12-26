import type { SimEvent, SimState } from '../sim/types';
import type { AssetManifest } from '../render/assets';

// ---------------------------------------------------------------------------
// Pure helpers (AUD-R1-01 / 04 / 07 / 09 / 10) — exported for Vitest.
// ---------------------------------------------------------------------------

export const AUDIO_SETTINGS_KEY = 'glasswake_audio_v1';

export interface AudioSettings {
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = { master: 0.8, music: 0.7, sfx: 0.85, muted: false };

function clamp01(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

/** AUD-R1-10: perceptual (quadratic) slider taper. 0 -> 0, 1 -> 1. */
export function perceptualGain(v: number): number {
  const x = clamp01(v, 0);
  return x * x;
}

/** AUD-R1-04: read persisted settings with safe defaults for fresh / corrupt storage. */
export function loadAudioSettings(storage?: Pick<Storage, 'getItem'> | null): AudioSettings {
  const out: AudioSettings = { ...DEFAULT_AUDIO_SETTINGS };
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    const raw = store?.getItem(AUDIO_SETTINGS_KEY);
    if (!raw) return out;
    const parsed = JSON.parse(raw) as Partial<AudioSettings> | null;
    if (!parsed || typeof parsed !== 'object') return out;
    out.master = clamp01(parsed.master, out.master);
    out.music = clamp01(parsed.music, out.music);
    out.sfx = clamp01(parsed.sfx, out.sfx);
    out.muted = typeof parsed.muted === 'boolean' ? parsed.muted : false;
  } catch {
    // Corrupt JSON or blocked storage -> defaults
  }
  return out;
}

export function saveAudioSettings(settings: AudioSettings, storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    store?.setItem(AUDIO_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore quota / privacy errors
  }
}

/**
 * AUD-R1-01: decide what switchLoopMusic should do.
 * - 'noop'  : requested key already playing (or intentionally silent already)
 * - 'defer' : buffer not decoded yet or context not running -> remember pendingMusicKey
 * - 'start' : fade old loop and start requested key
 * - 'silence': fade to silence (key === '')
 */
export function decideMusicSwitch(args: {
  currentKey: string;
  currentPlaying: boolean;
  requested: string;
  bufferReady: boolean;
  ctxRunning: boolean;
}): 'noop' | 'defer' | 'start' | 'silence' {
  const { currentKey, currentPlaying, requested, bufferReady, ctxRunning } = args;
  if (requested === '') {
    if (currentKey === '' && !currentPlaying) return 'noop';
    return ctxRunning ? 'silence' : 'defer';
  }
  if (currentKey === requested && currentPlaying) return 'noop';
  if (!ctxRunning || !bufferReady) return 'defer';
  return 'start';
}

/** AUD-R1-07: anti-repeat variant pick — never the same index twice in a row when length >= 2. */
export function pickVariantIndex(length: number, lastIndex: number, rand: () => number = Math.random): number {
  if (length <= 1) return 0;
  if (lastIndex < 0 || lastIndex >= length) return Math.min(length - 1, Math.floor(rand() * length));
  // Pick uniformly among the other length-1 variants.
  const r = Math.min(length - 2, Math.floor(rand() * (length - 1)));
  return r >= lastIndex ? r + 1 : r;
}

/** AUD-R1-07: subtle micro-variation ranges. */
export const MICRO_RATE_RANGE = 0.04; // +/-4%
export const MICRO_GAIN_DB = 0.8; // +/-0.8 dB
export function microVariation(rand: () => number = Math.random): { rate: number; gain: number } {
  const rate = 1 + (rand() * 2 - 1) * MICRO_RATE_RANGE;
  const db = (rand() * 2 - 1) * MICRO_GAIN_DB;
  return { rate, gain: Math.pow(10, db / 20) };
}

/** Pitch-sensitive musical cues keep authored pitch (Snap-Vault D-Dorian ladder, buoy bells, UI chimes). */
const PITCH_LOCKED_GROUPS = new Set(['snapvault', 'buoy_bell_strike', 'ui_confirm', 'beacon_ignite', 'mend_complete']);

export type AudioTier = 0 | 1 | 2 | 3;

const TIER0_SFX = new Set(['ui_click', 'ui_hover', 'ui_confirm', 'ui_back', 'ui_pause']);
const TIER2_SFX = new Set<string>([]);
const TIER3_SFX = new Set(['boss_wake', 'hit_boss_phase']);

/** AUD-R1-09: classify a manifest audio URL into a preload tier. */
export function tierForAudioUrl(kind: 'music' | 'ambience' | 'sfx', key: string): AudioTier {
  if (kind === 'music') {
    if (key === 'title') return 0;
    if (key === 'zone1_vista') return 1;
    if (key === 'zone2_aqueduct') return 2;
    return 3; // boss_p1/p2/p3/boss_victory
  }
  if (kind === 'ambience') return 1;
  if (TIER0_SFX.has(key)) return 0;
  if (TIER2_SFX.has(key)) return 2;
  if (TIER3_SFX.has(key)) return 3;
  return 1;
}

const PRELOAD_CONCURRENCY = 4;

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private musicDuckGain: GainNode | null = null;
  private ambienceBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private uiBus: GainNode | null = null;
  private pauseFilter: BiquadFilterNode | null = null;

  private masterVol = DEFAULT_AUDIO_SETTINGS.master;
  private musicVol = DEFAULT_AUDIO_SETTINGS.music;
  private sfxVol = DEFAULT_AUDIO_SETTINGS.sfx;
  private muted = false;
  private unlocked = false;
  private manifest: AssetManifest | null = null;

  private buffers = new Map<string, AudioBuffer>();
  private inflight = new Map<string, Promise<AudioBuffer | null>>();

  // AUD-R1-09 tiered preload queue
  private tierUrls: Record<AudioTier, string[]> = { 0: [], 1: [], 2: [], 3: [] };
  private tierQueued = new Set<string>();
  private queue: string[] = [];
  private activeLoads = 0;
  private highestTierRequested: AudioTier = 0;
  private runPreloadStarted = false;

  // Looping music & ambience nodes
  private ambienceLoops = new Map<string, { src: AudioBufferSourceNode; gain: GainNode }>();
  private currentMusicKey = '';
  private currentMusicNode: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private pendingMusicKey: string | null = null;
  private pendingMusicFade = 2.0;

  // Sample-locked 3-stem Vesper-IX boss score
  private bossStemsActive = false;
  private bossStems: {
    p1: { src: AudioBufferSourceNode; gain: GainNode };
    p2: { src: AudioBufferSourceNode; gain: GainNode };
    p3: { src: AudioBufferSourceNode; gain: GainNode };
  } | null = null;
  private bossPhaseApplied = 1;
  private zone1VistaEntered = false;

  // AUD-R1-07 per-group anti-repeat + cooldown state
  private lastVariant = new Map<string, number>();
  private lastTriggerMs = new Map<string, number>();

  constructor() {
    const s = loadAudioSettings();
    this.masterVol = s.master;
    this.musicVol = s.music;
    this.sfxVol = s.sfx;
    this.muted = s.muted;
  }

  public getSettings(): AudioSettings {
    return { master: this.masterVol, music: this.musicVol, sfx: this.sfxVol, muted: this.muted };
  }

  public setManifest(manifest: AssetManifest | null): void {
    this.manifest = manifest;
    if (manifest) this.buildTiers(manifest);
    if (this.unlocked && manifest) {
      this.requestTier(0);
    }
  }

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().then(() => this.onContextRunning()).catch(() => undefined);
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      // Master safety limiter (-1.5 dB, ratio 12)
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.ratio.value = 12;

      // Pause low-pass filter (18 kHz -> 800 Hz over 180 ms on Pause)
      this.pauseFilter = this.ctx.createBiquadFilter();
      this.pauseFilter.type = 'lowpass';
      this.pauseFilter.frequency.value = 18000;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : perceptualGain(this.masterVol);

      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = perceptualGain(this.musicVol);
      this.musicDuckGain = this.ctx.createGain();
      this.musicDuckGain.gain.value = 1.0;

      this.ambienceBus = this.ctx.createGain();
      this.ambienceBus.gain.value = perceptualGain(this.musicVol) * 0.85;

      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = perceptualGain(this.sfxVol);

      this.uiBus = this.ctx.createGain();
      this.uiBus.gain.value = perceptualGain(this.sfxVol) * 0.9;

      // Routing: music -> duck -> pauseFilter -> master -> limiter -> destination
      this.musicBus.connect(this.musicDuckGain);
      this.musicDuckGain.connect(this.pauseFilter);
      this.ambienceBus.connect(this.pauseFilter);
      this.pauseFilter.connect(this.masterGain);
      this.sfxBus.connect(this.masterGain);
      this.uiBus.connect(this.masterGain);
      this.masterGain.connect(limiter);
      limiter.connect(this.ctx.destination);

      this.unlocked = true;
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().then(() => this.onContextRunning()).catch(() => undefined);
      }
      if (this.manifest) {
        this.requestTier(0);
        if (this.runPreloadStarted) this.requestTier(this.highestTierRequested < 1 ? 1 : this.highestTierRequested);
      }
    } catch {
      // Fail gracefully in headless browsers
    }
  }

  private onContextRunning(): void {
    this.flushPendingMusic();
  }

  // -------------------------------------------------------------------------
  // AUD-R1-09: tiered, concurrency-throttled preloading
  // -------------------------------------------------------------------------

  private buildTiers(manifest: AssetManifest): void {
    this.tierUrls = { 0: [], 1: [], 2: [], 3: [] };
    const add = (kind: 'music' | 'ambience' | 'sfx', key: string, url: string | null) => {
      if (!url) return;
      const t = tierForAudioUrl(kind, key);
      if (!this.tierUrls[t].includes(url)) this.tierUrls[t].push(url);
    };
    for (const [k, v] of Object.entries(manifest.audio.music)) add('music', k, v);
    for (const [k, v] of Object.entries(manifest.audio.ambience)) add('ambience', k, v);
    for (const [k, v] of Object.entries(manifest.audio.sfx)) {
      if (Array.isArray(v)) for (const u of v) add('sfx', k, u);
      else add('sfx', k, v);
    }
  }

  /** Queue every tier up to and including `tier` (idempotent). */
  public requestTier(tier: AudioTier): void {
    if (!this.manifest || !this.ctx) return;
    if (tier > this.highestTierRequested) this.highestTierRequested = tier;
    for (let t = 0 as AudioTier; t <= tier; t = (t + 1) as AudioTier) {
      for (const url of this.tierUrls[t]) {
        if (this.buffers.has(url) || this.tierQueued.has(url)) continue;
        this.tierQueued.add(url);
        this.queue.push(url);
      }
    }
    this.pumpQueue();
  }

  /** Called on Start Run / Continue: Tier 1 now, then Tier 2 and Tier 3 stream in the background. */
  public beginRunPreload(): void {
    this.runPreloadStarted = true;
    if (!this.unlocked || !this.manifest) return;
    this.requestTier(1);
  }

  /** Called on zone entry so later-zone audio is guaranteed loaded even if background streaming lagged. */
  public onZoneEntered(zone: number): void {
    if (!this.unlocked) return;
    if (zone >= 3) this.requestTier(3);
    else if (zone === 2) this.requestTier(2);
  }

  private pumpQueue(): void {
    while (this.activeLoads < PRELOAD_CONCURRENCY && this.queue.length > 0) {
      const url = this.queue.shift()!;
      if (this.buffers.has(url)) continue;
      this.activeLoads++;
      void this.loadBuffer(url).finally(() => {
        this.activeLoads--;
        this.onBufferReady();
        if (this.queue.length === 0 && this.activeLoads === 0) this.onTierQueueDrained();
        this.pumpQueue();
      });
    }
  }

  private onTierQueueDrained(): void {
    // Background-stream the next tier after the current one finishes.
    if (!this.runPreloadStarted) return;
    if (this.highestTierRequested < 3) {
      const next = (this.highestTierRequested + 1) as AudioTier;
      // Small delay keeps Tier 1 decode off the critical Start Run frames.
      setTimeout(() => {
        if (this.highestTierRequested < next) this.requestTier(next);
      }, next === 2 ? 600 : 1500);
    }
  }

  private loadBuffer(url: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return Promise.resolve(null);
    const existing = this.buffers.get(url);
    if (existing) return Promise.resolve(existing);
    const pending = this.inflight.get(url);
    if (pending) return pending;
    const ctx = this.ctx;
    const p = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const buf = await ctx.decodeAudioData(arr);
        this.buffers.set(url, buf);
        return buf;
      } catch {
        return null;
      } finally {
        this.inflight.delete(url);
      }
    })();
    this.inflight.set(url, p);
    return p;
  }

  /** On-demand decode for anything requested before its tier finished. */
  private requestOnDemand(url: string): void {
    if (this.buffers.has(url) || !this.ctx) return;
    // Prioritize: move to front of queue if queued, else load immediately.
    const qi = this.queue.indexOf(url);
    if (qi > 0) {
      this.queue.splice(qi, 1);
      this.queue.unshift(url);
      return;
    }
    if (qi === 0) return;
    this.tierQueued.add(url);
    void this.loadBuffer(url).then(() => this.onBufferReady());
  }

  private onBufferReady(): void {
    this.ensureAmbienceRunning();
    this.flushPendingMusic();
  }

  private ensureAmbienceRunning(): void {
    if (!this.ctx || !this.ambienceBus || !this.manifest) return;
    for (const [key, url] of Object.entries(this.manifest.audio.ambience)) {
      if (!url || this.ambienceLoops.has(key)) continue;
      const buf = this.buffers.get(url);
      if (!buf) continue;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = this.ctx.createGain();
      gain.gain.value = key === 'wind_coastal' ? 0.35 : 0.18;
      src.connect(gain);
      gain.connect(this.ambienceBus);
      src.start();
      this.ambienceLoops.set(key, { src, gain });
    }
  }

  // -------------------------------------------------------------------------
  // AUD-R1-04 / AUD-R1-10: volumes, mute, persistence
  // -------------------------------------------------------------------------

  public setVolumes(master: number, music: number, sfx: number, muted?: boolean): void {
    this.masterVol = clamp01(master, this.masterVol);
    this.musicVol = clamp01(music, this.musicVol);
    this.sfxVol = clamp01(sfx, this.sfxVol);
    if (typeof muted === 'boolean') this.muted = muted;
    this.applyVolumes();
    saveAudioSettings(this.getSettings());
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyVolumes();
    saveAudioSettings(this.getSettings());
  }

  private applyVolumes(): void {
    const ctx = this.ctx;
    const smooth = (node: GainNode | null, target: number) => {
      if (!node) return;
      if (ctx) node.gain.setTargetAtTime(target, ctx.currentTime, 0.02);
      else node.gain.value = target;
    };
    smooth(this.masterGain, this.muted ? 0 : perceptualGain(this.masterVol));
    const music = perceptualGain(this.musicVol);
    smooth(this.musicBus, music);
    smooth(this.ambienceBus, music * 0.85);
    const sfx = perceptualGain(this.sfxVol);
    smooth(this.sfxBus, sfx);
    smooth(this.uiBus, sfx * 0.9);
  }

  public setPaused(paused: boolean): void {
    if (!this.pauseFilter || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.pauseFilter.frequency.setTargetAtTime(paused ? 800 : 18000, now, 0.06);
    if (paused) this.playSfxGroup('ui_pause', 0, true);
  }

  public playUi(kind: 'ui_click' | 'ui_hover' | 'ui_confirm' | 'ui_back'): void {
    this.playSfxGroup(kind, 0, true);
  }

  private duckMusic(): void {
    if (!this.ctx || !this.musicDuckGain) return;
    const now = this.ctx.currentTime;
    // -4.0 dB (~0.63 linear), attack 10 ms, hold 140 ms, release 280 ms
    this.musicDuckGain.gain.cancelScheduledValues(now);
    this.musicDuckGain.gain.setTargetAtTime(0.63, now, 0.01);
    this.musicDuckGain.gain.setTargetAtTime(1.0, now + 0.15, 0.12);
  }

  // -------------------------------------------------------------------------
  // AUD-R1-01: music switching with pending-key recovery
  // -------------------------------------------------------------------------

  private switchLoopMusic(key: string, fadeSec = 2.0): void {
    if (!this.ctx || !this.musicBus || !this.manifest) return;
    const url = key ? this.manifest.audio.music[key] : null;
    if (key && !url) return;
    const buf = url ? this.buffers.get(url) ?? null : null;
    const decision = decideMusicSwitch({
      currentKey: this.currentMusicKey,
      currentPlaying: this.currentMusicNode !== null,
      requested: key,
      bufferReady: !key || buf !== null,
      ctxRunning: this.ctx.state === 'running',
    });

    if (decision === 'noop') {
      if (this.pendingMusicKey === key) this.pendingMusicKey = null;
      return;
    }
    if (decision === 'defer') {
      this.pendingMusicKey = key;
      this.pendingMusicFade = fadeSec;
      if (url && !buf) this.requestOnDemand(url);
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().then(() => this.onContextRunning()).catch(() => undefined);
      }
      return;
    }

    this.pendingMusicKey = null;
    const now = this.ctx.currentTime;
    this.fadeOutCurrentMusic(now, fadeSec);
    this.currentMusicKey = key;
    if (decision === 'silence' || !buf) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.75, now + fadeSec);
    src.connect(gain);
    gain.connect(this.musicBus);
    src.start(now);
    this.currentMusicNode = { src, gain };
  }

  private fadeOutCurrentMusic(now: number, fadeSec: number): void {
    if (!this.currentMusicNode) return;
    const old = this.currentMusicNode;
    old.gain.gain.setTargetAtTime(0.0001, now, Math.max(0.05, fadeSec * 0.25));
    setTimeout(() => {
      try { old.src.stop(); } catch { /* ignore */ }
      try { old.src.disconnect(); old.gain.disconnect(); } catch { /* ignore */ }
    }, Math.round(fadeSec * 1000) + 100);
    this.currentMusicNode = null;
  }

  /** Start the deferred music request once its buffer is decoded and the context is running. */
  private flushPendingMusic(): void {
    if (this.pendingMusicKey === null) return;
    if (!this.ctx || this.ctx.state !== 'running' || !this.manifest) return;
    const key = this.pendingMusicKey;
    if (key) {
      const url = this.manifest.audio.music[key];
      if (!url || !this.buffers.get(url)) return;
    }
    this.switchLoopMusic(key, this.pendingMusicFade);
  }

  // -------------------------------------------------------------------------
  // AUD-R1-02: boss stem cleanup
  // -------------------------------------------------------------------------

  /** Stop & disconnect all 3 Vesper-IX stems and reset per-run music state. */
  public resetRunAudio(): void {
    this.stopBossStemsOnly();
    this.zone1VistaEntered = false;
  }

  private stopBossStemsOnly(): void {
    if (this.bossStems) {
      for (const s of [this.bossStems.p1, this.bossStems.p2, this.bossStems.p3]) {
        try { s.src.stop(); } catch { /* ignore */ }
        try { s.src.disconnect(); s.gain.disconnect(); } catch { /* ignore */ }
      }
      this.bossStems = null;
    }
    this.bossStemsActive = false;
    this.bossPhaseApplied = 1;
  }

  /** Debug/QA snapshot of active music sources. */
  public getMusicDebug(): { currentMusicKey: string; pendingMusicKey: string | null; bossStemsActive: boolean; bossStemCount: number; zone1VistaEntered: boolean; decodedCount: number; titleMusicPlaying: boolean } {
    return {
      currentMusicKey: this.currentMusicKey,
      pendingMusicKey: this.pendingMusicKey,
      bossStemsActive: this.bossStemsActive,
      bossStemCount: this.bossStems ? 3 : 0,
      zone1VistaEntered: this.zone1VistaEntered,
      decodedCount: this.buffers.size,
      titleMusicPlaying: this.currentMusicKey === 'title' && this.currentMusicNode !== null,
    };
  }

  private startSampleLockedBossStems(): void {
    if (this.bossStemsActive || !this.ctx || !this.musicBus || !this.manifest) return;
    if (this.ctx.state !== 'running') return;
    const u1 = this.manifest.audio.music.boss_p1;
    const u2 = this.manifest.audio.music.boss_p2;
    const u3 = this.manifest.audio.music.boss_p3;
    const b1 = u1 ? this.buffers.get(u1) : null;
    const b2 = u2 ? this.buffers.get(u2) : null;
    const b3 = u3 ? this.buffers.get(u3) : null;
    if (!b1 || !b2 || !b3) {
      for (const u of [u1, u2, u3]) if (u) this.requestOnDemand(u);
      return;
    }

    this.pendingMusicKey = null;
    this.switchLoopMusic('', 0.25);

    // Start ALL 3 boss stems at the exact same AudioContext.currentTime for 100% sample-locked sync!
    const t0 = this.ctx.currentTime + 0.04;
    const mk = (buf: AudioBuffer, initGain: number) => {
      const src = this.ctx!.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = this.ctx!.createGain();
      gain.gain.setValueAtTime(initGain, t0);
      src.connect(gain);
      gain.connect(this.musicBus!);
      src.start(t0);
      return { src, gain };
    };

    this.bossStems = {
      p1: mk(b1, 0.85),
      p2: mk(b2, 0.0),
      p3: mk(b3, 0.0),
    };
    this.bossStemsActive = true;
    this.bossPhaseApplied = 1;
  }

  private hardStopBossStemsAndPlayVictory(): void {
    this.stopBossStemsOnly();

    if (this.ctx && this.musicBus && this.manifest?.audio.music.boss_victory) {
      const url = this.manifest.audio.music.boss_victory;
      const buf = this.buffers.get(url);
      if (buf) {
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const g = this.ctx.createGain();
        g.gain.value = 0.9;
        src.connect(g);
        g.connect(this.musicBus);
        src.start();
      } else {
        this.requestOnDemand(url);
      }
    }
  }

  public updateAmbience(state: SimState, isTitleMode = false): void {
    if (!this.ctx || !this.unlocked) return;
    this.ensureAmbienceRunning();
    this.flushPendingMusic();
    const now = this.ctx.currentTime;

    // Modulate wind_coastal gain with 6-8s wind-gust cycle
    const wind = this.ambienceLoops.get('wind_coastal');
    if (wind) wind.gain.gain.setTargetAtTime(0.18 + state.windGustStrength * 0.34, now, 0.15);

    const creak = this.ambienceLoops.get('pier_creak');
    if (creak) creak.gain.gain.setTargetAtTime(state.zone === 1 ? 0.24 : 0.04, now, 0.3);

    const bells = this.ambienceLoops.get('buoy_bells');
    if (bells) bells.gain.gain.setTargetAtTime(state.zone === 3 ? 0.08 : 0.22, now, 0.3);

    const basin = this.ambienceLoops.get('salt_basin');
    if (basin) basin.gain.gain.setTargetAtTime(state.zone === 3 ? 0.34 : 0.16, now, 0.3);

    if (isTitleMode) {
      // AUD-R1-02: boss stems must never leak over the Title screen.
      if (this.bossStemsActive || this.bossStems) this.stopBossStemsOnly();
      this.switchLoopMusic('title', 1.8);
      return;
    }

    // Zone 3 Vesper-IX sample-locked 3-stem boss score
    if (state.zone === 3 && state.boss.active && !state.boss.defeated) {
      this.startSampleLockedBossStems();
      if (this.bossStems && state.boss.phase !== this.bossPhaseApplied) {
        this.bossPhaseApplied = state.boss.phase;
        // AUD-R1-06: anchor the ramp at the current value so P2/P3 swell over 1.2 s.
        const swell = (param: AudioParam) => {
          if (param.value >= 0.849) return;
          param.cancelScheduledValues(now);
          param.setValueAtTime(param.value, now);
          param.linearRampToValueAtTime(0.85, now + 1.2);
        };
        if (state.boss.phase >= 2) swell(this.bossStems.p2.gain.gain);
        if (state.boss.phase >= 3) swell(this.bossStems.p3.gain.gain);
      }
      return;
    }

    // AUD-R1-02: outside an active boss fight, make sure no stem survives.
    if (this.bossStemsActive || this.bossStems) this.stopBossStemsOnly();

    // Zone 1 Deliberate Silence -> fade in vista motif at first overlook (z < -18)
    if (state.zone === 1) {
      if (state.player.z < -18) this.zone1VistaEntered = true;
      if (this.zone1VistaEntered) this.switchLoopMusic('zone1_vista', 2.5);
      else this.switchLoopMusic('', 1.2);
    } else if (state.zone === 2) {
      this.onZoneEntered(2);
      this.switchLoopMusic('zone2_aqueduct', 1.8);
    } else if (state.zone === 3) {
      this.onZoneEntered(3);
      if (!state.boss.active && !state.boss.defeated) {
        // Silent tension on arena entry until Vesper-IX wakes!
        this.switchLoopMusic('', 1.0);
      }
    }
  }

  // -------------------------------------------------------------------------
  // AUD-R1-07: anti-repeat, micro-variation, cooldowns
  // -------------------------------------------------------------------------

  private playSfxGroup(group: string, index = -1, isUi = false, vol = 0.85): boolean {
    if (!this.ctx || !this.manifest) return false;
    const entry = this.manifest.audio.sfx[group];
    if (!entry) return false;
    const arr = Array.isArray(entry) ? entry : [entry];
    if (arr.length === 0) return false;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const cooldown = group === 'ui_hover' ? 70 : group.startsWith('step_') ? 45 : 60;
    const last = this.lastTriggerMs.get(group);
    if (last !== undefined && nowMs - last < cooldown) {
      // Swallow rapid stacked triggers (report success so callers don't fire fallback tones).
      return true;
    }

    let pickIdx: number;
    if (index >= 0) {
      pickIdx = Math.min(index, arr.length - 1);
    } else {
      pickIdx = pickVariantIndex(arr.length, this.lastVariant.get(group) ?? -1);
    }
    const pick = arr[pickIdx];
    const buf = this.buffers.get(pick);
    if (!buf) {
      this.requestOnDemand(pick);
      return false;
    }
    this.lastTriggerMs.set(group, nowMs);
    if (index < 0) this.lastVariant.set(group, pickIdx);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    const mv = microVariation();
    if (!PITCH_LOCKED_GROUPS.has(group) && index < 0) src.playbackRate.value = mv.rate;
    else if (!PITCH_LOCKED_GROUPS.has(group)) src.playbackRate.value = 1 + (mv.rate - 1) * 0.5;
    g.gain.value = vol * mv.gain;
    src.connect(g);
    g.connect(isUi && this.uiBus ? this.uiBus : this.sfxBus!);
    src.start();
    return true;
  }

  public handleEvents(events: SimEvent[]): void {
    if (!this.ctx || !this.sfxBus) return;
    for (const ev of events) {
      switch (ev.type) {
        case 'blade_swing':
          if (!this.playSfxGroup('blade_whoosh', ev.step - 1)) this.fallbackTone(240, 120, 0.11);
          break;
        case 'surge':
          if (!this.playSfxGroup('surge_dash')) this.fallbackTone(520, 180, 0.14);
          break;
        case 'snap_vault': {
          // 8-step ascending D-Dorian Snap-Vault ladder!
          const stepIdx = Math.max(0, Math.min(7, ev.chain - 1));
          if (!this.playSfxGroup('snapvault', stepIdx)) this.fallbackTone(520 * Math.pow(1.12, stepIdx), 880, 0.2);
          break;
        }
        case 'deflect':
          this.duckMusic();
          if (!this.playSfxGroup('deflect_gold')) this.fallbackTone(880, 660, 0.4);
          break;
        case 'hit_spark':
          if (ev.color === 'amber') this.playSfxGroup('hit_light', -1, false, 0.65);
          break;
        case 'hit_heavy':
          this.playSfxGroup('hit_heavy', -1, false, 0.95);
          break;
        case 'telegraph':
          if (ev.color === 'gold') this.playSfxGroup('tell_gold', -1, false, 0.9);
          else this.playSfxGroup('tell_red', -1, false, 0.95);
          break;
        case 'jump':
          this.playSfxGroup('jump', -1, false, 0.7);
          break;
        case 'land':
          if (ev.heavy) this.playSfxGroup('land_heavy', -1, false, 0.9);
          else this.playSfxGroup('land_light', -1, false, 0.7);
          break;
        case 'mend_charge':
          this.playSfxGroup('mend_charge', -1, false, 0.8);
          break;
        case 'kill_burst':
          this.playSfxGroup('hit_kill', -1, false, 0.9);
          break;
        case 'bell_ring':
          if (!this.playSfxGroup('buoy_bell_strike')) this.fallbackTone(440, 330, 0.5);
          break;
        case 'amphora_break':
        case 'curtain_pierce':
          if (!this.playSfxGroup('amphora_shatter')) this.fallbackTone(920, 300, 0.18);
          break;
        case 'beacon_lit':
          if (!this.playSfxGroup('beacon_ignite')) this.fallbackTone(330, 660, 0.5);
          break;
        case 'mend_complete':
          if (!this.playSfxGroup('mend_complete')) this.fallbackTone(440, 880, 0.35);
          break;
        case 'player_hurt':
          if (!this.playSfxGroup('player_hurt')) this.fallbackTone(140, 65, 0.2);
          break;
        case 'player_death':
          this.playSfxGroup('shatter_death');
          break;
        case 'player_respawn':
          this.playSfxGroup('reform');
          break;
        case 'boss_wake':
          this.playSfxGroup('boss_wake');
          break;
        case 'boss_phase':
          this.duckMusic();
          this.playSfxGroup('hit_boss_phase');
          break;
        case 'boss_reset':
          this.stopBossStemsOnly();
          break;
        case 'boss_defeated':
          this.hardStopBossStemsAndPlayVictory();
          break;
        case 'footstep':
          this.playSfxGroup('step_' + ev.surface, -1, false, 0.55);
          break;
        default:
          break;
      }
    }
  }

  private fallbackTone(startFreq: number, endFreq: number, dur: number): void {
    if (!this.ctx || !this.sfxBus) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }
}
