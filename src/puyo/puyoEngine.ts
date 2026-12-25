import { SeededRNG } from '../core/bag';
import { HandlingController } from '../core/handling';
import type { FrameInput, GameEvent, HandlingConfig, RuleConfig } from '../core/types';
import {
  calculatePuyoStepScore,
  getPuyoGravityForFrame,
  getPuyoTargetRate,
  PUYO_ALL_CLEAR_BONUS_SCORE,
  PUYO_ARE_FRAMES,
  PUYO_CHAIN_SETTLE_FRAMES,
  PUYO_CHIGIRI_SETTLE_FRAMES,
  PUYO_CHILD_OFFSET,
  PUYO_COLORS,
  PUYO_COLS,
  PUYO_FALL_GRAVITY,
  PUYO_FALL_MAX_VY,
  PUYO_GARBAGE_FALL_GRAVITY,
  PUYO_GARBAGE_FALL_MAX_VY,
  PUYO_GARBAGE_SETTLE_FRAMES,
  PUYO_LOCK_DELAY_FRAMES,
  PUYO_MAX_GARBAGE_DROP_PER_TURN,
  PUYO_MAX_LOCK_RESETS,
  PUYO_NEXT_COUNT,
  PUYO_POP_CHAIN1_FRAMES,
  PUYO_POP_CHAIN2_FRAMES,
  PUYO_QUICK_SETTLE_FRAMES,
  PUYO_QUICK_TURN_WINDOW_FRAMES,
  PUYO_SOFT_DROP_SPEED,
  PUYO_SPAWN_X,
  PUYO_SPAWN_Y,
  PUYO_VISIBLE_ROWS,
} from './constants';
import { PuyoBag } from './puyoBag';
import { PuyoBoard } from './puyoBoard';
import type {
  ActivePuyoPair,
  FallingPuyo,
  PuyoColor,
  PuyoPair,
  PuyoPhase,
  PuyoPopAnimState,
  PuyoRotation,
  PuyoStats,
} from './types';

interface PendingGarbageEntry {
  count: number;
  delayFrames: number;
  /** False while opponent's chain/combo is still running -> preview only, CANNOT drop yet! */
  confirmed: boolean;
}

/**
 * Deterministic 60Hz Puyo Puyo Tsu / Puyo Puyo Tetris 2 engine.
 * Features:
 * - Authentic two-stage garbage lock (preview during opponent chain -> confirmed ONLY on chain end!)
 * - Real 60fps gravity-driven falling animations for Ojama/garbage drops, chigiri splits, and chain drops
 * - Exact PPT2 chain pacing (~38F 1st pop, ~48F 2nd+ pop + smooth fall & settle + Quick speedup)
 * - Wall-kicks, floor-kicks, Quick Turn (double-tap 180° flip when trapped), 13th ghost row
 */
export class PuyoEngine {
  readonly gameKind = 'puyo' as const;
  readonly playerIndex: number;
  readonly board = new PuyoBoard();
  readonly handling = new HandlingController();

  bag: PuyoBag;
  garbageRng: SeededRNG;

  handlingConfig: HandlingConfig;
  ruleConfig: RuleConfig;

  phase: PuyoPhase = 'countdown';
  activePair: ActivePuyoPair | null = null;
  nextOverride: PuyoPair[] | null = null;

  countdownTimer = 0;
  areTimer = 0;
  phaseTimer = 0;
  gravityAccumulator = 0;
  elapsedFrames = 0;
  spawnCounter = 0;

  /** Chain & scoring state */
  currentChain = 0;
  popAnim: PuyoPopAnimState | null = null;
  scoreRemainder = 0;
  allClearBonusPending = false;
  dropBonusScore = 0;

  /** Real-time animated falling puyos (garbage drops, chigiri, chain gravity falls) */
  fallingPuyos: FallingPuyo[] = [];
  private garbageImpactPlayed = false;
  private pendingGarbageBatchCount = 0;

