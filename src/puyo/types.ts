export type PuyoColor = 0 | 1 | 2 | 3 | 4 | 5;
// 0 = Empty, 1 = Red, 2 = Blue, 3 = Green, 4 = Yellow, 5 = Garbage (Ojama)

export type PuyoColorPlayable = 1 | 2 | 3 | 4;

/**
 * Rotation state of the satellite (child) puyo relative to the axis (pivot) puyo:
 * 0 = UP (0, +1), 1 = RIGHT (+1, 0), 2 = DOWN (0, -1), 3 = LEFT (-1, 0)
 */
export type PuyoRotation = 0 | 1 | 2 | 3;

export interface PuyoPair {
  axis: PuyoColorPlayable;
  child: PuyoColorPlayable;
}

export interface ActivePuyoPair {
  axis: PuyoColorPlayable;
  child: PuyoColorPlayable;
  /** Axis column (0..5) */
  x: number;
  /** Axis row (0..13, bottom=0) */
  y: number;
  rotation: PuyoRotation;
  lockTimer: number;
  lockResets: number;
  /** Frames left in the Quick-Turn double-tap window when squeezed between walls */
  quickTurnTimer: number;
  quickTurnDir: 1 | 3 | 0;
}

/**
 * Animated falling puyo (used for Ojama/garbage drops from the sky, chigiri split drops,
 * and post-pop chain gravity drops so every fall looks silky smooth like PPT2!).
 */
export interface FallingPuyo {
  x: number;
  fromY: number;
  toY: number;
  y: number;
  vy: number;
  color: PuyoColor;
  delayFrames: number;
  landed: boolean;
  /** Counts down from 8 -> 0 after landing for jelly squash-and-stretch bounce */
  bounceFrames: number;
}

export type PuyoPhase =
  | 'countdown'
  | 'active'
  | 'chigiri'
  | 'chain_pop'
  | 'chain_fall'
  | 'garbage_fall'
  | 'are'
  | 'topout';

export interface PuyoPopAnimState {
  cells: Array<{ x: number; y: number; color: PuyoColor }>;
  chainStep: number;
  totalFrames: number;
  remainingFrames: number;
}

export interface PuyoStats {
  pairsPlaced: number;
  puyosPopped: number;
  maxChain: number;
  totalChains: number;
  nuisanceSent: number;
  nuisanceReceived: number;
  nuisanceCancelled: number;
  allClears: number;
  score: number;
  framesPlayed: number;
}

export type PuyoGarbageIconKind = 'crown' | 'moon' | 'star' | 'rock' | 'big' | 'small';
