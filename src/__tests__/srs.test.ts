import { describe, expect, it } from 'vitest';
import { Board } from '../core/board';
import { detectSpin, tryRotate } from '../core/srs';
import type { ActivePiece, PieceType, RotationState } from '../core/types';

function makePiece(
  type: PieceType,
  x: number,
  y: number,
  rotation: RotationState,
): ActivePiece {
  return {
    type,
    x,
    y,
    rotation,
    lowestY: y,
    lockTimer: 0,
    lockResets: 0,
    lastActionWasRotation: false,
    lastKickIndex: 0,
  };
}

function loadRows(board: Board, rowsTopToBottom: string[]): void {
  board.clear();
  const h = rowsTopToBottom.length;
  for (let i = 0; i < h; i++) {
    const y = h - 1 - i;
    const line = rowsTopToBottom[i];
    for (let x = 0; x < 10; x++) {
      if (line[x] && line[x] !== '.') {
        board.set(x, y, 8);
      }
    }
  }
}

describe('SRS Rotation & All-Piece Spins', () => {
  it('performs official T-Spin Double (TSD) under overhang and detects Full T-Spin', () => {
    const board = new Board();
    // Classic TSD pocket at columns 3..5, rows 0..2
    loadRows(board, [
      'XXX..XXXXX', // y=2: overhang at x=2, open at x=3,4
      'XXX...XXXX', // y=1: open at x=3,4,5
      'XXXX.XXXXX', // y=0: open at x=4 (bottom tip of T)
    ]);

    // T enters in state 3 (West: cells (1,2),(0,1),(1,1),(1,0)) at x=3, y=1 -> cells (4,3),(3,2),(4,2),(4,1)?
    // Actually enter in state 0 at x=3, y=1: cells (4,3), (3,2), (4,2), (5,2) -> collides at (5,2).
    // Enter in state 3 (L) at x=3, y=1 -> cells (4,3),(3,2),(4,2),(4,1): fits cleanly!
    const t = makePiece('T', 3, 1, 3);
    expect(board.collides('T', t.x, t.y, t.rotation)).toBe(false);

    // Rotate CCW (3 -> 2): T-Spin Double tuck!
    // Kick 3>2: Test 0 (0,0) -> cells (3,2),(4,2),(5,2),(4,1) collides at (5,2)
    // Test 1 (-1,0) collides
    // Test 2 (-1,-1) -> cells (2,1),(3,1),(4,1),(3,0) collides
    // Test 3 (0,2) -> wait: let's test CW 1 -> 2 from right overhang, or 3 -> 2 with standard TSD overhang!
    // Let's set up standard TSD where T comes from state 1 (East) at x=3, y=1 and rotates CW (1->2) or CCW from state 0!
    loadRows(board, [
      'XXXXX..XXX', // y=2: overhang at x=4, open at x=5,6
      'XXXX...XXX', // y=1: open at x=4,5,6
      'XXXXX.XXXX', // y=0: T-tip at x=5
    ]);
    // T in state 1 (East: (1,2),(1,1),(2,1),(1,0)) at x=4, y=1 -> cells (5,3),(5,2),(6,2),(5,1) -> clear!
    const t2 = makePiece('T', 4, 1, 1);
    expect(board.collides('T', t2.x, t2.y, t2.rotation)).toBe(false);

    // Rotate CW (1 -> 2): kicks for 1>2 are (0,0),(+1,0),(+1,-1),(0,+2),(+1,+2)
    // Wait: at (4,0) state 2 has cells (4,1),(5,1),(6,1),(5,0) which is at (4,0), i.e. dy=-1!
    // Let's check: from (3,1) state 1 -> kick (+1,-1) lands at (4,0)!
    // Put T in state 1 at x=3, y=1? No, (4,2) is occupied. Put T in state 0 at x=4, y=1? No, (4,2) occupied.
    // Standard TSD tuck: T in state 0 at x=5, y=1 -> cells (6,3),(5,2),(6,2),(7,2) collides at (7,2).
    // Open x=5,6,7 at y=2:
    loadRows(board, [
      'XXXXX..XXX', // y=2: overhang at x=4, open at x=5,6, wall at x=7
      'XXXX...XXX', // y=1: open at x=4,5,6
      'XXXXX.XXXX', // y=0: open at x=5
    ]);
    // From (5,1) state 3 (cells (6,3),(5,2),(6,2),(6,1)) -> rotate CCW (3 -> 2):
    // Test 0 (5,1,2) hits (7,2); Test 1 (4,1,2) hits (4,2); Test 2 (-1,-1) => (4,0,2) fits cleanly!
    const t3 = makePiece('T', 5, 1, 3);
    expect(board.collides('T', t3.x, t3.y, t3.rotation)).toBe(false);
    const res = tryRotate(board, t3, 3); // CCW: 3 -> 2
    expect(res.success).toBe(true);
    expect(res.x).toBe(4);
    expect(res.y).toBe(0);
    expect(res.rotation).toBe(2);
    expect(res.kickIndex).toBe(2); // (-1, -1) kick!

    const spun: ActivePiece = {
      ...t3,
      x: res.x,
      y: res.y,
      rotation: res.rotation,
      lastActionWasRotation: true,
      lastKickIndex: res.kickIndex,
    };
    expect(detectSpin(board, spun)).toBe('tspin');
  });

  it('performs official T-Spin Triple (TST) via SRS Test 4 kick and upgrades to Full T-Spin', () => {
    const board = new Board();
    // Classic TST chimney (left-facing T in state 3 at x=3, y=0):
    // Cells of T(3, 0, state 3): (4,2), (3,1), (4,1), (4,0)
    // So y=2 has x=4 open, y=1 has x=3,4 open, y=0 has x=4 open.
    // T starts in state 0 at x=2, y=2 -> cells (3,4),(2,3),(3,3),(4,3)
    // Wait: kick 0>3 Test 4 is (+1, -2): (2, 2) + (+1, -2) = (3, 0) in state 3!
    // Make Tests 0,1,2,3 fail at (2,2), (3,2), (3,3), (2,0) so Test 4 (+1,-2) triggers!
    loadRows(board, [
      '.....XXXXX', // y=4: overhang at x=5..9 (blocks Test 2 at (3,3) -> (4,5) ok, wait block (4,4)?)
      '.....XXXXX', // y=3: x=5 occupied blocks Test 1 (3,2)->(4,4) no, T state 3 at (3,2) is (4,4),(3,3),(4,3),(4,2)
      'XX..X.XXXX', // y=2: x=0,1,4,6,7,8,9? Wait: (4,2) must be OPEN for final T(3,0,3)!
      'XXX..XXXXX', // y=1: open x=3,4
      'XXXX.XXXXX', // y=0: open x=4
    ]);
    // Let's craft exact TST overhang:
    // Start: T in state 0 at x=2, y=2 -> cells (3,4), (2,3), (3,3), (4,3) must be EMPTY.
    // Final: T in state 3 at x=3, y=0 -> cells (4,2), (3,1), (4,1), (4,0) must be EMPTY.
    // Block Test 0 (2,2,3): needs (3,4),(2,3),(3,3),(3,2) -> fill (3,2)!
    // Block Test 1 (3,2,3): needs (4,4),(3,3),(4,3),(4,2) -> fill (4,4)!
    // Block Test 2 (3,3,3): needs (4,5),(3,4),(4,4),(4,3) -> already blocked by (4,4)!
    // Block Test 3 (2,0,3): needs (3,2),(2,1),(3,1),(3,0) -> already blocked by (3,2) and (2,1),(3,0)!
    // Test 4 (3,0,3): (4,2),(3,1),(4,1),(4,0) -> ALL EMPTY!
    loadRows(board, [
      '....X.....', // y=4: overhang block at x=4 (blocks Test 1 & Test 2!)
      '..........', // y=3: open for T spawn approach (2,3),(3,3),(4,3)
      'XXXX.XXXXX', // y=2: (3,2) filled (blocks Test 0 & Test 3), (4,2) open!
      'XXX..XXXXX', // y=1: (3,1),(4,1) open
      'XXXX.XXXXX', // y=0: (4,0) open
    ]);

    const t = makePiece('T', 2, 2, 0);
    expect(board.collides('T', t.x, t.y, t.rotation)).toBe(false);

    const res = tryRotate(board, t, 3); // CCW: 0 -> 3
    expect(res.success).toBe(true);
    expect(res.kickIndex).toBe(4); // SRS 5th test (+1, -2)!
    expect(res.x).toBe(3);
    expect(res.y).toBe(0);
    expect(res.rotation).toBe(3);

    // Notice for T at (3,0,3), corners are:
    // NW=(3,2)[occ], NE=(5,2)[occ], SE=(5,0)[occ], SW=(3,0)[occ] -> 4 corners.
    // Now test a Fin T-Spin where only 1 front corner is occupied, verifying kickIndex 4 upgrade!
    board.set(3, 0, 0); // Clear SW front corner -> only NW front corner occupied (1 front corner, 3 total)
    const finPiece: ActivePiece = {
      ...t,
      x: res.x,
      y: res.y,
      rotation: res.rotation,
      lastActionWasRotation: true,
      lastKickIndex: res.kickIndex,
    };
    expect(detectSpin(board, finPiece)).toBe('tspin'); // Upgraded from Mini to Full via Test 4!
  });

  it('distinguishes T-Spin Mini when only 1 front corner is filled and kickIndex !== 4', () => {
    const board = new Board();
    // T in state 1 (East) at x=0, y=0 against left wall (x=0 is occupied? No, x=0 is inside board, left of x=0 is wall).
    // Put T at x=1, y=0 in state 1 (pointing Right: front corners NE=(3,2), SE=(3,0); back corners NW=(1,2), SW=(1,0)).
    // Fill NW=(1,2), SW=(1,0), SE=(3,0) -> 3 corners filled, only 1 front corner (SE)!
    board.set(1, 2, 8);
    board.set(1, 0, 8);
    board.set(3, 0, 8);

    const t: ActivePiece = {
      ...makePiece('T', 1, 0, 1),
      lastActionWasRotation: true,
      lastKickIndex: 1,
    };
    expect(detectSpin(board, t)).toBe('tspin-mini');

    // Moving after rotation cancels T-Spin
    const movedT: ActivePiece = { ...t, lastActionWasRotation: false };
    expect(detectSpin(board, movedT)).toBe('none');
  });

  it('performs official I-piece SRS wall & floor kicks (I-Spin)', () => {
    const board = new Board();
    // Flat I on floor (state 0 at x=3, y=-2 -> cells (3,0),(4,0),(5,0),(6,0))
    const iFloor = makePiece('I', 3, -2, 0);
    expect(board.collides('I', iFloor.x, iFloor.y, 0)).toBe(false);
    const resCW = tryRotate(board, iFloor, 1); // 0 -> 1, Test 4 (+1, +2)
    expect(resCW.success).toBe(true);
    expect(resCW.x).toBe(4);
    expect(resCW.y).toBe(0);
    expect(resCW.kickIndex).toBe(4);

    // Vertical I against left wall (state 1 at x=-2, y=0 -> col 0) rotates 1 -> 0 via Test 1 (+2, 0)
    const iLeftWall = makePiece('I', -2, 0, 1);
    expect(board.collides('I', iLeftWall.x, iLeftWall.y, 1)).toBe(false);
    const resWall = tryRotate(board, iLeftWall, 3); // CCW: 1 -> 0
    expect(resWall.success).toBe(true);
    expect(resWall.x).toBe(0);
    expect(resWall.y).toBe(0);
    expect(resWall.kickIndex).toBe(1);
  });

  it('performs official S-Spin / Z-Spin overhang tuck via SRS kicks', () => {
    const board = new Board();
    // S-Spin vertical tuck using SRS 0->1 Test 4 (-1, -2) or Test 3 (0, -2)
    // S state 1 cells: (1,2),(1,1),(2,1),(2,0)
    // Place S in state 0 at x=4, y=2 -> cells (5,4),(6,4),(4,3),(5,3)
    // Target S in state 1 at x=4, y=0 -> cells (5,2),(5,1),(6,1),(6,0) (kick 0>1 Test 3: (0,-2))
    loadRows(board, [
      '..........', // y=4
      '..........', // y=3
      'XXXXX.XXXX', // y=2: x=0..4 & 6..9 filled, x=5 open!
      'XXXXX..XXX', // y=1: x=5,6 open
      'XXXXXX.XXX', // y=0: x=6 open
    ]);
    // Block Test 1 (3,2,1) and Test 2 (3,3,1)
    board.set(4, 4, 8);
    board.set(4, 5, 8);

    const s = makePiece('S', 4, 2, 0);
    expect(board.collides('S', s.x, s.y, 0)).toBe(false);

    const res = tryRotate(board, s, 1); // CW 0 -> 1
    expect(res.success).toBe(true);
    expect(res.x).toBe(4);
    expect(res.y).toBe(0);
    expect(res.kickIndex).toBe(3); // (0, -2) SRS kick!

    const spunS: ActivePiece = {
      ...s,
      x: res.x,
      y: res.y,
      rotation: res.rotation,
      lastActionWasRotation: true,
      lastKickIndex: res.kickIndex,
    };
    expect(detectSpin(board, spunS)).toBe('allspin');
  });

  it('performs official J-Spin / L-Spin tuck via SRS kicks', () => {
    const board = new Board();
    // L-Spin tuck: L in state 0 at x=3, y=2 -> cells (5,4),(3,3),(4,3),(5,3)
    // Target L in state 3 at x=4, y=0 (0>3 kick Test 4: (+1, -2)) -> cells (4,2),(5,2),(5,1),(5,0)
    loadRows(board, [
      '....X.....', // y=5: (4,5) blocks Test 2 (4,3,3)
      '....X.....', // y=4: (4,4) blocks Test 0 (3,2,3) & Test 1 (4,2,3)
      '..........', // y=3
      'XXXX..XXXX', // y=2: (3,2) blocks Test 3 (3,0,3); (4,2),(5,2) open
      'XXXXX.XXXX', // y=1: (5,1) open
      'XXXXX.XXXX', // y=0: (5,0) open
    ]);

    const l = makePiece('L', 3, 2, 0);
    expect(board.collides('L', l.x, l.y, 0)).toBe(false);

    const res = tryRotate(board, l, 3); // CCW 0 -> 3
    expect(res.success).toBe(true);
    expect(res.x).toBe(4);
    expect(res.y).toBe(0);
    expect(res.kickIndex).toBe(4); // (+1, -2) SRS kick!
  });
});
