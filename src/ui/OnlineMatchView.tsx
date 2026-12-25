import { useCallback, useEffect, useRef, useState } from 'react';
import { SoundEngine } from '../audio/soundEngine';
import { DEFAULT_RULE_CONFIG, FPS, FRAME_MS } from '../core/constants';
import { convertCrossPlayAttack } from '../core/crossPlay';
import { MatchEngine, type MatchSnapshot } from '../core/matchEngine';
import { createEmptyInput, type GameKind, type RuleConfig } from '../core/types';
import type { InputManager } from '../input/inputManager';
import { PeerClient, type ConnectionState } from '../net/peerClient';
import {
  applyPuyoSnapshotToMirror,
  applySnapshotToMirrorPlayer,
  capturePlayerSnapshot,
  capturePuyoSnapshot,
  NET_PROTOCOL_VERSION,
  normalizeRoomCode,
  type NetMessage,
  type NetRole,
} from '../net/protocol';
import { CanvasRenderer } from '../render/canvasRenderer';
import { EffectsManager } from '../render/effects';
import { extractSlotStats, ResultOverlay, type SlotStatsSummary } from './ResultOverlay';
import type { AppSettings } from './SettingsModal';

interface OnlineMatchViewProps {
  initialRoomCode?: string;
  initialGameKind: GameKind;
  settings: AppSettings;
  settingsOpen: boolean;
  onOpenSettings: () => void;
  onBackToTitle: () => void;
  inputManagerRef: React.MutableRefObject<InputManager | null>;
}

type OnlineStage = 'setup' | 'lobby' | 'playing';

const NAME_STORAGE_KEY = 'tetris-versus-player-name';

