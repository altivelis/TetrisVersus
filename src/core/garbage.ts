import { getComboAttack, getMarginMultiplier } from './constants';
import type { SeededRNG } from './bag';
import type { GarbageChunk, PieceType, RuleConfig, SpinKind } from './types';

export interface AttackCalculation {
  baseAttack: number;
  b2bAttack: number;
  comboAttack: number;
  totalAttack: number;
  isDifficult: boolean;
  callout: string;
}

/**
 * Compute attack lines according to Puyo Puyo Tetris 2 (Tetris vs Tetris) rules,
 * with optional All-Spin bonus when `rules.allSpinBonus` is enabled.
 */
export function calculateAttack(
  pieceType: PieceType,
  linesCleared: number,
  spin: SpinKind,
  wasBackToBack: boolean,
  combo: number,
  isPerfectClear: boolean,
  elapsedFrames: number,
  rules: RuleConfig,
): AttackCalculation {
  if (linesCleared === 0) {
    let callout = '';
    if (spin === 'tspin') callout = 'T-SPIN';
    else if (spin === 'tspin-mini') callout = 'T-SPIN MINI';
    return {
      baseAttack: 0,
      b2bAttack: 0,
      comboAttack: 0,
      totalAttack: 0,
      isDifficult: false,
      callout,
    };
  }

  let baseAttack = 0;
  let isDifficult = false;
  let callout = '';

  if (spin === 'tspin') {
    isDifficult = true;
    if (linesCleared === 1) {
      baseAttack = 2;
      callout = 'T-SPIN SINGLE';
    } else if (linesCleared === 2) {
      baseAttack = 4;
      callout = 'T-SPIN DOUBLE';
    } else if (linesCleared >= 3) {
      baseAttack = 6;
      callout = 'T-SPIN TRIPLE';
    }
  } else if (spin === 'tspin-mini') {
    isDifficult = true;
    if (linesCleared === 1) {
      baseAttack = 0;
      callout = 'T-SPIN MINI';
    } else if (linesCleared >= 2) {
      baseAttack = 1;
      callout = 'T-SPIN MINI DOUBLE';
    }
  } else if (spin === 'allspin' && rules.allSpinBonus) {
    isDifficult = true;
    if (linesCleared === 1) {
      baseAttack = 1;
      callout = `${pieceType}-SPIN SINGLE`;
    } else if (linesCleared === 2) {
      baseAttack = 3;
      callout = `${pieceType}-SPIN DOUBLE`;
    } else if (linesCleared >= 3) {
      baseAttack = 5;
      callout = `${pieceType}-SPIN TRIPLE`;
    }
  } else {
    if (linesCleared === 1) {
      baseAttack = 0;
      callout = spin === 'allspin' ? `${pieceType}-SPIN` : '';
    } else if (linesCleared === 2) {
      baseAttack = 1;
      callout = spin === 'allspin' ? `${pieceType}-SPIN DOUBLE` : 'DOUBLE';
    } else if (linesCleared === 3) {
      baseAttack = 2;
      callout = spin === 'allspin' ? `${pieceType}-SPIN TRIPLE` : 'TRIPLE';
    } else if (linesCleared >= 4) {
      baseAttack = 4;
      isDifficult = true;
      callout = 'TETRIS';
    }
  }

  const b2bActive = isDifficult && wasBackToBack;
  const b2bAttack = b2bActive ? 1 : 0;
  const comboAttack = getComboAttack(combo);

  let rawTotal: number;
  if (isPerfectClear) {
    rawTotal = 10;
    callout = 'PERFECT CLEAR!';
  } else {
    rawTotal = baseAttack + b2bAttack + comboAttack;
  }

  const multiplier = getMarginMultiplier(elapsedFrames, rules.marginTimeSeconds);
  const totalAttack = rawTotal > 0 ? Math.floor(rawTotal * multiplier) : 0;

  return {
    baseAttack,
    b2bAttack,
    comboAttack,
    totalAttack,
    isDifficult,
    callout,
  };
}

