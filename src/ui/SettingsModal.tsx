import { useEffect, useState } from 'react';
import {
  DEFAULT_RULE_CONFIG,
  FAST_HANDLING_PRESET,
  PPT2_HANDLING_PRESET,
} from '../core/constants';
import type { HandlingConfig, RuleConfig } from '../core/types';
import {
  ACTION_LABELS,
  DEFAULT_P1_KEYS,
  formatKeyCode,
  type ControlAction,
  type KeyBindings,
} from '../input/keyBindings';

export interface VisualAudioSettings {
  volume: number;
  muted: boolean;
  ghostOpacity: number;
  gridOpacity: number;
  shakeScale: number;
}

export interface AppSettings {
  handling: HandlingConfig;
  rules: RuleConfig;
  p1Keys: KeyBindings;
  visualAudio: VisualAudioSettings;
}

interface SettingsModalProps {
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onClose: () => void;
  onSuspendInput?: (suspended: boolean) => void;
}

type SettingsTab = 'handling' | 'rules' | 'keys' | 'visual';

const KEY_ACTIONS: ControlAction[] = [
  'left',
  'right',
  'softDrop',
  'hardDrop',
  'rotateCW',
  'rotateCCW',
  'rotate180',
  'hold',
];

export function SettingsModal({
  settings,
  onChange,
  onClose,
  onSuspendInput,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>('handling');
  const [capturingAction, setCapturingAction] = useState<ControlAction | null>(null);

  useEffect(() => {
    onSuspendInput?.(true);
    return () => onSuspendInput?.(false);
  }, [onSuspendInput]);

  useEffect(() => {
    if (!capturingAction) return;
    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setCapturingAction(null);
        return;
      }
      const nextKeys: KeyBindings = {
        ...settings.p1Keys,
        [capturingAction]: [e.code],
      };
      onChange({ ...settings, p1Keys: nextKeys });
      setCapturingAction(null);
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [capturingAction, settings, onChange]);

  const setHandling = (patch: Partial<HandlingConfig>) => {
    onChange({ ...settings, handling: { ...settings.handling, ...patch } });
  };

  const setRules = (patch: Partial<RuleConfig>) => {
    onChange({ ...settings, rules: { ...settings.rules, ...patch } });
  };

  const setVisualAudio = (patch: Partial<VisualAudioSettings>) => {
    onChange({ ...settings, visualAudio: { ...settings.visualAudio, ...patch } });
  };

  const { handling, rules, visualAudio } = settings;

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">設定（操作感・ルール・キーコンフィグ）</div>
          <button className="btn-secondary" onClick={onClose}>
            閉じる
          </button>
        </div>

        <div className="tab-bar">
          <button
            className={`tab-btn ${tab === 'handling' ? 'active' : ''}`}
            onClick={() => setTab('handling')}
          >
            操作感 (PPT2)
          </button>
          <button
            className={`tab-btn ${tab === 'rules' ? 'active' : ''}`}
            onClick={() => setTab('rules')}
          >
            対戦ルール
          </button>
          <button
            className={`tab-btn ${tab === 'keys' ? 'active' : ''}`}
            onClick={() => setTab('keys')}
          >
            キー / パッド
          </button>
          <button
            className={`tab-btn ${tab === 'visual' ? 'active' : ''}`}
            onClick={() => setTab('visual')}
          >
            音響 / 表示
          </button>
        </div>

        <div className="modal-body">
          {tab === 'handling' && (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  className="preset-btn active"
                  onClick={() => setHandling({ ...PPT2_HANDLING_PRESET })}
                >
                  PPT2 標準プリセットに戻す
                </button>
                <button
                  className="preset-btn"
                  onClick={() => setHandling({ ...FAST_HANDLING_PRESET })}
                >
                  超高速カスタム (DAS 7F / ARR 0F)
                </button>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">DAS（横タメ遅延）</div>
                  <div className="setting-sub">長押しで連続移動が始まるまでのフレーム数（PPT2標準: 10F）</div>
                </div>
                <div className="setting-ctrl">
                  <input
                    type="range"
                    min={4}
                    max={16}
                    step={1}
                    value={handling.das}
                    onChange={(e) => setHandling({ das: Number(e.target.value) })}
                  />
                  <span className="val-chip">{handling.das} F</span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">ARR（連続移動間隔）</div>
                  <div className="setting-sub">DAS発動後の1マス移動間隔（PPT2標準: 2F / 0F=瞬間移動）</div>
                </div>
                <div className="setting-ctrl">
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={1}
                    value={handling.arr}
                    onChange={(e) => setHandling({ arr: Number(e.target.value) })}
                  />
                  <span className="val-chip">{handling.arr === 0 ? '瞬間' : `${handling.arr} F`}</span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">ソフトドロップ速度</div>
                  <div className="setting-sub">下入力時の落下速度（PPT2標準: 0.5G = 2F/マス）</div>
                </div>
                <div className="setting-ctrl">
                  <select
                    className="btn-secondary"
                    value={handling.softDropSpeed}
                    onChange={(e) => setHandling({ softDropSpeed: Number(e.target.value) })}
                  >
                    <option value={0.33}>0.33G (3F/マス)</option>
                    <option value={0.5}>0.5G (PPT2標準: 2F/マス)</option>
                    <option value={1}>1.0G (1F/マス)</option>
                    <option value={20}>即時 (20G)</option>
                  </select>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">ARE（出現遅延）</div>
                  <div className="setting-sub">設置から次ミノ操作可能までの硬直（PPT2標準: 7F）</div>
                </div>
                <div className="setting-ctrl">
                  <input
                    type="range"
                    min={0}
                    max={12}
                    step={1}
                    value={handling.are}
                    onChange={(e) => setHandling({ are: Number(e.target.value) })}
                  />
                  <span className="val-chip">{handling.are} F</span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">ライン消去硬直 (PPT2準拠)</div>
                  <div className="setting-sub">1L:35F / 2-3L:40F / 4L:45F / 全消し:1F の硬直を再現</div>
                </div>
                <div className="setting-ctrl">
                  <button
                    className={`preset-btn ${handling.lineClearDelayEnabled ? 'active' : ''}`}
                    onClick={() =>
                      setHandling({ lineClearDelayEnabled: !handling.lineClearDelayEnabled })
                    }
                  >
                    {handling.lineClearDelayEnabled ? 'ON (PPT2準拠)' : 'OFF (0F)'}
                  </button>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">先行入力モード</div>
                  <div className="setting-sub">
                    PPT2厳密: ARE末尾3Fのみ移動/回転受付（Hold不可）・DAS維持あり
                  </div>
                </div>
                <div className="setting-ctrl">
                  <select
                    className="btn-secondary"
                    value={handling.inputBufferMode}
                    onChange={(e) =>
                      setHandling({
                        inputBufferMode: e.target.value as HandlingConfig['inputBufferMode'],
                      })
                    }
                  >
                    <option value="ppt2">PPT2 厳密 (3F猶予)</option>
                    <option value="modern">拡張先行入力 (常時IRS/IHS)</option>
                  </select>
                </div>
              </div>
            </>
          )}

          {tab === 'rules' && (
            <>
              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">先取本数 (First To)</div>
                  <div className="setting-sub">対戦で勝利に必要なラウンド数</div>
                </div>
                <div className="setting-ctrl">
                  {[1, 2, 3, 5].map((n) => (
                    <button
                      key={n}
                      className={`preset-btn ${rules.targetWins === n ? 'active' : ''}`}
                      onClick={() => setRules({ targetWins: n })}
                    >
                      {n}先
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">180°回転（SRS+オプション）</div>
                  <div className="setting-sub">本家・PPT2準拠はOFF（左右90° SRS回転のみ）</div>
                </div>
                <div className="setting-ctrl">
                  <button
                    className={`preset-btn ${rules.allow180 ? 'active' : ''}`}
                    onClick={() => setRules({ allow180: !rules.allow180 })}
                  >
                    {rules.allow180 ? 'ON (180°有効)' : 'OFF (本家SRS準拠)'}
                  </button>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">All-Spin 火力ボーナス</div>
                  <div className="setting-sub">
                    OFF時はPPT2準拠（T-Spinのみ火力ボーナス / 全ミノの物理壁蹴りスピン入れは常に有効）
                  </div>
                </div>
                <div className="setting-ctrl">
                  <button
                    className={`preset-btn ${rules.allSpinBonus ? 'active' : ''}`}
                    onClick={() => setRules({ allSpinBonus: !rules.allSpinBonus })}
                  >
                    {rules.allSpinBonus ? 'ON (All-Spin)' : 'OFF (PPT2準拠)'}
                  </button>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">ぷよぷよ ハードドロップ（クイックドロップ）</div>
                  <div className="setting-sub">
                    ONにするとぷよぷよでもハードドロップキーで即落下（PPT2標準はOFF）
                  </div>
                </div>
                <div className="setting-ctrl">
                  <button
                    className={`preset-btn ${rules.puyoHardDrop ? 'active' : ''}`}
                    onClick={() => setRules({ puyoHardDrop: !rules.puyoHardDrop })}
                  >
                    {rules.puyoHardDrop ? 'ON (即落下あり)' : 'OFF (PPT2標準)'}
                  </button>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">マージンタイム開始</div>
                  <div className="setting-sub">時間経過で火力倍率が段階上昇（PPT2標準: 96秒）</div>
                </div>
                <div className="setting-ctrl">
                  <select
                    className="btn-secondary"
                    value={rules.marginTimeSeconds}
                    onChange={(e) => setRules({ marginTimeSeconds: Number(e.target.value) })}
                  >
                    <option value={0}>OFF</option>
                    <option value={60}>60 秒</option>
                    <option value={96}>96 秒 (PPT2標準)</option>
                    <option value={120}>120 秒</option>
                  </select>
                </div>
              </div>

              <div>
                <button
                  className="preset-btn"
                  onClick={() => setRules({ ...DEFAULT_RULE_CONFIG })}
                >
                  ルールを標準に戻す
                </button>
              </div>
            </>
          )}

          {tab === 'keys' && (
            <>
              <div style={{ fontSize: 12, color: '#94a3b8' }}>
                キーをクリックして割り当てたいキーを押してください（Escでキャンセル）。
                <br />
                ゲームパッド（Switch Pro / PS / Xbox）は接続するだけで自動認識します（十字キー移動、B/○=右回転、A/×=左回転、L/R=ホールド）。
              </div>
              {KEY_ACTIONS.map((act) => (
                <div className="setting-row" key={act}>
                  <div className="setting-name">{ACTION_LABELS[act]}</div>
                  <div className="setting-ctrl">
                    <button
                      className={`key-cap ${capturingAction === act ? 'capturing' : ''}`}
                      onClick={() => setCapturingAction(act)}
                    >
                      {capturingAction === act
                        ? 'キー入力待ち...'
                        : settings.p1Keys[act].map(formatKeyCode).join(' / ')}
                    </button>
                  </div>
                </div>
              ))}
              <div>
                <button
                  className="preset-btn"
                  onClick={() => onChange({ ...settings, p1Keys: { ...DEFAULT_P1_KEYS } })}
                >
                  キー配列を初期設定に戻す
                </button>
              </div>
            </>
          )}

          {tab === 'visual' && (
            <>
              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">効果音 (SE) 音量</div>
                  <div className="setting-sub">Web Audio シンセサイザー効果音</div>
                </div>
                <div className="setting-ctrl">
                  <button
                    className={`preset-btn ${!visualAudio.muted ? 'active' : ''}`}
                    onClick={() => setVisualAudio({ muted: !visualAudio.muted })}
                  >
                    {visualAudio.muted ? 'ミュート中' : 'ON'}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={visualAudio.volume}
                    onChange={(e) => setVisualAudio({ volume: Number(e.target.value) })}
                  />
                  <span className="val-chip">{Math.round(visualAudio.volume * 100)}%</span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">ゴーストピース透明度</div>
                  <div className="setting-sub">落下予測表示の見やすさ調整</div>
                </div>
                <div className="setting-ctrl">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={visualAudio.ghostOpacity}
                    onChange={(e) => setVisualAudio({ ghostOpacity: Number(e.target.value) })}
                  />
                  <span className="val-chip">{Math.round(visualAudio.ghostOpacity * 100)}%</span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">グリッド線の濃さ</div>
                  <div className="setting-sub">盤面背景マスの視認性</div>
                </div>
                <div className="setting-ctrl">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={visualAudio.gridOpacity}
                    onChange={(e) => setVisualAudio({ gridOpacity: Number(e.target.value) })}
                  />
                  <span className="val-chip">{Math.round(visualAudio.gridOpacity * 100)}%</span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-name">画面揺れ（シェイク）強度</div>
                  <div className="setting-sub">ハードドロップや大火力時の振動演出</div>
                </div>
                <div className="setting-ctrl">
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.1}
                    value={visualAudio.shakeScale}
                    onChange={(e) => setVisualAudio({ shakeScale: Number(e.target.value) })}
                  />
                  <span className="val-chip">{Math.round(visualAudio.shakeScale * 100)}%</span>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="modal-footer">
          <span style={{ fontSize: 12, color: '#64748b' }}>
            設定は自動的にブラウザへ保存されます
          </span>
          <button className="btn-primary" style={{ padding: '9px 22px', fontSize: 14 }} onClick={onClose}>
            完了
          </button>
        </div>
      </div>
    </div>
  );
}
