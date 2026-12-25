import { BagRandomizer, SeededRNG } from './bag';
import { Board } from './board';
import {
  getGravityForFrame,
  LOCK_DELAY_FRAMES,
  MAX_LOCK_RESETS,
  NEXT_PREVIEW_COUNT,
  PIECE_SPAWN_POS,
  PPT2_LINE_CLEAR_FRAMES,
  PPT2_PERFECT_CLEAR_DELAY_FRAMES,
} from './constants';
import { calculateAttack, GarbageQueue } from './garbage';
import { HandlingController } from './handling';
import { detectSpin, tryRotate, type RotationDelta } from './srs';
import type {
  ActivePiece,
  ClearResult,
  FrameInput,
  GameEvent,
  HandlingConfig,
  PieceType,
  PlayerPhase,
  PlayerStats,
  RuleConfig,
} from './types';

export interface LineClearAnimState {
  rows: number[];
  totalFrames: number;
  remainingFrames: number;
}

/**
 * Deterministic 60Hz single-player Tetris engine with exact SRS,
 * PPT2 handling (DAS/ARR/ARE/LineClear/3F leniency/PC 1F), and versus garbage handling.
 */
export class PlayerEngine {
  readonly gameKind = 'tetris' as const;
  readonly playerIndex: number;
  readonly board = new Board();
  readonly garbageQueue = new GarbageQueue();
  readonly handling = new HandlingController();

  bag: BagRandomizer;
  garbageRng: SeededRNG;

  handlingConfig: HandlingConfig;
  ruleConfig: RuleConfig;

  phase: PlayerPhase = 'countdown';
  activePiece: ActivePiece | null = null;
  holdPiece: PieceType | null = null;
  holdUsedThisTurn = false;

  /** Back-to-Back state: true after Tetris / T-Spin (or All-Spin if enabled) */
  backToBack = false;
  /** Combo counter: -1 = none, 0 = 1st clear, 1 = 1 REN (2nd clear), ... */
  combo = -1;

  /** Phase timers (in 60Hz frames) */
  countdownTimer = 0;
  areTimer = 0;
  lineClearAnim: LineClearAnimState | null = null;
  gravityAccumulator = 0;
  elapsedFrames = 0;

  /** Last clear result for UI callout */
  lastClear: ClearResult | null = null;
  lastClearFrame = -999;

  /** Outgoing attack produced on this tick (consumed by MatchEngine) */
  outgoingAttackThisTick = 0;
  /** True when a non-clearing lock ends a Tetris REN/stored attack chain (for PPT2 Tetris->Puyo!) */
  attackConfirmThisTick = false;
  /** Tracks whether unconfirmed attacks have been sent during the current REN streak */
  private hasUnconfirmedSentAttacks = false;

  /** Piece sequence counter (increments each time a new active piece spawns) */
  spawnCounter = 0;

  /** Optional NEXT preview override used when mirroring a remote online opponent */
  nextQueueOverride: PieceType[] | null = null;

  stats: PlayerStats = {
    piecesPlaced: 0,
    linesCleared: 0,
    attackSent: 0,
    garbageReceived: 0,
    garbageCancelled: 0,
    maxCombo: 0,
    tSpins: 0,
    tSpinMinis: 0,
    tetrises: 0,
    perfectClears: 0,
    allSpins: 0,
    framesPlayed: 0,
  };

  constructor(
    playerIndex: number,
    seed: number,
    handlingConfig: HandlingConfig,
    ruleConfig: RuleConfig,
  ) {
    this.playerIndex = playerIndex;
    this.bag = new BagRandomizer(seed);
    this.garbageRng = new SeededRNG(seed ^ (0x9e3779b9 * (playerIndex + 1)));
    this.handlingConfig = { ...handlingConfig };
    this.ruleConfig = { ...ruleConfig };
  }