  /** Pending incoming nuisance queue (two-stage unconfirmed -> confirmed!) */
  private incomingQueue: PendingGarbageEntry[] = [];
  /** Outgoing nuisance puyos generated on this exact tick (sent as unconfirmed preview!) */
  outgoingAttackThisTick = 0;
  /** True on the exact tick a chain COMPLETELY finishes -> confirms all pending nuisance on opponent! */
  attackConfirmThisTick = false;
  private sentUnconfirmedInCurrentChain = false;

  /** Mirror overrides for remote online display */
  remotePendingOverride: number | null = null;
  remoteReadyOverride: number | null = null;

  lastChainStep = 0;
  lastChainFrame = -999;

  stats: PuyoStats = {
    pairsPlaced: 0,
    puyosPopped: 0,
    maxChain: 0,
    totalChains: 0,
    nuisanceSent: 0,
    nuisanceReceived: 0,
    nuisanceCancelled: 0,
    allClears: 0,
    score: 0,
    framesPlayed: 0,
  };

  constructor(
    playerIndex: number,
    seed: number,
    handlingConfig: HandlingConfig,
    ruleConfig: RuleConfig,
  ) {
    this.playerIndex = playerIndex;
    this.bag = new PuyoBag(seed);
    this.garbageRng = new SeededRNG(seed ^ (0x85ebca6b * (playerIndex + 1)));
    this.handlingConfig = { ...handlingConfig };
    this.ruleConfig = { ...ruleConfig };
  }

  reset(seed: number, countdownFrames = 180): void {
    this.board.clear();
    this.handling.reset();
    this.bag = new PuyoBag(seed);
    this.garbageRng = new SeededRNG(seed ^ (0x85ebca6b * (this.playerIndex + 1)));

    this.activePair = null;
    this.nextOverride = null;
    this.areTimer = 0;
    this.phaseTimer = 0;
    this.gravityAccumulator = 0;
    this.elapsedFrames = 0;
    this.spawnCounter = 0;

    this.currentChain = 0;
    this.popAnim = null;
    this.scoreRemainder = 0;
    this.allClearBonusPending = false;
    this.dropBonusScore = 0;
    this.fallingPuyos = [];
    this.garbageImpactPlayed = false;
    this.pendingGarbageBatchCount = 0;

    this.incomingQueue = [];
    this.outgoingAttackThisTick = 0;
    this.attackConfirmThisTick = false;
    this.sentUnconfirmedInCurrentChain = false;
    this.remotePendingOverride = null;
    this.remoteReadyOverride = null;
    this.lastChainStep = 0;
    this.lastChainFrame = -999;

    this.stats = {
      pairsPlaced: 0,
      puyosPopped: 0,
      maxChain: 0,
      totalChains: 0,
      nuisanceSent: 0,
      nuisanceReceived: 0,
      nuisanceCancelled: 0,
      allClears: 0,
      score: 0,
      framesPlayed: 0,
    };

    if (countdownFrames > 0) {
      this.phase = 'countdown';
      this.countdownTimer = countdownFrames;
    } else {
      this.countdownTimer = 0;
      this.spawnNextPair([]);
    }
  }

  getNextQueue(count = PUYO_NEXT_COUNT): PuyoPair[] {
    if (this.nextOverride) {
      return this.nextOverride.slice(0, count);
    }
    return this.bag.peek(count);
  }

  /** Total pending nuisance (unconfirmed preview + confirmed waiting) shown in Garbage Tray */
  getTotalPendingGarbage(): number {
    if (this.remotePendingOverride !== null) return this.remotePendingOverride;
    let s = 0;
    for (let i = 0; i < this.incomingQueue.length; i++) s += this.incomingQueue[i].count;
    return s;
  }

  /** Total CONFIRMED nuisance whose opponent chain has finished (turns tray urgent red!) */
  getConfirmedGarbage(): number {
    if (this.remoteReadyOverride !== null) return this.remoteReadyOverride;
    let s = 0;
    for (let i = 0; i < this.incomingQueue.length; i++) {
      if (this.incomingQueue[i].confirmed) s += this.incomingQueue[i].count;
    }
    return s;
  }

