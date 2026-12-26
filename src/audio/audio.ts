import type { SimEvent, SimState } from '../sim/types';
import type { AssetManifest } from '../render/assets';

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private musicDuckGain: GainNode | null = null;
  private ambienceBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private uiBus: GainNode | null = null;
  private pauseFilter: BiquadFilterNode | null = null;

  private masterVol = 0.8;
  private musicVol = 0.7;
  private sfxVol = 0.85;
  private unlocked = false;
  private manifest: AssetManifest | null = null;

  private buffers = new Map<string, AudioBuffer>();
  private loadingUrls = new Set<string>();

  // Looping music & ambience nodes
  private ambienceLoops = new Map<string, { src: AudioBufferSourceNode; gain: GainNode }>();
  private currentMusicKey = '';
  private currentMusicNode: { src: AudioBufferSourceNode; gain: GainNode } | null = null;

  // Sample-locked 3-stem Vesper-IX boss score
  private bossStemsActive = false;
  private bossStems: {
    p1: { src: AudioBufferSourceNode; gain: GainNode };
    p2: { src: AudioBufferSourceNode; gain: GainNode };
    p3: { src: AudioBufferSourceNode; gain: GainNode };
  } | null = null;
  private bossPhaseApplied = 1;
  private zone1VistaEntered = false;

  public setManifest(manifest: AssetManifest | null): void {
    this.manifest = manifest;
    if (this.unlocked && manifest) {
      void this.preloadAll(manifest);
    }
  }

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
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
      this.masterGain.gain.value = this.masterVol;

      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = this.musicVol;
      this.musicDuckGain = this.ctx.createGain();
      this.musicDuckGain.gain.value = 1.0;

      this.ambienceBus = this.ctx.createGain();
      this.ambienceBus.gain.value = this.musicVol * 0.85;

      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = this.sfxVol;

      this.uiBus = this.ctx.createGain();
      this.uiBus.gain.value = this.sfxVol * 0.9;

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
      if (this.manifest) {
        void this.preloadAll(this.manifest);
      }
    } catch {
      // Fail gracefully in headless browsers
    }
  }

  private async loadBuffer(url: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    const existing = this.buffers.get(url);
    if (existing) return existing;
    if (this.loadingUrls.has(url)) return null;
    this.loadingUrls.add(url);
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      const buf = await this.ctx.decodeAudioData(arr);
      this.buffers.set(url, buf);
      return buf;
    } catch {
      return null;
    } finally {
      this.loadingUrls.delete(url);
    }
  }

  private async preloadAll(manifest: AssetManifest): Promise<void> {
    const urls: string[] = [];
    for (const v of Object.values(manifest.audio.ambience)) if (v) urls.push(v);
    for (const v of Object.values(manifest.audio.music)) if (v) urls.push(v);
    for (const v of Object.values(manifest.audio.sfx)) {
      if (Array.isArray(v)) urls.push(...v);
      else if (v) urls.push(v);
    }
    // Load ambience & core SFX in parallel batches
    await Promise.all(urls.map((u) => this.loadBuffer(u)));
    this.ensureAmbienceRunning();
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

  public setVolumes(master: number, music: number, sfx: number): void {
    this.masterVol = master;
    this.musicVol = music;
    this.sfxVol = sfx;
    if (this.masterGain) this.masterGain.gain.value = master;
    if (this.musicBus) this.musicBus.gain.value = music;
    if (this.ambienceBus) this.ambienceBus.gain.value = music * 0.85;
    if (this.sfxBus) this.sfxBus.gain.value = sfx;
    if (this.uiBus) this.uiBus.gain.value = sfx * 0.9;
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

  private switchLoopMusic(key: string, fadeSec = 2.0): void {
    if (this.currentMusicKey === key) return;
    if (!this.ctx || !this.musicBus || !this.manifest) return;
    const now = this.ctx.currentTime;

    if (this.currentMusicNode) {
      const old = this.currentMusicNode;
      old.gain.gain.setTargetAtTime(0.0001, now, Math.max(0.05, fadeSec * 0.25));
      setTimeout(() => {
        try { old.src.stop(); } catch { /* ignore */ }
      }, Math.round(fadeSec * 1000) + 100);
      this.currentMusicNode = null;
    }
    this.currentMusicKey = key;
    if (!key) return;

    const url = this.manifest.audio.music[key];
    if (!url) return;
    const buf = this.buffers.get(url);
    if (!buf) return;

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

  private startSampleLockedBossStems(): void {
    if (this.bossStemsActive || !this.ctx || !this.musicBus || !this.manifest) return;
    const u1 = this.manifest.audio.music.boss_p1;
    const u2 = this.manifest.audio.music.boss_p2;
    const u3 = this.manifest.audio.music.boss_p3;
    const b1 = u1 ? this.buffers.get(u1) : null;
    const b2 = u2 ? this.buffers.get(u2) : null;
    const b3 = u3 ? this.buffers.get(u3) : null;
    if (!b1 || !b2 || !b3) return;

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
    if (this.bossStems) {
      // Zero fade-out hard stop so mus_boss_victory's 0.42s dead-silence hits cleanly!
      for (const s of [this.bossStems.p1, this.bossStems.p2, this.bossStems.p3]) {
        try { s.src.stop(); } catch { /* ignore */ }
      }
      this.bossStems = null;
    }
    this.bossStemsActive = false;

    if (this.ctx && this.musicBus && this.manifest?.audio.music.boss_victory) {
      const buf = this.buffers.get(this.manifest.audio.music.boss_victory);
      if (buf) {
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const g = this.ctx.createGain();
        g.gain.value = 0.9;
        src.connect(g);
        g.connect(this.musicBus);
        src.start();
      }
    }
  }

  public updateAmbience(state: SimState, isTitleMode = false): void {
    if (!this.ctx || !this.unlocked) return;
    this.ensureAmbienceRunning();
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
      this.switchLoopMusic('title', 1.8);
      return;
    }

    // Zone 3 Vesper-IX sample-locked 3-stem boss score
    if (state.boss.active && !state.boss.defeated) {
      this.startSampleLockedBossStems();
      if (this.bossStems && state.boss.phase !== this.bossPhaseApplied) {
        this.bossPhaseApplied = state.boss.phase;
        if (state.boss.phase >= 2) this.bossStems.p2.gain.gain.linearRampToValueAtTime(0.85, now + 1.2);
        if (state.boss.phase >= 3) this.bossStems.p3.gain.gain.linearRampToValueAtTime(0.85, now + 1.2);
      }
      return;
    }

    // Zone 1 Deliberate Silence -> fade in vista motif at first overlook (z < -18)
    if (state.zone === 1) {
      if (state.player.z < -18) this.zone1VistaEntered = true;
      if (this.zone1VistaEntered) this.switchLoopMusic('zone1_vista', 2.5);
      else this.switchLoopMusic('', 1.2);
    } else if (state.zone === 2) {
      this.switchLoopMusic('zone2_aqueduct', 1.8);
    } else if (state.zone === 3 && !state.boss.active && !state.boss.defeated) {
      // Silent tension on arena entry until Vesper-IX wakes!
      this.switchLoopMusic('', 1.0);
    }
  }

  private playSfxGroup(group: string, index = -1, isUi = false, vol = 0.85): boolean {
    if (!this.ctx || !this.manifest) return false;
    const entry = this.manifest.audio.sfx[group];
    if (!entry) return false;
    const arr = Array.isArray(entry) ? entry : [entry];
    if (arr.length === 0) return false;
    const pick = index >= 0 ? arr[Math.min(index, arr.length - 1)] : arr[Math.floor(Math.random() * arr.length)];
    const buf = this.buffers.get(pick);
    if (!buf) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = vol;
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

  private stopBossStemsOnly(): void {
    if (this.bossStems) {
      for (const s of [this.bossStems.p1, this.bossStems.p2, this.bossStems.p3]) {
        try { s.src.stop(); } catch { /* ignore */ }
      }
      this.bossStems = null;
    }
    this.bossStemsActive = false;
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
