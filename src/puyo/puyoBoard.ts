import type { SeededRNG } from '../core/bag';
import {
  PUYO_COLS,
  PUYO_DEATH_X,
  PUYO_DEATH_Y,
  PUYO_TOTAL_ROWS,
  PUYO_VISIBLE_ROWS,
} from './constants';
import type { FallingPuyo, PuyoColor } from './types';

export interface PuyoClearGroupResult {
  poppedCells: Array<{ x: number; y: number; color: PuyoColor }>;
  groupSizes: number[];
  distinctColors: number;
  garbagePopped: number;
  centerX: number;
  centerY: number;
  primaryColor: PuyoColor;
}

const DX = [1, -1, 0, 0];
const DY = [0, 0, 1, -1];

/**
 * 6 x 14 Puyo Puyo Tsu playfield.
 * Row 0 = bottom, rows 0..11 = visible playfield, row 12 = hidden 13th ghost row (cannot connect/pop!).
 */
export class PuyoBoard {
  readonly cells: Uint8Array;

  constructor(source?: Uint8Array) {
    this.cells = source ? new Uint8Array(source) : new Uint8Array(PUYO_COLS * PUYO_TOTAL_ROWS);
  }

  clone(): PuyoBoard {
    return new PuyoBoard(this.cells);
  }

  clear(): void {
    this.cells.fill(0);
  }

  get(x: number, y: number): PuyoColor {
    if (x < 0 || x >= PUYO_COLS || y < 0 || y >= PUYO_TOTAL_ROWS) {
      return 5; // out-of-bounds solid
    }
    return this.cells[y * PUYO_COLS + x] as PuyoColor;
  }

  set(x: number, y: number, color: PuyoColor): void {
    if (x < 0 || x >= PUYO_COLS || y < 0 || y >= PUYO_TOTAL_ROWS) return;
    this.cells[y * PUYO_COLS + x] = color;
  }

  isOccupied(x: number, y: number): boolean {
    if (x < 0 || x >= PUYO_COLS || y < 0) return true;
    if (y >= PUYO_TOTAL_ROWS) return false;
    return this.cells[y * PUYO_COLS + x] !== 0;
  }

  /** Return height of column x (0..PUYO_TOTAL_ROWS) */
  getColumnHeight(x: number): number {
    for (let y = PUYO_TOTAL_ROWS - 1; y >= 0; y--) {
      if (this.cells[y * PUYO_COLS + x] !== 0) return y + 1;
    }
    return 0;
  }

  getMaxHeight(): number {
    let maxH = 0;
    for (let x = 0; x < PUYO_COLS; x++) {
      const h = this.getColumnHeight(x);
      if (h > maxH) maxH = h;
    }
    return maxH;
  }