export function OnlineMatchView({
  initialRoomCode = '',
  initialGameKind,
  settings,
  settingsOpen,
  onOpenSettings,
  onBackToTitle,
  inputManagerRef,
}: OnlineMatchViewProps) {
  const [stage, setStage] = useState<OnlineStage>('setup');
  const [playerName, setPlayerName] = useState<string>(() => {
    const saved = localStorage.getItem(NAME_STORAGE_KEY);
    return saved && saved.trim() ? saved.trim().slice(0, 14) : 'PLAYER';
  });
  const [myKind, setMyKind] = useState<GameKind>(initialGameKind);
  const [oppKind, setOppKind] = useState<GameKind>('tetris');

  const [joinInput, setJoinInput] = useState<string>(normalizeRoomCode(initialRoomCode));
  const [roomCode, setRoomCode] = useState<string>('');
  const [role, setRole] = useState<NetRole | null>(null);
  const [connState, setConnState] = useState<ConnectionState>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [copiedFlag, setCopiedFlag] = useState<'code' | 'url' | null>(null);

  const [opponentName, setOpponentName] = useState<string>('OPPONENT');
  const [hostReady, setHostReady] = useState<boolean>(true);
  const [guestReady, setGuestReady] = useState<boolean>(false);
  const [activeRules, setActiveRules] = useState<RuleConfig>(settings.rules);
  const [rematchWaiting, setRematchWaiting] = useState<boolean>(false);
  const [opponentWantsRematch, setOpponentWantsRematch] = useState<boolean>(false);
  const [disconnectBanner, setDisconnectBanner] = useState<string | null>(null);

  const [resultState, setResultState] = useState<{
    snapshot: MatchSnapshot;
    p1Stats: SlotStatsSummary;
    p2Stats: SlotStatsSummary;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const peerRef = useRef<PeerClient | null>(null);
  const matchRef = useRef<MatchEngine | null>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const fxRef = useRef<EffectsManager>(new EffectsManager());
  const soundRef = useRef<SoundEngine>(new SoundEngine());

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const settingsOpenRef = useRef(settingsOpen);
  settingsOpenRef.current = settingsOpen;
  const roleRef = useRef<NetRole | null>(role);
  roleRef.current = role;
  const stageRef = useRef<OnlineStage>(stage);
  stageRef.current = stage;
  const playerNameRef = useRef(playerName);
  playerNameRef.current = playerName;
  const opponentNameRef = useRef(opponentName);
  opponentNameRef.current = opponentName;
  const myKindRef = useRef<GameKind>(myKind);
  myKindRef.current = myKind;
  const oppKindRef = useRef<GameKind>(oppKind);
  oppKindRef.current = oppKind;
  const hostReadyRef = useRef(hostReady);
  hostReadyRef.current = hostReady;
  const guestReadyRef = useRef(guestReady);
  guestReadyRef.current = guestReady;
  const activeRulesRef = useRef(activeRules);
  activeRulesRef.current = activeRules;

  const currentRoundRef = useRef(1);
  const hostWinsRef = useRef(0);
  const guestWinsRef = useRef(0);
  const attackSeqRef = useRef(0);
  const lastRecvAttackSeqRef = useRef(0);
  const roundResolvedRef = useRef<number>(0);
  const localTopoutSentRoundRef = useRef<number>(0);
  const nextRoundTimerRef = useRef<number | null>(null);
  const baseSeedRef = useRef<number>(1);

  useEffect(() => {
    try {
      localStorage.setItem(NAME_STORAGE_KEY, playerName.trim() || 'PLAYER');
    } catch {
      // ignore
    }
  }, [playerName]);

  const sendLobbySyncIfHost = useCallback(() => {
    if (roleRef.current !== 'host' || !peerRef.current?.isConnected()) return;
    peerRef.current.send({
      type: 'lobby_sync',
      hostName: playerNameRef.current.trim() || 'HOST',
      guestName: opponentNameRef.current,
      hostKind: myKindRef.current,
      guestKind: oppKindRef.current,
      rules: activeRulesRef.current,
      hostReady: hostReadyRef.current,
      guestReady: guestReadyRef.current,
    });
  }, []);

  useEffect(() => {
    soundRef.current.volume = settings.visualAudio.volume;
    soundRef.current.muted = settings.visualAudio.muted;
    fxRef.current.shakeScale = settings.visualAudio.shakeScale;
    if (matchRef.current) {
      matchRef.current.updateHandling(0, settings.handling);
    }
    if (roleRef.current === 'host' && stageRef.current !== 'playing') {
      setActiveRules(settings.rules);
      activeRulesRef.current = settings.rules;
      sendLobbySyncIfHost();
    }
  }, [settings, sendLobbySyncIfHost]);

  const clearNextRoundTimer = useCallback(() => {
    if (nextRoundTimerRef.current !== null) {
      window.clearTimeout(nextRoundTimerRef.current);
      nextRoundTimerRef.current = null;
    }
  }, []);

  const beginLocalRound = useCallback(
    (
      roundNumber: number,
      seed: number,
      rules: RuleConfig,
      hostWins: number,
      guestWins: number,
      localKind: GameKind,
      remoteKind: GameKind,
    ) => {
      clearNextRoundTimer();
      currentRoundRef.current = roundNumber;
      hostWinsRef.current = hostWins;
      guestWinsRef.current = guestWins;
      attackSeqRef.current = 0;
      lastRecvAttackSeqRef.current = 0;
      roundResolvedRef.current = 0;
      localTopoutSentRoundRef.current = 0;

      setActiveRules(rules);
      activeRulesRef.current = rules;
      setResultState(null);
      setRematchWaiting(false);
      setOpponentWantsRematch(false);
      setStage('playing');

      if (!matchRef.current) {
        matchRef.current = new MatchEngine(
          'online',
          settingsRef.current.handling,
          settingsRef.current.handling,
          rules,
          [localKind, remoteKind],
        );
      }

      const m = matchRef.current;
      m.startMatch(
        'online',
        settingsRef.current.handling,
        settingsRef.current.handling,
        rules,
        seed,
        [localKind, remoteKind],
      );
      // Override round number & perspective wins cleanly
      const isHost = roleRef.current === 'host';
      m.wins = isHost ? [hostWins, guestWins] : [guestWins, hostWins];
      m.roundNumber = roundNumber;
      m.slots[0].reset(seed, 180);
      m.slots[1].reset(seed, 180);
      m.status = 'playing';

      fxRef.current.reset();
      soundRef.current.unlock();
    },
    [clearNextRoundTimer],
  );

  const hostResolveRound = useCallback(
    (roundNumber: number, winner: 'host' | 'guest' | 'draw') => {
      if (roleRef.current !== 'host') return;
      if (roundResolvedRef.current === roundNumber) return;
      roundResolvedRef.current = roundNumber;

      let hw = hostWinsRef.current;
      let gw = guestWinsRef.current;
      if (winner === 'host') hw++;
      else if (winner === 'guest') gw++;
      hostWinsRef.current = hw;
      guestWinsRef.current = gw;

      const targetWins = activeRulesRef.current.targetWins;
      const m = matchRef.current;

      if (hw >= targetWins || gw >= targetWins) {
        const matchWinner: 'host' | 'guest' = hw >= targetWins ? 'host' : 'guest';
        peerRef.current?.send({
          type: 'match_result',
          winner: matchWinner,
          wins: [hw, gw],
        });
        if (m) {
          m.wins = [hw, gw];
          m.matchWinner = matchWinner === 'host' ? 0 : 1;
          m.status = 'match_over';
          if (m.matchWinner === 0) soundRef.current.play('victory', 0.85);
          setResultState({
            snapshot: m.getSnapshot(),
            p1Stats: extractSlotStats(m.slots[0]),
            p2Stats: extractSlotStats(m.slots[1]),
          });
        }
      } else {
        peerRef.current?.send({
          type: 'round_result',
          roundNumber,
          winner,
          wins: [hw, gw],
        });
        if (m) {
          m.wins = [hw, gw];
          m.roundWinner = winner === 'host' ? 0 : winner === 'guest' ? 1 : -1;
          m.status = 'round_over';
        }
        clearNextRoundTimer();
        nextRoundTimerRef.current = window.setTimeout(() => {
          if (!peerRef.current?.isConnected()) return;
          const nextRound = roundNumber + 1;
          const nextSeed = (baseSeedRef.current + nextRound * 2654435761) >>> 0;
          peerRef.current.send({
            type: 'start_round',
            roundNumber: nextRound,
            seed: nextSeed,
            wins: [hostWinsRef.current, guestWinsRef.current],
          });
          beginLocalRound(
            nextRound,
            nextSeed,
            activeRulesRef.current,
            hostWinsRef.current,
            guestWinsRef.current,
            myKindRef.current,
            oppKindRef.current,
          );
        }, 2100);
      }
    },
    [beginLocalRound, clearNextRoundTimer],
  );

  const handleIncomingMessage = useCallback(
    (msg: NetMessage) => {
      switch (msg.type) {
        case 'hello': {
          const cleanName = (msg.name || 'OPPONENT').slice(0, 14);
          setOpponentName(cleanName);
          opponentNameRef.current = cleanName;
          const incomingKind: GameKind = msg.gameKind === 'puyo' ? 'puyo' : 'tetris';
          setOppKind(incomingKind);
          oppKindRef.current = incomingKind;
          if (roleRef.current === 'host') {
            sendLobbySyncIfHost();
          }
          break;
        }

        case 'lobby_sync': {
          if (roleRef.current === 'guest') {
            setOpponentName(msg.hostName);
            opponentNameRef.current = msg.hostName;
            setOppKind(msg.hostKind);
            oppKindRef.current = msg.hostKind;
            setActiveRules(msg.rules);
            activeRulesRef.current = msg.rules;
            setHostReady(msg.hostReady);
            setGuestReady(msg.guestReady);
          }
          break;
        }

        case 'set_game_kind': {
          setOppKind(msg.gameKind);
          oppKindRef.current = msg.gameKind;
          if (roleRef.current === 'host') {
            sendLobbySyncIfHost();
          }
          break;
        }

        case 'set_ready': {
          if (roleRef.current === 'host') {
            setGuestReady(msg.ready);
            guestReadyRef.current = msg.ready;
          } else {
            setHostReady(msg.ready);
            hostReadyRef.current = msg.ready;
          }
          break;
        }

        case 'start_match': {
          baseSeedRef.current = msg.seed;
          const isHost = roleRef.current === 'host';
          const localKind = isHost ? msg.hostKind : msg.guestKind;
          const remoteKind = isHost ? msg.guestKind : msg.hostKind;
          setMyKind(localKind);
          myKindRef.current = localKind;
          setOppKind(remoteKind);
          oppKindRef.current = remoteKind;
          beginLocalRound(1, msg.seed, msg.rules, 0, 0, localKind, remoteKind);
          break;
        }

        case 'start_round': {
          beginLocalRound(
            msg.roundNumber,
            msg.seed,
            activeRulesRef.current,
            msg.wins[0],
            msg.wins[1],
            myKindRef.current,
            oppKindRef.current,
          );
          break;
        }

        case 'state': {
          if (msg.roundNumber !== currentRoundRef.current) return;
          const m = matchRef.current;
          if (!m || m.slots[1].gameKind !== 'tetris') return;
          applySnapshotToMirrorPlayer(m.slots[1], msg.snapshot);
          break;
        }

        case 'puyo_state': {
          if (msg.roundNumber !== currentRoundRef.current) return;
          const m = matchRef.current;
          if (!m || m.slots[1].gameKind !== 'puyo') return;
          applyPuyoSnapshotToMirror(m.slots[1], msg.snapshot);
          break;
        }

        case 'attack': {
          if (msg.roundNumber !== currentRoundRef.current) return;
          if (msg.seq <= lastRecvAttackSeqRef.current) return;
          lastRecvAttackSeqRef.current = msg.seq;

          const m = matchRef.current;
          if (!m || m.status !== 'playing') return;

          const localSlot = m.slots[0];
          const converted = convertCrossPlayAttack(msg.fromKind, localSlot.gameKind, msg.lines);
          const immediateConfirm =
            msg.confirmed ?? (msg.fromKind === 'tetris' && localSlot.gameKind === 'tetris');
          if (converted > 0) {
            localSlot.receiveGarbage(converted, immediateConfirm);
          }

          const fxEvents = [];
          if (msg.fromKind === 'puyo' && msg.chainStep) {
            fxEvents.push({
              type: 'puyo_chain' as const,
              playerIndex: 1,
              frame: m.elapsedFrames,
              gameKind: 'puyo' as const,
              chainStep: msg.chainStep,
              puyoPopped: msg.puyoPopped,
              originNormX: msg.originNormX,
              originNormY: msg.originNormY,
              accentColor: msg.accentColor,
            });
          } else {
            fxEvents.push({
              type: 'line_clear' as const,
              playerIndex: 1,
              frame: m.elapsedFrames,
              gameKind: 'tetris' as const,
              lines: msg.linesCleared,
              clear: {
                pieceType: 'T' as const,
                linesCleared: msg.linesCleared,
                clearedRows: [],
                spin: msg.spin,
                isBackToBack: msg.isBackToBack,
                combo: msg.combo,
                isPerfectClear: msg.isPerfectClear,
                baseAttack: msg.lines,
                b2bAttack: 0,
                comboAttack: 0,
                totalAttack: msg.lines,
                cancelledGarbage: 0,
                sentGarbage: msg.lines,
                callout: msg.callout,
              },
            });
          }

          if (msg.lines > 0) {
            // Launches PPT2 flying garbage projectile from opponent's board -> our garbage gauge/tray!
            fxEvents.push({
              type: 'garbage_sent' as const,
              playerIndex: 1,
              frame: m.elapsedFrames,
              gameKind: msg.fromKind,
              lines: msg.lines,
              chainStep: msg.chainStep,
              originNormX: msg.originNormX,
              originNormY: msg.originNormY,
              accentColor: msg.accentColor,
            });
          }

          fxRef.current.ingestEvents(fxEvents, true);
          soundRef.current.playEvents(fxEvents, 0);
          break;
        }

        case 'confirm_attack': {
          if (msg.roundNumber !== currentRoundRef.current) return;
          const m = matchRef.current;
          if (!m || m.status !== 'playing') return;
          m.slots[0].confirmIncomingGarbage();
          break;
        }

        case 'topout': {
          if (msg.roundNumber !== currentRoundRef.current) return;
          const m = matchRef.current;
          if (m) {
            m.slots[1].phase = 'topout';
            const ev = [
              {
                type: 'topout' as const,
                playerIndex: 1,
                frame: m.elapsedFrames,
                gameKind: m.slots[1].gameKind,
              },
            ];
            fxRef.current.ingestEvents(ev, true);
            soundRef.current.playEvents(ev, 0);
          }
          if (roleRef.current === 'host') {
            hostResolveRound(msg.roundNumber, 'host');
          }
          break;
        }

        case 'round_result': {
          const m = matchRef.current;
          if (!m) return;
          roundResolvedRef.current = msg.roundNumber;
          hostWinsRef.current = msg.wins[0];
          guestWinsRef.current = msg.wins[1];
          m.wins = [msg.wins[1], msg.wins[0]];
          m.roundWinner = msg.winner === 'guest' ? 0 : msg.winner === 'host' ? 1 : -1;
          m.status = 'round_over';
          break;
        }

        case 'match_result': {
          const m = matchRef.current;
          if (!m) return;
          hostWinsRef.current = msg.wins[0];
          guestWinsRef.current = msg.wins[1];
          m.wins = [msg.wins[1], msg.wins[0]];
          m.matchWinner = msg.winner === 'guest' ? 0 : msg.winner === 'host' ? 1 : null;
          m.status = 'match_over';
          if (m.matchWinner === 0) soundRef.current.play('victory', 0.85);
          setResultState({
            snapshot: m.getSnapshot(),
            p1Stats: extractSlotStats(m.slots[0]),
            p2Stats: extractSlotStats(m.slots[1]),
          });
          break;
        }

        case 'rematch_request': {
          setOpponentWantsRematch(true);
          if (roleRef.current === 'host' && rematchWaiting) {
            const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
            baseSeedRef.current = seed;
            peerRef.current?.send({
              type: 'start_match',
              seed,
              rules: activeRulesRef.current,
              hostKind: myKindRef.current,
              guestKind: oppKindRef.current,
            });
            beginLocalRound(
              1,
              seed,
              activeRulesRef.current,
              0,
              0,
              myKindRef.current,
              oppKindRef.current,
            );
          }
          break;
        }
      }
    },
    [beginLocalRound, hostResolveRound, rematchWaiting, sendLobbySyncIfHost],
  );

  const handleMsgRef = useRef(handleIncomingMessage);
  handleMsgRef.current = handleIncomingMessage;

  useEffect(() => {
    const client = new PeerClient({
      onStateChange: (nextState, detail) => {
        setConnState(nextState);
        if (detail) setStatusMessage(detail);

        if (nextState === 'connected') {
          setDisconnectBanner(null);
          setStage('lobby');
          client.send({
            type: 'hello',
            name: playerNameRef.current.trim() || (client.role === 'host' ? 'HOST' : 'GUEST'),
            gameKind: myKindRef.current,
            protocolVersion: NET_PROTOCOL_VERSION,
          });
        } else if (nextState === 'disconnected') {
          clearNextRoundTimer();
          if (stageRef.current === 'playing' || stageRef.current === 'lobby') {
            setDisconnectBanner(detail || '相手との接続が切断されました。');
          }
        }
      },
      onMessage: (msg) => handleMsgRef.current(msg),
      onPingUpdate: (rtt) => setPingMs(rtt),
    });

    peerRef.current = client;

    return () => {
      clearNextRoundTimer();
      client.disconnect();
      peerRef.current = null;
    };
  }, [clearNextRoundTimer]);

  // 60Hz Fixed Timestep Loop during online match
  useEffect(() => {
    if (stage !== 'playing') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new CanvasRenderer(canvas);
    rendererRef.current = renderer;

    const handleResize = () => {
      if (canvasRef.current && rendererRef.current) {
        rendererRef.current.resize(canvasRef.current);
      }
    };
    window.addEventListener('resize', handleResize);

    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;
    let syncTickCounter = 0;
    let lastSentCount = -1;
    let lastSentPhase = '';
    let prevCountdownSec = -1;

    const sendLocalSnapshot = (m: MatchEngine) => {
      const slot0 = m.slots[0];
      if (slot0.gameKind === 'puyo') {
        peerRef.current?.send({
          type: 'puyo_state',
          roundNumber: currentRoundRef.current,
          snapshot: capturePuyoSnapshot(slot0),
        });
      } else {
        peerRef.current?.send({
          type: 'state',
          roundNumber: currentRoundRef.current,
          snapshot: capturePlayerSnapshot(slot0),
        });
      }
    };

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);
      const dt = Math.min(100, now - lastTime);
      lastTime = now;

      const m = matchRef.current;
      if (!m) return;

      if (m.status === 'playing') {
        accumulator += dt;
        let steps = 0;

        while (accumulator >= FRAME_MS && steps < 4) {
          accumulator -= FRAME_MS;
          steps++;

          const slot0 = m.slots[0];

          if (slot0.phase === 'countdown' && slot0.countdownTimer > 0) {
            const sec = Math.ceil(slot0.countdownTimer / FPS);
            if (sec !== prevCountdownSec) {
              prevCountdownSec = sec;
              soundRef.current.play('countdown_tick', 0.65);
            }
          } else if (prevCountdownSec > 0 && slot0.phase !== 'countdown') {
            prevCountdownSec = 0;
            soundRef.current.play('countdown_go', 0.78);
          }

          const inputMgr = inputManagerRef.current;
          const p1Input =
            inputMgr && !settingsOpenRef.current
              ? inputMgr.pollFrameInput(0)
              : createEmptyInput();

          const localEvents = slot0.tick(p1Input);
          m.elapsedFrames = slot0.elapsedFrames;

          if (localEvents.length > 0) {
            fxRef.current.ingestEvents(localEvents, true);
            soundRef.current.playEvents(localEvents, 0);

            // Transmit outgoing attacks / chains reliably!
            const immediateConfirm =
              slot0.gameKind === 'tetris' && oppKindRef.current === 'tetris';
            if (slot0.gameKind === 'tetris') {
              for (const ev of localEvents) {
                if (ev.type === 'line_clear' && ev.clear) {
                  const c = ev.clear;
                  if (c.sentGarbage > 0 || c.callout || c.isPerfectClear || c.combo >= 2) {
                    peerRef.current?.send({
                      type: 'attack',
                      roundNumber: currentRoundRef.current,
                      seq: ++attackSeqRef.current,
                      fromKind: 'tetris',
                      lines: c.sentGarbage,
                      callout: c.callout,
                      spin: c.spin,
                      isBackToBack: c.isBackToBack,
                      combo: c.combo,
                      isPerfectClear: c.isPerfectClear,
                      linesCleared: c.linesCleared,
                      originNormX: ev.originNormX,
                      originNormY: ev.originNormY,
                      accentColor: ev.accentColor,
                      confirmed: immediateConfirm,
                    });
                  }
                }
              }
            } else {
              // Puyo attack / chain sync (unconfirmed while chain runs!)
              const chainEv = localEvents.find((e) => e.type === 'puyo_chain');
              const sentEv = localEvents.find((e) => e.type === 'garbage_sent');
              if (chainEv || sentEv) {
                peerRef.current?.send({
                  type: 'attack',
                  roundNumber: currentRoundRef.current,
                  seq: ++attackSeqRef.current,
                  fromKind: 'puyo',
                  lines: sentEv?.lines ?? 0,
                  callout: chainEv?.chainStep ? `${chainEv.chainStep} CHAIN!` : '',
                  spin: 'none',
                  isBackToBack: false,
                  combo: -1,
                  isPerfectClear: false,
                  linesCleared: 0,
                  chainStep: chainEv?.chainStep,
                  puyoPopped: chainEv?.puyoPopped,
                  originNormX: (sentEv ?? chainEv)?.originNormX,
                  originNormY: (sentEv ?? chainEv)?.originNormY,
                  accentColor: (sentEv ?? chainEv)?.accentColor,
                  confirmed: false,
                });
              }
            }

            // Confirm pending unconfirmed attacks on opponent the exact frame our chain/REN ends!
            if (!immediateConfirm && slot0.attackConfirmThisTick) {
              peerRef.current?.send({
                type: 'confirm_attack',
                roundNumber: currentRoundRef.current,
              });
            }
          }

          // Also confirm even on ticks with zero localEvents (e.g. non-chaining lock ending Tetris REN or Quick chain end!)
          if (localEvents.length === 0) {
            const immediateConfirm =
              slot0.gameKind === 'tetris' && oppKindRef.current === 'tetris';
            if (!immediateConfirm && slot0.attackConfirmThisTick) {
              peerRef.current?.send({
                type: 'confirm_attack',
                roundNumber: currentRoundRef.current,
              });
            }
          }

          if (
            slot0.phase === 'topout' &&
            localTopoutSentRoundRef.current !== currentRoundRef.current
          ) {
            localTopoutSentRoundRef.current = currentRoundRef.current;
            sendLocalSnapshot(m);
            peerRef.current?.send({
              type: 'topout',
              roundNumber: currentRoundRef.current,
            });
            if (roleRef.current === 'host') {
              hostResolveRound(currentRoundRef.current, 'guest');
            }
          }

          syncTickCounter++;
          const curCount =
            slot0.gameKind === 'puyo' ? slot0.stats.pairsPlaced : slot0.stats.piecesPlaced;
          const curPhase = slot0.phase;
          const urgent = curCount !== lastSentCount || curPhase !== lastSentPhase;
          if (urgent || syncTickCounter >= 3) {
            syncTickCounter = 0;
            lastSentCount = curCount;
            lastSentPhase = curPhase;
            sendLocalSnapshot(m);
          }

          fxRef.current.tick();
        }
      } else {
        accumulator = 0;
        fxRef.current.tick();
      }

      renderer.render(m, fxRef.current, {
        ghostOpacity: settingsRef.current.visualAudio.ghostOpacity,
        gridOpacity: settingsRef.current.visualAudio.gridOpacity,
        p1Label: playerNameRef.current.trim() || 'YOU',
        p2Label: opponentNameRef.current || 'OPPONENT',
      });
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
    };
  }, [stage, hostResolveRound, inputManagerRef]);

  const handleChangeMyKind = (next: GameKind) => {
    setMyKind(next);
    myKindRef.current = next;
    if (peerRef.current?.isConnected()) {
      peerRef.current.send({ type: 'set_game_kind', gameKind: next });
      if (roleRef.current === 'host') {
        sendLobbySyncIfHost();
      }
    }
  };

  const handleCreateRoom = () => {
    setDisconnectBanner(null);
    setRole('host');
    roleRef.current = 'host';
    setHostReady(true);
    setGuestReady(false);
    setActiveRules(settings.rules);
    activeRulesRef.current = settings.rules;
    const code = peerRef.current?.createRoom() ?? '';
    setRoomCode(code);
  };

  const handleJoinRoom = () => {
    setDisconnectBanner(null);
    const cleaned = normalizeRoomCode(joinInput);
    if (cleaned.length < 3) return;
    setRole('guest');
    roleRef.current = 'guest';
    setRoomCode(cleaned);
    peerRef.current?.joinRoom(cleaned);
  };

  const handleStartMatch = () => {
    if (role !== 'host' || !peerRef.current?.isConnected()) return;
    const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
    baseSeedRef.current = seed;
    const rulesToUse = settings.rules;
    peerRef.current.send({
      type: 'start_match',
      seed,
      rules: rulesToUse,
      hostKind: myKindRef.current,
      guestKind: oppKindRef.current,
    });
    beginLocalRound(1, seed, rulesToUse, 0, 0, myKindRef.current, oppKindRef.current);
  };

  const handleToggleGuestReady = () => {
    const next = !guestReady;
    setGuestReady(next);
    guestReadyRef.current = next;
    peerRef.current?.send({ type: 'set_ready', ready: next });
  };

  const handleRematch = () => {
    if (!peerRef.current?.isConnected()) {
      handleLeaveRoom();
      return;
    }
    if (role === 'host') {
      const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
      baseSeedRef.current = seed;
      peerRef.current.send({
        type: 'start_match',
        seed,
        rules: activeRulesRef.current,
        hostKind: myKindRef.current,
        guestKind: oppKindRef.current,
      });
      beginLocalRound(
        1,
        seed,
        activeRulesRef.current,
        0,
        0,
        myKindRef.current,
        oppKindRef.current,
      );
    } else {
      setRematchWaiting(true);
      peerRef.current.send({ type: 'rematch_request' });
    }
  };

  const handleLeaveRoom = () => {
    clearNextRoundTimer();
    peerRef.current?.disconnect();
    setStage('setup');
    setRole(null);
    setRoomCode('');
    setPingMs(null);
    setResultState(null);
    setDisconnectBanner(null);
    setStatusMessage('');
  };

  const copyToClipboard = (text: string, flag: 'code' | 'url') => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedFlag(flag);
    window.setTimeout(() => setCopiedFlag(null), 1600);
  };

  const inviteUrl =
    typeof window !== 'undefined' && roomCode
      ? `${window.location.origin}${window.location.pathname}?room=${roomCode}`
      : '';

  // ================= SETUP / LOBBY VIEW =================
  if (stage !== 'playing') {
    const rules = activeRules ?? DEFAULT_RULE_CONFIG;
    return (
      <div className="title-root">
        <div className="title-container" style={{ maxWidth: 740 }}>
          <div className="title-header">
            <div>
              <h1 className="brand-title" style={{ fontSize: 30 }}>
                ONLINE VERSUS (P2P)
              </h1>
              <div className="brand-sub">
                WebRTC 直接接続 ・ ぷよ vs テト異種戦対応 ・ 自分の操作は60Hz完全ローカル処理
              </div>
            </div>
            <div className="header-actions">
              <button className="btn-secondary" onClick={onOpenSettings}>
                ⚙ 設定
              </button>
              <button
                className="btn-secondary"
                onClick={() => {
                  handleLeaveRoom();
                  onBackToTitle();
                }}
              >
                ← タイトルへ
              </button>
            </div>
          </div>

          {stage === 'setup' && (
            <div className="panel">
              <div className="setting-row" style={{ marginBottom: 10 }}>
                <div className="setting-info">
                  <div className="setting-name">プレイヤー名 & 使用ゲーム</div>
                  <div className="setting-sub">ロビーに入ってからも自由に変更できます</div>
                </div>
                <div className="setting-ctrl">
                  <button
                    className={`preset-btn ${myKind === 'tetris' ? 'active' : ''}`}
                    onClick={() => handleChangeMyKind('tetris')}
                  >
                    テトリス
                  </button>
                  <button
                    className={`preset-btn ${myKind === 'puyo' ? 'active' : ''}`}
                    style={
                      myKind === 'puyo'
                        ? { borderColor: '#f472b6', background: 'rgba(244,114,182,0.2)' }
                        : undefined
                    }
                    onClick={() => handleChangeMyKind('puyo')}
                  >
                    ぷよぷよ
                  </button>
                  <input
                    type="text"
                    maxLength={14}
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    placeholder="PLAYER"
                    style={{
                      padding: '7px 10px',
                      borderRadius: 8,
                      background: '#0a0f1c',
                      border: '1px solid rgba(148,163,184,0.35)',
                      color: '#f8fafc',
                      fontWeight: 700,
                      width: 140,
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                <div
                  className="trait-box"
                  style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}
                >
                  <div style={{ fontSize: 16, fontWeight: 800, color: '#38bdf8' }}>
                    ルームを作る（ホスト）
                  </div>
                  <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.5 }}>
                    6桁の合言葉と招待URLを発行します。先取本数やルールはホスト設定が適用されます。
                  </div>

                  {connState === 'waiting' && roomCode ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
                      <div
                        style={{
                          textAlign: 'center',
                          padding: '12px 10px',
                          borderRadius: 10,
                          background: 'rgba(56,189,248,0.12)',
                          border: '1.5px dashed rgba(56,189,248,0.6)',
                          fontFamily: 'Consolas, monospace',
                          fontSize: 28,
                          fontWeight: 900,
                          letterSpacing: '0.2em',
                          color: '#38bdf8',
                        }}
                      >
                        {roomCode}
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          className="btn-secondary"
                          style={{ flex: 1 }}
                          onClick={() => copyToClipboard(roomCode, 'code')}
                        >
                          {copiedFlag === 'code' ? '✓ コピー済' : 'IDをコピー'}
                        </button>
                        <button
                          className="btn-secondary"
                          style={{ flex: 1 }}
                          onClick={() => copyToClipboard(inviteUrl, 'url')}
                        >
                          {copiedFlag === 'url' ? '✓ URLコピー済' : '招待URLコピー'}
                        </button>
                      </div>
                      <button className="preset-btn" onClick={handleLeaveRoom}>
                        キャンセル
                      </button>
                    </div>
                  ) : (
                    <button
                      className="btn-primary"
                      style={{ marginTop: 'auto', padding: '11px 16px', fontSize: 14 }}
                      disabled={connState === 'opening' || connState === 'connecting'}
                      onClick={handleCreateRoom}
                    >
                      {connState === 'opening' ? '作成中...' : 'ルームを作成する'}
                    </button>
                  )}
                </div>

                <div
                  className="trait-box"
                  style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}
                >
                  <div style={{ fontSize: 16, fontWeight: 800, color: '#f472b6' }}>
                    ルームに参加（ゲスト）
                  </div>
                  <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.5 }}>
                    ホストから共有された6桁のルームIDを入力して接続します。
                  </div>
                  <input
                    type="text"
                    value={joinInput}
                    onChange={(e) => setJoinInput(normalizeRoomCode(e.target.value))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleJoinRoom();
                    }}
                    placeholder="例: A7K3M9"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: '#0a0f1c',
                      border: '1px solid rgba(244,114,182,0.45)',
                      color: '#f8fafc',
                      fontFamily: 'Consolas, monospace',
                      fontSize: 20,
                      fontWeight: 900,
                      letterSpacing: '0.18em',
                      textAlign: 'center',
                    }}
                  />
                  <button
                    className="btn-primary"
                    style={{
                      marginTop: 'auto',
                      padding: '11px 16px',
                      fontSize: 14,
                      background: 'linear-gradient(135deg, #ec4899 0%, #8b5cf6 100%)',
                    }}
                    disabled={
                      joinInput.length < 3 ||
                      connState === 'connecting' ||
                      connState === 'opening'
                    }
                    onClick={handleJoinRoom}
                  >
                    {connState === 'connecting' ? '接続中...' : 'ルームに参加する'}
                  </button>
                </div>
              </div>

              {statusMessage && (
                <div
                  style={{
                    marginTop: 14,
                    padding: '10px 14px',
                    borderRadius: 10,
                    fontSize: 13,
                    background:
                      connState === 'error'
                        ? 'rgba(244, 63, 94, 0.16)'
                        : 'rgba(56, 189, 248, 0.12)',
                    border: `1px solid ${
                      connState === 'error'
                        ? 'rgba(244, 63, 94, 0.5)'
                        : 'rgba(56, 189, 248, 0.35)'
                    }`,
                    color: connState === 'error' ? '#fda4af' : '#bae6fd',
                  }}
                >
                  {statusMessage}
                </div>
              )}
            </div>
          )}

          {stage === 'lobby' && (
            <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10,
                }}
              >
                <div>
                  <div style={{ fontSize: 12, color: '#94a3b8' }}>接続済みルーム</div>
                  <div
                    style={{
                      fontFamily: 'Consolas, monospace',
                      fontSize: 24,
                      fontWeight: 900,
                      color: '#38bdf8',
                      letterSpacing: '0.12em',
                    }}
                  >
                    {roomCode}
                  </div>
                </div>
                <div className="pill-badge active">
                  P2P 接続中 {pingMs !== null ? `· Ping ${pingMs}ms` : ''}
                </div>
              </div>

              {disconnectBanner && (
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: 'rgba(244, 63, 94, 0.18)',
                    border: '1px solid rgba(244, 63, 94, 0.5)',
                    color: '#fda4af',
                    fontSize: 13,
                  }}
                >
                  {disconnectBanner}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="trait-box" style={{ padding: 14 }}>
                  <div className="trait-label">あなた ({role === 'host' ? 'ホスト' : 'ゲスト'})</div>
                  <div style={{ fontSize: 18, fontWeight: 900, color: '#38bdf8', marginTop: 4 }}>
                    {playerName || 'PLAYER'}
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                    <button
                      className={`preset-btn ${myKind === 'tetris' ? 'active' : ''}`}
                      onClick={() => handleChangeMyKind('tetris')}
                    >
                      テトリス
                    </button>
                    <button
                      className={`preset-btn ${myKind === 'puyo' ? 'active' : ''}`}
                      style={
                        myKind === 'puyo'
                          ? { borderColor: '#f472b6', background: 'rgba(244,114,182,0.2)' }
                          : undefined
                      }
                      onClick={() => handleChangeMyKind('puyo')}
                    >
                      ぷよぷよ
                    </button>
                  </div>
                  <div style={{ fontSize: 12, color: '#86efac', marginTop: 8 }}>
                    {role === 'host'
                      ? '✓ 準備完了（ホスト）'
                      : guestReady
                        ? '✓ 準備完了！'
                        : '準備ボタンを押してください'}
                  </div>
                </div>
                <div className="trait-box" style={{ padding: 14 }}>
                  <div className="trait-label">
                    対戦相手 ({role === 'host' ? 'ゲスト' : 'ホスト'})
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 900, color: '#f472b6', marginTop: 4 }}>
                    {opponentName}
                  </div>
                  <div style={{ marginTop: 8 }}>
                    <span
                      className="cpu-tier-tag"
                      style={{
                        background:
                          oppKind === 'puyo' ? 'rgba(244,114,182,0.2)' : 'rgba(56,189,248,0.2)',
                        color: oppKind === 'puyo' ? '#f472b6' : '#38bdf8',
                        border: `1px solid ${oppKind === 'puyo' ? '#f472b688' : '#38bdf888'}`,
                      }}
                    >
                      {oppKind === 'puyo' ? 'ぷよぷよ' : 'テトリス'}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 10 }}>
                    {role === 'host'
                      ? guestReady
                        ? '✓ 相手は準備完了！'
                        : '相手の準備を待っています...'
                      : '✓ ホストの開始待ち'}
                  </div>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">
                    対戦ルール（{myKind !== oppKind ? '⚡ 異種戦バランス適用' : '同種対戦'}）
                  </div>
                  <div className="setting-sub">
                    {rules.targetWins}本先取 · 180°回転: {rules.allow180 ? 'ON' : 'OFF'} · ぷよHD:{' '}
                    {rules.puyoHardDrop ? 'ON' : 'OFF'} · マージン:{' '}
                    {rules.marginTimeSeconds > 0 ? `${rules.marginTimeSeconds}秒` : 'OFF'}
                  </div>
                </div>
                {role === 'host' && (
                  <button className="btn-secondary" onClick={onOpenSettings}>
                    ルール変更
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <button className="btn-secondary" onClick={handleLeaveRoom}>
                  ルームを退出
                </button>

                {role === 'host' ? (
                  <button
                    className="btn-primary"
                    disabled={Boolean(disconnectBanner)}
                    onClick={handleStartMatch}
                  >
                    {guestReady ? '対戦スタート！' : '対戦を強制スタート'}
                  </button>
                ) : (
                  <button
                    className="btn-primary"
                    disabled={Boolean(disconnectBanner)}
                    style={
                      guestReady
                        ? { background: 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)' }
                        : undefined
                    }
                    onClick={handleToggleGuestReady}
                  >
                    {guestReady ? '✓ 準備OK（解除する）' : '準備完了にする'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ================= PLAYING VIEW =================
  return (
    <div className="match-root">
      <div className="match-topbar">
        <div className="match-topbar-group">
          <button
            className="topbar-btn"
            onClick={() => {
              handleLeaveRoom();
              onBackToTitle();
            }}
          >
            ← 退出
          </button>
          <span style={{ fontSize: 13, fontWeight: 800, color: '#38bdf8', marginLeft: 4 }}>
            ONLINE ROOM: {roomCode} ({myKind === 'puyo' ? 'PUYO' : 'TETRIS'} vs{' '}
            {oppKind === 'puyo' ? 'PUYO' : 'TETRIS'})
          </span>
          <span
            style={{
              fontSize: 12,
              fontFamily: 'Consolas, monospace',
              color: pingMs !== null && pingMs < 60 ? '#4ade80' : '#fbbf24',
              marginLeft: 8,
            }}
          >
            {pingMs !== null ? `PING ${pingMs}ms` : 'P2P'}
          </span>
        </div>

        <div className="match-topbar-group">
          <button className="topbar-btn" onClick={onOpenSettings}>
            ⚙ 操作設定
          </button>
        </div>
      </div>

      <div className="canvas-stage">
        <canvas ref={canvasRef} className="game-canvas" />
      </div>

      {disconnectBanner && !resultState && (
        <div className="overlay-backdrop">
          <div className="modal-card" style={{ maxWidth: 420, textAlign: 'center', padding: 24 }}>
            <h2 style={{ fontSize: 22, fontWeight: 900, color: '#fb7185', marginBottom: 10 }}>
              接続が切断されました
            </h2>
            <p style={{ fontSize: 13, color: '#94a3b8', marginBottom: 18 }}>{disconnectBanner}</p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
              <button className="btn-secondary" onClick={handleLeaveRoom}>
                ルーム選択へ
              </button>
              <button
                className="btn-primary"
                style={{ padding: '10px 20px', fontSize: 14 }}
                onClick={() => {
                  handleLeaveRoom();
                  onBackToTitle();
                }}
              >
                タイトルへ戻る
              </button>
            </div>
          </div>
        </div>
      )}

      {resultState && (
        <ResultOverlay
          mode="online"
          snapshot={resultState.snapshot}
          p1Label={playerName || 'YOU'}
          p2Label={opponentName || 'OPPONENT'}
          p1Stats={resultState.p1Stats}
          p2Stats={resultState.p2Stats}
          cpuLevel={50}
          onAdjustCpuLevel={() => {}}
          onRematch={handleRematch}
          onBackToTitle={() => {
            if (peerRef.current?.isConnected()) {
              setResultState(null);
              setStage('lobby');
            } else {
              handleLeaveRoom();
              onBackToTitle();
            }
          }}
          onlineStatusText={
            disconnectBanner
              ? '相手が切断しました'
              : role === 'host'
                ? opponentWantsRematch
                  ? '相手が再戦を希望しています！'
                  : 'ホストが「もう一戦」を押すと即開始します'
                : rematchWaiting
                  ? 'ホストの再戦開始を待っています...'
                  : '「もう一戦」でホストに再戦をリクエストします'
          }
          backLabel={peerRef.current?.isConnected() ? 'ロビーへ戻る' : 'タイトルへ戻る'}
        />
      )}
    </div>
  );
}
