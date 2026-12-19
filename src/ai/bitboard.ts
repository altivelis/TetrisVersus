import {
  BOARD_TOTAL_HEIGHT,
  BOARD_WIDTH,
  I_KICKS,
  I_KICKS_180,
  JLSTZ_KICKS,
  JLSTZ_KICKS_180,
  PIECE_SHAPES,
  T_CORNERS,
  T_FRONT_CORNERS,
} from '../core/constants';
import type { PieceType, RotationState, SpinKind } from '../core/types';

export const FULL_ROW_MASK = 0x3ff; // 10 bits: 0b11_1111_1111

export interface BitboardPlaceResult {
  rows: Uint16Array;
  linesCleared: number;
  isEmpty: boolean;
  maxHeight: number;
  clearedMask: number;
}

export interface BoardFeatures {
  heights: Int8Array;
  maxHeight: number;
  avgHeight: number;
  holes: number;
  coveredCells: number;
  rowTransitions: number;
  colTransitions: number;
  bumpiness: number;
  wellCol: number;
  wellDepth: number;
  topHoleY: number;
  topHoleBlocksAbove: number;
  tSlotScore: number;
}

export function bbClone(rows: Uint16Array): Uint16Array {
  return new Uint16Array(rows);
}

export function bbIsOccupied(rows: Uint16Array, x: number, y: number): boolean {
  if (x < 0 || x >= BOARD_WIDTH || y < 0) return true;
  if (y >= BOARD_TOTAL_HEIGHT) return false;
  return (rows[y] & (1 << x)) !== 0;
}

export function bbCollides(
  rows: Uint16Array,
  type: PieceType,
  x: number,
  y: number,
  rot: RotationState,
): boolean {
  const shape = PIECE_SHAPES[type][rot];
  for (let i = 0; i < 4; i++) {
    const cx = x + shape[i][0];
    const cy = y + shape[i][1];
    if (cx < 0 || cx >= BOARD_WIDTH || cy < 0 || cy >= BOARD_TOTAL_HEIGHT) {
      return true;
    }
    if ((rows[cy] & (1 << cx)) !== 0) {
      return true;
    }
  }
  return false;
}

export function bbGhostY(
  rows: Uint16Array,
  type: PieceType,
  x: number,
  y: number,
  rot: RotationState,
): number {
  let gy = y;
  while (!bbCollides(rows, type, x, gy - 1, rot)) {
    gy--;
  }
  return gy;
}

export function bbTryRotate(
  rows: Uint16Array,
  type: PieceType,
  x: number,
  y: number,
  from: RotationState,
  delta: 1 | 2 | 3,
): { ok: boolean; x: number; y: number; rot: RotationState; kickIndex: number } {
  const to = ((from + delta) % 4) as RotationState;
  if (type === 'O') {
    return { ok: true, x, y, rot: to, kickIndex: 0 };
  }
  const key = `${from}>${to}`;
  let kicks: readonly (readonly [number, number])[];
  if (delta === 2) {
    kicks = type === 'I' ? (I_KICKS_180[key] ?? [[0, 0]]) : (JLSTZ_KICKS_180[key] ?? [[0, 0]]);
  } else {
    kicks = type === 'I' ? (I_KICKS[key] ?? [[0, 0]]) : (JLSTZ_KICKS[key] ?? [[0, 0]]);
  }

  for (let i = 0; i < kicks.length; i++) {
    const nx = x + kicks[i][0];
    const ny = y + kicks[i][1];
    if (!bbCollides(rows, type, nx, ny, to)) {
      return { ok: true, x: nx, y: ny, rot: to, kickIndex: i };
    }
  }
  return { ok: false, x, y, rot: from, kickIndex: -1 };
}

export function bbDetectSpin(
  rows: Uint16Array,
  type: PieceType,
  x: number,
  y: number,
  rot: RotationState,
  lastActionWasRotation: boolean,
  lastKickIndex: number,
): SpinKind {
  if (!lastActionWasRotation) return 'none';

  if (type === 'T') {
    let filled = 0;
    let c0 = false;
    let c1 = false;
    let c2 = false;
    let c3 = false;

    c0 = bbIsOccupied(rows, x + T_CORNERS[0][0], y + T_CORNERS[0][1]);
    c1 = bbIsOccupied(rows, x + T_CORNERS[1][0], y + T_CORNERS[1][1]);
    c2 = bbIsOccupied(rows, x + T_CORNERS[2][0], y + T_CORNERS[2][1]);
    c3 = bbIsOccupied(rows, x + T_CORNERS[3][0], y + T_CORNERS[3][1]);
    if (c0) filled++;
    if (c1) filled++;
    if (c2) filled++;
    if (c3) filled++;
    if (filled < 3) return 'none';

    const corners = [c0, c1, c2, c3];
    const [fa, fb] = T_FRONT_CORNERS[rot];
    const frontFilled = (corners[fa] ? 1 : 0) + (corners[fb] ? 1 : 0);
    if (frontFilled === 2 || lastKickIndex === 4) {
      return 'tspin';
    }
    return 'tspin-mini';
  }

  if (
    type !== 'O' &&
    bbCollides(rows, type, x - 1, y, rot) &&
    bbCollides(rows, type, x + 1, y, rot) &&
    bbCollides(rows, type, x, y - 1, rot) &&
    bbCollides(rows, type, x, y + 1, rot)
  ) {
    return 'allspin';
  }

  return 'none';
}

