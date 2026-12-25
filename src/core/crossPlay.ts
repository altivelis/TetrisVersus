import type { GameKind } from './types';

/**
 * Official Puyo Puyo Tetris 2 Tetris -> Puyo nuisance conversion table.
 * Note: In PPT2 Tetris vs Puyo, Tetris attacks are balanced slightly lower than Tetris vs Tetris
 * (e.g., TSD=3->6 puyos, Tetris=4->8 puyos, B2B Tetris/TSD=5->9-10 puyos, PC=6->13 puyos).
 */
const TETRIS_TO_PUYO_TABLE: readonly number[] = [
  0,  // 0
  3,  // 1
  5,  // 2
  6,  // 3 (1 row)
  8,  // 4 (Tetris / TSD -> 1 row + 2)
  9,  // 5 (B2B Tetris / B2B TSD -> 1.5 rows)
  11, // 6 (TST -> ~1.8 rows)
  13, // 7 (B2B TST -> ~2.1 rows)
  15, // 8 (2.5 rows)
  17, // 9
  19, // 10 (Perfect Clear -> ~3 rows)
];

export function tetrisAttackToPuyoNuisance(tetrisAttack: number): number {
  if (tetrisAttack <= 0) return 0;
  if (tetrisAttack < TETRIS_TO_PUYO_TABLE.length) {
    return TETRIS_TO_PUYO_TABLE[tetrisAttack];
  }
  return Math.round(19 + (tetrisAttack - 10) * 1.8);
}

/**
 * PPT2-balanced Puyo nuisance -> Tetris garbage line conversion:
 * - 1 chain (4 puyos) -> 1 line
 * - 2 chain (8 puyos) -> 2 lines
 * - 3 chain (~18 puyos) -> 5 lines
 * - 4 chain (~36 puyos) -> 8 lines
 * - 5 chain (~73 puyos) -> 12 lines
 * - 6 chain (~128 puyos) -> 17 lines
 * - 7+ chain (200+ puyos) -> 23+ lines (lethal spike if uncancelled!)
 */
export function puyoNuisanceToTetrisLines(nuisancePuyos: number): number {
  if (nuisancePuyos <= 0) return 0;
  if (nuisancePuyos <= 12) {
    return Math.max(1, Math.ceil(nuisancePuyos / 4));
  }
  return Math.round(3 + Math.pow(nuisancePuyos - 12, 0.74) * 0.44);
}

/**
 * Convert outgoing attack units from `fromKind` into incoming garbage units for `toKind`.
 */
export function convertCrossPlayAttack(
  fromKind: GameKind,
  toKind: GameKind,
  amount: number,
): number {
  if (amount <= 0) return 0;
  if (fromKind === toKind) return amount;
  if (fromKind === 'tetris' && toKind === 'puyo') {
    return tetrisAttackToPuyoNuisance(amount);
  }
  return puyoNuisanceToTetrisLines(amount);
}
