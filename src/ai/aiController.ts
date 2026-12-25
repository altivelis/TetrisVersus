import { NEXT_PREVIEW_COUNT } from '../core/constants';
import type { SlotEngine } from '../core/matchEngine';
import type { PlayerEngine } from '../core/playerEngine';
import { createEmptyInput, type FrameInput } from '../core/types';
import { findBestMove, type SearchPlan, type SearchRequest } from './beamSearch';
import { getDifficultyProfile, type DifficultyProfile } from './difficulty';
import type { AiAction } from './pathfinder';
import type { WorkerInboundMessage, WorkerOutboundMessage } from './ai.worker';

/**
 * Orchestrates CPU gameplay: sends snapshots to the Web Worker (with sync fallback in Node/tests),
 * then paces the returned SRS action sequence as real FrameInputs subject to identical PPT2 physics!
 */
export class AiController {
  private worker: Worker | null = null;
  private profile: DifficultyProfile;

  private requestCounter = 0;
  private pendingSpawnCounter = -1;
  private activePlan: SearchPlan | null = null;
  private actionIndex = 0;
  private holdSubmitted = false;

  /** Frame pacing state */
  private reactionCountdown = 0;
  private actionCooldown = 0;
  private softDropTargetY: number | null = null;

  /** Running PPS regulator so actual PPS matches targetPps cleanly */
  private pieceStartFrame = 0;
  private lastSpawnSeen = -1;

