import { DEFAULT_RULE_CONFIG, FPS, getMarginMultiplier, PPT2_HANDLING_PRESET } from './constants';
import { convertCrossPlayAttack } from './crossPlay';
import { PlayerEngine } from './playerEngine';
import { PuyoEngine } from '../puyo/puyoEngine';
import type { FrameInput, GameEvent, GameKind, HandlingConfig, RuleConfig } from './types';

export type GameMode = 'vs_cpu' | 'vs_local' | 'practice' | 'online';
export type MatchStatus = 'idle' | 'playing' | 'round_over' | 'match_over';
export type SlotEngine = PlayerEngine | PuyoEngine;

export interface MatchSnapshot {
  mode: GameMode;
  slotKinds: [GameKind, GameKind];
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
  slotKinds: [GameKind, GameKind];
  /** Tetris engines (kept directly accessible for backwards compatibility) */
  players: [PlayerEngine, PlayerEngine];
  /** Puyo engines */
  puyoPlayers: [PuyoEngine, PuyoEngine];
  /** Active slot engines (either Tetris or Puyo per player!) */
  slots: [SlotEngine, SlotEngine];

  ruleConfig: RuleConfig;
  status: MatchStatus = 'idle';

  roundNumber = 1;
  wins: [number, number] = [0, 0];
  roundWinner: number | null = null;
  matchWinner: number | null = null;
  roundOverTimer = 0;
  elapsedFrames = 0;
  private baseSeed = 1;
  /** Tracks cumulative nuisance sent during an active Puyo chain for exact Puyo->Tetris conversion */
  private puyoChainCumNuisance: [number, number] = [0, 0];
  private puyoChainCumConverted: [number, number] = [0, 0];

  constructor(
    mode: GameMode = 'vs_cpu',
    p1Handling: HandlingConfig = PPT2_HANDLING_PRESET,
    p2Handling: HandlingConfig = PPT2_HANDLING_PRESET,
    ruleConfig: RuleConfig = DEFAULT_RULE_CONFIG,
    slotKinds: [GameKind, GameKind] = ['tetris', 'tetris'],
  ) {
    this.mode = mode;
    this.slotKinds = [slotKinds[0], slotKinds[1]];
    this.ruleConfig = { ...ruleConfig };
    this.baseSeed = Date.now() & 0x7fffffff;

    this.players = [
      new PlayerEngine(0, this.baseSeed, p1Handling, this.ruleConfig),
      new PlayerEngine(1, this.baseSeed, p2Handling, this.ruleConfig),
    ];
    this.puyoPlayers = [
      new PuyoEngine(0, this.baseSeed, p1Handling, this.ruleConfig),
      new PuyoEngine(1, this.baseSeed, p2Handling, this.ruleConfig),
    ];
    this.slots = [
      this.slotKinds[0] === 'puyo' ? this.puyoPlayers[0] : this.players[0],
      this.slotKinds[1] === 'puyo' ? this.puyoPlayers[1] : this.players[1],
    ];
  }

  startMatch(
    mode: GameMode,
    p1Handling: HandlingConfig,
    p2Handling: HandlingConfig,
    ruleConfig: RuleConfig,
    seed?: number,
    slotKinds?: [GameKind, GameKind],
  ): void {
    this.mode = mode;
    if (slotKinds) {
      this.slotKinds = [slotKinds[0], slotKinds[1]];
    }
    this.ruleConfig = { ...ruleConfig };

    for (let i = 0; i < 2; i++) {
      const h = i === 0 ? p1Handling : p2Handling;
      this.players[i].handlingConfig = { ...h };
      this.players[i].ruleConfig = { ...this.ruleConfig };
      this.puyoPlayers[i].handlingConfig = { ...h };
      this.puyoPlayers[i].ruleConfig = { ...this.ruleConfig };
    }

    this.slots = [
      this.slotKinds[0] === 'puyo' ? this.puyoPlayers[0] : this.players[0],
      this.slotKinds[1] === 'puyo' ? this.puyoPlayers[1] : this.players[1],
    ];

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
    const countdown = this.mode === 'practice' ? 60 : 180;
    this.slots[0].reset(roundSeed, countdown);
    this.slots[1].reset(roundSeed, countdown);
    this.roundWinner = null;
    this.roundOverTimer = 0;
    this.elapsedFrames = 0;
    this.puyoChainCumNuisance = [0, 0];
    this.puyoChainCumConverted = [0, 0];
    this.status = 'playing';
  }

