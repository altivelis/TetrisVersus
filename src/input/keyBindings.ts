export type ControlAction =
  | 'left'
  | 'right'
  | 'softDrop'
  | 'hardDrop'
  | 'rotateCW'
  | 'rotateCCW'
  | 'rotate180'
  | 'hold';

export type KeyBindings = Record<ControlAction, string[]>;

export interface GamepadBindings {
  left: number;
  right: number;
  softDrop: number;
  hardDrop: number;
  rotateCW: number;
  rotateCCW: number;
  rotate180: number;
  hold: number[];
  deadzone: number;
}

export const ACTION_LABELS: Record<ControlAction, string> = {
  left: '左移動',
  right: '右移動',
  softDrop: 'ソフトドロップ',
  hardDrop: 'ハードドロップ',
  rotateCW: '右回転 (CW)',
  rotateCCW: '左回転 (CCW)',
  rotate180: '180°回転 (任意)',
  hold: 'ホールド',
};

/** Standard Guideline / PPT2 PC keyboard layout (P1) */
export const DEFAULT_P1_KEYS: KeyBindings = {
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  softDrop: ['ArrowDown'],
  hardDrop: ['Space'],
  rotateCW: ['ArrowUp', 'KeyX'],
  rotateCCW: ['KeyZ', 'ControlLeft'],
  rotate180: ['KeyA'],
  hold: ['KeyC', 'ShiftLeft'],
};

/** Local 2P keyboard layout (P2 uses IJKL + U/O/H/N, or Numpad) */
export const DEFAULT_P2_KEYS: KeyBindings = {
  left: ['KeyJ', 'Numpad4'],
  right: ['KeyL', 'Numpad6'],
  softDrop: ['KeyK', 'Numpad5'],
  hardDrop: ['KeyI', 'Numpad8', 'Enter'],
  rotateCW: ['KeyO', 'Numpad9'],
  rotateCCW: ['KeyU', 'Numpad7'],
  rotate180: ['KeyY'],
  hold: ['KeyH', 'Numpad0'],
};

/** Standard Gamepad Mapping (Switch Pro / Xbox / PlayStation layout matching PPT2) */
export const DEFAULT_GAMEPAD_BINDINGS: GamepadBindings = {
  left: 14, // D-Pad Left
  right: 15, // D-Pad Right
  softDrop: 13, // D-Pad Down
  hardDrop: 12, // D-Pad Up
  rotateCW: 1, // B / Circle (East)
  rotateCCW: 0, // A / Cross (South)
  rotate180: 3, // Y / Triangle (North)
  hold: [4, 5, 6, 7], // L / R / ZL / ZR
  deadzone: 0.45,
};

export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const map: Record<string, string> = {
    ArrowLeft: '←',
    ArrowRight: '→',
    ArrowUp: '↑',
    ArrowDown: '↓',
    Space: 'Space',
    ShiftLeft: 'L-Shift',
    ShiftRight: 'R-Shift',
    ControlLeft: 'L-Ctrl',
    ControlRight: 'R-Ctrl',
    Enter: 'Enter',
  };
  return map[code] ?? code;
}
