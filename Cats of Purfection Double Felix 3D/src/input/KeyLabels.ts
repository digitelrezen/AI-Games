/**
 * Keybind label helpers (controls pass, 2026-12-03): friendly names for
 * KeyboardEvent.code values — shared by the settings page and the dev
 * console `bind` command, so both speak the same language.
 */

const SPECIALS: Record<string, string> = {
  Space: 'Space',
  Escape: 'Esc',
  Tab: 'Tab',
  Backspace: 'Bksp',
  Enter: 'Enter',
  CapsLock: 'Caps',
  ShiftLeft: 'L-Shift',
  ShiftRight: 'R-Shift',
  ControlLeft: 'L-Ctrl',
  ControlRight: 'R-Ctrl',
  AltLeft: 'L-Alt',
  AltRight: 'R-Alt',
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Minus: '-',
  Equal: '='
};

const ARROWS: Record<string, string> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right'
};

// Mouse-button binds (2026-12-03): MouseN = the PHYSICAL button number, so
// Mouse1=LMB, Mouse2=middle, Mouse3=RMB, Mouse4=side 1 (browser back —
// the user's "mouse 4" sprint), Mouse5=side 2 (browser forward).
const MOUSE_BUTTONS: Record<string, string> = {
  Mouse1: 'LMB',
  Mouse2: 'MMB',
  Mouse3: 'RMB',
  Mouse4: 'Mouse 4',
  Mouse5: 'Mouse 5',
  Mouse6: 'Mouse 6'
};

/** 'KeyW' -> 'W', 'ControlLeft' -> 'L-Ctrl', 'Numpad7' -> 'Num7',
 *  'Mouse4' -> 'Mouse 4'. */
export function keyLabel(code: string): string {
  if (SPECIALS[code]) return SPECIALS[code];
  if (ARROWS[code]) return ARROWS[code];
  if (MOUSE_BUTTONS[code]) return MOUSE_BUTTONS[code];
  if (code.startsWith('Key') && code.length === 4) return code.slice(3);
  if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num' + code.slice(6);
  return code;
}

const RAW_CODE =
  /^(Key[A-Z]|Digit\d|Numpad\d+|Arrow[A-Za-z]+|F\d{1,2}|Space|Escape|Tab|Backspace|Enter|Shift(?:Left|Right)|Control(?:Left|Right)|Alt(?:Left|Right)|CapsLock|Backquote|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Minus|Equal|Mouse[1-6])$/;

const FRIENDLY_TO_CODE: Record<string, string> = {
  SPACE: 'Space',
  ESC: 'Escape',
  ESCAPE: 'Escape',
  TAB: 'Tab',
  BACKSPACE: 'Backspace',
  BKSP: 'Backspace',
  ENTER: 'Enter',
  CAPS: 'CapsLock',
  CAPSLOCK: 'CapsLock',
  'L-SHIFT': 'ShiftLeft',
  'R-SHIFT': 'ShiftRight',
  'L-CTRL': 'ControlLeft',
  'R-CTRL': 'ControlRight',
  'L-ALT': 'AltLeft',
  RMB: 'Mouse3',
  MMB: 'Mouse2',
  LMB: 'Mouse1',
  MOUSE1: 'Mouse1',
  MOUSE2: 'Mouse2',
  MOUSE3: 'Mouse3',
  MOUSE4: 'Mouse4',
  MOUSE5: 'Mouse5',
  MOUSE6: 'Mouse6',
  M4: 'Mouse4',
  M5: 'Mouse5',
  'R-ALT': 'AltRight',
  UP: 'ArrowUp',
  DOWN: 'ArrowDown',
  LEFT: 'ArrowLeft',
  RIGHT: 'ArrowRight',
  '`': 'Backquote',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  ';': 'Semicolon',
  "'": 'Quote',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '\\': 'Backslash',
  '-': 'Minus',
  '=': 'Equal'
};

/**
 * Accepts a raw `KeyboardEvent.code` ('KeyQ', 'Space', ...) or a friendly
 * name ('q', 'Q', 'space', 'lctrl', 'rshift', 'F4', ...) and returns the
 * code. Unknown input -> null.
 */
export function codeFromFriendly(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  if (RAW_CODE.test(t)) return t;
  const upper = t.toUpperCase();
  if (upper.length === 1) {
    if (/^[A-Z]$/.test(upper)) return 'Key' + upper;
    if (/^[0-9]$/.test(upper)) return 'Digit' + upper;
  }
  return FRIENDLY_TO_CODE[upper] ?? FRIENDLY_TO_CODE[t] ?? null;
}
