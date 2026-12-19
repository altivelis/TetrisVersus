export interface DifficultyProfile {
  level: number; // 1..100
  tierName: string;
  tierColor: string;
  /** Target Pieces Per Second (used for action pacing & thinking cadence) */
  targetPps: number;
  /** Lookahead depth in pieces (1..5) */
  lookaheadDepth: number;
  /** Beam search width per ply */
  beamWidth: number;
  /** Whether AI uses Hold swaps */
  useHold: boolean;
  /** Whether AI searches SRS overhang tucks & T-Spins */
  enableTSpins: boolean;
  /** Whether AI searches non-T overhang tucks (S/Z/J/L/I spins) */
  enableAllPieceTucks: boolean;
  /** 0..1 multiplier on T-Slot creation heuristic */
  tSlotWeight: number;
  /** 0..1 multiplier on Opening Book (TKI / PC / 6-3 stack) */
  openingBookWeight: number;
  /** 0..1 multiplier on tactical garbage offsetting & lethal spike awareness */
  versusAwareness: number;
  /** Random evaluation noise standard deviation (human-like mistakes at lower levels) */
  noiseSigma: number;
  /** Extra think pause frames before moving each newly spawned piece */
  reactionDelayFrames: number;
  /** Minimum frames between individual button inputs */
  inputIntervalFrames: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

/**
 * Compute continuous, smoothly graded CPU AI parameters for any level 1..100.
 * Progresses naturally from Lv.1 Beginner (0.35 PPS, basic stacking, mistakes)
 * to Lv.100 Pro / Grandmaster (~3.4 PPS, 5-ply beam search, T-Spin chaining, opening book, downstacking).
 */
export function getDifficultyProfile(
  rawLevel: number,
  speedOverridePps?: number | null,
): DifficultyProfile {
  const level = Math.round(clamp(rawLevel, 1, 100));
  const t = (level - 1) / 99; // 0..1

  let tierName: string;
  let tierColor: string;
  if (level <= 15) {
    tierName = 'BEGINNER';
    tierColor = '#94a3b8';
  } else if (level <= 35) {
    tierName = 'CASUAL';
    tierColor = '#4ade80';
  } else if (level <= 55) {
    tierName = 'INTERMEDIATE';
    tierColor = '#38bdf8';
  } else if (level <= 75) {
    tierName = 'EXPERT';
    tierColor = '#a78bfa';
  } else if (level <= 90) {
    tierName = 'MASTER';
    tierColor = '#fb923c';
  } else {
    tierName = 'PRO / GRANDMASTER';
    tierColor = '#f43f5e';
  }

  // Smooth exponential-ish PPS curve: 0.35 -> 1.15 -> 2.15 -> 3.45
  let targetPps: number;
  if (level <= 20) {
    targetPps = lerp(0.35, 0.72, (level - 1) / 19);
  } else if (level <= 50) {
    targetPps = lerp(0.72, 1.38, (level - 20) / 30);
  } else if (level <= 80) {
    targetPps = lerp(1.38, 2.35, (level - 50) / 30);
  } else {
    targetPps = lerp(2.35, 3.45, (level - 80) / 20);
  }

  if (speedOverridePps != null && speedOverridePps > 0) {
    targetPps = clamp(speedOverridePps, 0.25, 4.0);
  }

  // Lookahead depth & beam width scale smoothly without stalling the worker
  let lookaheadDepth = 1;
  let beamWidth = 8;
  if (level <= 15) {
    lookaheadDepth = 1;
    beamWidth = Math.round(lerp(6, 12, (level - 1) / 14));
  } else if (level <= 35) {
    lookaheadDepth = 2;
    beamWidth = Math.round(lerp(12, 22, (level - 15) / 20));
  } else if (level <= 58) {
    lookaheadDepth = 3;
    beamWidth = Math.round(lerp(22, 40, (level - 35) / 23));
  } else if (level <= 82) {
    lookaheadDepth = 4;
    beamWidth = Math.round(lerp(42, 68, (level - 58) / 24));
  } else {
    lookaheadDepth = 5;
    beamWidth = Math.round(lerp(72, 110, (level - 82) / 18));
  }

  const useHold = level >= 16;
  const enableTSpins = level >= 28;
  const enableAllPieceTucks = level >= 62;

  // T-Slot roof-building ramps from Lv.34 to Lv.92
  const tSlotWeight = level < 34 ? 0 : clamp((level - 34) / 58, 0, 1);

  // Opening templates ramp from Lv.60 to Lv.95
  const openingBookWeight = level < 60 ? 0 : clamp((level - 60) / 35, 0, 1);

  // Versus awareness (offsetting & lethal spikes) ramps from Lv.25 to Lv.90
  const versusAwareness = level < 25 ? 0.1 : lerp(0.15, 1.0, (level - 25) / 65);

  // Human-like mistake noise: strong at Lv.1, disappears by Lv.88
  const noiseSigma = level >= 88 ? 0 : Math.pow(1 - (level - 1) / 87, 1.9) * 140;

  // Timing parameters derived from targetPps
  // Account for PPT2 7F ARE + ~40F line clear delays so real-world PPS hits targetPps!
  const framesPerPiece = 60 / targetPps;
  const reactionDelayFrames = Math.max(0, Math.round(lerp(24, 0, Math.pow(t, 0.72))));
  const inputIntervalFrames =
    targetPps >= 2.5
      ? 1
      : targetPps >= 1.7
        ? 2
        : Math.max(2, Math.round((framesPerPiece - 7 - reactionDelayFrames) / 6));

  return {
    level,
    tierName,
    tierColor,
    targetPps,
    lookaheadDepth,
    beamWidth,
    useHold,
    enableTSpins,
    enableAllPieceTucks,
    tSlotWeight,
    openingBookWeight,
    versusAwareness,
    noiseSigma,
    reactionDelayFrames,
    inputIntervalFrames,
  };
}
