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
import type { MatchEngine, SlotEngine } from '../core/matchEngine';
import type { PlayerEngine } from '../core/playerEngine';
import type { CellValue, PieceType } from '../core/types';
import {
  decomposePuyoGarbageIcons,
  PUYO_COLORS,
  PUYO_COLS,
  PUYO_DEATH_X,
  PUYO_DEATH_Y,
  PUYO_NEXT_COUNT,
  PUYO_VISIBLE_ROWS,
} from '../puyo/constants';
import type { PuyoEngine } from '../puyo/puyoEngine';
import type { PuyoColor, PuyoGarbageIconKind, PuyoPair } from '../puyo/types';
import type { BoardVisualFx, EffectsManager } from './effects';

export interface RenderOptions {
  ghostOpacity: number; // 0..1
  gridOpacity: number; // 0..1
  p1Label: string;
  p2Label: string;
}

interface BoardAnchor {
  x: number;
  y: number;
  w: number;
  h: number;
  garbageTargetX: number;
  garbageTargetY: number;
}

const BUFFER_VISIBLE_ROWS = 2;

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

    // Rich deep-space arcade background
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
    const anchors: [BoardAnchor | null, BoardAnchor | null] = [null, null];

    if (isPractice) {
      const slot0 = match.slots[0];
      const baseCell = Math.max(
        16,
        Math.min(
          32,
          Math.floor(
            Math.min(
              (this.height - 104) / (BOARD_VISIBLE_HEIGHT + BUFFER_VISIBLE_ROWS),
              (this.width - 280) / BOARD_WIDTH,
            ),
          ),
        ),
      );
      const boardH = baseCell * BOARD_VISIBLE_HEIGHT;
      const boardW = baseCell * BOARD_WIDTH;
      const boardX = Math.floor(this.width * 0.5 - boardW * 0.5);
      const boardY = Math.floor((this.height - boardH) * 0.5 + baseCell * 0.8);

      anchors[0] = this.drawSlot(
        slot0,
        effects.fx[0],
        boardX,
        boardY,
        boardW,
        boardH,
        baseCell,
        options.p1Label,
        options,
      );
    } else {
      const maxCellH = (this.height - 116) / (BOARD_VISIBLE_HEIGHT + BUFFER_VISIBLE_ROWS);
      const maxCellW = (this.width - 36) / 39.5;
      const cell = Math.max(14, Math.min(29, Math.floor(Math.min(maxCellH, maxCellW))));

      const boardW = cell * BOARD_WIDTH;
      const boardH = cell * BOARD_VISIBLE_HEIGHT;
      const boardY = Math.floor((this.height - boardH) * 0.5 + cell * 1.0);
      const centerGap = Math.max(24, Math.floor(cell * 2.2));
      const sidePanelW = Math.floor(cell * 4.0);

      const leftBoardX = Math.floor(this.width * 0.5 - centerGap * 0.5 - sidePanelW - boardW);
      const rightBoardX = Math.floor(this.width * 0.5 + centerGap * 0.5 + sidePanelW);

      anchors[0] = this.drawSlot(
        match.slots[0],
        effects.fx[0],
        leftBoardX,
        boardY,
        boardW,
        boardH,
        cell,
        options.p1Label,
        options,
      );
      anchors[1] = this.drawSlot(
        match.slots[1],
        effects.fx[1],
        rightBoardX,
        boardY,
        boardW,
        boardH,
        cell,
        options.p2Label,
        options,
      );

      this.drawCenterHud(match, this.width * 0.5, boardY - cell * 1.45);
    }

    // PPT2-style Flying Garbage Projectiles & Impact Bursts on top of both boards!
    this.drawProjectilesAndImpacts(effects, anchors);

    // Countdown / Round Over banners
    const s0 = match.slots[0];
    if (match.status === 'playing' && s0.phase === 'countdown' && s0.countdownTimer > 0) {
      const sec = Math.ceil(s0.countdownTimer / FPS);
      this.drawCenterBanner(sec > 0 ? String(sec) : 'GO!', '#38bdf8');
    } else if (match.status === 'round_over') {
      const text =
        match.roundWinner === 0
          ? `${options.p1Label} WINS ROUND!`
          : match.roundWinner === 1
            ? `${options.p2Label} WINS ROUND!`
            : 'DRAW ROUND';
      const color =
        match.roundWinner === 0 ? '#38bdf8' : match.roundWinner === 1 ? '#f472b6' : '#fbbf24';
      this.drawCenterBanner(text, color);
    }
  }

  private drawSlot(
    slot: SlotEngine,
    fx: BoardVisualFx,
    boxX: number,
    boxY: number,
    boxW: number,
    boxH: number,
    tetrisCell: number,
    label: string,
    options: RenderOptions,
  ): BoardAnchor {
    if (slot.gameKind === 'puyo') {
      return this.drawPuyoArea(slot, fx, boxX, boxY, boxW, boxH, tetrisCell, label, options);
    }
    return this.drawTetrisArea(slot, fx, boxX, boxY, tetrisCell, label, options);
  }

  // =========================================================================
  // TETRIS BOARD RENDERING
  // =========================================================================
  private drawTetrisArea(
    player: PlayerEngine,
    fx: BoardVisualFx,
    boardX: number,
    boardY: number,
    cell: number,
    label: string,
    options: RenderOptions,
  ): BoardAnchor {
    const ctx = this.ctx;
    const boardW = cell * BOARD_WIDTH;
    const boardH = cell * BOARD_VISIBLE_HEIGHT;
    const gaugeX = boardX - Math.max(10, Math.floor(cell * 0.48));

    ctx.save();
    ctx.translate(Math.round(fx.shakeX), Math.round(fx.shakeY));

    const maxHeight = player.board.getMaxHeight();
    const inDanger = maxHeight >= 15 && player.phase !== 'topout';

    ctx.fillStyle = '#0a0f1c';
    ctx.fillRect(boardX, boardY, boardW, boardH);
    ctx.fillStyle = 'rgba(10, 15, 28, 0.45)';
    ctx.fillRect(boardX, boardY - cell * BUFFER_VISIBLE_ROWS, boardW, cell * BUFFER_VISIBLE_ROWS);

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
          this.drawTetrisCell(px, py, cell, dim ? 8 : val, dim ? 0.65 : 1);
        }
      }
    }

    const display = player.getDisplayPiece();
    if (display && player.phase !== 'topout') {
      const { piece, ghostY, isArePreview } = display;
      const shape = PIECE_SHAPES[piece.type][piece.rotation];
      const cellVal = PIECE_TO_CELL[piece.type];

      if (options.ghostOpacity > 0) {
        for (let i = 0; i < 4; i++) {
          const gx = piece.x + shape[i][0];
          const gy = ghostY + shape[i][1];
          if (gy >= BOARD_VISIBLE_HEIGHT + BUFFER_VISIBLE_ROWS) continue;
          this.drawGhostCell(
            boardX + gx * cell,
            boardY + (BOARD_VISIBLE_HEIGHT - 1 - gy) * cell,
            cell,
            cellVal,
            options.ghostOpacity * (isArePreview ? 0.55 : 1),
          );
        }
      }

      const lockRatio = Math.min(1, piece.lockTimer / LOCK_DELAY_FRAMES);
      for (let i = 0; i < 4; i++) {
        const ax = piece.x + shape[i][0];
        const ay = piece.y + shape[i][1];
        if (ay >= BOARD_VISIBLE_HEIGHT + BUFFER_VISIBLE_ROWS) continue;
        this.drawTetrisCell(
          boardX + ax * cell,
          boardY + (BOARD_VISIBLE_HEIGHT - 1 - ay) * cell,
          cell,
          cellVal,
          isArePreview ? 0.82 : 1,
          lockRatio,
        );
      }
    }

    if (fx.garbageHitFlash > 0.05) {
      ctx.fillStyle = `rgba(244, 63, 94, ${fx.garbageHitFlash * 0.22})`;
      ctx.fillRect(boardX, boardY, boardW, boardH);
    }
    if (fx.attackFlash > 0.05) {
      ctx.fillStyle = `rgba(56, 189, 248, ${fx.attackFlash * 0.14})`;
      ctx.fillRect(boardX, boardY, boardW, boardH);
    }

    ctx.strokeStyle = inDanger
      ? `rgba(244, 63, 94, ${0.55 + 0.35 * Math.sin(performance.now() * 0.012)})`
      : 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(boardX, boardY);
    ctx.lineTo(boardX + boardW, boardY);
    ctx.stroke();

    ctx.strokeStyle = inDanger
      ? `rgba(244, 63, 94, ${0.7 + 0.3 * Math.sin(performance.now() * 0.012)})`
      : 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(boardX - 1, boardY - 1, boardW + 2, boardH + 2);

    this.drawTetrisGarbageGauge(player, fx, gaugeX, boardY, cell);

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

    this.drawTetrisStatusBadges(player, holdX, boardY + Math.floor(cell * 3.4), sideW, cell);
    this.drawTetrisStats(player, holdX, boardY + boardH - Math.floor(cell * 5.2), sideW, cell);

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

    this.drawPlayerLabel(label, 'TETRIS', '#38bdf8', boardX + boardW * 0.5, boardY - cell * BUFFER_VISIBLE_ROWS - 6, cell);
    this.drawCallouts(fx, boardX + boardW * 0.5, boardY + boardH * 0.38, cell);

    if (player.phase === 'topout') {
      this.drawKoOverlay(boardX, boardY, boardW, boardH, cell);
    }

    ctx.restore();

    const pending = Math.min(BOARD_VISIBLE_HEIGHT, player.garbageQueue.getTotalPending());
    return {
      x: boardX,
      y: boardY,
      w: boardW,
      h: boardH,
      garbageTargetX: gaugeX + Math.max(4, Math.floor(cell * 0.17)),
      garbageTargetY: boardY + boardH - Math.max(1, pending) * cell * 0.75,
    };
  }

  // =========================================================================
  // PUYO PUYO TSU BOARD RENDERING (6 x 12 + Garbage Tray + Connected Jellies!)
  // =========================================================================
  private drawPuyoArea(
    puyo: PuyoEngine,
    fx: BoardVisualFx,
    slotX: number,
    slotY: number,
    slotW: number,
    slotH: number,
    baseCell: number,
    label: string,
    options: RenderOptions,
  ): BoardAnchor {
    const ctx = this.ctx;
    // Match Tetris board height cleanly so cross-play looks balanced like PPT2!
    const pCell = Math.floor(slotH / PUYO_VISIBLE_ROWS);
    const boardW = pCell * PUYO_COLS;
    const boardH = pCell * PUYO_VISIBLE_ROWS;
    const boardX = Math.floor(slotX + (slotW - boardW) * 0.5);
    const boardY = Math.floor(slotY + (slotH - boardH) * 0.5);

    ctx.save();
    ctx.translate(Math.round(fx.shakeX), Math.round(fx.shakeY));

    const maxH = puyo.board.getMaxHeight();
    const inDanger = (maxH >= 9 || puyo.board.getColumnHeight(PUYO_DEATH_X) >= 8) && puyo.phase !== 'topout';

    // Board interior
    ctx.fillStyle = '#0a0f1c';
    ctx.fillRect(boardX, boardY, boardW, boardH);

    // Subtle grid
    if (options.gridOpacity > 0) {
      ctx.strokeStyle = `rgba(148, 163, 184, ${0.11 * options.gridOpacity})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 1; x < PUYO_COLS; x++) {
        const px = boardX + x * pCell + 0.5;
        ctx.moveTo(px, boardY);
        ctx.lineTo(px, boardY + boardH);
      }
      for (let y = 1; y < PUYO_VISIBLE_ROWS; y++) {
        const py = boardY + y * pCell + 0.5;
        ctx.moveTo(boardX, py);
        ctx.lineTo(boardX + boardW, py);
      }
      ctx.stroke();
    }

    // Iconic red X at death cell (col 2, row 11)
    const deathPx = boardX + PUYO_DEATH_X * pCell;
    const deathPy = boardY + (PUYO_VISIBLE_ROWS - 1 - PUYO_DEATH_Y) * pCell;
    ctx.save();
    ctx.strokeStyle = inDanger
      ? `rgba(244, 63, 94, ${0.65 + 0.35 * Math.sin(performance.now() * 0.015)})`
      : 'rgba(244, 63, 94, 0.45)';
    ctx.lineWidth = Math.max(2.5, pCell * 0.1);
    ctx.lineCap = 'round';
    const pad = pCell * 0.24;
    ctx.beginPath();
    ctx.moveTo(deathPx + pad, deathPy + pad);
    ctx.lineTo(deathPx + pCell - pad, deathPy + pCell - pad);
    ctx.moveTo(deathPx + pCell - pad, deathPy + pad);
    ctx.lineTo(deathPx + pad, deathPy + pCell - pad);
    ctx.stroke();
    ctx.restore();

    // Popping cell lookup
    const popKeys = new Set<number>();
    const popProgress = puyo.popAnim
      ? 1 - puyo.popAnim.remainingFrames / Math.max(1, puyo.popAnim.totalFrames)
      : 0;
    if (puyo.popAnim) {
      for (const c of puyo.popAnim.cells) {
        popKeys.add(c.y * PUYO_COLS + c.x);
      }
    }

    // Track just-landed puyos for elastic jelly squash-and-stretch bounce!
    const bounceMap = new Map<number, number>();
    for (let i = 0; i < puyo.fallingPuyos.length; i++) {
      const fp = puyo.fallingPuyos[i];
      if (fp.landed && fp.bounceFrames > 0) {
        bounceMap.set(fp.toY * PUYO_COLS + fp.x, fp.bounceFrames);
      }
    }

    // Draw locked puyos (visible 0..11)
    for (let y = 0; y < PUYO_VISIBLE_ROWS; y++) {
      const py = boardY + (PUYO_VISIBLE_ROWS - 1 - y) * pCell;
      for (let x = 0; x < PUYO_COLS; x++) {
        const color = puyo.board.get(x, y);
        if (color === 0) continue;
        const px = boardX + x * pCell;
        const key = y * PUYO_COLS + x;
        const isPopping = popKeys.has(key);
        const bounce = bounceMap.get(key) ?? 0;

        let connMask = 0;
        if (color >= 1 && color <= 4 && !isPopping && bounce === 0) {
          if (y + 1 < PUYO_VISIBLE_ROWS && puyo.board.get(x, y + 1) === color) connMask |= 1;
          if (x + 1 < PUYO_COLS && puyo.board.get(x + 1, y) === color) connMask |= 2;
          if (y - 1 >= 0 && puyo.board.get(x, y - 1) === color) connMask |= 4;
          if (x - 1 >= 0 && puyo.board.get(x - 1, y) === color) connMask |= 8;
        }

        const displayColor: PuyoColor = puyo.phase === 'topout' ? 5 : color;
        let sx = 1;
        let sy = 1;
        if (bounce > 0) {
          const bt = Math.sin((bounce / 8) * Math.PI);
          sx = 1 + 0.24 * bt;
          sy = 1 - 0.22 * bt;
        }
        this.drawPuyoBall(
          px,
          py,
          pCell,
          displayColor,
          connMask,
          puyo.phase === 'topout' ? 0.68 : 1,
          isPopping ? popProgress : 0,
          false,
          sx,
          sy,
        );
      }
    }

    // Draw airborne falling puyos (Ojama cascading from sky, chigiri split drops, chain gravity drops!)
    if (puyo.fallingPuyos.length > 0 && puyo.phase !== 'topout') {
      ctx.save();
      // Clip horizontally to board width, allow 2.2 rows above board so Ojama visibly rain from tray!
      ctx.beginPath();
      ctx.rect(boardX - 2, boardY - pCell * 2.2, boardW + 4, boardH + pCell * 2.3);
      ctx.clip();

      for (let i = 0; i < puyo.fallingPuyos.length; i++) {
        const fp = puyo.fallingPuyos[i];
        if (fp.landed || fp.delayFrames > 0) continue;
        const px = boardX + fp.x * pCell;
        const py = boardY + (PUYO_VISIBLE_ROWS - 1 - fp.y) * pCell;
        // Subtle velocity stretch while falling fast
        const stretch = Math.min(0.16, fp.vy * 0.2);
        const alpha = fp.y > PUYO_VISIBLE_ROWS ? Math.max(0.25, 1 - (fp.y - PUYO_VISIBLE_ROWS) * 0.35) : 1;
        this.drawPuyoBall(px, py, pCell, fp.color, 0, alpha, 0, false, 1 - stretch * 0.6, 1 + stretch);
      }
      ctx.restore();
    }

    // Draw active pair + ghost landing indicators (with silky sub-cell smooth glide!)
    const displayPair = puyo.getDisplayPair();
    if (displayPair && puyo.phase !== 'topout') {
      const { pair, visualAxisY, visualChildY, axisGhostY, childGhostY, childX } = displayPair;

      if (options.ghostOpacity > 0) {
        if (axisGhostY < PUYO_VISIBLE_ROWS) {
          this.drawPuyoGhost(
            boardX + pair.x * pCell,
            boardY + (PUYO_VISIBLE_ROWS - 1 - axisGhostY) * pCell,
            pCell,
            pair.axis,
            options.ghostOpacity,
          );
        }
        if (childGhostY < PUYO_VISIBLE_ROWS) {
          this.drawPuyoGhost(
            boardX + childX * pCell,
            boardY + (PUYO_VISIBLE_ROWS - 1 - childGhostY) * pCell,
            pCell,
            pair.child,
            options.ghostOpacity,
          );
        }
      }

      if (visualAxisY < PUYO_VISIBLE_ROWS + 1.2) {
        this.drawPuyoBall(
          boardX + pair.x * pCell,
          boardY + (PUYO_VISIBLE_ROWS - 1 - visualAxisY) * pCell,
          pCell,
          pair.axis,
          0,
          1,
          0,
          true,
        );
      }
      if (visualChildY < PUYO_VISIBLE_ROWS + 1.2) {
        this.drawPuyoBall(
          boardX + childX * pCell,
          boardY + (PUYO_VISIBLE_ROWS - 1 - visualChildY) * pCell,
          pCell,
          pair.child,
          0,
          1,
          0,
          false,
        );
      }
    }

    if (fx.garbageHitFlash > 0.05) {
      ctx.fillStyle = `rgba(244, 63, 94, ${fx.garbageHitFlash * 0.22})`;
      ctx.fillRect(boardX, boardY, boardW, boardH);
    }
    if (fx.attackFlash > 0.05) {
      ctx.fillStyle = `rgba(244, 114, 182, ${fx.attackFlash * 0.14})`;
      ctx.fillRect(boardX, boardY, boardW, boardH);
    }

    // Board outer border
    ctx.strokeStyle = inDanger
      ? `rgba(244, 63, 94, ${0.7 + 0.3 * Math.sin(performance.now() * 0.012)})`
      : 'rgba(244, 114, 182, 0.42)';
    ctx.lineWidth = 2;
    ctx.strokeRect(boardX - 1, boardY - 1, boardW + 2, boardH + 2);

    // Classic PPT2 Puyo Garbage Tray directly ABOVE the 6x12 playfield!
    const trayH = Math.max(22, Math.floor(pCell * 0.85));
    const trayY = boardY - trayH - 6;
    this.drawPuyoGarbageTray(puyo, fx, boardX, trayY, boardW, trayH);

    // Left Side Panel: All Clear badge + Live Puyo Stats
    const sideW = Math.floor(baseCell * 3.5);
    const leftPanelX = boardX - Math.max(10, Math.floor(baseCell * 0.5)) - sideW;
    if (puyo.allClearBonusPending) {
      ctx.fillStyle = 'rgba(250, 204, 21, 0.2)';
      ctx.fillRect(leftPanelX, boardY, sideW, baseCell * 1.4);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(leftPanelX, boardY, sideW, baseCell * 1.4);
      ctx.fillStyle = '#fde047';
      ctx.font = `900 ${Math.max(10, Math.floor(baseCell * 0.44))}px "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('ALL CLEAR!', leftPanelX + sideW * 0.5, boardY + baseCell * 0.7);
    }
    this.drawPuyoStats(puyo, leftPanelX, boardY + boardH - Math.floor(baseCell * 5.2), sideW, baseCell);

    // Right Side Panel: NEXT 1 & NEXT 2 (classic vertical Puyo pair boxes!)
    const nextX = boardX + boardW + Math.max(8, Math.floor(baseCell * 0.4));
    const nextH = Math.floor(baseCell * 9.0);
    this.drawSideBox(nextX, boardY, sideW, nextH, 'NEXT');
    const nextPairs = puyo.getNextQueue(PUYO_NEXT_COUNT);
    this.drawPuyoNextPairs(nextPairs, nextX, boardY + Math.floor(baseCell * 0.9), sideW, baseCell);

    // Player label above garbage tray
    this.drawPlayerLabel(label, 'PUYO', '#f472b6', boardX + boardW * 0.5, trayY - 6, baseCell);
    this.drawCallouts(fx, boardX + boardW * 0.5, boardY + boardH * 0.36, baseCell);

    if (puyo.phase === 'topout') {
      this.drawKoOverlay(boardX, boardY, boardW, boardH, baseCell);
    }

    ctx.restore();

    return {
      x: boardX,
      y: boardY,
      w: boardW,
      h: boardH,
      garbageTargetX: boardX + boardW * 0.5,
      garbageTargetY: trayY + trayH * 0.5,
    };
  }

  private drawPuyoBall(
    x: number,
    y: number,
    size: number,
    color: PuyoColor,
    connMask: number,
    alpha = 1,
    popProgress = 0,
    isAxis = false,
    scaleX = 1,
    scaleY = 1,
  ): void {
    const ctx = this.ctx;
    const pal = PUYO_COLORS[color];
    const cx = x + size * 0.5;
    const cy = y + size * 0.5;
    let r = size * 0.44;

    // Classic PPT2 two-phase pop animation:
    // 0.00..0.48: bright flashing blink (easy to read which group is popping!)
    // 0.48..1.00: juicy expand + white ring pop burst + dissolve
    const inBlinkPhase = popProgress > 0 && popProgress < 0.48;
    const inBurstPhase = popProgress >= 0.48;
    const burstT = inBurstPhase ? (popProgress - 0.48) / 0.52 : 0;
    const blinkFlash = inBlinkPhase && Math.floor(popProgress * 16) % 2 === 0;

    ctx.save();
    if (scaleX !== 1 || scaleY !== 1) {
      // Anchor squash-and-stretch to bottom of cell so landing feels grounded!
      ctx.translate(cx, y + size);
      ctx.scale(scaleX, scaleY);
      ctx.translate(-cx, -(y + size));
    }

    ctx.globalAlpha = inBurstPhase ? Math.max(0, alpha * (1 - burstT * 0.95)) : alpha;
    if (inBurstPhase) {
      r *= 1 + burstT * 0.42;
    }

    // Organic jelly bridges connecting orthogonal same-color neighbors
    if (connMask !== 0 && popProgress === 0) {
      ctx.fillStyle = pal.fill;
      const bw = r * 1.15;
      if (connMask & 1) ctx.fillRect(cx - bw * 0.5, y, bw, size * 0.5);
      if (connMask & 2) ctx.fillRect(cx, cy - bw * 0.5, size * 0.5, bw);
      if (connMask & 4) ctx.fillRect(cx - bw * 0.5, cy, bw, size * 0.5);
      if (connMask & 8) ctx.fillRect(x, cy - bw * 0.5, size * 0.5, bw);
    }

    const grad = ctx.createRadialGradient(
      cx - r * 0.32,
      cy - r * 0.32,
      r * 0.1,
      cx,
      cy,
      r,
    );
    grad.addColorStop(0, blinkFlash ? '#ffffff' : pal.highlight);
    grad.addColorStop(0.55, blinkFlash ? pal.highlight : pal.fill);
    grad.addColorStop(1, pal.dark);

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.lineWidth = isAxis || blinkFlash ? 2.2 : 1.2;
    ctx.strokeStyle =
      isAxis || blinkFlash ? 'rgba(255, 255, 255, 0.95)' : 'rgba(15, 23, 42, 0.45)';
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.32, cy - r * 0.34, r * 0.24, r * 0.14, -0.5, 0, Math.PI * 2);
    ctx.fill();

    if (color >= 1 && color <= 4 && !inBurstPhase) {
      const eyeY = cy + r * 0.04;
      const eyeDX = r * 0.28;
      const eyeR = Math.max(1.8, r * 0.17);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx - eyeDX, eyeY, eyeR, 0, Math.PI * 2);
      ctx.arc(cx + eyeDX, eyeY, eyeR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(cx - eyeDX, eyeY + eyeR * 0.12, eyeR * 0.52, 0, Math.PI * 2);
      ctx.arc(cx + eyeDX, eyeY + eyeR * 0.12, eyeR * 0.52, 0, Math.PI * 2);
      ctx.fill();
    } else if (color === 5) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.62, 0.2, Math.PI * 0.9);
      ctx.stroke();
    }

    if (inBurstPhase) {
      ctx.strokeStyle = `rgba(255, 255, 255, ${1 - burstT})`;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(cx, cy, r * (1.05 + burstT * 0.35), 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawPuyoGhost(
    x: number,
    y: number,
    size: number,
    color: PuyoColor,
    opacity: number,
  ): void {
    const ctx = this.ctx;
    const pal = PUYO_COLORS[color];
    const cx = x + size * 0.5;
    const cy = y + size * 0.5;
    const r = size * 0.34;
    ctx.save();
    ctx.globalAlpha = opacity * 0.3;
    ctx.fillStyle = pal.fill;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = opacity * 0.85;
    ctx.strokeStyle = pal.highlight;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();
  }

  private drawPuyoGarbageTray(
    puyo: PuyoEngine,
    fx: BoardVisualFx,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    const ctx = this.ctx;
    const pending = puyo.getTotalPendingGarbage();
    const confirmed = puyo.getConfirmedGarbage();
    const pulse = 0.72 + 0.28 * Math.sin(performance.now() * 0.018);

    ctx.save();
    const scaleBounce = 1 + fx.gaugePulse * 0.08;
    if (fx.gaugePulse > 0.02) {
      ctx.translate(x + w * 0.5, y + h * 0.5);
      ctx.scale(scaleBounce, scaleBounce);
      ctx.translate(-(x + w * 0.5), -(y + h * 0.5));
    }

    // Distinct PPT2 visual states:
    // - Confirmed (opponent chain ended -> drops next turn!): pulsing urgent crimson!
    // - Unconfirmed (opponent still chaining -> safe to keep building/countering!): amber preview!
    ctx.fillStyle =
      confirmed > 0
        ? `rgba(159, 18, 57, ${0.48 + 0.22 * pulse})`
        : pending > 0
          ? 'rgba(120, 53, 15, 0.42)'
          : 'rgba(12, 18, 32, 0.85)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle =
      confirmed > 0
        ? `rgba(244, 63, 94, ${pulse})`
        : pending > 0
          ? 'rgba(251, 191, 36, 0.75)'
          : 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = confirmed > 0 ? 2 : 1.5;
    ctx.strokeRect(x, y, w, h);

    if (pending > 0) {
      const icons = decomposePuyoGarbageIcons(pending);
      const iconSize = Math.min(h - 4, (w - 46) / 6);
      const startX = x + 6;
      const cy = y + h * 0.5;

      icons.forEach((kind, i) => {
        const wobbleY = confirmed > 0 ? Math.sin(performance.now() * 0.024 + i) * 1.4 : 0;
        this.drawGarbageTrayIcon(
          startX + i * (iconSize + 3) + iconSize * 0.5,
          cy + wobbleY,
          iconSize * 0.44,
          kind,
        );
      });

      ctx.fillStyle = confirmed > 0 ? '#fda4af' : '#fde047';
      ctx.font = `800 ${Math.max(10, Math.floor(h * 0.5))}px "Consolas", monospace`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`×${pending}`, x + w - 6, cy);
    } else {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.font = `700 ${Math.max(9, Math.floor(h * 0.42))}px "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('GARBAGE TRAY', x + w * 0.5, y + h * 0.5);
    }

    ctx.restore();
  }

  private drawGarbageTrayIcon(cx: number, cy: number, r: number, kind: PuyoGarbageIconKind): void {
    const ctx = this.ctx;
    ctx.save();
    if (kind === 'small') {
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'big') {
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.92, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (kind === 'rock') {
      ctx.fillStyle = '#fb7185';
      ctx.strokeStyle = '#9f1239';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (kind === 'star') {
      this.drawStarPath(cx, cy, 5, r * 1.05, r * 0.48);
      ctx.fillStyle = '#facc15';
      ctx.fill();
    } else if (kind === 'moon') {
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0.4, Math.PI * 1.85);
      ctx.fill();
    } else if (kind === 'crown') {
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.moveTo(cx - r, cy + r * 0.6);
      ctx.lineTo(cx - r, cy - r * 0.4);
      ctx.lineTo(cx - r * 0.35, cy + r * 0.1);
      ctx.lineTo(cx, cy - r * 0.7);
      ctx.lineTo(cx + r * 0.35, cy + r * 0.1);
      ctx.lineTo(cx + r, cy - r * 0.4);
      ctx.lineTo(cx + r, cy + r * 0.6);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawPuyoNextPairs(
    pairs: PuyoPair[],
    boxX: number,
    startY: number,
    boxW: number,
    baseCell: number,
  ): void {
    pairs.forEach((pair, idx) => {
      const s = Math.floor(baseCell * (idx === 0 ? 1.25 : 1.0));
      const px = boxX + Math.floor((boxW - s) * 0.5);
      const py = startY + idx * Math.floor(baseCell * 3.8);
      // Child on top, axis below (matches spawn rotation 0!)
      this.drawPuyoBall(px, py, s, pair.child, 0, 1, 0, false);
      this.drawPuyoBall(px, py + s, s, pair.axis, 0, 1, 0, true);
    });
  }

  private drawPuyoStats(
    puyo: PuyoEngine,
    x: number,
    y: number,
    w: number,
    cell: number,
  ): void {
    const sec = Math.max(1 / FPS, puyo.stats.framesPlayed / FPS);
    const pps = puyo.stats.pairsPlaced / sec;
    const rows: Array<[string, string, string]> = [
      ['MAX', `${puyo.stats.maxChain} CH`, '#f472b6'],
      ['SENT', String(puyo.stats.nuisanceSent), '#fbbf24'],
      ['PPS', pps.toFixed(2), '#38bdf8'],
      ['PTS', puyo.stats.score > 9999 ? `${(puyo.stats.score / 1000).toFixed(1)}k` : String(puyo.stats.score), '#94a3b8'],
    ];
    this.drawStatsBox(x, y, w, cell, rows);
  }

  // =========================================================================
  // PPT2 FLYING GARBAGE PROJECTILES & IMPACT BURSTS
  // =========================================================================
  private drawProjectilesAndImpacts(
    effects: EffectsManager,
    anchors: [BoardAnchor | null, BoardAnchor | null],
  ): void {
    const ctx = this.ctx;

    // 1. Flying Energy Orbs along Quadratic Bezier Arcs
    for (const pr of effects.projectiles) {
      if (pr.delayFrames > 0) continue;
      const src = anchors[pr.fromPlayer];
      const dst = anchors[pr.toPlayer];
      if (!src || !dst) continue;

      const tRaw = Math.min(1, pr.age / Math.max(1, pr.duration));
      // Smooth ease-in-out acceleration (PPT2 snapping curve!)
      const t = tRaw < 0.5 ? 2 * tRaw * tRaw : 1 - Math.pow(-2 * tRaw + 2, 2) / 2;

      const x0 = src.x + src.w * pr.originNormX + pr.spreadX;
      const y0 = src.y + src.h * pr.originNormY + pr.spreadY;
      const x2 = dst.garbageTargetX;
      const y2 = dst.garbageTargetY;
      const cx = (x0 + x2) * 0.5;
      const cy = Math.min(y0, y2) - pr.arcLift;

      const u = 1 - t;
      const px = u * u * x0 + 2 * u * t * cx + t * t * x2;
      const py = u * u * y0 + 2 * u * t * cy + t * t * y2;

      pr.trail.push({ x: px, y: py });
      if (pr.trail.length > 10) pr.trail.shift();

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      // Glowing tapered comet trail
      for (let i = 1; i < pr.trail.length; i++) {
        const ratio = i / pr.trail.length;
        ctx.strokeStyle = pr.color;
        ctx.globalAlpha = ratio * 0.58;
        ctx.lineWidth = pr.radius * ratio * 1.45;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pr.trail[i - 1].x, pr.trail[i - 1].y);
        ctx.lineTo(pr.trail[i].x, pr.trail[i].y);
        ctx.stroke();
      }

      // Outer luminous aura
      const aura = ctx.createRadialGradient(px, py, 1, px, py, pr.radius * 2.4);
      aura.addColorStop(0, '#ffffff');
      aura.addColorStop(0.35, pr.color);
      aura.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(px, py, pr.radius * 2.4, 0, Math.PI * 2);
      ctx.fill();

      // Core star / orb shape
      ctx.globalAlpha = 1;
      if (pr.isStar) {
        ctx.translate(px, py);
        ctx.rotate(pr.age * 0.25);
        this.drawStarPath(0, 0, 5, pr.radius * 1.15, pr.radius * 0.5);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(px, py, pr.radius * 0.65, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 2. Impact Shockwave Rings & Radial Sparks on Landing
    for (const imp of effects.impacts) {
      const dst = anchors[imp.targetPlayer];
      if (!dst) continue;
      const t = imp.age / Math.max(1, imp.maxAge);
      const cx = dst.garbageTargetX;
      const cy = dst.garbageTargetY;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      // Expanding shockwave ring
      ctx.strokeStyle = imp.isCancel ? '#67e8f9' : imp.color;
      ctx.globalAlpha = Math.max(0, (1 - t) * 0.85);
      ctx.lineWidth = Math.max(1, (1 - t) * 4.5);
      ctx.beginPath();
      ctx.arc(cx, cy, imp.maxRadius * Math.pow(t, 0.55), 0, Math.PI * 2);
      ctx.stroke();

      // Radial sparkling particles
      for (const sp of imp.sparks) {
        const dist = sp.speed * imp.age * 1.45;
        const sx = cx + Math.cos(sp.angle) * dist;
        const sy = cy + Math.sin(sp.angle) * dist;
        ctx.fillStyle = imp.isCancel ? '#e0f2fe' : imp.color;
        ctx.globalAlpha = Math.max(0, 1 - t);
        ctx.beginPath();
        ctx.arc(sx, sy, sp.size * (1 - t * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawStarPath(cx: number, cy: number, spikes: number, outerR: number, innerR: number): void {
    const ctx = this.ctx;
    let rot = -Math.PI / 2;
    const step = Math.PI / spikes;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
    for (let i = 0; i < spikes; i++) {
      ctx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
      rot += step;
      ctx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
      rot += step;
    }
    ctx.closePath();
  }

  // =========================================================================
  // SHARED PRIMITIVES
  // =========================================================================
  private drawTetrisCell(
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
    ctx.fillStyle = color;
    ctx.fillRect(x + pad, y + pad, w, w);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.fillRect(x + pad, y + pad, w, Math.max(2, Math.floor(size * 0.14)));
    ctx.fillRect(x + pad, y + pad, Math.max(2, Math.floor(size * 0.14)), w);

    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    const sh = Math.max(2, Math.floor(size * 0.16));
    ctx.fillRect(x + pad, y + size - pad - sh, w, sh);
    ctx.fillRect(x + size - pad - sh, y + pad, sh, w);

    const inset = Math.max(3, Math.floor(size * 0.22));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fillRect(x + inset, y + inset, size - inset * 2, size - inset * 2);

    if (lockPulse > 0.05) {
      ctx.fillStyle = `rgba(0, 0, 0, ${lockPulse * 0.38})`;
      ctx.fillRect(x + pad, y + pad, w, w);
      ctx.strokeStyle = `rgba(255, 255, 255, ${lockPulse * 0.7})`;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + pad + 0.5, y + pad + 0.5, w - 1, w - 1);
    }
    ctx.restore();
  }

  private drawClearingCell(x: number, y: number, size: number, val: CellValue, progress: number): void {
    const ctx = this.ctx;
    ctx.save();
    if (progress < 0.35) {
      this.drawTetrisCell(x, y, size, val, 1);
      ctx.fillStyle = `rgba(255, 255, 255, ${0.85 * (1 - progress / 0.35)})`;
      ctx.fillRect(x + 1, y + 1, size - 2, size - 2);
    } else {
      const t = (progress - 0.35) / 0.65;
      const scale = Math.max(0.05, 1 - t);
      const h = (size - 2) * scale;
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 1 - t;
      ctx.fillRect(x + 1, y + (size - h) * 0.5, size - 2, h);
    }
    ctx.restore();
  }

  private drawGhostCell(x: number, y: number, size: number, val: CellValue, opacity: number): void {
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

  private drawTetrisGarbageGauge(
    player: PlayerEngine,
    fx: BoardVisualFx,
    x: number,
    boardY: number,
    cell: number,
  ): void {
    const ctx = this.ctx;
    const gaugeW = Math.max(7, Math.floor(cell * 0.34));
    const boardH = cell * BOARD_VISIBLE_HEIGHT;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(x, boardY, gaugeW, boardH);
    ctx.strokeStyle = fx.gaugePulse > 0.1 ? '#f43f5e' : 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = fx.gaugePulse > 0.1 ? 2 : 1;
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
      this.drawTetrisCell(ox + (cx - minX) * miniCell, oy + (maxY - cy) * miniCell, miniCell, val, alpha);
    }
  }

  private drawTetrisStatusBadges(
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

  private drawTetrisStats(
    player: PlayerEngine,
    x: number,
    y: number,
    w: number,
    cell: number,
  ): void {
    const sec = Math.max(1 / FPS, player.stats.framesPlayed / FPS);
    const pps = player.stats.piecesPlaced / sec;
    const apm = (player.stats.attackSent / sec) * 60;
    this.drawStatsBox(x, y, w, cell, [
      ['PPS', pps.toFixed(2), '#38bdf8'],
      ['APM', apm.toFixed(1), '#f472b6'],
      ['ATK', String(player.stats.attackSent), '#fbbf24'],
      ['LNS', String(player.stats.linesCleared), '#94a3b8'],
    ]);
  }

  private drawStatsBox(
    x: number,
    y: number,
    w: number,
    cell: number,
    rows: Array<[string, string, string]>,
  ): void {
    const ctx = this.ctx;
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

  private drawPlayerLabel(
    label: string,
    kindTag: string,
    tagColor: string,
    cx: number,
    bottomY: number,
    cell: number,
  ): void {
    const ctx = this.ctx;
    const fontSize = Math.max(11, Math.floor(cell * 0.54));
    ctx.font = `800 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(`${label}`, cx, bottomY);

    ctx.font = `800 ${Math.max(9, Math.floor(cell * 0.36))}px "Consolas", monospace`;
    ctx.fillStyle = tagColor;
    ctx.fillText(kindTag, cx, bottomY - fontSize - 2);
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

  private drawKoOverlay(x: number, y: number, w: number, h: number, cell: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(7, 11, 19, 0.55)';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#fb7185';
    ctx.font = `900 ${Math.floor(cell * 1.4)}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('K.O.', x + w * 0.5, y + h * 0.48);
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

    ctx.font = '900 22px "Consolas", monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(String(snap.wins[0]), cx - 32, topY + 8);
    ctx.fillStyle = '#64748b';
    ctx.font = '700 16px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('-', cx, topY + 8);
    ctx.font = '900 22px "Consolas", monospace';
    ctx.fillStyle = '#f472b6';
    ctx.fillText(String(snap.wins[1]), cx + 32, topY + 8);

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
