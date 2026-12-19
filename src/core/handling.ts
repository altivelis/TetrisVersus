import type { FrameInput, HandlingConfig } from './types';

export interface HorizontalStepResult {
  /** Number of cells to move horizontally this frame (negative = left, positive = right; +/-10 = instant wall) */
  deltaX: number;
  /** Whether a fresh tap occurred this frame */
  tapped: boolean;
}

/**
 * PPT2-faithful DAS / ARR / SOCD + Input Buffer state machine.
 * Runs every 60Hz frame regardless of player phase so DAS charges & preserves seamlessly
 * across ARE, Line Clear Delay, and Countdown.
 */
export class HandlingController {
  /** Currently prioritized horizontal hold direction: -1 (left), 0 (none), 1 (right) */
  dasDir: -1 | 0 | 1 = 0;
  /** Frames the active direction has been held continuously */
  dasTimer = 0;
  /** Frames elapsed since last ARR auto-shift */
  arrTimer = 0;
  /** True once DAS has been charged and stays true until direction changes or released */
  dasCharged = false;

  /** Buffered inputs during ARE / Line Clear */
  bufferedRotation: 0 | 1 | 2 | 3 = 0;
  bufferedShift: -1 | 0 | 1 = 0;
  bufferedHold = false;
  /** Prevents double-shifting if a buffered tap is still held on spawn frame */
  private tapConsumedByBuffer = false;

  reset(): void {
    this.dasDir = 0;
    this.dasTimer = 0;
    this.arrTimer = 0;
    this.dasCharged = false;
    this.clearBuffers();
  }

  clearBuffers(): void {
    this.bufferedRotation = 0;
    this.bufferedShift = 0;
    this.bufferedHold = false;
    this.tapConsumedByBuffer = false;
  }

  /**
   * Update horizontal DAS/ARR state for a single 60Hz frame.
   * When `isActivePiece` is false (ARE / line_clear / countdown), DAS still charges & preserves,
   * while actual piece movement is suppressed.
   */
  updateHorizontal(
    input: FrameInput,
    config: HandlingConfig,
    isActivePiece: boolean,
    justSpawned: boolean,
  ): HorizontalStepResult {
    const leftHeld = input.left;
    const rightHeld = input.right;
    let tapped = false;
    let deltaX = 0;

    // 1. Handle edge presses (supports sub-frame tap even if released before frame tick)
    if (input.leftPressed && !input.rightPressed) {
      this.dasDir = -1;
      this.dasTimer = 0;
      this.arrTimer = 0;
      this.dasCharged = false;
      tapped = true;
      if (isActivePiece) {
        deltaX = -1;
      }
      // If it was a quick sub-frame tap (released already), clear hold state after registering tap
      if (!leftHeld && !rightHeld) {
        this.dasDir = 0;
      }
      return { deltaX, tapped };
    }

    if (input.rightPressed && !input.leftPressed) {
      this.dasDir = 1;
      this.dasTimer = 0;
      this.arrTimer = 0;
      this.dasCharged = false;
      tapped = true;
      if (isActivePiece) {
        deltaX = 1;
      }
      if (!leftHeld && !rightHeld) {
        this.dasDir = 0;
      }
      return { deltaX, tapped };
    }

    if (input.leftPressed && input.rightPressed) {
      // Simultaneous exact-frame press: neutral
      return { deltaX: 0, tapped: false };
    }

    // 2. Reconcile held state (SOCD: if active direction released while opposite is held, switch)
    if (this.dasDir === -1 && !leftHeld) {
      if (rightHeld) {
        this.dasDir = 1;
        this.dasTimer = 0;
        this.arrTimer = 0;
        this.dasCharged = false;
      } else {
        this.dasDir = 0;
        this.dasTimer = 0;
        this.arrTimer = 0;
        this.dasCharged = false;
      }
    } else if (this.dasDir === 1 && !rightHeld) {
      if (leftHeld) {
        this.dasDir = -1;
        this.dasTimer = 0;
        this.arrTimer = 0;
        this.dasCharged = false;
      } else {
        this.dasDir = 0;
        this.dasTimer = 0;
        this.arrTimer = 0;
        this.dasCharged = false;
      }
    } else if (this.dasDir === 0) {
      if (leftHeld && !rightHeld) {
        this.dasDir = -1;
        this.dasTimer = 0;
        this.arrTimer = 0;
        this.dasCharged = false;
      } else if (rightHeld && !leftHeld) {
        this.dasDir = 1;
        this.dasTimer = 0;
        this.arrTimer = 0;
        this.dasCharged = false;
      }
    }

    if (this.dasDir === 0) {
      return { deltaX: 0, tapped: false };
    }

    // 3. Advance DAS / ARR timers
    const effectiveDas = Math.max(1, config.das);
    if (!this.dasCharged) {
      this.dasTimer++;
      if (this.dasTimer >= effectiveDas) {
        this.dasCharged = true;
        this.arrTimer = 0;
        if (isActivePiece) {
          deltaX = config.arr === 0 ? this.dasDir * 10 : this.dasDir;
        }
      }
    } else {
      // Already charged (including DAS Preservation carryover across ARE/line clear!)
      if (isActivePiece) {
        if (config.arr === 0) {
          deltaX = this.dasDir * 10;
        } else if (justSpawned) {
          // Immediate auto-shift on the first active frame when DAS was already charged
          deltaX = this.dasDir;
          this.arrTimer = 0;
        } else {
          this.arrTimer++;
          if (this.arrTimer >= config.arr) {
            deltaX = this.dasDir;
            this.arrTimer = 0;
          }
        }
      }
    }

    return { deltaX, tapped };
  }

