import { getDifficultyProfile } from '../ai/difficulty';
import type { GameMode } from '../core/matchEngine';
import type { GameKind } from '../core/types';
import { formatKeyCode, type KeyBindings } from '../input/keyBindings';

interface TitleScreenProps {
  mode: GameMode;
  p1Kind: GameKind;
  p2Kind: GameKind;
  cpuLevel: number;
  cpuSpeedOverride: number | null;
  gamepadCount: number;
  p1Keys: KeyBindings;
  targetWins: number;
  onSelectMode: (mode: GameMode) => void;
  onSelectP1Kind: (kind: GameKind) => void;
  onSelectP2Kind: (kind: GameKind) => void;
  onChangeCpuLevel: (lv: number) => void;
  onChangeCpuSpeedOverride: (pps: number | null) => void;
  onOpenSettings: () => void;
  onStart: () => void;
}

const CPU_PRESETS: Array<{ lv: number; label: string }> = [
  { lv: 10, label: 'Lv.10 初心者' },
  { lv: 30, label: 'Lv.30 カジュアル' },
  { lv: 50, label: 'Lv.50 中級' },
  { lv: 70, label: 'Lv.70 上級' },
  { lv: 85, label: 'Lv.85 マスター' },
  { lv: 100, label: 'Lv.100 プロ級' },
];

