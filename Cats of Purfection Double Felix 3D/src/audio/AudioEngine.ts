import type { SettingsSystem } from '../systems/SettingsSystem';
import { AudioBank } from './AudioBank';

/**
 * SFX names. Legacy procedural names (the 0.2.0 synth) and arbitrary
 * bank file names — the bank is checked FIRST, the procedural synth is
 * the fallback, so a missing/corrupt sample never silences an event.
 */
export type SfxName =
  | 'shoot'
  | 'hit'
  | 'enemyDeath'
  | 'pickup'
  | 'ui'
  | 'lifeLost'
  | 'runOver'
  | (string & {});

/** Optional per-play tweaks (applied on top of any mapped pitch). */
export interface PlayOpts {
  /** multiplier on the mapped base pitch (1 = mapped, 1.06 = +6%) */
  pitch?: number;
  /** explicit file list (bypasses the family roll) */
  files?: string[];
}

/**
 * Procedural SFX synth (0.2.0) + sample bank (2026-12-04, task 16).
 * WebAudio oscillators + filtered noise remain as the zero-asset
 * fallback; `AudioBank` plays real files from `src/assets/audio/`
 * when they exist. `unlock()` must run from a user gesture (browser
 * autoplay policy); `play(name)` is safe to call any time.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private settings: SettingsSystem;
  private enabled = true;
  private bank: AudioBank;
  /** Listeners fired when the context reaches 'running' (creation or
   *  resume). MusicPlayer uses it to start a track queued while the
   *  context was still suspended. */
  private onRunningListeners = new Set<() => void>();

  /** Register a callback for when the context is actually running. */
  onRunning(fn: () => void): void {
    this.onRunningListeners.add(fn);
    if (this.ctx && this.ctx.state === 'running') fn();
  }

  private fireRunning(): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    for (const fn of [...this.onRunningListeners]) {
      try {
        fn();
      } catch (err) {
        console.error('[AudioEngine] onRunning handler error', err);
      }
    }
  }

  constructor(settings: SettingsSystem) {
    this.settings = settings;
    this.bank = new AudioBank(this);
  }

  /** The bank (file-backed samples). */
  get samples(): AudioBank {
    return this.bank;
  }

  /**
   * The WebAudio nodes for the sample bank (null until the first user
   * gesture). A getter named `master` would collide with the private
   * field, so the bank goes through this method instead.
   */
  audioNodes(): { ctx: AudioContext; master: GainNode } | null {
    if (!this.ctx || !this.master) return null;
    return { ctx: this.ctx, master: this.master };
  }

  /** Create/resume the AudioContext. Call from a pointer/key event. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.settings.getNumber('sfxVolume');
      this.master.connect(this.ctx.destination);
      // a context created OUTSIDE a user activation comes up suspended;
      // Chrome resumes it on a later gesture — hook both paths
      this.ctx.addEventListener('statechange', () => this.fireRunning());
      this.fireRunning();
    } catch {
      this.ctx = null;
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  applySettings(s: { sfxVolume: number }): void {
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(s.sfxVolume, this.ctx.currentTime, 0.02);
    }
  }

  play(name: SfxName, opts?: PlayOpts): void {
    if (!this.enabled) return;
    this.unlock();
    // SAMPLES FIRST (bank): a missing/undecodable file falls through to
    // the procedural synth below, so an event is never silent.
    if (this.bank.play(name, opts)) return;
    // semantic `shoot_<id>` names have no procedural case of their own —
    // fall back to the generic gunshot so an unmapped weapon still bangs.
    if (name.startsWith('shoot_')) name = 'shoot';
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    switch (name) {
      case 'shoot':
        this.tone(260, 0.08, 0.5, 'square', 90);
        this.noise(0.05, 2200, 0.3);
        break;
      case 'hit':
        this.tone(150, 0.06, 0.4, 'sine', 90);
        this.noise(0.04, 900, 0.2);
        break;
      case 'enemyDeath':
        this.tone(300, 0.28, 0.5, 'sawtooth', 55);
        this.noise(0.22, 700, 0.35);
        break;
      case 'pickup':
        this.arpeggio([523, 659, 784, 1047], 0.07, 0.3);
        break;
      case 'ui':
        this.tone(660, 0.04, 0.2, 'sine');
        break;
      case 'lifeLost':
        this.tone(220, 0.5, 0.5, 'sawtooth', 70);
        break;
      case 'runOver':
        this.tone(180, 0.9, 0.5, 'sawtooth', 45);
        this.tone(90, 1.1, 0.4, 'sine', 40, 0.15);
        break;
    }
  }

  private tone(freq: number, dur: number, vol: number, type: OscillatorType, slideTo?: number, delay = 0): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private noise(dur: number, filterFreq: number, vol: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = filterFreq;
    f.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(f);
    f.connect(g);
    g.connect(master);
    src.start(ctx.currentTime);
  }

  private arpeggio(freqs: number[], noteDur: number, vol: number): void {
    freqs.forEach((f, i) => this.tone(f, noteDur, vol, 'sine', undefined, i * noteDur * 0.8));
  }

  dispose(): void {
    this.bank.dispose();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.master = null;
    }
  }
}