  reset(seed: number, countdownFrames = 180): void {
    this.board.clear();
    this.garbageQueue.reset();
    this.handling.reset();
    this.bag = new BagRandomizer(seed);
    this.garbageRng = new SeededRNG(seed ^ (0x9e3779b9 * (this.playerIndex + 1)));

    this.activePiece = null;
    this.holdPiece = null;
    this.holdUsedThisTurn = false;
    this.backToBack = false;
    this.combo = -1;
    this.areTimer = 0;
    this.lineClearAnim = null;
    this.gravityAccumulator = 0;
    this.elapsedFrames = 0;
    this.lastClear = null;
    this.lastClearFrame = -999;
    this.outgoingAttackThisTick = 0;
    this.attackConfirmThisTick = false;
    this.hasUnconfirmedSentAttacks = false;
    this.spawnCounter = 0;
    this.nextQueueOverride = null;

    this.stats = {
      piecesPlaced: 0,
      linesCleared: 0,
      attackSent: 0,
      garbageReceived: 0,
      garbageCancelled: 0,
      maxCombo: 0,
      tSpins: 0,
      tSpinMinis: 0,
      tetrises: 0,
      perfectClears: 0,
      allSpins: 0,
      framesPlayed: 0,
    };

    if (countdownFrames > 0) {
      this.phase = 'countdown';
      this.countdownTimer = countdownFrames;
    } else {
      this.phase = 'active';
      this.countdownTimer = 0;
      this.spawnNextPiece([]);
    }
  }

  getNextQueue(count = NEXT_PREVIEW_COUNT): PieceType[] {
    if (this.nextQueueOverride) {
      return this.nextQueueOverride.slice(0, count);
    }
    return this.bag.peek(count);
  }

  /**
   * Returns the piece to display on the playfield.
   * Matching PPT2: during the final 1 frame of ARE (`areTimer === 1`), the spawning piece
   * is already visible at its spawn coordinates!
   */
  getDisplayPiece(): { piece: ActivePiece; ghostY: number; isArePreview: boolean } | null {
    if (this.phase === 'active' && this.activePiece) {
      const ghostY = this.board.getGhostY(
        this.activePiece.type,
        this.activePiece.x,
        this.activePiece.y,
        this.activePiece.rotation,
      );
      return { piece: this.activePiece, ghostY, isArePreview: false };
    }
    if (this.phase === 'are' && this.areTimer === 1) {
      const nextType = this.bag.peek(1)[0];
      const preview = this.createSpawnPiece(nextType);
      if (!this.board.collides(preview.type, preview.x, preview.y, preview.rotation)) {
        const ghostY = this.board.getGhostY(preview.type, preview.x, preview.y, preview.rotation);
        return { piece: preview, ghostY, isArePreview: true };
      }
    }
    return null;
  }

  receiveGarbage(lines: number, confirmed = true): void {
    if (lines <= 0 || this.phase === 'topout') return;
    this.garbageQueue.enqueue(lines, this.ruleConfig.garbageDelayFrames, confirmed);
  }

  confirmIncomingGarbage(): void {
    this.garbageQueue.confirmAll(12);
  }

  /**
   * Advance the player simulation by exactly 1 frame (1/60s).
   * Returns list of GameEvents triggered on this frame.
   */
  tick(input: FrameInput): GameEvent[] {
    const events: GameEvent[] = [];
    this.outgoingAttackThisTick = 0;
    this.attackConfirmThisTick = false;

    if (this.phase === 'topout') {
      return events;
    }

    // Countdown phase: DAS can already be pre-charged!
    if (this.phase === 'countdown') {
      this.handling.updateHorizontal(input, this.handlingConfig, false, false);
      this.countdownTimer--;
      if (this.countdownTimer <= 0) {
        if (this.spawnNextPiece(events)) {
          this.applyPostSpawnBuffers(events);
        }
      }
      return events;
    }

    this.elapsedFrames++;
    this.stats.framesPlayed++;
    this.garbageQueue.tick();

    // Line Clear Delay phase
    if (this.phase === 'line_clear') {
      this.handling.updateHorizontal(input, this.handlingConfig, false, false);
      this.handling.recordPreSpawnInputs(
        input,
        this.handlingConfig,
        this.ruleConfig.allow180,
        false,
        0,
      );

      if (this.lineClearAnim) {
        this.lineClearAnim.remainingFrames--;
        if (this.lineClearAnim.remainingFrames <= 0) {
          // Actually collapse the cleared rows now
          this.board.clearFullRows();
          this.lineClearAnim = null;

          // PPT2 rule (no garbage blocking): if confirmed ready garbage was NOT fully offset,
          // the remaining ready garbage rises immediately after the cleared rows collapse!
          if (this.riseReadyGarbage(events)) {
            return events;
          }

          if (this.handlingConfig.are > 0) {
            this.phase = 'are';
            this.areTimer = this.handlingConfig.are;
          } else {
            if (this.spawnNextPiece(events)) {
              this.applyPostSpawnBuffers(events);
            }
          }
        }
      }
      return events;
    }

    // ARE (Entry Delay) phase
    if (this.phase === 'are') {
      this.handling.updateHorizontal(input, this.handlingConfig, false, false);
      this.handling.recordPreSpawnInputs(
        input,
        this.handlingConfig,
        this.ruleConfig.allow180,
        true,
        this.areTimer,
      );

      this.areTimer--;
      if (this.areTimer <= 0) {
        if (this.spawnNextPiece(events)) {
          const appliedShift = this.applyPostSpawnBuffers(events);
          // Apply carried-over DAS shift on spawn frame if DAS is already charged and no buffered tap moved it
          if (!appliedShift && this.handling.dasCharged && this.handling.dasDir !== 0) {
            const deltaX =
              this.handlingConfig.arr === 0 ? this.handling.dasDir * 10 : this.handling.dasDir;
            this.tryHorizontalShift(deltaX, events);
            this.handling.arrTimer = 0;
          }
        }
      }
      return events;
    }

    // Active piece phase
    if (this.phase === 'active' && this.activePiece) {
      this.stepActivePiece(input, events);
    }

    return events;
  }