  /**
   * Capture pre-spawn buffered inputs during ARE / Line Clear Delay.
   * - In `ppt2` mode: ONLY during the final `areLeniencyFrames` (3F) of ARE, and ONLY for
   *   horizontal taps and rotation (NO hold or hard drop leniency, matching PPT2!).
   * - In `modern` mode: anytime during ARE or Line Clear Delay, including IRS & IHS.
   */
  recordPreSpawnInputs(
    input: FrameInput,
    config: HandlingConfig,
    allow180: boolean,
    inAre: boolean,
    areRemaining: number,
  ): void {
    if (config.inputBufferMode === 'ppt2') {
      // Strictly PPT2: only last 3 frames of ARE accept shift & rotation leniency
      if (!inAre || areRemaining > config.areLeniencyFrames) {
        return;
      }
      if (input.rotateCW) {
        this.bufferedRotation = 1;
      } else if (input.rotateCCW) {
        this.bufferedRotation = 3;
      } else if (allow180 && input.rotate180) {
        this.bufferedRotation = 2;
      }

      if (input.leftPressed && !input.rightPressed) {
        this.bufferedShift = -1;
        this.tapConsumedByBuffer = true;
      } else if (input.rightPressed && !input.leftPressed) {
        this.bufferedShift = 1;
        this.tapConsumedByBuffer = true;
      }
      return;
    }

    // Modern full IRS / IHS mode
    if (input.hold) {
      this.bufferedHold = true;
    }
    if (input.rotateCW) {
      this.bufferedRotation = 1;
    } else if (input.rotateCCW) {
      this.bufferedRotation = 3;
    } else if (allow180 && input.rotate180) {
      this.bufferedRotation = 2;
    }
    if (input.leftPressed && !input.rightPressed) {
      this.bufferedShift = -1;
      this.tapConsumedByBuffer = true;
    } else if (input.rightPressed && !input.leftPressed) {
      this.bufferedShift = 1;
      this.tapConsumedByBuffer = true;
    }
  }

  consumeBuffers(): {
    hold: boolean;
    rotation: 0 | 1 | 2 | 3;
    shift: -1 | 0 | 1;
  } {
    const res = {
      hold: this.bufferedHold,
      rotation: this.bufferedRotation,
      shift: this.tapConsumedByBuffer ? this.bufferedShift : 0,
    } as const;
    this.clearBuffers();
    return res;
  }
}