export function TitleScreen({
  mode,
  p1Kind,
  p2Kind,
  cpuLevel,
  cpuSpeedOverride,
  gamepadCount,
  p1Keys,
  targetWins,
  onSelectMode,
  onSelectP1Kind,
  onSelectP2Kind,
  onChangeCpuLevel,
  onChangeCpuSpeedOverride,
  onOpenSettings,
  onStart,
}: TitleScreenProps) {
  const profile = getDifficultyProfile(cpuLevel, cpuSpeedOverride);
  const cpuIsPuyo = p2Kind === 'puyo';

  const kindLabel = (k: GameKind) => (k === 'puyo' ? 'ぷよぷよ' : 'テトリス');

  return (
    <div className="title-root">
      <div className="title-container">
        <div className="title-header">
          <div>
            <h1 className="brand-title">PUYO × TETRIS VERSUS</h1>
            <div className="brand-sub">
              公式SRS完全準拠 ・ ぷよぷよ通ルール ・ 異種戦対応 ・ ぷよテト2操作感 (60Hz) ・ プロ級CPU
            </div>
          </div>
          <div className="header-actions">
            <div className={`pill-badge ${gamepadCount > 0 ? 'active' : ''}`}>
              <span>{gamepadCount > 0 ? `🎮 パッド接続済 (${gamepadCount})` : '⌨ キーボード待機'}</span>
            </div>
            <button className="btn-secondary" onClick={onOpenSettings}>
              ⚙ 設定・キーコンフィグ
            </button>
          </div>
        </div>

        <div className="mode-grid">
          <button
            className={`mode-card ${mode === 'vs_cpu' ? 'selected' : ''}`}
            onClick={() => onSelectMode('vs_cpu')}
          >
            <div className="mode-title">VS CPU 対戦</div>
            <div className="mode-desc">
              Lv.1〜Lv.100のグラデーションCPUと{targetWins}本先取対戦。テト vs テト / ぷよ vs ぷよ / 異種戦すべて対応。
            </div>
          </button>

          <button
            className={`mode-card ${mode === 'online' ? 'selected' : ''}`}
            onClick={() => onSelectMode('online')}
          >
            <div className="mode-title" style={{ color: '#38bdf8' }}>
              🌐 オンライン対戦 (P2P)
            </div>
            <div className="mode-desc">
              6桁の合言葉や招待URLでフレンドと直接WebRTC対戦。ロビーで各自テトリス/ぷよぷよを自由選択。
            </div>
          </button>

          <button
            className={`mode-card ${mode === 'practice' ? 'selected' : ''}`}
            onClick={() => onSelectMode('practice')}
          >
            <div className="mode-title">プラクティス</div>
            <div className="mode-desc">
              PPT2準拠のDAS/ARR/3F先行入力、各ミノSRSスピン入れ、ぷよぷよ連鎖・クイックターンを自由に練習。
            </div>
          </button>

          <button
            className={`mode-card ${mode === 'vs_local' ? 'selected' : ''}`}
            onClick={() => onSelectMode('vs_local')}
          >
            <div className="mode-title">ローカル 2P 対戦</div>
            <div className="mode-desc">
              1台のPCで2人同時対戦（P1: 矢印+ZXC / P2: IJKL+UOH またはゲームパッド2台対応）。
            </div>
          </button>
        </div>

        {/* Game Kind Selector (Tetris / Puyo / Cross-Play!) */}
        {mode !== 'online' && (
          <div className="panel" style={{ padding: '14px 18px' }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: mode === 'practice' ? '1fr' : '1fr 1fr',
                gap: 14,
              }}
            >
              <div className="setting-row" style={{ margin: 0 }}>
                <div className="setting-info">
                  <div className="setting-name" style={{ color: '#38bdf8' }}>
                    {mode === 'practice' ? '練習ルール選択' : 'PLAYER 1 ルール'}
                  </div>
                  <div className="setting-sub">あなたの使用するゲーム</div>
                </div>
                <div className="setting-ctrl">
                  <button
                    className={`preset-btn ${p1Kind === 'tetris' ? 'active' : ''}`}
                    onClick={() => onSelectP1Kind('tetris')}
                  >
                    テトリス
                  </button>
                  <button
                    className={`preset-btn ${p1Kind === 'puyo' ? 'active' : ''}`}
                    style={
                      p1Kind === 'puyo'
                        ? { borderColor: '#f472b6', background: 'rgba(244,114,182,0.2)' }
                        : undefined
                    }
                    onClick={() => onSelectP1Kind('puyo')}
                  >
                    ぷよぷよ
                  </button>
                </div>
              </div>

              {mode !== 'practice' && (
                <div className="setting-row" style={{ margin: 0 }}>
                  <div className="setting-info">
                    <div className="setting-name" style={{ color: '#f472b6' }}>
                      {mode === 'vs_cpu' ? 'CPU ルール' : 'PLAYER 2 ルール'}
                    </div>
                    <div className="setting-sub">
                      {p1Kind !== p2Kind ? '⚡ ぷよテト2 異種戦バランス適用' : '同種対戦'}
                    </div>
                  </div>
                  <div className="setting-ctrl">
                    <button
                      className={`preset-btn ${p2Kind === 'tetris' ? 'active' : ''}`}
                      onClick={() => onSelectP2Kind('tetris')}
                    >
                      テトリス
                    </button>
                    <button
                      className={`preset-btn ${p2Kind === 'puyo' ? 'active' : ''}`}
                      style={
                        p2Kind === 'puyo'
                          ? { borderColor: '#f472b6', background: 'rgba(244,114,182,0.2)' }
                          : undefined
                      }
                      onClick={() => onSelectP2Kind('puyo')}
                    >
                      ぷよぷよ
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {mode === 'vs_cpu' && (
          <div className="panel">
            <div className="cpu-header">
              <div>
                <div style={{ fontSize: 13, color: '#94a3b8', fontWeight: 700, marginBottom: 4 }}>
                  {cpuIsPuyo ? 'ぷよぷよ CPU' : 'テトリス CPU'} 強さ設定（Lv.1〜Lv.100 グラデーション）
                </div>
                <div className="cpu-level-readout">
                  <span className="cpu-lv-num" style={{ color: profile.tierColor }}>
                    Lv.{profile.level}
                  </span>
                  <span
                    className="cpu-tier-tag"
                    style={{
                      background: `${profile.tierColor}22`,
                      color: profile.tierColor,
                      border: `1px solid ${profile.tierColor}66`,
                    }}
                  >
                    {profile.tierName}
                  </span>
                </div>
              </div>
              <div style={{ textAlign: 'right', fontSize: 12, color: '#94a3b8' }}>
                <div>
                  目標速度:{' '}
                  <strong style={{ color: '#38bdf8', fontFamily: 'Consolas, monospace' }}>
                    {(cpuIsPuyo ? Math.min(2.3, profile.targetPps * 0.72) : profile.targetPps).toFixed(2)} PPS
                  </strong>
                </div>
                <div>
                  先読み:{' '}
                  <strong style={{ color: '#f8fafc', fontFamily: 'Consolas, monospace' }}>
                    {cpuIsPuyo
                      ? `${profile.level <= 25 ? 1 : profile.level <= 65 ? 2 : 3} 手先 + 仮想発火探索`
                      : `${profile.lookaheadDepth} 手先 / 幅 ${profile.beamWidth}`}
                  </strong>
                </div>
              </div>
            </div>

            <input
              type="range"
              className="gradation-slider"
              min={1}
              max={100}
              step={1}
              value={cpuLevel}
              onChange={(e) => onChangeCpuLevel(Number(e.target.value))}
            />

            <div className="preset-row">
              {CPU_PRESETS.map((p) => (
                <button
                  key={p.lv}
                  className={`preset-btn ${cpuLevel === p.lv ? 'active' : ''}`}
                  onClick={() => onChangeCpuLevel(p.lv)}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="traits-grid">
              {cpuIsPuyo ? (
                <>
                  <div className="trait-box">
                    <div className="trait-label">目標連鎖規模</div>
                    <div className="trait-val">
                      {profile.level <= 20
                        ? '1〜2連鎖'
                        : profile.level <= 50
                          ? '3〜4連鎖'
                          : profile.level <= 80
                            ? '5〜7連鎖'
                            : '7〜10+ 大連鎖'}
                    </div>
                  </div>
                  <div className="trait-box">
                    <div className="trait-label">連鎖構築 / 折り返し</div>
                    <div className="trait-val">
                      {profile.level < 25 ? '単発中心' : profile.level < 65 ? '階段・鍵積み' : 'GTR・仮想発火'}
                    </div>
                  </div>
                  <div className="trait-box">
                    <div className="trait-label">お邪魔対応 (カウンター)</div>
                    <div className="trait-val">{Math.round(profile.versusAwareness * 100)}%</div>
                  </div>
                  <div className="trait-box">
                    <div className="trait-label">人間的ミス率</div>
                    <div className="trait-val">
                      {profile.noiseSigma <= 0.1
                        ? '0% (最善手)'
                        : `${Math.round((profile.noiseSigma / 140) * 100)}%`}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="trait-box">
                    <div className="trait-label">スピン構築 / 屋根作り</div>
                    <div className="trait-val">
                      {!profile.enableTSpins
                        ? 'OFF'
                        : profile.tSlotWeight >= 0.7
                          ? '積極的 (TSD/TST)'
                          : profile.tSlotWeight > 0
                            ? '状況次第'
                            : '機会時のみ'}
                    </div>
                  </div>
                  <div className="trait-box">
                    <div className="trait-label">開幕テンプレ / 全消し</div>
                    <div className="trait-val">
                      {profile.openingBookWeight >= 0.7
                        ? 'フル活用'
                        : profile.openingBookWeight > 0
                          ? '一部使用'
                          : '未使用'}
                    </div>
                  </div>
                  <div className="trait-box">
                    <div className="trait-label">お邪魔相殺 / 掘り判断</div>
                    <div className="trait-val">{Math.round(profile.versusAwareness * 100)}%</div>
                  </div>
                  <div className="trait-box">
                    <div className="trait-label">人間的ミス率</div>
                    <div className="trait-val">
                      {profile.noiseSigma <= 0.1
                        ? '0% (最善手)'
                        : `${Math.round((profile.noiseSigma / 140) * 100)}%`}
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="speed-override-row">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={cpuSpeedOverride !== null}
                  onChange={(e) => onChangeCpuSpeedOverride(e.target.checked ? 1.5 : null)}
                />
                <span>思考力と独立して CPU 速度 (PPS) のみ手動指定する（練習用）</span>
              </label>
              {cpuSpeedOverride !== null && (
                <div className="setting-ctrl">
                  <input
                    type="range"
                    min={0.3}
                    max={3.8}
                    step={0.1}
                    value={cpuSpeedOverride}
                    onChange={(e) => onChangeCpuSpeedOverride(Number(e.target.value))}
                  />
                  <span className="val-chip">{cpuSpeedOverride.toFixed(1)} PPS</span>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="panel footer-bar">
          <div className="controls-hint">
            <div>
              操作(1P):
              <kbd>{formatKeyCode(p1Keys.left[0] ?? 'ArrowLeft')}</kbd>
              <kbd>{formatKeyCode(p1Keys.right[0] ?? 'ArrowRight')}</kbd>移動 /
              <kbd>{formatKeyCode(p1Keys.softDrop[0] ?? 'ArrowDown')}</kbd>落下 /
              <kbd>{formatKeyCode(p1Keys.hardDrop[0] ?? 'Space')}</kbd>即落下 /
              <kbd>{formatKeyCode(p1Keys.rotateCCW[0] ?? 'KeyZ')}</kbd>左回転 /
              <kbd>{formatKeyCode(p1Keys.rotateCW[0] ?? 'KeyX')}</kbd>右回転 /
              <kbd>{formatKeyCode(p1Keys.hold[0] ?? 'KeyC')}</kbd>ホールド
            </div>
            <div>
              試合中: <kbd>Esc</kbd> ポーズ / <kbd>R</kbd> クイックリスタート
            </div>
          </div>

          <button className="btn-primary" onClick={onStart}>
            {mode === 'vs_cpu'
              ? `${kindLabel(p1Kind)} vs ${kindLabel(p2Kind)} CPU (Lv.${cpuLevel})`
              : mode === 'online'
                ? 'オンラインルームへ進む'
                : mode === 'practice'
                  ? `${kindLabel(p1Kind)} プラクティス開始`
                  : `${kindLabel(p1Kind)} vs ${kindLabel(p2Kind)} 2P対戦`}
          </button>
        </div>
      </div>
    </div>
  );
}
