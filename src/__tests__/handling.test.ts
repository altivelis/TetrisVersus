import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULE_CONFIG,
  PPT2_HANDLING_PRESET,
  PPT2_LINE_CLEAR_FRAMES,
  PPT2_PERFECT_CLEAR_DELAY_FRAMES,
} from '../core/constants';
import { PlayerEngine } from '../core/playerEngine';
import { createEmptyInput, type FrameInput } from '../core/types';

function input(overrides: Partial<FrameInput> = {}): FrameInput {
  return { ...createEmptyInput(), ...overrides };
}

describe('PPT2 Handling & Frame Data', () => {
  it('executes exact DAS (10F) and ARR (2F) timing', () => {
    const engine = new PlayerEngine(0, 12345, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
    engine.reset(12345, 0);
    const startX = engine.activePiece!.x;

    // Frame 0: Press Right -> moves +1 immediately
    engine.tick(input({ right: true, rightPressed: true }));
    expect(engine.activePiece!.x).toBe(startX + 1);

    // Frames 1..9 (9 held frames): must NOT auto-shift yet
    for (let f = 1; f <= 9; f++) {
      engine.tick(input({ right: true }));
      expect(engine.activePiece!.x).toBe(startX + 1);
    }

    // Frame 10 (DAS = 10F reached): auto-shifts +1
    engine.tick(input({ right: true }));
    expect(engine.activePiece!.x).toBe(startX + 2);

    // Frame 11 (ARR = 2F, 1F elapsed): waits
    engine.tick(input({ right: true }));
    expect(engine.activePiece!.x).toBe(startX + 2);

    // Frame 12 (ARR = 2F reached): auto-shifts +1
    engine.tick(input({ right: true }));
    expect(engine.activePiece!.x).toBe(startX + 3);
  });

  it('preserves charged DAS across 7F ARE so the next piece shifts immediately on spawn', () => {
    const engine = new PlayerEngine(0, 12345, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
    engine.reset(12345, 0);

    // Charge DAS to the left while piece 1 is active
    engine.tick(input({ left: true, leftPressed: true }));
    for (let f = 0; f < 10; f++) {
      engine.tick(input({ left: true }));
    }
    expect(engine.handling.dasCharged).toBe(true);

    // Hard drop piece 1 while holding Left -> enters 7F ARE
    engine.tick(input({ left: true, hardDrop: true }));
    expect(engine.phase).toBe('are');
    expect(engine.areTimer).toBe(PPT2_HANDLING_PRESET.are);

    // Tick 6 frames of ARE (areTimer: 7->6->5->4->3->2->1)
    for (let f = 0; f < 6; f++) {
      engine.tick(input({ left: true }));
    }
    expect(engine.phase).toBe('are');
    expect(engine.areTimer).toBe(1);
    // PPT2: Piece is already visible on final 1 frame of ARE!
    const preview = engine.getDisplayPiece();
    expect(preview).not.toBeNull();
    expect(preview!.isArePreview).toBe(true);

    // 7th ARE frame spawns piece 2 and immediately applies carried-over DAS shift (-1)
    engine.tick(input({ left: true }));
    expect(engine.phase).toBe('active');
    expect(engine.activePiece!.x).toBe(2); // spawn x=3 -> immediately shifted left to 2!
  });

  it('enforces PPT2 3-frame ARE leniency (accepts shift/rotate only in last 3F, ignores hold & early inputs)', () => {
    const engine = new PlayerEngine(0, 999, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
    engine.reset(999, 0);

    // Hard drop piece 1 -> enters 7F ARE
    engine.tick(input({ hardDrop: true }));
    expect(engine.phase).toBe('are');
    expect(engine.areTimer).toBe(7);

    // Press RotateCW at areTimer=7 (too early! outside 3F window) -> should be IGNORED in PPT2 mode
    engine.tick(input({ rotateCW: true }));
    expect(engine.areTimer).toBe(6);
    expect(engine.handling.bufferedRotation).toBe(0);

    // Advance to areTimer = 3 (entering 3F leniency window)
    engine.tick(input()); // 6 -> 5
    engine.tick(input()); // 5 -> 4
    engine.tick(input()); // 4 -> 3
    expect(engine.areTimer).toBe(3);

    // Press Hold during 3F window -> MUST BE IGNORED in PPT2 mode!
    // Press RotateCW during 3F window -> MUST BE BUFFERED!
    engine.tick(input({ hold: true, rotateCW: true })); // 3 -> 2
    expect(engine.handling.bufferedHold).toBe(false);
    expect(engine.handling.bufferedRotation).toBe(1);

    // Finish remaining 2 frames of ARE
    engine.tick(input()); // 2 -> 1
    engine.tick(input()); // 1 -> 0 -> spawns rotated!

    expect(engine.phase).toBe('active');
    expect(engine.holdPiece).toBeNull(); // Hold was NOT executed during ARE
    expect(engine.activePiece!.rotation).toBe(1); // Buffered CW rotation executed on spawn!
  });

  it('applies PPT2 line clear delays (35F Single, 1F Perfect Clear)', () => {
    const engine = new PlayerEngine(0, 42, PPT2_HANDLING_PRESET, DEFAULT_RULE_CONFIG);
    engine.reset(42, 0);

    // Build a 1-line clear leaving leftover blocks (non-PC)
    // Fill row 0 except columns 3..6, plus a stray block at (0, 1)
    for (let x = 0; x < 10; x++) {
      if (x < 3 || x > 6) engine.board.set(x, 0, 8);
    }
    engine.board.set(0, 1, 8);

    // Force active piece to I horizontal at x=3, y=0
    engine.activePiece = {
      type: 'I',
      x: 3,
      y: 0,
      rotation: 0,
      lowestY: 0,
      lockTimer: 0,
      lockResets: 0,
      lastActionWasRotation: false,
      lastKickIndex: 0,
    };

    engine.tick(input({ hardDrop: true }));
    expect(engine.phase).toBe('line_clear');
    expect(engine.lineClearAnim!.totalFrames).toBe(PPT2_LINE_CLEAR_FRAMES[1]); // 35F

    // Now test Perfect Clear = 1F delay!
    engine.reset(42, 0);
    for (let x = 0; x < 10; x++) {
      if (x < 3 || x > 6) engine.board.set(x, 0, 8);
    }
    engine.activePiece = {
      type: 'I',
      x: 3,
      y: 0,
      rotation: 0,
      lowestY: 0,
      lockTimer: 0,
      lockResets: 0,
      lastActionWasRotation: false,
      lastKickIndex: 0,
    };

    engine.tick(input({ hardDrop: true }));
    expect(engine.phase).toBe('line_clear');
    expect(engine.lastClear!.isPerfectClear).toBe(true);
    expect(engine.lineClearAnim!.totalFrames).toBe(PPT2_PERFECT_CLEAR_DELAY_FRAMES); // 1F!
  });
});
