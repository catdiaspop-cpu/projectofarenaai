// KRYX SDK — Unified Input Manager (Keyboard + Mobile Virtual Joystick + Touch + Gamepad API)
// Zero heap allocations during poll(). Works seamlessly across phones, tablets, desktops & controllers.

export class InputManager {
  constructor(target = null) {
    this.keys = new Set();
    this._virtualMoveX = 0;
    this._virtualMoveY = 0;
    this._virtualLookX = 0;
    this._virtualLookY = 0;
    this._virtualButtons = { jump: false, sprint: false, action: false };
    this.deadzone = 0.14;
    this.onWake = null;

    // Pre-allocated polled input frame (0 GC!)
    this.state = {
      moveX: 0,
      moveY: 0,
      lookX: 0,
      lookY: 0,
      jump: false,
      sprint: false,
      action: false,
      anyActive: false,
    };

    this._onKeyDown = (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      this.keys.add(e.code);
      if (this.onWake) this.onWake();
    };
    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };
    this._onBlur = () => {
      this.keys.clear();
      this.resetVirtual();
    };

    this._target = null;
    if (target) this.attach(target);
  }

  attach(target = typeof window !== 'undefined' ? window : null) {
    if (!target || typeof target.addEventListener !== 'function') return;
    this.detach();
    this._target = target;
    target.addEventListener('keydown', this._onKeyDown);
    target.addEventListener('keyup', this._onKeyUp);
    target.addEventListener('blur', this._onBlur);
  }

  detach() {
    if (!this._target) return;
    this._target.removeEventListener('keydown', this._onKeyDown);
    this._target.removeEventListener('keyup', this._onKeyUp);
    this._target.removeEventListener('blur', this._onBlur);
    this._target = null;
  }

  setVirtualStick(x, y) {
    this._virtualMoveX = Math.max(-1, Math.min(1, x));
    this._virtualMoveY = Math.max(-1, Math.min(1, y));
    if ((Math.abs(x) > 0.01 || Math.abs(y) > 0.01) && this.onWake) {
      this.onWake();
    }
  }

  addVirtualLook(dx, dy) {
    this._virtualLookX += dx;
    this._virtualLookY += dy;
    if ((Math.abs(dx) > 1e-4 || Math.abs(dy) > 1e-4) && this.onWake) {
      this.onWake();
    }
  }

  setVirtualButton(name, pressed) {
    if (name in this._virtualButtons) {
      this._virtualButtons[name] = Boolean(pressed);
      if (pressed && this.onWake) this.onWake();
    }
  }

  resetVirtual() {
    this._virtualMoveX = 0;
    this._virtualMoveY = 0;
    this._virtualLookX = 0;
    this._virtualLookY = 0;
    this._virtualButtons.jump = false;
    this._virtualButtons.sprint = false;
    this._virtualButtons.action = false;
  }

  /**
   * Poll Keyboard + Mobile Virtual Controls + HTML5 Gamepad into this.state (0 allocations).
   */
  poll() {
    let mx = this._virtualMoveX;
    let my = this._virtualMoveY;
    let lx = this._virtualLookX;
    let ly = this._virtualLookY;
    this._virtualLookX = 0;
    this._virtualLookY = 0;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) my += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) my -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;

    let jump = this._virtualButtons.jump || this.keys.has('Space');
    let sprint = this._virtualButtons.sprint || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    let action = this._virtualButtons.action || this.keys.has('KeyE') || this.keys.has('KeyF');

    // Optional HTML5 Gamepad API support (Xbox / PlayStation / mobile controllers!)
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      if (pads) {
        for (let i = 0; i < pads.length; i++) {
          const gp = pads[i];
          if (!gp || !gp.connected) continue;
          const ax0 = Math.abs(gp.axes[0] || 0) > this.deadzone ? gp.axes[0] : 0;
          const ax1 = Math.abs(gp.axes[1] || 0) > this.deadzone ? -gp.axes[1] : 0;
          const rx0 = Math.abs(gp.axes[2] || 0) > this.deadzone ? gp.axes[2] * 0.045 : 0;
          const ry0 = Math.abs(gp.axes[3] || 0) > this.deadzone ? gp.axes[3] * 0.032 : 0;
          mx += ax0;
          my += ax1;
          lx += rx0;
          ly += ry0;
          if (gp.buttons[0]?.pressed) jump = true;
          if (gp.buttons[2]?.pressed || gp.buttons[1]?.pressed) action = true;
          if (gp.buttons[4]?.pressed || gp.buttons[5]?.pressed || gp.buttons[10]?.pressed) sprint = true;
          break;
        }
      }
    }

    const len = Math.hypot(mx, my);
    if (len > 1.0) {
      mx /= len;
      my /= len;
    }

    this.state.moveX = mx;
    this.state.moveY = my;
    this.state.lookX = lx;
    this.state.lookY = ly;
    this.state.jump = jump;
    this.state.sprint = sprint;
    this.state.action = action;
    this.state.anyActive =
      len > 0.01 || Math.abs(lx) > 1e-4 || Math.abs(ly) > 1e-4 || jump || action;

    return this.state;
  }

  dispose() {
    this.detach();
    this.keys.clear();
    this.resetVirtual();
  }
}
