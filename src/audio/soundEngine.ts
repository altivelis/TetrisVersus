import type { GameEvent } from '../core/types';

/**
 * Zero-asset, ultra-low-latency procedural Web Audio synthesizer for arcade Tetris SFX.
 * Includes distinct timbres for moves, rotates, hard drops, holds, line clears,
 * T-Spins, ascending REN scale, Perfect Clear fanfare, garbage impacts, and KO.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  volume = 0.45;
  muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted || this.volume <= 0.001) return null;
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  unlock(): void {
    this.ensureContext();
  }

  playEvents(events: GameEvent[], focusPlayer = 0): void {
    for (const ev of events) {
      // Attenuate opponent movement ticks so 1P audio stays crisp and uncluttered
      const isFocus = ev.playerIndex === focusPlayer;
      const gainScale = isFocus ? 1.0 : 0.32;

      switch (ev.type) {
        case 'move':
          if (isFocus) this.tone(320, 260, 0.025, 'triangle', 0.14);
          break;
        case 'rotate':
          if (isFocus) this.tone(520, 680, 0.035, 'sine', 0.18);
          break;
        case 'hold':
          if (isFocus) this.tone(420, 290, 0.06, 'sine', 0.22);
          break;
        case 'hard_drop':
          this.tone(150, 58, 0.07, 'triangle', 0.34 * gainScale);
          break;
        case 'line_clear':
          if (ev.clear) {
            const c = ev.clear;
            if (c.isPerfectClear) {
              this.playPerfectClear(gainScale);
            } else if (c.spin === 'tspin' || c.spin === 'tspin-mini') {
              this.playTSpin(c.linesCleared, c.combo, gainScale);
            } else if (c.linesCleared >= 4) {
              this.playTetris(c.combo, gainScale);
            } else {
              this.playLineClear(c.linesCleared, c.combo, gainScale);
            }
          }
          break;
        case 'garbage_received':
          this.tone(110, 62, 0.14, 'sawtooth', 0.24 * (isFocus ? 1 : 0.45));
          break;
        case 'garbage_cancelled':
          if (isFocus) this.tone(660, 920, 0.07, 'sine', 0.2);
          break;
        case 'topout':
          this.playTopOut();
          break;
      }
    }
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    vol: number,
    delaySec = 0,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + durationSec);

    const amp = Math.max(0.0001, vol * this.volume);
    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.01);
  }

  private playLineClear(lines: number, combo: number, scale: number): void {
    // Ascending pentatonic/chromatic pitch climb per REN (just like PPT2!)
    const semitone = Math.min(14, Math.max(0, combo));
    const baseFreq = 440 * Math.pow(2, semitone / 12);
    this.tone(baseFreq, baseFreq * 1.25, 0.12, 'triangle', 0.28 * scale);
    if (lines >= 2) {
      this.tone(baseFreq * 1.25, baseFreq * 1.5, 0.14, 'sine', 0.22 * scale, 0.04);
    }
  }

  private playTetris(combo: number, scale: number): void {
    const mult = Math.pow(2, Math.min(10, Math.max(0, combo)) / 12);
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      this.tone(f * mult, f * mult * 1.03, 0.14, 'triangle', 0.3 * scale, i * 0.045);
    });
  }

  private playTSpin(lines: number, combo: number, scale: number): void {
    const mult = Math.pow(2, Math.min(10, Math.max(0, combo)) / 12);
    this.tone(330 * mult, 660 * mult, 0.11, 'sawtooth', 0.2 * scale);
    this.tone(493.88 * mult, 987.77 * mult, 0.16, 'triangle', 0.28 * scale, 0.04);
    if (lines >= 2) {
      this.tone(740 * mult, 1174.66 * mult, 0.2, 'sine', 0.28 * scale, 0.08);
    }
  }

  private playPerfectClear(scale: number): void {
    const fanfare = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    fanfare.forEach((f, i) => {
      this.tone(f, f * 1.01, 0.24, 'triangle', 0.32 * scale, i * 0.06);
    });
  }

  private playTopOut(): void {
    this.tone(240, 55, 0.45, 'sawtooth', 0.34);
    this.tone(180, 42, 0.52, 'triangle', 0.3, 0.08);
  }
}