  updateHandling(playerIndex: 0 | 1, config: HandlingConfig): void {
    this.players[playerIndex].handlingConfig = { ...config };
    this.puyoPlayers[playerIndex].handlingConfig = { ...config };
  }

  updateRules(rules: RuleConfig): void {
    this.ruleConfig = { ...rules };
    for (let i = 0; i < 2; i++) {
      this.players[i].ruleConfig = { ...rules };
      this.puyoPlayers[i].ruleConfig = { ...rules };
    }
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
      const e0 = this.slots[0].tick(p1Input);
      events.push(...e0);
      this.elapsedFrames = this.slots[0].elapsedFrames;
      if (this.slots[0].phase === 'topout') {
        this.status = 'match_over';
        this.matchWinner = null;
      }
      return events;
    }

    const s0 = this.slots[0];
    const s1 = this.slots[1];
    const e0 = s0.tick(p1Input);
    const e1 = s1.tick(p2Input);
    events.push(...e0, ...e1);

    this.elapsedFrames = Math.max(s0.elapsedFrames, s1.elapsedFrames);

    // Cross-play & two-stage chain-end garbage routing (PPT2 exact!):
    // - Tetris vs Tetris: attacks confirm immediately (standard 30F delay gauge)
    // - Any match involving Puyo: attacks preview UNCONFIRMED while chain/REN is active,
    //   and ONLY confirm to drop when the attacker's chain/REN completely finishes!
    const routeAttack = (idx: 0 | 1, attacker: SlotEngine, defender: SlotEngine) => {
      const immediateConfirm = attacker.gameKind === 'tetris' && defender.gameKind === 'tetris';
      if (attacker.outgoingAttackThisTick > 0) {
        let converted: number;
        if (attacker.gameKind === 'puyo' && defender.gameKind === 'tetris') {
          // Convert cumulatively across the whole Puyo chain so streaming steps match exact whole-chain totals!
          this.puyoChainCumNuisance[idx] += attacker.outgoingAttackThisTick;
          const totalLines = convertCrossPlayAttack(
            'puyo',
            'tetris',
            this.puyoChainCumNuisance[idx],
          );
          converted = Math.max(0, totalLines - this.puyoChainCumConverted[idx]);
          this.puyoChainCumConverted[idx] += converted;
        } else {
          converted = convertCrossPlayAttack(
            attacker.gameKind,
            defender.gameKind,
            attacker.outgoingAttackThisTick,
          );
        }
        if (converted > 0) {
          defender.receiveGarbage(converted, immediateConfirm);
        }
      }
      if (!immediateConfirm && attacker.attackConfirmThisTick) {
        defender.confirmIncomingGarbage();
        this.puyoChainCumNuisance[idx] = 0;
        this.puyoChainCumConverted[idx] = 0;
      }
    };

    routeAttack(0, s0, s1);
    routeAttack(1, s1, s0);

    const dead0 = s0.phase === 'topout';
    const dead1 = s1.phase === 'topout';

    if (dead0 || dead1) {
      if (dead0 && dead1) {
        this.roundWinner = -1;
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
        this.roundOverTimer = FPS * 2;
      }
    }

    return events;
  }

  getSnapshot(): MatchSnapshot {
    return {
      mode: this.mode,
      slotKinds: [this.slotKinds[0], this.slotKinds[1]],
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
