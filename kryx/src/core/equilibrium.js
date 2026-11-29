// KRYX Causal Equilibrium Engine — Wave-Vortex Packets, Obstacle Echoes, Active Scissor & Cold Sleep
// Replaces millions of fluid particles with analytical dispersive causal wave packets.

import { clamp, projectPoint } from './math.js';

export const MAX_WAVES = 24;

export const ENGINE_STATES = Object.freeze({
  ACTIVE_MOTION: 'ACTIVE_MOTION',     // Camera moving -> 2x2 Camera-Reader Reprojection
  CONVERGING: 'CONVERGING',           // Camera stopped -> Ghost-free subpixel convergence
  ACTIVE_SCISSOR: 'ACTIVE_SCISSOR',   // Localized disturbance -> GPU Scissor-only shading
  COLD_SLEEP: 'COLD_SLEEP',           // Full equilibrium -> 0 draw calls, 0% GPU, 0% CPU
});

export class EquilibriumEngine {
  constructor(sceneDNA) {
    this.scene = sceneDNA;
    this.time = 0.0;

    // GPU-ready packed uniform arrays (zero allocations per frame!)
    // waveA[i] = (cx, cz, birthTime, amplitude)
    // waveB[i] = (wavelength, groupSpeed, packetWidth, damping)
    this.waveA = new Float32Array(MAX_WAVES * 4);
    this.waveB = new Float32Array(MAX_WAVES * 4);

    // Auxiliary SoA arrays for causal reflection bookkeeping
    this.waveDepth = new Uint8Array(MAX_WAVES);        // 0 = primary, 1 = reflected echo
    this.reflectedMask = new Uint32Array(MAX_WAVES);   // bit j = reflected off obstacle j
    this.activeWaves = 0;

    // Causal rain / ambient generator (off by default so engine proves true Cold Sleep!)
    this.rainEnabled = false;
    this.rainAccumulator = 0.0;
    this.rainInterval = 0.72;
    this._rngState = 0x9e3779b9;

    // Convergence & Cold Sleep state machine
    this.state = ENGINE_STATES.CONVERGING;
    this.convergenceFrame = 0;
    this.maxConvergenceFrames = 18;
    this.equilibriumEpsilon = 0.0022;
    this.totalEnergy = 0.0;

    // Screen-space active scissor rect [x, y, width, height] in framebuffer pixels
    this.scissor = new Int32Array(4);
    this.scissorCoverage = 1.0; // 0..1 fraction of viewport shaded this frame
    this.scissorActive = false;

    // Pre-allocated scratch buffers for 3D->NDC projection & scissor accumulation (0 GC!)
    this._projTmp = new Float32Array(4);
    this._scissorBounds = new Float32Array(5); // [minX, minY, maxX, maxY, anyVisible]

    // Telemetry counters
    this.totalSpawnedWaves = 0;
    this.totalReflections = 0;
    this.sleepFrames = 0;
    this.totalFrames = 0;
  }

  _nextRand() {
    let x = this._rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this._rngState = x;
    return ((x >>> 0) % 100000) / 100000;
  }

  /**
   * Zero-allocation wave packet spawner (used in hot loops & obstacle reflections).
   */
  spawnWaveDirect(
    x,
    z,
    amplitude = 0.095,
    wavelength = 0.88,
    groupSpeed = 2.25,
    packetWidth = 0.95,
    damping = 0.54,
    depth = 0,
    excludeObstacleBit = 0
  ) {
    const amp = clamp(amplitude, 0.005, 0.28);
    const wl = clamp(wavelength, 0.32, 3.2);
    const cg = clamp(groupSpeed, 0.8, 5.0);
    const pw = clamp(packetWidth, 0.4, 4.0);
    const damp = clamp(damping, 0.14, 1.8);

    let slot = this.activeWaves;
    if (slot >= MAX_WAVES) {
      let weakestIdx = 0;
      let weakestEnergy = Infinity;
      for (let i = 0; i < MAX_WAVES; i++) {
        const age = Math.max(0, this.time - this.waveA[i * 4 + 2]);
        const e = this.waveA[i * 4 + 3] * Math.exp(-this.waveB[i * 4 + 3] * age);
        if (e < weakestEnergy) {
          weakestEnergy = e;
          weakestIdx = i;
        }
      }
      slot = weakestIdx;
    } else {
      this.activeWaves++;
    }

    const o = slot * 4;
    this.waveA[o]     = x;
    this.waveA[o + 1] = z;
    this.waveA[o + 2] = this.time;
    this.waveA[o + 3] = amp;

    this.waveB[o]     = wl;
    this.waveB[o + 1] = cg;
    this.waveB[o + 2] = pw;
    this.waveB[o + 3] = damp;

    this.waveDepth[slot] = depth;
    this.reflectedMask[slot] = excludeObstacleBit;

    this.totalSpawnedWaves++;
    if (depth > 0) this.totalReflections++;

    if (this.state === ENGINE_STATES.COLD_SLEEP) {
      this.state = ENGINE_STATES.ACTIVE_SCISSOR;
    }
    return slot;
  }