  /** Confirmed nuisance whose brief arrival window elapsed and WILL drop on next non-chaining turn */
  getReadyGarbage(): number {
    if (this.remoteReadyOverride !== null) return this.remoteReadyOverride;
    let s = 0;
    for (let i = 0; i < this.incomingQueue.length; i++) {
      if (this.incomingQueue[i].confirmed && this.incomingQueue[i].delayFrames <= 0) {
        s += this.incomingQueue[i].count;
      }
    }
    return s;
  }

  /**
   * Receive incoming nuisance from opponent.
   * When `confirmed = false` (during opponent's chain/REN), it displays in the tray and CAN be
   * offset/cancelled, but will NEVER drop onto the board until `confirmIncomingGarbage()` is called!
   */
  receiveGarbage(nuisanceCount: number, confirmed = false): void {
    if (nuisanceCount <= 0 || this.phase === 'topout') return;
    this.incomingQueue.push({
      count: nuisanceCount,
      delayFrames: confirmed ? Math.min(18, this.ruleConfig.garbageDelayFrames) : 12,
      confirmed,
    });
  }

  /** Called by MatchEngine / OnlineSync the instant the opponent's chain or REN finishes! */
  confirmIncomingGarbage(): void {
    for (let i = 0; i < this.incomingQueue.length; i++) {
      if (!this.incomingQueue[i].confirmed) {
        this.incomingQueue[i].confirmed = true;
        // Brief 12F grace so final flying orb visibly lands in tray before drop!
        this.incomingQueue[i].delayFrames = 12;
      }
    }
  }

  private cancelIncomingGarbage(attackNuisance: number): { cancelled: number; remaining: number } {
    let rem = attackNuisance;
    let cancelled = 0;
    while (rem > 0 && this.incomingQueue.length > 0) {
      const head = this.incomingQueue[0];
      if (head.count <= rem) {
        rem -= head.count;
        cancelled += head.count;
        this.incomingQueue.shift();
      } else {
        head.count -= rem;
        cancelled += rem;
        rem = 0;
      }
    }
    return { cancelled, remaining: rem };
  }

  private popReadyGarbage(cap: number): number {
    let taken = 0;
    while (
      taken < cap &&
      this.incomingQueue.length > 0 &&
      this.incomingQueue[0].confirmed &&
      this.incomingQueue[0].delayFrames <= 0
    ) {
      const head = this.incomingQueue[0];
      const take = Math.min(head.count, cap - taken);
      head.count -= take;
      taken += take;
      if (head.count <= 0) {
        this.incomingQueue.shift();
      }
    }
    return taken;
  }

  /** Returns active pair with smooth sub-cell visual Y glide + exact ghost landing spots */
  getDisplayPair(): {
    pair: ActivePuyoPair;
    visualAxisY: number;
    visualChildY: number;
    axisGhostY: number;
    childGhostY: number;
    childX: number;
    childY: number;
  } | null {
    if (this.phase !== 'active' || !this.activePair) return null;
    const p = this.activePair;
    const [dx, dy] = PUYO_CHILD_OFFSET[p.rotation];
    const cx = p.x + dx;
    const cy = p.y + dy;

    let axisGhostY = this.board.getColumnHeight(p.x);
    let childGhostY = this.board.getColumnHeight(cx);
    if (p.x === cx) {
      if (p.rotation === 0) {
        childGhostY = axisGhostY + 1;
      } else {
        axisGhostY = childGhostY + 1;
      }
    }

    const subOffset = this.isPairGrounded(p) ? 0 : Math.min(0.95, Math.max(0, this.gravityAccumulator));
    const visualAxisY = Math.max(axisGhostY, p.y - subOffset);
    const visualChildY = Math.max(childGhostY, cy - subOffset);

    return {
      pair: p,
      visualAxisY,
      visualChildY,
      axisGhostY,
      childGhostY,
      childX: cx,
      childY: cy,
    };
  }

