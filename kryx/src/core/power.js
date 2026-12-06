// KRYX v0.7 — Adaptive Frame Pacing, Dynamic Resolution & Battery/Thermal Governor
// Works without privileged browser APIs; Battery Status and Compute Pressure are
// progressive enhancements when available.

export const POWER_MODES = Object.freeze(['auto', 'performance', 'saver']);
export const THERMAL_STATES = Object.freeze(['nominal', 'fair', 'serious', 'critical']);

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export class AdaptivePowerController {
  constructor(options = {}) {
    this.mode = POWER_MODES.includes(options.mode) ? options.mode : 'auto';
    this.adaptive = options.adaptive !== false;
    this.baseFps = clamp(options.baseFps ?? options.targetFPS ?? 60, 15, 120);
    this.userFpsCap = options.fpsCap > 0 ? clamp(options.fpsCap, 15, 120) : 0;
    this.targetFps = this.baseFps;
    this.frameInterval = 1000 / this.targetFps;

    this.minScale = clamp(options.minScale ?? 0.60, 0.40, 1.0);
    this.maxScale = clamp(options.maxScale ?? 1.0, this.minScale, 1.0);
    this.scale = clamp(options.initialScale ?? 1.0, this.minScale, this.maxScale);
    this.onScaleChange = typeof options.onScaleChange === 'function' ? options.onScaleChange : null;

    this.batteryLevel = 1.0;
    this.charging = true;
    this.thermalState = 'nominal';

    this.frameTimeEma = 1000 / this.targetFps;
    this.cpuTimeEma = 0.0;
    this.gpuTimeEma = -1.0;
    this.sampledFrames = 0;
    this._nextRenderAt = 0;
    this._pressureWindows = 0;
    this._coolWindows = 0;
    this._lowPowerScaleApplied = false;

    this.recomputeTarget();
  }

  get isLowPower() {
    return (!this.charging && this.batteryLevel <= 0.25) ||
      this.thermalState === 'serious' || this.thermalState === 'critical';
  }

  get isFrameLimited() {
    return this.targetFps < 58;
  }

  get scaleCeiling() {
    let ceiling = this.maxScale;
    // With adaptive resolution disabled the caller has requested a fixed
    // render scale; battery/thermal policy still limits FPS but must not
    // silently resize the image. Performance is an explicit FPS override.
    if (this.adaptive && this.mode !== 'performance' && (this.mode === 'saver' || this.isLowPower)) {
      ceiling = Math.min(ceiling, 0.85);
    }
    return Math.max(this.minScale, ceiling);
  }

  setQualityProfile(profile) {
    if (!profile) return;
    this.baseFps = clamp(profile.targetFPS ?? this.baseFps, 15, 120);
    this.minScale = clamp(profile.minDynamicScale ?? this.minScale, 0.40, 1.0);
    this.maxScale = clamp(profile.maxDynamicScale ?? 1.0, this.minScale, 1.0);
    this._setScale(this.scale);
    this.recomputeTarget();
  }

  setMode(mode) {
    const next = mode === 'balanced' ? 'auto' : mode;
    if (!POWER_MODES.includes(next) || next === this.mode) return false;
    this.mode = next;
    this.recomputeTarget();
    // Saver should reduce fill-rate immediately, not after a thermal event.
    if (this.mode === 'saver') this._setScale(Math.min(this.scale, this.scaleCeiling));
    return true;
  }

  setAdaptive(enabled) {
    this.adaptive = Boolean(enabled);
    this._setScale(this.adaptive ? this.scaleCeiling : this.maxScale);
  }

  setTargetFPS(fps) {
    this.userFpsCap = fps > 0 ? clamp(fps, 15, 120) : 0;
    this.recomputeTarget();
    return this.targetFps;
  }

  setBattery({ level = this.batteryLevel, charging = this.charging } = {}) {
    this.batteryLevel = clamp(Number.isFinite(level) ? level : 1, 0, 1);
    this.charging = Boolean(charging);
    this.recomputeTarget();
  }

  setThermalState(state) {
    this.thermalState = THERMAL_STATES.includes(state) ? state : 'nominal';
    this.recomputeTarget();
  }

  recomputeTarget() {
    let fps = this.userFpsCap > 0 ? this.userFpsCap : this.baseFps;

    if (this.mode === 'performance') {
      fps = this.userFpsCap > 0 ? this.userFpsCap : Math.max(this.baseFps, 60);
    } else {
      if (this.mode === 'saver') fps = Math.min(fps, 30);
      if (!this.charging && this.batteryLevel <= 0.20) fps = Math.min(fps, 30);
      else if (!this.charging && this.batteryLevel <= 0.50) fps = Math.min(fps, 45);
      if (this.thermalState === 'serious') fps = Math.min(fps, 30);
      if (this.thermalState === 'critical') fps = Math.min(fps, 24);
    }

    const nextFps = Math.round(clamp(fps, 15, 120));
    const changed = nextFps !== this.targetFps;
    this.targetFps = nextFps;
    this.frameInterval = 1000 / nextFps;

    if (this.isLowPower) {
      this._lowPowerScaleApplied = true;
      if (this.adaptive) this._setScale(Math.min(this.scale, this.scaleCeiling));
    } else {
      this._lowPowerScaleApplied = false;
    }

    if (changed) this.resetSampling();
    return changed;
  }

  resetSampling() {
    this.frameTimeEma = 1000 / this.targetFps;
    this.cpuTimeEma = 0;
    this.gpuTimeEma = -1;
    this.sampledFrames = 0;
    this._pressureWindows = 0;
    this._coolWindows = 0;
    this._nextRenderAt = 0;
  }

  _setScale(next) {
    const clamped = clamp(next, this.minScale, this.scaleCeiling);
    if (Math.abs(clamped - this.scale) < 0.005) return false;
    this.scale = clamped;
    if (this.onScaleChange) this.onScaleChange(clamped);
    return true;
  }

  /**
   * Feed CPU/GPU measurements into a slow, hysteresis-filtered governor.
   * Returns true only when the effective render scale changed.
   */
  update({ cpuMs = 0, gpuMs = -1, frameMs = 1000 / this.targetFps } = {}) {
    const alpha = 0.08;
    this.frameTimeEma += (Math.max(0.1, frameMs) - this.frameTimeEma) * alpha;
    this.cpuTimeEma += (Math.max(0, cpuMs) - this.cpuTimeEma) * alpha;
    if (gpuMs >= 0) {
      this.gpuTimeEma = this.gpuTimeEma < 0 ? gpuMs : this.gpuTimeEma + (gpuMs - this.gpuTimeEma) * alpha;
    }

    if (!this.adaptive || this.mode === 'saver' && this.scale <= this.minScale + 0.001) return false;

    this.sampledFrames++;
    if (this.sampledFrames < 30) return false;
    this.sampledFrames = 0;

    const budget = 1000 / this.targetFps;
    const measured = this.gpuTimeEma >= 0
      ? Math.max(this.gpuTimeEma, this.cpuTimeEma)
      : Math.max(this.frameTimeEma, this.cpuTimeEma);

    // A capped present interval cannot reveal spare GPU headroom: at 60/30 FPS
    // it is always exactly the cap. Use GPU timer data when available; otherwise
    // use CPU headroom to recover scale, while frame/CPU time still detects
    // sustained over-budget pressure and prevents aggressive oscillation.
    const headroom = this.gpuTimeEma >= 0 ? Math.max(this.gpuTimeEma, this.cpuTimeEma) : this.cpuTimeEma;
    const overBudget = measured > budget * 1.10;
    const coolEnough = headroom < budget * 0.45 && this.frameTimeEma < budget * 1.25;

    let changed = false;
    if (overBudget) {
      this._pressureWindows++;
      this._coolWindows = 0;
      if (this._pressureWindows >= 1) {
        changed = this._setScale(this.scale - 0.05);
        this._pressureWindows = 0;
      }
    } else if (coolEnough) {
      this._coolWindows++;
      this._pressureWindows = 0;
      if (this._coolWindows >= 3) {
        changed = this._setScale(this.scale + 0.025);
        this._coolWindows = 0;
      }
    } else {
      this._pressureWindows = 0;
      this._coolWindows = 0;
    }
    return changed;
  }

  shouldRender(nowMs, lastRenderMs) {
    if (!(lastRenderMs > 0)) {
      this._nextRenderAt = nowMs + this.frameInterval;
      return true;
    }

    // Deadline accumulator, not a "time since last frame" threshold. On a
    // 60 Hz display a 45 FPS cap must produce a 33/17/17 ms cadence; a simple
    // elapsed-time threshold would incorrectly collapse to 30 FPS.
    if (nowMs + 0.35 < this._nextRenderAt) return false;
    this._nextRenderAt += this.frameInterval;
    if (this._nextRenderAt < nowMs - this.frameInterval) {
      this._nextRenderAt = nowMs + this.frameInterval;
    }
    return true;
  }

  nextDelay(nowMs, lastRenderMs) {
    if (!(lastRenderMs > 0)) return 0;
    const deadline = this._nextRenderAt > 0
      ? this._nextRenderAt
      : lastRenderMs + this.frameInterval;
    return Math.max(0, deadline - nowMs);
  }

  getMetrics() {
    return {
      mode: this.mode,
      adaptive: this.adaptive,
      targetFps: this.targetFps,
      frameIntervalMs: this.frameInterval,
      renderScale: this.scale,
      minScale: this.minScale,
      maxScale: this.maxScale,
      maxAllowedScale: this.scaleCeiling,
      batteryLevel: this.batteryLevel,
      charging: this.charging,
      thermalState: this.thermalState,
      lowPower: this.isLowPower,
      frameTimeEma: this.frameTimeEma,
      cpuTimeEma: this.cpuTimeEma,
      gpuTimeEma: this.gpuTimeEma,
    };
  }
}

// Short alias for SDK users who prefer the terminology "governor".
export { AdaptivePowerController as PowerGovernor };