import { getDifficultyProfile, type DifficultyProfile } from '../../ai/difficulty';
import type { GameKind, RuleConfig } from '../../core/types';
import {
  calculatePuyoStepScore,
  getPuyoTargetRate,
  PUYO_ALL_CLEAR_BONUS_SCORE,
  PUYO_CHILD_OFFSET,
  PUYO_COLS,
  PUYO_DEATH_X,
  PUYO_DEATH_Y,
  PUYO_TOTAL_ROWS,
  PUYO_VISIBLE_ROWS,
} from '../constants';
import { PuyoBoard } from '../puyoBoard';
import type { PuyoColor, PuyoColorPlayable, PuyoPair, PuyoRotation } from '../types';

export interface PuyoSearchRequest {
  requestId: number;
  spawnCounter: number;
  cells: Uint8Array;
  activePair: PuyoPair;
  nextQueue: PuyoPair[];
  pendingGarbage: number;
  readyGarbage: number;
  opponentKind?: GameKind;
  opponentDanger: number; // 0..1 normalized opponent danger
  allClearBonusPending: boolean;
  elapsedFrames: number;
  level: number;
  speedOverridePps: number | null;
  rules: RuleConfig;
}

export interface PuyoPlacementPlan {
  requestId: number;
  spawnCounter: number;
  targetX: number;
  targetRotation: PuyoRotation;
  score: number;
  expectedChain: number;
  nodesEvaluated: number;
  elapsedMs: number;
}

interface SimChainResult {
  board: PuyoBoard;
  chainLength: number;
  totalScore: number;
  totalPopped: number;
  garbageCleared: number;
  allClear: boolean;
  dead: boolean;
  chigiriDist: number;
}

const DX = [1, -1, 0, 0];
const DY = [0, 0, 1, -1];

/**
 * Simulate dropping a pair `(axis, child)` at `(targetX, rot)` on a cloned board and resolving all chains.
 */
export function simulatePuyoPlacement(
  src: PuyoBoard,
  pair: PuyoPair,
  targetX: number,
  rot: PuyoRotation,
  allClearBonusPending: boolean,
): SimChainResult | null {
  const [dx, dy] = PUYO_CHILD_OFFSET[rot];
  const cx = targetX + dx;
  if (targetX < 0 || targetX >= PUYO_COLS || cx < 0 || cx >= PUYO_COLS) {
    return null;
  }

  // Reachability check from spawn column x=2 across row 11
  const minX = Math.min(targetX, cx);
  const maxX = Math.max(targetX, cx);
  if (minX < 2) {
    for (let x = 1; x >= minX; x--) {
      if (src.getColumnHeight(x) >= 12) return null;
    }
  }
  if (maxX > 2) {
    for (let x = 3; x <= maxX; x++) {
      if (src.getColumnHeight(x) >= 12) return null;
    }
  }

  const b = src.clone();
  let chigiriDist = 0;

  if (targetX === cx) {
    const h = b.getColumnHeight(targetX);
    if (h >= PUYO_TOTAL_ROWS - 1) return null;
    if (dy === 1) {
      b.set(targetX, h, pair.axis);
      if (h + 1 < PUYO_TOTAL_ROWS) b.set(targetX, h + 1, pair.child);
    } else {
      b.set(targetX, h, pair.child);
      if (h + 1 < PUYO_TOTAL_ROWS) b.set(targetX, h + 1, pair.axis);
    }
  } else {
    const hA = b.getColumnHeight(targetX);
    const hC = b.getColumnHeight(cx);
    if (hA >= PUYO_TOTAL_ROWS - 1 || hC >= PUYO_TOTAL_ROWS - 1) return null;
    chigiriDist = Math.abs(hA - hC);
    b.set(targetX, hA, pair.axis);
    b.set(cx, hC, pair.child);
  }

  let chainLength = 0;
  let totalScore = 0;
  let totalPopped = 0;
  let garbageCleared = 0;

  while (true) {
    const pop = b.findPoppingGroups();
    if (!pop) break;
    chainLength++;
    const colorCount = pop.poppedCells.length - pop.garbagePopped;
    totalPopped += colorCount;
    garbageCleared += pop.garbagePopped;
    let stepScore = calculatePuyoStepScore(chainLength, pop.groupSizes, pop.distinctColors);
    if (chainLength === 1 && allClearBonusPending) {
      stepScore += PUYO_ALL_CLEAR_BONUS_SCORE;
    }
    totalScore += stepScore;
    b.clearCells(pop.poppedCells);
    b.applyGravity();
  }

  const allClear = chainLength > 0 && b.isEmpty();
  const dead = b.get(PUYO_DEATH_X, PUYO_DEATH_Y) !== 0;

  return { board: b, chainLength, totalScore, totalPopped, garbageCleared, allClear, dead, chigiriDist };
}

