import { BOARD_TOTAL_HEIGHT, PIECE_SPAWN_POS } from '../core/constants';
import type { PieceType, RotationState, SpinKind } from '../core/types';
import { bbCollides, bbDetectSpin, bbGhostY, bbMaxHeight, bbTryRotate } from './bitboard';

export type AiAction =
  | 'left'
  | 'right'
  | 'cw'
  | 'ccw'
  | '180'
  | 'hardDrop'
  | { type: 'softDropTo'; y: number };

export interface CandidateMove {
  type: PieceType;
  x: number;
  y: number;
  rotation: RotationState;
  spin: SpinKind;
  lastActionWasRotation: boolean;
  lastKickIndex: number;
  /** Number of soft drop / spin steps (used to slightly prefer fast clean drops when tied) */
  inputCost: number;
  /** Only populated when `buildActions === true` (root ply) */
  actions?: AiAction[];
}

// Coordinate offsets for flat visited index: x in [-2..11] (14), y in [-2..23] (26), rot in [0..3] (4)
const X_OFFSET = 2;
const X_SPAN = 14;
const Y_OFFSET = 2;
const Y_SPAN = 26;
const STATE_STRIDE_Y = X_SPAN * 4;
const STATE_TABLE_SIZE = Y_SPAN * STATE_STRIDE_Y;

// Reusable scratch buffers (zero GC in hot worker loop!)
const visitedTable = new Uint8Array(STATE_TABLE_SIZE);
const parentState = new Int32Array(STATE_TABLE_SIZE);
const parentAction = new Uint8Array(STATE_TABLE_SIZE);
const bfsQueue = new Int32Array(STATE_TABLE_SIZE);
const bfsDist = new Uint16Array(STATE_TABLE_SIZE);

const ACTION_CODE_NONE = 0;
const ACTION_CODE_LEFT = 1;
const ACTION_CODE_RIGHT = 2;
const ACTION_CODE_CW = 3;
const ACTION_CODE_CCW = 4;
const ACTION_CODE_180 = 5;
const ACTION_CODE_SD = 6;

const CODE_TO_SIMPLE_ACTION: Record<number, 'left' | 'right' | 'cw' | 'ccw' | '180'> = {
  [ACTION_CODE_LEFT]: 'left',
  [ACTION_CODE_RIGHT]: 'right',
  [ACTION_CODE_CW]: 'cw',
  [ACTION_CODE_CCW]: 'ccw',
  [ACTION_CODE_180]: '180',
};

function encodeState(x: number, y: number, rot: RotationState): number {
  return (y + Y_OFFSET) * STATE_STRIDE_Y + (x + X_OFFSET) * 4 + rot;
}

/**
 * Fast Hard-Drop-Only move generator (~0.015ms).
 * Used for beginner levels and deep non-T beam plies.
 */
export function generateHardDropMoves(
  rows: Uint16Array,
  type: PieceType,
  buildActions: boolean,
): CandidateMove[] {
  const [sx, rawSy] = PIECE_SPAWN_POS[type];
  if (bbCollides(rows, type, sx, rawSy, 0)) return [];
  const sy = !bbCollides(rows, type, sx, rawSy - 1, 0) ? rawSy - 1 : rawSy;

  const moves: CandidateMove[] = [];
  const maxRot = type === 'O' ? 1 : type === 'I' || type === 'S' || type === 'Z' ? 2 : 4;

  for (let r = 0; r < maxRot; r++) {
    const rot = r as RotationState;
    let rx = sx;
    let ry = sy;
    const initActions: AiAction[] = [];

    if (rot === 1) {
      const res = bbTryRotate(rows, type, sx, sy, 0, 1);
      if (!res.ok) continue;
      rx = res.x;
      ry = res.y;
      if (buildActions) initActions.push('cw');
    } else if (rot === 3) {
      const res = bbTryRotate(rows, type, sx, sy, 0, 3);
      if (!res.ok) continue;
      rx = res.x;
      ry = res.y;
      if (buildActions) initActions.push('ccw');
    } else if (rot === 2) {
      const r1 = bbTryRotate(rows, type, sx, sy, 0, 1);
      if (!r1.ok) continue;
      const r2 = bbTryRotate(rows, type, r1.x, r1.y, 1, 1);
      if (!r2.ok) continue;
      rx = r2.x;
      ry = r2.y;
      if (buildActions) initActions.push('cw', 'cw');
    }

    // Slide left from rx
    for (let dx = 0; dx >= -7; dx--) {
      const tx = rx + dx;
      if (dx < 0 && bbCollides(rows, type, tx, ry, rot)) break;
      const gy = bbGhostY(rows, type, tx, ry, rot);
      const actions = buildActions
        ? [...initActions, ...Array<AiAction>(-dx).fill('left'), 'hardDrop' as AiAction]
        : undefined;
      moves.push({
        type,
        x: tx,
        y: gy,
        rotation: rot,
        spin: 'none',
        lastActionWasRotation: false,
        lastKickIndex: 0,
        inputCost: Math.abs(dx) + (rot === 2 ? 2 : rot === 0 ? 0 : 1),
        actions,
      });
    }

    // Slide right from rx + 1
    for (let dx = 1; dx <= 7; dx++) {
      const tx = rx + dx;
      if (bbCollides(rows, type, tx, ry, rot)) break;
      const gy = bbGhostY(rows, type, tx, ry, rot);
      const actions = buildActions
        ? [...initActions, ...Array<AiAction>(dx).fill('right'), 'hardDrop' as AiAction]
        : undefined;
      moves.push({
        type,
        x: tx,
        y: gy,
        rotation: rot,
        spin: 'none',
        lastActionWasRotation: false,
        lastKickIndex: 0,
        inputCost: dx + (rot === 2 ? 2 : rot === 0 ? 0 : 1),
        actions,
      });
    }
  }

  return moves;
}