  /**
   * Spawn a dispersive causal Wave-Vortex packet at world (x, z) with ergonomic options object.
   */
  spawnWave(x, z, options = {}) {
    return this.spawnWaveDirect(
      x,
      z,
      options.amplitude ?? 0.095,
      options.wavelength ?? 0.88,
      options.groupSpeed ?? 2.25,
      options.packetWidth ?? 0.95,
      options.damping ?? 0.54,
      options.depth ?? 0,
      options.excludeObstacleBit ?? 0
    );
  }

  /**
   * Drop a stone into the tidal pool -> launches a multi-frequency wave-vortex train!
   */
  dropStone(x, z, strength = 1.0) {
    const s = clamp(strength, 0.25, 2.5);
    // Primary gravity wave ring
    this.spawnWaveDirect(x, z, 0.092 * s, 0.96, 2.30, 1.0, 0.54, 0, 0);
    // Secondary crisp capillary trailing ring
    this.spawnWaveDirect(x, z, 0.044 * s, 0.46, 1.48, 0.68, 0.78, 0, 0);
  }

  /**
   * Instantly restore calm mirror equilibrium (useful for Cold Sleep demo & tests).
   */
  restoreEquilibrium() {
    this.activeWaves = 0;
    this.waveA.fill(0);
    this.waveB.fill(0);
    this.rainEnabled = false;
    this.totalEnergy = 0;
    this.scene.setWater({ capillaryBreeze: 0.0 });
    this.scene.setRingSpin(0.0);
    this.invalidateConvergence();
  }

  invalidateConvergence() {
    this.convergenceFrame = 0;
    if (this.state === ENGINE_STATES.COLD_SLEEP || this.state === ENGINE_STATES.ACTIVE_SCISSOR) {
      this.state = ENGINE_STATES.CONVERGING;
    }
  }

