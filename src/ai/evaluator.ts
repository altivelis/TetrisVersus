import { calculateAttack } from '../core/garbage';
import type { PieceType, RuleConfig, SpinKind } from '../core/types';
import { bbExtractFeatures, type BoardFeatures } from './bitboard';
import type { DifficultyProfile } from './difficulty';

export interface EvalContext {
  profile: DifficultyProfile;
  rules: RuleConfig;
  elapsedFrames: number;
  pendingGarbage: number;
  readyGarbage: number;
  opponentMaxHeight: number;
  piecesPlaced: number;
  hasTSoon: boolean;
}

export interface MoveEvalInput {
  rowsAfter: Uint16Array;
  pieceType: PieceType;
  linesCleared: number;
  spin: SpinKind;
  isPerfectClear: boolean;
  wasBackToBack: boolean;
  nextBackToBack: boolean;
  nextCombo: number;
  inputCost: number;
  prevMaxHeight: number;
}

export interface EvalOutput {
  /** Additive reward for executing THIS move (attack, T-Spin, Tetris, PC, B2B, wasted-clear penalty) */
  moveReward: number;
  /** Static structural score of the resulting board (evaluated at leaf / beam ranking, NOT summed across plies) */
  boardScore: number;
  attack: number;
  features: BoardFeatures;
}

/**
 * Cold-Clear-inspired dual evaluation:
 * - `moveReward` accumulates along the search path (so a TSD on Ply 0 or Ply 2 is NEVER forgotten!)
 * - `boardScore` evaluates the resulting board state (holes, covered cells, height, well, T-Slots)
 * Automatically switches between Build/Attack mode and Downstack/Defense mode based on board danger.
 */
