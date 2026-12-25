export type GameKind = 'tetris' | 'puyo';

export type PieceType = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L';

/**
 * 0 = North (spawn), 1 = East (R), 2 = South (2), 3 = West (L)
 */
export type RotationState = 0 | 1 | 2 | 3;

export type CellValue = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
// 0 = empty, 1=I, 2=O, 3=T, 4=S, 5=Z, 6=J, 7=L, 8=Garbage

export interface ActivePiece {
  type: PieceType;
  x: number;
  y: number;
  rotation: RotationState;
  lowestY: number;
  lockTimer: number;
  lockResets: number;
  lastActionWasRotation: boolean;
  lastKickIndex: number; // 0..4 (index 4 = SRS 5th test / TST-Fin kick)
}

export type InputBufferMode = 'ppt2' | 'modern';

export interface HandlingConfig {
  /** Delayed Auto Shift in 60Hz frames (PPT2 default: 10) */
  das: number;
  /** Auto Repeat Rate in 60Hz frames (PPT2 default: 2; 0 = instant) */
  arr: number;
  /** Soft Drop speed in G (cells per frame, PPT2 default: 0.5; >= 20 = instant) */
  softDropSpeed: number;
  /** Entry Delay in 60Hz frames (PPT2 default: 7) */
  are: number;
  /** Use PPT2 line clear delays (35/40/40/45F, PC 1F) or 0F */
  lineClearDelayEnabled: boolean;
  /** PPT2 strict (3F ARE leniency for shift/rotate only, no hold/HD) vs modern full IRS/IHS */
  inputBufferMode: InputBufferMode;
  /** PPT2 ARE leniency window frames (default: 3) */
  areLeniencyFrames: number;
}

export interface RuleConfig {
  /** Allow 180-degree rotation (default: false, official SRS / PPT2) */
  allow180: boolean;
  /** Grant attack bonus to non-T immobile spins (default: false, PPT2) */
  allSpinBonus: boolean;
  /** Margin time start in seconds (0 = disabled, PPT2 default: 96) */
  marginTimeSeconds: number;
  /** Number of round wins to win match (default: 2) */
  targetWins: number;
  /** Max garbage rows rising at once (default: 8) */
  garbageCapPerLock: number;
  /** Delay frames before incoming garbage becomes active (default: 30) */
  garbageDelayFrames: number;
  /** Probability of changing garbage hole column between attack chunks (0..1, default: 0.7) */
  garbageMessiness: number;
  /** Allow Hard Drop (Quick Drop) in Puyo Puyo mode (default: false, PPT2 standard) */
  puyoHardDrop?: boolean;
}

export interface FrameInput {
  left: boolean;
  right: boolean;
  softDrop: boolean;
  /** Edge triggers (pressed since last frame; supports fast sub-frame taps) */
  leftPressed: boolean;
  rightPressed: boolean;
  rotateCW: boolean;
  rotateCCW: boolean;
  rotate180: boolean;
  hardDrop: boolean;
  hold: boolean;
}

export type SpinKind = 'none' | 'tspin' | 'tspin-mini' | 'allspin';

export interface ClearResult {
  pieceType: PieceType;
  linesCleared: number;
  clearedRows: number[];
  spin: SpinKind;
  isBackToBack: boolean;
  combo: number; // -1 = no clear, 0 = first clear (0 REN), 1 = 1 REN, 2 = 2 REN...
  isPerfectClear: boolean;
  baseAttack: number;
  b2bAttack: number;
  comboAttack: number;
  totalAttack: number;
  cancelledGarbage: number;
  sentGarbage: number;
  callout: string;
}

export interface GarbageChunk {
  id: number;
  lines: number;
  /** Remaining frames before this chunk can rise on a non-clearing lock */
  delayFrames: number;
  /** Optional predetermined hole column (-1 = assign on rise) */
  holeCol: number;
  /** False while opponent's chain/combo is still in progress (preview only; cannot rise yet!) */
  confirmed?: boolean;
}

export type PlayerPhase = 'countdown' | 'active' | 'are' | 'line_clear' | 'topout';

export type GameEventType =
  | 'move'
  | 'rotate'
  | 'soft_drop'
  | 'hard_drop'
  | 'lock'
  | 'hold'
  | 'line_clear'
  | 'puyo_chain'
  | 'puyo_all_clear'
  | 'garbage_received'
  | 'garbage_sent'
  | 'garbage_cancelled'
  | 'perfect_clear'
  | 'topout';

export interface GameEvent {
  type: GameEventType;
  playerIndex: number;
  frame: number;
  gameKind?: GameKind;
  clear?: ClearResult;
  lines?: number;
  chainStep?: number;
  puyoPopped?: number;
  /** Normalized board launch origin (0..1, 0..1) for flying garbage projectile FX */
  originNormX?: number;
  originNormY?: number;
  accentColor?: string;
}

export interface PlayerStats {
  piecesPlaced: number;
  linesCleared: number;
  attackSent: number;
  garbageReceived: number;
  garbageCancelled: number;
  maxCombo: number;
  tSpins: number;
  tSpinMinis: number;
  tetrises: number;
  perfectClears: number;
  allSpins: number;
  framesPlayed: number;
}

export function createEmptyInput(): FrameInput {
  return {
    left: false,
    right: false,
    softDrop: false,
    leftPressed: false,
    rightPressed: false,
    rotateCW: false,
    rotateCCW: false,
    rotate180: false,
    hardDrop: false,
    hold: false,
  };
}
