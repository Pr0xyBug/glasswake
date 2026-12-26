import type { InputState } from '../sim/types';

export interface KeyBindings {
  forward: string;
  back: string;
  left: string;
  right: string;
  jump: string;
  surge: string;
  attack: string;
  deflect: string;
  mend: string;
  interact: string;
  inventory: string;
}

export const DEFAULT_BINDINGS: KeyBindings = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  surge: 'ShiftLeft',
  attack: 'KeyJ',
  deflect: 'KeyK',
  mend: 'KeyQ',
  interact: 'KeyE',
  inventory: 'Tab',
};

export type InputMode = 'keyboard' | 'gamepad' | 'touch';

export class InputManager {
  public bindings: KeyBindings = { ...DEFAULT_BINDINGS };
  public mode: InputMode = 'keyboard';
  public cameraSensitivity = 1.0;

  private keysDown = new Set<string>();
  private queued = {
    jump: false,
    surge: false,
    attack: false,
    deflect: false,
    interact: false,
  };
  private touchMove = { x: 0, z: 0 };
  private touchHeld = { jump: false, mend: false };
  private prevGamepadButtons: boolean[] = [];

  public onOrbitDelta?: (dx: number, dy: number) => void;
  public onTogglePause?: () => void;
  public onToggleInventory?: () => void;
  public onAnyInteract?: () => void;

