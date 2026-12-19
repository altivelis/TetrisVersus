import type { PieceType, RuleConfig } from '../core/types';
import { bbHash, bbMaxHeight, bbPlaceAndClear } from './bitboard';
import type { DifficultyProfile } from './difficulty';
import { evaluateAfterstate, type EvalContext } from './evaluator';
import {
  generateHardDropMoves,
  generateSrsMoves,
  type AiAction,
  type CandidateMove,
} from './pathfinder';

export interface SearchRequest {
  requestId: number;
  spawnCounter: number;
  rows: Uint16Array;
  activeType: PieceType;
  holdPiece: PieceType | null;
  holdUsed: boolean;
  nextQueue: PieceType[];
  backToBack: boolean;
  combo: number;
  elapsedFrames: number;
  pendingGarbage: number;
  readyGarbage: number;
  opponentMaxHeight: number;
  piecesPlaced: number;
  profile: DifficultyProfile;
  rules: RuleConfig;
}

export interface SearchPlan {
  requestId: number;
  spawnCounter: number;
  useHold: boolean;
  targetPiece: PieceType;
  targetX: number;
  targetY: number;
  targetRotation: number;
  actions: AiAction[];
  score: number;
  nodesEvaluated: number;
  elapsedMs: number;
}

interface BeamNode {
  rows: Uint16Array;
  maxHeight: number;
  holdPiece: PieceType | null;
  queueIdx: number;
  backToBack: boolean;
  combo: number;
  /** Accumulated additive move rewards (attacks, T-Spins, Tetrises, PCs) along the path */
  cumulativeReward: number;
  /** Static score of `rows` alone */
  boardScore: number;
  /** `cumulativeReward + boardScore` used to rank nodes in the beam */
  totalScore: number;
  rootActionIndex: number;
}

interface RootOption {
  useHold: boolean;
  move: CandidateMove;
  immediateScore: number;
  bestLeafScore: number;
}

/**
 * Multi-ply Beam Search with Hold Branching, SRS Spin Pathfinder, and Transposition Deduplication.
 * Properly separates additive path rewards (`cumulativeReward`) from leaf board heuristics (`boardScore`)
 * so multi-piece T-Spin setups and immediate TSD/TST/Tetris attacks are accurately valued across all plies.
 */