/**
 * Enhanced Pro Puyo Virtual Trigger Simulator (1-Puyo AND 2-Puyo Pair Triggers!):
 * Tests dropping 1 virtual trigger puyo (3-ready chain) AND 2 stacked virtual puyos (2-ready chain)
 * of every color touching each column surface. Sees deep 6-10+ chains forming from early game!
 */
export function evaluateVirtualChainPotential(
  board: PuyoBoard,
  includeTwoPuyoTriggers = true,
): {
  maxChain: number;
  maxScore: number;
  ready1Chain: number;
  triggersFound: number;
  bestGarbageCleared: number;
} {
  let maxChain = 0;
  let maxScore = 0;
  let ready1Chain = 0;
  let triggersFound = 0;
  let bestGarbageCleared = 0;

  const heights = new Int8Array(PUYO_COLS);
  for (let x = 0; x < PUYO_COLS; x++) {
    heights[x] = board.getColumnHeight(x);
  }

  const runSim = (sim: PuyoBoard): { chain: number; score: number; garbageCleared: number } => {
    let chain = 0;
    let score = 0;
    let garbageCleared = 0;
    while (true) {
      const pop = sim.findPoppingGroups();
      if (!pop) break;
      chain++;
      garbageCleared += pop.garbagePopped;
      score += calculatePuyoStepScore(chain, pop.groupSizes, pop.distinctColors);
      sim.clearCells(pop.poppedCells);
      sim.applyGravity();
    }
    return { chain, score, garbageCleared };
  };

  for (let x = 0; x < PUYO_COLS; x++) {
    const y = heights[x];
    if (y >= PUYO_VISIBLE_ROWS) continue;

    // Only test colors already adjacent to (x, y)
    let adjacentColorMask = 0;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      if (nx < 0 || nx >= PUYO_COLS || ny < 0 || ny >= PUYO_VISIBLE_ROWS) continue;
      const c = board.get(nx, ny);
      if (c >= 1 && c <= 4) {
        adjacentColorMask |= 1 << c;
      }
    }
    if (adjacentColorMask === 0) continue;

    for (let color = 1; color <= 4; color++) {
      if ((adjacentColorMask & (1 << color)) === 0) continue;

      // 1-puyo virtual trigger (3-ready!)
      const sim1 = board.clone();
      sim1.set(x, y, color as PuyoColor);
      const r1 = runSim(sim1);

      if (r1.chain > 0) {
        triggersFound++;
        if (r1.chain > ready1Chain) ready1Chain = r1.chain;
        if (r1.chain > maxChain || (r1.chain === maxChain && r1.score > maxScore)) {
          maxChain = r1.chain;
          maxScore = r1.score;
          bestGarbageCleared = r1.garbageCleared;
        }
      } else if (includeTwoPuyoTriggers && y + 1 < PUYO_VISIBLE_ROWS) {
        // 2-puyo virtual trigger (2-ready chain! Crucial for building 6-10+ chains!)
        const sim2 = board.clone();
        sim2.set(x, y, color as PuyoColor);
        sim2.set(x, y + 1, color as PuyoColor);
        const r2 = runSim(sim2);
        if (r2.chain >= 2) {
          triggersFound++;
          const weightedScore = Math.floor(r2.score * 0.8);
          if (r2.chain > maxChain || (r2.chain === maxChain && weightedScore > maxScore)) {
            maxChain = r2.chain;
            maxScore = weightedScore;
            bestGarbageCleared = r2.garbageCleared;
          }
        }
      }
    }
  }

  return { maxChain, maxScore, ready1Chain, triggersFound, bestGarbageCleared };
}

