import type { Action, Settings } from '../core/settings';

export class Input {
  private down = new Set<string>();
  private pressedQ: Action[] = [];
  mouse = { dx: 0, dy: 0, wheel: 0, drag: false };
  enabled = true;
  private padPrev: boolean[] = [];

  constructor(private settings: () => Settings, private el: HTMLElement) {
    window.addEventListener('keydown', this.kd);
    window.addEventListener('keyup', this.ku);
    window.addEventListener('blur', this.blur);
    el.addEventListener('pointerdown', this.pd);
    window.addEventListener('pointerup', this.pu);
    window.addEventListener('pointermove', this.pm);
    el.addEventListener('wheel', this.wh, { passive: true });
  }

  private actionOf(code: string): Action | undefined {
    const k = this.settings().keys;
    const norm = code.replace('ShiftRight', 'ShiftLeft').replace('ControlRight', 'ControlLeft');
    return (Object.keys(k) as Action[]).find((a) => k[a] === norm);
  }

  private kd = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const a = this.actionOf(e.code);
    if (a || e.code === 'Escape') e.preventDefault();
    if (!e.repeat) {
      if (a) this.pressedQ.push(a);
    }
    this.down.add(e.code.replace('ShiftRight', 'ShiftLeft').replace('ControlRight', 'ControlLeft'));
  };
  private ku = (e: KeyboardEvent) => this.down.delete(e.code.replace('ShiftRight', 'ShiftLeft').replace('ControlRight', 'ControlLeft'));
  private blur = () => this.down.clear();
  private pd = () => { this.mouse.drag = true; };
  private pu = () => { this.mouse.drag = false; };
  private pm = (e: PointerEvent) => { if (this.mouse.drag) { this.mouse.dx += e.movementX; this.mouse.dy += e.movementY; } };
  private wh = (e: WheelEvent) => { this.mouse.wheel += Math.sign(e.deltaY); };

  held(a: Action) { return this.down.has(this.settings().keys[a]); }
  key(code: string) { return this.down.has(code); }

  takePressed() { return this.pressedQ.splice(0); }

  gamepad() {
    const pad = navigator.getGamepads?.().find((p) => p);
    if (!pad) return null;
    const dz = (v: number) => (Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88);
    const b = pad.buttons.map((x) => x.pressed);
    const edge = (i: number) => b[i] && !this.padPrev[i];
    const out = {
      roll: dz(pad.axes[0] ?? 0), pitch: dz(pad.axes[1] ?? 0), yaw: dz(pad.axes[2] ?? 0),
      throttle: (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0),
      brake: b[1] ? 1 : 0,
      actions: [edge(0) && 'gear', edge(3) && 'camera', edge(5) && 'flapsDown', edge(4) && 'flapsUp', edge(2) && 'spoiler', edge(9) && 'pause', edge(8) && 'map'].filter(Boolean) as Action[],
    };
    this.padPrev = b;
    return out;
  }

  dispose() {
    window.removeEventListener('keydown', this.kd);
    window.removeEventListener('keyup', this.ku);
    window.removeEventListener('blur', this.blur);
    window.removeEventListener('pointerup', this.pu);
    window.removeEventListener('pointermove', this.pm);
    this.el.removeEventListener('pointerdown', this.pd);
    this.el.removeEventListener('wheel', this.wh);
  }
}
