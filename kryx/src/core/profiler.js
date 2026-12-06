// KRYX Live Telemetry & Performance Profiler
// Zero-allocation rolling ring buffers for accurate CPU, GPU, memory, and cold-sleep metrics.

import { ENGINE_STATES } from './equilibrium.js';

const WINDOW_SIZE = 60;

export class KryxProfiler {
  constructor() {
    this.frameTimes = new Float32Array(WINDOW_SIZE);
    this.cpuTimes = new Float32Array(WINDOW_SIZE);
    this.gpuTimes = new Float32Array(WINDOW_SIZE);
    this.cursor = 0;
    this.samples = 0;

    // Instant & smoothed metrics (updated without creating new objects!)
    this.fps = 60;
    this.frameMs = 16.6;
    this.cpuMs = 0.0;
    this.gpuMs = -1; // -1 if hardware timer query unavailable
    this.drawCallsThisFrame = 0;
    this.drawCallsPerSec = 0;
    this._drawCallAccum = 0;
    this._drawWindowStart = 0;

    this.raysSavedPct = 0;
    this.cacheHitPct = 100;
    this.scissorCoveragePct = 100;
    this.state = ENGINE_STATES.CONVERGING;
    this.convergenceProgress = 0;
    this.activeWaves = 0;
    this.totalEnergy = 0;

    this.sceneDnaBytes = 0;
    this.vramBytes = 0;
    this.jsHeapMB = -1;

    // v0.7 adaptive power telemetry
    this.targetFps = 60;
    this.renderScale = 1.0;
    this.powerMode = 'auto';
    this.batteryLevel = 1.0;
    this.thermalState = 'nominal';

    this.sleepDurationSec = 0;
    this.activeDurationSec = 0;
    this._lastTimestamp = 0;
  }

  recordFrame({
    nowMs,
    cpuMs,
    gpuMs,
    drawCalls,
    state,
    scissorCoverage,
    reprojectionActive,
    cacheHitRatio,
    convergenceFrame,
    maxConvergenceFrames,
    activeWaves,
    totalEnergy,
    sceneDnaBytes,
    vramBytes,
    targetFps = 60,
    renderScale = 1.0,
    powerMode = 'auto',
    batteryLevel = 1.0,
    thermalState = 'nominal',
  }) {
    const dtMs = this._lastTimestamp > 0 ? Math.max(0.1, nowMs - this._lastTimestamp) : 16.67;
    this._lastTimestamp = nowMs;

    const dtSec = Math.min(dtMs * 0.001, 0.25);
    if (state === ENGINE_STATES.COLD_SLEEP) {
      this.sleepDurationSec += dtSec;
    } else {
      this.activeDurationSec += dtSec;
    }

    const idx = this.cursor;
    this.frameTimes[idx] = dtMs;
    this.cpuTimes[idx] = cpuMs;
    if (gpuMs >= 0) this.gpuTimes[idx] = gpuMs;
    this.cursor = (idx + 1) % WINDOW_SIZE;
    if (this.samples < WINDOW_SIZE) this.samples++;

    // Draw calls per second over a 500ms window
    this._drawCallAccum += drawCalls;
    if (this._drawWindowStart === 0) this._drawWindowStart = nowMs;
    const elapsed = nowMs - this._drawWindowStart;
    if (elapsed >= 450) {
      this.drawCallsPerSec = Math.round((this._drawCallAccum * 1000) / elapsed);
      this._drawCallAccum = 0;
      this._drawWindowStart = nowMs;
    }

    // Compute rolling averages
    let sumFrame = 0;
    let sumCpu = 0;
    let sumGpu = 0;
    let gpuSamples = 0;
    const n = this.samples;
    for (let i = 0; i < n; i++) {
      sumFrame += this.frameTimes[i];
      sumCpu += this.cpuTimes[i];
      if (this.gpuTimes[i] > 0) {
        sumGpu += this.gpuTimes[i];
        gpuSamples++;
      }
    }

    this.frameMs = sumFrame / n;
    this.fps = state === ENGINE_STATES.COLD_SLEEP ? 0 : Math.min(240, 1000 / Math.max(this.frameMs, 0.5));
    this.cpuMs = sumCpu / n;
    this.gpuMs = gpuSamples > 0 ? sumGpu / gpuSamples : -1;
    this.drawCallsThisFrame = drawCalls;

    // Effective rays saved relative to a naive full-screen 60fps raymarcher
    if (state === ENGINE_STATES.COLD_SLEEP) {
      this.raysSavedPct = 100.0;
    } else if (state === ENGINE_STATES.ACTIVE_SCISSOR) {
      this.raysSavedPct = (1.0 - scissorCoverage) * 100.0;
    } else if (state === ENGINE_STATES.ACTIVE_MOTION && reprojectionActive) {
      // Sparse 2x2 Camera-Reader traces 25% + ~6% disoccluded edges ≈ 69% rays saved
      this.raysSavedPct = 69.0;
    } else {
      this.raysSavedPct = 0.0;
    }

    this.cacheHitPct = cacheHitRatio * 100.0;
    this.scissorCoveragePct = scissorCoverage * 100.0;
    this.state = state;
    this.convergenceProgress = maxConvergenceFrames > 0
      ? Math.min(1.0, convergenceFrame / maxConvergenceFrames)
      : 1.0;
    this.activeWaves = activeWaves;
    this.totalEnergy = totalEnergy;
    this.sceneDnaBytes = sceneDnaBytes;
    this.vramBytes = vramBytes;
    this.targetFps = targetFps;
    this.renderScale = renderScale;
    this.powerMode = powerMode;
    this.batteryLevel = batteryLevel;
    this.thermalState = thermalState;

    // Chromium performance.memory if available
    if (typeof performance !== 'undefined' && performance.memory) {
      this.jsHeapMB = performance.memory.usedJSHeapSize / (1024 * 1024);
    }
  }

  get coldSleepRatioPct() {
    const total = this.sleepDurationSec + this.activeDurationSec;
    return total > 0 ? (this.sleepDurationSec / total) * 100.0 : 0.0;
  }
}
