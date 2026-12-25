import type {
  CellValue,
  HandlingConfig,
  PieceType,
  RotationState,
  RuleConfig,
} from './types';

export const BOARD_WIDTH = 10;
export const BOARD_VISIBLE_HEIGHT = 20;
export const BOARD_BUFFER_HEIGHT = 20;
export const BOARD_TOTAL_HEIGHT = BOARD_VISIBLE_HEIGHT + BOARD_BUFFER_HEIGHT; // 40
export const NEXT_PREVIEW_COUNT = 5;

export const LOCK_DELAY_FRAMES = 30;
export const MAX_LOCK_RESETS = 15;
export const FPS = 60;
export const FRAME_MS = 1000 / FPS;

export const PIECE_TYPES: readonly PieceType[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

export const PIECE_TO_CELL: Record<PieceType, CellValue> = {
  I: 1,
  O: 2,
  T: 3,
  S: 4,
  Z: 5,
  J: 6,
  L: 7,
};

export const CELL_COLORS: Record<CellValue, string> = {
  0: 'transparent',
  1: '#00d8f5', // I - Cyan
  2: '#f7d51d', // O - Yellow
  3: '#b44cff', // T - Purple
  4: '#3ee04b', // S - Green
  5: '#ff3b4e', // Z - Red
  6: '#2d74ff', // J - Blue
  7: '#ff8a1e', // L - Orange
  8: '#808898', // Garbage - Slate Gray
};

/**
 * Official SRS piece shapes in (+x right, +y up) local bounding-box coordinates.
 * JLSTZ & O use 3x3 (O uses x=1..2, y=1..2); I uses 4x4.
 */
export const PIECE_SHAPES: Record<PieceType, readonly (readonly [number, number])[][]> = {
  I: [
    // 0 (North)
    [[0, 2], [1, 2], [2, 2], [3, 2]],
    // R (East)
    [[2, 3], [2, 2], [2, 1], [2, 0]],
    // 2 (South)
    [[0, 1], [1, 1], [2, 1], [3, 1]],
    // L (West)
    [[1, 3], [1, 2], [1, 1], [1, 0]],
  ],
  O: [
    [[1, 2], [2, 2], [1, 1], [2, 1]],
    [[1, 2], [2, 2], [1, 1], [2, 1]],
    [[1, 2], [2, 2], [1, 1], [2, 1]],
    [[1, 2], [2, 2], [1, 1], [2, 1]],
  ],
  T: [
    [[1, 2], [0, 1], [1, 1], [2, 1]],
    [[1, 2], [1, 1], [2, 1], [1, 0]],
    [[0, 1], [1, 1], [2, 1], [1, 0]],
    [[1, 2], [0, 1], [1, 1], [1, 0]],
  ],
  S: [
    [[1, 2], [2, 2], [0, 1], [1, 1]],
    [[1, 2], [1, 1], [2, 1], [2, 0]],
    [[1, 1], [2, 1], [0, 0], [1, 0]],
    [[0, 2], [0, 1], [1, 1], [1, 0]],
  ],
  Z: [
    [[0, 2], [1, 2], [1, 1], [2, 1]],
    [[2, 2], [1, 1], [2, 1], [1, 0]],
    [[0, 1], [1, 1], [1, 0], [2, 0]],
    [[1, 2], [0, 1], [1, 1], [0, 0]],
  ],
  J: [
    [[0, 2], [0, 1], [1, 1], [2, 1]],
    [[2, 2], [1, 2], [1, 1], [1, 0]],
    [[0, 1], [1, 1], [2, 1], [2, 0]],
    [[1, 2], [1, 1], [1, 0], [0, 0]],
  ],
  L: [
    [[2, 2], [0, 1], [1, 1], [2, 1]],
    [[1, 2], [1, 1], [1, 0], [2, 0]],
    [[0, 1], [1, 1], [2, 1], [0, 0]],
    [[0, 2], [1, 2], [1, 1], [1, 0]],
  ],
};

/**
 * Spawn anchor (px, py) placing pieces at rows 20-21 (above visible 0..19) centered per Guideline.
 * Upon spawn, the piece immediately drops 1 row if unobstructed.
 */
export const PIECE_SPAWN_POS: Record<PieceType, readonly [number, number]> = {
  I: [3, 18], // blocks at x=3..6, y=20
  O: [3, 19], // blocks at x=4..5, y=20..21
  T: [3, 19], // blocks at x=3..5, y=20..21
  S: [3, 19],
  Z: [3, 19],
  J: [3, 19],
  L: [3, 19],
};

/**
 * Official SRS 90-degree Wall Kick Offset Tables (+x right, +y up).
 * Key: `${fromRotation}>${toRotation}`
 */
export const JLSTZ_KICKS: Record<string, readonly (readonly [number, number])[]> = {
  '0>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '1>0': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '1>2': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '2>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '2>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '3>2': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '3>0': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '0>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
};

export const I_KICKS: Record<string, readonly (readonly [number, number])[]> = {
  '0>1': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '1>0': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '1>2': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  '2>1': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '2>3': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '3>2': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '3>0': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '0>3': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
};

/** Optional 180-degree rotation kicks (SRS+ / TETR.IO standard, disabled by default) */
export const JLSTZ_KICKS_180: Record<string, readonly (readonly [number, number])[]> = {
  '0>2': [[0, 0], [0, 1], [1, 1], [-1, 1], [1, 0], [-1, 0]],
  '2>0': [[0, 0], [0, -1], [-1, -1], [1, -1], [-1, 0], [1, 0]],
  '1>3': [[0, 0], [1, 0], [1, 2], [1, 1], [0, 2], [0, 1]],
  '3>1': [[0, 0], [-1, 0], [-1, 2], [-1, 1], [0, 2], [0, 1]],
};

export const I_KICKS_180: Record<string, readonly (readonly [number, number])[]> = {
  '0>2': [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]],
  '2>0': [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0]],
  '1>3': [[0, 0], [-1, 0], [1, 0], [0, 1], [0, -1]],
  '3>1': [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]],
};

