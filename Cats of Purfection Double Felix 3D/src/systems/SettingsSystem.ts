/**
 * Player settings (0.2.0): persisted to localStorage, applied live through
 * the onChanged hook (Game wires it: sensitivity/fov → controller, volumes →
 * audio, gore → GoreSystem, music on/off → MusicPlayer). The dev panel
 * edits these.
 */
export interface GameSettings {
  mouseSensitivity: number;
  sfxVolume: number; // 0..1
  musicVolume: number; // 0..1
  /** Music on/off (2026-12-04, user: "mute the music ... i just want
   *  sound fx"). DEFAULT OFF — SFX-only out of the box; the admin panel's
   *  `music <on|off>` command brings it back. Existing saves without this
   *  key merge to the default (off), so an old profile doesn't surprise
   *  the user with music. */
  musicEnabled: boolean;
  fov: number; // radians
  gore: boolean;
}

const STORAGE_KEY = 'cop.settings.v1';

export const DEFAULT_SETTINGS: GameSettings = {
  mouseSensitivity: 0.0022,
  sfxVolume: 0.8,
  musicVolume: 0.5,
  // 2026-12-04: music muted by DEFAULT. The volume stays (0.5) so
  // re-enabling through the admin panel just works.
  musicEnabled: false,
  fov: 1.05,
  gore: true
};

const LIMITS: Record<keyof GameSettings, [number, number]> = {
  mouseSensitivity: [0.0002, 0.02],
  sfxVolume: [0, 1],
  musicVolume: [0, 1],
  musicEnabled: [0, 1],
  fov: [0.6, 1.6],
  gore: [0, 1]
};

export class SettingsSystem {
  private values: GameSettings;
  /** Fired after any change with the full settings object. */
  onChanged?: (settings: GameSettings) => void;

  constructor() {
    this.values = { ...DEFAULT_SETTINGS, ...this.load() };
  }

  get(key: keyof GameSettings): GameSettings[keyof GameSettings] {
    return this.values[key];
  }

  /** Typed numeric getter (get() returns the number|boolean union). */
  getNumber(key: 'mouseSensitivity' | 'sfxVolume' | 'musicVolume' | 'fov'): number {
    return this.values[key];
  }

  /** Typed boolean getter (gore, musicEnabled). */
  getBool(key: 'musicEnabled' | 'gore'): boolean {
    return !!this.values[key];
  }

  get all(): GameSettings {
    return { ...this.values };
  }

  set(key: keyof GameSettings, value: number | boolean): void {
    if (key === 'gore' || key === 'musicEnabled') {
      (this.values as unknown as Record<string, boolean>)[key] = !!value;
    } else {
      const [lo, hi] = LIMITS[key];
      const n = Number(value);
      if (Number.isNaN(n)) return;
      (this.values as unknown as Record<string, number | boolean>)[key] = Math.max(lo, Math.min(hi, n));
    }
    this.persist();
    this.onChanged?.(this.all);
  }

  reset(): void {
    this.values = { ...DEFAULT_SETTINGS };
    this.persist();
    this.onChanged?.(this.all);
  }

  private load(): Partial<GameSettings> {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Partial<GameSettings>) : {};
    } catch {
      return {};
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.values));
    } catch {
      // storage unavailable (private mode) — settings stay in-memory
    }
  }
}
