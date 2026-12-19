import {
  BOARD_TOTAL_HEIGHT,
  BOARD_VISIBLE_HEIGHT,
  BOARD_WIDTH,
  PIECE_SHAPES,
  PIECE_TO_CELL,
} from './constants';
import type { ActivePiece, CellValue, PieceType, RotationState } from './types';

export class Board {
  /** Row-major grid: index = y * BOARD_WIDTH + x (y=0 is bottom, y=39 is top) */
  readonly cells: Uint8Array;

  constructor(source?: Uint8Array) {
    if (source) {
      this.cells = new Uint8Array(source);
    } else {
      this.cells = new Uint8Array(BOARD_WIDTH * BOARD_TOTAL_HEIGHT);
    }
  }

  clone(): Board {
    return new Board(this.cells);
  }

  clear(): void {
    this.cells.fill(0);
  }

  get(x: number, y: number): CellValue {
    if (x < 0 || x >= BOARD_WIDTH || y < 0 || y >= BOARD_TOTAL_HEIGHT) {
      return 8; // out-of-bounds treated as solid
    }
    return this.cells[y * BOARD_WIDTH + x] as CellValue;
  }

  set(x: number, y: number, value: CellValue): void {
    if (x < 0 || x >= BOARD_WIDTH || y < 0 || y >= BOARD_TOTAL_HEIGHT) {
      return;
    }
    this.cells[y * BOARD_WIDTH + x] = value;
  }

  isOccupied(x: number, y: number): boolean {
    if (x < 0 || x >= BOARD_WIDTH || y < 0) return true;
    if (y >= BOARD_TOTAL_HEIGHT) return false;
    return this.cells[y * BOARD_WIDTH + x] !== 0;
  }

  /** Check if a piece at (x, y, rotation) collides with walls, floor, or existing cells */
  collides(type: PieceType, x: number, y: number, rotation: RotationState): boolean {
    const shape = PIECE_SHAPES[type][rotation];
    for (let i = 0; i < 4; i++) {
      const cx = x + shape[i][0];
      const cy = y + shape[i][1];
      if (cx < 0 || cx >= BOARD_WIDTH || cy < 0 || cy >= BOARD_TOTAL_HEIGHT) {
        return true;
      }
      if (this.cells[cy * BOARD_WIDTH + cx] !== 0) {
        return true;
      }
    }
    return false;
  }

  /** Place piece cells permanently onto the board. Returns true if all 4 cells are above visible zone (Lock Out). */
  lockPiece(piece: ActivePiece): boolean {
    const shape = PIECE_SHAPES[piece.type][piece.rotation];
    const color = PIECE_TO_CELL[piece.type];
    let allAboveVisible = true;
    for (let i = 0; i < 4; i++) {
      const cx = piece.x + shape[i][0];
      const cy = piece.y + shape[i][1];
      if (cy < BOARD_VISIBLE_HEIGHT) {
        allAboveVisible = false;
      }
      if (cx >= 0 && cx < BOARD_WIDTH && cy >= 0 && cy < BOARD_TOTAL_HEIGHT) {
        this.cells[cy * BOARD_WIDTH + cx] = color;
      }
    }
    return allAboveVisible;
  }

  /** Find indices of completely filled rows (ascending y) */
  findFullRows(): number[] {
    const fullRows: number[] = [];
    for (let y = 0; y < BOARD_TOTAL_HEIGHT; y++) {
      const rowStart = y * BOARD_WIDTH;
      let full = true;
      for (let x = 0; x < BOARD_WIDTH; x++) {
        if (this.cells[rowStart + x] === 0) {
          full = false;
          break;
        }
      }
      if (full) {
        fullRows.push(y);
      }
    }
    return fullRows;
  }

  /** Remove all full rows and shift upper rows down. Returns cleared row y-indices. */
  clearFullRows(): number[] {
    const cleared = this.findFullRows();
    if (cleared.length === 0) return cleared;

    let writeY = 0;
    let clearIdx = 0;
    for (let readY = 0; readY < BOARD_TOTAL_HEIGHT; readY++) {
      if (clearIdx < cleared.length && cleared[clearIdx] === readY) {
        clearIdx++;
        continue;
      }
      if (writeY !== readY) {
        this.cells.copyWithin(
          writeY * BOARD_WIDTH,
          readY * BOARD_WIDTH,
          (readY + 1) * BOARD_WIDTH,
        );
      }
      writeY++;
    }
    this.cells.fill(0, writeY * BOARD_WIDTH);
    return cleared;
  }

  /** Returns true if every cell on the board is empty (Perfect Clear) */
  isEmpty(): boolean {
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i] !== 0) return false;
    }
    return true;
  }

  /** Compute ghost Y (lowest valid y directly below piece) */
  getGhostY(type: PieceType, x: number, y: number, rotation: RotationState): number {
    let gy = y;
    while (!this.collides(type, x, gy - 1, rotation)) {
      gy--;
    }
    return gy;
  }

  /**
   * Push N garbage rows from bottom with a single hole at `holeCol`.
   * Returns true if any blocks were pushed above total height (overflow).
   */
  addGarbageLines(count: number, holeCol: number): boolean {
    if (count <= 0) return false;
    let overflowed = false;
    for (let y = BOARD_TOTAL_HEIGHT - count; y < BOARD_TOTAL_HEIGHT; y++) {
      if (y < 0) continue;
      const start = y * BOARD_WIDTH;
      for (let x = 0; x < BOARD_WIDTH; x++) {
        if (this.cells[start + x] !== 0) {
          overflowed = true;
          break;
        }
      }
    }

    const shift = Math.min(count, BOARD_TOTAL_HEIGHT);
    if (shift < BOARD_TOTAL_HEIGHT) {
      // Shift existing rows upward safely from top to bottom
      for (let y = BOARD_TOTAL_HEIGHT - 1; y >= shift; y--) {
        const dst = y * BOARD_WIDTH;
        const src = (y - shift) * BOARD_WIDTH;
        for (let x = 0; x < BOARD_WIDTH; x++) {
          this.cells[dst + x] = this.cells[src + x];
        }
      }
    }

    for (let y = 0; y < shift; y++) {
      const start = y * BOARD_WIDTH;
      for (let x = 0; x < BOARD_WIDTH; x++) {
        this.cells[start + x] = x === holeCol ? 0 : 8;
      }
    }

    return overflowed;
  }

  /** Return highest occupied row + 1 (0 if empty) */
  getMaxHeight(): number {
    for (let y = BOARD_TOTAL_HEIGHT - 1; y >= 0; y--) {
      const start = y * BOARD_WIDTH;
      for (let x = 0; x < BOARD_WIDTH; x++) {
        if (this.cells[start + x] !== 0) {
          return y + 1;
        }
      }
    }
    return 0;
  }

  /** Convert to 10-bit per row Uint16Array for ultra-fast AI bitboard sync */
  toBitboard(): Uint16Array {
    const rows = new Uint16Array(BOARD_TOTAL_HEIGHT);
    for (let y = 0; y < BOARD_TOTAL_HEIGHT; y++) {
      let mask = 0;
      const start = y * BOARD_WIDTH;
      for (let x = 0; x < BOARD_WIDTH; x++) {
        if (this.cells[start + x] !== 0) {
          mask |= 1 << x;
        }
      }
      rows[y] = mask;
    }
    return rows;
  }
}