  tick(input: FrameInput): GameEvent[] {
    const events: GameEvent[] = [];
    this.outgoingAttackThisTick = 0;
    this.attackConfirmThisTick = false;

    if (this.phase === 'topout') return events;

    if (this.phase === 'countdown') {
      this.handling.updateHorizontal(input, this.handlingConfig, false, false);
      this.countdownTimer--;
      if (this.countdownTimer <= 0) {
        this.spawnNextPair(events);
      }
      return events;
    }

    this.elapsedFrames++;
    this.stats.framesPlayed++;
    // Only CONFIRMED incoming garbage counts down its arrival grace timer!
    for (let i = 0; i < this.incomingQueue.length; i++) {
      if (this.incomingQueue[i].confirmed && this.incomingQueue[i].delayFrames > 0) {
        this.incomingQueue[i].delayFrames--;
      }
    }

    // 1. Chigiri (smooth gravity fall of split puyo)
    if (this.phase === 'chigiri') {
      this.handling.updateHorizontal(input, this.handlingConfig, false, false);
      const stillFalling = this.stepFallingPuyos(PUYO_FALL_GRAVITY, PUYO_FALL_MAX_VY, false, events);
      if (!stillFalling) {
        this.phaseTimer--;
        if (this.phaseTimer <= 0) {
          this.fallingPuyos = [];
          this.beginChainCheck(events);
        }
      }
      return events;
    }

    // 2. Chain Pop Animation (PPT2-faithful ~38F 1st chain, ~48F 2nd+ chain!)
    if (this.phase === 'chain_pop') {
      this.handling.updateHorizontal(input, this.handlingConfig, false, false);
      if (this.popAnim) {
        this.popAnim.remainingFrames--;
        if (this.popAnim.remainingFrames <= 0) {
          this.board.clearCells(this.popAnim.cells);
          this.popAnim = null;

          const falls = this.board.extractGravityFalls();
          this.fallingPuyos = falls;
          this.phase = 'chain_fall';
          // Official Tsu / PPT2 Quick mechanic: 0 puyos falling uses shorter settle!
          this.phaseTimer = falls.length > 0 ? PUYO_CHAIN_SETTLE_FRAMES : PUYO_QUICK_SETTLE_FRAMES;
        }
      }
      return events;
    }

    // 3. Post-Pop Chain Gravity Fall (smooth real gravity + jelly bounce settle!)
    if (this.phase === 'chain_fall') {
      this.handling.updateHorizontal(input, this.handlingConfig, false, false);
      const stillFalling = this.stepFallingPuyos(PUYO_FALL_GRAVITY, PUYO_FALL_MAX_VY, false, events);
      if (!stillFalling) {
        this.phaseTimer--;
        if (this.phaseTimer <= 0) {
          this.fallingPuyos = [];
          this.beginChainCheck(events);
        }
      }
      return events;
    }

    // 4. Incoming Garbage Fall (smooth cascading Ojama rain from above the sky!)
    if (this.phase === 'garbage_fall') {
      this.handling.updateHorizontal(input, this.handlingConfig, false, false);
      const stillFalling = this.stepFallingPuyos(
        PUYO_GARBAGE_FALL_GRAVITY,
        PUYO_GARBAGE_FALL_MAX_VY,
        true,
        events,
      );
      if (!stillFalling) {
        this.phaseTimer--;
        if (this.phaseTimer <= 0) {
          this.fallingPuyos = [];
          if (this.board.isDead()) {
            this.triggerTopOut(events);
          } else {
            this.enterAreOrSpawn(events);
          }
        }
      }
      return events;
    }

    // 5. ARE (Entry Delay — PPT2 12F with last-3F input leniency & DAS preservation!)
    if (this.phase === 'are') {
      this.handling.updateHorizontal(input, this.handlingConfig, false, false);
      this.handling.recordPreSpawnInputs(
        input,
        this.handlingConfig,
        false,
        true,
        this.areTimer,
      );
      this.areTimer--;
      if (this.areTimer <= 0) {
        if (this.spawnNextPair(events)) {
          const buf = this.handling.consumeBuffers();
          if (buf.rotation === 1 || buf.rotation === 3) {
            this.performRotation(buf.rotation, events);
          }
          if (buf.shift !== 0) {
            this.tryHorizontalShift(buf.shift, events);
          } else if (this.handling.dasCharged && this.handling.dasDir !== 0) {
            const dx = this.handlingConfig.arr === 0 ? this.handling.dasDir * 6 : this.handling.dasDir;
            this.tryHorizontalShift(dx, events);
            this.handling.arrTimer = 0;
          }
        }
      }
      return events;
    }

    // 6. Active Pair Manipulation
    if (this.phase === 'active' && this.activePair) {
      this.stepActivePair(input, events);
    }

    return events;
  }

