import { useCallback, useEffect, useRef, useState } from 'react';
import { AiController } from '../ai/aiController';
import { getDifficultyProfile } from '../ai/difficulty';
import { SoundEngine } from '../audio/soundEngine';
import { FPS, FRAME_MS } from '../core/constants';
import { MatchEngine, type GameMode, type MatchSnapshot } from '../core/matchEngine';
import { createEmptyInput, type GameKind } from '../core/types';
import type { InputManager } from '../input/inputManager';
import { PuyoAiController } from '../puyo/ai/puyoAiController';
import { CanvasRenderer } from '../render/canvasRenderer';
import { EffectsManager } from '../render/effects';
import { extractSlotStats, ResultOverlay, type SlotStatsSummary } from './ResultOverlay';
import type { AppSettings } from './SettingsModal';

interface MatchViewProps {
  mode: GameMode;
  slotKinds: [GameKind, GameKind];
  cpuLevel: number;
  cpuSpeedOverride: number | null;
  settings: AppSettings;
  settingsOpen: boolean;
  onOpenSettings: () => void;
  onChangeCpuLevel: (lv: number) => void;
  onBackToTitle: () => void;
  inputManagerRef: React.MutableRefObject<InputManager | null>;
}

export function MatchView({
  mode,
  slotKinds,
  cpuLevel,
  cpuSpeedOverride,
  settings,
  settingsOpen,
  onOpenSettings,
  onChangeCpuLevel,
  onBackToTitle,
  inputManagerRef,
}: MatchViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const matchRef = useRef<MatchEngine | null>(null);
  const tetrisAiRef = useRef<AiController | null>(null);
  const puyoAiRef = useRef<PuyoAiController | null>(null);
  const fxRef = useRef<EffectsManager>(new EffectsManager());
  const soundRef = useRef<SoundEngine>(new SoundEngine());
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const reportedMatchOverRef = useRef(false);

  const [paused, setPaused] = useState(false);
  const [resultState, setResultState] = useState<{
    snapshot: MatchSnapshot;
    p1Stats: SlotStatsSummary;
    p2Stats: SlotStatsSummary;
  } | null>(null);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const pausedRef = useRef(paused || settingsOpen);
  pausedRef.current = paused || settingsOpen;
  const cpuLevelRef = useRef(cpuLevel);
  cpuLevelRef.current = cpuLevel;
  const cpuSpeedRef = useRef(cpuSpeedOverride);
  cpuSpeedRef.current = cpuSpeedOverride;
  const p1Kind = slotKinds[0];
  const p2Kind = slotKinds[1];

  const cpuProfile = getDifficultyProfile(cpuLevel, cpuSpeedOverride);
  const p1Label = 'PLAYER 1';
  const p2Label =
    mode === 'vs_cpu' ? `CPU Lv.${cpuLevel} (${cpuProfile.tierName})` : 'PLAYER 2';

  const startFreshMatch = useCallback(() => {
    const m = matchRef.current;
    if (!m) return;
    soundRef.current.unlock();
    fxRef.current.reset();
    tetrisAiRef.current?.setDifficulty(cpuLevelRef.current, cpuSpeedRef.current);
    tetrisAiRef.current?.reset();
    puyoAiRef.current?.setDifficulty(cpuLevelRef.current, cpuSpeedRef.current);
    puyoAiRef.current?.reset();
    m.startMatch(
      mode,
      settingsRef.current.handling,
      settingsRef.current.handling,
      settingsRef.current.rules,
      undefined,
      [p1Kind, p2Kind],
    );
    reportedMatchOverRef.current = false;
    setResultState(null);
    setPaused(false);
  }, [mode, p1Kind, p2Kind]);

  // Apply live audio/visual/handling/rule updates
  useEffect(() => {
    soundRef.current.volume = settings.visualAudio.volume;
    soundRef.current.muted = settings.visualAudio.muted;
    fxRef.current.shakeScale = settings.visualAudio.shakeScale;
    if (matchRef.current) {
      matchRef.current.updateHandling(0, settings.handling);
      matchRef.current.updateHandling(1, settings.handling);
      matchRef.current.updateRules(settings.rules);
    }
  }, [settings]);

  useEffect(() => {
    tetrisAiRef.current?.setDifficulty(cpuLevel, cpuSpeedOverride);
    puyoAiRef.current?.setDifficulty(cpuLevel, cpuSpeedOverride);
  }, [cpuLevel, cpuSpeedOverride]);

  // Initialize MatchEngine, CPU Worker, CanvasRenderer, and deterministic 60Hz loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const match = new MatchEngine(
      mode,
      settingsRef.current.handling,
      settingsRef.current.handling,
      settingsRef.current.rules,
      [p1Kind, p2Kind],
    );
    matchRef.current = match;

    const tetrisAi =
      mode === 'vs_cpu' && p2Kind === 'tetris'
        ? new AiController(cpuLevelRef.current, cpuSpeedRef.current, true)
        : null;
    const puyoAi =
      mode === 'vs_cpu' && p2Kind === 'puyo'
        ? new PuyoAiController(cpuLevelRef.current, cpuSpeedRef.current, true)
        : null;
    tetrisAiRef.current = tetrisAi;
    puyoAiRef.current = puyoAi;

    const renderer = new CanvasRenderer(canvas);
    rendererRef.current = renderer;

    const handleResize = () => {
      if (canvasRef.current && rendererRef.current) {
        rendererRef.current.resize(canvasRef.current);
      }
    };
    window.addEventListener('resize', handleResize);

    fxRef.current.reset();
    reportedMatchOverRef.current = false;
    soundRef.current.unlock();
    match.startMatch(
      mode,
      settingsRef.current.handling,
      settingsRef.current.handling,
      settingsRef.current.rules,
      undefined,
      [p1Kind, p2Kind],
    );

    const unlockAudio = () => soundRef.current.unlock();
    window.addEventListener('keydown', unlockAudio, { once: true });
    window.addEventListener('pointerdown', unlockAudio, { once: true });

    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;
    let prevRoundNumber = match.roundNumber;
    let prevCountdownSec = -1;

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);

      const dt = Math.min(100, now - lastTime);
      lastTime = now;

      if (match.status !== 'match_over') {
        reportedMatchOverRef.current = false;
      }

      if (!pausedRef.current && match.status !== 'match_over') {
        accumulator += dt;
        let safetySteps = 0;

        while (accumulator >= FRAME_MS && safetySteps < 4) {
          accumulator -= FRAME_MS;
          safetySteps++;

          if (match.roundNumber !== prevRoundNumber) {
            prevRoundNumber = match.roundNumber;
            prevCountdownSec = -1;
            tetrisAi?.reset();
            puyoAi?.reset();
          }

          // Countdown tick & GO SFX
          const s0 = match.slots[0];
          if (s0.phase === 'countdown' && s0.countdownTimer > 0) {
            const sec = Math.ceil(s0.countdownTimer / FPS);
            if (sec !== prevCountdownSec) {
              prevCountdownSec = sec;
              soundRef.current.play('countdown_tick', 0.65);
            }
          } else if (prevCountdownSec > 0 && s0.phase !== 'countdown') {
            prevCountdownSec = 0;
            soundRef.current.play('countdown_go', 0.78);
          }

          const inputMgr = inputManagerRef.current;
          const p1In = inputMgr ? inputMgr.pollFrameInput(0) : createEmptyInput();
          let p2In = createEmptyInput();

          if (mode === 'vs_cpu') {
            const s1 = match.slots[1];
            if (s1.gameKind === 'tetris' && tetrisAi) {
              p2In = tetrisAi.getInput(s1, match.slots[0]);
            } else if (s1.gameKind === 'puyo' && puyoAi) {
              p2In = puyoAi.getInput(s1, match.slots[0]);
            }
          } else if (mode === 'vs_local' && inputMgr) {
            p2In = inputMgr.pollFrameInput(1);
          }

          const events = match.tick(p1In, p2In);
          if (events.length > 0) {
            fxRef.current.ingestEvents(events, mode !== 'practice');
            soundRef.current.playEvents(events, 0);
          }
          fxRef.current.tick();

          const snap = match.getSnapshot();
          if (snap.status === 'match_over' && !reportedMatchOverRef.current) {
            reportedMatchOverRef.current = true;
            if (snap.matchWinner === 0) {
              soundRef.current.play('victory', 0.85);
            }
            setResultState({
              snapshot: snap,
              p1Stats: extractSlotStats(match.slots[0]),
              p2Stats: extractSlotStats(match.slots[1]),
            });
            break;
          }
        }
      } else {
        accumulator = 0;
        fxRef.current.tick();
      }

      const curProf = getDifficultyProfile(cpuLevelRef.current, cpuSpeedRef.current);
      renderer.render(match, fxRef.current, {
        ghostOpacity: settingsRef.current.visualAudio.ghostOpacity,
        gridOpacity: settingsRef.current.visualAudio.gridOpacity,
        p1Label: 'PLAYER 1',
        p2Label:
          mode === 'vs_cpu'
            ? `CPU Lv.${cpuLevelRef.current} (${curProf.tierName})`
            : 'PLAYER 2',
      });
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', unlockAudio);
      window.removeEventListener('pointerdown', unlockAudio);
      tetrisAi?.dispose();
      puyoAi?.dispose();
      tetrisAiRef.current = null;
      puyoAiRef.current = null;
      matchRef.current = null;
    };
  }, [mode, p1Kind, p2Kind, inputManagerRef]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (settingsOpen) return;
      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        if (!resultState) {
          setPaused((prev) => !prev);
        }
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        startFreshMatch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, resultState, startFreshMatch]);

  const kindTag = (k: GameKind) => (k === 'puyo' ? 'PUYO' : 'TETRIS');

  return (
    <div className="match-root">
      <div className="match-topbar">
        <div className="match-topbar-group">
          <button className="topbar-btn" onClick={onBackToTitle}>
            ← タイトル
          </button>
          <span style={{ fontSize: 13, fontWeight: 800, color: '#e2e8f0', marginLeft: 4 }}>
            {mode === 'vs_cpu'
              ? `${kindTag(p1Kind)} vs ${kindTag(p2Kind)} CPU Lv.${cpuLevel}`
              : mode === 'practice'
                ? `${kindTag(p1Kind)} PRACTICE`
                : `${kindTag(p1Kind)} vs ${kindTag(p2Kind)} LOCAL 2P`}
          </span>
          <span
            style={{
              fontSize: 11,
              color: '#94a3b8',
              marginLeft: 6,
              fontFamily: 'Consolas, monospace',
            }}
          >
            DAS {settings.handling.das}F · ARR {settings.handling.arr}F · ARE {settings.handling.are}F ·{' '}
            {settings.handling.inputBufferMode === 'ppt2' ? 'PPT2厳密' : '拡張先行'}
          </span>
        </div>

        <div className="match-topbar-group">
          <button className="topbar-btn" onClick={startFreshMatch}>
            ↻ リスタート (R)
          </button>
          <button className="topbar-btn" onClick={() => setPaused((p) => !p)}>
            {paused ? '▶ 再開' : '⏸ ポーズ (Esc)'}
          </button>
          <button className="topbar-btn" onClick={onOpenSettings}>
            ⚙ 設定
          </button>
        </div>
      </div>

      <div className="canvas-stage">
        <canvas ref={canvasRef} className="game-canvas" />
      </div>

      {paused && !settingsOpen && !resultState && (
        <div className="overlay-backdrop">
          <div className="modal-card" style={{ maxWidth: 380, textAlign: 'center', padding: 24 }}>
            <h2 style={{ fontSize: 24, fontWeight: 900, marginBottom: 16 }}>PAUSED</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button className="btn-primary" onClick={() => setPaused(false)}>
                ゲーム再開 (Esc)
              </button>
              <button className="btn-secondary" onClick={startFreshMatch}>
                最初からやり直す (R)
              </button>
              <button className="btn-secondary" onClick={onOpenSettings}>
                設定を変更する
              </button>
              <button className="btn-secondary" onClick={onBackToTitle}>
                タイトルへ戻る
              </button>
            </div>
          </div>
        </div>
      )}

      {resultState && (
        <ResultOverlay
          mode={mode}
          snapshot={resultState.snapshot}
          p1Label={p1Label}
          p2Label={p2Label}
          p1Stats={resultState.p1Stats}
          p2Stats={resultState.p2Stats}
          cpuLevel={cpuLevel}
          onAdjustCpuLevel={(lv) => onChangeCpuLevel(lv)}
          onRematch={startFreshMatch}
          onBackToTitle={onBackToTitle}
        />
      )}
    </div>
  );
}