export function findBestMove(req: SearchRequest): SearchPlan {
  const t0 = performance.now();
  const { profile, rules } = req;
  const maxDepth = Math.min(profile.lookaheadDepth, 1 + req.nextQueue.length);
  const beamWidth = profile.beamWidth;

  let nodesEvaluated = 0;

  const hasTSoon =
    req.activeType === 'T' ||
    req.holdPiece === 'T' ||
    req.nextQueue.slice(0, 4).includes('T');

  const evalCtx: EvalContext = {
    profile,
    rules,
    elapsedFrames: req.elapsedFrames,
    pendingGarbage: req.pendingGarbage,
    readyGarbage: req.readyGarbage,
    opponentMaxHeight: req.opponentMaxHeight,
    piecesPlaced: req.piecesPlaced,
    hasTSoon,
  };

  const rootMaxHeight = bbMaxHeight(req.rows);

  // --- Ply 0 (Root): expand Active piece, and optionally Hold swap ---
  const rootBranches: Array<{
    useHold: boolean;
    piece: PieceType;
    nextHold: PieceType | null;
    queueIdx: number;
  }> = [
    {
      useHold: false,
      piece: req.activeType,
      nextHold: req.holdPiece,
      queueIdx: 0,
    },
  ];

  if (profile.useHold && !req.holdUsed) {
    if (req.holdPiece && req.holdPiece !== req.activeType) {
      rootBranches.push({
        useHold: true,
        piece: req.holdPiece,
        nextHold: req.activeType,
        queueIdx: 0,
      });
    } else if (!req.holdPiece && req.nextQueue.length > 0 && req.nextQueue[0] !== req.activeType) {
      rootBranches.push({
        useHold: true,
        piece: req.nextQueue[0],
        nextHold: req.activeType,
        queueIdx: 1,
      });
    }
  }

  const rootOptions: RootOption[] = [];
  let beam: BeamNode[] = [];

  for (const br of rootBranches) {
    const useSrs =
      (br.piece === 'T' && profile.enableTSpins) ||
      (br.piece !== 'T' && br.piece !== 'O' && profile.enableAllPieceTucks);

    const candidates = useSrs
      ? generateSrsMoves(req.rows, br.piece, rules.allow180, true)
      : generateHardDropMoves(req.rows, br.piece, true);

    for (let i = 0; i < candidates.length; i++) {
      const m = candidates[i];
      const placed = bbPlaceAndClear(req.rows, m.type, m.x, m.y, m.rotation);
      const nextCombo = placed.linesCleared > 0 ? req.combo + 1 : -1;
      const isDifficult =
        placed.linesCleared >= 4 ||
        (placed.linesCleared > 0 &&
          (m.spin === 'tspin' ||
            m.spin === 'tspin-mini' ||
            (m.spin === 'allspin' && rules.allSpinBonus)));
      const nextB2B = placed.linesCleared > 0 ? isDifficult : req.backToBack;

      const ev = evaluateAfterstate(
        {
          rowsAfter: placed.rows,
          pieceType: m.type,
          linesCleared: placed.linesCleared,
          spin: m.spin,
          isPerfectClear: placed.isEmpty && placed.linesCleared > 0,
          wasBackToBack: req.backToBack,
          nextBackToBack: nextB2B,
          nextCombo,
          inputCost: m.inputCost,
          prevMaxHeight: rootMaxHeight,
        },
        evalCtx,
      );
      nodesEvaluated++;

      const totalScore = ev.moveReward + ev.boardScore;
      const rootIdx = rootOptions.length;
      rootOptions.push({
        useHold: br.useHold,
        move: m,
        immediateScore: totalScore,
        bestLeafScore: totalScore,
      });

      beam.push({
        rows: placed.rows,
        maxHeight: placed.maxHeight,
        holdPiece: br.nextHold,
        queueIdx: br.queueIdx,
        backToBack: nextB2B,
        combo: nextCombo,
        cumulativeReward: ev.moveReward,
        boardScore: ev.boardScore,
        totalScore,
        rootActionIndex: rootIdx,
      });
    }
  }

  if (rootOptions.length === 0) {
    return {
      requestId: req.requestId,
      spawnCounter: req.spawnCounter,
      useHold: false,
      targetPiece: req.activeType,
      targetX: 3,
      targetY: 18,
      targetRotation: 0,
      actions: ['hardDrop'],
      score: -99999,
      nodesEvaluated,
      elapsedMs: performance.now() - t0,
    };
  }

  beam.sort((a, b) => b.totalScore - a.totalScore);
  if (beam.length > beamWidth) {
    beam = beam.slice(0, beamWidth);
  }

  // --- Plies 1 .. maxDepth - 1: Beam Search Lookahead ---
  const timeBudgetMs = profile.level >= 90 ? 14 : profile.level >= 65 ? 10 : 6;

  for (let depth = 1; depth < maxDepth; depth++) {
    if (performance.now() - t0 > timeBudgetMs) break;

    const nextBeam: BeamNode[] = [];
    const seenBest = new Map<number, number>();
    // Mild tempo discount so earlier attacks beat equally-sized later ones, without erasing Ply 0 rewards!
    const rewardDiscount = Math.pow(0.94, depth);

    const expandCount = Math.min(beam.length, depth >= 3 ? Math.ceil(beamWidth * 0.6) : beamWidth);

    for (let b = 0; b < expandCount; b++) {
      const node = beam[b];
      if (node.queueIdx >= req.nextQueue.length) continue;
      const nextPiece = req.nextQueue[node.queueIdx];

      const subBranches: Array<{ piece: PieceType; nextHold: PieceType | null; nextQueueIdx: number }> = [
        { piece: nextPiece, nextHold: node.holdPiece, nextQueueIdx: node.queueIdx + 1 },
      ];
      if (profile.useHold && depth <= 2) {
        if (node.holdPiece && node.holdPiece !== nextPiece) {
          subBranches.push({
            piece: node.holdPiece,
            nextHold: nextPiece,
            nextQueueIdx: node.queueIdx + 1,
          });
        } else if (!node.holdPiece && node.queueIdx + 1 < req.nextQueue.length) {
          const afterNext = req.nextQueue[node.queueIdx + 1];
          if (afterNext !== nextPiece) {
            subBranches.push({
              piece: afterNext,
              nextHold: nextPiece,
              nextQueueIdx: node.queueIdx + 2,
            });
          }
        }
      }

      for (const sb of subBranches) {
        // Use full SRS BFS for T-pieces (plans T-Slot -> TSD/TST across plies!), fast HD for others
        const useSrs = sb.piece === 'T' && profile.enableTSpins && depth <= 2;
        const cands = useSrs
          ? generateSrsMoves(node.rows, sb.piece, rules.allow180, false)
          : generateHardDropMoves(node.rows, sb.piece, false);

        for (let i = 0; i < cands.length; i++) {
          const m = cands[i];
          const placed = bbPlaceAndClear(node.rows, m.type, m.x, m.y, m.rotation);
          const nextCombo = placed.linesCleared > 0 ? node.combo + 1 : -1;
          const isDifficult =
            placed.linesCleared >= 4 ||
            (placed.linesCleared > 0 &&
              (m.spin === 'tspin' ||
                m.spin === 'tspin-mini' ||
                (m.spin === 'allspin' && rules.allSpinBonus)));
          const nextB2B = placed.linesCleared > 0 ? isDifficult : node.backToBack;

          const ev = evaluateAfterstate(
            {
              rowsAfter: placed.rows,
              pieceType: m.type,
              linesCleared: placed.linesCleared,
              spin: m.spin,
              isPerfectClear: placed.isEmpty && placed.linesCleared > 0,
              wasBackToBack: node.backToBack,
              nextBackToBack: nextB2B,
              nextCombo,
              inputCost: m.inputCost,
              prevMaxHeight: node.maxHeight,
            },
            {
              ...evalCtx,
              piecesPlaced: req.piecesPlaced + depth,
            },
          );
          nodesEvaluated++;

          const cumulativeReward = node.cumulativeReward + ev.moveReward * rewardDiscount;
          const totalScore = cumulativeReward + ev.boardScore;

          const h =
            bbHash(placed.rows, placed.maxHeight) ^
            ((sb.nextHold ? sb.nextHold.charCodeAt(0) : 0) << 16) ^
            (nextB2B ? 0x1000 : 0) ^
            ((nextCombo + 1) << 8);
          const prevBest = seenBest.get(h);
          if (prevBest !== undefined && totalScore <= prevBest) continue;
          seenBest.set(h, totalScore);

          nextBeam.push({
            rows: placed.rows,
            maxHeight: placed.maxHeight,
            holdPiece: sb.nextHold,
            queueIdx: sb.nextQueueIdx,
            backToBack: nextB2B,
            combo: nextCombo,
            cumulativeReward,
            boardScore: ev.boardScore,
            totalScore,
            rootActionIndex: node.rootActionIndex,
          });
        }
      }
    }

    if (nextBeam.length === 0) break;
    nextBeam.sort((a, b) => b.totalScore - a.totalScore);
    beam = nextBeam.length > beamWidth ? nextBeam.slice(0, beamWidth) : nextBeam;
  }

  // Propagate best leaf score back to each root option
  for (let i = 0; i < rootOptions.length; i++) {
    rootOptions[i].bestLeafScore = -1e9;
  }
  for (let i = 0; i < beam.length; i++) {
    const node = beam[i];
    const ro = rootOptions[node.rootActionIndex];
    if (node.totalScore > ro.bestLeafScore) {
      ro.bestLeafScore = node.totalScore;
    }
  }

  const scored = rootOptions.map((ro) => ({
    ro,
    finalScore: ro.bestLeafScore > -1e8 ? ro.bestLeafScore : ro.immediateScore - 1000,
  }));

  if (profile.noiseSigma > 0.01) {
    for (let i = 0; i < scored.length; i++) {
      const u = Math.random() + Math.random() + Math.random() - 1.5;
      scored[i].finalScore += u * profile.noiseSigma;
    }
  }

  scored.sort((a, b) => b.finalScore - a.finalScore);
  const best = scored[0].ro;

  return {
    requestId: req.requestId,
    spawnCounter: req.spawnCounter,
    useHold: best.useHold,
    targetPiece: best.move.type,
    targetX: best.move.x,
    targetY: best.move.y,
    targetRotation: best.move.rotation,
    actions: best.move.actions ?? ['hardDrop'],
    score: scored[0].finalScore,
    nodesEvaluated,
    elapsedMs: performance.now() - t0,
  };
}