export function bbMaxHeight(rows: Uint16Array): number {
  for (let y = BOARD_TOTAL_HEIGHT - 1; y >= 0; y--) {
    if (rows[y] !== 0) return y + 1;
  }
  return 0;
}

export function bbPlaceAndClear(
  rows: Uint16Array,
  type: PieceType,
  x: number,
  y: number,
  rot: RotationState,
): BitboardPlaceResult {
  const next = new Uint16Array(rows);
  const shape = PIECE_SHAPES[type][rot];
  let highestTouched = 0;

  for (let i = 0; i < 4; i++) {
    const cx = x + shape[i][0];
    const cy = y + shape[i][1];
    if (cy >= 0 && cy < BOARD_TOTAL_HEIGHT && cx >= 0 && cx < BOARD_WIDTH) {
      next[cy] |= 1 << cx;
      if (cy > highestTouched) highestTouched = cy;
    }
  }

  // Fast compaction if any row became full
  let writeY = 0;
  let linesCleared = 0;
  let clearedMask = 0;
  const scanTop = Math.min(BOARD_TOTAL_HEIGHT, Math.max(highestTouched + 1, bbMaxHeight(next)));

  for (let readY = 0; readY < scanTop; readY++) {
    if (next[readY] === FULL_ROW_MASK) {
      linesCleared++;
      clearedMask |= 1 << Math.min(30, readY);
    } else {
      if (writeY !== readY) {
        next[writeY] = next[readY];
      }
      writeY++;
    }
  }
  for (let clearY = writeY; clearY < scanTop; clearY++) {
    next[clearY] = 0;
  }

  const maxHeight = writeY > 0 ? bbMaxHeight(next) : 0;
  return {
    rows: next,
    linesCleared,
    isEmpty: maxHeight === 0,
    maxHeight,
    clearedMask,
  };
}

/** Popcount for 10-bit row masks */
const POPCOUNT_10 = new Uint8Array(1024);
for (let i = 0; i < 1024; i++) {
  let c = 0;
  let v = i;
  while (v) {
    v &= v - 1;
    c++;
  }
  POPCOUNT_10[i] = c;
}

/**
 * Single-pass feature extraction including holes, covered cells, transitions,
 * well depth, garbage-hole downstack accessibility, and T-Slot (TSD/TST) pattern detection!
 */
export function bbExtractFeatures(rows: Uint16Array, detectTSlots: boolean): BoardFeatures {
  const heights = new Int8Array(BOARD_WIDTH);
  let maxHeight = 0;

  // 1. Column heights
  for (let x = 0; x < BOARD_WIDTH; x++) {
    const bit = 1 << x;
    let h = 0;
    for (let y = BOARD_TOTAL_HEIGHT - 1; y >= 0; y--) {
      if ((rows[y] & bit) !== 0) {
        h = y + 1;
        break;
      }
    }
    heights[x] = h;
    if (h > maxHeight) maxHeight = h;
  }

  let sumHeight = 0;
  for (let x = 0; x < BOARD_WIDTH; x++) sumHeight += heights[x];
  const avgHeight = sumHeight / BOARD_WIDTH;

  // 2. Holes, covered cells, column transitions, and topmost hole depth (for fast downstacking)
  let holes = 0;
  let coveredCells = 0;
  let colTransitions = 0;
  let topHoleY = -1;
  let topHoleBlocksAbove = 0;

  for (let x = 0; x < BOARD_WIDTH; x++) {
    const bit = 1 << x;
    const h = heights[x];
    let solidAbove = 0;
    let prevSolid = true; // Floor counts as solid

    for (let y = 0; y < h; y++) {
      const solid = (rows[y] & bit) !== 0;
      if (solid !== prevSolid) colTransitions++;
      prevSolid = solid;
    }
    if (h > 0 && prevSolid) colTransitions++; // top surface -> sky transition

    // Top-down pass for holes & covered cells
    for (let y = h - 1; y >= 0; y--) {
      if ((rows[y] & bit) !== 0) {
        solidAbove++;
      } else {
        holes++;
        coveredCells += Math.min(6, solidAbove);
        if (y > topHoleY) {
          topHoleY = y;
          topHoleBlocksAbove = solidAbove;
        }
      }
    }
  }

  // 3. Row transitions
  let rowTransitions = 0;
  for (let y = 0; y < maxHeight; y++) {
    const r = rows[y];
    // Left wall -> bit 0
    if ((r & 1) === 0) rowTransitions++;
    // Right wall -> bit 9
    if ((r & (1 << 9)) === 0) rowTransitions++;
    // Adjacent pairs
    const diff = (r ^ (r >> 1)) & 0x1ff;
    rowTransitions += POPCOUNT_10[diff];
  }

  // 4. Identify clean well column (deepest single column lower than both neighbors)
  let wellCol = -1;
  let wellDepth = 0;
  for (let x = 0; x < BOARD_WIDTH; x++) {
    const leftH = x === 0 ? 40 : heights[x - 1];
    const rightH = x === BOARD_WIDTH - 1 ? 40 : heights[x + 1];
    const minNeighbor = Math.min(leftH, rightH);
    const depth = minNeighbor - heights[x];
    if (depth > wellDepth) {
      wellDepth = depth;
      wellCol = x;
    }
  }

  // 5. Bumpiness (excluding well edges so clean Tetris / 6-3 wells aren't penalized!)
  let bumpiness = 0;
  for (let x = 0; x < BOARD_WIDTH - 1; x++) {
    if (wellDepth >= 2 && (x === wellCol || x + 1 === wellCol)) continue;
    const d = Math.abs(heights[x] - heights[x + 1]);
    bumpiness += d + (d > 2 ? (d - 2) * 0.8 : 0);
  }

  // 6. T-Slot Detection (TSD & TST pockets with actual overhangs!)
  let tSlotScore = 0;
  if (detectTSlots && maxHeight >= 3) {
    const tInfo = detectTSlotQuality(rows, heights, maxHeight);
    tSlotScore = tInfo.score;
    // Do NOT punish intentional T-Spin overhang roofs as accidental holes!
    holes = Math.max(0, holes - tInfo.overhangHoles);
    coveredCells = Math.max(0, coveredCells - tInfo.overhangHoles);
  }

  return {
    heights,
    maxHeight,
    avgHeight,
    holes,
    coveredCells,
    rowTransitions,
    colTransitions,
    bumpiness,
    wellCol,
    wellDepth,
    topHoleY,
    topHoleBlocksAbove,
    tSlotScore,
  };
}

