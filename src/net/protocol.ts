import { BOARD_TOTAL_HEIGHT, BOARD_VISIBLE_HEIGHT, BOARD_WIDTH } from '../core/constants';
import type { Board } from '../core/board';
import type { PlayerEngine } from '../core/playerEngine';
import type {
  ActivePiece,
  GameKind,
  PieceType,
  PlayerPhase,
  PlayerStats,
  RotationState,
  RuleConfig,
  SpinKind,
} from '../core/types';
import { PUYO_COLS, PUYO_TOTAL_ROWS } from '../puyo/constants';
import type { PuyoBoard } from '../puyo/puyoBoard';
import type { PuyoEngine } from '../puyo/puyoEngine';
import type {
  ActivePuyoPair,
  PuyoColor,
  PuyoColorPlayable,
  PuyoPair,
  PuyoPhase,
  PuyoRotation,
  PuyoStats,
} from '../puyo/types';

export const NET_PROTOCOL_VERSION = 2;
export const PEER_ID_PREFIX = 'tetris-vs-srs-v1-';

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(length = 6): string {
  let code = '';
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < length; i++) {
    code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return code;
}

export function normalizeRoomCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
}

export function roomCodeToPeerId(code: string): string {
  return `${PEER_ID_PREFIX}${normalizeRoomCode(code)}`;
}

export interface CompactActivePiece {
  type: PieceType;
  x: number;
  y: number;
  rotation: RotationState;
  lockTimer: number;
}

export interface RemotePlayerSnapshot {
  boardStr: string;
  activePiece: CompactActivePiece | null;
  holdPiece: PieceType | null;
  holdUsedThisTurn: boolean;
  nextQueue: PieceType[];
  backToBack: boolean;
  combo: number;
  phase: PlayerPhase;
  countdownTimer: number;
  lineClearRows: number[];
  lineClearProgress: number;
  pendingGarbage: number;
  readyGarbage: number;
  stats: PlayerStats;
}

export interface CompactActivePuyoPair {
  axis: PuyoColorPlayable;
  child: PuyoColorPlayable;
  x: number;
  y: number;
  rotation: PuyoRotation;
}

export interface RemotePuyoSnapshot {
  boardStr: string;
  activePair: CompactActivePuyoPair | null;
  fallingPuyos?: Array<{ x: number; y: number; color: PuyoColor; vy: number }>;
  nextQueue: PuyoPair[];
  phase: PuyoPhase;
  countdownTimer: number;
  popCells: Array<{ x: number; y: number; color: PuyoColor }>;
  popProgress: number;
  pendingGarbage: number;
  readyGarbage: number;
  allClearBonusPending: boolean;
  stats: PuyoStats;
}

export type NetRole = 'host' | 'guest';

export type NetMessage =
  | { type: 'hello'; name: string; gameKind: GameKind; protocolVersion: number }
  | {
      type: 'lobby_sync';
      hostName: string;
      guestName: string;
      hostKind: GameKind;
      guestKind: GameKind;
      rules: RuleConfig;
      hostReady: boolean;
      guestReady: boolean;
    }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'set_game_kind'; gameKind: GameKind }
  | {
      type: 'start_match';
      seed: number;
      rules: RuleConfig;
      hostKind: GameKind;
      guestKind: GameKind;
    }
  | { type: 'start_round'; roundNumber: number; seed: number; wins: [number, number] }
  | { type: 'state'; roundNumber: number; snapshot: RemotePlayerSnapshot }
  | { type: 'puyo_state'; roundNumber: number; snapshot: RemotePuyoSnapshot }
  | {
      type: 'attack';
      roundNumber: number;
      seq: number;
      fromKind: GameKind;
      lines: number;
      callout: string;
      spin: SpinKind;
      isBackToBack: boolean;
      combo: number;
      isPerfectClear: boolean;
      linesCleared: number;
      chainStep?: number;
      puyoPopped?: number;
      originNormX?: number;
      originNormY?: number;
      accentColor?: string;
      confirmed?: boolean;
    }
  | { type: 'confirm_attack'; roundNumber: number }
  | { type: 'topout'; roundNumber: number }
  | {
      type: 'round_result';
      roundNumber: number;
      winner: 'host' | 'guest' | 'draw';
      wins: [number, number];
    }
  | {
      type: 'match_result';
      winner: 'host' | 'guest' | 'draw';
      wins: [number, number];
    }
  | { type: 'rematch_request' }
  | { type: 'ping'; t: number }
  | { type: 'pong'; t: number };

