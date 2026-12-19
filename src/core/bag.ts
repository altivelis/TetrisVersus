import { PIECE_TYPES } from './constants';
import type { PieceType } from './types';

/** Mulberry32 deterministic PRNG so 1P and 2P/CPU always share the exact same 7-bag sequence */
export class SeededRNG {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  nextInt(maxExclusive: number): number {
    return Math.floor(this.next() * maxExclusive);
  }

  clone(): SeededRNG {
    const copy = new SeededRNG(0);
    copy.state = this.state;
    return copy;
  }
}

export class BagRandomizer {
  private rng: SeededRNG;
  private queue: PieceType[] = [];

  constructor(seed: number) {
    this.rng = new SeededRNG(seed);
    this.ensureQueue(14);
  }

  private refillBag(): void {
    const bag: PieceType[] = [...PIECE_TYPES];
    for (let i = bag.length - 1; i > 0; i--) {
      const j = this.rng.nextInt(i + 1);
      const tmp = bag[i];
      bag[i] = bag[j];
      bag[j] = tmp;
    }
    this.queue.push(...bag);
  }

  private ensureQueue(minLength: number): void {
    while (this.queue.length < minLength) {
      this.refillBag();
    }
  }

  pop(): PieceType {
    this.ensureQueue(14);
    const next = this.queue.shift()!;
    this.ensureQueue(14);
    return next;
  }

  peek(count: number): PieceType[] {
    this.ensureQueue(count + 7);
    return this.queue.slice(0, count);
  }

  clone(): BagRandomizer {
    const copy = new BagRandomizer(0);
    copy.rng = this.rng.clone();
    copy.queue = [...this.queue];
    return copy;
  }
}
