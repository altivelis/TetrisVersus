import { createEmptyInput, type FrameInput } from '../core/types';
import {
  DEFAULT_GAMEPAD_BINDINGS,
  DEFAULT_P1_KEYS,
  DEFAULT_P2_KEYS,
  type ControlAction,
  type GamepadBindings,
  type KeyBindings,
} from './keyBindings';

const ALL_ACTIONS: readonly ControlAction[] = [
  'left',
  'right',
  'softDrop',
  'hardDrop',
  'rotateCW',
  'rotateCCW',
  'rotate180',
  'hold',
];

/**
 * Low-latency input manager combining Keyboard events (with sub-frame tap queuing so fast taps
 * between 60Hz ticks are NEVER dropped!) and Gamepad API polling.
 */
export class InputManager {
  private p1Keys: KeyBindings;
  private p2Keys: KeyBindings;
  private gamepadBindings: GamepadBindings;

  /** Currently physically held keyboard codes */
  private heldCodes = new Set<string>();
  /** Edge triggers queued between 60Hz frames so sub-frame press+release is never lost */
  private p1EdgeQueue = new Set<ControlAction>();
  private p2EdgeQueue = new Set<ControlAction>();

  /** Previous gamepad button state per player slot (for edge detection) */
  private prevPadState: [Record<ControlAction, boolean>, Record<ControlAction, boolean>] = [
    this.emptyActionMap(),
    this.emptyActionMap(),
  ];

  private attached = false;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;

  /** When true (e.g. rebinding a key in Settings), game input is suspended */
  suspended = false;

  constructor(
    p1Keys: KeyBindings = DEFAULT_P1_KEYS,
    p2Keys: KeyBindings = DEFAULT_P2_KEYS,
    gamepadBindings: GamepadBindings = DEFAULT_GAMEPAD_BINDINGS,
  ) {
    this.p1Keys = this.cloneBindings(p1Keys);
    this.p2Keys = this.cloneBindings(p2Keys);
    this.gamepadBindings = { ...gamepadBindings, hold: [...gamepadBindings.hold] };

    this.boundKeyDown = (e) => this.handleKeyDown(e);
    this.boundKeyUp = (e) => this.handleKeyUp(e);
    this.boundBlur = () => this.clearAll();
  }

  private emptyActionMap(): Record<ControlAction, boolean> {
    return {
      left: false,
      right: false,
      softDrop: false,
      hardDrop: false,
      rotateCW: false,
      rotateCCW: false,
      rotate180: false,
      hold: false,
    };
  }

  private cloneBindings(b: KeyBindings): KeyBindings {
    return {
      left: [...b.left],
      right: [...b.right],
      softDrop: [...b.softDrop],
      hardDrop: [...b.hardDrop],
      rotateCW: [...b.rotateCW],
      rotateCCW: [...b.rotateCCW],
      rotate180: [...b.rotate180],
      hold: [...b.hold],
    };
  }

  updateBindings(p1: KeyBindings, p2?: KeyBindings, gp?: GamepadBindings): void {
    this.p1Keys = this.cloneBindings(p1);
    if (p2) this.p2Keys = this.cloneBindings(p2);
    if (gp) this.gamepadBindings = { ...gp, hold: [...gp.hold] };
  }

  attach(): void {
    if (this.attached) return;
    window.addEventListener('keydown', this.boundKeyDown, { passive: false });
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
    this.attached = true;
  }

  detach(): void {
    if (!this.attached) return;
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    this.attached = false;
    this.clearAll();
  }

  clearAll(): void {
    this.heldCodes.clear();
    this.p1EdgeQueue.clear();
    this.p2EdgeQueue.clear();
    this.prevPadState[0] = this.emptyActionMap();
    this.prevPadState[1] = this.emptyActionMap();
  }

  getConnectedGamepadsCount(): number {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return 0;
    const pads = navigator.getGamepads();
    let count = 0;
    for (let i = 0; i < pads.length; i++) {
      if (pads[i]?.connected) count++;
    }
    return count;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (this.suspended) return;

    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }

