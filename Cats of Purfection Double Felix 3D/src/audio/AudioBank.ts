import type { AudioEngine } from './AudioEngine';

/**
 * Sample SFX bank (task 16, 2026-12-04).
 *
 * Auto-discovers every audio file dropped into `src/assets/audio/` (Vite
 * glob — adding a file is the whole integration) and plays it as a
 * decoded AudioBuffer with per-play pitch jitter so machine-gun rounds
 * don't machine-step. `MusicPlayer` reads the `audio/music/`
 * subdirectory; the bank skips it (music loops through the <audio>
 * element, samples go through the WebAudio graph).
 *
 * NAME RESOLUTION: `play('explosion')` tries the literal file
 * `explosion`, then `explosion1..explosion9` and picks one at random —
 * a small family of takes gets variety for free. `play('shoot_rifle')`
 * plays the single file of that name.
 */
const RAW = import.meta.glob('../assets/audio/*.{mp3,ogg,wav,flac,m4a}', {
  eager: true,
  query: '?url',
  import: 'default'
}) as Record<string, string>;

const FILES: Record<string, string> = {};
for (const [path, url] of Object.entries(RAW)) {
  const name = path.split('/').pop()?.replace(/\.(mp3|ogg|wav|flac|m4a)$/i, '') ?? '';
  if (name) FILES[name] = url;
}

interface Variant {
  buffer: AudioBuffer;
  /** optional base pitch (GameConfig audio map) */
  basePitch?: number;
}

export class AudioBank {
  private engine: AudioEngine;
  private buffers = new Map<string, Variant>();
  private pending = new Set<string>();
  /** semantic-name → base pitch (GameConfig audio map); applied at decode */
  private pitchMap = new Map<string, number>();
  /** decoded file count for readouts/verification */
  decoded = 0;
  readonly fileCount = Object.keys(FILES).length;

  constructor(engine: AudioEngine) {
    this.engine = engine;
  }

  /** Every discoverable file name (for readouts). */
  listFiles(): string[] {
    return Object.keys(FILES).sort();
  }

  /** True when the name resolves to at least one file on disk. */
  has(name: string): boolean {
    return this.variants(name).length > 0;
  }

  /**
   * Play a named SFX (random variant, jittered pitch). Resolves the
   * name through GameConfig's audio map when one exists (explicit file
   * list + base pitch); returns false when nothing was found (the
   * caller falls back to the procedural synth).
   */
  play(name: string, map?: { files?: string[]; pitch?: number }): boolean {
    const nodes = this.engine.audioNodes();
    if (!nodes) return false; // no gesture yet (or context failed)
    const ctx = nodes.ctx;
    const master = nodes.master;
    if (ctx.state === 'suspended') return false;
    const names = map?.files && map.files.length > 0 ? map.files : [name, ...this.variantStems(name)];
    let best: string | null = null;
    for (const n of names) {
      if (FILES[n]) {
        best = n;
        break;
      }
    }
    if (!best) {
      // family roll: any variant file that exists
      const family = names.filter((n) => FILES[n]);
      if (family.length === 0) return false;
      best = family[Math.floor(Math.random() * family.length)];
    }
    const v = this.buffers.get(best);
    if (!v) {
      // decode async; the FIRST play of a sample can't sound yet — the
      // caller's procedural fallback covers the gap, and the very next
      // identical play (a few frames later in any rapid-fire weapon)
      // will. Fire the decode now so it is ready.
      this.decode(best);
      return false;
    }
    const jitter = 0.97 + Math.random() * 0.06;
    const pitch = (v.basePitch ?? map?.pitch ?? 1) * jitter;
    const src = ctx.createBufferSource();
    src.buffer = v.buffer;
    src.playbackRate.value = pitch;
    src.connect(master);
    src.start(ctx.currentTime);
    return true;
  }

  /** Pre-decode a file (and its named variants) so first shots land. */
  warm(names: string[]): void {
    for (const n of names) {
      for (const v of [n, ...this.variantStems(n)]) {
        if (FILES[v]) this.decode(v);
      }
    }
  }

  /**
   * Map semantic names to base pitches (GameConfig.audio.sfx entries).
   * Applied to buffers decoded LATER as well as ones already decoded.
   */
  setPitches(map: Record<string, number>): void {
    for (const [name, pitch] of Object.entries(map)) {
      this.pitchMap.set(name, pitch);
      for (const v of [name, ...this.variantStems(name)]) {
        const buf = this.buffers.get(v);
        if (buf) buf.basePitch = pitch;
      }
    }
  }

  dispose(): void {
    this.buffers.clear();
    this.pending.clear();
    this.pitchMap.clear();
  }

  /** `explosion` → [explosion1..explosion9] (family roll candidates). */
  private variantStems(name: string): string[] {
    const out: string[] = [];
    for (let i = 1; i <= 9; i++) {
      const s = `${name}${i}`;
      if (FILES[s]) out.push(s);
    }
    return out;
  }

  private variants(name: string): string[] {
    const out: string[] = [];
    if (FILES[name]) out.push(name);
    for (const s of this.variantStems(name)) out.push(s);
    return out;
  }

  private decode(name: string): void {
    if (this.buffers.has(name) || this.pending.has(name) || !FILES[name]) return;
    this.pending.add(name);
    const nodes = this.engine.audioNodes();
    if (!nodes) {
      // no context yet (no user gesture) — drop it; play() will retry
      this.pending.delete(name);
      return;
    }
    const ctx = nodes.ctx;
    fetch(FILES[name])
      .then((r) => r.arrayBuffer())
      .then((buf) => ctx.decodeAudioData(buf))
      .then((audio) => {
        const stem = name.replace(/(\d+)$/, '');
        this.buffers.set(name, {
          buffer: audio,
          basePitch: this.pitchMap.get(name) ?? this.pitchMap.get(stem)
        });
        this.decoded++;
      })
      .catch(() => {
        // unreadable/undecodable — leave absent, procedural fallback stays
      })
      .finally(() => {
        this.pending.delete(name);
      });
  }
}
