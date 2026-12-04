import { EventBus, GameEvents } from '../events/EventBus';
import type { SettingsSystem } from '../systems/SettingsSystem';
import { AudioEngine } from './AudioEngine';

interface Track {
  name: string;
  url: string;
}

/**
 * Music player (0.2.0, sample-era upgrade 2026-12-04) — MP3/OGG-first.
 *
 * Drop tracks into `src/assets/audio/music/` and Vite bundles them;
 * this player auto-discovers the list, loops tracks, honors the music
 * volume setting, and degrades to a no-op ("none") when the folder is
 * empty. SFX samples live in `src/assets/audio/` (the AudioBank) and
 * are deliberately OUT of this glob.
 *
 * Playback must start from a user gesture (autoplay policy) — Game
 * hooks the first click/keydown.
 */
const RAW_TRACKS = import.meta.glob('../assets/audio/music/*.{mp3,ogg,wav}', {
  eager: true,
  query: '?url',
  import: 'default'
}) as Record<string, string>;

const TRACKS: Track[] = Object.entries(RAW_TRACKS).map(([path, url]) => ({
  name: path.split('/').pop()?.replace(/\.(mp3|ogg|wav)$/i, '') ?? 'track',
  url
}));

export interface MusicStatusPayload {
  tracks: string[];
  current: string | null;
  playing: boolean;
  status: 'none' | 'ready' | 'playing' | 'error';
}

export class MusicPlayer {
  private audio: HTMLAudioElement;
  private engine: AudioEngine;
  private settings: SettingsSystem;
  private bus: EventBus;
  private index = -1;
  /** Music on/off (2026-12-04, user: "mute the music for now ... i just
   *  want sound fx"). Default OFF (SettingsSystem.musicEnabled = false);
   *  Game flips it through setEnabled (admin panel `music <on|off>`).
   *  While off no track starts and any playing track stops. */
  private enabled = true;
  playing = false;
  status: MusicStatusPayload['status'] = TRACKS.length > 0 ? 'ready' : 'none';

  /** Takes the SHARED AudioEngine (Game owns one) — never build a second
   * WebAudio context (2026-12-04: the bank lives on the shared engine). */
  constructor(settings: SettingsSystem, bus: EventBus, engine: AudioEngine) {
    this.settings = settings;
    this.bus = bus;
    this.engine = engine;
    this.enabled = this.settings.getBool('musicEnabled');
    // When the context leaves 'suspended' (a real user gesture / later
    // auto-resume), start the track that was queued in the meantime —
    // only when music is actually ON (the default is off).
    this.engine.onRunning(() => {
      if (this.enabled && this.index >= 0 && !this.playing && this.status === 'ready') {
        this.play(this.index);
      }
    });
    this.audio = new Audio();
    this.audio.loop = true;
    this.audio.addEventListener('error', () => {
      if (this.index >= 0) {
        this.status = 'error';
        this.playing = false;
        this.emitStatus();
      }
    });
    this.audio.addEventListener('play', () => {
      this.playing = true;
      this.status = 'playing';
      this.emitStatus();
    });
    this.audio.addEventListener('pause', () => {
      this.playing = false;
      if (this.status !== 'error') this.status = 'ready';
      this.emitStatus();
    });
    this.emitStatus();
  }

  /** Procedural SFX engine (shared with the player). */
  get sfx(): AudioEngine {
    return this.engine;
  }

  get trackNames(): string[] {
    return TRACKS.map((t) => t.name);
  }

  get currentName(): string | null {
    return this.index >= 0 ? TRACKS[this.index].name : null;
  }

  /** Set the music on/off switch. Off stops any playing track; on starts
   *  the current (or last-queued) track when the context is running — a
   *  still-suspended context is picked up by the onRunning hook. */
  setEnabled(on: boolean): void {
    this.enabled = !!on;
    if (!this.enabled) {
      this.stop();
    } else if (this.index >= 0) {
      this.play(this.index);
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /** Start playing (index optional; defaults to first or current track). */
  play(index?: number): void {
    if (!this.enabled) return; // music is muted — SFX-only mode
    if (TRACKS.length === 0) return;
    this.engine.unlock();
    const i = index ?? (this.index < 0 ? 0 : this.index);
    this.index = ((i % TRACKS.length) + TRACKS.length) % TRACKS.length;
    this.audio.src = TRACKS[this.index].url;
    this.audio.volume = this.settings.getNumber('musicVolume');
    this.emitStatus();
    // Autoplay policy: before the FIRST user gesture the AudioContext is
    // SUSPENDED (unlock() creates it, but Chrome keeps it silent until a
    // gesture) — and the HTMLAudioElement's play() is rejected the same
    // way. Queue the track (src is set, status stays ready); the first
    // gesture's playByName resumes the context and actually starts it.
    const nodes = this.engine.audioNodes();
    if (!nodes || nodes.ctx.state === 'suspended') {
      this.status = TRACKS.length > 0 ? 'ready' : 'none';
      this.playing = false;
      this.emitStatus();
      return;
    }
    this.status = 'playing';
    this.playing = true;
    this.emitStatus();
    void this.audio.play().catch(() => {
      this.status = 'error';
      this.playing = false;
      this.emitStatus();
    });
  }

  playNext(): void {
    this.play(this.index + 1);
  }

  playPrev(): void {
    this.play(this.index - 1);
  }

  /**
   * Start a track BY NAME (e.g. 'music_main') — the data-driven way
   * GameConfig picks music. No-op when the name is unknown.
   */
  playByName(name: string): boolean {
    const i = TRACKS.findIndex((t) => t.name === name);
    if (i < 0) return false;
    this.play(i);
    return true;
  }

  stop(): void {
    this.audio.pause();
    this.audio.currentTime = 0;
  }

  applySettings(s: { musicVolume: number }): void {
    this.audio.volume = s.musicVolume;
  }

  describe(): MusicStatusPayload {
    return {
      tracks: this.trackNames,
      current: this.currentName,
      playing: this.playing,
      status: this.status
    };
  }

  private emitStatus(): void {
    this.bus.emit(GameEvents.MusicStatus, this.describe());
  }

  dispose(): void {
    this.stop();
    this.engine.dispose();
  }
}