/**
 * Cold-Clear-inspired fast bitboard T-Slot detector!
 * Recognizes ready TSD pockets (with overhang + open sky access) and partially-built
 * TSD bases (X.X / ...) so the AI proactively builds roofs and chains B2B T-Spin Doubles!
 */
function detectTSlotQuality(
  rows: Uint16Array,
  heights: Int8Array,
  maxHeight: number,
): { score: number; overhangHoles: number } {
  let score = 0;
  let overhangHoles = 0;
  const limitY = Math.min(maxHeight - 1, 15);

  for (let y = 0; y < limitY; y++) {
    const r0 = rows[y];
    const r1 = rows[y + 1];
    const r2 = rows[y + 2];

    const c0 = POPCOUNT_10[r0];
    const c1 = POPCOUNT_10[r1];
    if (c0 < 5 || c1 < 3) continue;

    for (let x = 0; x <= BOARD_WIDTH - 3; x++) {
      const mLeft = 1 << x;
      const mMid = 1 << (x + 1);
      const mRight = 1 << (x + 2);
      const mThree = mLeft | mMid | mRight;

      // TSD shape:
      // r0: X . X  (x solid, x+1 empty, x+2 solid)
      // r1: . . .  (x, x+1, x+2 all empty)
      if ((r0 & mThree) !== (mLeft | mRight)) continue;
      if ((r1 & mThree) !== 0) continue;

      const leftOverhang = (r2 & mThree) === mLeft;
      const rightOverhang = (r2 & mThree) === mRight;

      if (leftOverhang || rightOverhang) {
        const openColA = x + 1;
        const openColB = leftOverhang ? x + 2 : x;
        if (heights[openColA] > y + 2 || heights[openColB] > y + 2) continue;

        // Ready TSD slot with roof!
        let slotVal = 42;
        if (c0 === 9 && c1 === 7) {
          slotVal = 88; // Exact ready-to-fire TSD!
        } else if (c0 >= 8 && c1 >= 6) {
          slotVal = 66;
        }
        if (y <= 10) slotVal += 8;
        score += slotVal;
        overhangHoles += 1; // Forgive the 1 overhang cell above (x, y+1) or (x+2, y+1)
      } else if ((r2 & mThree) === 0 && c0 >= 8 && c1 >= 6) {
        // Open TSD base (X.X / ...) ready for a 1-piece roof placement!
        if (heights[x] <= y + 1 && heights[x + 1] <= y && heights[x + 2] <= y + 1) {
          score += 22;
        }
      }
    }
  }

  return {
    score: Math.min(score, 130),
    overhangHoles: Math.min(overhangHoles, 2),
  };
}

/** Compute fast 32-bit FNV-1a board hash for beam search transposition deduplication */
export function bbHash(rows: Uint16Array, maxHeight: number): number {
  let h = 2166136261 >>> 0;
  for (let y = 0; y < maxHeight; y++) {
    h ^= rows[y];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}
