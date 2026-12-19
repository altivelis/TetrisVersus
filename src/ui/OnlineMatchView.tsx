import { useCallback, useEffect, useRef, useState } from 'react';
import { SoundEngine } from '../audio/soundEngine';
import { DEFAULT_RULE_CONFIG, FRAME_MS } from '../core/constants';
import { MatchEngine, type MatchSnapshot } from '../core/matchEngine';
import { createEmptyInput, type PlayerStats, type RuleConfig } from '../core/types';
import type { InputManager } from '../input/inputManager';
import { PeerClient, type ConnectionState } from '../net/peerClient';
import {
  applySnapshotToMirrorPlayer,
  capturePlayerSnapshot,
  NET_PROTOCOL_VERSION,
  normalizeRoomCode,
  type NetMessage,
  type NetRole,
} from '../net/protocol';
import { CanvasRenderer } from '../render/canvasRenderer';
import { EffectsManager } from '../render/effects';
import { ResultOverlay } from './ResultOverlay';
import type { AppSettings } from './SettingsModal';

interface OnlineMatchViewProps {
  initialRoomCode?: string;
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
  const [joinInput, setJoinInput] = useState<string>(normalizeRoomCode(initialRoomCode));
  const [roomCode, setRoomCode] = useState<string>('');
  const [role, setRole] = useState<NetRole | null>(null);
  const [connState, setConnState] = useState<ConnectionState>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [copiedFlag, setCopiedFlag] = useState<'code' | 'url' | null>(null);

  // Lobby synced state
  const [opponentName, setOpponentName] = useState<string>('OPPONENT');
  const [hostReady, setHostReady] = useState<boolean>(true);
  const [guestReady, setGuestReady] = useState<boolean>(false);
  const [activeRules, setActiveRules] = useState<RuleConfig>(settings.rules);
  const [rematchWaiting, setRematchWaiting] = useState<boolean>(false);
  const [opponentWantsRematch, setOpponentWantsRematch] = useState<boolean>(false);
  const [disconnectBanner, setDisconnectBanner] = useState<string | null>(null);

  // Result overlay
  const [resultState, setResultState] = useState<{
    snapshot: MatchSnapshot;
    p1Stats: PlayerStats;
    p2Stats: PlayerStats;
  } | null>(null);

  // Engine & Networking Refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const peerRef = useRef<PeerClient | null>(null);
  const matchRef = useRef<MatchEngine | null>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const fxRef = useRef<EffectsManager>(new EffectsManager());
  const soundRef = useRef<SoundEngine>(new SoundEngine());

  // Live synced refs for callbacks & 60Hz loop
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
  const hostReadyRef = useRef(hostReady);
  hostReadyRef.current = hostReady;
  const guestReadyRef = useRef(guestReady);
  guestReadyRef.current = guestReady;
  const activeRulesRef = useRef(activeRules);
  activeRulesRef.current = activeRules;

  // Match-round bookkeeping refs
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

  // Apply live audio/visual/handling settings
  useEffect(() => {
    soundRef.current.volume = settings.visualAudio.volume;
    soundRef.current.muted = settings.visualAudio.muted;
    fxRef.current.shakeScale = settings.visualAudio.shakeScale;
    if (matchRef.current) {
      matchRef.current.updateHandling(0, settings.handling);
    }
    // If host changes rules while in lobby, broadcast immediately to guest!
    if (roleRef.current === 'host' && stageRef.current !== 'playing') {
      setActiveRules(settings.rules);
      activeRulesRef.current = settings.rules;
      peerRef.current?.send({
        type: 'lobby_sync',
        hostName: playerNameRef.current.trim() || 'HOST',
        guestName: opponentNameRef.current,
        rules: settings.rules,
        hostReady: hostReadyRef.current,
        guestReady: guestReadyRef.current,
      });
    }
  }, [settings]);

  const clearNextRoundTimer = useCallback(() => {
    if (nextRoundTimerRef.current !== null) {
      window.clearTimeout(nextRoundTimerRef.current);
      nextRoundTimerRef.current = null;
    }
  }, []);

  /** Initialize MatchEngine for an online round with shared seed & authoritative rules */
  const beginLocalRound = useCallback(
    (roundNumber: number, seed: number, rules: RuleConfig, hostWins: number, guestWins: number) => {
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
        );
      }

      const m = matchRef.current;
      m.mode = 'online';
      m.ruleConfig = { ...rules };
      m.players[0].handlingConfig = { ...settingsRef.current.handling };
      m.players[0].ruleConfig = { ...rules };
      m.players[1].ruleConfig = { ...rules };

