import {
  I_KICKS,
  I_KICKS_180,
  JLSTZ_KICKS,
  JLSTZ_KICKS_180,
  T_CORNERS,
  T_FRONT_CORNERS,
} from './constants';
import type { Board } from './board';
import type { ActivePiece, PieceType, RotationState, SpinKind } from './types';

export type RotationDelta = 1 | 2 | 3; // 1 = CW (+90), 2 = 180, 3 = CCW (-90)

export interface RotationResult {
  success: boolean;
  x: number;
  y: number;
  rotation: RotationState;
  kickIndex: number;
}

export function getKickTable(
  type: PieceType,
  from: RotationState,
  to: RotationState,
): readonly (readonly [number, number])[] {
  if (type === 'O') {
    return [[0, 0]];
  }
  const key = `${from}>${to}`;
  const is180 = ((to - from + 4) % 4) === 2;
  if (is180) {
    return type === 'I' ? (I_KICKS_180[key] ?? [[0, 0]]) : (JLSTZ_KICKS_180[key] ?? [[0, 0]]);
  }
  return type === 'I' ? (I_KICKS[key] ?? [[0, 0]]) : (JLSTZ_KICKS[key] ?? [[0, 0]]);
}

/**
 * Attempt SRS rotation on the given board, testing all official wall kick offsets in order.
 */
export function tryRotate(
  board: Board,
  piece: ActivePiece,
  delta: RotationDelta,
): RotationResult {
  const from = piece.rotation;
  const to = ((from + delta) % 4) as RotationState;
  const kicks = getKickTable(piece.type, from, to);

  for (let i = 0; i < kicks.length; i++) {
    const nx = piece.x + kicks[i][0];
    const ny = piece.y + kicks[i][1];
    if (!board.collides(piece.type, nx, ny, to)) {
      return {
        success: true,
        x: nx,
        y: ny,
        rotation: to,
        kickIndex: i,
      };
    }
  }

  return {
    success: false,
    x: piece.x,
    y: piece.y,
    rotation: from,
    kickIndex: -1,
  };
}

/**
 * Check if a non-T piece is completely immobile (cannot shift U/D/L/R) on the board before locking.
 * Used for detecting S/Z/J/L/I spins (optional All-Spin rule / spin feedback).
 */
export function isPieceImmobile(board: Board, piece: ActivePiece): boolean {
  return (
    board.collides(piece.type, piece.x - 1, piece.y, piece.rotation) &&
    board.collides(piece.type, piece.x + 1, piece.y, piece.rotation) &&
    board.collides(piece.type, piece.x, piece.y - 1, piece.rotation) &&
    board.collides(piece.type, piece.x, piece.y + 1, piece.rotation)
  );
}

/**
 * Evaluate official Tetris Guideline / PPT2 T-Spin & optional All-Spin right BEFORE locking the piece.
 * Must be called before `board.lockPiece(piece)`!
 */
export function detectSpin(board: Board, piece: ActivePiece): SpinKind {
  if (!piece.lastActionWasRotation) {
    return 'none';
  }

  if (piece.type === 'T') {
    let filledCorners = 0;
    const cornerOccupied: boolean[] = [false, false, false, false];
    for (let i = 0; i < 4; i++) {
      const cx = piece.x + T_CORNERS[i][0];
      const cy = piece.y + T_CORNERS[i][1];
      const occ = board.isOccupied(cx, cy);
      cornerOccupied[i] = occ;
      if (occ) filledCorners++;
    }

    if (filledCorners < 3) {
      return 'none';
    }

    const [frontA, frontB] = T_FRONT_CORNERS[piece.rotation];
    const frontFilled = (cornerOccupied[frontA] ? 1 : 0) + (cornerOccupied[frontB] ? 1 : 0);

    // Guideline / PPT2 rule:
    // Full T-Spin if BOTH front corners are occupied, OR if kick index 4 (SRS 5th test: TST / Fin kick) was used.
    if (frontFilled === 2 || piece.lastKickIndex === 4) {
      return 'tspin';
    }
    return 'tspin-mini';
  }

  // Non-T pieces (S, Z, J, L, I): check immobile spin
  if (piece.type !== 'O' && isPieceImmobile(board, piece)) {
    return 'allspin';
  }

  return 'none';
}