/**
 * Full SRS-complete Pathfinder using bounded BFS over (x, y, rotation).
 * Discovers ALL legal placements including TSD, TST (Test 4 kick), Fin, Neo, STSD,
 * and S/Z/J/L/I overhang tucks, plus exact step-by-step action sequences!
 */
export function generateSrsMoves(
  rows: Uint16Array,
  type: PieceType,
  allow180: boolean,
  buildActions: boolean,
): CandidateMove[] {
  const [sx, rawSy] = PIECE_SPAWN_POS[type];
  if (bbCollides(rows, type, sx, rawSy, 0)) return [];
  const sy = !bbCollides(rows, type, sx, rawSy - 1, 0) ? rawSy - 1 : rawSy;

  if (type === 'O') {
    return generateHardDropMoves(rows, type, buildActions);
  }

  const maxH = bbMaxHeight(rows);
  // Safe sky ceiling where piece can freely navigate before entering detailed BFS near stack
  const bfsCeiling = Math.min(sy, Math.max(4, maxH + 3));

  visitedTable.fill(0);
  let qHead = 0;
  let qTail = 0;

  // Record best grounded placements keyed by (x, y, rot, spinRank) so we prefer spin=true if reachable by rotation!
  const bestByLanding = new Map<number, CandidateMove>();

  // Step 1: Fast top-level reachability at spawn -> drop straight down to bfsCeiling (or ghostY)
  // This avoids exploring ~12 empty sky rows while keeping exact action paths!
  const startIdx = encodeState(sx, sy, 0);
  visitedTable[startIdx] = 1;
  parentState[startIdx] = -1;
  parentAction[startIdx] = ACTION_CODE_NONE;
  bfsDist[startIdx] = 0;

  // Seed BFS with every rotation & horizontal slide at spawn height, AND their dropped positions at bfsCeiling / ghostY
  const seedRotations: Array<{ rot: RotationState; initActs: number[] }> = [
    { rot: 0, initActs: [] },
    { rot: 1, initActs: [ACTION_CODE_CW] },
    { rot: 3, initActs: [ACTION_CODE_CCW] },
    { rot: 2, initActs: allow180 ? [ACTION_CODE_180] : [ACTION_CODE_CW, ACTION_CODE_CW] },
  ];

  // Store root seed action prefixes for reconstructing exact actions from any seeded state
  const seedPrefixes = new Map<number, AiAction[]>();

  const trySeed = (
    tx: number,
    ty: number,
    rot: RotationState,
    prefix: AiAction[],
    cost: number,
  ) => {
    if (tx < -X_OFFSET || tx >= X_SPAN - X_OFFSET || ty < -Y_OFFSET || ty >= Y_SPAN - Y_OFFSET) {
      return;
    }
    const idx = encodeState(tx, ty, rot);
    if (visitedTable[idx]) return;
    visitedTable[idx] = 1;
    parentState[idx] = -1;
    parentAction[idx] = ACTION_CODE_NONE;
    bfsDist[idx] = cost;
    if (buildActions) seedPrefixes.set(idx, prefix);
    bfsQueue[qTail++] = idx;
  };

  for (const sr of seedRotations) {
    let rx = sx;
    let ry = sy;
    let ok = true;
    if (sr.rot === 1) {
      const r = bbTryRotate(rows, type, sx, sy, 0, 1);
      ok = r.ok;
      rx = r.x;
      ry = r.y;
    } else if (sr.rot === 3) {
      const r = bbTryRotate(rows, type, sx, sy, 0, 3);
      ok = r.ok;
      rx = r.x;
      ry = r.y;
    } else if (sr.rot === 2) {
      if (allow180) {
        const r = bbTryRotate(rows, type, sx, sy, 0, 2);
        ok = r.ok;
        rx = r.x;
        ry = r.y;
      } else {
        const r1 = bbTryRotate(rows, type, sx, sy, 0, 1);
        if (!r1.ok) {
          ok = false;
        } else {
          const r2 = bbTryRotate(rows, type, r1.x, r1.y, 1, 1);
          ok = r2.ok;
          rx = r2.x;
          ry = r2.y;
        }
      }
    }
    if (!ok) continue;

    const rotActs: AiAction[] = buildActions ? sr.initActs.map((c) => CODE_TO_SIMPLE_ACTION[c]) : [];

    // Slide left & right at ry
    const slideDirs = [0, -1, 1] as const;
    for (const dir of slideDirs) {
      const startStep = dir === 0 ? 0 : 1;
      const maxStep = dir === 0 ? 0 : 7;
      for (let step = startStep; step <= maxStep; step++) {
        const tx = rx + dir * step;
        if (step > 0 && bbCollides(rows, type, tx, ry, sr.rot)) break;

        const gy = bbGhostY(rows, type, tx, ry, sr.rot);
        const shiftCost = step + sr.initActs.length;

        // Record direct hard-drop landing (zero soft drop cost!)
        const landingKey = (tx + 2) * 128 + (gy + 2) * 4 + sr.rot;
        if (!bestByLanding.has(landingKey)) {
          let acts: AiAction[] | undefined;
          if (buildActions) {
            acts = [...rotActs];
            for (let k = 0; k < step; k++) acts.push(dir < 0 ? 'left' : 'right');
            acts.push('hardDrop');
          }
          bestByLanding.set(landingKey, {
            type,
            x: tx,
            y: gy,
            rotation: sr.rot,
            spin: 'none',
            lastActionWasRotation: false,
            lastKickIndex: 0,
            inputCost: shiftCost,
            actions: acts,
          });
        }

        // Seed BFS at drop height right above stack (min(ry, max(gy, bfsCeiling)))
        // AND at gy itself so BFS can immediately try surface-level wall kicks / overhangs!
        const dropToEntryY = Math.max(gy, Math.min(ry, bfsCeiling));
        const sdStepsEntry = Math.max(0, ry - dropToEntryY);
        if (buildActions) {
          const pEntry: AiAction[] = [...rotActs];
          for (let k = 0; k < step; k++) pEntry.push(dir < 0 ? 'left' : 'right');
          if (sdStepsEntry > 0) pEntry.push({ type: 'softDropTo', y: dropToEntryY });
          trySeed(tx, dropToEntryY, sr.rot, pEntry, shiftCost + sdStepsEntry);
        } else {
          trySeed(tx, dropToEntryY, sr.rot, [], shiftCost + sdStepsEntry);
        }

        if (gy < dropToEntryY) {
          const sdStepsGy = ry - gy;
          if (buildActions) {
            const pGy: AiAction[] = [...rotActs];
            for (let k = 0; k < step; k++) pGy.push(dir < 0 ? 'left' : 'right');
            if (sdStepsGy > 0) pGy.push({ type: 'softDropTo', y: gy });
            trySeed(tx, gy, sr.rot, pGy, shiftCost + sdStepsGy);
          } else {
            trySeed(tx, gy, sr.rot, [], shiftCost + sdStepsGy);
          }
        }
      }
    }
  }

  const reconstructActions = (endIdx: number): AiAction[] => {
    const rev: AiAction[] = [];
    let cur = endIdx;
    while (parentState[cur] !== -1) {
      const code = parentAction[cur];
      if (code === ACTION_CODE_SD) {
        const curY = Math.floor((cur >> 2) / X_SPAN) - Y_OFFSET;
        rev.push({ type: 'softDropTo', y: curY });
      } else {
        rev.push(CODE_TO_SIMPLE_ACTION[code]);
      }
      cur = parentState[cur];
    }
    rev.reverse();
    const prefix = seedPrefixes.get(cur) ?? [];
    const combined = [...prefix, ...rev];
    // Merge adjacent softDropTo steps into a single exact target Y
    const merged: AiAction[] = [];
    for (let i = 0; i < combined.length; i++) {
      const a = combined[i];
      const prev = merged[merged.length - 1];
      if (
        typeof a === 'object' &&
        prev &&
        typeof prev === 'object' &&
        a.type === 'softDropTo' &&
        prev.type === 'softDropTo'
      ) {
        prev.y = Math.min(prev.y, a.y);
      } else {
        merged.push(typeof a === 'object' ? { ...a } : a);
      }
    }
    merged.push('hardDrop');
    return merged;
  };

  // Step 2: Bounded BFS near the stack surface to discover every possible SRS tuck & spin!
  while (qHead < qTail) {
    const curIdx = bfsQueue[qHead++];
    const dist = bfsDist[curIdx];
    // Decode curIdx
    const rot = (curIdx & 3) as RotationState;
    const rem = curIdx >> 2;
    const x = (rem % X_SPAN) - X_OFFSET;
    const y = Math.floor(rem / X_SPAN) - Y_OFFSET;

    // Limit BFS depth to keep worst-case latency ultra low
    if (dist > 34) continue;

    // 2a. Try Left / Right / SoftDrop
    const neighbors: Array<[number, number, number]> = [
      [x - 1, y, ACTION_CODE_LEFT],
      [x + 1, y, ACTION_CODE_RIGHT],
      [x, y - 1, ACTION_CODE_SD],
    ];
    for (let i = 0; i < 3; i++) {
      const nx = neighbors[i][0];
      const ny = neighbors[i][1];
      const actCode = neighbors[i][2];
      if (nx < -X_OFFSET || nx >= X_SPAN - X_OFFSET || ny < -Y_OFFSET || ny > bfsCeiling + 2) {
        continue;
      }
      if (bbCollides(rows, type, nx, ny, rot)) continue;
      const nIdx = encodeState(nx, ny, rot);
      if (!visitedTable[nIdx]) {
        visitedTable[nIdx] = 1;
        parentState[nIdx] = curIdx;
        parentAction[nIdx] = actCode;
        bfsDist[nIdx] = dist + 1;
        bfsQueue[qTail++] = nIdx;
      }
    }

    // 2b. Try SRS Rotations (CW, CCW, optional 180)
    const deltas: Array<[1 | 2 | 3, number]> = allow180
      ? [
          [1, ACTION_CODE_CW],
          [3, ACTION_CODE_CCW],
          [2, ACTION_CODE_180],
        ]
      : [
          [1, ACTION_CODE_CW],
          [3, ACTION_CODE_CCW],
        ];

    for (let i = 0; i < deltas.length; i++) {
      const [delta, actCode] = deltas[i];
      const r = bbTryRotate(rows, type, x, y, rot, delta);
      if (!r.ok) continue;
      if (
        r.x < -X_OFFSET ||
        r.x >= X_SPAN - X_OFFSET ||
        r.y < -Y_OFFSET ||
        r.y >= BOARD_TOTAL_HEIGHT ||
        r.y > bfsCeiling + 3
      ) {
        continue;
      }

      const nIdx = encodeState(r.x, r.y, r.rot);
      if (!visitedTable[nIdx]) {
        visitedTable[nIdx] = 1;
        parentState[nIdx] = curIdx;
        parentAction[nIdx] = actCode;
        bfsDist[nIdx] = dist + 1;
        bfsQueue[qTail++] = nIdx;
      }

      // Check if this rotated state is immediately grounded -> potential SPIN placement!
      if (bbCollides(rows, type, r.x, r.y - 1, r.rot)) {
        const spin = bbDetectSpin(rows, type, r.x, r.y, r.rot, true, r.kickIndex);
        const landingKey = (r.x + 2) * 128 + (r.y + 2) * 4 + r.rot;
        const existing = bestByLanding.get(landingKey);
        const spinRank = spin === 'tspin' ? 3 : spin === 'tspin-mini' ? 2 : spin === 'allspin' ? 1 : 0;
        const existingRank = !existing
          ? -1
          : existing.spin === 'tspin'
            ? 3
            : existing.spin === 'tspin-mini'
              ? 2
              : existing.spin === 'allspin'
                ? 1
                : 0;

        if (!existing || spinRank > existingRank || (spinRank === existingRank && dist + 1 < existing.inputCost)) {
          let acts: AiAction[] | undefined;
          if (buildActions) {
            const baseActs = reconstructActions(curIdx);
            baseActs.pop(); // remove hardDrop
            baseActs.push(CODE_TO_SIMPLE_ACTION[actCode], 'hardDrop');
            acts = baseActs;
          }
          bestByLanding.set(landingKey, {
            type,
            x: r.x,
            y: r.y,
            rotation: r.rot,
            spin,
            lastActionWasRotation: true,
            lastKickIndex: r.kickIndex,
            inputCost: dist + 1,
            actions: acts,
          });
        }
      }
    }

    // If current state is grounded via shift/softDrop, record it if not yet recorded
    if (bbCollides(rows, type, x, y - 1, rot)) {
      const landingKey = (x + 2) * 128 + (y + 2) * 4 + rot;
      if (!bestByLanding.has(landingKey)) {
        bestByLanding.set(landingKey, {
          type,
          x,
          y,
          rotation: rot,
          spin: 'none',
          lastActionWasRotation: false,
          lastKickIndex: 0,
          inputCost: dist,
          actions: buildActions ? reconstructActions(curIdx) : undefined,
        });
      }
    }
  }

  return Array.from(bestByLanding.values());
}
