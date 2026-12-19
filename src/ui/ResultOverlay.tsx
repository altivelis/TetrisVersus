import { FPS } from '../core/constants';
import type { GameMode, MatchSnapshot } from '../core/matchEngine';
import type { PlayerStats } from '../core/types';

interface ResultOverlayProps {
  mode: GameMode;
  snapshot: MatchSnapshot;
  p1Label: string;
  p2Label: string;
  p1Stats: PlayerStats;
  p2Stats: PlayerStats;
  cpuLevel: number;
  onAdjustCpuLevel: (nextLevel: number) => void;
  onRematch: () => void;
  onBackToTitle: () => void;
  onlineStatusText?: string;
  backLabel?: string;
}

function calcPps(s: PlayerStats): string {
  const sec = Math.max(1 / FPS, s.framesPlayed / FPS);
  return (s.piecesPlaced / sec).toFixed(2);
}

function calcApm(s: PlayerStats): string {
  const sec = Math.max(1 / FPS, s.framesPlayed / FPS);
  return ((s.attackSent / sec) * 60).toFixed(1);
}

export function ResultOverlay({
  mode,
  snapshot,
  p1Label,
  p2Label,
  p1Stats,
  p2Stats,
  cpuLevel,
  onAdjustCpuLevel,
  onRematch,
  onBackToTitle,
  onlineStatusText,
  backLabel,
}: ResultOverlayProps) {
  const isPractice = mode === 'practice';
  const headline = isPractice
    ? 'PRACTICE FINISHED'
    : snapshot.matchWinner === 0
      ? 'VICTORY!'
      : snapshot.matchWinner === 1
        ? 'DEFEAT'
        : 'MATCH OVER';
  const headlineColor = isPractice
    ? '#38bdf8'
    : snapshot.matchWinner === 0
      ? '#4ade80'
      : '#fb7185';

  const rows: Array<[string, string, string]> = [
    [calcPps(p1Stats), 'PPS (設置速度)', calcPps(p2Stats)],
    [calcApm(p1Stats), 'APM (分速火力)', calcApm(p2Stats)],
    [String(p1Stats.attackSent), '送信お邪魔段数', String(p2Stats.attackSent)],
    [String(p1Stats.garbageCancelled), '相殺段数', String(p2Stats.garbageCancelled)],
    [String(p1Stats.linesCleared), '消去ライン数', String(p2Stats.linesCleared)],
    [String(p1Stats.tSpins), 'T-Spin 回数', String(p2Stats.tSpins)],
    [String(p1Stats.tetrises), 'Tetris (4ライン)', String(p2Stats.tetrises)],
    [String(Math.max(0, p1Stats.maxCombo)), '最大 REN', String(Math.max(0, p2Stats.maxCombo))],
    [String(p1Stats.perfectClears), 'Perfect Clear', String(p2Stats.perfectClears)],
  ];

  return (
    <div className="overlay-backdrop">
      <div className="modal-card" style={{ maxWidth: 560 }}>
        <div className="result-banner">
          <div className="result-headline" style={{ color: headlineColor }}>
            {headline}
          </div>
          {!isPractice && (
            <div className="result-score">
              <span style={{ color: '#38bdf8' }}>{p1Label}</span>{' '}
              <strong>
                {snapshot.wins[0]} - {snapshot.wins[1]}
              </strong>{' '}
              <span style={{ color: '#f472b6' }}>{p2Label}</span>
            </div>
          )}
        </div>

        <div className="modal-body" style={{ paddingTop: 6 }}>
          <table className="stats-table">
            <thead>
              <tr>
                <th>{p1Label}</th>
                <th>項目</th>
                {!isPractice && <th>{p2Label}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map(([v1, label, v2]) => (
                <tr key={label}>
                  <td>{v1}</td>
                  <td>{label}</td>
                  {!isPractice && <td>{v2}</td>}
                </tr>
              ))}
            </tbody>
          </table>

          {mode === 'vs_cpu' && (
            <div className="setting-row" style={{ marginTop: 4 }}>
              <div className="setting-info">
                <div className="setting-name">次戦の CPU レベル調整</div>
                <div className="setting-sub">現在: Lv.{cpuLevel}</div>
              </div>
              <div className="setting-ctrl">
                {[-5, -1, 1, 5].map((d) => {
                  const next = Math.max(1, Math.min(100, cpuLevel + d));
                  return (
                    <button
                      key={d}
                      className="preset-btn"
                      onClick={() => onAdjustCpuLevel(next)}
                    >
                      {d > 0 ? `+${d}` : d}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {mode === 'online' && onlineStatusText && (
            <div
              style={{
                marginTop: 6,
                padding: '9px 12px',
                borderRadius: 10,
                background: 'rgba(56, 189, 248, 0.12)',
                border: '1px solid rgba(56, 189, 248, 0.35)',
                fontSize: 12,
                color: '#bae6fd',
                textAlign: 'center',
              }}
            >
              {onlineStatusText}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn-secondary" onClick={onBackToTitle}>
            {backLabel ?? 'タイトルへ戻る'}
          </button>
          <button className="btn-primary" style={{ padding: '10px 26px', fontSize: 15 }} onClick={onRematch}>
            {mode === 'online' ? 'もう一戦' : 'もう一戦 (R)'}
          </button>
        </div>
      </div>
    </div>
  );
}