// ===== TETRIS BOARD SERIALIZATION =====
export function encodeBoard(board: Board): string {
  const maxH = Math.min(BOARD_TOTAL_HEIGHT, Math.max(board.getMaxHeight(), 0));
  if (maxH === 0) return '';
  const limitRows = Math.min(BOARD_TOTAL_HEIGHT, Math.max(maxH, BOARD_VISIBLE_HEIGHT + 2));
  let actualRows = limitRows;
  while (actualRows > 0) {
    let nonZero = false;
    const start = (actualRows - 1) * BOARD_WIDTH;
    for (let x = 0; x < BOARD_WIDTH; x++) {
      if (board.cells[start + x] !== 0) {
        nonZero = true;
        break;
      }
    }
    if (nonZero) break;
    actualRows--;
  }
  if (actualRows === 0) return '';

  let out = '';
  const len = actualRows * BOARD_WIDTH;
  for (let i = 0; i < len; i++) {
    out += String(board.cells[i]);
  }
  return out;
}

export function decodeBoardInto(boardStr: string, target: Board): void {
  target.clear();
  const len = Math.min(boardStr.length, target.cells.length);
  for (let i = 0; i < len; i++) {
    const code = boardStr.charCodeAt(i) - 48;
    target.cells[i] = code >= 0 && code <= 8 ? code : 0;
  }
}

export function capturePlayerSnapshot(player: PlayerEngine): RemotePlayerSnapshot {
  const ap = player.activePiece;
  const lc = player.lineClearAnim;
  return {
    boardStr: encodeBoard(player.board),
    activePiece: ap
      ? {
          type: ap.type,
          x: ap.x,
          y: ap.y,
          rotation: ap.rotation,
          lockTimer: ap.lockTimer,
        }
      : null,
    holdPiece: player.holdPiece,
    holdUsedThisTurn: player.holdUsedThisTurn,
    nextQueue: player.getNextQueue(5),
    backToBack: player.backToBack,
    combo: player.combo,
    phase: player.phase,
    countdownTimer: player.countdownTimer,
    lineClearRows: lc ? [...lc.rows] : [],
    lineClearProgress: lc ? 1 - lc.remainingFrames / Math.max(1, lc.totalFrames) : 0,
    pendingGarbage: player.garbageQueue.getTotalPending(),
    readyGarbage: player.garbageQueue.getReadyLines(),
    stats: { ...player.stats },
  };
}

export function applySnapshotToMirrorPlayer(
  mirror: PlayerEngine,
  snap: RemotePlayerSnapshot,
): void {
  decodeBoardInto(snap.boardStr, mirror.board);

  if (snap.activePiece) {
    const p: ActivePiece = {
      type: snap.activePiece.type,
      x: snap.activePiece.x,
      y: snap.activePiece.y,
      rotation: snap.activePiece.rotation,
      lowestY: snap.activePiece.y,
      lockTimer: snap.activePiece.lockTimer,
      lockResets: 0,
      lastActionWasRotation: false,
      lastKickIndex: 0,
    };
    mirror.activePiece = p;
  } else {
    mirror.activePiece = null;
  }

  mirror.holdPiece = snap.holdPiece;
  mirror.holdUsedThisTurn = snap.holdUsedThisTurn;
  mirror.nextQueueOverride = [...snap.nextQueue];
  mirror.backToBack = snap.backToBack;
  mirror.combo = snap.combo;
  mirror.phase = snap.phase;
  mirror.countdownTimer = snap.countdownTimer;
  mirror.stats = { ...snap.stats };

  if (snap.lineClearRows.length > 0) {
    const total = 100;
    const remaining = Math.max(1, Math.round(total * (1 - snap.lineClearProgress)));
    mirror.lineClearAnim = {
      rows: [...snap.lineClearRows],
      totalFrames: total,
      remainingFrames: remaining,
    };
  } else {
    mirror.lineClearAnim = null;
  }

  mirror.garbageQueue.reset();
  if (snap.readyGarbage > 0) {
    mirror.garbageQueue.enqueue(snap.readyGarbage, 0);
  }
  const delayed = Math.max(0, snap.pendingGarbage - snap.readyGarbage);
  if (delayed > 0) {
    mirror.garbageQueue.enqueue(delayed, 30);
  }
}

