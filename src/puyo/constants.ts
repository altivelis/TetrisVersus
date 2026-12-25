import { FPS } from '../core/constants';
import type { PuyoColor, PuyoGarbageIconKind, PuyoRotation } from './types';

export const PUYO_COLS = 6;
export const PUYO_VISIBLE_ROWS = 12;
export const PUYO_GHOST_ROW = 12; // 13th row (hidden / cannot connect to row 11)
export const PUYO_TOTAL_ROWS = 14;

/** Death cell: 3rd column (x=2), 12th row (y=11) — marked with iconic red X */
export const PUYO_DEATH_X = 2;
export const PUYO_DEATH_Y = 11;

/** Spawn anchor: column 2, row 11 (axis at (2,11), child at (2,12) above) */
export const PUYO_SPAWN_X = 2;
export const PUYO_SPAWN_Y = 11;

export const PUYO_NEXT_COUNT = 2;

// ===== EXACT PUYO PUYO TETRIS 2 (60Hz) TIMINGS =====
/** PPT2 Puyo lock delay (27 frames = 0.45s, slightly tighter than classic 32F) */
export const PUYO_LOCK_DELAY_FRAMES = 27;
export const PUYO_MAX_LOCK_RESETS = 8;
/** Quick Turn (double-tap vertical flip when squeezed between walls) window */
export const PUYO_QUICK_TURN_WINDOW_FRAMES = 16;
/** Entry delay between landing/chain end and next pair becoming active (PPT2-faithful: 8F) */
export const PUYO_ARE_FRAMES = 8;
/** PPT2 Puyo Soft Drop speed: 1.0G (1 cell/frame = 60 rows/sec, exact modern Puyo speed!) */
export const PUYO_SOFT_DROP_SPEED = 1.0;

/**
 * PPT2 Chain Pop Animation durations (60Hz frames):
 * - 1st chain: ~38F pop highlight + burst (shorter, crisp)
 * - 2nd+ chain: ~48F pop blink + burst (paired with ~24-32F fall+settle -> ~72-80F/chain = ~1.25-1.35s, exact PPT2 pace!)
 */
export const PUYO_POP_CHAIN1_FRAMES = 38;
export const PUYO_POP_CHAIN2_FRAMES = 48;
/** Post-landing jelly settle frames before next chain step ignites */
export const PUYO_CHAIN_SETTLE_FRAMES = 14;
/** Fast "Quick" settle when 0 puyos needed to fall after the final pop */
export const PUYO_QUICK_SETTLE_FRAMES = 6;
/** Chigiri landing settle frames */
export const PUYO_CHIGIRI_SETTLE_FRAMES = 6;
/** Garbage landing settle frames */
export const PUYO_GARBAGE_SETTLE_FRAMES = 12;

/** Real-time fall physics (cells per frame^2 & terminal velocity) */
export const PUYO_FALL_GRAVITY = 0.068;
export const PUYO_FALL_MAX_VY = 0.62;
export const PUYO_GARBAGE_FALL_GRAVITY = 0.082;
export const PUYO_GARBAGE_FALL_MAX_VY = 0.78;

export const PUYO_MAX_GARBAGE_DROP_PER_TURN = 30; // 5 full rows = 1 Rock
export const PUYO_ALL_CLEAR_BONUS_SCORE = 2100; // = 30 nuisance puyos at base rate 70
export const PUYO_BASE_TARGET_RATE = 70;

export const PUYO_CHILD_OFFSET: Record<PuyoRotation, readonly [number, number]> = {
  0: [0, 1],  // UP
  1: [1, 0],  // RIGHT
  2: [0, -1], // DOWN
  3: [-1, 0], // LEFT
};