  private stepActivePiece(input: FrameInput, events: GameEvent[]): void {
    // 1. Hold (1 per turn)
    if (input.hold && !this.holdUsedThisTurn) {
      this.performHold(events);
      if (this.phase !== 'active' || !this.activePiece) return;
    }

    // 2. Rotation (CW / CCW / optional 180)
    if (input.rotateCW) {
      this.performRotation(1, events);
    } else if (input.rotateCCW) {
      this.performRotation(3, events);
    } else if (this.ruleConfig.allow180 && input.rotate180) {
      this.performRotation(2, events);
    }

    // 3. Horizontal movement (DAS / ARR / Tap)
    const horiz = this.handling.updateHorizontal(input, this.handlingConfig, true, false);
    if (horiz.deltaX !== 0) {
      this.tryHorizontalShift(horiz.deltaX, events);
    }

    // 4. Hard Drop (instant lock)
    if (input.hardDrop && this.activePiece) {
      const piece = this.activePiece;
      const ghostY = this.board.getGhostY(piece.type, piece.x, piece.y, piece.rotation);
      const dropDist = piece.y - ghostY;
      if (dropDist > 0) {
        piece.y = ghostY;
        piece.lowestY = Math.min(piece.lowestY, ghostY);
        // NOTE: Hard drop does NOT cancel T-Spin! (Spin happens before pressing hard drop if piece was already on floor,
        // whereas dropping > 0 rows after rotating in midair cancels spin because piece moved downward!)
        piece.lastActionWasRotation = false;
      }
      events.push({ type: 'hard_drop', playerIndex: this.playerIndex, frame: this.elapsedFrames });
      this.lockActivePiece(events);
      return;
    }

    if (!this.activePiece) return;

    // 5. Gravity & Soft Drop
    const baseGravity = getGravityForFrame(this.elapsedFrames);
    let effectiveGravity = baseGravity;
    if (input.softDrop) {
      effectiveGravity = Math.max(baseGravity * 20, this.handlingConfig.softDropSpeed);
    }

    const onGroundBefore = this.isGrounded(this.activePiece);
    if (!onGroundBefore) {
      this.gravityAccumulator += effectiveGravity;
      let droppedRows = 0;
      while (this.gravityAccumulator >= 1 && !this.isGrounded(this.activePiece)) {
        this.activePiece.y--;
        this.gravityAccumulator -= 1;
        droppedRows++;
      }
      if (droppedRows > 0) {
        this.activePiece.lastActionWasRotation = false;
        if (this.activePiece.y < this.activePiece.lowestY) {
          this.activePiece.lowestY = this.activePiece.y;
          this.activePiece.lockTimer = 0;
          this.activePiece.lockResets = 0;
        }
        if (input.softDrop) {
          events.push({
            type: 'soft_drop',
            playerIndex: this.playerIndex,
            frame: this.elapsedFrames,
          });
        }
      }
      if (this.isGrounded(this.activePiece)) {
        this.gravityAccumulator = 0;
      }
    } else {
      this.gravityAccumulator = 0;
    }

    // 6. Lock Delay (30F, max 15 move/rotation resets)
    if (this.isGrounded(this.activePiece)) {
      this.activePiece.lockTimer++;
      if (
        this.activePiece.lockTimer >= LOCK_DELAY_FRAMES ||
        this.activePiece.lockResets >= MAX_LOCK_RESETS
      ) {
        this.lockActivePiece(events);
      }
    }
  }