/**
 * Manages incoming pending garbage chunks, two-stage confirmation (unconfirmed during opponent
 * Puyo chains -> confirmed on chain end), delay countdown, offsetting, 8-line cap, and hole distribution.
 */
export class GarbageQueue {
  chunks: GarbageChunk[] = [];
  private nextId = 1;
  private lastHoleCol = -1;

  reset(): void {
    this.chunks = [];
    this.nextId = 1;
    this.lastHoleCol = -1;
  }

  enqueue(lines: number, delayFrames: number, confirmed = true): void {
    if (lines <= 0) return;
    this.chunks.push({
      id: this.nextId++,
      lines,
      delayFrames,
      holeCol: -1,
      confirmed,
    });
  }

  /** Confirm all unconfirmed preview chunks once the opponent's chain finishes */
  confirmAll(postConfirmDelay = 12): void {
    for (let i = 0; i < this.chunks.length; i++) {
      if (this.chunks[i].confirmed === false) {
        this.chunks[i].confirmed = true;
        this.chunks[i].delayFrames = Math.min(this.chunks[i].delayFrames, postConfirmDelay);
      }
    }
  }

  tick(): void {
    for (let i = 0; i < this.chunks.length; i++) {
      // Only confirmed chunks count down toward ready!
      if (this.chunks[i].confirmed !== false && this.chunks[i].delayFrames > 0) {
        this.chunks[i].delayFrames--;
      }
    }
  }

  /** Total pending garbage lines (unconfirmed + delayed + ready) */
  getTotalPending(): number {
    let sum = 0;
    for (let i = 0; i < this.chunks.length; i++) {
      sum += this.chunks[i].lines;
    }
    return sum;
  }

  /** Total confirmed garbage lines whose delay has expired (will rise on next non-clearing lock) */
  getReadyLines(): number {
    let sum = 0;
    for (let i = 0; i < this.chunks.length; i++) {
      if (this.chunks[i].confirmed !== false && this.chunks[i].delayFrames <= 0) {
        sum += this.chunks[i].lines;
      }
    }
    return sum;
  }

  /**
   * Cancel incoming garbage (both confirmed & unconfirmed preview!) using player's attack.
   */
  cancel(attackLines: number): { cancelled: number; remainingAttack: number } {
    if (attackLines <= 0 || this.chunks.length === 0) {
      return { cancelled: 0, remainingAttack: attackLines };
    }
    let remaining = attackLines;
    let cancelled = 0;

    while (remaining > 0 && this.chunks.length > 0) {
      const head = this.chunks[0];
      if (head.lines <= remaining) {
        remaining -= head.lines;
        cancelled += head.lines;
        this.chunks.shift();
      } else {
        head.lines -= remaining;
        cancelled += remaining;
        remaining = 0;
      }
    }

    return { cancelled, remainingAttack: remaining };
  }

  /**
   * Pop ONLY confirmed & ready garbage chunks up to `cap` lines for rising onto the board.
   */
  popReady(
    cap: number,
    messiness: number,
    rng: SeededRNG,
  ): Array<{ lines: number; holeCol: number }> {
    const result: Array<{ lines: number; holeCol: number }> = [];
    let budget = cap;

    while (
      budget > 0 &&
      this.chunks.length > 0 &&
      this.chunks[0].confirmed !== false &&
      this.chunks[0].delayFrames <= 0
    ) {
      const head = this.chunks[0];
      if (head.holeCol < 0) {
        head.holeCol = this.pickHoleColumn(messiness, rng);
      }
      const take = Math.min(head.lines, budget);
      result.push({ lines: take, holeCol: head.holeCol });
      head.lines -= take;
      budget -= take;
      if (head.lines <= 0) {
        this.chunks.shift();
      }
    }

    return result;
  }

  private pickHoleColumn(messiness: number, rng: SeededRNG): number {
    if (this.lastHoleCol < 0) {
      this.lastHoleCol = rng.nextInt(10);
      return this.lastHoleCol;
    }
    if (rng.next() < messiness) {
      const offset = 1 + rng.nextInt(9);
      this.lastHoleCol = (this.lastHoleCol + offset) % 10;
    }
    return this.lastHoleCol;
  }
}
