import type { SettingsSystem } from '../systems/SettingsSystem';

/** Procedural SFX names — the stable public API of the audio engine. */
export type SfxName =
  | 'shoot'
  | 'hit'
  | 'enemyDeath'
  | 'pickup'
  | 'ui'
  | 'lifeLost'
  | 'runOver';

/**
 * Procedural SFX synth (0.2.0). WebAudio oscillators + filtered noise —
 * zero asset dependencies. `unlock()` must run from a user gesture (browser
 * autoplay policy); `play(name)` is safe to call any time.
 *
 * Swap the internals for real samples later without changing callers.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private settings: SettingsSystem;
  private enabled = true;

  constructor(settings: SettingsSystem) {
    this.settings = settings;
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

  play(name: SfxName): void {
    if (!this.enabled) return;
    this.unlock();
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
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.master = null;
    }
  }
}