  private createSpawnPiece(type: PieceType): ActivePiece {
    const [sx, sy] = PIECE_SPAWN_POS[type];
    let y = sy;
    // Guideline / PPT2: spawn at rows 20-21, immediately drop 1 row if unobstructed
    if (!this.board.collides(type, sx, sy, 0) && !this.board.collides(type, sx, sy - 1, 0)) {
      y = sy - 1;
    }
    return {
      type,
      x: sx,
      y,
      rotation: 0,
      lowestY: y,
      lockTimer: 0,
      lockResets: 0,
      lastActionWasRotation: false,
      lastKickIndex: 0,
    };
  }

  private spawnNextPiece(events: GameEvent[], forcedType?: PieceType): boolean {
    const type = forcedType ?? this.bag.pop();
    const [sx, sy] = PIECE_SPAWN_POS[type];

    // Block Out check at initial spawn coordinates
    if (this.board.collides(type, sx, sy, 0)) {
      this.phase = 'topout';
      this.activePiece = null;
      events.push({ type: 'topout', playerIndex: this.playerIndex, frame: this.elapsedFrames });
      return false;
    }

    this.activePiece = this.createSpawnPiece(type);
    this.gravityAccumulator = 0;
    this.phase = 'active';
    if (!forcedType) {
      this.holdUsedThisTurn = false;
      this.spawnCounter++;
    }
    return true;
  }

  private applyPostSpawnBuffers(events: GameEvent[]): boolean {
    const buf = this.handling.consumeBuffers();
    let shifted = false;

    if (buf.hold && !this.holdUsedThisTurn) {
      this.performHold(events);
      if (this.phase !== 'active' || !this.activePiece) return false;
    }

    if (buf.rotation !== 0 && this.activePiece) {
      this.performRotation(buf.rotation as RotationDelta, events);
    }

    if (buf.shift !== 0 && this.activePiece) {
      shifted = this.tryHorizontalShift(buf.shift, events);
    }

    return shifted;
  }

  private performHold(events: GameEvent[]): void {
    if (!this.activePiece || this.holdUsedThisTurn) return;
    const currentType = this.activePiece.type;
    const swappedType = this.holdPiece;
    this.holdPiece = currentType;
    this.holdUsedThisTurn = true;
    events.push({ type: 'hold', playerIndex: this.playerIndex, frame: this.elapsedFrames });

    if (swappedType) {
      this.spawnNextPiece(events, swappedType);
    } else {
      this.spawnNextPiece(events);
    }
  }

  private performRotation(delta: RotationDelta, events: GameEvent[]): boolean {
    if (!this.activePiece) return false;
    const piece = this.activePiece;
    const wasGrounded = this.isGrounded(piece);
    const res = tryRotate(this.board, piece, delta);
    if (!res.success) return false;

    piece.x = res.x;
    piece.y = res.y;
    piece.rotation = res.rotation;
    piece.lastActionWasRotation = true;
    piece.lastKickIndex = res.kickIndex;

    if (piece.y < piece.lowestY) {
      piece.lowestY = piece.y;
      piece.lockTimer = 0;
      piece.lockResets = 0;
    } else if (wasGrounded || this.isGrounded(piece)) {
      if (piece.lockResets < MAX_LOCK_RESETS) {
        piece.lockTimer = 0;
        piece.lockResets++;
      }
    }

    events.push({ type: 'rotate', playerIndex: this.playerIndex, frame: this.elapsedFrames });
    return true;
  }

