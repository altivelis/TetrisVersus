import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AiController } from '../ai/aiController';
import { DEFAULT_RULE_CONFIG, FPS, PPT2_HANDLING_PRESET } from '../core/constants';
import {
  convertCrossPlayAttack,
  puyoNuisanceToTetrisLines,
  tetrisAttackToPuyoNuisance,
} from '../core/crossPlay';
import { MatchEngine } from '../core/matchEngine';
import { createEmptyInput, type FrameInput } from '../core/types';
import {
  applyPuyoSnapshotToMirror,
  capturePuyoSnapshot,
  decodePuyoBoardInto,
  encodePuyoBoard,
} from '../net/protocol';
import { PuyoAiController } from '../puyo/ai/puyoAiController';
import { evaluateVirtualChainPotential } from '../puyo/ai/puyoSearch';
import { calculatePuyoStepScore, decomposePuyoGarbageIcons } from '../puyo/constants';
import { PuyoBoard } from '../puyo/puyoBoard';
import { PuyoEngine } from '../puyo/puyoEngine';
import { EffectsManager } from '../render/effects';

function inp(overrides: Partial<FrameInput> = {}): FrameInput {
  return { ...createEmptyInput(), ...overrides };
}

function loadPuyoRows(board: PuyoBoard, rowsTopToBottom: string[]): void {
  board.clear();
  const map: Record<string, number> = { '.': 0, R: 1, B: 2, G: 3, Y: 4, O: 5 };
  const h = rowsTopToBottom.length;
  for (let i = 0; i < h; i++) {
    const y = h - 1 - i;
    const row = rowsTopToBottom[i];
    for (let x = 0; x < 6; x++) {
      board.set(x, y, (map[row[x]] ?? 0) as 0 | 1 | 2 | 3 | 4 | 5);
    }
  }
}

