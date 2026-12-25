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

/**
 * PPT2-style flying garbage energy orb projectile arcing from attacker's clear site
 * across the screen to the defender's garbage tray/gauge (or back to own gauge on offset/cancel!).
 */
export interface GarbageProjectile {
  id: number;
  fromPlayer: 0 | 1;
  toPlayer: 0 | 1;
  originNormX: number;
  originNormY: number;
  /** Random spread on start & arc height so multi-orb bursts fan out cinematically */
  spreadX: number;
  spreadY: number;
  arcLift: number;
  delayFrames: number;
  age: number;
  duration: number;
  radius: number;
  color: string;
  isCancel: boolean;
  isStar: boolean;
  amount: number;
  trail: Array<{ x: number; y: number }>;
}

/** Screen-space impact burst & shockwave spawned when a projectile lands on a garbage tray/gauge */
export interface ProjectileImpact {
  targetPlayer: 0 | 1;
  color: string;
  isCancel: boolean;
  age: number;
  maxAge: number;
  maxRadius: number;
  sparks: Array<{ angle: number; speed: number; size: number }>;
}

export interface BoardVisualFx {
  shakeX: number;
  shakeY: number;
  shakeIntensity: number;
  hardDropFlash: number;
  attackFlash: number;
  garbageHitFlash: number;
  gaugePulse: number;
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
    gaugePulse: 0,
    callouts: [],
    particles: [],
  };
}

export class EffectsManager {
  readonly fx: [BoardVisualFx, BoardVisualFx] = [createBoardFx(), createBoardFx()];
  projectiles: GarbageProjectile[] = [];
  impacts: ProjectileImpact[] = [];
  shakeScale = 1.0;
  private nextProjId = 1;

  reset(): void {
    this.fx[0] = createBoardFx();
    this.fx[1] = createBoardFx();
    this.projectiles = [];
    this.impacts = [];
  }

