import { describe, expect, it } from 'vitest';
import { SeededRNG } from '../core/bag';
import { DEFAULT_RULE_CONFIG, getComboAttack, PPT2_HANDLING_PRESET } from '../core/constants';
import { calculateAttack, GarbageQueue } from '../core/garbage';
import { PlayerEngine } from '../core/playerEngine';
import { createEmptyInput } from '../core/types';

describe('PPT2 Attack Table, REN, and Garbage Queue', () => {
  it('matches PPT2 Tetris vs Tetris attack values', () => {
    const r = DEFAULT_RULE_CONFIG;

    expect(calculateAttack('I', 1, 'none', false, 0, false, 0, r).totalAttack).toBe(0);
    expect(calculateAttack('I', 2, 'none', false, 0, false, 0, r).totalAttack).toBe(1);
    expect(calculateAttack('I', 3, 'none', false, 0, false, 0, r).totalAttack).toBe(2);
    expect(calculateAttack('I', 4, 'none', false, 0, false, 0, r).totalAttack).toBe(4);
    expect(calculateAttack('I', 4, 'none', true, 0, false, 0, r).totalAttack).toBe(5); // B2B Tetris

    expect(calculateAttack('T', 1, 'tspin-mini', false, 0, false, 0, r).totalAttack).toBe(0);
    expect(calculateAttack('T', 1, 'tspin-mini', true, 0, false, 0, r).totalAttack).toBe(1); // B2B TSM
    expect(calculateAttack('T', 1, 'tspin', false, 0, false, 0, r).totalAttack).toBe(2); // TSS
    expect(calculateAttack('T', 2, 'tspin', false, 0, false, 0, r).totalAttack).toBe(4); // TSD
    expect(calculateAttack('T', 2, 'tspin', true, 0, false, 0, r).totalAttack).toBe(5); // B2B TSD
    expect(calculateAttack('T', 3, 'tspin', false, 0, false, 0, r).totalAttack).toBe(6); // TST
    expect(calculateAttack('T', 3, 'tspin', true, 0, false, 0, r).totalAttack).toBe(7); // B2B TST

    // Perfect Clear = 10 flat
    expect(calculateAttack('I', 4, 'none', false, 0, true, 0, r).totalAttack).toBe(10);

    // 5 REN + B2B Tetris = 4 + 1 + 2 = 7
    expect(calculateAttack('I', 4, 'none', true, 5, false, 0, r).totalAttack).toBe(7);
  });

  it('matches PPT2 REN bonus curve', () => {
    expect(getComboAttack(0)).toBe(0);
    expect(getComboAttack(1)).toBe(0);
    expect(getComboAttack(2)).toBe(1);
    expect(getComboAttack(3)).toBe(1);
    expect(getComboAttack(4)).toBe(2);
    expect(getComboAttack(5)).toBe(2);
    expect(getComboAttack(6)).toBe(3);
    expect(getComboAttack(7)).toBe(3);
    expect(getComboAttack(8)).toBe(4);
    expect(getComboAttack(12)).toBe(4);
    expect(getComboAttack(13)).toBe(5);
    expect(getComboAttack(20)).toBe(5);
  });

  it('cancels (offsets) pending garbage before sending surplus and enforces 8-line cap', () => {
    const q = new GarbageQueue();
    q.enqueue(3, 10);
    q.enqueue(4, 20);
    expect(q.getTotalPending()).toBe(7);

    // Attack with 5 -> cancels 3 + 2 = 5, leaves 2 pending, 0 outgoing
    const res1 = q.cancel(5);
    expect(res1.cancelled).toBe(5);
    expect(res1.remainingAttack).toBe(0);
    expect(q.getTotalPending()).toBe(2);

    // Attack with 4 -> cancels remaining 2, sends 2 surplus
    const res2 = q.cancel(4);
    expect(res2.cancelled).toBe(2);
    expect(res2.remainingAttack).toBe(2);
    expect(q.getTotalPending()).toBe(0);

    // Enqueue 12 lines with 0 delay -> popReady caps at 8 lines per lock
    q.enqueue(12, 0);
    const rng = new SeededRNG(777);
    const risen = q.popReady(8, 0.7, rng);
    const totalRisen = risen.reduce((acc, s) => acc + s.lines, 0);
    expect(totalRisen).toBe(8);
    expect(q.getTotalPending()).toBe(4); // 4 carried over to next non-clear lock
  });

  it('rises remaining confirmed garbage after a partial offset line clear in Tetris (PPT2: no garbage blocking)', () => {
    const p = new PlayerEngine(0, 77, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
    p.reset(77, 0);

    // Enqueue 5 confirmed garbage lines with 0 delay (ready!)
    p.garbageQueue.enqueue(5, 0, true);

    // Setup a 2-line clear (Double = 1 attack -> cancels 1, leaves 4 ready garbage lines!)
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 10; x++) {
        if (x < 4 || x > 5) p.board.set(x, y, 8);
      }
    }
    p.board.set(0, 2, 8); // Prevent Perfect Clear

    // Drop O-piece into cols 4..5, rows 0..1 -> Double (1 attack)
    p.activePiece = {
      type: 'O',
      x: 3, // O cells at x=4,5
      y: 0,
      rotation: 0,
      lowestY: 0,
      lockTimer: 0,
      lockResets: 0,
      lastActionWasRotation: false,
      lastKickIndex: 0,
    };

    p.tick({ ...createEmptyInput(), hardDrop: true });
    expect(p.stats.garbageCancelled).toBe(1);
    expect(p.garbageQueue.getReadyLines()).toBe(4);
    expect(p.phase).toBe('line_clear');

    // Finish the 40F Double line clear delay -> remaining 4 garbage lines MUST rise immediately!
    let roseAfterClear = false;
    for (let f = 0; f < 45; f++) {
      const evs = p.tick(createEmptyInput());
      if (evs.some((e) => e.type === 'garbage_received' && e.lines === 4)) {
        roseAfterClear = true;
        break;
      }
    }
    expect(roseAfterClear).toBe(true);
    expect(p.stats.garbageReceived).toBe(4);
    expect(p.garbageQueue.getReadyLines()).toBe(0);
  });
});
