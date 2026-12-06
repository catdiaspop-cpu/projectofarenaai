// KRYX v0.7 High-Level Engine Orchestrator
// Event-Time Render Loop: wakes instantly on input/disturbance/player action, converges cleanly,
// and suspends requestAnimationFrame completely in COLD_SLEEP (0% CPU, 0% GPU).
// Includes built-in Playable 3D Pilgrim Character, Unified Input (Keyboard/Touch/Gamepad),
// Zero-Asset Procedural Audio, and Developer Game Loop Hooks.

import { SceneDNA, SpatialFieldArena } from './arena.js';
import { EquilibriumEngine, ENGINE_STATES } from './equilibrium.js';
import { CameraReader, CAMERA_PRESETS } from './camera.js';
import { WorldRadianceCache } from './radiance.js';
import { KryxProfiler } from './profiler.js';
import { KryxPlayer } from './player.js';
import { InputManager } from '../sdk/input.js';
import { ProceduralAudio } from '../sdk/audio.js';
import { KryxRenderer } from '../gpu/renderer.js';
import { AdaptivePowerController, POWER_MODES } from './power.js';

export class KryxEngine {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.scene = new SceneDNA(options.scene);
    this.camera = new CameraReader(options.camera || CAMERA_PRESETS[0]);
    this.equilibrium = new EquilibriumEngine(this.scene);
    this.radiance = new WorldRadianceCache(this.scene);
    this.profiler = new KryxProfiler();

    const lowPowerDevice = typeof navigator !== 'undefined' && (
      (Number.isFinite(navigator.deviceMemory) && navigator.deviceMemory <= 4) ||
      (Number.isFinite(navigator.hardwareConcurrency) && navigator.hardwareConcurrency <= 4)
    );
    const coarseMobile = typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches &&
      (typeof screen === 'undefined' || Math.min(screen.width || 800, screen.height || 600) < 820);
    const autoQuality = (lowPowerDevice || coarseMobile) ? 'eco' : 'balanced';
    const initialQuality = options.quality ?? autoQuality;
    const powerMode = options.powerMode ?? (options.powerSaver === true ? 'saver' : 'auto');

    this.power = new AdaptivePowerController({
      mode: POWER_MODES.includes(powerMode) ? powerMode : 'auto',
      adaptive: options.adaptiveResolution !== false,
      fpsCap: options.targetFPS ?? options.fps ?? 0,
    });
    const powerPreference = options.powerPreference ?? (
      this.power.mode === 'performance' ? 'high-performance' :
      this.power.mode === 'saver' ? 'low-power' : undefined
    );
    this.renderer = new KryxRenderer(canvas, {
      quality: initialQuality,
      powerPreference,
      antialias: options.antialias,
      failIfMajorPerformanceCaveat: options.failIfMajorPerformanceCaveat,
      onContextLost: () => {
        this._cancelScheduledFrame();
        if (this.onStateChange) this.onStateChange('CONTEXT_LOST', this.profiler);
      },
      onContextRestored: () => {
        if (this._disposed) return;
        // Fresh GPU textures are empty even when the CPU cache epochs match.
        this.radiance.invalidate();
        this.renderer.rebuild();
        this.resize();
        this.wake();
      },
    });
    this.power.setQualityProfile(this.renderer.qualityPreset);
    this.power.onScaleChange = (scale) => {
      if (this.renderer.setDynamicScale(scale)) {
        this.resize();
        this.equilibrium.invalidateConvergence();
        this.wake();
      }
    };
    this.renderer.setDynamicScale(this.power.scale);

    // v0.5 Playable Character + Unified Input + Zero-Asset Audio
    this.audio = new ProceduralAudio();
    this.player = new KryxPlayer({
      ...(options.player || {}),
      onFootstep: (_pos, inWater, speedNorm) => this.audio.playFootstep(inWater, 0.55 + speedNorm * 0.65),
      onJump: (_pos, inWater) => this.audio.playJump(inWater),
      onPulse: () => this.audio.playStaffPulse(),
    });
    this.playerMode = Boolean(options.playerMode);
    this.player.setEnabled(this.playerMode, true);