  ingestEvents(events: GameEvent[], isVersus = true): void {
    for (const ev of events) {
      const idx: 0 | 1 = ev.playerIndex === 1 ? 1 : 0;
      const oppIdx: 0 | 1 = idx === 0 ? 1 : 0;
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

        case 'puyo_chain': {
          const step = ev.chainStep ?? 1;
          const chainColors = [
            '#38bdf8',
            '#4ade80',
            '#facc15',
            '#fb923c',
            '#f472b6',
            '#c084fc',
            '#f43f5e',
          ];
          const color = chainColors[Math.min(chainColors.length - 1, Math.max(0, step - 1))];
          b.callouts.push({
            playerIndex: idx,
            title: `${step} CHAIN!`,
            subtitle: ev.puyoPopped ? `${ev.puyoPopped} PUYOS` : '',
            color,
            age: 0,
            maxAge: 70,
          });
          if (b.callouts.length > 4) b.callouts.shift();
          b.attackFlash = Math.min(1, 0.28 + step * 0.14);
          b.shakeIntensity = Math.max(
            b.shakeIntensity,
            Math.min(11, (1.5 + step * 1.15) * this.shakeScale),
          );
          break;
        }

        case 'puyo_all_clear':
          b.shakeIntensity = Math.max(b.shakeIntensity, 10 * this.shakeScale);
          b.callouts.push({
            playerIndex: idx,
            title: 'ALL CLEAR!',
            subtitle: '+30 BONUS NEXT',
            color: '#fde047',
            age: 0,
            maxAge: 105,
          });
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

        case 'garbage_sent': {
          if (!isVersus) break;
          const amount = ev.lines ?? 1;
          const isPuyo = ev.gameKind === 'puyo';
          // Scale number of flying energy orbs with attack magnitude (1..10 orbs!)
          const orbCount = isPuyo
            ? Math.max(1, Math.min(10, Math.ceil(amount / 6)))
            : Math.max(1, Math.min(9, amount));
          const baseColor =
            ev.accentColor ?? (isPuyo ? '#f472b6' : amount >= 4 ? '#38bdf8' : '#fb923c');
          const isBig = isPuyo ? amount >= 18 : amount >= 4;

          for (let i = 0; i < orbCount; i++) {
            this.projectiles.push({
              id: this.nextProjId++,
              fromPlayer: idx,
              toPlayer: oppIdx,
              originNormX: ev.originNormX ?? 0.5,
              originNormY: ev.originNormY ?? 0.55,
              spreadX: (Math.random() - 0.5) * 44,
              spreadY: (Math.random() - 0.5) * 32,
              arcLift: 65 + Math.random() * 95 + (isBig ? 28 : 0),
              delayFrames: i * 2,
              age: 0,
              duration: 24 + Math.floor(Math.random() * 8),
              radius: isBig ? 9.5 + Math.random() * 3.5 : 6.5 + Math.random() * 2.5,
              color: baseColor,
              isCancel: false,
              isStar: isBig || (ev.chainStep ?? 0) >= 3,
              amount,
              trail: [],
            });
          }
          break;
        }

        case 'garbage_cancelled': {
          const amount = ev.lines ?? 1;
          const orbCount = Math.max(1, Math.min(5, Math.ceil(amount / 2)));
          for (let i = 0; i < orbCount; i++) {
            this.projectiles.push({
              id: this.nextProjId++,
              fromPlayer: idx,
              toPlayer: idx, // Flies straight into own garbage tray/gauge to shatter threat!
              originNormX: ev.originNormX ?? 0.5,
              originNormY: ev.originNormY ?? 0.55,
              spreadX: (Math.random() - 0.5) * 26,
              spreadY: (Math.random() - 0.5) * 20,
              arcLift: 35 + Math.random() * 30,
              delayFrames: i * 2,
              age: 0,
              duration: 16 + Math.floor(Math.random() * 4),
              radius: 6.5,
              color: '#67e8f9',
              isCancel: true,
              isStar: false,
              amount,
              trail: [],
            });
          }
          break;
        }

        case 'garbage_received':
          b.garbageHitFlash = 1;
          b.gaugePulse = 1;
          b.shakeIntensity = Math.max(
            b.shakeIntensity,
            Math.min(10, (3 + (ev.lines ?? 1) * 0.65) * this.shakeScale),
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
      b.gaugePulse *= 0.84;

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

    // Advance flying garbage projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      if (pr.delayFrames > 0) {
        pr.delayFrames--;
        continue;
      }
      pr.age++;
      if (pr.age >= pr.duration) {
        // Spawn impact burst at target's garbage tray/gauge!
        const targetFx = this.fx[pr.toPlayer];
        targetFx.gaugePulse = 1;
        if (!pr.isCancel) {
          targetFx.shakeIntensity = Math.max(targetFx.shakeIntensity, 2.8 * this.shakeScale);
        }

        const sparks: ProjectileImpact['sparks'] = [];
        const sparkCount = pr.isStar ? 14 : 9;
        for (let s = 0; s < sparkCount; s++) {
          sparks.push({
            angle: (Math.PI * 2 * s) / sparkCount + (Math.random() - 0.5) * 0.35,
            speed: 1.6 + Math.random() * 3.2,
            size: 2.2 + Math.random() * 2.5,
          });
        }
        this.impacts.push({
          targetPlayer: pr.toPlayer,
          color: pr.color,
          isCancel: pr.isCancel,
          age: 0,
          maxAge: 22,
          maxRadius: pr.isStar ? 44 : 28,
          sparks,
        });

        this.projectiles.splice(i, 1);
      }
    }

    // Advance impact bursts
    for (let i = this.impacts.length - 1; i >= 0; i--) {
      this.impacts[i].age++;
      if (this.impacts[i].age >= this.impacts[i].maxAge) {
        this.impacts.splice(i, 1);
      }
    }
  }
}