  private draggingCamera = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private touchOrbitId: number | null = null;
  private lastTouchX = 0;
  private lastTouchY = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.loadBindings();
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    canvas.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mouseup', this.handleMouseUp);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('touchstart', this.handleTouchStart, { passive: true });
    canvas.addEventListener('touchmove', this.handleTouchMove, { passive: true });
    canvas.addEventListener('touchend', this.handleTouchEnd, { passive: true });
  }

  private loadBindings(): void {
    try {
      const raw = localStorage.getItem('glasswake_bindings');
      if (raw) {
        this.bindings = { ...DEFAULT_BINDINGS, ...(JSON.parse(raw) as Partial<KeyBindings>) };
      }
    } catch {
      // ignore
    }
  }

  public saveBindings(): void {
    try {
      localStorage.setItem('glasswake_bindings', JSON.stringify(this.bindings));
    } catch {
      // ignore
    }
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.mode = 'keyboard';
    if (this.onAnyInteract) this.onAnyInteract();

    if (e.code === 'Escape') {
      if (this.onTogglePause) this.onTogglePause();
      return;
    }
    if (e.code === this.bindings.inventory || e.code === 'KeyI') {
      e.preventDefault();
      if (this.onToggleInventory) this.onToggleInventory();
      return;
    }

    const firstPress = !this.keysDown.has(e.code);
    this.keysDown.add(e.code);

    if (firstPress) {
      if (e.code === this.bindings.jump) this.queued.jump = true;
      if (e.code === this.bindings.surge || e.code === 'ShiftRight') this.queued.surge = true;
      if (e.code === this.bindings.attack) this.queued.attack = true;
      if (e.code === this.bindings.deflect) this.queued.deflect = true;
      if (e.code === this.bindings.interact) this.queued.interact = true;
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private handleMouseDown = (e: MouseEvent): void => {
    this.mode = 'keyboard';
    if (this.onAnyInteract) this.onAnyInteract();
    if (e.button === 0 && e.altKey) {
      this.draggingCamera = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    } else if (e.button === 0) {
      this.queued.attack = true;
    } else if (e.button === 2) {
      this.queued.deflect = true;
    } else if (e.button === 1) {
      this.draggingCamera = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (document.pointerLockElement === this.canvas) {
      if (this.onOrbitDelta) {
        this.onOrbitDelta(e.movementX * 0.003 * this.cameraSensitivity, e.movementY * 0.0022 * this.cameraSensitivity);
      }
    } else if (this.draggingCamera) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      if (this.onOrbitDelta) {
        this.onOrbitDelta(dx * 0.004 * this.cameraSensitivity, dy * 0.003 * this.cameraSensitivity);
      }
    }
  };

  private handleMouseUp = (): void => {
    this.draggingCamera = false;
  };

  private handleTouchStart = (e: TouchEvent): void => {
    this.mode = 'touch';
    if (this.onAnyInteract) this.onAnyInteract();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.clientX > window.innerWidth * 0.45 && this.touchOrbitId === null) {
        this.touchOrbitId = t.identifier;
        this.lastTouchX = t.clientX;
        this.lastTouchY = t.clientY;
      }
    }
  };

  private handleTouchMove = (e: TouchEvent): void => {
    if (this.touchOrbitId === null || !this.onOrbitDelta) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === this.touchOrbitId) {
        const dx = t.clientX - this.lastTouchX;
        const dy = t.clientY - this.lastTouchY;
        this.lastTouchX = t.clientX;
        this.lastTouchY = t.clientY;
        this.onOrbitDelta(dx * 0.0055 * this.cameraSensitivity, dy * 0.0035 * this.cameraSensitivity);
      }
    }
  };

  private handleTouchEnd = (e: TouchEvent): void => {
    if (this.touchOrbitId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === this.touchOrbitId) {
        this.touchOrbitId = null;
      }
    }
  };

  public setTouchStick(x: number, z: number): void {
    this.mode = 'touch';
    this.touchMove.x = x;
    this.touchMove.z = z;
  }

  public triggerTouchAction(action: 'jump' | 'surge' | 'attack' | 'deflect' | 'interact'): void {
    this.mode = 'touch';
    if (this.onAnyInteract) this.onAnyInteract();
    this.queued[action] = true;
  }

  public setTouchHeld(action: 'jump' | 'mend', held: boolean): void {
    this.mode = 'touch';
    this.touchHeld[action] = held;
  }

  public rumble(intensity = 0.35, durationMs = 90): void {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      const act = (pad as unknown as { vibrationActuator?: { playEffect: (t: string, o: Record<string, number>) => Promise<void> } } | null)?.vibrationActuator;
      if (act && typeof act.playEffect === 'function') {
        void act.playEffect('dual-rumble', { duration: durationMs, strongMagnitude: intensity, weakMagnitude: intensity * 0.7 });
      }
    }
  }

  public poll(cameraYaw: number, dt: number): InputState {
    let moveX = this.touchMove.x;
    let moveZ = this.touchMove.z;

    if (this.keysDown.has(this.bindings.right) || this.keysDown.has('ArrowRight')) moveX += 1;
    if (this.keysDown.has(this.bindings.left) || this.keysDown.has('ArrowLeft')) moveX -= 1;
    if (this.keysDown.has(this.bindings.forward) || this.keysDown.has('ArrowUp')) moveZ += 1;
    if (this.keysDown.has(this.bindings.back) || this.keysDown.has('ArrowDown')) moveZ -= 1;

    let jumpHeld = this.keysDown.has(this.bindings.jump) || this.touchHeld.jump;
    let mendHeld = this.keysDown.has(this.bindings.mend) || this.touchHeld.mend;

    // Gamepad polling
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads[0];
    if (pad) {
      const lx = Math.abs(pad.axes[0] ?? 0) > 0.18 ? pad.axes[0] : 0;
      const ly = Math.abs(pad.axes[1] ?? 0) > 0.18 ? -(pad.axes[1] ?? 0) : 0;
      if (lx !== 0 || ly !== 0) {
        this.mode = 'gamepad';
        moveX += lx;
        moveZ += ly;
      }
      const rx = Math.abs(pad.axes[2] ?? 0) > 0.18 ? pad.axes[2] : 0;
      const ry = Math.abs(pad.axes[3] ?? 0) > 0.18 ? pad.axes[3] : 0;
      if ((rx !== 0 || ry !== 0) && this.onOrbitDelta) {
        this.mode = 'gamepad';
        this.onOrbitDelta(rx * dt * 2.4 * this.cameraSensitivity, ry * dt * 1.6 * this.cameraSensitivity);
      }

      const btn = (i: number) => Boolean(pad.buttons[i]?.pressed);
      const just = (i: number) => btn(i) && !this.prevGamepadButtons[i];

      if (just(0)) this.queued.jump = true; // A
      if (btn(0)) jumpHeld = true;
      if (just(1) || just(7)) this.queued.surge = true; // B / RT
      if (just(2)) this.queued.attack = true; // X
      if (just(4) || just(5)) this.queued.deflect = true; // LB / RB
      if (just(3) || just(6)) this.queued.interact = true; // Y tap or LT to Interact (GW-G03)
      if (btn(3)) mendHeld = true; // Y hold to Mend
      if (just(9) && this.onTogglePause) this.onTogglePause();

      this.prevGamepadButtons = pad.buttons.map((b) => Boolean(b.pressed));
    }

    const out: InputState = {
      moveX: Math.max(-1, Math.min(1, moveX)),
      moveZ: Math.max(-1, Math.min(1, moveZ)),
      cameraYaw,
      jumpHeld,
      jumpPressed: this.queued.jump,
      surgePressed: this.queued.surge,
      attackPressed: this.queued.attack,
      deflectPressed: this.queued.deflect,
      mendHeld,
      interactPressed: this.queued.interact,
    };

    this.queued.jump = false;
    this.queued.surge = false;
    this.queued.attack = false;
    this.queued.deflect = false;
    this.queued.interact = false;

    return out;
  }
}