  /**
   * Advance all animated falling puyos by 1 frame (60Hz).
   * Writes each puyo into `this.board` the exact frame it touches `toY`, triggers bounce,
   * and returns `true` while any puyo is still airborne.
   */
  private stepFallingPuyos(
    gravity: number,
    maxVy: number,
    isGarbageBatch: boolean,
    events: GameEvent[],
  ): boolean {
    let anyAirborne = false;
    let newlyLanded = 0;

    for (let i = 0; i < this.fallingPuyos.length; i++) {
      const fp = this.fallingPuyos[i];
      if (fp.landed) {
        if (fp.bounceFrames > 0) fp.bounceFrames--;
        continue;
      }

      if (fp.delayFrames > 0) {
        fp.delayFrames--;
        anyAirborne = true;
        continue;
      }

      fp.vy = Math.min(maxVy, fp.vy + gravity);
      fp.y -= fp.vy;

      if (fp.y <= fp.toY) {
        fp.y = fp.toY;
        fp.vy = 0;
        fp.landed = true;
        fp.bounceFrames = 8;
        this.board.set(fp.x, fp.toY, fp.color);
        newlyLanded++;
      } else {
        anyAirborne = true;
      }
    }

    if (newlyLanded > 0) {
      if (isGarbageBatch && !this.garbageImpactPlayed) {
        this.garbageImpactPlayed = true;
        this.stats.nuisanceReceived += this.pendingGarbageBatchCount;
        events.push({
          type: 'garbage_received',
          playerIndex: this.playerIndex,
          frame: this.elapsedFrames,
          gameKind: 'puyo',
          lines: this.pendingGarbageBatchCount,
        });
      } else if (!isGarbageBatch && !anyAirborne) {
        events.push({
          type: 'lock',
          playerIndex: this.playerIndex,
          frame: this.elapsedFrames,
          gameKind: 'puyo',
        });
      }
    }

    return anyAirborne;
  }

  private pairCollides(x: number, y: number, rot: PuyoRotation): boolean {
    if (this.board.isOccupied(x, y)) return true;
    const [dx, dy] = PUYO_CHILD_OFFSET[rot];
    return this.board.isOccupied(x + dx, y + dy);
  }

  private isPairGrounded(p: ActivePuyoPair): boolean {
    return this.pairCollides(p.x, p.y - 1, p.rotation);
  }

  private spawnNextPair(events: GameEvent[]): boolean {
    if (this.board.isDead()) {
      this.triggerTopOut(events);
      return false;
    }
    const next = this.bag.pop();
    this.activePair = {
      axis: next.axis,
      child: next.child,
      x: PUYO_SPAWN_X,
      y: PUYO_SPAWN_Y,
      rotation: 0,
      lockTimer: 0,
      lockResets: 0,
      quickTurnTimer: 0,
      quickTurnDir: 0,
    };
    this.currentChain = 0;
    this.sentUnconfirmedInCurrentChain = false;
    this.dropBonusScore = 0;
    this.gravityAccumulator = 0;
    this.phase = 'active';
    this.spawnCounter++;
    return true;
  }

