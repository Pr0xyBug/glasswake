import type { SimEvent, SimState } from '../sim/types';
import type { AssetManifest } from '../render/assets';

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private pauseFilter: BiquadFilterNode | null = null;

  private masterVol = 0.8;
  private musicVol = 0.7;
  private sfxVol = 0.85;
  private unlocked = false;

  // Ambient wind & reactive boss drone nodes (M1 synth fallback; hot-swaps to .ogg in M2)
  private windNode: GainNode | null = null;
  private bossDroneGain: GainNode | null = null;
  private bossOsc: OscillatorNode | null = null;
  private loadedBuffers = new Map<string, AudioBuffer>();

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.ratio.value = 12;

      this.pauseFilter = this.ctx.createBiquadFilter();
      this.pauseFilter.type = 'lowpass';
      this.pauseFilter.frequency.value = 18000;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVol;

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicVol;

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVol;

      this.musicGain.connect(this.pauseFilter);
      this.sfxGain.connect(this.pauseFilter);
      this.pauseFilter.connect(this.masterGain);
      this.masterGain.connect(limiter);
      limiter.connect(this.ctx.destination);

      this.startAmbientWind();
      this.unlocked = true;
    } catch {
      // Headless or blocked audio context — fail silently with 0 errors
    }
  }

  public async loadManifestAudio(manifest: AssetManifest | null): Promise<void> {
    if (!manifest || !this.ctx) return;
    const allUrls: [string, string][] = [];
    for (const [k, v] of Object.entries(manifest.audio.sfx)) {
      if (v) allUrls.push(['sfx_' + k, v]);
    }
    await Promise.all(
      allUrls.map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok || !this.ctx) return;
          const arr = await res.arrayBuffer();
          const buf = await this.ctx.decodeAudioData(arr);
          this.loadedBuffers.set(key, buf);
        } catch {
          // fallback to synth
        }
      }),
    );
  }

  private startAmbientWind(): void {
    if (!this.ctx || !this.musicGain) return;
    const bufSize = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;

    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 340;
    bp.Q.value = 1.4;

    this.windNode = this.ctx.createGain();
    this.windNode.gain.value = 0.045;

    noise.connect(bp);
    bp.connect(this.windNode);
    this.windNode.connect(this.musicGain);
    noise.start();

    // Reactive boss hydraulic brass drone (silent until Vesper-IX wakes, cuts to dead silence on defeat!)
    this.bossOsc = this.ctx.createOscillator();
    this.bossOsc.type = 'sawtooth';
    this.bossOsc.frequency.value = 55;
    const bossLP = this.ctx.createBiquadFilter();
    bossLP.type = 'lowpass';
    bossLP.frequency.value = 160;
    this.bossDroneGain = this.ctx.createGain();
    this.bossDroneGain.gain.value = 0;
    this.bossOsc.connect(bossLP);
    bossLP.connect(this.bossDroneGain);
    this.bossDroneGain.connect(this.musicGain);
    this.bossOsc.start();
  }

  public setVolumes(master: number, music: number, sfx: number): void {
    this.masterVol = master;
    this.musicVol = music;
    this.sfxVol = sfx;
    if (this.masterGain) this.masterGain.gain.value = master;
    if (this.musicGain) this.musicGain.gain.value = music;
    if (this.sfxGain) this.sfxGain.gain.value = sfx;
  }

  public setPaused(paused: boolean): void {
    if (!this.pauseFilter || !this.ctx) return;
    this.pauseFilter.frequency.setTargetAtTime(paused ? 620 : 18000, this.ctx.currentTime, 0.08);
  }

  public updateAmbience(state: SimState): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.windNode) {
      const target = 0.03 + state.windGustStrength * 0.055;
      this.windNode.gain.setTargetAtTime(target, now, 0.15);
    }
    if (this.bossDroneGain && this.bossOsc) {
      if (state.boss.active && !state.boss.defeated) {
        const phaseGain = 0.06 + state.boss.phase * 0.03;
        this.bossDroneGain.gain.setTargetAtTime(phaseGain, now, 0.25);
        this.bossOsc.frequency.setTargetAtTime(55 + (state.boss.phase - 1) * 14, now, 0.25);
      } else {
        // Deliberate silence in Zone 1 & dead silence on Vesper-IX killing blow!
        this.bossDroneGain.gain.setTargetAtTime(0, now, 0.06);
      }
    }
  }

  public handleEvents(events: SimEvent[]): void {
    if (!this.ctx || !this.sfxGain) return;
    for (const ev of events) {
      switch (ev.type) {
        case 'blade_swing':
          this.playTone(220 + ev.step * 55, 110, 0.11, 'triangle', 0.16);
          break;
        case 'surge':
          this.playTone(540, 180, 0.14, 'sawtooth', 0.18);
          break;
        case 'snap_vault':
          // Pitch-escalating chime per consecutive air-chain!
          this.playTone(520 * Math.pow(1.12, Math.min(8, ev.chain)), 880, 0.22, 'sine', 0.22);
          break;
        case 'deflect':
          // Cathedral brass bell ring
          this.playTone(880, 660, 0.42, 'sine', 0.28);
          this.playTone(1320, 990, 0.35, 'triangle', 0.18);
          break;
        case 'bell_ring':
          this.playTone(440, 330, 0.55, 'sine', 0.22);
          break;
        case 'amphora_break':
        case 'curtain_pierce':
          this.playTone(980, 320, 0.18, 'square', 0.12);
          break;
        case 'beacon_lit':
          this.playTone(330, 660, 0.55, 'sine', 0.24);
          break;
        case 'mend_complete':
          this.playTone(440, 880, 0.36, 'sine', 0.2);
          break;
        case 'player_hurt':
          this.playTone(140, 65, 0.22, 'sawtooth', 0.24);
          break;
        case 'boss_phase':
          this.playTone(110, 55, 0.55, 'sawtooth', 0.28);
          break;
        case 'boss_defeated':
          this.playTone(220, 55, 0.85, 'sine', 0.32);
          break;
        default:
          break;
      }
    }
  }

  private playTone(
    startFreq: number,
    endFreq: number,
    dur: number,
    type: OscillatorType,
    vol: number,
  ): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }
}
