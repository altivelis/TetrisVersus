import { BOARD_TOTAL_HEIGHT, BOARD_VISIBLE_HEIGHT, BOARD_WIDTH } from '../core/constants';
import type { Board } from '../core/board';
import type { PlayerEngine } from '../core/playerEngine';
import type {
  ActivePiece,
  PieceType,
  PlayerPhase,
  PlayerStats,
  RotationState,
  RuleConfig,
  SpinKind,
} from '../core/types';

export const NET_PROTOCOL_VERSION = 1;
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
  /** Compact ASCII digit string ('0'..'8') for rows 0..(rowsCount-1) */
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
  lineClearProgress: number; // 0..1
  pendingGarbage: number;
  readyGarbage: number;
  stats: PlayerStats;
}

export type NetRole = 'host' | 'guest';

export type NetMessage =
  | { type: 'hello'; name: string; protocolVersion: number }
  | {
      type: 'lobby_sync';
      hostName: string;
      guestName: string;
      rules: RuleConfig;
      hostReady: boolean;
      guestReady: boolean;
    }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'start_match'; seed: number; rules: RuleConfig }
  | { type: 'start_round'; roundNumber: number; seed: number; wins: [number, number] }
  | { type: 'state'; roundNumber: number; snapshot: RemotePlayerSnapshot }
  | {
      type: 'attack';
      roundNumber: number;
      seq: number;
      lines: number;
      callout: string;
      spin: SpinKind;
      isBackToBack: boolean;
      combo: number;
      isPerfectClear: boolean;
      linesCleared: number;
    }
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

/**
 * Encode board up to visible+2 rows (or maxHeight if higher) into a tiny digit string (~50..220 bytes).
 */
export function encodeBoard(board: Board): string {
  const maxH = Math.min(BOARD_TOTAL_HEIGHT, Math.max(board.getMaxHeight(), 0));
  if (maxH === 0) return '';
  const limitRows = Math.min(BOARD_TOTAL_HEIGHT, Math.max(maxH, BOARD_VISIBLE_HEIGHT + 2));
  // Trim trailing all-zero rows for minimum payload size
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

/**
 * Hydrate a mirror `PlayerEngine` (used as right-hand remote opponent display) from a network snapshot
 * so `CanvasRenderer` renders the remote opponent with 100% visual fidelity!
 */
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

  // Mirror garbage queue counts for visual gauge
  mirror.garbageQueue.reset();
  if (snap.readyGarbage > 0) {
    mirror.garbageQueue.enqueue(snap.readyGarbage, 0);
  }
  const delayed = Math.max(0, snap.pendingGarbage - snap.readyGarbage);
  if (delayed > 0) {
    mirror.garbageQueue.enqueue(delayed, 30);
  }
}
