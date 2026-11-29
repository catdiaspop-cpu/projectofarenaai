// KRYX v0.5 High-Level Engine Orchestrator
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

export class KryxEngine {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.scene = new SceneDNA(options.scene);
    this.camera = new CameraReader(options.camera || CAMERA_PRESETS[0]);
    this.equilibrium = new EquilibriumEngine(this.scene);
    this.radiance = new WorldRadianceCache(this.scene);
    this.profiler = new KryxProfiler();
    this.renderer = new KryxRenderer(canvas, { quality: options.quality ?? 1 });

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
    this._rafId = null;
    this._lastFrameMs = 0;
    this._lastTelemetryMs = 0;
    this._lastEmittedState = null;
    this._keys = new Set();
    this._pickScratch = new Float32Array(3);
    this._updateHooks = [];

    this.setQuality(options.quality ?? 1);
    this.resize();
    if (this.playerMode) {
      this._snapCameraToPlayer(true);
    }
    this._boundTick = this._tick.bind(this);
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
    if (this._running) return;
    this._running = true;
    this.wake();
  }

  stop() {
    this._running = false;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  /**
   * Wake the Event-Time loop from COLD_SLEEP immediately (0ms latency).
   */
  wake() {
    if (!this._running) return;
    if (this._rafId === null) {
      this._lastFrameMs = performance.now();
      this._rafId = requestAnimationFrame(this._boundTick);
    }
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
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width || this.canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 800)));
    const h = Math.max(1, Math.round(rect.height || this.canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 600)));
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
    this.resize();
    this.equilibrium.invalidateConvergence();
    this.wake();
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

  _tick(nowMs) {
    this._rafId = null;
    if (!this._running) return;

    const cpuStart = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this._lastFrameMs) * 0.001));
    this._lastFrameMs = nowMs;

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
      dynamicSpinning;

    if (state === ENGINE_STATES.COLD_SLEEP && !stillBusy && this._keys.size === 0) {
      this.profiler.drawCallsPerSec = 0;
      this.profiler.drawCallsThisFrame = 0;
      this.profiler.fps = 0;
      if (this.onTelemetry) this.onTelemetry(this.profiler);
      return;
    }

    this._rafId = requestAnimationFrame(this._boundTick);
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
    let p1Samples = 0;
    await waitFrames(45, () => {
      this.camera.orbit(0.025, 0.0);
      this.wake();
      p1CpuSum += this.profiler.cpuMs;
      p1Samples++;
    });
    const p1Elapsed = performance.now() - p1Start;
    const p1Fps = (45 * 1000) / Math.max(p1Elapsed, 1);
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
    await waitFrames(36, () => {
      p2ScissorSum += this.equilibrium.scissorCoverage;
    });
    const p2Elapsed = performance.now() - p2Start;
    const p2Fps = (36 * 1000) / Math.max(p2Elapsed, 1);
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
          this._rafId === null;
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
    };
  }

  dispose() {
    this.stop();
    this.input.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }
}