  constructor(level: number, speedOverridePps?: number | null, useWorker = true) {
    this.profile = getDifficultyProfile(level, speedOverridePps);
    if (useWorker && typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('./ai.worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (e: MessageEvent<WorkerOutboundMessage>) => {
          if (e.data.type === 'plan') {
            this.onPlanReceived(e.data.payload);
          }
        };
      } catch {
        this.worker = null;
      }
    }
  }

  setDifficulty(level: number, speedOverridePps?: number | null): void {
    this.profile = getDifficultyProfile(level, speedOverridePps);
  }

  getProfile(): DifficultyProfile {
    return this.profile;
  }

  reset(): void {
    this.pendingSpawnCounter = -1;
    this.activePlan = null;
    this.actionIndex = 0;
    this.holdSubmitted = false;
    this.reactionCountdown = 0;
    this.actionCooldown = 0;
    this.softDropTargetY = null;
    this.pieceStartFrame = 0;
    this.lastSpawnSeen = -1;
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private onPlanReceived(plan: SearchPlan): void {
    if (plan.spawnCounter !== this.pendingSpawnCounter) {
      return; // Stale plan from a previous piece
    }
    this.activePlan = plan;
    this.actionIndex = 0;
    this.holdSubmitted = false;
    this.softDropTargetY = null;
  }

  /**
   * Produce the CPU's FrameInput for this exact 60Hz tick.
   */
  getInput(cpuPlayer: PlayerEngine, opponentPlayer: SlotEngine): FrameInput {
    const input = createEmptyInput();

    if (cpuPlayer.phase !== 'active' || !cpuPlayer.activePiece) {
      return input;
    }

    // Detect brand new spawned piece -> request plan!
    if (cpuPlayer.spawnCounter !== this.lastSpawnSeen) {
      this.lastSpawnSeen = cpuPlayer.spawnCounter;
      this.activePlan = null;
      this.actionIndex = 0;
      this.holdSubmitted = false;
      this.softDropTargetY = null;
      this.pieceStartFrame = cpuPlayer.elapsedFrames;

      // Reaction delay with mild natural jitter at lower levels
      const jitter =
        this.profile.level < 85
          ? Math.floor((Math.random() - 0.5) * Math.min(8, this.profile.reactionDelayFrames * 0.4))
          : 0;
      this.reactionCountdown = Math.max(0, this.profile.reactionDelayFrames + jitter);
      this.actionCooldown = 0;

      this.requestPlan(cpuPlayer, opponentPlayer);
    }

    if (!this.activePlan) {
      return input; // Still waiting ~2-8ms for worker response
    }

    // Wait initial reaction delay
    if (this.reactionCountdown > 0) {
      this.reactionCountdown--;
      return input;
    }

    // Step 1: If plan starts with Hold, press Hold once
    if (this.activePlan.useHold && !this.holdSubmitted) {
      this.holdSubmitted = true;
      input.hold = true;
      this.actionCooldown = this.profile.inputIntervalFrames;
      return input;
    }

    // Safety check: if current piece type doesn't match targetPiece (e.g. unexpected hold), replan
    if (cpuPlayer.activePiece.type !== this.activePlan.targetPiece) {
      this.activePlan = null;
      this.requestPlan(cpuPlayer, opponentPlayer);
      return input;
    }

    // Handle active multi-row soft-drop segment cleanly (waits for actual PPT2 gravity/SD to reach target Y!)
    if (this.softDropTargetY !== null) {
      if (cpuPlayer.activePiece.y > this.softDropTargetY) {
        // Also stop if grounded early (unexpected obstacle)
        if (!cpuPlayer.board.collides(
          cpuPlayer.activePiece.type,
          cpuPlayer.activePiece.x,
          cpuPlayer.activePiece.y - 1,
          cpuPlayer.activePiece.rotation,
        )) {
          input.softDrop = true;
          return input;
        }
      }
      this.softDropTargetY = null;
    }

    if (this.actionCooldown > 0) {
      this.actionCooldown--;
      return input;
    }

    const actions = this.activePlan.actions;
    if (this.actionIndex >= actions.length) {
      input.hardDrop = true;
      return input;
    }

    const nextAct: AiAction = actions[this.actionIndex];

    // If next action is hardDrop, enforce target PPS budget so CPU doesn't exceed its difficulty PPS
    if (nextAct === 'hardDrop') {
      // At Pro levels (>= 3.0 PPS), drop immediately once positioned since PPT2 ARE + LCD already caps max PPS
      const minFramesForPiece =
        this.profile.targetPps >= 3.0
          ? 0
          : Math.max(1, Math.round(60 / this.profile.targetPps - cpuPlayer.handlingConfig.are - 2));
      const spent = cpuPlayer.elapsedFrames - this.pieceStartFrame;
      if (spent < minFramesForPiece) {
        return input; // Pace naturally to match target PPS!
      }
      input.hardDrop = true;
      this.actionIndex++;
      return input;
    }

    // Exact target-Y Soft Drop (100% immune to gravity drift!)
    if (typeof nextAct === 'object' && nextAct.type === 'softDropTo') {
      this.actionIndex++;
      if (cpuPlayer.activePiece.y > nextAct.y) {
        this.softDropTargetY = nextAct.y;
        input.softDrop = true;
      }
      return input;
    }

    // Emit discrete movement / rotation action
    switch (nextAct) {
      case 'left':
        input.leftPressed = true;
        break;
      case 'right':
        input.rightPressed = true;
        break;
      case 'cw':
        input.rotateCW = true;
        break;
      case 'ccw':
        input.rotateCCW = true;
        break;
      case '180':
        input.rotate180 = true;
        break;
    }

    this.actionIndex++;

    // At Pro levels (>= 2.8 PPS), allow combining a rotation + horizontal shift on the same frame
    // just like human players do!
    if (
      this.profile.level >= 88 &&
      this.actionIndex < actions.length &&
      (nextAct === 'cw' || nextAct === 'ccw') &&
      (actions[this.actionIndex] === 'left' || actions[this.actionIndex] === 'right')
    ) {
      const paired = actions[this.actionIndex];
      if (paired === 'left') input.leftPressed = true;
      else if (paired === 'right') input.rightPressed = true;
      this.actionIndex++;
    }

    this.actionCooldown = Math.max(0, this.profile.inputIntervalFrames - 1);
    return input;
  }

  private requestPlan(cpuPlayer: PlayerEngine, opponentPlayer: SlotEngine): void {
    if (!cpuPlayer.activePiece) return;
    const rawOppH = opponentPlayer.board.getMaxHeight();
    const scaledOppH =
      opponentPlayer.gameKind === 'puyo' ? Math.round((rawOppH / 12) * 20) : rawOppH;
    const req: SearchRequest = {
      requestId: ++this.requestCounter,
      spawnCounter: cpuPlayer.spawnCounter,
      rows: cpuPlayer.board.toBitboard(),
      activeType: cpuPlayer.activePiece.type,
      holdPiece: cpuPlayer.holdPiece,
      holdUsed: cpuPlayer.holdUsedThisTurn,
      nextQueue: cpuPlayer.getNextQueue(NEXT_PREVIEW_COUNT),
      backToBack: cpuPlayer.backToBack,
      combo: cpuPlayer.combo,
      elapsedFrames: cpuPlayer.elapsedFrames,
      pendingGarbage: cpuPlayer.garbageQueue.getTotalPending(),
      readyGarbage: cpuPlayer.garbageQueue.getReadyLines(),
      opponentMaxHeight: scaledOppH,
      piecesPlaced: cpuPlayer.stats.piecesPlaced,
      profile: this.profile,
      rules: cpuPlayer.ruleConfig,
    };
    this.pendingSpawnCounter = cpuPlayer.spawnCounter;

    if (this.worker) {
      const msg: WorkerInboundMessage = { type: 'think', payload: req };
      this.worker.postMessage(msg);
    } else {
      // Synchronous fallback (used in Vitest AI benchmarks or environments without Web Workers)
      const plan = findBestMove(req);
      this.onPlanReceived(plan);
    }
  }
}