  private tryHorizontalShift(deltaX: number, events: GameEvent[]): boolean {
    if (!this.activePiece || deltaX === 0) return false;
    const piece = this.activePiece;
    const dir = deltaX > 0 ? 1 : -1;
    const steps = Math.abs(deltaX);
    let moved = false;

    for (let i = 0; i < steps; i++) {
      if (!this.board.collides(piece.type, piece.x + dir, piece.y, piece.rotation)) {
        const wasGrounded = this.isGrounded(piece);
        piece.x += dir;
        piece.lastActionWasRotation = false;
        moved = true;
        if (wasGrounded || this.isGrounded(piece)) {
          if (piece.lockResets < MAX_LOCK_RESETS) {
            piece.lockTimer = 0;
            piece.lockResets++;
          }
        }
      } else {
        break;
      }
    }

    if (moved) {
      events.push({ type: 'move', playerIndex: this.playerIndex, frame: this.elapsedFrames });
    }
    return moved;
  }

  private isGrounded(piece: ActivePiece): boolean {
    return this.board.collides(piece.type, piece.x, piece.y - 1, piece.rotation);
  }

  private lockActivePiece(events: GameEvent[]): void {
    const piece = this.activePiece;
    if (!piece) return;

    // 1. Detect Spin BEFORE locking cells onto the board
    const spin = detectSpin(this.board, piece);

    // 2. Lock piece onto board & check Lock Out
    const lockOut = this.board.lockPiece(piece);
    this.activePiece = null;
    this.stats.piecesPlaced++;
    events.push({ type: 'lock', playerIndex: this.playerIndex, frame: this.elapsedFrames });

    // 3. Check full rows
    const fullRows = this.board.findFullRows();
    const linesCleared = fullRows.length;

    if (lockOut && linesCleared === 0) {
      this.phase = 'topout';
      events.push({ type: 'topout', playerIndex: this.playerIndex, frame: this.elapsedFrames });
      return;
    }

    if (linesCleared > 0) {
      // Simulate board post-clear to check Perfect Clear without prematurely removing animation rows
      const simBoard = this.board.clone();
      simBoard.clearFullRows();
      const isPerfectClear = simBoard.isEmpty();

      this.combo++;
      if (this.combo > this.stats.maxCombo) {
        this.stats.maxCombo = this.combo;
      }

      const atk = calculateAttack(
        piece.type,
        linesCleared,
        spin,
        this.backToBack,
        this.combo,
        isPerfectClear,
        this.elapsedFrames,
        this.ruleConfig,
      );

      // Update Back-to-Back state (line clear without difficult move breaks B2B)
      const wasB2B = this.backToBack && atk.isDifficult;
      this.backToBack = atk.isDifficult;

      // Update stats
      this.stats.linesCleared += linesCleared;
      if (spin === 'tspin') this.stats.tSpins++;
      else if (spin === 'tspin-mini') this.stats.tSpinMinis++;
      else if (spin === 'allspin') this.stats.allSpins++;
      if (linesCleared === 4 && spin !== 'tspin') this.stats.tetrises++;
      if (isPerfectClear) this.stats.perfectClears++;

      // Offsetting (cancel incoming garbage first, then send surplus)
      const { cancelled, remainingAttack } = this.garbageQueue.cancel(atk.totalAttack);
      this.stats.garbageCancelled += cancelled;
      this.stats.attackSent += remainingAttack;
      this.outgoingAttackThisTick = remainingAttack;
      if (remainingAttack > 0) {
        this.hasUnconfirmedSentAttacks = true;
      }

      const clearResult: ClearResult = {
        pieceType: piece.type,
        linesCleared,
        clearedRows: fullRows,
        spin,
        isBackToBack: wasB2B,
        combo: this.combo,
        isPerfectClear,
        baseAttack: atk.baseAttack,
        b2bAttack: atk.b2bAttack,
        comboAttack: atk.comboAttack,
        totalAttack: atk.totalAttack,
        cancelledGarbage: cancelled,
        sentGarbage: remainingAttack,
        callout: atk.callout,
      };

      this.lastClear = clearResult;
      this.lastClearFrame = this.elapsedFrames;

      const avgRow = fullRows.reduce((a, b) => a + b, 0) / fullRows.length;
      const originNormX = 0.5;
      const originNormY = Math.max(0.08, Math.min(0.95, 1 - (avgRow + 0.5) / 20));
      const accentColor = isPerfectClear
        ? '#facc15'
        : spin === 'tspin' || spin === 'tspin-mini'
          ? '#c084fc'
          : linesCleared >= 4
            ? '#38bdf8'
            : '#fb923c';

      events.push({
        type: 'line_clear',
        playerIndex: this.playerIndex,
        frame: this.elapsedFrames,
        gameKind: 'tetris',
        clear: clearResult,
        lines: linesCleared,
        originNormX,
        originNormY,
        accentColor,
      });

      if (isPerfectClear) {
        events.push({
          type: 'perfect_clear',
          playerIndex: this.playerIndex,
          frame: this.elapsedFrames,
          gameKind: 'tetris',
          clear: clearResult,
          originNormX,
          originNormY,
          accentColor: '#facc15',
        });
      }
      if (cancelled > 0) {
        events.push({
          type: 'garbage_cancelled',
          playerIndex: this.playerIndex,
          frame: this.elapsedFrames,
          gameKind: 'tetris',
          lines: cancelled,
          originNormX,
          originNormY,
          accentColor,
        });
      }
      if (remainingAttack > 0) {
        events.push({
          type: 'garbage_sent',
          playerIndex: this.playerIndex,
          frame: this.elapsedFrames,
          gameKind: 'tetris',
          lines: remainingAttack,
          originNormX,
          originNormY,
          accentColor,
        });
      }

      // Line Clear Delay (PPT2: 35 / 40 / 40 / 45F, Perfect Clear = 1F!)
      if (this.handlingConfig.lineClearDelayEnabled) {
        const delayFrames = isPerfectClear
          ? PPT2_PERFECT_CLEAR_DELAY_FRAMES
          : (PPT2_LINE_CLEAR_FRAMES[linesCleared] ?? 40);
        this.phase = 'line_clear';
        this.lineClearAnim = {
          rows: fullRows,
          totalFrames: delayFrames,
          remainingFrames: delayFrames,
        };
      } else {
        this.board.clearFullRows();
        if (this.riseReadyGarbage(events)) {
          return;
        }
        this.enterAreOrSpawn(events);
      }
    } else {
      // Non-clearing lock: end of any REN/stored attack streak -> confirm attacks sent to Puyo opponent!
      this.combo = -1;
      if (this.hasUnconfirmedSentAttacks) {
        this.attackConfirmThisTick = true;
        this.hasUnconfirmedSentAttacks = false;
      }
      if (spin === 'tspin' || spin === 'tspin-mini') {
        this.lastClear = {
          pieceType: piece.type,
          linesCleared: 0,
          clearedRows: [],
          spin,
          isBackToBack: false,
          combo: -1,
          isPerfectClear: false,
          baseAttack: 0,
          b2bAttack: 0,
          comboAttack: 0,
          totalAttack: 0,
          cancelledGarbage: 0,
          sentGarbage: 0,
          callout: spin === 'tspin' ? 'T-SPIN' : 'T-SPIN MINI',
        };
        this.lastClearFrame = this.elapsedFrames;
      }

      if (this.riseReadyGarbage(events)) {
        return;
      }

      this.enterAreOrSpawn(events);
    }
  }