export const PUYO_COLORS: Record<PuyoColor, { fill: string; highlight: string; dark: string; glow: string }> = {
  0: { fill: 'transparent', highlight: 'transparent', dark: 'transparent', glow: 'transparent' },
  1: { fill: '#ef4444', highlight: '#fca5a5', dark: '#991b1b', glow: 'rgba(239, 68, 68, 0.5)' }, // Red
  2: { fill: '#3b82f6', highlight: '#93c5fd', dark: '#1e40af', glow: 'rgba(59, 130, 246, 0.5)' }, // Blue
  3: { fill: '#22c55e', highlight: '#86efac', dark: '#166534', glow: 'rgba(34, 197, 94, 0.5)' }, // Green
  4: { fill: '#eab308', highlight: '#fef08a', dark: '#854d0e', glow: 'rgba(234, 179, 8, 0.5)' }, // Yellow
  5: { fill: '#cbd5e1', highlight: '#f8fafc', dark: '#64748b', glow: 'rgba(203, 213, 225, 0.45)' }, // Ojama
};

/** Official Puyo Puyo Tsu Chain Power table (1-indexed) */
export const PUYO_CHAIN_POWER: readonly number[] = [
  0,
  0, 8, 16, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 480, 512,
];

export function getPuyoGroupBonus(groupSize: number): number {
  if (groupSize <= 4) return 0;
  if (groupSize === 5) return 2;
  if (groupSize === 6) return 3;
  if (groupSize === 7) return 4;
  if (groupSize === 8) return 5;
  if (groupSize === 9) return 6;
  if (groupSize === 10) return 7;
  return 10;
}

export function getPuyoColorBonus(distinctColors: number): number {
  if (distinctColors <= 1) return 0;
  if (distinctColors === 2) return 3;
  if (distinctColors === 3) return 6;
  if (distinctColors === 4) return 12;
  return 24;
}

export function getPuyoChainPower(chainStep: number): number {
  if (chainStep <= 0) return 0;
  if (chainStep < PUYO_CHAIN_POWER.length) return PUYO_CHAIN_POWER[chainStep];
  return 512 + (chainStep - 19) * 32;
}

export function calculatePuyoStepScore(
  chainStep: number,
  groupSizes: number[],
  distinctColors: number,
): number {
  let popped = 0;
  let groupBonus = 0;
  for (let i = 0; i < groupSizes.length; i++) {
    popped += groupSizes[i];
    groupBonus += getPuyoGroupBonus(groupSizes[i]);
  }
  const chainPower = getPuyoChainPower(chainStep);
  const colorBonus = getPuyoColorBonus(distinctColors);
  const mult = Math.max(1, chainPower + groupBonus + colorBonus);
  return popped * 10 * mult;
}

export function getPuyoTargetRate(elapsedFrames: number, marginTimeSeconds: number): number {
  if (marginTimeSeconds <= 0) return PUYO_BASE_TARGET_RATE;
  const sec = elapsedFrames / FPS;
  if (sec < marginTimeSeconds) return PUYO_BASE_TARGET_RATE;
  const steps = 1 + Math.floor((sec - marginTimeSeconds) / 16);
  const rate = Math.floor(PUYO_BASE_TARGET_RATE * Math.pow(0.75, steps));
  return Math.max(1, rate);
}

/** PPT2 Puyo natural gravity (cells per 60Hz frame): starts smooth & gentle, ramps gradually */
export function getPuyoGravityForFrame(elapsedFrames: number): number {
  const sec = elapsedFrames / FPS;
  if (sec < 30) return 1 / 48;
  if (sec < 60) return 1 / 36;
  if (sec < 90) return 1 / 24;
  if (sec < 120) return 1 / 16;
  return 1 / 10;
}

export function decomposePuyoGarbageIcons(count: number): PuyoGarbageIconKind[] {
  const icons: PuyoGarbageIconKind[] = [];
  let rem = Math.max(0, Math.floor(count));
  const tiers: Array<[number, PuyoGarbageIconKind]> = [
    [720, 'crown'],
    [360, 'moon'],
    [180, 'star'],
    [30, 'rock'],
    [6, 'big'],
    [1, 'small'],
  ];

  for (const [val, kind] of tiers) {
    while (rem >= val && icons.length < 6) {
      icons.push(kind);
      rem -= val;
    }
  }
  return icons;
}