    const p1Matches = this.matchActions(e.code, this.p1Keys);
    const p2Matches = this.matchActions(e.code, this.p2Keys);

    if (p1Matches.length > 0 || p2Matches.length > 0) {
      e.preventDefault();
    }

    // Ignore OS keyboard auto-repeat (our 60Hz HandlingController owns DAS/ARR!)
    if (e.repeat || this.heldCodes.has(e.code)) {
      return;
    }

    this.heldCodes.add(e.code);
    for (const act of p1Matches) this.p1EdgeQueue.add(act);
    for (const act of p2Matches) this.p2EdgeQueue.add(act);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.heldCodes.delete(e.code);
  }

  private matchActions(code: string, bindings: KeyBindings): ControlAction[] {
    const out: ControlAction[] = [];
    for (const act of ALL_ACTIONS) {
      if (bindings[act].includes(code)) {
        out.push(act);
      }
    }
    return out;
  }

  private isKeyHeld(action: ControlAction, bindings: KeyBindings): boolean {
    const codes = bindings[action];
    for (let i = 0; i < codes.length; i++) {
      if (this.heldCodes.has(codes[i])) return true;
    }
    return false;
  }

  private pollGamepad(padIndex: number): Record<ControlAction, boolean> {
    const state = this.emptyActionMap();
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return state;
    const pads = navigator.getGamepads();
    // Pick the Nth connected gamepad
    let found: Gamepad | null = null;
    let seen = 0;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p && p.connected) {
        if (seen === padIndex) {
          found = p;
          break;
        }
        seen++;
      }
    }
    if (!found) return state;

    const b = this.gamepadBindings;
    const btn = (idx: number) => Boolean(found!.buttons[idx]?.pressed);
    const ax0 = found.axes[0] ?? 0;
    const ax1 = found.axes[1] ?? 0;

    state.left = btn(b.left) || ax0 < -b.deadzone;
    state.right = btn(b.right) || ax0 > b.deadzone;
    state.softDrop = btn(b.softDrop) || ax1 > b.deadzone;
    state.hardDrop = btn(b.hardDrop) || ax1 < -Math.max(0.65, b.deadzone);
    state.rotateCW = btn(b.rotateCW);
    state.rotateCCW = btn(b.rotateCCW);
    state.rotate180 = btn(b.rotate180);
    state.hold = b.hold.some((idx) => btn(idx));

    return state;
  }

  /**
   * Consume current frame's input snapshot for player 0 or 1.
   * Must be called once per 60Hz tick!
   */
  pollFrameInput(playerIndex: 0 | 1): FrameInput {
    const out = createEmptyInput();
    if (this.suspended) return out;

    const keys = playerIndex === 0 ? this.p1Keys : this.p2Keys;
    const edgeQueue = playerIndex === 0 ? this.p1EdgeQueue : this.p2EdgeQueue;
    const padNow = this.pollGamepad(playerIndex);
    const padPrev = this.prevPadState[playerIndex];

    const padEdge = (act: ControlAction) => padNow[act] && !padPrev[act];

    out.left = this.isKeyHeld('left', keys) || padNow.left;
    out.right = this.isKeyHeld('right', keys) || padNow.right;
    out.softDrop = this.isKeyHeld('softDrop', keys) || padNow.softDrop;

    out.leftPressed = edgeQueue.has('left') || padEdge('left');
    out.rightPressed = edgeQueue.has('right') || padEdge('right');
    out.rotateCW = edgeQueue.has('rotateCW') || padEdge('rotateCW');
    out.rotateCCW = edgeQueue.has('rotateCCW') || padEdge('rotateCCW');
    out.rotate180 = edgeQueue.has('rotate180') || padEdge('rotate180');
    out.hardDrop = edgeQueue.has('hardDrop') || padEdge('hardDrop');
    out.hold = edgeQueue.has('hold') || padEdge('hold');

    edgeQueue.clear();
    this.prevPadState[playerIndex] = padNow;

    return out;
  }
}