describe('Puyo Puyo Tsu Rules, Cross-Play, Projectiles, SFX, and Puyo AI', () => {
  it('computes official Puyo Puyo Tsu scoring, ghost row isolation, and garbage icons', () => {
    // 1-chain 4-puyo 1-color: 40 * max(1, 0) = 40
    expect(calculatePuyoStepScore(1, [4], 1)).toBe(40);
    // 2-chain 4-puyo 1-color: 40 * 8 = 320
    expect(calculatePuyoStepScore(2, [4], 1)).toBe(320);
    // 3-chain 5-puyo + 4-puyo 2-color: (9*10) * (16 + 2 + 0 + 3) = 90 * 21 = 1890
    expect(calculatePuyoStepScore(3, [5, 4], 2)).toBe(1890);

    // Ghost row (y=12) MUST NOT connect or pop with visible row 11!
    const b = new PuyoBoard();
    b.set(0, 9, 1);
    b.set(0, 10, 1);
    b.set(0, 11, 1);
    b.set(0, 12, 1); // 4th red is on 13th ghost row!
    expect(b.findPoppingGroups()).toBeNull();

    // Garbage icon decomposition (Crown=720, Moon=360, Star=180, Rock=30, Big=6, Small=1)
    expect(decomposePuyoGarbageIcons(37)).toEqual(['rock', 'big', 'small']);
    expect(decomposePuyoGarbageIcons(720 + 180 + 30)).toEqual(['crown', 'star', 'rock']);
  });

  it('performs authentic Puyo Quick Turn (double-tap flip when trapped between walls)', () => {
    const p = new PuyoEngine(0, 101, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
    p.reset(101, 0);
    // Build solid walls on col 1 and col 3 all the way up so col 2 is trapped horizontally
    for (let y = 0; y < 12; y++) {
      p.board.set(1, y, 5);
      p.board.set(3, y, 5);
    }
    p.activePair = {
      axis: 1,
      child: 2,
      x: 2,
      y: 8,
      rotation: 0, // child UP
      lockTimer: 0,
      lockResets: 0,
      quickTurnTimer: 0,
      quickTurnDir: 0,
    };

    // 1st rotateCW: blocked horizontally, arms Quick Turn window
    p.tick(inp({ rotateCW: true }));
    expect(p.activePair!.rotation).toBe(0);
    expect(p.activePair!.quickTurnTimer).toBeGreaterThan(0);

    // 2nd rotateCW within window: flips 180° to rotation 2 (child DOWN)!
    p.tick(inp({ rotateCW: true }));
    expect(p.activePair!.rotation).toBe(2);
  });

  it('triggers multi-chain pops, adjacent garbage clearing, and PPT2 cross-play conversion', () => {
    const b = new PuyoBoard();
    // Explicit 2-chain + adjacent Ojama clear:
    // 4 vertical Reds at col 0 pop (taking adjacent Ojama at (1,2)),
    // dropping G at (0,4) down to (0,0) next to 3 Greens at (1..3, 0) -> 2-chain!
    loadPuyoRows(b, [
      'G.....', // y=4
      'R.....', // y=3
      'RO....', // y=2 (Ojama next to Red!)
      'R.....', // y=1
      'RGGG..', // y=0
    ]);
    const pop1 = b.findPoppingGroups();
    expect(pop1).not.toBeNull();
    expect(pop1!.garbagePopped).toBe(1);
    b.clearCells(pop1!.poppedCells);
    b.applyGravity();

    const pop2 = b.findPoppingGroups();
    expect(pop2).not.toBeNull();
    expect(pop2!.groupSizes).toEqual([4]); // 4 Greens pop on chain 2!

    // Virtual chain potential detects latent 2-chain before trigger is placed!
    const potBoard = new PuyoBoard();
    loadPuyoRows(potBoard, [
      'G.....', // y=3
      'R.....', // y=2
      'R.....', // y=1
      'RGGG..', // y=0 -> 3 Reds in col 0; dropping 1 Red on col 0 or (1,1) triggers 2-chain!
    ]);
    // Dropping 1 virtual Red onto col 1 (or col 0) completes 4 Reds -> triggers 2-chain!
    const pot = evaluateVirtualChainPotential(potBoard);
    expect(pot.maxChain).toBeGreaterThanOrEqual(2);

    // PPT2 Cross-play table checks
    expect(tetrisAttackToPuyoNuisance(4)).toBe(8); // Tetris -> 8 nuisance puyos
    expect(tetrisAttackToPuyoNuisance(5)).toBe(9); // B2B Tetris -> 9 nuisance puyos (PPT2 balanced)
    expect(puyoNuisanceToTetrisLines(8)).toBe(2); // 2-chain -> 2 lines
    expect(puyoNuisanceToTetrisLines(73)).toBeGreaterThanOrEqual(11); // 5-chain -> 11+ lines
    expect(convertCrossPlayAttack('tetris', 'puyo', 4)).toBe(8);
  });

  it('spawns PPT2 flying garbage projectiles and impact bursts in EffectsManager', () => {
    const fx = new EffectsManager();
    fx.ingestEvents(
      [
        {
          type: 'garbage_sent',
          playerIndex: 0,
          frame: 100,
          gameKind: 'puyo',
          lines: 24,
          chainStep: 4,
          originNormX: 0.4,
          originNormY: 0.6,
          accentColor: '#f472b6',
        },
        {
          type: 'garbage_cancelled',
          playerIndex: 1,
          frame: 100,
          gameKind: 'tetris',
          lines: 4,
          originNormX: 0.5,
          originNormY: 0.8,
        },
      ],
      true,
    );

    expect(fx.projectiles.length).toBeGreaterThanOrEqual(5);
    expect(fx.projectiles.some((p) => p.fromPlayer === 0 && p.toPlayer === 1 && !p.isCancel)).toBe(true);
    expect(fx.projectiles.some((p) => p.fromPlayer === 1 && p.toPlayer === 1 && p.isCancel)).toBe(true);

    // Advance 60 frames -> all projectiles arrive & trigger impact bursts!
    let sawImpact = false;
    for (let f = 0; f < 60; f++) {
      fx.tick();
      if (fx.impacts.length > 0) sawImpact = true;
    }
    expect(sawImpact).toBe(true);
    expect(fx.projectiles.length).toBe(0);
  });

  it('serializes and hydrates Puyo snapshots for online P2P mirroring', () => {
    const p = new PuyoEngine(0, 555, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
    p.reset(555, 0);
    p.board.set(0, 0, 1);
    p.board.set(5, 3, 4);
    p.receiveGarbage(18);
    p.allClearBonusPending = true;

    const encoded = encodePuyoBoard(p.board);
    const decoded = new PuyoBoard();
    decodePuyoBoardInto(encoded, decoded);
    expect(decoded.get(0, 0)).toBe(1);
    expect(decoded.get(5, 3)).toBe(4);

    const snap = capturePuyoSnapshot(p);
    const mirror = new PuyoEngine(1, 999, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
    mirror.reset(999, 0);
    applyPuyoSnapshotToMirror(mirror, snap);

    expect(mirror.board.get(5, 3)).toBe(4);
    expect(mirror.getTotalPendingGarbage()).toBe(18);
    expect(mirror.allClearBonusPending).toBe(true);
    expect(mirror.getNextQueue(2)).toEqual(p.getNextQueue(2));
  });

  it('locks incoming garbage until opponent chain completely finishes, then drops smoothly with animation', () => {
    const match = new MatchEngine(
      'vs_local',
      PPT2_HANDLING_PRESET,
      PPT2_HANDLING_PRESET,
      { ...DEFAULT_RULE_CONFIG, puyoHardDrop: true },
      ['puyo', 'puyo'],
    );
    match.startMatch(
      'vs_local',
      PPT2_HANDLING_PRESET,
      PPT2_HANDLING_PRESET,
      { ...DEFAULT_RULE_CONFIG, puyoHardDrop: true },
      12345,
      ['puyo', 'puyo'],
    );
    const p0 = match.slots[0] as PuyoEngine;
    const p1 = match.slots[1] as PuyoEngine;
    p0.reset(12345, 0);
    p1.reset(12345, 0);

    // Textbook 3-chain stair ready to trigger with (R, R) at col 0:
    // Chain 1: R(0,0),(0,1),(0,2),(1,0) -> G(1,1) drops to (1,0)
    // Chain 2: G(1,0),(2,0),(3,0),(3,1) -> B(2,1) drops to (2,0) & B(3,2) drops to (3,0)
    // Chain 3: B(2,0),(3,0),(4,0),(4,1) -> ALL CLEAR!
    loadPuyoRows(p0.board, [
      '...B..', // y=2
      '.GBGB.', // y=1
      'RRGGB.', // y=0
    ]);
    p0.activePair = {
      axis: 1, // Red
      child: 1, // Red
      x: 0,
      y: 11,
      rotation: 0,
      lockTimer: 0,
      lockResets: 0,
      quickTurnTimer: 0,
      quickTurnDir: 0,
    };

    // P0 hard-drops to ignite the 3-chain!
    match.tick(inp({ hardDrop: true }), inp());
    expect(p0.phase).toBe('chain_pop');
    expect(p0.currentChain).toBe(1);

    // Advance until Chain 2 has popped and sent preview nuisance to P1 (while P0 is STILL mid-chain!)
    let sawUnconfirmedMidChain = false;
    let p1DroppedMidChain = false;
    const chainStartFrame = p0.elapsedFrames;
    let chainEndFrame = 0;

    for (let f = 0; f < 400; f++) {
      // Mid-chain: P1 drops a pair ONCE with NO chain! Garbage MUST NOT drop on P1 while P0 is still chaining!
      let p1In = inp();
      if (!p1DroppedMidChain && p0.currentChain === 2 && p1.getTotalPendingGarbage() > 0 && p1.phase === 'active') {
        sawUnconfirmedMidChain = true;
        p1DroppedMidChain = true;
        expect(p1.getConfirmedGarbage()).toBe(0);
        expect(p1.getReadyGarbage()).toBe(0);
        p1In = inp({ hardDrop: true });
      }
      match.tick(inp(), p1In);

      if (sawUnconfirmedMidChain && p0.currentChain >= 2 && p0.phase !== 'are') {
        // P1 must NEVER enter garbage_fall while P0's chain is still running!
        expect(p1.phase).not.toBe('garbage_fall');
      }

      if (p0.stats.maxChain === 3 && p0.phase === 'are' && chainEndFrame === 0) {
        chainEndFrame = p0.elapsedFrames;
        break;
      }
    }

    expect(sawUnconfirmedMidChain).toBe(true);
    expect(p0.stats.maxChain).toBe(3);
    // Verify PPT2 chain pacing: a 3-chain must take >= 165 frames (~2.75s+, NOT instant!)
    expect(chainEndFrame - chainStartFrame).toBeGreaterThanOrEqual(160);

    // NOW P0's chain has completely finished -> P1's incoming garbage MUST be CONFIRMED!
    expect(p1.getConfirmedGarbage()).toBeGreaterThan(0);

    // Advance 15 frames so brief arrival window elapses & P1 is active, then P1 places a non-chaining pair
    for (let f = 0; f < 25; f++) {
      match.tick(inp(), inp());
    }
    expect(p1.getReadyGarbage()).toBeGreaterThan(0);

    // Trigger P1 non-chaining placement -> MUST enter `garbage_fall` with animated falling puyos from sky!
    let enteredGarbageFall = false;
    let sawAirborneAboveTop = false;
    for (let f = 0; f < 30; f++) {
      match.tick(inp(), p1.phase === 'active' ? inp({ hardDrop: true }) : inp());
      if (p1.phase === 'garbage_fall') {
        enteredGarbageFall = true;
        if (p1.fallingPuyos.some((fp) => !fp.landed && fp.y > 11)) {
          sawAirborneAboveTop = true;
        }
        break;
      }
    }
    expect(enteredGarbageFall).toBe(true);
    expect(sawAirborneAboveTop).toBe(true);

    // Advance frames until all falling Ojama smoothly land onto P1's board
    for (let f = 0; f < 80; f++) {
      match.tick(inp(), inp());
      if (p1.phase !== 'garbage_fall') break;
    }
    expect(p1.stats.nuisanceReceived).toBeGreaterThan(0);
    expect(p1.board.getMaxHeight()).toBeGreaterThan(0);
  });

  it('drops remaining confirmed garbage immediately after a Puyo partial-offset chain ends (PPT2 rule)', () => {
    const p = new PuyoEngine(0, 555, PPT2_HANDLING_PRESET, {
      ...DEFAULT_RULE_CONFIG,
      puyoHardDrop: true,
    });
    p.reset(555, 0);

    // 18 confirmed ready nuisance puyos sitting in tray!
    p.receiveGarbage(18, true);
    for (let f = 0; f < 25; f++) p.tick(inp());
    expect(p.getReadyGarbage()).toBe(18);

    // Build a small 2-chain (only cancels ~5 nuisance -> leaves ~13 confirmed nuisance remaining!)
    loadPuyoRows(p.board, [
      '.G....', // y=1
      'RRGGG.', // y=0 -> wait: put 3rd Red at (0,0),(1,0) + trigger (R,R) at col 0 -> 4 Reds pop -> G(1,1) drops to (1,0) -> 4 Greens pop!
    ]);
    // Keep 1 harmless stray Yellow so it's not All Clear
    p.board.set(5, 0, 4);
    p.activePair = {
      axis: 1,
      child: 1,
      x: 0,
      y: 11,
      rotation: 0,
      lockTimer: 0,
      lockResets: 0,
      quickTurnTimer: 0,
      quickTurnDir: 0,
    };

    // Ignite the 2-chain partial offset
    p.tick(inp({ hardDrop: true }));
    expect(p.phase).toBe('chain_pop');

    // Run until chain finishes: remaining confirmed garbage MUST drop IMMEDIATELY (`garbage_fall`)
    // before spawning the next pair (NOT deferred to a future turn!)
    let droppedImmediatelyAfterChain = false;
    const spawnBefore = p.spawnCounter;
    for (let f = 0; f < 220; f++) {
      p.tick(inp());
      if (p.phase === 'garbage_fall') {
        expect(p.spawnCounter).toBe(spawnBefore); // No new pair spawned before leftover garbage fell!
        droppedImmediatelyAfterChain = true;
        break;
      }
    }
    expect(droppedImmediatelyAfterChain).toBe(true);
    expect(p.stats.nuisanceCancelled).toBeGreaterThan(0);
    expect(p.fallingPuyos.length).toBeGreaterThan(0);
    expect(p.fallingPuyos.length).toBeLessThan(18); // Partial offset reduced the drop count!
  });

  it('has all generated WAV SFX files present in public/sfx with valid RIFF/WAVE headers', () => {
    const sfxDir = path.resolve(process.cwd(), 'public', 'sfx');
    const expected = [
      'move.wav',
      'rotate.wav',
      'hard_drop.wav',
      'clear_tetris.wav',
      'tspin.wav',
      'perfect_clear.wav',
      'puyo_move.wav',
      'puyo_rotate.wav',
      'puyo_land.wav',
      'puyo_chain_1.wav',
      'puyo_chain_8.wav',
      'puyo_all_clear.wav',
      'garbage_launch.wav',
      'garbage_cancel.wav',
      'garbage_hit_big.wav',
      'ko.wav',
      'victory.wav',
    ];
    for (const file of expected) {
      const full = path.join(sfxDir, file);
      expect(fs.existsSync(full)).toBe(true);
      const buf = fs.readFileSync(full);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(buf.subarray(8, 12).toString('ascii')).toBe('WAVE');
      expect(buf.length).toBeGreaterThan(500);
    }
  });

  it('runs Puyo CPU Lv.95 chain-building & Puyo-vs-Tetris cross-play match smoothly', () => {
    // 1. Puyo Lv.95 vs Puyo Lv.15 match (Pro Puyo builds chains & wins!)
    const puyoMatch = new MatchEngine(
      'vs_cpu',
      PPT2_HANDLING_PRESET,
      PPT2_HANDLING_PRESET,
      { ...DEFAULT_RULE_CONFIG, targetWins: 1, puyoHardDrop: true },
      ['puyo', 'puyo'],
    );
    puyoMatch.startMatch(
      'vs_cpu',
      PPT2_HANDLING_PRESET,
      PPT2_HANDLING_PRESET,
      { ...DEFAULT_RULE_CONFIG, targetWins: 1, puyoHardDrop: true },
      31415,
      ['puyo', 'puyo'],
    );
    const weakPuyo = new PuyoAiController(15, null, false);
    const proPuyo = new PuyoAiController(95, null, false);

    for (let f = 0; f < FPS * 90; f++) {
      if (puyoMatch.status === 'match_over') break;
      const s0 = puyoMatch.slots[0] as PuyoEngine;
      const s1 = puyoMatch.slots[1] as PuyoEngine;
      puyoMatch.tick(weakPuyo.getInput(s0, s1), proPuyo.getInput(s1, s0));
    }

    const proStats = (puyoMatch.slots[1] as PuyoEngine).stats;
    console.log('Puyo Lv.95 vs Lv.15 Result:', {
      winner: puyoMatch.matchWinner,
      proMaxChain: proStats.maxChain,
      proNuisanceSent: proStats.nuisanceSent,
      proScore: proStats.score,
    });
    expect(proStats.maxChain).toBeGreaterThanOrEqual(3);
    expect(proStats.nuisanceSent).toBeGreaterThan(10);

    // 2. Cross-play smoke test: Tetris Lv.85 vs Puyo Lv.85!
    const crossMatch = new MatchEngine(
      'vs_cpu',
      PPT2_HANDLING_PRESET,
      PPT2_HANDLING_PRESET,
      { ...DEFAULT_RULE_CONFIG, targetWins: 1 },
      ['tetris', 'puyo'],
    );
    crossMatch.startMatch(
      'vs_cpu',
      PPT2_HANDLING_PRESET,
      PPT2_HANDLING_PRESET,
      { ...DEFAULT_RULE_CONFIG, targetWins: 1 },
      27182,
      ['tetris', 'puyo'],
    );
    const tetrisAi = new AiController(85, null, false);
    const puyoAi = new PuyoAiController(85, null, false);

    let crossAttacksSent = 0;
    for (let f = 0; f < FPS * 25; f++) {
      if (crossMatch.status === 'match_over') break;
      const s0 = crossMatch.slots[0];
      const s1 = crossMatch.slots[1];
      const evs = crossMatch.tick(
        s0.gameKind === 'tetris' ? tetrisAi.getInput(s0, s1) : createEmptyInput(),
        s1.gameKind === 'puyo' ? puyoAi.getInput(s1, s0) : createEmptyInput(),
      );
      for (const e of evs) {
        if (e.type === 'garbage_sent') crossAttacksSent++;
      }
    }
    expect(crossAttacksSent).toBeGreaterThan(0);
  }, 25000);
});