  /**
   * Advance causal physics by dt seconds (0 heap allocations).
   */
  step(dt, camera, viewportW, viewportH, worldCacheDirty) {
    this.totalFrames++;
    const clampedDt = Math.min(Math.max(dt, 0.0), 0.05);

    // Optional causal rain impulses in the tidal pool
    if (this.rainEnabled) {
      this.rainAccumulator += clampedDt;
      if (this.rainAccumulator >= this.rainInterval) {
        this.rainAccumulator -= this.rainInterval;
        const angle = this._nextRand() * Math.PI * 2;
        const rad = 4.2 + this._nextRand() * 6.5;
        const rx = Math.cos(angle) * rad;
        const rz = Math.sin(angle) * rad;
        this.spawnWaveDirect(
          rx,
          rz,
          0.045 + this._nextRand() * 0.035,
          0.65 + this._nextRand() * 0.45,
          2.05,
          0.85,
          0.62,
          0,
          0
        );
      }
    }

    // Advance resonant gyroscope ring if active
    const ringActive = this.scene.ringSpinSpeed > 1e-4;
    if (ringActive) {
      this.scene.ringAngle = (this.scene.ringAngle + clampedDt * this.scene.ringSpinSpeed) % (Math.PI * 2);
      this.scene.lawBuffer[11] = this.scene.ringAngle;
    }

    const breezeActive = this.scene.capillaryBreeze > 1e-4;
    const hasMotion = camera.isMoving || worldCacheDirty;

    // Only advance simulation clock when something is actually out of equilibrium
    const anyWaves = this.activeWaves > 0 || this.rainEnabled;
    if (anyWaves || ringActive || breezeActive) {
      this.time += clampedDt;
    }

    // Evaluate active causal wave packets: energy decay + obstacle reflection echoes + O(1) retirement
    let totalE = 0.0;
    const obs = this.scene.obstacles;
    const obsCount = this.scene.obstacleCount;
    const initialWaveCount = this.activeWaves;

    // 1. Check causal obstacle reflections for primary wave fronts
    for (let i = 0; i < initialWaveCount; i++) {
      const o = i * 4;
      const cx = this.waveA[o];
      const cz = this.waveA[o + 1];
      const birth = this.waveA[o + 2];
      const amp = this.waveA[o + 3];
      const wl = this.waveB[o];
      const cg = this.waveB[o + 1];
      const damp = this.waveB[o + 3];

      const age = Math.max(0, this.time - birth);
      const currentAmp = amp * Math.exp(-damp * age);
      const frontRadius = cg * age;

      if (this.waveDepth[i] === 0 && currentAmp > 0.016 && frontRadius > 0.25) {
        let mask = this.reflectedMask[i];
        for (let j = 0; j < obsCount; j++) {
          const bit = 1 << j;
          if ((mask & bit) !== 0) continue;
          const jo = j * 4;
          const ox = obs[jo];
          const oz = obs[jo + 1];
          const orad = obs[jo + 2];
          const orefl = obs[jo + 3];
          const dist = Math.hypot(cx - ox, cz - oz);
          const impactDist = dist - orad;
          if (impactDist > 0.2 && frontRadius >= impactDist) {
            mask |= bit;
            this.reflectedMask[i] = mask;
            // Spawn reflected causal echo centered on the obstacle impact point
            const nx = (cx - ox) / dist;
            const nz = (cz - oz) / dist;
            const hx = ox + nx * orad;
            const hz = oz + nz * orad;
            const reflAmp = currentAmp * orefl / Math.sqrt(1.0 + impactDist * 0.45);
            if (reflAmp > 0.008) {
              this.spawnWaveDirect(
                hx,
                hz,
                reflAmp,
                wl * 0.88,
                cg * 0.92,
                this.waveB[o + 2] * 0.78,
                damp * 1.28,
                1,
                bit
              );
            }
          }
        }
      }
    }

    // 2. Retire equilibrated packets & sum total kinetic energy (in-place compaction, 0 allocs)
    let writeSlot = 0;
    for (let i = 0; i < this.activeWaves; i++) {
      const o = i * 4;
      const age = Math.max(0, this.time - this.waveA[o + 2]);
      const amp = this.waveA[o + 3];
      const damp = this.waveB[o + 3];
      const curAmp = amp * Math.exp(-damp * age);
      const maxRadius = this.waveB[o + 1] * age;

      if (curAmp >= this.equilibriumEpsilon && maxRadius < 26.0) {
        totalE += curAmp;
        if (writeSlot !== i) {
          const wo = writeSlot * 4;
          this.waveA[wo] = this.waveA[o];
          this.waveA[wo + 1] = this.waveA[o + 1];
          this.waveA[wo + 2] = this.waveA[o + 2];
          this.waveA[wo + 3] = this.waveA[o + 3];
          this.waveB[wo] = this.waveB[o];
          this.waveB[wo + 1] = this.waveB[o + 1];
          this.waveB[wo + 2] = this.waveB[o + 2];
          this.waveB[wo + 3] = this.waveB[o + 3];
          this.waveDepth[writeSlot] = this.waveDepth[i];
          this.reflectedMask[writeSlot] = this.reflectedMask[i];
        }
        writeSlot++;
      }
    }
    // Zero out trailing inactive slots
    for (let i = writeSlot; i < this.activeWaves; i++) {
      const o = i * 4;
      this.waveA[o + 3] = 0;
    }
    const prevActiveWaves = this.activeWaves;
    this.activeWaves = writeSlot;

    // When the final wave packet settles into equilibrium, schedule 2 clean full passes
    // to restore pristine mirror glass before entering 0%-GPU Cold Sleep.
    if (prevActiveWaves > 0 && this.activeWaves === 0 && !breezeActive && !ringActive) {
      this.convergenceFrame = Math.min(this.convergenceFrame, Math.max(0, this.maxConvergenceFrames - 2));
    }

    if (ringActive) totalE += 0.15 * this.scene.ringSpinSpeed;
    if (breezeActive) totalE += 0.08 * this.scene.capillaryBreeze;
    if (this.rainEnabled) totalE += 0.05;
    this.totalEnergy = totalE;

    // 3. Update Cold GPU State Machine & compute tight Active Scissor Rect
    this.scissorActive = false;
    this.scissor[0] = 0;
    this.scissor[1] = 0;
    this.scissor[2] = viewportW;
    this.scissor[3] = viewportH;

    if (hasMotion) {
      this.state = ENGINE_STATES.ACTIVE_MOTION;
      this.convergenceFrame = 0;
      this.scissorCoverage = 1.0;
      return this.state;
    }

    if (this.convergenceFrame < this.maxConvergenceFrames) {
      this.state = ENGINE_STATES.CONVERGING;
      this.convergenceFrame++;
      this.scissorCoverage = 1.0;
      return this.state;
    }

    // Camera is still AND image has fully converged!
    if (this.totalEnergy < this.equilibriumEpsilon && !breezeActive && !ringActive && !this.rainEnabled) {
      this.state = ENGINE_STATES.COLD_SLEEP;
      this.scissorCoverage = 0.0;
      this.sleepFrames++;
      return this.state;
    }

    // Localized disturbance while camera is still: compute exact screen-space Active Scissor Box!
    this.state = ENGINE_STATES.ACTIVE_SCISSOR;
    if (breezeActive) {
      // Global breeze affects whole water plane -> full viewport
      this.scissorActive = false;
      this.scissorCoverage = 1.0;
    } else {
      this._computeActiveScissor(camera, viewportW, viewportH, ringActive);
    }
    return this.state;
  }