// ===== PUYO BOARD SERIALIZATION =====
export function encodePuyoBoard(board: PuyoBoard): string {
  const maxH = Math.min(PUYO_TOTAL_ROWS, board.getMaxHeight());
  if (maxH === 0) return '';
  let out = '';
  const len = maxH * PUYO_COLS;
  for (let i = 0; i < len; i++) {
    out += String(board.cells[i]);
  }
  return out;
}

export function decodePuyoBoardInto(boardStr: string, target: PuyoBoard): void {
  target.clear();
  const len = Math.min(boardStr.length, target.cells.length);
  for (let i = 0; i < len; i++) {
    const code = boardStr.charCodeAt(i) - 48;
    target.cells[i] = code >= 0 && code <= 5 ? code : 0;
  }
}

export function capturePuyoSnapshot(puyo: PuyoEngine): RemotePuyoSnapshot {
  const ap = puyo.activePair;
  const pa = puyo.popAnim;
  const airborne = puyo.fallingPuyos
    .filter((f) => !f.landed && f.delayFrames <= 0)
    .map((f) => ({ x: f.x, y: Number(f.y.toFixed(2)), color: f.color, vy: Number(f.vy.toFixed(2)) }));

  return {
    boardStr: encodePuyoBoard(puyo.board),
    activePair: ap
      ? {
          axis: ap.axis,
          child: ap.child,
          x: ap.x,
          y: ap.y,
          rotation: ap.rotation,
        }
      : null,
    fallingPuyos: airborne,
    nextQueue: puyo.getNextQueue(2),
    phase: puyo.phase,
    countdownTimer: puyo.countdownTimer,
    popCells: pa ? pa.cells.map((c) => ({ ...c })) : [],
    popProgress: pa ? 1 - pa.remainingFrames / Math.max(1, pa.totalFrames) : 0,
    pendingGarbage: puyo.getTotalPendingGarbage(),
    readyGarbage: puyo.getConfirmedGarbage(),
    allClearBonusPending: puyo.allClearBonusPending,
    stats: { ...puyo.stats },
  };
}

export function applyPuyoSnapshotToMirror(mirror: PuyoEngine, snap: RemotePuyoSnapshot): void {
  decodePuyoBoardInto(snap.boardStr, mirror.board);

  if (snap.activePair) {
    const p: ActivePuyoPair = {
      axis: snap.activePair.axis,
      child: snap.activePair.child,
      x: snap.activePair.x,
      y: snap.activePair.y,
      rotation: snap.activePair.rotation,
      lockTimer: 0,
      lockResets: 0,
      quickTurnTimer: 0,
      quickTurnDir: 0,
    };
    mirror.activePair = p;
  } else {
    mirror.activePair = null;
  }

  mirror.fallingPuyos = (snap.fallingPuyos ?? []).map((f) => ({
    x: f.x,
    fromY: f.y,
    toY: 0,
    y: f.y,
    vy: f.vy,
    color: f.color,
    delayFrames: 0,
    landed: false,
    bounceFrames: 0,
  }));

  mirror.nextOverride = snap.nextQueue.map((q) => ({ ...q }));
  mirror.phase = snap.phase;
  mirror.countdownTimer = snap.countdownTimer;
  mirror.allClearBonusPending = snap.allClearBonusPending;
  mirror.remotePendingOverride = snap.pendingGarbage;
  mirror.remoteReadyOverride = snap.readyGarbage;
  mirror.stats = { ...snap.stats };

  if (snap.popCells.length > 0) {
    const total = 100;
    const remaining = Math.max(1, Math.round(total * (1 - snap.popProgress)));
    mirror.popAnim = {
      cells: snap.popCells.map((c) => ({ ...c })),
      chainStep: 1,
      totalFrames: total,
      remainingFrames: remaining,
    };
  } else {
    mirror.popAnim = null;
  }
}