  private stepActivePair(input: FrameInput, events: GameEvent[]): void {
    const p = this.activePair!;
    if (p.quickTurnTimer > 0) p.quickTurnTimer--;

    // 1. Rotation (CW / CCW with wall-kick, floor-kick, and Quick Turn)
    if (input.rotateCW) {
      this.performRotation(1, events);
    } else if (input.rotateCCW) {
      this.performRotation(3, events);
    }

    // 2. Horizontal shift
    const horiz = this.handling.updateHorizontal(input, this.handlingConfig, true, false);
    if (horiz.deltaX !== 0) {
      this.tryHorizontalShift(horiz.deltaX, events);
    }

    // 3. Optional Hard Drop (Quick Drop, enabled via Rules -> puyoHardDrop)
    if (this.ruleConfig.puyoHardDrop && input.hardDrop) {
      let dropped = 0;
      while (!this.isPairGrounded(p)) {
        p.y--;
        dropped++;
      }
      this.dropBonusScore += dropped;
      events.push({
        type: 'hard_drop',
        playerIndex: this.playerIndex,
        frame: this.elapsedFrames,
        gameKind: 'puyo',
      });
      this.lockActivePair(events);
      return;
    }

    // 4. Gravity & Fast Soft Drop (PPT2 Puyo: 1.0G crisp soft drop!)
    const baseG = getPuyoGravityForFrame(this.elapsedFrames);
    const effG = input.softDrop
      ? Math.max(PUYO_SOFT_DROP_SPEED, this.handlingConfig.softDropSpeed)
      : baseG;

    if (!this.isPairGrounded(p)) {
      this.gravityAccumulator += effG;
      while (this.gravityAccumulator >= 1 && !this.isPairGrounded(p)) {
        p.y--;
        this.gravityAccumulator -= 1;
        if (input.softDrop) {
          this.dropBonusScore += 1;
        }
      }
      if (this.isPairGrounded(p)) {
        this.gravityAccumulator = 0;
        if (input.softDrop) {
          // PPT2 Puyo feel: holding Down on ground locks briskly (~2F) without feeling sticky
          p.lockTimer += 14;
        }
      }
    } else {
      this.gravityAccumulator = 0;
      p.lockTimer += input.softDrop ? 14 : 1;
    }

    if (
      this.isPairGrounded(p) &&
      (p.lockTimer >= PUYO_LOCK_DELAY_FRAMES || p.lockResets >= PUYO_MAX_LOCK_RESETS)
    ) {
      this.lockActivePair(events);
    }
  }

  private performRotation(delta: 1 | 3, events: GameEvent[]): boolean {
    const p = this.activePair;
    if (!p) return false;
    const to = ((p.rotation + delta) % 4) as PuyoRotation;
    const wasGrounded = this.isPairGrounded(p);

    if (!this.pairCollides(p.x, p.y, to)) {
      p.rotation = to;
      p.quickTurnTimer = 0;
      this.onSuccessfulAdjust(p, wasGrounded);
      events.push({ type: 'rotate', playerIndex: this.playerIndex, frame: this.elapsedFrames, gameKind: 'puyo' });
      return true;
    }

    const kicks: Array<[number, number]> = [];
    if (to === 1) {
      kicks.push([-1, 0], [0, 1], [-1, 1]);
    } else if (to === 3) {
      kicks.push([1, 0], [0, 1], [1, 1]);
    } else if (to === 2) {
      kicks.push([0, 1]);
    } else if (to === 0) {
      kicks.push([0, -1]);
    }

    for (const [kx, ky] of kicks) {
      if (!this.pairCollides(p.x + kx, p.y + ky, to)) {
        p.x += kx;
        p.y += ky;
        p.rotation = to;
        p.quickTurnTimer = 0;
        this.onSuccessfulAdjust(p, wasGrounded);
        events.push({ type: 'rotate', playerIndex: this.playerIndex, frame: this.elapsedFrames, gameKind: 'puyo' });
        return true;
      }
    }

    // Authentic Quick Turn (double-tap when horizontally squeezed flips 180° vertically!)
    if (p.rotation === 0 || p.rotation === 2) {
      if (p.quickTurnTimer > 0) {
        const flipped = ((p.rotation + 2) % 4) as PuyoRotation;
        if (!this.pairCollides(p.x, p.y, flipped)) {
          p.rotation = flipped;
        } else if (flipped === 2 && !this.pairCollides(p.x, p.y + 1, flipped)) {
          p.y += 1;
          p.rotation = flipped;
        } else if (flipped === 0 && !this.pairCollides(p.x, p.y - 1, flipped)) {
          p.y -= 1;
          p.rotation = flipped;
        } else {
          return false;
        }
        p.quickTurnTimer = 0;
        this.onSuccessfulAdjust(p, wasGrounded);
        events.push({ type: 'rotate', playerIndex: this.playerIndex, frame: this.elapsedFrames, gameKind: 'puyo' });
        return true;
      } else {
        p.quickTurnTimer = PUYO_QUICK_TURN_WINDOW_FRAMES;
        p.quickTurnDir = delta;
      }
    }

    return false;
  }

