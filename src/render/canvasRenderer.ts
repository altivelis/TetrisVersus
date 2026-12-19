import {
  BOARD_VISIBLE_HEIGHT,
  BOARD_WIDTH,
  CELL_COLORS,
  FPS,
  LOCK_DELAY_FRAMES,
  NEXT_PREVIEW_COUNT,
  PIECE_SHAPES,
  PIECE_TO_CELL,
} from '../core/constants';
import type { MatchEngine } from '../core/matchEngine';
import type { PlayerEngine } from '../core/playerEngine';
import type { CellValue, PieceType } from '../core/types';
import type { BoardVisualFx, EffectsManager } from './effects';

export interface RenderOptions {
  ghostOpacity: number; // 0..1
  gridOpacity: number; // 0..1
  p1Label: string;
  p2Label: string;
}

const BUFFER_VISIBLE_ROWS = 2; // Show 2 rows above the 20-row skyline so high stacks remain readable

export class CanvasRenderer {
  private ctx: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Could not acquire 2D canvas context');
    }
    this.ctx = context;
    this.resize(canvas);
  }

  resize(canvas: HTMLCanvasElement): void {
    const rect = canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(320, Math.floor(rect.width));
    this.height = Math.max(320, Math.floor(rect.height));
    canvas.width = Math.floor(this.width * this.dpr);
    canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  render(match: MatchEngine, effects: EffectsManager, options: RenderOptions): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // Background gradient
    const bg = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.35,
      40,
      this.width * 0.5,
      this.height * 0.5,
      Math.max(this.width, this.height) * 0.85,
    );
    bg.addColorStop(0, '#131d33');
    bg.addColorStop(1, '#070b13');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.width, this.height);

    const isPractice = match.mode === 'practice';

    if (isPractice) {
      const cell = Math.floor(
        Math.min((this.height - 90) / (BOARD_VISIBLE_HEIGHT + BUFFER_VISIBLE_ROWS), (this.width - 260) / BOARD_WIDTH),
      );
      const clampedCell = Math.max(16, Math.min(34, cell));
      const boardW = clampedCell * BOARD_WIDTH;
      const boardH = clampedCell * BOARD_VISIBLE_HEIGHT;
      const centerX = this.width * 0.5;
      const boardX = Math.floor(centerX - boardW * 0.5);
      const boardY = Math.floor((this.height - boardH) * 0.5 + clampedCell * 0.7);

      this.drawPlayerArea(
        match.players[0],
        effects.fx[0],
        boardX,
        boardY,
        clampedCell,
        options.p1Label,
        options,
      );
    } else {
      // 2-Player Versus layout
      const maxCellH = (this.height - 108) / (BOARD_VISIBLE_HEIGHT + BUFFER_VISIBLE_ROWS);
      // Each board unit needs: Hold(3.8c) + Gauge(0.6c) + Board(10c) + Next(3.8c) = ~18.5c, x2 + center gap(2.5c) = ~39.5c
      const maxCellW = (this.width - 36) / 39.5;
      const cell = Math.max(14, Math.min(30, Math.floor(Math.min(maxCellH, maxCellW))));

      const boardW = cell * BOARD_WIDTH;
      const boardH = cell * BOARD_VISIBLE_HEIGHT;
      const boardY = Math.floor((this.height - boardH) * 0.5 + cell * 0.9);
      const centerGap = Math.max(24, Math.floor(cell * 2.2));

      const sidePanelW = Math.floor(cell * 4.0);
      const leftBoardX = Math.floor(this.width * 0.5 - centerGap * 0.5 - sidePanelW - boardW);
      const rightBoardX = Math.floor(this.width * 0.5 + centerGap * 0.5 + sidePanelW);

      this.drawPlayerArea(
        match.players[0],
        effects.fx[0],
        leftBoardX,
        boardY,
        cell,
        options.p1Label,
        options,
      );
      this.drawPlayerArea(
        match.players[1],
        effects.fx[1],
        rightBoardX,
        boardY,
        cell,
        options.p2Label,
        options,
      );

      this.drawCenterHud(match, this.width * 0.5, boardY - cell * 1.4);
    }

    // Countdown / Round Over Overlay directly on canvas for crisp 60fps sync
    const p0 = match.players[0];
    if (match.status === 'playing' && p0.phase === 'countdown' && p0.countdownTimer > 0) {
      const sec = Math.ceil(p0.countdownTimer / FPS);
      this.drawCenterBanner(sec > 0 ? String(sec) : 'GO!', '#38bdf8');
    } else if (match.status === 'round_over') {
      const text =
        match.roundWinner === 0
          ? `${options.p1Label} WINS ROUND!`
          : match.roundWinner === 1
            ? `${options.p2Label} WINS ROUND!`
            : 'DRAW ROUND';
      const color = match.roundWinner === 0 ? '#38bdf8' : match.roundWinner === 1 ? '#f472b6' : '#fbbf24';
      this.drawCenterBanner(text, color);
    }
  }

  private drawPlayerArea(
    player: PlayerEngine,
    fx: BoardVisualFx,
    boardX: number,
    boardY: number,
    cell: number,
    label: string,
    options: RenderOptions,
  ): void {
    const ctx = this.ctx;
    const boardW = cell * BOARD_WIDTH;
    const boardH = cell * BOARD_VISIBLE_HEIGHT;

    ctx.save();
    ctx.translate(Math.round(fx.shakeX), Math.round(fx.shakeY));

    // Danger level glow when stack is high (>= 15)
    const maxHeight = player.board.getMaxHeight();
    const inDanger = maxHeight >= 15 && player.phase !== 'topout';

    // Board background & frame
    ctx.fillStyle = '#0a0f1c';
    ctx.fillRect(boardX, boardY, boardW, boardH);

    // Subtle buffer zone backdrop above skyline
    ctx.fillStyle = 'rgba(10, 15, 28, 0.45)';
    ctx.fillRect(boardX, boardY - cell * BUFFER_VISIBLE_ROWS, boardW, cell * BUFFER_VISIBLE_ROWS);

    // Grid lines
    if (options.gridOpacity > 0) {
      ctx.strokeStyle = `rgba(148, 163, 184, ${0.12 * options.gridOpacity})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 1; x < BOARD_WIDTH; x++) {
        const px = boardX + x * cell + 0.5;
        ctx.moveTo(px, boardY);
        ctx.lineTo(px, boardY + boardH);
      }
      for (let y = 1; y < BOARD_VISIBLE_HEIGHT; y++) {
        const py = boardY + y * cell + 0.5;
        ctx.moveTo(boardX, py);
        ctx.lineTo(boardX + boardW, py);
      }
      ctx.stroke();
    }

    // Draw locked cells (visible 0..19 + 2 buffer rows 20..21)
    const clearingRowSet = new Set(player.lineClearAnim?.rows ?? []);
    const clearProgress = player.lineClearAnim
      ? 1 - player.lineClearAnim.remainingFrames / Math.max(1, player.lineClearAnim.totalFrames)
      : 0;

    for (let y = 0; y < BOARD_VISIBLE_HEIGHT + BUFFER_VISIBLE_ROWS; y++) {
      const py = boardY + (BOARD_VISIBLE_HEIGHT - 1 - y) * cell;
      const isClearing = clearingRowSet.has(y);
      for (let x = 0; x < BOARD_WIDTH; x++) {
        const val = player.board.get(x, y);
        if (val === 0) continue;
        const px = boardX + x * cell;
        if (isClearing) {
          this.drawClearingCell(px, py, cell, val, clearProgress);
        } else {
          const dim = player.phase === 'topout';
          this.drawCell(px, py, cell, dim ? 8 : val, dim ? 0.65 : 1);
        }
      }
    }

    // Draw active piece & ghost (including PPT2 final-1-frame ARE preview!)
    const display = player.getDisplayPiece();
    if (display && player.phase !== 'topout') {
      const { piece, ghostY, isArePreview } = display;
      const shape = PIECE_SHAPES[piece.type][piece.rotation];
      const cellVal = PIECE_TO_CELL[piece.type];

      // Ghost piece
      if (options.ghostOpacity > 0) {
        for (let i = 0; i < 4; i++) {
          const gx = piece.x + shape[i][0];
          const gy = ghostY + shape[i][1];
          if (gy >= BOARD_VISIBLE_HEIGHT + BUFFER_VISIBLE_ROWS) continue;
          const px = boardX + gx * cell;
          const py = boardY + (BOARD_VISIBLE_HEIGHT - 1 - gy) * cell;
          this.drawGhostCell(px, py, cell, cellVal, options.ghostOpacity * (isArePreview ? 0.55 : 1));
        }
      }

      // Active piece with lock delay feedback
      const lockRatio = Math.min(1, piece.lockTimer / LOCK_DELAY_FRAMES);
      for (let i = 0; i < 4; i++) {
        const ax = piece.x + shape[i][0];
        const ay = piece.y + shape[i][1];
        if (ay >= BOARD_VISIBLE_HEIGHT + BUFFER_VISIBLE_ROWS) continue;
        const px = boardX + ax * cell;
        const py = boardY + (BOARD_VISIBLE_HEIGHT - 1 - ay) * cell;
        this.drawCell(px, py, cell, cellVal, isArePreview ? 0.82 : 1, lockRatio);
      }
    }

    // Attack / Garbage hit border flash
    if (fx.garbageHitFlash > 0.05) {
      ctx.fillStyle = `rgba(244, 63, 94, ${fx.garbageHitFlash * 0.2})`;
      ctx.fillRect(boardX, boardY, boardW, boardH);
    }
    if (fx.attackFlash > 0.05) {
      ctx.fillStyle = `rgba(56, 189, 248, ${fx.attackFlash * 0.14})`;
      ctx.fillRect(boardX, boardY, boardW, boardH);
    }

    // Skyline bar (row 20 boundary)
    ctx.strokeStyle = inDanger
      ? `rgba(244, 63, 94, ${0.55 + 0.35 * Math.sin(performance.now() * 0.012)})`
      : 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(boardX, boardY);
    ctx.lineTo(boardX + boardW, boardY);
    ctx.stroke();

    // Board outer border
    ctx.strokeStyle = inDanger
      ? `rgba(244, 63, 94, ${0.7 + 0.3 * Math.sin(performance.now() * 0.012)})`
      : 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(boardX - 1, boardY - 1, boardW + 2, boardH + 2);

    // Garbage incoming gauge (left edge of board, PPT2 style)
    this.drawGarbageGauge(player, boardX - Math.max(10, Math.floor(cell * 0.48)), boardY, cell);

    // HOLD box (top-left of board)
    const panelGap = Math.max(14, Math.floor(cell * 0.72));
    const sideW = Math.floor(cell * 3.4);
    const holdX = boardX - panelGap - sideW;
    this.drawSideBox(holdX, boardY, sideW, Math.floor(cell * 3.0), 'HOLD');
    if (player.holdPiece) {
      this.drawMiniPiece(
        player.holdPiece,
        holdX,
        boardY + Math.floor(cell * 0.7),
        sideW,
        Math.floor(cell * 2.1),
        Math.floor(cell * 0.62),
        player.holdUsedThisTurn ? 0.38 : 1,
      );
    }

    // Status Badges (B2B / REN) under HOLD box
    this.drawStatusBadges(player, holdX, boardY + Math.floor(cell * 3.4), sideW, cell);

    // Live Stats (PPS / APM / Lines) under Status Badges
    this.drawPlayerStats(player, holdX, boardY + boardH - Math.floor(cell * 5.2), sideW, cell);

    // NEXT queue (right side of board)
    const nextX = boardX + boardW + Math.max(8, Math.floor(cell * 0.35));
    const nextH = Math.floor(cell * 12.2);
    this.drawSideBox(nextX, boardY, sideW, nextH, 'NEXT');
    const nextQueue = player.getNextQueue(NEXT_PREVIEW_COUNT);
    const slotH = Math.floor((nextH - cell * 0.85) / NEXT_PREVIEW_COUNT);
    for (let i = 0; i < nextQueue.length; i++) {
      const scale = i === 0 ? 0.66 : 0.54;
      this.drawMiniPiece(
        nextQueue[i],
        nextX,
        boardY + Math.floor(cell * 0.75) + i * slotH,
        sideW,
        slotH,
        Math.floor(cell * scale),
        1,
      );
    }

    // Player label above board
    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 ${Math.max(12, Math.floor(cell * 0.58))}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(label, boardX + boardW * 0.5, boardY - cell * BUFFER_VISIBLE_ROWS - 6);

    // Floating Callouts (T-SPIN DOUBLE, B2B, REN, PERFECT CLEAR)
    this.drawCallouts(fx, boardX + boardW * 0.5, boardY + boardH * 0.38, cell);

    // Top-out KO badge
    if (player.phase === 'topout') {
      ctx.fillStyle = 'rgba(7, 11, 19, 0.55)';
      ctx.fillRect(boardX, boardY, boardW, boardH);
      ctx.fillStyle = '#fb7185';
      ctx.font = `900 ${Math.floor(cell * 1.4)}px "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('K.O.', boardX + boardW * 0.5, boardY + boardH * 0.48);
    }

    ctx.restore();
  }

  private drawCell(
    x: number,
    y: number,
    size: number,
    val: CellValue,
    alpha = 1,
    lockPulse = 0,
  ): void {
    const ctx = this.ctx;
    const color = CELL_COLORS[val];
    const pad = 1;
    const w = size - pad * 2;

    ctx.save();
    ctx.globalAlpha = alpha;

    // Base fill
    ctx.fillStyle = color;
    ctx.fillRect(x + pad, y + pad, w, w);

    // Top-left bevel highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.fillRect(x + pad, y + pad, w, Math.max(2, Math.floor(size * 0.14)));
    ctx.fillRect(x + pad, y + pad, Math.max(2, Math.floor(size * 0.14)), w);

    // Bottom-right bevel shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    const sh = Math.max(2, Math.floor(size * 0.16));
    ctx.fillRect(x + pad, y + size - pad - sh, w, sh);
    ctx.fillRect(x + size - pad - sh, y + pad, sh, w);

    // Inner glossy core
    const inset = Math.max(3, Math.floor(size * 0.22));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fillRect(x + inset, y + inset, size - inset * 2, size - inset * 2);

    // Lock delay darkening / border flash
    if (lockPulse > 0.05) {
      ctx.fillStyle = `rgba(0, 0, 0, ${lockPulse * 0.38})`;
      ctx.fillRect(x + pad, y + pad, w, w);
      ctx.strokeStyle = `rgba(255, 255, 255, ${lockPulse * 0.7})`;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + pad + 0.5, y + pad + 0.5, w - 1, w - 1);
    }

    ctx.restore();
  }

  private drawClearingCell(
    x: number,
    y: number,
    size: number,
    val: CellValue,
    progress: number,
  ): void {
    const ctx = this.ctx;
    ctx.save();
    if (progress < 0.35) {
      // Bright flash
      this.drawCell(x, y, size, val, 1);
      ctx.fillStyle = `rgba(255, 255, 255, ${0.85 * (1 - progress / 0.35)})`;
      ctx.fillRect(x + 1, y + 1, size - 2, size - 2);
    } else {
      // Collapse horizontally/vertically
      const t = (progress - 0.35) / 0.65;
      const scale = Math.max(0.05, 1 - t);
      const h = (size - 2) * scale;
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 1 - t;
      ctx.fillRect(x + 1, y + (size - h) * 0.5, size - 2, h);
    }
    ctx.restore();
  }

  private drawGhostCell(
    x: number,
    y: number,
    size: number,
    val: CellValue,
    opacity: number,
  ): void {
    const ctx = this.ctx;
    const color = CELL_COLORS[val];
    ctx.save();
    ctx.globalAlpha = opacity * 0.25;
    ctx.fillStyle = color;
    ctx.fillRect(x + 2, y + 2, size - 4, size - 4);
    ctx.globalAlpha = opacity * 0.85;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 2, y + 2, size - 4, size - 4);
    ctx.restore();
  }

  private drawGarbageGauge(player: PlayerEngine, x: number, boardY: number, cell: number): void {
    const ctx = this.ctx;
    const gaugeW = Math.max(7, Math.floor(cell * 0.34));
    const boardH = cell * BOARD_VISIBLE_HEIGHT;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(x, boardY, gaugeW, boardH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, boardY, gaugeW, boardH);

    const ready = Math.min(BOARD_VISIBLE_HEIGHT, player.garbageQueue.getReadyLines());
    const total = Math.min(BOARD_VISIBLE_HEIGHT, player.garbageQueue.getTotalPending());
    const delayed = Math.max(0, total - ready);

    if (ready > 0) {
      const h = ready * cell;
      const pulse = 0.82 + 0.18 * Math.sin(performance.now() * 0.018);
      ctx.fillStyle = `rgba(244, 63, 94, ${pulse})`;
      ctx.fillRect(x + 1, boardY + boardH - h, gaugeW - 2, h);
    }
    if (delayed > 0) {
      const h = delayed * cell;
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(x + 1, boardY + boardH - (ready + delayed) * cell, gaugeW - 2, h);
    }
  }

  private drawSideBox(x: number, y: number, w: number, h: number, title: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(12, 18, 32, 0.88)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, w, h);

    ctx.fillStyle = '#94a3b8';
    ctx.font = `700 ${Math.max(10, Math.floor(w * 0.14))}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(title, x + w * 0.5, y + 5);
  }

  private drawMiniPiece(
    type: PieceType,
    boxX: number,
    boxY: number,
    boxW: number,
    boxH: number,
    miniCell: number,
    alpha: number,
  ): void {
    const shape = PIECE_SHAPES[type][0];
    let minX = 99;
    let maxX = -99;
    let minY = 99;
    let maxY = -99;
    for (const [cx, cy] of shape) {
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
    }
    const pw = (maxX - minX + 1) * miniCell;
    const ph = (maxY - minY + 1) * miniCell;
    const ox = boxX + (boxW - pw) * 0.5;
    const oy = boxY + (boxH - ph) * 0.5;
    const val = PIECE_TO_CELL[type];

    for (const [cx, cy] of shape) {
      const px = ox + (cx - minX) * miniCell;
      const py = oy + (maxY - cy) * miniCell;
      this.drawCell(px, py, miniCell, val, alpha);
    }
  }

  private drawStatusBadges(
    player: PlayerEngine,
    x: number,
    y: number,
    w: number,
    cell: number,
  ): void {
    const ctx = this.ctx;
    let cy = y;
    const fontSize = Math.max(10, Math.floor(cell * 0.48));
    ctx.font = `800 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (player.backToBack) {
      ctx.fillStyle = 'rgba(250, 204, 21, 0.18)';
      ctx.fillRect(x, cy, w, cell * 0.9);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, cy, w, cell * 0.9);
      ctx.fillStyle = '#fde047';
      ctx.fillText('B2B ACTIVE', x + w * 0.5, cy + cell * 0.45);
      cy += cell * 1.15;
    }

    if (player.combo >= 1) {
      ctx.fillStyle = 'rgba(251, 146, 60, 0.22)';
      ctx.fillRect(x, cy, w, cell * 0.9);
      ctx.strokeStyle = '#fb923c';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, cy, w, cell * 0.9);
      ctx.fillStyle = '#fdba74';
      ctx.fillText(`${player.combo} REN`, x + w * 0.5, cy + cell * 0.45);
    }
  }

  private drawPlayerStats(
    player: PlayerEngine,
    x: number,
    y: number,
    w: number,
    cell: number,
  ): void {
    const ctx = this.ctx;
    const sec = Math.max(1 / FPS, player.stats.framesPlayed / FPS);
    const pps = player.stats.piecesPlaced / sec;
    const apm = (player.stats.attackSent / sec) * 60;

    const rows: Array<[string, string, string]> = [
      ['PPS', pps.toFixed(2), '#38bdf8'],
      ['APM', apm.toFixed(1), '#f472b6'],
      ['ATK', String(player.stats.attackSent), '#fbbf24'],
      ['LNS', String(player.stats.linesCleared), '#94a3b8'],
    ];

    const rowH = Math.floor(cell * 1.15);
    ctx.fillStyle = 'rgba(12, 18, 32, 0.75)';
    ctx.fillRect(x, y, w, rowH * rows.length + 8);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, rowH * rows.length + 8);

    const labelFont = Math.max(9, Math.floor(cell * 0.36));
    const valFont = Math.max(11, Math.floor(cell * 0.48));

    rows.forEach(([k, v, color], idx) => {
      const ry = y + 4 + idx * rowH;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${labelFont}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillStyle = '#64748b';
      ctx.fillText(k, x + 6, ry + rowH * 0.5);

      ctx.textAlign = 'right';
      ctx.font = `800 ${valFont}px "Consolas", monospace`;
      ctx.fillStyle = color;
      ctx.fillText(v, x + w - 6, ry + rowH * 0.5);
    });
  }

  private drawCallouts(fx: BoardVisualFx, cx: number, cy: number, cell: number): void {
    const ctx = this.ctx;
    for (let i = 0; i < fx.callouts.length; i++) {
      const c = fx.callouts[i];
      const t = c.age / c.maxAge;
      const alpha = t < 0.15 ? t / 0.15 : t > 0.72 ? (1 - t) / 0.28 : 1;
      const rise = t * cell * 2.2 + i * cell * 1.3;

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const titleSize = Math.max(13, Math.floor(cell * 0.72));
      ctx.font = `900 ${titleSize}px "Segoe UI", system-ui, sans-serif`;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(7, 11, 19, 0.9)';
      ctx.strokeText(c.title, cx, cy - rise);
      ctx.fillStyle = c.color;
      ctx.fillText(c.title, cx, cy - rise);

      if (c.subtitle) {
        const subSize = Math.max(11, Math.floor(cell * 0.48));
        ctx.font = `800 ${subSize}px "Segoe UI", system-ui, sans-serif`;
        ctx.strokeText(c.subtitle, cx, cy - rise + titleSize * 0.95);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(c.subtitle, cx, cy - rise + titleSize * 0.95);
      }
      ctx.restore();
    }
  }

  private drawCenterHud(match: MatchEngine, cx: number, topY: number): void {
    const ctx = this.ctx;
    const snap = match.getSnapshot();
    const totalSec = Math.floor(snap.elapsedFrames / FPS);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    const timeStr = `${min}:${String(sec).padStart(2, '0')}`;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Score pips
    ctx.font = '900 22px "Consolas", monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(String(snap.wins[0]), cx - 32, topY + 8);
    ctx.fillStyle = '#64748b';
    ctx.font = '700 16px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('-', cx, topY + 8);
    ctx.font = '900 22px "Consolas", monospace';
    ctx.fillStyle = '#f472b6';
    ctx.fillText(String(snap.wins[1]), cx + 32, topY + 8);

    // Timer
    ctx.font = '700 13px "Consolas", monospace';
    ctx.fillStyle = snap.marginMultiplier > 1 ? '#fb7185' : '#94a3b8';
    ctx.fillText(
      snap.marginMultiplier > 1
        ? `${timeStr}  MARGIN ×${snap.marginMultiplier.toFixed(1)}`
        : `FIRST TO ${match.ruleConfig.targetWins}  ·  ${timeStr}`,
      cx,
      topY + 30,
    );
    ctx.restore();
  }

  private drawCenterBanner(text: string, color: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(7, 11, 19, 0.55)';
    ctx.fillRect(0, this.height * 0.5 - 48, this.width, 96);

    ctx.font = '900 44px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.strokeText(text, this.width * 0.5, this.height * 0.5);
    ctx.fillStyle = color;
    ctx.fillText(text, this.width * 0.5, this.height * 0.5);
    ctx.restore();
  }
}