export function evaluateAfterstate(move: MoveEvalInput, ctx: EvalContext): EvalOutput {
  const { profile, rules } = ctx;
  const detectTSlots = profile.tSlotWeight > 0.01;
  const f = bbExtractFeatures(move.rowsAfter, detectTSlots);

  // Danger index (0 = safe stacking & attacking, 1 = urgent downstack & offsetting)
  const effectiveHeight =
    f.maxHeight +
    ctx.readyGarbage * 0.85 * profile.versusAwareness +
    ctx.pendingGarbage * 0.35 * profile.versusAwareness;
  const danger = Math.max(0, Math.min(1, (effectiveHeight - 9) / 8));

  // Attack produced by this move
  const atk = calculateAttack(
    move.pieceType,
    move.linesCleared,
    move.spin,
    move.wasBackToBack,
    move.nextCombo,
    move.isPerfectClear,
    ctx.elapsedFrames,
    rules,
  );
  const attack = atk.totalAttack;

  // =========================================================================
  // 1. STATIC BOARD SCORE (Terrain quality, well discipline, T-Slot setups)
  // =========================================================================
  let boardScore = 0;

  // Holes & covered cells (top priority for clean stacking & fast digging)
  boardScore -= f.holes * (42 + danger * 12);
  boardScore -= f.coveredCells * (10 + danger * 10);
  if (f.topHoleY >= 0 && danger > 0.2) {
    boardScore -= f.topHoleBlocksAbove * (7 + danger * 12);
  }

  // Height penalties
  boardScore -= f.avgHeight * (2.4 + danger * 6.5);
  if (f.maxHeight > 10) {
    const excess = f.maxHeight - 10;
    boardScore -= excess * excess * (2.2 + danger * 3.0);
  }
  if (f.maxHeight >= 18) {
    boardScore -= 320;
  }

  // Surface smoothness (excluding clean well)
  boardScore -= f.bumpiness * 3.2;
  boardScore -= f.rowTransitions * 3.0;
  boardScore -= f.colTransitions * 3.8;

  // Clean Tetris / 6-3 well reward when safe
  if (danger < 0.55 && f.wellCol >= 0 && f.wellDepth >= 2) {
    const cappedWell = Math.min(f.wellDepth, 6);
    const isEdgeOr63 =
      f.wellCol === 0 ||
      f.wellCol === 9 ||
      f.wellCol === 6 ||
      f.wellCol === 3;
    const wellPerRow = isEdgeOr63 ? 7.5 : 2.5;
    boardScore += cappedWell * wellPerRow * (1 - danger * 1.3);
  }

  // T-Slot roof recognition (incentivizes proactively constructing TSD/TST pockets!)
  if (detectTSlots && danger < 0.65) {
    const tReadyBoost = ctx.hasTSoon ? 1.4 : 0.95;
    boardScore += f.tSlotScore * (tReadyBoost * profile.tSlotWeight) * (1 - danger);
  }

  // Back-to-Back state value (board property: holding B2B makes future attacks +1 stronger)
  if (move.nextBackToBack) {
    boardScore += 28 * (0.4 + profile.tSlotWeight * 0.6);
  }

  // Opening Book structural guidance (first 12 pieces at high levels)
  if (profile.openingBookWeight > 0 && ctx.piecesPlaced < 12) {
    boardScore += evaluateOpeningBoardBonus(f, ctx) * profile.openingBookWeight;
  }

  // =========================================================================
  // 2. ADDITIVE MOVE REWARD (Accumulated across beam plies!)
  // =========================================================================
  let moveReward = 0;

  if (move.isPerfectClear) {
    moveReward += 650; // 10 lines + 1F delay!
  }

  // Attack value scaled by tactical urgency (opponent high or incoming garbage)
  let attackWeight = 28 + profile.versusAwareness * 20;
  if (ctx.opponentMaxHeight >= 13) {
    attackWeight *= 1 + 0.4 * profile.versusAwareness;
  }
  if (ctx.readyGarbage > 0 || ctx.pendingGarbage >= 4) {
    attackWeight *= 1 + 0.35 * profile.versusAwareness;
  }
  moveReward += attack * attackWeight;

  // Explicit bonuses for high-efficiency clears (TSD / TST / Tetris)
  if (move.spin === 'tspin') {
    if (move.linesCleared === 3) moveReward += 140;
    else if (move.linesCleared === 2) moveReward += 95;
    else if (move.linesCleared === 1) moveReward += 38;
  } else if (move.spin === 'tspin-mini' && move.linesCleared >= 1) {
    moveReward += 14;
  } else if (move.linesCleared === 4) {
    moveReward += 75;
  }

  // Early T-Spin opening tempo bonus
  if (profile.openingBookWeight > 0 && ctx.piecesPlaced <= 10 && move.spin === 'tspin' && move.linesCleared >= 2) {
    moveReward += 65 * profile.openingBookWeight;
  }

  // PPT2 Line-Clear Delay & Efficiency Discipline:
  // In PPT2, every line clear costs 35-45 frames of freeze delay!
  // Clearing 1-3 lines with low/zero attack when safe wastes massive tempo & breaks B2B!
  const prevDanger = Math.max(0, Math.min(1, (move.prevMaxHeight + ctx.readyGarbage * 0.85 - 9) / 8));
  if (move.linesCleared > 0 && prevDanger < 0.4) {
    if (attack === 0 && move.nextCombo < 2) {
      // Wasteful Single clear when safe: penalize heavily at high levels!
      moveReward -= 36 + profile.tSlotWeight * 36;
    } else if (move.linesCleared === 2 && move.spin === 'none' && move.nextCombo < 2) {
      // Mediocre non-spin Double when safe: mildly discourage vs stacking for Tetris/TSD
      moveReward -= 12 + profile.tSlotWeight * 16;
    } else if (move.linesCleared === 3 && move.spin === 'none' && move.nextCombo < 2) {
      moveReward -= 6 + profile.tSlotWeight * 10;
    }
    // Penalty for breaking an active B2B chain with a non-difficult clear when safe
    if (move.wasBackToBack && !move.nextBackToBack) {
      moveReward -= 26 * (0.3 + profile.tSlotWeight * 0.7);
    }
  } else if (move.linesCleared > 0 && prevDanger >= 0.4) {
    // Downstacking under pressure: reward clearing lines to drop stack height & cancel garbage!
    moveReward += move.linesCleared * 24 * prevDanger;
  }

  // REN continuation reward
  if (move.nextCombo >= 1) {
    moveReward += Math.min(move.nextCombo, 10) * (14 + profile.versusAwareness * 10);
  }

  // Mild input cost tie-breaker (prefer cleaner fast placements when equal)
  moveReward -= move.inputCost * 0.25;

  return { moveReward, boardScore, attack, features: f };
}

function evaluateOpeningBoardBonus(f: BoardFeatures, ctx: EvalContext): number {
  let bonus = 0;
  if (f.holes === 0) bonus += 20;
  if (f.wellCol === 6 || f.wellCol === 3 || f.wellCol === 9 || f.wellCol === 0) {
    bonus += 12;
  }
  if (ctx.piecesPlaced >= 5 && ctx.piecesPlaced <= 10 && f.holes === 0 && f.maxHeight <= 4) {
    bonus += 22;
  }
  return bonus;
}