  private onSuccessfulAdjust(p: ActivePuyoPair, wasGrounded: boolean): void {
    if (wasGrounded || this.isPairGrounded(p)) {
      if (p.lockResets < PUYO_MAX_LOCK_RESETS) {
        p.lockTimer = 0;
        p.lockResets++;
      }
    }
  }

  private tryHorizontalShift(deltaX: number, events: GameEvent[]): boolean {
    const p = this.activePair;
    if (!p || deltaX === 0) return false;
    const dir = deltaX > 0 ? 1 : -1;
    const steps = Math.abs(deltaX);
    let moved = false;

    for (let i = 0; i < steps; i++) {
      if (!this.pairCollides(p.x + dir, p.y, p.rotation)) {
        const wasGrounded = this.isPairGrounded(p);
        p.x += dir;
        moved = true;
        this.onSuccessfulAdjust(p, wasGrounded);
      } else {
        break;
      }
    }

    if (moved) {
      events.push({ type: 'move', playerIndex: this.playerIndex, frame: this.elapsedFrames, gameKind: 'puyo' });
    }
    return moved;
  }

  private lockActivePair(events: GameEvent[]): void {
    const p = this.activePair;
    if (!p) return;

    const [dx, dy] = PUYO_CHILD_OFFSET[p.rotation];
    const cx = p.x + dx;
    const cy = p.y + dy;

    this.board.set(p.x, p.y, p.axis);
    this.board.set(cx, cy, p.child);
    this.activePair = null;
    this.stats.pairsPlaced++;

    events.push({
      type: 'lock',
      playerIndex: this.playerIndex,
      frame: this.elapsedFrames,
      gameKind: 'puyo',
    });

    // Extract any floating puyo (chigiri split) into smooth real-time falling physics!
    const falls = this.board.extractGravityFalls();
    if (falls.length > 0) {
      this.fallingPuyos = falls;
      this.phase = 'chigiri';
      this.phaseTimer = PUYO_CHIGIRI_SETTLE_FRAMES;
    } else {
      this.beginChainCheck(events);
    }
  }