/** Fast structural + latent chain evaluation of a Puyo board */
function evaluatePuyoBoardStructure(
  board: PuyoBoard,
  profile: DifficultyProfile,
  enableVirtual: boolean,
  twoPuyoVirtual: boolean,
): { score: number; potentialChain: number; ready1Chain: number; maxHeight: number; garbageCount: number } {
  const heights = new Int8Array(PUYO_COLS);
  let maxHeight = 0;
  let totalPuyos = 0;
  let garbageCount = 0;

  for (let x = 0; x < PUYO_COLS; x++) {
    const h = board.getColumnHeight(x);
    heights[x] = h;
    if (h > maxHeight) maxHeight = h;
    for (let y = 0; y < h; y++) {
      const v = board.get(x, y);
      if (v >= 1 && v <= 4) totalPuyos++;
      else if (v === 5) garbageCount++;
    }
  }

  let score = 0;

  // 1. Death column (x=2) safety & classic Puyo U-shape / GTR contour
  const deathH = heights[PUYO_DEATH_X];
  score -= deathH * deathH * 4.0;
  if (deathH >= 8) score -= (deathH - 7) * 150;
  if (deathH >= 10) score -= 500;
  if (deathH >= 11) score -= 1200;

  // U-shape / GTR contour: edges & right tail slightly higher, center death column lowest!
  const idealOffset = [1.4, 0.9, -1.5, 0.1, 0.9, 1.5];
  const avgH = (heights[0] + heights[1] + heights[2] + heights[3] + heights[4] + heights[5]) / 6;
  for (let x = 0; x < PUYO_COLS; x++) {
    const target = Math.max(0, avgH + idealOffset[x]);
    const diff = heights[x] - target;
    score -= diff * diff * 2.2;
  }

  // Penalize extreme cliffs that split the board in half
  for (let x = 0; x < PUYO_COLS - 1; x++) {
    const d = Math.abs(heights[x] - heights[x + 1]);
    if (d >= 3) score -= (d - 2) * 16;
  }

  if (maxHeight >= 10) {
    score -= (maxHeight - 9) * (maxHeight - 9) * 34;
  }

  // Penalize leftover garbage sitting on the field (encourages digging out!)
  score -= garbageCount * 16;

  // 2. Color connectivity (reward 2-groups and 3-groups strongly, penalize buried isolated singletons!)
  let pairs2 = 0;
  let groups3 = 0;
  let buriedSingles = 0;
  const visited = new Uint8Array(PUYO_COLS * PUYO_VISIBLE_ROWS);
  const qx = new Int8Array(PUYO_COLS * PUYO_VISIBLE_ROWS);
  const qy = new Int8Array(PUYO_COLS * PUYO_VISIBLE_ROWS);

  for (let y = 0; y < Math.min(maxHeight, PUYO_VISIBLE_ROWS); y++) {
    for (let x = 0; x < PUYO_COLS; x++) {
      const idx = y * PUYO_COLS + x;
      if (visited[idx]) continue;
      const c = board.get(x, y);
      if (c < 1 || c > 4) continue;

      let head = 0;
      let tail = 0;
      qx[tail] = x;
      qy[tail] = y;
      tail++;
      visited[idx] = 1;

      while (head < tail) {
        const cx = qx[head];
        const cy = qy[head];
        head++;
        for (let d = 0; d < 4; d++) {
          const nx = cx + DX[d];
          const ny = cy + DY[d];
          if (nx < 0 || nx >= PUYO_COLS || ny < 0 || ny >= PUYO_VISIBLE_ROWS) continue;
          const nIdx = ny * PUYO_COLS + nx;
          if (!visited[nIdx] && board.get(nx, ny) === c) {
            visited[nIdx] = 1;
            qx[tail] = nx;
            qy[tail] = ny;
            tail++;
          }
        }
      }

      if (tail === 2) {
        pairs2++;
      } else if (tail === 3) {
        groups3++;
      } else if (tail === 1 && y + 2 < heights[x]) {
        buriedSingles++;
      }
    }
  }

  score += pairs2 * 16 + groups3 * 44 - buriedSingles * 10;

  // 3. Pro Virtual Chain Potential (1-puyo & 2-puyo trigger detection!)
  let potentialChain = 0;
  let ready1Chain = 0;
  if (enableVirtual && totalPuyos >= 4) {
    const pot = evaluateVirtualChainPotential(board, twoPuyoVirtual);
    potentialChain = pot.maxChain;
    ready1Chain = pot.ready1Chain;
    const potWeight = Math.max(0.28, (profile.level - 16) / 74);
    // Super-linear reward on chain depth so high-level CPU obsesses over extending 5->6->7->8+ chains
    // AND keeps a live 1-puyo trigger accessible on the surface ready to counter Tetris at any moment!
    const chainBonus =
      Math.pow(pot.maxChain, 2.45) * 42 +
      Math.pow(pot.ready1Chain, 2.3) * 36 +
      Math.sqrt(pot.maxScore) * 3.2 +
      pot.triggersFound * 12 +
      pot.bestGarbageCleared * 18;
    score += chainBonus * potWeight;
  }

  return { score, potentialChain, ready1Chain, maxHeight, garbageCount };
}