      // Display wins from local player's perspective: [myWins, oppWins]
      const isHost = roleRef.current === 'host';
      m.wins = isHost ? [hostWins, guestWins] : [guestWins, hostWins];
      m.roundNumber = roundNumber;
      m.roundWinner = null;
      m.matchWinner = null;
      m.roundOverTimer = 0;
      m.elapsedFrames = 0;
      m.status = 'playing';

      m.players[0].reset(seed, 180); // 3-second countdown
      m.players[1].reset(seed, 180);
      fxRef.current.reset();
      soundRef.current.unlock();
    },
    [clearNextRoundTimer],
  );

  /** Host resolves round outcome and broadcasts to guest */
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
          setResultState({
            snapshot: m.getSnapshot(),
            p1Stats: { ...m.players[0].stats },
            p2Stats: { ...m.players[1].stats },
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
          if (roleRef.current === 'host') {
            peerRef.current?.send({
              type: 'lobby_sync',
              hostName: playerNameRef.current.trim() || 'HOST',
              guestName: cleanName,
              rules: activeRulesRef.current,
              hostReady: hostReadyRef.current,
              guestReady: guestReadyRef.current,
            });
          }
          break;
        }

        case 'lobby_sync': {
          if (roleRef.current === 'guest') {
            setOpponentName(msg.hostName);
            opponentNameRef.current = msg.hostName;
            setActiveRules(msg.rules);
            activeRulesRef.current = msg.rules;
            setHostReady(msg.hostReady);
            setGuestReady(msg.guestReady);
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
          beginLocalRound(1, msg.seed, msg.rules, 0, 0);
          break;
        }

        case 'start_round': {
          beginLocalRound(
            msg.roundNumber,
            msg.seed,
            activeRulesRef.current,
            msg.wins[0],
            msg.wins[1],
          );
          break;
        }

        case 'state': {
          if (msg.roundNumber !== currentRoundRef.current) return;
          const m = matchRef.current;
          if (!m) return;
          applySnapshotToMirrorPlayer(m.players[1], msg.snapshot);
          break;
        }

        case 'attack': {
          if (msg.roundNumber !== currentRoundRef.current) return;
          if (msg.seq <= lastRecvAttackSeqRef.current) return;
          lastRecvAttackSeqRef.current = msg.seq;

          const m = matchRef.current;
          if (!m || m.status !== 'playing') return;

          // Apply opponent's attack to OUR incoming garbage queue!
          if (msg.lines > 0) {
            m.players[0].receiveGarbage(msg.lines);
          }

          // Trigger visual callout & audio feedback on opponent's right-hand board
          const clearEvent = {
            type: 'line_clear' as const,
            playerIndex: 1,
            frame: m.elapsedFrames,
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
          };
          fxRef.current.ingestEvents([clearEvent]);
          soundRef.current.playEvents([clearEvent], 0);
          break;
        }

        case 'topout': {
          if (msg.roundNumber !== currentRoundRef.current) return;
          const m = matchRef.current;
          if (m) {
            m.players[1].phase = 'topout';
            fxRef.current.ingestEvents([
              { type: 'topout', playerIndex: 1, frame: m.elapsedFrames },
            ]);
            soundRef.current.playEvents(
              [{ type: 'topout', playerIndex: 1, frame: m.elapsedFrames }],
              0,
            );
          }
          // Host adjudicates: Guest topped out -> Host wins round!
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
          // Map host-perspective wins to guest-perspective [myWins, oppWins]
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
          setResultState({
            snapshot: m.getSnapshot(),
            p1Stats: { ...m.players[0].stats },
            p2Stats: { ...m.players[1].stats },
          });
          break;
        }

        case 'rematch_request': {
          setOpponentWantsRematch(true);
          if (roleRef.current === 'host' && rematchWaiting) {
            // Both ready -> start immediately!
            const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
            baseSeedRef.current = seed;
            peerRef.current?.send({
              type: 'start_match',
              seed,
              rules: activeRulesRef.current,
            });
            beginLocalRound(1, seed, activeRulesRef.current, 0, 0);
          }
          break;
        }
      }
    },
    [beginLocalRound, hostResolveRound, rematchWaiting],
  );

  // Keep latest message handler accessible to PeerClient without recreating connection
  const handleMsgRef = useRef(handleIncomingMessage);
  handleMsgRef.current = handleIncomingMessage;

  // Create PeerClient once on mount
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

  // 60Hz Fixed Timestep Loop when in `playing` stage!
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
    let lastSentPieces = -1;
    let lastSentPhase = '';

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

          const inputMgr = inputManagerRef.current;
          // Local 60Hz simulation ONLY for our own board (`players[0]`) — ZERO network input delay!
          const p1Input =
            inputMgr && !settingsOpenRef.current
              ? inputMgr.pollFrameInput(0)
              : createEmptyInput();

          const localEvents = m.players[0].tick(p1Input);
          m.elapsedFrames = m.players[0].elapsedFrames;

          if (localEvents.length > 0) {
            fxRef.current.ingestEvents(localEvents);
            soundRef.current.playEvents(localEvents, 0);

            // Immediately transmit outgoing attacks & clear callouts reliably!
            for (const ev of localEvents) {
              if (ev.type === 'line_clear' && ev.clear) {
                const c = ev.clear;
                if (c.sentGarbage > 0 || c.callout || c.isPerfectClear || c.combo >= 2) {
                  peerRef.current?.send({
                    type: 'attack',
                    roundNumber: currentRoundRef.current,
                    seq: ++attackSeqRef.current,
                    lines: c.sentGarbage,
                    callout: c.callout,
                    spin: c.spin,
                    isBackToBack: c.isBackToBack,
                    combo: c.combo,
                    isPerfectClear: c.isPerfectClear,
                    linesCleared: c.linesCleared,
                  });
                }
              }
            }
          }

          // Local Top Out check
          if (
            m.players[0].phase === 'topout' &&
            localTopoutSentRoundRef.current !== currentRoundRef.current
          ) {
            localTopoutSentRoundRef.current = currentRoundRef.current;
            // Send final board snapshot before topout signal
            peerRef.current?.send({
              type: 'state',
              roundNumber: currentRoundRef.current,
              snapshot: capturePlayerSnapshot(m.players[0]),
            });
            peerRef.current?.send({
              type: 'topout',
              roundNumber: currentRoundRef.current,
            });
            if (roleRef.current === 'host') {
              // Host topped out -> Guest wins round!
              hostResolveRound(currentRoundRef.current, 'guest');
            }
          }

          // Stream compact board state at 20Hz (every 3 frames) OR immediately on lock/phase change
          syncTickCounter++;
          const curPieces = m.players[0].stats.piecesPlaced;
          const curPhase = m.players[0].phase;
          const urgent = curPieces !== lastSentPieces || curPhase !== lastSentPhase;
          if (urgent || syncTickCounter >= 3) {
            syncTickCounter = 0;
            lastSentPieces = curPieces;
            lastSentPhase = curPhase;
            peerRef.current?.send({
              type: 'state',
              roundNumber: currentRoundRef.current,
              snapshot: capturePlayerSnapshot(m.players[0]),
            });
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

  // Actions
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
    });
    beginLocalRound(1, seed, rulesToUse, 0, 0);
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
      // Host can launch rematch immediately if opponent requested, or request & launch
      const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
      baseSeedRef.current = seed;
      peerRef.current.send({
        type: 'start_match',
        seed,
        rules: activeRulesRef.current,
      });
      beginLocalRound(1, seed, activeRulesRef.current, 0, 0);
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
                WebRTC 直接接続 ・ サーバー不要 ・ 自分の操作は60Hz完全ローカル処理（遅延ゼロ）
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
            <>
              <div className="panel">
                <div className="setting-row" style={{ marginBottom: 14 }}>
                  <div className="setting-info">
                    <div className="setting-name">プレイヤー名</div>
                    <div className="setting-sub">対戦画面に表示される名前（最大14文字）</div>
                  </div>
                  <input
                    type="text"
                    maxLength={14}
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    placeholder="PLAYER"
                    style={{
                      padding: '8px 12px',
                      borderRadius: 8,
                      background: '#0a0f1c',
                      border: '1px solid rgba(148,163,184,0.35)',
                      color: '#f8fafc',
                      fontWeight: 700,
                      width: 180,
                    }}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                  {/* Host Card */}
                  <div
                    className="trait-box"
                    style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}
                  >
                    <div style={{ fontSize: 16, fontWeight: 800, color: '#38bdf8' }}>
                      ルームを作る（ホスト）
                    </div>
                    <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.5 }}>
                      6桁の合言葉（ルームID）と招待URLを発行します。対戦ルール（先取数など）はホストの設定が適用されます。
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

                  {/* Guest Card */}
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
            </>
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
                  <div style={{ fontSize: 12, color: '#86efac', marginTop: 6 }}>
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
                  <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 6 }}>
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
                  <div className="setting-name">対戦ルール（ホスト設定を同期）</div>
                  <div className="setting-sub">
                    {rules.targetWins}本先取 · 180°回転: {rules.allow180 ? 'ON' : 'OFF'} · All-Spin:{' '}
                    {rules.allSpinBonus ? 'ON' : 'OFF'} · マージン:{' '}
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
            ONLINE ROOM: {roomCode}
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
