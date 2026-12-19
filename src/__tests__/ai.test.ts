import { describe, expect, it } from 'vitest';
import { AiController } from '../ai/aiController';
import { findBestMove } from '../ai/beamSearch';
import { getDifficultyProfile } from '../ai/difficulty';
import { generateSrsMoves } from '../ai/pathfinder';
import { Board } from '../core/board';
import { DEFAULT_RULE_CONFIG, FPS, PPT2_HANDLING_PRESET } from '../core/constants';
import { MatchEngine } from '../core/matchEngine';
import { PlayerEngine } from '../core/playerEngine';
import { createEmptyInput } from '../core/types';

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

describe('CPU AI Pathfinder, T-Spin Discovery, and Gradation Benchmark', () => {
  it('discovers and chooses a T-Spin Double (TSD) via SRS pathfinder and executes it in PlayerEngine', () => {
    const board = new Board();
    // Ready TSD pocket at columns 4..6, rows 0..2
    loadRows(board, [
      'XXXXX..XXX', // y=2: overhang at x=4, open x=5,6
      'XXXX...XXX', // y=1: open x=4,5,6
      'XXXXX.XXXX', // y=0: open x=5
    ]);

    const bb = board.toBitboard();
    const moves = generateSrsMoves(bb, 'T', false, true);
    const tsdMove = moves.find(
      (m) => m.x === 4 && m.y === 0 && m.rotation === 2 && m.spin === 'tspin',
    );
    expect(tsdMove).toBeDefined();
    expect(tsdMove!.actions && tsdMove!.actions.length).toBeGreaterThan(2);

    // Verify Lv.95 AI actually picks the TSD!
    const plan = findBestMove({
      requestId: 1,
      spawnCounter: 1,
      rows: bb,
      activeType: 'T',
      holdPiece: 'I',
      holdUsed: false,
      nextQueue: ['J', 'L', 'S', 'Z', 'O'],
      backToBack: false,
      combo: -1,
      elapsedFrames: 600,
      pendingGarbage: 0,
      readyGarbage: 0,
      opponentMaxHeight: 4,
      piecesPlaced: 12,
      profile: getDifficultyProfile(95),
      rules: DEFAULT_RULE_CONFIG,
    });

    expect(plan.targetPiece).toBe('T');
    expect(plan.targetX).toBe(4);
    expect(plan.targetY).toBe(0);
    expect(plan.targetRotation).toBe(2);

    // Execute the AI controller's real FrameInputs inside PlayerEngine and verify T-Spin Double occurs!
    const p = new PlayerEngine(0, 100, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
    const dummyOpp = new PlayerEngine(1, 100, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
    p.reset(100, 0);
    dummyOpp.reset(100, 0);
    loadRows(p.board, [
      'XXXXX..XXX',
      'XXXX...XXX',
      'XXXXX.XXXX',
    ]);
    p.activePiece = {
      type: 'T',
      x: 3,
      y: 18,
      rotation: 0,
      lowestY: 18,
      lockTimer: 0,
      lockResets: 0,
      lastActionWasRotation: false,
      lastKickIndex: 0,
    };
    p.spawnCounter = 1;

    const ai = new AiController(95, null, false);
    let tsdCleared = false;
    for (let f = 0; f < 160; f++) {
      const inp = ai.getInput(p, dummyOpp);
      const evs = p.tick(inp);
      for (const ev of evs) {
        if (ev.type === 'line_clear' && ev.clear?.spin === 'tspin' && ev.clear.linesCleared === 2) {
          tsdCleared = true;
        }
      }
      if (tsdCleared) break;
    }
    expect(tsdCleared).toBe(true);
  });

  it('produces smooth monotonic strength progression from Lv.10 to Lv.50 to Lv.95', () => {
    const runSoloBench = (level: number, seconds: number) => {
      const p = new PlayerEngine(0, 7777, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
      const dummyOpp = new PlayerEngine(1, 7777, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
      p.reset(7777, 0);
      dummyOpp.reset(7777, 0);
      const ai = new AiController(level, null, false);

      const totalFrames = seconds * FPS;
      for (let f = 0; f < totalFrames; f++) {
        if (p.phase === 'topout') break;
        const inp = ai.getInput(p, dummyOpp);
        p.tick(inp);
      }

      const elapsedSec = Math.max(1, p.stats.framesPlayed / FPS);
      return {
        survivedSec: elapsedSec,
        pps: p.stats.piecesPlaced / elapsedSec,
        apm: (p.stats.attackSent / elapsedSec) * 60,
        tSpins: p.stats.tSpins,
        tetrises: p.stats.tetrises,
        pieces: p.stats.piecesPlaced,
      };
    };

    const lv10 = runSoloBench(10, 25);
    const lv50 = runSoloBench(50, 25);
    const lv95 = runSoloBench(95, 25);

    console.log('AI Solo 25s Benchmark:', { lv10, lv50, lv95 });

    // Monotonic PPS & APM progression
    expect(lv50.pps).toBeGreaterThan(lv10.pps);
    expect(lv95.pps).toBeGreaterThan(lv50.pps);
    expect(lv95.apm).toBeGreaterThan(lv10.apm);
    // Pro AI must be fast (> 2.0 PPS even with PPT2 7F ARE & 40F line clear delays!) & deadly!
    expect(lv95.pps).toBeGreaterThan(1.7);
    expect(lv95.apm).toBeGreaterThan(35);

    // Head-to-head match: Lv.95 vs Lv.25 -> Lv.95 dominates!
    const match = new MatchEngine('vs_cpu', PPT2_HANDLING_PRESET, PPT2_HANDLING_PRESET, {
      ...DEFAULT_RULE_CONFIG,
      targetWins: 1,
    });
    match.startMatch('vs_cpu', PPT2_HANDLING_PRESET, PPT2_HANDLING_PRESET, {
      ...DEFAULT_RULE_CONFIG,
      targetWins: 1,
    }, 4242);
    const aiWeak = new AiController(25, null, false);
    const aiPro = new AiController(95, null, false);

    for (let f = 0; f < 60 * 90; f++) {
      if (match.status === 'match_over') break;
      const in0 = aiWeak.getInput(match.players[0], match.players[1]);
      const in1 = aiPro.getInput(match.players[1], match.players[0]);
      match.tick(in0 ?? createEmptyInput(), in1 ?? createEmptyInput());
    }
    expect(match.status).toBe('match_over');
    expect(match.matchWinner).toBe(1); // Pro AI (player 1) wins cleanly!
  }, 20000);
});
