import { useCallback, useEffect, useRef, useState } from 'react';
import { AiController } from '../ai/aiController';
import { getDifficultyProfile } from '../ai/difficulty';
import { SoundEngine } from '../audio/soundEngine';
import { FRAME_MS } from '../core/constants';
import { MatchEngine, type GameMode, type MatchSnapshot } from '../core/matchEngine';
import { createEmptyInput, type PlayerStats } from '../core/types';
import { InputManager } from '../input/inputManager';
import { CanvasRenderer } from '../render/canvasRenderer';
import { EffectsManager } from '../render/effects';
import { ResultOverlay } from './ResultOverlay';
import type { AppSettings } from './SettingsModal';

interface MatchViewProps {
  mode: GameMode;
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
  const aiRef = useRef<AiController | null>(null);
  const fxRef = useRef<EffectsManager>(new EffectsManager());
  const soundRef = useRef<SoundEngine>(new SoundEngine());
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const reportedMatchOverRef = useRef(false);

  const [paused, setPaused] = useState(false);
  const [resultState, setResultState] = useState<{
    snapshot: MatchSnapshot;
    p1Stats: PlayerStats;
    p2Stats: PlayerStats;
  } | null>(null);

  // Refs synced with latest React props so the 60Hz RAF loop never restarts unnecessarily
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const pausedRef = useRef(paused || settingsOpen);
  pausedRef.current = paused || settingsOpen;
  const cpuLevelRef = useRef(cpuLevel);
  cpuLevelRef.current = cpuLevel;
  const cpuSpeedRef = useRef(cpuSpeedOverride);
  cpuSpeedRef.current = cpuSpeedOverride;

  const cpuProfile = getDifficultyProfile(cpuLevel, cpuSpeedOverride);
  const p1Label = 'PLAYER 1';
  const p2Label =
    mode === 'vs_cpu' ? `CPU Lv.${cpuLevel} (${cpuProfile.tierName})` : 'PLAYER 2';

  const startFreshMatch = useCallback(() => {
    const m = matchRef.current;
    if (!m) return;
    soundRef.current.unlock();
    fxRef.current.reset();
    aiRef.current?.setDifficulty(cpuLevelRef.current, cpuSpeedRef.current);
    aiRef.current?.reset();
    m.startMatch(
      mode,
      settingsRef.current.handling,
      settingsRef.current.handling,
      settingsRef.current.rules,
    );
    reportedMatchOverRef.current = false;
    setResultState(null);
    setPaused(false);
  }, [mode]);

  // Apply live audio/visual/handling/rule changes immediately
  useEffect(() => {
    soundRef.current.volume = settings.visualAudio.volume;
    soundRef.current.muted = settings.visualAudio.muted;
    fxRef.current.shakeScale = settings.visualAudio.shakeScale;
    if (matchRef.current) {
      matchRef.current.updateHandling(0, settings.handling);
      matchRef.current.updateHandling(1, settings.handling);
      matchRef.current.ruleConfig = { ...settings.rules };
      matchRef.current.players[0].ruleConfig = { ...settings.rules };
      matchRef.current.players[1].ruleConfig = { ...settings.rules };
    }
  }, [settings]);

  // Apply CPU difficulty changes live
  useEffect(() => {
    aiRef.current?.setDifficulty(cpuLevel, cpuSpeedOverride);
  }, [cpuLevel, cpuSpeedOverride]);

  // Initialize MatchEngine, AiController, CanvasRenderer, and deterministic 60Hz loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const match = new MatchEngine(
      mode,
      settingsRef.current.handling,
      settingsRef.current.handling,
      settingsRef.current.rules,
    );
    matchRef.current = match;

    const ai = mode === 'vs_cpu' ? new AiController(cpuLevelRef.current, cpuSpeedRef.current, true) : null;
    aiRef.current = ai;

    const renderer = new CanvasRenderer(canvas);
    rendererRef.current = renderer;

    const handleResize = () => {
      if (canvasRef.current && rendererRef.current) {
        rendererRef.current.resize(canvasRef.current);
      }
    };
    window.addEventListener('resize', handleResize);

    // Start match immediately
    fxRef.current.reset();
    reportedMatchOverRef.current = false;
    soundRef.current.unlock();
    match.startMatch(
      mode,
      settingsRef.current.handling,
      settingsRef.current.handling,
      settingsRef.current.rules,
    );

    const unlockAudio = () => soundRef.current.unlock();
    window.addEventListener('keydown', unlockAudio, { once: true });
    window.addEventListener('pointerdown', unlockAudio, { once: true });

    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;
    let prevRoundNumber = match.roundNumber;

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);

      const dt = Math.min(100, now - lastTime); // clamp dt to prevent huge catch-up after tab switch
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

          // Reset AI state cleanly whenever a new round starts
          if (match.roundNumber !== prevRoundNumber) {
            prevRoundNumber = match.roundNumber;
            ai?.reset();
          }

          const inputMgr = inputManagerRef.current;
          const p1In = inputMgr ? inputMgr.pollFrameInput(0) : createEmptyInput();
          let p2In = createEmptyInput();

          if (mode === 'vs_cpu' && ai) {
            p2In = ai.getInput(match.players[1], match.players[0]);
          } else if (mode === 'vs_local' && inputMgr) {
            p2In = inputMgr.pollFrameInput(1);
          }

          const events = match.tick(p1In, p2In);
          if (events.length > 0) {
            fxRef.current.ingestEvents(events);
            soundRef.current.playEvents(events, 0);
          }
          fxRef.current.tick();

          const snap = match.getSnapshot();
          if (snap.status === 'match_over' && !reportedMatchOverRef.current) {
            reportedMatchOverRef.current = true;
            setResultState({
              snapshot: snap,
              p1Stats: { ...match.players[0].stats },
              p2Stats: { ...match.players[1].stats },
            });
            break;
          }
        }
      } else {
        accumulator = 0;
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
      ai?.dispose();
      aiRef.current = null;
      matchRef.current = null;
    };
  }, [mode, inputManagerRef]);

  // Global hotkeys inside MatchView: Esc/P to Pause, R to Quick Restart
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

  return (
    <div className="match-root">
      <div className="match-topbar">
        <div className="match-topbar-group">
          <button className="topbar-btn" onClick={onBackToTitle}>
            ← タイトル
          </button>
          <span style={{ fontSize: 13, fontWeight: 800, color: '#e2e8f0', marginLeft: 4 }}>
            {mode === 'vs_cpu'
              ? `VS CPU Lv.${cpuLevel} (${cpuProfile.tierName})`
              : mode === 'practice'
                ? 'PRACTICE MODE'
                : 'LOCAL 2P VERSUS'}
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
