import { describe, expect, it } from 'vitest';
import { Board } from '../core/board';
import { DEFAULT_RULE_CONFIG, PPT2_HANDLING_PRESET } from '../core/constants';
import { PlayerEngine } from '../core/playerEngine';
import {
  applySnapshotToMirrorPlayer,
  capturePlayerSnapshot,
  decodeBoardInto,
  encodeBoard,
  generateRoomCode,
  normalizeRoomCode,
} from '../net/protocol';

describe('Online P2P Protocol & Board Serialization', () => {
  it('encodes and decodes boards compactly with exact fidelity', () => {
    const src = new Board();
    src.set(0, 0, 1);
    src.set(4, 0, 8);
    src.set(9, 5, 3);
    src.set(2, 19, 5);

    const encoded = encodeBoard(src);
    expect(encoded.length).toBe(200); // 20 rows * 10 cols (rows 20..39 omitted!)

    const dst = new Board();
    decodeBoardInto(encoded, dst);
    expect(dst.get(0, 0)).toBe(1);
    expect(dst.get(4, 0)).toBe(8);
    expect(dst.get(9, 5)).toBe(3);
    expect(dst.get(2, 19)).toBe(5);
    expect(dst.get(5, 5)).toBe(0);
  });

  it('captures and hydrates a remote opponent mirror including NEXT queue and garbage gauge', () => {
    const p1 = new PlayerEngine(0, 1234, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
    p1.reset(1234, 0);
    p1.board.set(3, 0, 7);
    p1.holdPiece = 'T';
    p1.backToBack = true;
    p1.combo = 3;
    p1.receiveGarbage(4);

    const snap = capturePlayerSnapshot(p1);
    const mirror = new PlayerEngine(1, 9999, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
    mirror.reset(9999, 0);

    applySnapshotToMirrorPlayer(mirror, snap);
    expect(mirror.board.get(3, 0)).toBe(7);
    expect(mirror.holdPiece).toBe('T');
    expect(mirror.backToBack).toBe(true);
    expect(mirror.combo).toBe(3);
    expect(mirror.getNextQueue(5)).toEqual(p1.getNextQueue(5));
    expect(mirror.garbageQueue.getTotalPending()).toBe(4);
  });

  it('generates and normalizes clean room codes', () => {
    const code = generateRoomCode(6);
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    expect(normalizeRoomCode(' a7k-3m9 ')).toBe('A7K3M9');
  });
});
