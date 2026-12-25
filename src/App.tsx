import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_RULE_CONFIG, PPT2_HANDLING_PRESET } from './core/constants';
import type { GameMode } from './core/matchEngine';
import type { GameKind } from './core/types';
import { InputManager } from './input/inputManager';
import { DEFAULT_P1_KEYS } from './input/keyBindings';
import { normalizeRoomCode } from './net/protocol';
import { MatchView } from './ui/MatchView';
import { OnlineMatchView } from './ui/OnlineMatchView';
import { SettingsModal, type AppSettings } from './ui/SettingsModal';
import { TitleScreen } from './ui/TitleScreen';

const STORAGE_KEY = 'tetris-versus-settings-v1';

function loadInitialSettings(): AppSettings {
  const defaults: AppSettings = {
    handling: { ...PPT2_HANDLING_PRESET },
    rules: { ...DEFAULT_RULE_CONFIG },
    p1Keys: { ...DEFAULT_P1_KEYS },
    visualAudio: {
      volume: 0.55,
      muted: false,
      ghostOpacity: 0.75,
      gridOpacity: 0.85,
      shakeScale: 0.85,
    },
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      handling: { ...defaults.handling, ...parsed.handling },
      rules: { ...defaults.rules, ...parsed.rules },
      p1Keys: { ...defaults.p1Keys, ...parsed.p1Keys },
      visualAudio: { ...defaults.visualAudio, ...parsed.visualAudio },
    };
  } catch {
    return defaults;
  }
}

function getInitialRoomFromUrl(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  return normalizeRoomCode(params.get('room') ?? '');
}

function loadSavedKind(key: string, fallback: GameKind): GameKind {
  try {
    const v = localStorage.getItem(key);
    return v === 'puyo' || v === 'tetris' ? v : fallback;
  } catch {
    return fallback;
  }
}

export function App() {
  const initialRoom = getInitialRoomFromUrl();
  const [screen, setScreen] = useState<'title' | 'match' | 'online'>(
    initialRoom.length >= 3 ? 'online' : 'title',
  );
  const [mode, setMode] = useState<GameMode>(initialRoom.length >= 3 ? 'online' : 'vs_cpu');
  const [p1Kind, setP1Kind] = useState<GameKind>(() =>
    loadSavedKind('tetris-versus-p1-kind', 'tetris'),
  );
  const [p2Kind, setP2Kind] = useState<GameKind>(() =>
    loadSavedKind('tetris-versus-p2-kind', 'tetris'),
  );
  const [inviteRoomCode, setInviteRoomCode] = useState<string>(initialRoom);
  const [cpuLevel, setCpuLevel] = useState<number>(() => {
    const saved = Number(localStorage.getItem('tetris-versus-cpu-level'));
    return Number.isFinite(saved) && saved >= 1 && saved <= 100 ? saved : 50;
  });
  const [cpuSpeedOverride, setCpuSpeedOverride] = useState<number | null>(null);
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [gamepadCount, setGamepadCount] = useState(0);

  const inputManagerRef = useRef<InputManager | null>(null);

  useEffect(() => {
    const mgr = new InputManager(settings.p1Keys);
    mgr.attach();
    inputManagerRef.current = mgr;

    const refreshPads = () => setGamepadCount(mgr.getConnectedGamepadsCount());
    refreshPads();
    window.addEventListener('gamepadconnected', refreshPads);
    window.addEventListener('gamepaddisconnected', refreshPads);
    const timer = window.setInterval(refreshPads, 1500);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('gamepadconnected', refreshPads);
      window.removeEventListener('gamepaddisconnected', refreshPads);
      mgr.detach();
      inputManagerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    inputManagerRef.current?.updateBindings(settings.p1Keys);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem('tetris-versus-cpu-level', String(cpuLevel));
      localStorage.setItem('tetris-versus-p1-kind', p1Kind);
      localStorage.setItem('tetris-versus-p2-kind', p2Kind);
    } catch {
      // ignore
    }
  }, [cpuLevel, p1Kind, p2Kind]);

  const handleSuspendInput = useCallback((suspended: boolean) => {
    if (inputManagerRef.current) {
      inputManagerRef.current.suspended = suspended;
      if (suspended) inputManagerRef.current.clearAll();
    }
  }, []);

  const handleReturnToTitle = useCallback(() => {
    setInviteRoomCode('');
    if (typeof window !== 'undefined' && window.location.search.includes('room=')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    setScreen('title');
  }, []);

  return (
    <>
      {screen === 'title' ? (
        <TitleScreen
          mode={mode}
          p1Kind={p1Kind}
          p2Kind={p2Kind}
          cpuLevel={cpuLevel}
          cpuSpeedOverride={cpuSpeedOverride}
          gamepadCount={gamepadCount}
          p1Keys={settings.p1Keys}
          targetWins={settings.rules.targetWins}
          onSelectMode={setMode}
          onSelectP1Kind={setP1Kind}
          onSelectP2Kind={setP2Kind}
          onChangeCpuLevel={setCpuLevel}
          onChangeCpuSpeedOverride={setCpuSpeedOverride}
          onOpenSettings={() => setSettingsOpen(true)}
          onStart={() => setScreen(mode === 'online' ? 'online' : 'match')}
        />
      ) : screen === 'online' ? (
        <OnlineMatchView
          initialRoomCode={inviteRoomCode}
          initialGameKind={p1Kind}
          settings={settings}
          settingsOpen={settingsOpen}
          onOpenSettings={() => setSettingsOpen(true)}
          onBackToTitle={handleReturnToTitle}
          inputManagerRef={inputManagerRef}
        />
      ) : (
        <MatchView
          mode={mode}
          slotKinds={[p1Kind, p2Kind]}
          cpuLevel={cpuLevel}
          cpuSpeedOverride={cpuSpeedOverride}
          settings={settings}
          settingsOpen={settingsOpen}
          onOpenSettings={() => setSettingsOpen(true)}
          onChangeCpuLevel={setCpuLevel}
          onBackToTitle={handleReturnToTitle}
          inputManagerRef={inputManagerRef}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onChange={setSettings}
          onClose={() => setSettingsOpen(false)}
          onSuspendInput={handleSuspendInput}
        />
      )}
    </>
  );
}
export default App;