  private beginChainCheck(events: GameEvent[]): void {
    const pop = this.board.findPoppingGroups();
    if (!pop) {
      // ===== CHAIN COMPLETE (or non-chaining placement) =====
      if (this.currentChain > 0) {
        // Confirm all nuisance sent during this chain so opponent's tray NOW locks in!
        if (this.sentUnconfirmedInCurrentChain) {
          this.attackConfirmThisTick = true;
          this.sentUnconfirmedInCurrentChain = false;
        }
        if (this.board.isEmpty()) {
          this.allClearBonusPending = true;
          this.stats.allClears++;
          events.push({
            type: 'puyo_all_clear',
            playerIndex: this.playerIndex,
            frame: this.elapsedFrames,
            gameKind: 'puyo',
          });
        }
      }

      // Official Puyo Tsu / PPT2 rule:
      // Whether this turn chained or not, if CONFIRMED & READY incoming garbage still remains
      // (i.e. failed to fully offset it), the remaining garbage drops IMMEDIATELY right now (up to 30)!
      const ready = this.getReadyGarbage();
      if (ready > 0) {
        const toDrop = this.popReadyGarbage(PUYO_MAX_GARBAGE_DROP_PER_TURN);
        const plannedFalls = this.board.planGarbageFalls(toDrop, this.garbageRng);
        if (plannedFalls.length > 0) {
          this.fallingPuyos = plannedFalls;
          this.garbageImpactPlayed = false;
          this.pendingGarbageBatchCount = plannedFalls.length;
          this.phase = 'garbage_fall';
          this.phaseTimer = PUYO_GARBAGE_SETTLE_FRAMES;
          return;
        }
      }

      if (this.board.isDead()) {
        this.triggerTopOut(events);
      } else {
        this.enterAreOrSpawn(events);
      }
      return;
    }

    // ===== CHAIN STEP IGNITED! =====
    this.currentChain++;
    if (this.currentChain > this.stats.maxChain) {
      this.stats.maxChain = this.currentChain;
    }
    this.stats.totalChains++;
    this.lastChainStep = this.currentChain;
    this.lastChainFrame = this.elapsedFrames;

    const colorPoppedCount = pop.poppedCells.length - pop.garbagePopped;
    this.stats.puyosPopped += colorPoppedCount;

    let stepScore = calculatePuyoStepScore(this.currentChain, pop.groupSizes, pop.distinctColors);
    if (this.currentChain === 1) {
      stepScore += this.dropBonusScore;
      this.dropBonusScore = 0;
      if (this.allClearBonusPending) {
        stepScore += PUYO_ALL_CLEAR_BONUS_SCORE;
        this.allClearBonusPending = false;
      }
    }
    this.stats.score += stepScore;

    const rate = getPuyoTargetRate(this.elapsedFrames, this.ruleConfig.marginTimeSeconds);
    const totalPts = stepScore + this.scoreRemainder;
    const rawNuisance = Math.floor(totalPts / rate);
    this.scoreRemainder = totalPts % rate;

    const originNormX = (pop.centerX + 0.5) / PUYO_COLS;
    const originNormY = 1 - (pop.centerY + 0.5) / PUYO_VISIBLE_ROWS;
    const accentColor = PUYO_COLORS[pop.primaryColor as PuyoColor].fill;

    events.push({
      type: 'puyo_chain',
      playerIndex: this.playerIndex,
      frame: this.elapsedFrames,
      gameKind: 'puyo',
      chainStep: this.currentChain,
      puyoPopped: colorPoppedCount,
      originNormX,
      originNormY,
      accentColor,
    });

    if (rawNuisance > 0) {
      const { cancelled, remaining } = this.cancelIncomingGarbage(rawNuisance);
      if (cancelled > 0) {
        this.stats.nuisanceCancelled += cancelled;
        events.push({
          type: 'garbage_cancelled',
          playerIndex: this.playerIndex,
          frame: this.elapsedFrames,
          gameKind: 'puyo',
          lines: cancelled,
          originNormX,
          originNormY,
          accentColor,
        });
      }
      if (remaining > 0) {
        this.stats.nuisanceSent += remaining;
        this.outgoingAttackThisTick += remaining;
        this.sentUnconfirmedInCurrentChain = true;
        events.push({
          type: 'garbage_sent',
          playerIndex: this.playerIndex,
          frame: this.elapsedFrames,
          gameKind: 'puyo',
          lines: remaining,
          chainStep: this.currentChain,
          originNormX,
          originNormY,
          accentColor,
        });
      }
    }

    // PPT2-faithful pop duration: shorter on chain 1 (~38F), dramatic readable blink+pop on chain 2+ (~48F)
    const popFrames = this.currentChain === 1 ? PUYO_POP_CHAIN1_FRAMES : PUYO_POP_CHAIN2_FRAMES;
    this.phase = 'chain_pop';
    this.popAnim = {
      cells: pop.poppedCells,
      chainStep: this.currentChain,
      totalFrames: popFrames,
      remainingFrames: popFrames,
    };
  }

  private enterAreOrSpawn(events: GameEvent[]): void {
    const are = this.handlingConfig.are > 0 ? Math.max(this.handlingConfig.are, PUYO_ARE_FRAMES) : 0;
    if (are > 0) {
      this.phase = 'are';
      this.areTimer = are;
    } else {
      this.spawnNextPair(events);
    }
  }

  private triggerTopOut(events: GameEvent[]): void {
    this.phase = 'topout';
    this.activePair = null;
    this.fallingPuyos = [];
    events.push({
      type: 'topout',
      playerIndex: this.playerIndex,
      frame: this.elapsedFrames,
      gameKind: 'puyo',
    });
  }
}
