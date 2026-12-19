import { DEFAULT_RULE_CONFIG, FPS, getMarginMultiplier, PPT2_HANDLING_PRESET } from './constants';
import { PlayerEngine } from './playerEngine';
import type { FrameInput, GameEvent, HandlingConfig, RuleConfig } from './types';

export type GameMode = 'vs_cpu' | 'vs_local' | 'practice' | 'online';
export type MatchStatus = 'idle' | 'playing' | 'round_over' | 'match_over';

export interface MatchSnapshot {
  mode: GameMode;
  status: MatchStatus;
  roundNumber: number;
  wins: [number, number];
  roundWinner: number | null; // 0, 1, or -1 (draw)
  matchWinner: number | null;
  elapsedFrames: number;
  marginMultiplier: number;
  roundOverTimer: number;
}

export class MatchEngine {
  mode: GameMode;
  players: [PlayerEngine, PlayerEngine];
  ruleConfig: RuleConfig;
  status: MatchStatus = 'idle';

  roundNumber = 1;
  wins: [number, number] = [0, 0];
  roundWinner: number | null = null;
  matchWinner: number | null = null;
  roundOverTimer = 0;
  elapsedFrames = 0;
  private baseSeed = 1;

  constructor(
    mode: GameMode = 'vs_cpu',
    p1Handling: HandlingConfig = PPT2_HANDLING_PRESET,
    p2Handling: HandlingConfig = PPT2_HANDLING_PRESET,
    ruleConfig: RuleConfig = DEFAULT_RULE_CONFIG,
  ) {
    this.mode = mode;
    this.ruleConfig = { ...ruleConfig };
    this.baseSeed = Date.now() & 0x7fffffff;
    this.players = [
      new PlayerEngine(0, this.baseSeed, p1Handling, this.ruleConfig),
      new PlayerEngine(1, this.baseSeed, p2Handling, this.ruleConfig),
    ];
  }

  startMatch(
    mode: GameMode,
    p1Handling: HandlingConfig,
    p2Handling: HandlingConfig,
    ruleConfig: RuleConfig,
    seed?: number,
  ): void {
    this.mode = mode;
    this.ruleConfig = { ...ruleConfig };
    this.players[0].handlingConfig = { ...p1Handling };
    this.players[1].handlingConfig = { ...p2Handling };
    this.players[0].ruleConfig = { ...this.ruleConfig };
    this.players[1].ruleConfig = { ...this.ruleConfig };

    this.wins = [0, 0];
    this.roundNumber = 1;
    this.roundWinner = null;
    this.matchWinner = null;
    this.roundOverTimer = 0;
    this.baseSeed = seed ?? ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0);
    this.startRound();
  }

  startRound(): void {
    const roundSeed = (this.baseSeed + this.roundNumber * 2654435761) >>> 0;
    const countdown = this.mode === 'practice' ? 60 : 180; // 1s practice, 3s versus
    this.players[0].reset(roundSeed, countdown);
    this.players[1].reset(roundSeed, countdown);
    this.roundWinner = null;
    this.roundOverTimer = 0;
    this.elapsedFrames = 0;
    this.status = 'playing';
  }

  updateHandling(playerIndex: 0 | 1, config: HandlingConfig): void {
    this.players[playerIndex].handlingConfig = { ...config };
  }

  tick(p1Input: FrameInput, p2Input: FrameInput): GameEvent[] {
    const events: GameEvent[] = [];

    if (this.status === 'round_over') {
      this.roundOverTimer--;
      if (this.roundOverTimer <= 0) {
        this.roundNumber++;
        this.startRound();
      }
      return events;
    }

    if (this.status !== 'playing') {
      return events;
    }

    if (this.mode === 'practice') {
      const e0 = this.players[0].tick(p1Input);
      events.push(...e0);
      this.elapsedFrames = this.players[0].elapsedFrames;
      if (this.players[0].phase === 'topout') {
        this.status = 'match_over';
        this.matchWinner = null;
      }
      return events;
    }

    // Versus mode: advance both players simultaneously on the exact same 60Hz tick
    const e0 = this.players[0].tick(p1Input);
    const e1 = this.players[1].tick(p2Input);
    events.push(...e0, ...e1);

    this.elapsedFrames = Math.max(this.players[0].elapsedFrames, this.players[1].elapsedFrames);

    // Route outgoing attacks between opponents
    const atk0 = this.players[0].outgoingAttackThisTick;
    const atk1 = this.players[1].outgoingAttackThisTick;
    if (atk0 > 0) {
      this.players[1].receiveGarbage(atk0);
    }
    if (atk1 > 0) {
      this.players[0].receiveGarbage(atk1);
    }

    // Check Top Out / Round winner
    const dead0 = this.players[0].phase === 'topout';
    const dead1 = this.players[1].phase === 'topout';

    if (dead0 || dead1) {
      if (dead0 && dead1) {
        this.roundWinner = -1; // simultaneous draw
      } else if (dead0) {
        this.roundWinner = 1;
        this.wins[1]++;
      } else {
        this.roundWinner = 0;
        this.wins[0]++;
      }

      if (this.wins[0] >= this.ruleConfig.targetWins) {
        this.matchWinner = 0;
        this.status = 'match_over';
      } else if (this.wins[1] >= this.ruleConfig.targetWins) {
        this.matchWinner = 1;
        this.status = 'match_over';
      } else {
        this.status = 'round_over';
        this.roundOverTimer = FPS * 2; // 2 seconds between rounds
      }
    }

    return events;
  }

  getSnapshot(): MatchSnapshot {
    return {
      mode: this.mode,
      status: this.status,
      roundNumber: this.roundNumber,
      wins: [this.wins[0], this.wins[1]],
      roundWinner: this.roundWinner,
      matchWinner: this.matchWinner,
      elapsedFrames: this.elapsedFrames,
      marginMultiplier: getMarginMultiplier(this.elapsedFrames, this.ruleConfig.marginTimeSeconds),
      roundOverTimer: this.roundOverTimer,
    };
  }
}
