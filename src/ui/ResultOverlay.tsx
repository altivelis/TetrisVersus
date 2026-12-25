import { FPS } from '../core/constants';
import type { GameMode, MatchSnapshot, SlotEngine } from '../core/matchEngine';
import type { PlayerStats } from '../core/types';
import type { PuyoStats } from '../puyo/types';

export type SlotStatsSummary =
  | { kind: 'tetris'; stats: PlayerStats }
  | { kind: 'puyo'; stats: PuyoStats };

export function extractSlotStats(slot: SlotEngine): SlotStatsSummary {
  if (slot.gameKind === 'puyo') {
    return { kind: 'puyo', stats: { ...slot.stats } };
  }
  return { kind: 'tetris', stats: { ...slot.stats } };
}

interface ResultOverlayProps {
  mode: GameMode;
  snapshot: MatchSnapshot;
  p1Label: string;
  p2Label: string;
  p1Stats: SlotStatsSummary;
  p2Stats: SlotStatsSummary;
  cpuLevel: number;
  onAdjustCpuLevel: (nextLevel: number) => void;
  onRematch: () => void;
  onBackToTitle: () => void;
  onlineStatusText?: string;
  backLabel?: string;
}

function getPps(s: SlotStatsSummary): string {
  const frames = s.stats.framesPlayed;
  const sec = Math.max(1 / FPS, frames / FPS);
  const placed = s.kind === 'puyo' ? s.stats.pairsPlaced : s.stats.piecesPlaced;
  return (placed / sec).toFixed(2);
}

function getMainRate(s: SlotStatsSummary): string {
  const sec = Math.max(1 / FPS, s.stats.framesPlayed / FPS);
  if (s.kind === 'puyo') {
    return `${s.stats.maxChain} 連鎖`;
  }
  return `${((s.stats.attackSent / sec) * 60).toFixed(1)} APM`;
}

function getSent(s: SlotStatsSummary): string {
  return s.kind === 'puyo' ? `${s.stats.nuisanceSent} 個` : `${s.stats.attackSent} 段`;
}

function getCancelled(s: SlotStatsSummary): string {
  return s.kind === 'puyo' ? `${s.stats.nuisanceCancelled} 個` : `${s.stats.garbageCancelled} 段`;
}

function getCleared(s: SlotStatsSummary): string {
  return s.kind === 'puyo' ? `${s.stats.puyosPopped} ぷよ` : `${s.stats.linesCleared} ライン`;
}

function getSpecial(s: SlotStatsSummary): string {
  if (s.kind === 'puyo') {
    return `計 ${s.stats.totalChains} 連鎖 / ${s.stats.score.toLocaleString()}点`;
  }
  return `T-Spin ${s.stats.tSpins} / Tetris ${s.stats.tetrises}`;
}

function getMaxBonus(s: SlotStatsSummary): string {
  if (s.kind === 'puyo') {
    return `全消し ${s.stats.allClears}回`;
  }
  return `最大 ${Math.max(0, s.stats.maxCombo)} REN / PC ${s.stats.perfectClears}回`;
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
    [p1Stats.kind === 'puyo' ? 'ぷよぷよ' : 'テトリス', 'ルール', p2Stats.kind === 'puyo' ? 'ぷよぷよ' : 'テトリス'],
    [getPps(p1Stats), 'PPS (操作速度)', getPps(p2Stats)],
    [getMainRate(p1Stats), '火力 / 最大連鎖', getMainRate(p2Stats)],
    [getSent(p1Stats), '送信お邪魔', getSent(p2Stats)],
    [getCancelled(p1Stats), '相殺量', getCancelled(p2Stats)],
    [getCleared(p1Stats), '消去数', getCleared(p2Stats)],
    [getSpecial(p1Stats), '技 / スコア', getSpecial(p2Stats)],
    [getMaxBonus(p1Stats), 'REN / 全消し', getMaxBonus(p2Stats)],
  ];

  return (
    <div className="overlay-backdrop">
      <div className="modal-card" style={{ maxWidth: 600 }}>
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
          <button
            className="btn-primary"
            style={{ padding: '10px 26px', fontSize: 15 }}
            onClick={onRematch}
          >
            {mode === 'online' ? 'もう一戦' : 'もう一戦 (R)'}
          </button>
        </div>
      </div>
    </div>
  );
}
