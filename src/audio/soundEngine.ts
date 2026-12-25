import type { GameEvent } from '../core/types';

export type SfxId =
  | 'move'
  | 'rotate'
  | 'soft_drop'
  | 'hard_drop'
  | 'lock'
  | 'hold'
  | 'clear_1'
  | 'clear_2'
  | 'clear_3'
  | 'clear_tetris'
  | 'tspin'
  | 'tspin_mini'
  | 'perfect_clear'
  | 'ren_1'
  | 'ren_2'
  | 'ren_3'
  | 'ren_4'
  | 'ren_5'
  | 'ren_6'
  | 'ren_7'
  | 'ren_8'
  | 'puyo_move'
  | 'puyo_rotate'
  | 'puyo_land'
  | 'puyo_chain_1'
  | 'puyo_chain_2'
  | 'puyo_chain_3'
  | 'puyo_chain_4'
  | 'puyo_chain_5'
  | 'puyo_chain_6'
  | 'puyo_chain_7'
  | 'puyo_chain_8'
  | 'puyo_all_clear'
  | 'garbage_launch'
  | 'garbage_cancel'
  | 'garbage_hit_small'
  | 'garbage_hit_big'
  | 'countdown_tick'
  | 'countdown_go'
  | 'ko'
  | 'victory';

const ALL_SFX_IDS: readonly SfxId[] = [
  'move',
  'rotate',
  'soft_drop',
  'hard_drop',
  'lock',
  'hold',
  'clear_1',
  'clear_2',
  'clear_3',
  'clear_tetris',
  'tspin',
  'tspin_mini',
  'perfect_clear',
  'ren_1',
  'ren_2',
  'ren_3',
  'ren_4',
  'ren_5',
  'ren_6',
  'ren_7',
  'ren_8',
  'puyo_move',
  'puyo_rotate',
  'puyo_land',
  'puyo_chain_1',
  'puyo_chain_2',
  'puyo_chain_3',
  'puyo_chain_4',
  'puyo_chain_5',
  'puyo_chain_6',
  'puyo_chain_7',
  'puyo_chain_8',
  'puyo_all_clear',
  'garbage_launch',
  'garbage_cancel',
  'garbage_hit_small',
  'garbage_hit_big',
  'countdown_tick',
  'countdown_go',
  'ko',
  'victory',
];

/**
 * Sample-based Web Audio SFX player using pre-generated WAV files from `public/sfx/*.wav`.
 * Resolves via relative `./sfx/...` so it works identically on local Vite dev and GitHub Pages.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private buffers = new Map<SfxId, AudioBuffer>();
  private loadingStarted = false;
  volume = 0.55;
  muted = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.loadingStarted) {
      this.loadingStarted = true;
      void this.preloadAll(this.ctx);
    }
    return this.ctx;
  }

  private async preloadAll(ctx: AudioContext): Promise<void> {
    await Promise.all(
      ALL_SFX_IDS.map(async (id) => {
        try {
          const res = await fetch(`./sfx/${id}.wav`);
          if (!res.ok) return;
          const arrayBuf = await res.arrayBuffer();
          const decoded = await ctx.decodeAudioData(arrayBuf);
          this.buffers.set(id, decoded);
        } catch {
          // Ignore individual fetch/decode failures in headless/test environments
        }
      }),
    );
  }

  unlock(): void {
    this.ensureContext();
  }

  play(id: SfxId, gainScale = 1.0, playbackRate = 1.0): void {
    if (this.muted || this.volume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const buffer = this.buffers.get(id);
    if (!buffer) return;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    if (playbackRate !== 1.0) {
      src.playbackRate.value = playbackRate;
    }

    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1.5, this.volume * gainScale));

    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(0);
  }

  playEvents(events: GameEvent[], focusPlayer = 0): void {
    for (const ev of events) {
      const isFocus = ev.playerIndex === focusPlayer;
      const gainScale = isFocus ? 1.0 : 0.36;
      const isPuyo = ev.gameKind === 'puyo';

      switch (ev.type) {
        case 'move':
          if (isFocus) this.play(isPuyo ? 'puyo_move' : 'move', 0.55);
          break;
        case 'rotate':
          if (isFocus) this.play(isPuyo ? 'puyo_rotate' : 'rotate', 0.65);
          break;
        case 'soft_drop':
          if (isFocus && !isPuyo) this.play('soft_drop', 0.22);
          break;
        case 'hold':
          if (isFocus) this.play('hold', 0.7);
          break;
        case 'hard_drop':
          this.play(isPuyo ? 'puyo_land' : 'hard_drop', 0.85 * gainScale);
          break;
        case 'lock':
          if (isPuyo) {
            this.play('puyo_land', 0.65 * gainScale);
          }
          break;
        case 'line_clear':
          if (ev.clear) {
            const c = ev.clear;
            if (c.isPerfectClear) {
              this.play('perfect_clear', 0.95 * gainScale);
            } else if (c.spin === 'tspin') {
              this.play('tspin', 0.95 * gainScale);
            } else if (c.spin === 'tspin-mini') {
              this.play('tspin_mini', 0.8 * gainScale);
            } else if (c.linesCleared >= 4) {
              this.play('clear_tetris', 0.95 * gainScale);
            } else if (c.linesCleared === 3) {
              this.play('clear_3', 0.8 * gainScale);
            } else if (c.linesCleared === 2) {
              this.play('clear_2', 0.75 * gainScale);
            } else {
              this.play('clear_1', 0.68 * gainScale);
            }

            if (c.combo >= 1) {
              const renIdx = Math.min(8, c.combo);
              const rate = c.combo > 8 ? Math.min(1.5, 1 + (c.combo - 8) * 0.06) : 1.0;
              this.play(`ren_${renIdx}` as SfxId, 0.75 * gainScale, rate);
            }
          }
          break;
        case 'puyo_chain': {
          const step = Math.max(1, ev.chainStep ?? 1);
          const idx = Math.min(8, step);
          const rate = step > 8 ? Math.min(1.45, 1 + (step - 8) * 0.055) : 1.0;
          this.play(`puyo_chain_${idx}` as SfxId, 0.95 * gainScale, rate);
          break;
        }
        case 'puyo_all_clear':
          this.play('puyo_all_clear', 0.95 * gainScale);
          break;
        case 'garbage_sent':
          this.play('garbage_launch', 0.85 * gainScale);
          break;
        case 'garbage_cancelled':
          if (isFocus) this.play('garbage_cancel', 0.85);
          break;
        case 'garbage_received': {
          const big = (ev.lines ?? 1) >= (isPuyo ? 12 : 4);
          this.play(big ? 'garbage_hit_big' : 'garbage_hit_small', (isFocus ? 0.95 : 0.45));
          break;
        }
        case 'topout':
          this.play('ko', 1.0);
          break;
      }
    }
  }
}