function hashPuyoBoard(board: PuyoBoard): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < PUYO_COLS * PUYO_VISIBLE_ROWS; i++) {
    const v = board.cells[i];
    if (v !== 0) {
      h ^= (i << 3) | v;
      h = Math.imul(h, 16777619) >>> 0;
    }
  }
  return h;
}

function getCandidatePlacements(pair: PuyoPair): Array<{ x: number; rot: PuyoRotation }> {
  const isZoro = pair.axis === pair.child;
  const list: Array<{ x: number; rot: PuyoRotation }> = [];
  for (let x = 0; x < PUYO_COLS; x++) {
    list.push({ x, rot: 0 });
    if (!isZoro) list.push({ x, rot: 2 });
  }
  for (let x = 0; x < PUYO_COLS - 1; x++) {
    list.push({ x, rot: 1 });
  }
  if (!isZoro) {
    for (let x = 1; x < PUYO_COLS; x++) {
      list.push({ x, rot: 3 });
    }
  }
  return list;
}

interface PuyoBeamNode {
  board: PuyoBoard;
  rootIndex: number;
  cumulativeReward: number;
  totalScore: number;
  maxChainFired: number;
}

/**
 * Upgraded Lv.1-100 Graded Puyo Puyo Tsu Beam Search AI.
 * - Evaluates 1-puyo & 2-puyo Virtual Chain Potential right from Ply 0 (never prunes chain extensions!)
 * - Dedicated vs-Tetris strategy (fast 5-7 chain killer spikes, smart calm tanking vs tiny 1-row harasses,
 *   lethal firing when Tetris stacks high, and aggressive Ojama cleanup!).
 */