  _expandScissorBox(camera, vw, vh, x0, y0, z0, x1, y1, z1, isWaterBand) {
    const m = camera.viewProj;
    const tmp = this._projTmp;
    const b = this._scissorBounds;
    let behindCount = 0;
    let bMinX = vw, bMinY = vh, bMaxX = 0, bMaxY = 0;

    for (let c = 0; c < 8; c++) {
      const px = (c & 1) ? x1 : x0;
      const py = (c & 2) ? y1 : y0;
      const pz = (c & 4) ? z1 : z0;
      projectPoint(tmp, m, px, py, pz);
      if (tmp[3] <= 0.15) {
        behindCount++;
        continue;
      }
      const sx = (tmp[0] * 0.5 + 0.5) * vw;
      const sy = (tmp[1] * 0.5 + 0.5) * vh;
      if (sx < bMinX) bMinX = sx;
      if (sx > bMaxX) bMaxX = sx;
      if (sy < bMinY) bMinY = sy;
      if (sy > bMaxY) bMaxY = sy;
    }

    if (behindCount === 8) return;
    if (behindCount > 0) {
      b[0] = 0;
      b[1] = 0;
      b[2] = vw;
      if (isWaterBand) {
        const hx = camera.position[0] + camera.forward[0] * 48.0;
        const hz = camera.position[2] + camera.forward[2] * 48.0;
        projectPoint(tmp, m, hx, 0.35, hz);
        const horizonY = tmp[3] > 0.1 ? (tmp[1] * 0.5 + 0.5) * vh : vh;
        const capY = clamp(Math.max(bMaxY, horizonY), 0, vh);
        if (capY > b[3]) b[3] = capY;
      } else {
        b[3] = vh;
      }
      b[4] = 1;
      return;
    }

    if (bMinX < b[0]) b[0] = bMinX;
    if (bMinY < b[1]) b[1] = bMinY;
    if (bMaxX > b[2]) b[2] = bMaxX;
    if (bMaxY > b[3]) b[3] = bMaxY;
    b[4] = 1;
  }

  _computeActiveScissor(camera, vw, vh, includeRing) {
    const b = this._scissorBounds;
    b[0] = vw;
    b[1] = vh;
    b[2] = 0;
    b[3] = 0;
    b[4] = 0;

    // Wave packets occupy water surface + submerged caustic projection zone
    for (let i = 0; i < this.activeWaves; i++) {
      const o = i * 4;
      const cx = this.waveA[o];
      const cz = this.waveA[o + 1];
      const age = Math.max(0, this.time - this.waveA[o + 2]);
      const r = Math.min(18.0, this.waveB[o + 1] * age + this.waveB[o + 2] * 2.1);
      this._expandScissorBox(camera, vw, vh, cx - r, -1.6, cz - r, cx + r, 0.32, cz + r, true);
    }

    // Hovering resonant ring + its reflection footprint in the mirror pool below
    if (includeRing) {
      this._expandScissorBox(camera, vw, vh, -2.2, 2.4, -2.2, 2.2, 6.2, 2.2, false);
      this._expandScissorBox(camera, vw, vh, -3.0, -0.2, -3.0, 3.0, 0.2, 3.0, true);
    }

    if (b[4] === 0) {
      // Active wave is completely off-screen -> 0 pixels needed!
      this.scissor[0] = 0;
      this.scissor[1] = 0;
      this.scissor[2] = 0;
      this.scissor[3] = 0;
      this.scissorActive = true;
      this.scissorCoverage = 0.0;
      return;
    }

    // Pad by 16px for crisp filter transitions
    const pad = 16;
    const x0 = clamp(Math.floor(b[0] - pad), 0, vw);
    const y0 = clamp(Math.floor(b[1] - pad), 0, vh);
    const x1 = clamp(Math.ceil(b[2] + pad), 0, vw);
    const y1 = clamp(Math.ceil(b[3] + pad), 0, vh);
    const sw = Math.max(0, x1 - x0);
    const sh = Math.max(0, y1 - y0);

    this.scissor[0] = x0;
    this.scissor[1] = y0;
    this.scissor[2] = sw;
    this.scissor[3] = sh;
    this.scissorActive = sw < vw || sh < vh;
    this.scissorCoverage = (vw > 0 && vh > 0) ? (sw * sh) / (vw * vh) : 1.0;
  }

  get byteLength() {
    return (
      this.waveA.byteLength +
      this.waveB.byteLength +
      this.waveDepth.byteLength +
      this.reflectedMask.byteLength +
      this.scissor.byteLength +
      this._projTmp.byteLength
    );
  }
}