  /**
   * Rise any confirmed & ready incoming garbage lines (up to cap).
   * Returns true if rising garbage caused an overflow Top Out.
   */
  private riseReadyGarbage(events: GameEvent[]): boolean {
    const segments = this.garbageQueue.popReady(
      this.ruleConfig.garbageCapPerLock,
      this.ruleConfig.garbageMessiness,
      this.garbageRng,
    );
    let totalRisen = 0;
    let overflowed = false;
    for (const seg of segments) {
      const ov = this.board.addGarbageLines(seg.lines, seg.holeCol);
      totalRisen += seg.lines;
      if (ov) overflowed = true;
    }
    if (totalRisen > 0) {
      this.stats.garbageReceived += totalRisen;
      events.push({
        type: 'garbage_received',
        playerIndex: this.playerIndex,
        frame: this.elapsedFrames,
        gameKind: 'tetris',
        lines: totalRisen,
      });
    }
    if (overflowed) {
      this.phase = 'topout';
      events.push({
        type: 'topout',
        playerIndex: this.playerIndex,
        frame: this.elapsedFrames,
        gameKind: 'tetris',
      });
      return true;
    }
    return false;
  }

  private enterAreOrSpawn(events: GameEvent[]): void {
    if (this.handlingConfig.are > 0) {
      this.phase = 'are';
      this.areTimer = this.handlingConfig.are;
    } else {
      if (this.spawnNextPiece(events)) {
        this.applyPostSpawnBuffers(events);
      }
    }
  }
}