export function findBestPuyoMove(req: PuyoSearchRequest): PuyoPlacementPlan {
  const t0 = performance.now();
  const profile = getDifficultyProfile(req.level, req.speedOverridePps);
  const srcBoard = new PuyoBoard(req.cells);
  const targetRate = getPuyoTargetRate(req.elapsedFrames, req.rules.marginTimeSeconds);
  const vsTetris = req.opponentKind === 'tetris';

  // Beam parameters scaled smoothly across Lv.1..100
  const maxDepth = profile.level <= 24 ? 1 : profile.level <= 58 ? 2 : 3;
  const beamWidth = profile.level <= 24 ? 12 : profile.level <= 58 ? 16 : 20;
  const useVirtual = profile.level >= 22;
  const useTwoPuyoVirtual = profile.level >= 48;

  // Current board baseline (so we know if we ALREADY have a strong main chain building!)
  const currentMaxH = srcBoard.getMaxHeight();
  const currentDeathH = srcBoard.getColumnHeight(PUYO_DEATH_X);
  let currentGarbageOnBoard = 0;
  for (let i = 0; i < PUYO_COLS * PUYO_VISIBLE_ROWS; i++) {
    if (srcBoard.cells[i] === 5) currentGarbageOnBoard++;
  }
  const currentPot = useVirtual ? evaluateVirtualChainPotential(srcBoard, false).maxChain : 0;

  // Target main chain size:
  // Against Tetris, a crisp 5-6 chain (11-16 Tetris lines!) or 7 chain (21 lines = lethal!)
  // wins far more reliably than overbuilding while getting harassed by TSDs!
  let targetFireChain: number;
  if (vsTetris) {
    targetFireChain =
      profile.level <= 20
        ? 1
        : profile.level <= 38
          ? 2
          : profile.level <= 55
            ? 3
            : profile.level <= 72
              ? 4
              : profile.level <= 86
                ? 5
                : 6;
  } else {
    targetFireChain =
      profile.level <= 20
        ? 1
        : profile.level <= 40
          ? 2
          : profile.level <= 58
            ? 4
            : profile.level <= 74
              ? 5
              : profile.level <= 88
                ? 6
                : 8;
  }

  // Smart Threat Assessment:
  // Against Tetris, stay cool against small early harasses (6-12 puyos) while board is low,
  // and fire a crushing 5-7 chain counter the moment heavy garbage or height pressure hits!
  const heavyThreat =
    req.readyGarbage >= 15 ||
    (req.readyGarbage >= 8 && (currentMaxH >= 7 || currentDeathH >= 6)) ||
    (req.pendingGarbage >= 22 && profile.versusAwareness > 0.35) ||
    currentMaxH >= 9 ||
    currentDeathH >= 8;

  const lightHarass =
    !heavyThreat && (req.readyGarbage >= 5 || req.pendingGarbage >= 8) && profile.versusAwareness > 0.35;

  const rootPlacements = getCandidatePlacements(req.activePair);
  let nodesEvaluated = 0;

  interface RootChoice {
    x: number;
    rot: PuyoRotation;
    immediateScore: number;
    bestLeafScore: number;
    expectedChain: number;
  }

  const rootChoices: RootChoice[] = [];
  let beam: PuyoBeamNode[] = [];

  const evaluateMoveReward = (sim: SimChainResult, depth: number): number => {
    if (sim.dead) return -60000;
    let reward = 0;

    // Chigiri costs frames -> mild penalty (stronger vs fast Tetris!)
    reward -= sim.chigiriDist * (vsTetris ? 3.5 : 2.2);

    if (sim.allClear) {
      reward += 1400; // All Clear (+30 nuisance bonus = instant tempo dominance!)
    }

    // Reward cleaning Ojama puyos sitting on our field!
    if (sim.garbageCleared > 0) {
      reward += sim.garbageCleared * (currentGarbageOnBoard >= 6 ? 48 : 26);
    }

    if (sim.chainLength > 0) {
      const nuisance = Math.floor(sim.totalScore / targetRate);
      // Against Pro Tetris (Lv.85+), hold for a true 6+ chain (~75+ nuisance = 13-22 Tetris lines!)
      // unless Tetris is already stacked dangerously high!
      const lethalNuisance = vsTetris ? (profile.level >= 85 ? 72 : 52) : 90;

      if (heavyThreat) {
        // Emergency counter / survival: fire our biggest chain NOW!
        const coversThreat = nuisance >= Math.max(6, req.pendingGarbage * 0.85);
        reward +=
          Math.pow(sim.chainLength, 2.3) * 75 +
          nuisance * 24 +
          (coversThreat ? 750 * profile.versusAwareness : 0);
      } else if (
        sim.chainLength >= targetFireChain ||
        nuisance >= lethalNuisance ||
        (vsTetris &&
          req.opponentDanger >= 0.6 &&
          sim.chainLength >= 4 &&
          profile.versusAwareness >= 0.55) ||
        (!vsTetris &&
          req.opponentDanger >= 0.72 &&
          sim.chainLength >= 3 &&
          profile.versusAwareness >= 0.6)
      ) {
        // Main chain or lethal counter-spike ready -> FIRE!
        reward += Math.pow(sim.chainLength, 2.5) * 115 + nuisance * 26;
      } else if (lightHarass) {
        if (nuisance >= req.pendingGarbage && sim.chainLength >= 3) {
          reward += 340 + sim.chainLength * 85 + (nuisance - req.pendingGarbage) * 18;
        } else if (sim.chainLength <= 2 && currentPot >= 4 && currentGarbageOnBoard < 6) {
          reward -= 180; // Keep building our 5-7 chain instead of wasting it on 1 small Tetris!
        } else if (nuisance >= req.pendingGarbage && sim.chainLength >= 2) {
          reward += 180 + sim.chainLength * 55;
        } else {
          reward += sim.chainLength * 35 + nuisance * 8;
        }
      } else {
        // Safe building phase: strongly discourage premature 1-3 chain misfires at Master/Pro levels!
        if (profile.level >= 40 && sim.chainLength === 1 && currentGarbageOnBoard < 6 && currentMaxH < 8) {
          reward -= 160 + (profile.level - 40) * 2.5;
        } else if (
          profile.level >= 65 &&
          sim.chainLength === 2 &&
          currentGarbageOnBoard < 8 &&
          currentMaxH < 7
        ) {
          reward -= 115 + (profile.level - 65) * 2.2;
        } else if (
          profile.level >= 82 &&
          sim.chainLength === 3 &&
          currentGarbageOnBoard < 10 &&
          currentMaxH < 7
        ) {
          reward -= 80;
        } else {
          reward += sim.chainLength * 32 + nuisance * 6;
        }
      }
    }

    return reward * Math.pow(0.94, depth);
  };

  // --- Ply 0: ALWAYS evaluate Virtual Chain Potential at root so chain builders are NEVER pruned! ---
  for (const cand of rootPlacements) {
    const sim = simulatePuyoPlacement(
      srcBoard,
      req.activePair,
      cand.x,
      cand.rot,
      req.allClearBonusPending,
    );
    if (!sim) continue;
    nodesEvaluated++;

    const moveReward = evaluateMoveReward(sim, 0);
    const st = evaluatePuyoBoardStructure(sim.board, profile, useVirtual, useTwoPuyoVirtual);
    const totalScore = moveReward + st.score;

    const rIdx = rootChoices.length;
    rootChoices.push({
      x: cand.x,
      rot: cand.rot,
      immediateScore: totalScore,
      bestLeafScore: totalScore,
      expectedChain: Math.max(sim.chainLength, st.potentialChain),
    });

    if (!sim.dead) {
      beam.push({
        board: sim.board,
        rootIndex: rIdx,
        cumulativeReward: moveReward,
        totalScore,
        maxChainFired: Math.max(sim.chainLength, st.potentialChain),
      });
    }
  }

  if (rootChoices.length === 0) {
    return {
      requestId: req.requestId,
      spawnCounter: req.spawnCounter,
      targetX: 2,
      targetRotation: 0,
      score: -99999,
      expectedChain: 0,
      nodesEvaluated,
      elapsedMs: performance.now() - t0,
    };
  }

  beam.sort((a, b) => b.totalScore - a.totalScore);
  if (beam.length > beamWidth) beam = beam.slice(0, beamWidth);

  // --- Plies 1 .. maxDepth - 1 (Next & Next2 Lookahead with transposition pruning!) ---
  const timeBudgetMs = profile.level >= 85 ? 18 : 11;

  for (let depth = 1; depth < maxDepth; depth++) {
    if (performance.now() - t0 > timeBudgetMs) break;
    const nextPair = req.nextQueue[depth - 1];
    if (!nextPair) break;

    const isLeafPly = depth === maxDepth - 1;
    const nextCands = getCandidatePlacements(nextPair);
    const nextBeam: PuyoBeamNode[] = [];
    const seenBest = new Map<number, number>();

    const expandLimit = Math.min(beam.length, isLeafPly ? 12 : 16);

    for (let b = 0; b < expandLimit; b++) {
      if (b > 0 && (b & 1) === 0 && performance.now() - t0 > timeBudgetMs) break;
      const node = beam[b];

      for (let c = 0; c < nextCands.length; c++) {
        const sim = simulatePuyoPlacement(
          node.board,
          nextPair,
          nextCands[c].x,
          nextCands[c].rot,
          false,
        );
        if (!sim || sim.dead) continue;
        nodesEvaluated++;

        const moveReward = evaluateMoveReward(sim, depth);
        // Evaluate fast 1-puyo virtual potential on upper ply, full 2-puyo virtual on leaf top nodes!
        const runVirt = useVirtual && (isLeafPly || b < 8);
        const st = evaluatePuyoBoardStructure(
          sim.board,
          profile,
          runVirt,
          useTwoPuyoVirtual && isLeafPly && b < 8,
        );
        const cum = node.cumulativeReward + moveReward;
        const total = cum + st.score;

        const h = hashPuyoBoard(sim.board);
        const prev = seenBest.get(h);
        if (prev !== undefined && total <= prev) continue;
        seenBest.set(h, total);

        nextBeam.push({
          board: sim.board,
          rootIndex: node.rootIndex,
          cumulativeReward: cum,
          totalScore: total,
          maxChainFired: Math.max(node.maxChainFired, sim.chainLength, st.potentialChain),
        });
      }
    }

    if (nextBeam.length === 0) break;
    nextBeam.sort((a, b) => b.totalScore - a.totalScore);
    beam = nextBeam.length > beamWidth ? nextBeam.slice(0, beamWidth) : nextBeam;
  }

  for (let i = 0; i < rootChoices.length; i++) {
    rootChoices[i].bestLeafScore = -1e9;
  }
  for (let i = 0; i < beam.length; i++) {
    const node = beam[i];
    const rc = rootChoices[node.rootIndex];
    if (node.totalScore > rc.bestLeafScore) {
      rc.bestLeafScore = node.totalScore;
      rc.expectedChain = Math.max(rc.expectedChain, node.maxChainFired);
    }
  }

  const ranked = rootChoices.map((rc) => ({
    rc,
    finalScore: rc.bestLeafScore > -1e8 ? rc.bestLeafScore : rc.immediateScore - 1000,
  }));

  if (profile.noiseSigma > 0.01) {
    for (let i = 0; i < ranked.length; i++) {
      const u = Math.random() + Math.random() + Math.random() - 1.5;
      ranked[i].finalScore += u * profile.noiseSigma * 1.4;
    }
  }

  ranked.sort((a, b) => b.finalScore - a.finalScore);
  const best = ranked[0].rc;

  return {
    requestId: req.requestId,
    spawnCounter: req.spawnCounter,
    targetX: best.x,
    targetRotation: best.rot,
    score: ranked[0].finalScore,
    expectedChain: best.expectedChain,
    nodesEvaluated,
    elapsedMs: performance.now() - t0,
  };
}

export function asPlayableColor(c: PuyoColor): PuyoColorPlayable {
  return (c >= 1 && c <= 4 ? c : 1) as PuyoColorPlayable;
}
