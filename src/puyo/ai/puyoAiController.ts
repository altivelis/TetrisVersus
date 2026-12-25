import { getDifficultyProfile, type DifficultyProfile } from '../../ai/difficulty';
import type { WorkerInboundMessage, WorkerOutboundMessage } from '../../ai/ai.worker';
import type { SlotEngine } from '../../core/matchEngine';
import { createEmptyInput, type FrameInput } from '../../core/types';
import { PUYO_NEXT_COUNT } from '../constants';
import type { PuyoEngine } from '../puyoEngine';
import { findBestPuyoMove, type PuyoPlacementPlan, type PuyoSearchRequest } from './puyoSearch';

/**
 * Controls a CPU Puyo Puyo player inside Web Worker (with sync fallback in Vitest).
 * Translates `(targetX, targetRotation)` into fast, human-like PPT2 FrameInputs:
 * - High-level CPU combines rotation + horizontal movement + simultaneous Soft Drop once path is clear!
 */
export class PuyoAiController {
  private worker: Worker | null = null;
  private level: number;
  private speedOverridePps: number | null;
  private profile: DifficultyProfile;

  private requestCounter = 0;
  private pendingSpawnCounter = -1;
  private lastSpawnSeen = -1;
  private activePlan: PuyoPlacementPlan | null = null;
  private reactionCountdown = 0;
  private actionCooldown = 0;
  private pieceStartFrame = 0;

  constructor(level: number, speedOverridePps: number | null = null, useWorker = true) {
    this.level = level;
    this.speedOverridePps = speedOverridePps;
    this.profile = getDifficultyProfile(level, speedOverridePps);

    if (useWorker && typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('../../ai/ai.worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (e: MessageEvent<WorkerOutboundMessage>) => {
          if (e.data.type === 'puyo_plan') {
            this.onPlanReceived(e.data.payload);
          }
        };
      } catch {
        this.worker = null;
      }
    }
  }

  setDifficulty(level: number, speedOverridePps: number | null = null): void {
    this.level = level;
    this.speedOverridePps = speedOverridePps;
    this.profile = getDifficultyProfile(level, speedOverridePps);
  }

  reset(): void {
    this.pendingSpawnCounter = -1;
    this.lastSpawnSeen = -1;
    this.activePlan = null;
    this.reactionCountdown = 0;
    this.actionCooldown = 0;
    this.pieceStartFrame = 0;
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private onPlanReceived(plan: PuyoPlacementPlan): void {
    if (plan.spawnCounter !== this.pendingSpawnCounter) return;
    this.activePlan = plan;
  }

  getInput(cpu: PuyoEngine, opponent: SlotEngine): FrameInput {
    const input = createEmptyInput();
    if (cpu.phase !== 'active' || !cpu.activePair) return input;

    if (cpu.spawnCounter !== this.lastSpawnSeen) {
      this.lastSpawnSeen = cpu.spawnCounter;
      this.activePlan = null;
      this.pieceStartFrame = cpu.elapsedFrames;
      const jitter =
        this.level < 85
          ? Math.floor((Math.random() - 0.5) * Math.min(8, this.profile.reactionDelayFrames * 0.4))
          : 0;
      this.reactionCountdown = Math.max(0, this.profile.reactionDelayFrames + jitter);
      this.actionCooldown = 0;
      this.requestPlan(cpu, opponent);
    }

    if (!this.activePlan) return input;
    if (this.reactionCountdown > 0) {
      this.reactionCountdown--;
      return input;
    }

    const pair = cpu.activePair;
    const plan = this.activePlan;

    const rotDiff = (plan.targetRotation - pair.rotation + 4) % 4;
    const dx = plan.targetX - pair.x;

    // Check if the path horizontally to targetX is well above the stack so we can Soft-Drop simultaneously!
    const safeToSimultaneousSoftDrop = (): boolean => {
      if (this.level < 55) return false;
      const minX = Math.min(pair.x, plan.targetX);
      const maxX = Math.max(pair.x, plan.targetX);
      for (let x = minX; x <= maxX; x++) {
        if (cpu.board.getColumnHeight(x) + 3 >= pair.y) return false;
      }
      return true;
    };

    if (this.actionCooldown > 0) {
      this.actionCooldown--;
      if ((rotDiff === 0 && dx === 0) || safeToSimultaneousSoftDrop()) {
        input.softDrop = true;
      }
      return input;
    }

    if (rotDiff !== 0) {
      if (rotDiff === 1 || rotDiff === 2) {
        input.rotateCW = true;
      } else {
        input.rotateCCW = true;
      }
      // Combine rotation + horizontal shift on the same frame at Lv.55+ (just like human PPT2 Puyo play!)
      if (this.level >= 55 && dx !== 0) {
        if (dx < 0) input.leftPressed = true;
        else input.rightPressed = true;
      }
      if (safeToSimultaneousSoftDrop()) {
        input.softDrop = true;
      }
      this.actionCooldown = this.level >= 85 ? 0 : Math.max(0, this.profile.inputIntervalFrames - 1);
      return input;
    }

    if (dx !== 0) {
      if (dx < 0) input.leftPressed = true;
      else input.rightPressed = true;
      if (safeToSimultaneousSoftDrop()) {
        input.softDrop = true;
      }
      this.actionCooldown = this.level >= 85 ? 0 : Math.max(0, this.profile.inputIntervalFrames - 1);
      return input;
    }

    // Aligned at (targetX, targetRotation): drop at target PPS pace!
    const puyoTargetPps =
      this.speedOverridePps != null
        ? this.speedOverridePps
        : Math.min(2.6, this.profile.targetPps * 0.78);
    const minFrames =
      this.level >= 85 ? 0 : Math.max(0, Math.round(60 / puyoTargetPps - 16));
    if (cpu.elapsedFrames - this.pieceStartFrame < minFrames) {
      return input;
    }

    if (cpu.ruleConfig.puyoHardDrop) {
      input.hardDrop = true;
    } else {
      input.softDrop = true;
    }
    return input;
  }

  private requestPlan(cpu: PuyoEngine, opponent: SlotEngine): void {
    if (!cpu.activePair) return;
    const oppHeight = opponent.board.getMaxHeight();
    const opponentDanger =
      opponent.gameKind === 'puyo'
        ? Math.min(1, oppHeight / 11)
        : Math.min(1, oppHeight / 18);

    const req: PuyoSearchRequest = {
      requestId: ++this.requestCounter,
      spawnCounter: cpu.spawnCounter,
      cells: new Uint8Array(cpu.board.cells),
      activePair: { axis: cpu.activePair.axis, child: cpu.activePair.child },
      nextQueue: cpu.getNextQueue(PUYO_NEXT_COUNT),
      pendingGarbage: cpu.getTotalPendingGarbage(),
      readyGarbage: cpu.getReadyGarbage(),
      opponentKind: opponent.gameKind,
      opponentDanger,
      allClearBonusPending: cpu.allClearBonusPending,
      elapsedFrames: cpu.elapsedFrames,
      level: this.level,
      speedOverridePps: this.speedOverridePps,
      rules: cpu.ruleConfig,
    };
    this.pendingSpawnCounter = cpu.spawnCounter;

    if (this.worker) {
      const msg: WorkerInboundMessage = { type: 'think_puyo', payload: req };
      this.worker.postMessage(msg);
    } else {
      const plan = findBestPuyoMove(req);
      this.onPlanReceived(plan);
    }
  }
}
