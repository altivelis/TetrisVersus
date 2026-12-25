import { SeededRNG } from '../core/bag';
import type { PuyoColorPlayable, PuyoPair } from './types';

/**
 * Official Puyo Puyo Tsu-style deterministic tsumo generator.
 * - Balanced 128-pair pool (64 of each color across 256 puyos)
 * - Opening 2 pairs strictly use at most 3 colors (classic Tsu fairness rule!)
 */
export class PuyoBag {
  private rng: SeededRNG;
  private queue: PuyoPair[] = [];
  private isFirstPool = true;

  constructor(seed: number) {
    this.rng = new SeededRNG(seed ^ 0x5f3759df);
    this.refillPool();
  }

  private refillPool(): void {
    // 128 pairs = 256 puyos -> 64 of each of the 4 colors
    const colors: PuyoColorPlayable[] = [];
    for (let c = 1; c <= 4; c++) {
      for (let i = 0; i < 64; i++) {
        colors.push(c as PuyoColorPlayable);
      }
    }

    // Fisher-Yates shuffle
    for (let i = colors.length - 1; i > 0; i--) {
      const j = this.rng.nextInt(i + 1);
      const tmp = colors[i];
      colors[i] = colors[j];
      colors[j] = tmp;
    }

    // Tsu Opening Fairness Rule: first 2 pairs (4 puyos) contain at most 3 distinct colors
    if (this.isFirstPool) {
      this.isFirstPool = false;
      const forbiddenColor = (1 + this.rng.nextInt(4)) as PuyoColorPlayable;
      for (let i = 0; i < 4; i++) {
        if (colors[i] === forbiddenColor) {
          // Swap with a later slot that isn't forbiddenColor
          for (let k = 4; k < colors.length; k++) {
            if (colors[k] !== forbiddenColor) {
              const tmp = colors[i];
              colors[i] = colors[k];
              colors[k] = tmp;
              break;
            }
          }
        }
      }
    }

    for (let i = 0; i < colors.length; i += 2) {
      this.queue.push({ axis: colors[i], child: colors[i + 1] });
    }
  }

  pop(): PuyoPair {
    if (this.queue.length < 8) {
      this.refillPool();
    }
    return this.queue.shift()!;
  }

  peek(count: number): PuyoPair[] {
    while (this.queue.length < count + 4) {
      this.refillPool();
    }
    return this.queue.slice(0, count);
  }
}