    this.input = new InputManager();
    this.input.onWake = () => this.wake();
    if (options.attachInput !== false && typeof window !== 'undefined') {
      this.input.attach(window);
    }

    this.onTelemetry = options.onTelemetry || null;
    this.onStateChange = options.onStateChange || null;
    this.onPlayerModeChange = options.onPlayerModeChange || null;

    this._running = false;
    this._disposed = false;
    this._rafId = null;
    this._timerId = null;
    this._lastFrameMs = 0;
    this._lastPresentMs = 0;
    this._battery = null;
    this._pressureObserver = null;
    this._batteryListeners = null;
    this._lastTelemetryMs = 0;
    this._lastEmittedState = null;
    this._keys = new Set();
    this._pickScratch = new Float32Array(3);
    this._updateHooks = [];

    this.setQuality(initialQuality);
    this.resize();
    if (this.playerMode) {
      this._snapCameraToPlayer(true);
    }
    this._boundTick = this._tick.bind(this);
    this._initPowerObservers();
  }

  _initPowerObservers() {
    if (typeof navigator !== 'undefined' && typeof navigator.getBattery === 'function') {
      navigator.getBattery().then((battery) => {
        if (this._disposed) return;
        this._battery = battery;
        const update = () => this.power.setBattery({ level: battery.level, charging: battery.charging });
        this._batteryListeners = {
          update,
          target: battery,
        };
        battery.addEventListener?.('levelchange', update);
        battery.addEventListener?.('chargingchange', update);
        update();
      }).catch(() => {});
    }

    if (typeof globalThis !== 'undefined' && typeof globalThis.PressureObserver === 'function') {
      try {
        this._pressureObserver = new globalThis.PressureObserver((records) => {
          if (this._disposed) return;
          const last = records[records.length - 1];
          if (last?.state) this.power.setThermalState(last.state);
        }, { sampleRate: 1 });
        const observed = this._pressureObserver.observe('cpu');
        observed?.catch?.(() => {});
      } catch {
        this._pressureObserver = null;
      }
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this._visibilityHandler = () => {
        if (document.hidden) {
          this._cancelScheduledFrame();
          this.input.resetVirtual();
        } else if (this._running) {
          this._lastFrameMs = performance.now();
          this._lastPresentMs = 0;
          this.power.resetSampling();
          this.wake();
        }
      };
      document.addEventListener('visibilitychange', this._visibilityHandler, false);
    }
  }

  _snapCameraToPlayer(instant = false) {
    const p = this.player.position;
    this.camera.autoOrbit = false;
    this.camera.goalTarget[0] = p[0];
    this.camera.goalTarget[1] = p[1] + 1.38;
    this.camera.goalTarget[2] = p[2];
    this.camera.goalYaw = 0.0;
    this.camera.goalPitch = 0.28;
    this.camera.goalDistance = 5.4;
    if (instant) {
      this.camera.target.set(this.camera.goalTarget);
      this.camera.yaw = this.camera.goalYaw;
      this.camera.pitch = this.camera.goalPitch;
      this.camera.distance = this.camera.goalDistance;
      this.camera.updateMatrices(this.renderer.renderW, this.renderer.renderH, true);
    } else {
      this.camera.isMoving = true;
    }
  }

  start() {
    if (this._running || this._disposed) return;
    this._running = true;
    this._lastPresentMs = 0;
    this.wake();
  }

  stop() {
    this._running = false;
    this._cancelScheduledFrame();
  }

  _cancelScheduledFrame() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this._timerId !== null) {
      clearTimeout(this._timerId);
      this._timerId = null;
    }
  }

  get isFrameScheduled() {
    return this._rafId !== null || this._timerId !== null;
  }

  /**
   * Wake the Event-Time loop from COLD_SLEEP immediately (0ms latency).
   */
  wake() {
    if (!this._running || this.isFrameScheduled) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    this._lastFrameMs = performance.now();
    this._rafId = requestAnimationFrame(this._boundTick);
  }

  /**
   * Public Game SDK Hook: Register a per-frame callback `(dt, inputState, engine) => void`.
   */
  addUpdateHook(fn) {
    this._updateHooks.push(fn);
    return () => {
      const idx = this._updateHooks.indexOf(fn);
      if (idx >= 0) this._updateHooks.splice(idx, 1);
    };
  }

  resize() {
    const rect = typeof this.canvas.getBoundingClientRect === 'function'
      ? this.canvas.getBoundingClientRect()
      : null;
    const w = Math.max(1, Math.round(rect?.width || this.canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 800)));
    const h = Math.max(1, Math.round(rect?.height || this.canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 600)));
    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const changed = this.renderer.resize(w, h, dpr);
    if (changed) {
      this.camera.updateMatrices(this.renderer.renderW, this.renderer.renderH, true);
      this.equilibrium.invalidateConvergence();
      this.wake();
    }
    return changed;
  }

  setQuality(level) {
    this.renderer.setQuality(level);
    this.equilibrium.maxConvergenceFrames = this.renderer.qualityPreset.maxConvergence;
    this.radiance.rowsPerFrame = this.renderer.qualityPreset.bakeRowsPerFrame;
    this.power.setQualityProfile(this.renderer.qualityPreset);
    this.resize();
    this.equilibrium.invalidateConvergence();
    this.wake();
  }

  setPowerMode(mode) {
    if (!this.power.setMode(mode)) return false;
    this.wake();
    return true;
  }

  setAdaptiveResolution(enabled) {
    this.power.setAdaptive(enabled);
    if (this.renderer.setDynamicScale(this.power.scale)) this.resize();
    this.equilibrium.invalidateConvergence();
    this.wake();
  }

  setTargetFPS(fps) {
    const actual = this.power.setTargetFPS(fps);
    this.wake();
    return actual;
  }

  getPowerState() {
    return {
      ...this.power.getMetrics(),
      effectiveRenderScale: this.renderer.getEffectiveRenderScale(),
      renderWidth: this.renderer.renderW,
      renderHeight: this.renderer.renderH,
      textureCache: this.renderer.textureCache.getStats(),
      materialCache: this.renderer.materialCache.getStats(),
    };
  }

  /**
   * Toggle between Playable 3rd-Person Character Mode and Free Showcase Camera Mode.
   */
  setPlayerMode(enabled) {
    const next = Boolean(enabled);
    if (this.playerMode === next) return;
    this.playerMode = next;
    this.player.setEnabled(next, false);
    if (next) {
      this._snapCameraToPlayer(false);
    } else {
      this.camera.applyPreset('vista', false);
    }
    this.renderer.shadowDirty = true;
    this.equilibrium.invalidateConvergence();
    if (this.onPlayerModeChange) this.onPlayerModeChange(next);
    this.wake();
  }

  togglePlayerMode() {
    this.setPlayerMode(!this.playerMode);
    return this.playerMode;
  }

  triggerPlayerPulse() {
    if (!this.playerMode) this.setPlayerMode(true);
    this.player.triggerPulse(this.equilibrium);
    this.wake();
    return true;
  }

  setVirtualStick(x, y) {
    this.input.setVirtualStick(x, y);
  }

  addVirtualLook(dx, dy) {
    this.camera.orbit(dx, dy);
    this.wake();
  }

  setVirtualButton(name, pressed) {
    this.input.setVirtualButton(name, pressed);
  }

  /**
   * Public Library API: Load a declarative KryxWorld (custom meshes, instanced props, lighting).
   */
  loadWorld(world) {
    const desc = world && typeof world.compile === 'function' ? world.compile() : world;
    this.renderer.loadCustomWorld(desc);
    if (desc && desc.sun) {
      this.scene.setSun(desc.sun.elevationDeg, desc.sun.azimuthDeg);
    }
    if (desc && desc.atmosphere) {
      this.scene.setAtmosphere(desc.atmosphere);
    }
    this.equilibrium.invalidateConvergence();
    this.wake();
  }

  setVizMode(modeId) {
    if (!this.renderer.setVizMode(modeId)) return;
    this.camera.hasValidHistory = false;
    this.equilibrium.invalidateConvergence();
    this.wake();
  }

  setReprojection(enabled) {
    this.renderer.reprojectionEnabled = Boolean(enabled);
    this.equilibrium.invalidateConvergence();
    this.wake();
  }

  setSun(elevationDeg, azimuthDeg) {
    if (this.scene.setSun(elevationDeg, azimuthDeg)) {
      this.renderer.markEnvironmentDirty();
      this.equilibrium.invalidateConvergence();
      this.wake();
    }
  }

  setAtmosphere(params) {
    if (this.scene.setAtmosphere(params)) {
      this.renderer.markEnvironmentDirty();
      this.equilibrium.invalidateConvergence();
      this.wake();
    }
  }

  setWater(params) {
    if (this.scene.setWater(params)) {
      this.equilibrium.invalidateConvergence();
      this.wake();
    }
  }

  setRingSpin(speed) {
    if (this.scene.setRingSpin(speed)) {
      this.equilibrium.invalidateConvergence();
      this.wake();
    }
  }

  setRain(enabled) {
    this.equilibrium.rainEnabled = Boolean(enabled);
    this.equilibrium.invalidateConvergence();
    this.wake();
  }

  setAutoOrbit(enabled) {
    if (enabled && this.playerMode) this.setPlayerMode(false);
    this.camera.autoOrbit = Boolean(enabled);
    if (enabled) this.wake();
  }

  applyCameraPreset(id) {
    if (this.playerMode) this.setPlayerMode(false);
    if (this.camera.applyPreset(id, false)) {
      this.equilibrium.invalidateConvergence();
      this.wake();
    }
  }

  dropStoneAtScreen(normX, normY, strength = 1.0) {
    if (this.camera.pickWaterPlane(normX, normY, 0.0, this._pickScratch)) {
      this.equilibrium.dropStone(this._pickScratch[0], this._pickScratch[2], strength);
      this.audio.playFootstep(true, strength);
      this.wake();
      return { x: this._pickScratch[0], z: this._pickScratch[2] };
    }
    return null;
  }

  dropStoneAtWorld(x, z, strength = 1.0) {
    this.equilibrium.dropStone(x, z, strength);
    this.wake();
  }

  spawnWave(x, z, strength = 0.24) {
    this.dropStoneAtWorld(x, z, strength);
  }

  restoreCalmEquilibrium() {
    this.camera.autoOrbit = false;
    this.equilibrium.restoreEquilibrium();
    this.wake();
  }

  setKeyState(code, pressed) {
    if (pressed) {
      this._keys.add(code);
      this.input.keys.add(code);
      this.wake();
    } else {
      this._keys.delete(code);
      this.input.keys.delete(code);
    }
  }

  _processFreeCameraKeyboard(dt) {
    if (this._keys.size === 0) return;
    const speed = 5.5 * dt;
    let fwd = 0, right = 0, up = 0;
    if (this._keys.has('KeyW') || this._keys.has('ArrowUp')) fwd += speed;
    if (this._keys.has('KeyS') || this._keys.has('ArrowDown')) fwd -= speed;
    if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) right += speed;
    if (this._keys.has('KeyA') || this._keys.has('ArrowLeft')) right -= speed;
    if (this._keys.has('KeyE')) up += speed * 0.7;
    if (this._keys.has('KeyQ')) up -= speed * 0.7;
    if (fwd !== 0 || right !== 0 || up !== 0) {
      this.camera.nudgeLocal(fwd, right, up);
    }
  }

  _scheduleNextFrame(nowMs) {
    if (!this._running || this.isFrameScheduled) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    // At low FPS, avoid waking the main thread on every 60/120 Hz vsync.
    // A timer wakes just before the next deadline; rAF then presents in sync.
    if (this.power.targetFps <= 30 && typeof setTimeout === 'function') {
      const delay = this.power.nextDelay(performance.now(), this._lastPresentMs);
      this._timerId = setTimeout(() => {
        this._timerId = null;
        if (!this._running || this._rafId !== null) return;
        this._rafId = requestAnimationFrame(this._boundTick);
      }, Math.max(0, delay - 8));
    } else {
      this._rafId = requestAnimationFrame(this._boundTick);
    }
  }

  _tick(nowMs) {
    this._rafId = null;
    if (!this._running) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    // Sustained FPS cap: no simulation/GPU submission on skipped vsyncs.
    if (!this.power.shouldRender(nowMs, this._lastPresentMs)) {
      this._scheduleNextFrame(nowMs);
      return;
    }

    const cpuStart = performance.now();
    const elapsedMs = this._lastPresentMs > 0
      ? Math.max(0.1, nowMs - this._lastPresentMs)
      : 1000 / this.power.targetFps;
    this._lastPresentMs = nowMs;
    this._lastFrameMs = nowMs;
    const dt = Math.min(0.05, Math.max(0.001, elapsedMs * 0.001));

    const inputState = this.input.poll();
    let playerActive = false;

    if (this.playerMode) {
      playerActive =
        this.player.step(dt, inputState, this.camera, this.renderer.sanctuaryCollider, this.equilibrium) ||
        inputState.anyActive;
      this.camera.step(dt, this.renderer.renderW, this.renderer.renderH);
    } else {
      this._processFreeCameraKeyboard(dt);
      this.camera.step(dt, this.renderer.renderW, this.renderer.renderH);
    }

    // Run registered game/developer update hooks
    for (let i = 0; i < this._updateHooks.length; i++) {
      this._updateHooks[i](dt, inputState, this);
    }

    const dynamicSpinning = this.renderer.dynamicInstanceCount > 0;
    const invariantBusy =
      this.radiance.isDirty ||
      this.renderer.shadowDirty ||
      this.renderer.envDirty ||
      playerActive ||
      dynamicSpinning;

    const state = this.equilibrium.step(
      dt,
      this.camera,
      this.renderer.renderW,
      this.renderer.renderH,
      invariantBusy
    );

    const drawCalls = this.renderer.render({
      sceneDNA: this.scene,
      camera: this.camera,
      equilibrium: this.equilibrium,
      radianceCache: this.radiance,
      player: this.player,
    });

    const cpuMs = performance.now() - cpuStart;
    const powerScaleChanged = this.power.update({
      cpuMs,
      gpuMs: this.renderer.lastGpuMs,
      frameMs: elapsedMs,
    });

    this.profiler.recordFrame({
      nowMs,
      cpuMs,
      gpuMs: state === ENGINE_STATES.COLD_SLEEP ? 0.0 : this.renderer.lastGpuMs,
      drawCalls,
      state,
      scissorCoverage: this.equilibrium.scissorCoverage,
      reprojectionActive: false,
      cacheHitRatio: this.radiance.cacheHitRatio,
      convergenceFrame: this.equilibrium.convergenceFrame,
      maxConvergenceFrames: this.equilibrium.maxConvergenceFrames,
      activeWaves: this.equilibrium.activeWaves,
      totalEnergy: this.equilibrium.totalEnergy,
      sceneDnaBytes: this.scene.byteLength,
      vramBytes: this.renderer.vramBytes,
      targetFps: this.power.targetFps,
      renderScale: this.renderer.getEffectiveRenderScale(),
      powerMode: this.power.mode,
      batteryLevel: this.power.batteryLevel,
      thermalState: this.power.thermalState,
    });

    const stateChanged = state !== this._lastEmittedState;
    if (stateChanged) {
      this._lastEmittedState = state;
      if (this.onStateChange) this.onStateChange(state, this.profiler);
    }

    if (this.onTelemetry && (stateChanged || nowMs - this._lastTelemetryMs >= 110)) {
      this._lastTelemetryMs = nowMs;
      this.onTelemetry(this.profiler);
    }

    const stillBusy =
      this.radiance.isDirty ||
      this.renderer.shadowDirty ||
      this.renderer.envDirty ||
      playerActive ||
      dynamicSpinning ||
      powerScaleChanged;

    if (state === ENGINE_STATES.COLD_SLEEP && !stillBusy && this._keys.size === 0) {
      this.profiler.drawCallsPerSec = 0;
      this.profiler.drawCallsThisFrame = 0;
      this.profiler.fps = 0;
      if (this.onTelemetry) this.onTelemetry(this.profiler);
      return;
    }

    this._scheduleNextFrame(nowMs);
  }

  /**
   * Run an automated in-browser live stress, cache-invariance, memory & cold-sleep benchmark
   * directly on the user's real GPU.
   */
  async runLiveBenchmark(onProgress = null) {
    const savedPlayerMode = this.playerMode;
    const savedAutoOrbit = this.camera.autoOrbit;
    const savedRain = this.equilibrium.rainEnabled;
    const savedRingSpin = this.scene.ringSpinSpeed;
    const savedViz = this.renderer.vizMode;
    const savedDynamicCount = this.renderer.dynamicInstanceCount;

    const waitFrames = (count, onFrame) => new Promise((resolve) => {
      let n = 0;
      const step = () => {
        if (onFrame) onFrame(n);
        n++;
        if (n >= count) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

    if (this.playerMode) this.setPlayerMode(false);
    this.renderer.dynamicInstanceCount = 0;
    this.setVizMode(0);
    this.setRain(false);
    this.setRingSpin(0.0);
    this.applyCameraPreset('vista');

    if (onProgress) onProgress('Phase 1/4: Camera Flight & Radiance Cache Invariance...');
    const bakesBefore = this.radiance.totalRowBakes;
    this.setAutoOrbit(true);
    const p1Start = performance.now();
    let p1CpuSum = 0;
    let p1FpsSum = 0;
    let p1Samples = 0;
    await waitFrames(45, () => {
      this.camera.orbit(0.025, 0.0);
      this.wake();
      p1CpuSum += this.profiler.cpuMs;
      p1FpsSum += this.profiler.fps;
      p1Samples++;
    });
    const p1Elapsed = performance.now() - p1Start;
    const p1Fps = p1Samples > 0 ? p1FpsSum / p1Samples : (45 * 1000) / Math.max(p1Elapsed, 1);
    const p1CacheRebuilds = this.radiance.totalRowBakes - bakesBefore;
    this.setAutoOrbit(false);

    if (onProgress) onProgress('Phase 2/4: Causal Wave-Vortex Stress & GPU Scissor...');
    this.camera.applyPreset('vista', true);
    this.equilibrium.convergenceFrame = this.equilibrium.maxConvergenceFrames;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      this.dropStoneAtWorld(Math.cos(a) * 4.8, Math.sin(a) * 4.8, 1.15);
    }
    const p2Start = performance.now();
    let p2ScissorSum = 0;
    let p2FpsSum = 0;
    let p2Samples = 0;
    await waitFrames(36, () => {
      p2ScissorSum += this.equilibrium.scissorCoverage;
      p2FpsSum += this.profiler.fps;
      p2Samples++;
    });
    const p2Elapsed = performance.now() - p2Start;
    const p2Fps = p2Samples > 0 ? p2FpsSum / p2Samples : (36 * 1000) / Math.max(p2Elapsed, 1);
    const p2AvgScissorPct = (p2ScissorSum / 36) * 100;
    const p2Reflections = this.equilibrium.totalReflections;

    if (onProgress) onProgress('Phase 3/4: SoA Spatial Logic Arena (20,000 Entities)...');
    const arena = new SpatialFieldArena(20000);
    for (let i = 0; i < 20000; i++) {
      arena.spawn(((i % 100) - 50) * 0.5, 0, ((i / 100) - 100) * 0.5, 0, 0, 0, 2.2);
    }
    const woken = arena.applyImpulse(0, 0, 0, 12.0, 4.5);
    const p3Start = performance.now();
    for (let s = 0; s < 100; s++) arena.step(1 / 60);
    const p3TotalMs = performance.now() - p3Start;

    if (onProgress) onProgress('Phase 4/4: Cold Equilibrium Convergence & 0% Idle Proof...');
    this.camera.applyPreset('vista', true);
    this.camera.isMoving = false;
    this.restoreCalmEquilibrium();

    await new Promise((resolve) => {
      let waited = 0;
      let settledFrames = 0;
      const poll = () => {
        waited++;
        const sleeping =
          this.equilibrium.state === ENGINE_STATES.COLD_SLEEP &&
          !this.radiance.isDirty &&
          !this.renderer.shadowDirty &&
          !this.renderer.envDirty &&
          !this.isFrameScheduled;
        if (sleeping) {
          settledFrames++;
          if (settledFrames >= 3) {
            resolve();
            return;
          }
        } else {
          settledFrames = 0;
        }
        if (waited >= 45) {
          resolve();
          return;
        }
        requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    });

    const idleState = this.equilibrium.state;
    const idleDraws = this.profiler.drawCallsThisFrame;
    const rafHalted = this._rafId === null;

    this.renderer.dynamicInstanceCount = savedDynamicCount;
    this.setVizMode(savedViz);
    this.setRain(savedRain);
    this.setRingSpin(savedRingSpin);
    this.setAutoOrbit(savedAutoOrbit);
    if (savedPlayerMode) this.setPlayerMode(true);

    return {
      gpu: this.renderer.gpuRendererName,
      resolution: `${this.renderer.renderW}×${this.renderer.renderH}`,
      renderPasses: this.renderer.renderPassCount,
      sceneDnaBytes: this.scene.byteLength,
      fieldTriangles: this.renderer.fieldStats?.totalTriangles ?? 0,
      fieldCompileMs: this.renderer.fieldStats?.compileMs ?? 0,
      vramMB: +(this.renderer.vramBytes / (1024 * 1024)).toFixed(2),
      jsHeapMB: this.profiler.jsHeapMB >= 0 ? +this.profiler.jsHeapMB.toFixed(1) : null,
      flightFps: +p1Fps.toFixed(1),
      flightCpuMs: +(p1CpuSum / Math.max(p1Samples, 1)).toFixed(2),
      flightGpuMs: this.profiler.gpuMs >= 0 ? +this.profiler.gpuMs.toFixed(2) : null,
      cacheRebuildsDuringFlight: p1CacheRebuilds,
      waveStressFps: +p2Fps.toFixed(1),
      waveAvgScissorPct: +p2AvgScissorPct.toFixed(1),
      waveReflectionsSpawned: p2Reflections,
      logicEntities: 20000,
      logicWoken: woken,
      logicStepUs: +((p3TotalMs / 100) * 1000).toFixed(1),
      logicArenaKB: +(arena.byteLength / 1024).toFixed(0),
      coldSleepVerified: idleState === ENGINE_STATES.COLD_SLEEP && idleDraws === 0 && rafHalted,
      idleDrawCalls: idleDraws,
      powerMode: this.power.mode,
      targetFps: this.power.targetFps,
      adaptiveRenderScale: this.renderer.getEffectiveRenderScale(),
      batteryLevel: this.power.batteryLevel,
      thermalState: this.power.thermalState,
      textureCacheEntries: this.renderer.textureCache.size,
      materialCacheEntries: this.renderer.materialCache.size,
    };
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.stop();
    this._updateHooks.length = 0;
    this.input.dispose();
    this.audio.dispose();

    if (this._pressureObserver) {
      try { this._pressureObserver.disconnect(); } catch {}
      this._pressureObserver = null;
    }
    if (this._battery && this._batteryListeners) {
      const { target, update } = this._batteryListeners;
      target.removeEventListener?.('levelchange', update);
      target.removeEventListener?.('chargingchange', update);
      this._batteryListeners = null;
      this._battery = null;
    }
    if (this._visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._visibilityHandler, false);
      this._visibilityHandler = null;
    }
    this.power.onScaleChange = null;
    this.renderer.dispose();
  }
}
