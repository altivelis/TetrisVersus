import type { ClearResult, GameEvent } from '../core/types';

export interface FloatingCallout {
  playerIndex: number;
  title: string;
  subtitle: string;
  color: string;
  age: number;
  maxAge: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  age: number;
  maxAge: number;
}

export interface BoardVisualFx {
  shakeX: number;
  shakeY: number;
  shakeIntensity: number;
  hardDropFlash: number;
  attackFlash: number;
  garbageHitFlash: number;
  callouts: FloatingCallout[];
  particles: Particle[];
}

export function createBoardFx(): BoardVisualFx {
  return {
    shakeX: 0,
    shakeY: 0,
    shakeIntensity: 0,
    hardDropFlash: 0,
    attackFlash: 0,
    garbageHitFlash: 0,
    callouts: [],
    particles: [],
  };
}

export class EffectsManager {
  readonly fx: [BoardVisualFx, BoardVisualFx] = [createBoardFx(), createBoardFx()];
  shakeScale = 1.0;

  reset(): void {
    this.fx[0] = createBoardFx();
    this.fx[1] = createBoardFx();
  }

  ingestEvents(events: GameEvent[]): void {
    for (const ev of events) {
      const idx = ev.playerIndex === 1 ? 1 : 0;
      const b = this.fx[idx];

      switch (ev.type) {
        case 'hard_drop':
          b.hardDropFlash = 1;
          b.shakeIntensity = Math.max(b.shakeIntensity, 2.2 * this.shakeScale);
          break;

        case 'line_clear':
          if (ev.clear) {
            this.pushClearCallout(idx, ev.clear);
            const power = ev.clear.totalAttack;
            b.attackFlash = Math.min(1, 0.35 + power * 0.12);
            b.shakeIntensity = Math.max(
              b.shakeIntensity,
              Math.min(10, (2 + power * 0.9) * this.shakeScale),
            );
          }
          break;

        case 'perfect_clear':
          b.shakeIntensity = Math.max(b.shakeIntensity, 11 * this.shakeScale);
          b.callouts.push({
            playerIndex: idx,
            title: 'PERFECT CLEAR!',
            subtitle: '+10 LINES',
            color: '#ffe066',
            age: 0,
            maxAge: 110,
          });
          break;

        case 'garbage_received':
          b.garbageHitFlash = 1;
          b.shakeIntensity = Math.max(
            b.shakeIntensity,
            Math.min(9, (3 + (ev.lines ?? 1) * 0.7) * this.shakeScale),
          );
          break;

        case 'topout':
          b.shakeIntensity = Math.max(b.shakeIntensity, 12 * this.shakeScale);
          break;
      }
    }
  }

  private pushClearCallout(playerIndex: number, clear: ClearResult): void {
    const b = this.fx[playerIndex];
    const parts: string[] = [];
    if (clear.isBackToBack) parts.push('B2B');
    if (clear.combo >= 1) parts.push(`${clear.combo} REN`);
    if (clear.totalAttack > 0) parts.push(`+${clear.totalAttack}`);

    let color = '#e2e8f0';
    if (clear.isPerfectClear) color = '#ffe066';
    else if (clear.spin === 'tspin') color = '#d884ff';
    else if (clear.spin === 'tspin-mini') color = '#c084fc';
    else if (clear.spin === 'allspin') color = '#38bdf8';
    else if (clear.linesCleared >= 4) color = '#22d3ee';
    else if (clear.combo >= 3) color = '#fb923c';

    if (clear.callout || parts.length > 0) {
      b.callouts.push({
        playerIndex,
        title: clear.callout || (clear.combo >= 1 ? `${clear.combo} REN` : ''),
        subtitle: clear.callout ? parts.join(' · ') : clear.totalAttack > 0 ? `+${clear.totalAttack}` : '',
        color,
        age: 0,
        maxAge: 75,
      });
      if (b.callouts.length > 4) {
        b.callouts.shift();
      }
    }
  }

  tick(): void {
    for (let p = 0; p < 2; p++) {
      const b = this.fx[p];
      if (b.shakeIntensity > 0.05) {
        b.shakeX = (Math.random() * 2 - 1) * b.shakeIntensity;
        b.shakeY = (Math.random() * 2 - 1) * b.shakeIntensity;
        b.shakeIntensity *= 0.82;
      } else {
        b.shakeX = 0;
        b.shakeY = 0;
        b.shakeIntensity = 0;
      }

      b.hardDropFlash *= 0.8;
      b.attackFlash *= 0.86;
      b.garbageHitFlash *= 0.84;

      for (let i = b.callouts.length - 1; i >= 0; i--) {
        b.callouts[i].age++;
        if (b.callouts[i].age >= b.callouts[i].maxAge) {
          b.callouts.splice(i, 1);
        }
      }

      for (let i = b.particles.length - 1; i >= 0; i--) {
        const pt = b.particles[i];
        pt.x += pt.vx;
        pt.y += pt.vy;
        pt.vy += 0.12;
        pt.age++;
        pt.alpha = 1 - pt.age / pt.maxAge;
        if (pt.age >= pt.maxAge) {
          b.particles.splice(i, 1);
        }
      }
    }
  }
}