/**
 * T-Spin diagonal corners relative to 3x3 anchor (px, py).
 * Index: 0=NW(0,2), 1=NE(2,2), 2=SE(2,0), 3=SW(0,0)
 */
export const T_CORNERS: readonly (readonly [number, number])[] = [
  [0, 2], // 0: NW
  [2, 2], // 1: NE
  [2, 0], // 2: SE
  [0, 0], // 3: SW
];

/** Which two T_CORNERS indices are the "front" (pointing side) for each rotation state */
export const T_FRONT_CORNERS: Record<RotationState, readonly [number, number]> = {
  0: [0, 1], // North -> NW, NE
  1: [1, 2], // East  -> NE, SE
  2: [2, 3], // South -> SE, SW
  3: [3, 0], // West  -> SW, NW
};

/** PPT2 Tetris vs Tetris Line Clear Delays in 60Hz frames */
export const PPT2_LINE_CLEAR_FRAMES: Record<number, number> = {
  1: 35,
  2: 40,
  3: 40,
  4: 45,
};
export const PPT2_PERFECT_CLEAR_DELAY_FRAMES = 1;

/**
 * PPT2 Tetris vs Tetris REN (Combo) bonus table.
 * Index = combo count (0 = 1st consecutive clear / 0 REN, 1 = 1 REN, 2 = 2 REN, ...)
 * Note: Japanese "1REN" = 2nd consecutive line clear!
 * Wait: Let's align cleanly with PPT2 terminology:
 *   1st clear -> combo = 0 (not shown as REN), bonus = 0
 *   2nd clear -> combo = 1 ("1 REN" in JP), bonus = 0
 *   3rd clear -> combo = 2 ("2 REN"), bonus = 1
 *   4th clear -> combo = 3 ("3 REN"), bonus = 1
 *   5th clear -> combo = 4 ("4 REN"), bonus = 2
 *   6th clear -> combo = 5 ("5 REN"), bonus = 2
 *   7th clear -> combo = 6 ("6 REN"), bonus = 3
 *   8th clear -> combo = 7 ("7 REN"), bonus = 3
 *   9th..13th -> combo = 8..12 ("8-12 REN"), bonus = 4
 *   14th+     -> combo >= 13 ("13+ REN"), bonus = 5
 */
export const PPT2_COMBO_TABLE: readonly number[] = [
  0, // 0 (1st clear)
  0, // 1 REN (2nd clear)
  1, // 2 REN
  1, // 3 REN
  2, // 4 REN
  2, // 5 REN
  3, // 6 REN
  3, // 7 REN
  4, // 8 REN
  4, // 9 REN
  4, // 10 REN
  4, // 11 REN
  4, // 12 REN
  5, // 13+ REN
];

export function getComboAttack(combo: number): number {
  if (combo <= 0) return 0;
  if (combo >= PPT2_COMBO_TABLE.length) {
    return PPT2_COMBO_TABLE[PPT2_COMBO_TABLE.length - 1];
  }
  return PPT2_COMBO_TABLE[combo];
}

export const PPT2_HANDLING_PRESET: HandlingConfig = {
  das: 10,
  arr: 2,
  softDropSpeed: 0.5, // 2F per cell (30 cells/sec), matching PPT2 snappy non-instant soft drop
  are: 7,
  lineClearDelayEnabled: true,
  inputBufferMode: 'ppt2',
  areLeniencyFrames: 3,
};

export const FAST_HANDLING_PRESET: HandlingConfig = {
  das: 7,
  arr: 0,
  softDropSpeed: 20,
  are: 0,
  lineClearDelayEnabled: false,
  inputBufferMode: 'modern',
  areLeniencyFrames: 7,
};

export const DEFAULT_RULE_CONFIG: RuleConfig = {
  allow180: false,
  allSpinBonus: false,
  marginTimeSeconds: 96,
  targetWins: 2,
  garbageCapPerLock: 8,
  garbageDelayFrames: 30,
  garbageMessiness: 0.7,
  puyoHardDrop: false,
};

/** Match gravity schedule (cells per 60Hz frame) based on elapsed frames */
export function getGravityForFrame(elapsedFrames: number): number {
  const sec = elapsedFrames / FPS;
  if (sec < 30) return 1 / 48;
  if (sec < 60) return 1 / 32;
  if (sec < 90) return 1 / 20;
  if (sec < 120) return 1 / 10;
  if (sec < 150) return 1 / 4;
  if (sec < 180) return 1;
  return 20;
}

/** Margin time damage multiplier (PPT2-inspired escalation after marginTimeSeconds) */
export function getMarginMultiplier(elapsedFrames: number, marginTimeSeconds: number): number {
  if (marginTimeSeconds <= 0) return 1;
  const elapsedSec = elapsedFrames / FPS;
  if (elapsedSec < marginTimeSeconds) return 1;
  const overtime = elapsedSec - marginTimeSeconds;
  // Escalates smoothly every 16 seconds: 1.5x, 2.0x, 2.5x, 3.0x...
  return 1 + 0.5 * (1 + Math.floor(overtime / 16));
}