  isEmpty(): boolean {
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i] !== 0) return false;
    }
    return true;
  }

  isDead(): boolean {
    return this.get(PUYO_DEATH_X, PUYO_DEATH_Y) !== 0;
  }

  /** Apply gravity instantaneously to all columns. Returns true if any puyo fell. */
  applyGravity(): boolean {
    let moved = false;
    for (let x = 0; x < PUYO_COLS; x++) {
      let writeY = 0;
      for (let readY = 0; readY < PUYO_TOTAL_ROWS; readY++) {
        const val = this.cells[readY * PUYO_COLS + x];
        if (val !== 0) {
          if (writeY !== readY) {
            this.cells[writeY * PUYO_COLS + x] = val;
            this.cells[readY * PUYO_COLS + x] = 0;
            moved = true;
          }
          writeY++;
        }
      }
    }
    return moved;
  }

  /**
   * Scan visible rows (0..11) for all 4+-connected same-color groups (official Tsu rule: row 12 cannot pop!),
   * plus orthogonally adjacent Garbage puyos (color 5). Does NOT remove cells yet (for pop animation).
   */
  findPoppingGroups(): PuyoClearGroupResult | null {
    const visited = new Uint8Array(PUYO_COLS * PUYO_VISIBLE_ROWS);
    const poppedMask = new Uint8Array(PUYO_COLS * PUYO_TOTAL_ROWS);
    const poppedCells: Array<{ x: number; y: number; color: PuyoColor }> = [];
    const groupSizes: number[] = [];
    let colorBitmask = 0;
    let garbagePopped = 0;

    const qx = new Int8Array(PUYO_COLS * PUYO_VISIBLE_ROWS);
    const qy = new Int8Array(PUYO_COLS * PUYO_VISIBLE_ROWS);
    let primaryColor: PuyoColor = 1;
    let largestGroup = 0;

    for (let y = 0; y < PUYO_VISIBLE_ROWS; y++) {
      for (let x = 0; x < PUYO_COLS; x++) {
        const idx = y * PUYO_COLS + x;
        if (visited[idx]) continue;
        const color = this.cells[idx] as PuyoColor;
        if (color < 1 || color > 4) continue;

        let head = 0;
        let tail = 0;
        qx[tail] = x;
        qy[tail] = y;
        tail++;
        visited[idx] = 1;

        while (head < tail) {
          const cx = qx[head];
          const cy = qy[head];
          head++;
          for (let d = 0; d < 4; d++) {
            const nx = cx + DX[d];
            const ny = cy + DY[d];
            if (nx < 0 || nx >= PUYO_COLS || ny < 0 || ny >= PUYO_VISIBLE_ROWS) continue;
            const nIdx = ny * PUYO_COLS + nx;
            if (!visited[nIdx] && this.cells[nIdx] === color) {
              visited[nIdx] = 1;
              qx[tail] = nx;
              qy[tail] = ny;
              tail++;
            }
          }
        }

        if (tail >= 4) {
          groupSizes.push(tail);
          colorBitmask |= 1 << color;
          if (tail > largestGroup) {
            largestGroup = tail;
            primaryColor = color;
          }
          for (let i = 0; i < tail; i++) {
            const px = qx[i];
            const py = qy[i];
            const pIdx = py * PUYO_COLS + px;
            if (!poppedMask[pIdx]) {
              poppedMask[pIdx] = 1;
              poppedCells.push({ x: px, y: py, color });
            }
            // Pop orthogonally adjacent Garbage puyos (including on row 12 if touching row 11!)
            for (let d = 0; d < 4; d++) {
              const gx = px + DX[d];
              const gy = py + DY[d];
              if (gx < 0 || gx >= PUYO_COLS || gy < 0 || gy >= PUYO_VISIBLE_ROWS + 1) continue;
              const gIdx = gy * PUYO_COLS + gx;
              if (!poppedMask[gIdx] && this.cells[gIdx] === 5) {
                poppedMask[gIdx] = 1;
                poppedCells.push({ x: gx, y: gy, color: 5 });
                garbagePopped++;
              }
            }
          }
        }
      }
    }

    if (groupSizes.length === 0) return null;

    let distinctColors = 0;
    for (let c = 1; c <= 4; c++) {
      if ((colorBitmask & (1 << c)) !== 0) distinctColors++;
    }

    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < poppedCells.length; i++) {
      sumX += poppedCells[i].x;
      sumY += poppedCells[i].y;
    }

    return {
      poppedCells,
      groupSizes,
      distinctColors,
      garbagePopped,
      centerX: sumX / poppedCells.length,
      centerY: sumY / poppedCells.length,
      primaryColor,
    };
  }

  /** Remove cells returned by `findPoppingGroups` */
  clearCells(cells: Array<{ x: number; y: number }>): void {
    for (let i = 0; i < cells.length; i++) {
      this.set(cells[i].x, cells[i].y, 0);
    }
  }

  /**
   * Drop `count` nuisance (ojama) puyos onto the top of columns (official Tsu distribution:
   * full rows across all 6 columns, remainder into distinct random columns).
   */
  dropGarbage(count: number, rng: SeededRNG): number {
    if (count <= 0) return 0;
    const fullRows = Math.floor(count / PUYO_COLS);
    const rem = count % PUYO_COLS;
    let placed = 0;

    // Drop full rows first
    for (let r = 0; r < fullRows; r++) {
      for (let x = 0; x < PUYO_COLS; x++) {
        const h = this.getColumnHeight(x);
        if (h < PUYO_TOTAL_ROWS - 1) {
          this.set(x, h, 5);
          placed++;
        }
      }
    }

    // Remainder (< 6) into distinct random columns
    if (rem > 0) {
      const cols = [0, 1, 2, 3, 4, 5];
      for (let i = cols.length - 1; i > 0; i--) {
        const j = rng.nextInt(i + 1);
        const t = cols[i];
        cols[i] = cols[j];
        cols[j] = t;
      }
      for (let i = 0; i < rem; i++) {
        const x = cols[i];
        const h = this.getColumnHeight(x);
        if (h < PUYO_TOTAL_ROWS - 1) {
          this.set(x, h, 5);
          placed++;
        }
      }
    }
    return placed;
  }

  /**
   * Extract every unsupported puyo from the grid and return animated `FallingPuyo` entries
   * so they fall smoothly with real gravity before re-settling into `board.cells`.
   */
  extractGravityFalls(): FallingPuyo[] {
    const falls: FallingPuyo[] = [];
    for (let x = 0; x < PUYO_COLS; x++) {
      let writeY = 0;
      for (let readY = 0; readY < PUYO_TOTAL_ROWS; readY++) {
        const val = this.cells[readY * PUYO_COLS + x] as PuyoColor;
        if (val !== 0) {
          if (writeY !== readY) {
            // Remove from static grid while falling; engine writes it to `toY` on landing!
            this.cells[readY * PUYO_COLS + x] = 0;
            falls.push({
              x,
              fromY: readY,
              toY: writeY,
              y: readY,
              vy: 0.08,
              color: val,
              delayFrames: 0,
              landed: false,
              bounceFrames: 0,
            });
          }
          writeY++;
        }
      }
    }
    return falls;
  }

  /**
   * Plan up to `count` nuisance (Ojama) puyos cascading from above the top of the board
   * with slight organic per-column stagger so they visibly rain down like PPT2!
   */
  planGarbageFalls(count: number, rng: SeededRNG): FallingPuyo[] {
    if (count <= 0) return [];
    const falls: FallingPuyo[] = [];
    const colHeights = new Int8Array(PUYO_COLS);
    for (let x = 0; x < PUYO_COLS; x++) {
      colHeights[x] = this.getColumnHeight(x);
    }

    // Subtle organic per-column start jitter (0..4 frames) so a row of Ojama feels alive!
    const colStagger = new Int8Array(PUYO_COLS);
    for (let x = 0; x < PUYO_COLS; x++) {
      colStagger[x] = rng.nextInt(5);
    }

    const fullRows = Math.floor(count / PUYO_COLS);
    const rem = count % PUYO_COLS;
    const rowCounters = new Int8Array(PUYO_COLS);

    const addOne = (x: number) => {
      const toY = colHeights[x];
      if (toY >= PUYO_TOTAL_ROWS - 1) return; // Above 13th row disappears
      colHeights[x]++;
      const stackOrder = rowCounters[x]++;
      const fromY = PUYO_VISIBLE_ROWS + 0.8 + stackOrder * 1.12;
      falls.push({
        x,
        fromY,
        toY,
        y: fromY,
        vy: 0.14,
        color: 5,
        delayFrames: colStagger[x] + stackOrder * 2,
        landed: false,
        bounceFrames: 0,
      });
    };

    for (let r = 0; r < fullRows; r++) {
      for (let x = 0; x < PUYO_COLS; x++) {
        addOne(x);
      }
    }

    if (rem > 0) {
      const cols = [0, 1, 2, 3, 4, 5];
      for (let i = cols.length - 1; i > 0; i--) {
        const j = rng.nextInt(i + 1);
        const t = cols[i];
        cols[i] = cols[j];
        cols[j] = t;
      }
      for (let i = 0; i < rem; i++) {
        addOne(cols[i]);
      }
    }

    return falls;
  }
}
