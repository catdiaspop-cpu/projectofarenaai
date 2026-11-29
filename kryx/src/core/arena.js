// KRYX Memory Core — Scene DNA Binary Compiler & Zero-Alloc SoA Spatial Field Arena
// Philosophy: Store compact mathematical laws & cache-coherent SoA arrays, never bloated meshes.

import { clamp, morton3D, sunDirectionFromAngles } from './math.js';

export const MATERIAL_IDS = Object.freeze({
  BASALT: 1,
  TRAVERTINE: 2,
  BRONZE_GOLD: 3,
  POOL_FLOOR: 4,
  FJORD_CLIFF: 5,
  OBSIDIAN_CORE: 6,
});

// Binary layout constants for SceneDNA (packed Float32Array -> directly GPU-ready)
export const DNA_FLOAT_COUNT = 64; // 256 bytes for core world law + materials + atmosphere!

/**
 * SceneDNA holds the entire analytical description of a KRYX 3D world in kilobytes.
 * Changing camera NEVER mutates any world epoch.
 * Changing sun/atmosphere only increments lightingEpoch -> incremental Radiance Cache refresh.
 */
export class SceneDNA {
  constructor(initial = {}) {
    // Packed binary law buffer (256 bytes core + obstacle descriptors)
    this.lawBuffer = new Float32Array(DNA_FLOAT_COUNT);
    this.sunDir = new Float32Array(3);

    // Physical Atmosphere & Sun Law (Golden-hour backlit raking angle through fjord sea-gateway!)
    this.sunElevation = initial.sunElevation ?? 11.5;
    this.sunAzimuth = initial.sunAzimuth ?? -152.0;
    this.sunIntensity = initial.sunIntensity ?? 5.6;
    this.turbidity = initial.turbidity ?? 2.4;
    this.mistDensity = initial.mistDensity ?? 0.0075;
    this.exposure = initial.exposure ?? 1.18;

    // Water & Material Law
    this.waterClarity = initial.waterClarity ?? 1.0;
    this.capillaryBreeze = initial.capillaryBreeze ?? 0.0; // 0.0 = pure mirror equilibrium until disturbed
    this.ringGlow = initial.ringGlow ?? 3.6;
    this.ringSpinSpeed = initial.ringSpinSpeed ?? 0.0;     // 0.0 = serene equilibrium (Cold Sleep capable)
    this.ringAngle = initial.ringAngle ?? 0.42;
    this.detailScale = initial.detailScale ?? 1.0;

    // Analytical wave-reflecting obstacles in the tidal pool: [x, z, radius, reflectivity]
    // Stored as flat Float32Array (zero object allocations during wave bounce checks)
    this.maxObstacles = 16;
    this.obstacleCount = 0;
    this.obstacles = new Float32Array(this.maxObstacles * 4);

    // Independent causal dirty epochs
    this.geometryEpoch = 1;
    this.lightingEpoch = 1;
    this.opticsEpoch = 1;

    this._installDefaultObstacles();
    this.compile();
  }

  _installDefaultObstacles() {
    this.obstacleCount = 0;
    // Central sanctuary monolith plinth
    this.addObstacle(0.0, 0.0, 3.65, 0.55);
    // Flanking foreground basalt piers
    this.addObstacle(-5.6, 5.2, 2.2, 0.48);
    this.addObstacle(5.9, 4.8, 2.1, 0.48);
    // Midground basalt sentinel clusters
    this.addObstacle(-7.2, -3.5, 2.6, 0.45);
    this.addObstacle(7.4, -3.2, 2.5, 0.45);
    // Submerged stepping-stone causeway pier
    this.addObstacle(0.0, 6.2, 1.35, 0.35);
  }

  addObstacle(x, z, radius, reflectivity = 0.45) {
    if (this.obstacleCount >= this.maxObstacles) return -1;
    const i = this.obstacleCount * 4;
    this.obstacles[i] = x;
    this.obstacles[i + 1] = z;
    this.obstacles[i + 2] = radius;
    this.obstacles[i + 3] = clamp(reflectivity, 0, 1);
    this.obstacleCount++;
    this.geometryEpoch++;
    return this.obstacleCount - 1;
  }

  setSun(elevationDeg, azimuthDeg) {
    const el = clamp(elevationDeg, -6.0, 82.0);
    const az = ((azimuthDeg + 180) % 360 + 360) % 360 - 180;
    if (Math.abs(el - this.sunElevation) < 1e-4 && Math.abs(az - this.sunAzimuth) < 1e-4) {
      return false;
    }
    this.sunElevation = el;
    this.sunAzimuth = az;
    this.lightingEpoch++;
    this.compile();
    return true;
  }

  setAtmosphere({ turbidity, mistDensity, exposure, sunIntensity, ringGlow } = {}) {
    let lightChanged = false;
    let opticsChanged = false;
    if (turbidity !== undefined && Math.abs(turbidity - this.turbidity) > 1e-4) {
      this.turbidity = clamp(turbidity, 1.0, 6.0);
      lightChanged = true;
    }
    if (mistDensity !== undefined && Math.abs(mistDensity - this.mistDensity) > 1e-5) {
      this.mistDensity = clamp(mistDensity, 0.0, 0.08);
      opticsChanged = true;
    }
    if (exposure !== undefined && Math.abs(exposure - this.exposure) > 1e-4) {
      this.exposure = clamp(exposure, 0.3, 3.0);
      opticsChanged = true;
    }
    if (sunIntensity !== undefined && Math.abs(sunIntensity - this.sunIntensity) > 1e-4) {
      this.sunIntensity = clamp(sunIntensity, 0.5, 12.0);
      lightChanged = true;
    }
    if (ringGlow !== undefined && Math.abs(ringGlow - this.ringGlow) > 1e-4) {
      this.ringGlow = clamp(ringGlow, 0.0, 10.0);
      lightChanged = true;
    }
    if (lightChanged) this.lightingEpoch++;
    if (opticsChanged) this.opticsEpoch++;
    if (lightChanged || opticsChanged) this.compile();
    return lightChanged || opticsChanged;
  }

  setWater({ clarity, capillaryBreeze } = {}) {
    let changed = false;
    if (clarity !== undefined && Math.abs(clarity - this.waterClarity) > 1e-4) {
      this.waterClarity = clamp(clarity, 0.2, 2.0);
      changed = true;
    }
    if (capillaryBreeze !== undefined && Math.abs(capillaryBreeze - this.capillaryBreeze) > 1e-4) {
      this.capillaryBreeze = clamp(capillaryBreeze, 0.0, 1.0);
      changed = true;
    }
    if (changed) {
      this.opticsEpoch++;
      this.compile();
    }
    return changed;
  }

  setRingSpin(speed) {
    const s = clamp(speed, 0.0, 3.0);
    if (Math.abs(s - this.ringSpinSpeed) < 1e-4) return false;
    this.ringSpinSpeed = s;
    this.opticsEpoch++;
    this.compile();
    return true;
  }

  compile() {
    sunDirectionFromAngles(this.sunDir, this.sunElevation, this.sunAzimuth);
    const b = this.lawBuffer;
    // Block 0: Sun & Sky
    b[0] = this.sunDir[0];
    b[1] = this.sunDir[1];
    b[2] = this.sunDir[2];
    b[3] = this.sunIntensity;
    // Block 1: Atmosphere
    b[4] = this.turbidity;
    b[5] = this.mistDensity;
    b[6] = this.exposure;
    b[7] = this.detailScale;
    // Block 2: Water & Resonant Ring
    b[8] = this.waterClarity;
    b[9] = this.capillaryBreeze;
    b[10] = this.ringGlow;
    b[11] = this.ringAngle;
    // Block 3: Radiance Cache Domain Bounds [-20..20] XZ, [-2.5..13.5] Y
    b[12] = -20.0;
    b[13] = -2.5;
    b[14] = -20.0;
    b[15] = 40.0; // XZ extent
    b[16] = 16.0; // Y extent
    return b;
  }

  /**
   * Total byte footprint of the entire compiled 3D Scene DNA.
   * Compare: ~512 bytes vs hundreds of megabytes of meshes + 8K textures!
   */
  get byteLength() {
    return this.lawBuffer.byteLength + this.obstacles.byteLength + this.sunDir.byteLength;
  }
}

/**
 * SpatialFieldArena — General-Purpose Data-Oriented SoA Logic Engine.
 * Demonstrates KRYX's zero-allocation logic layer:
 * - Contiguous Structure-of-Arrays (cache-line optimal)
 * - 30-bit Morton Z-order spatial hashing
 * - Equilibrium Sleep Bitset (sleeping entities consume 0 CPU ops per step!)
 */
export class SpatialFieldArena {
  constructor(capacity = 16384) {
    this.capacity = capacity;
    this.count = 0;

    // Position SoA
    this.px = new Float32Array(capacity);
    this.py = new Float32Array(capacity);
    this.pz = new Float32Array(capacity);
    // Velocity SoA
    this.vx = new Float32Array(capacity);
    this.vy = new Float32Array(capacity);
    this.vz = new Float32Array(capacity);
    // Energy & Equilibrium state
    this.energy = new Float32Array(capacity);
    this.damping = new Float32Array(capacity);
    this.morton = new Uint32Array(capacity);
    this.flags = new Uint8Array(capacity); // bit 0: active (non-equilibrium)

    // Compact list of ONLY awake (non-equilibrium) entity indices -> O(active), NOT O(total)!
    this.activeList = new Uint32Array(capacity);
    this.activeCount = 0;

    this.sleepThreshold = 1e-4;
    this.worldHalfExtent = 64.0;
  }

  spawn(x, y, z, vx = 0, vy = 0, vz = 0, damping = 1.8) {
    if (this.count >= this.capacity) return -1;
    const id = this.count++;
    this.px[id] = x;
    this.py[id] = y;
    this.pz[id] = z;
    this.vx[id] = vx;
    this.vy[id] = vy;
    this.vz[id] = vz;
    this.damping[id] = damping;

    const e = 0.5 * (vx * vx + vy * vy + vz * vz);
    this.energy[id] = e;
    this.morton[id] = this._computeMorton(x, y, z);

    if (e > this.sleepThreshold) {
      this.flags[id] = 1;
      this.activeList[this.activeCount++] = id;
    } else {
      this.flags[id] = 0;
    }
    return id;
  }

  /**
   * Inject a localized causal impulse at (x, y, z) within radius R.
   * Only entities inside the causal wavefront wake from equilibrium sleep!
   */
  applyImpulse(cx, cy, cz, radius, strength) {
    const r2 = radius * radius;
    const invR = 1 / Math.max(radius, 1e-5);
    const px = this.px, py = this.py, pz = this.pz;
    const vx = this.vx, vy = this.vy, vz = this.vz;
    const energy = this.energy, flags = this.flags, activeList = this.activeList;
    let woken = 0;

    for (let i = 0, n = this.count; i < n; i++) {
      const dx = px[i] - cx;
      const dy = py[i] - cy;
      const dz = pz[i] - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;

      const d = Math.sqrt(d2) + 1e-5;
      const falloff = 1.0 - d * invR;
      const imp = strength * falloff * falloff / d;
      vx[i] += dx * imp;
      vy[i] += dy * imp;
      vz[i] += dz * imp;
      energy[i] = 0.5 * (vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i]);

      if ((flags[i] & 1) === 0 && energy[i] > this.sleepThreshold) {
        flags[i] |= 1;
        activeList[this.activeCount++] = i;
        woken++;
      }
    }
    return woken;
  }

  /**
   * Zero-allocation Equilibrium Step:
   * Touches ONLY active non-equilibrium entities. When activeCount === 0, returns in ~0.0001ms!
   */
  step(dt) {
    const activeCount = this.activeCount;
    if (activeCount === 0) return 0;

    const px = this.px, py = this.py, pz = this.pz;
    const vx = this.vx, vy = this.vy, vz = this.vz;
    const damping = this.damping, energy = this.energy;
    const flags = this.flags, morton = this.morton;
    const activeList = this.activeList;
    const eps = this.sleepThreshold;

    let writeIdx = 0;
    for (let a = 0; a < activeCount; a++) {
      const i = activeList[a];
      const damp = Math.exp(-damping[i] * dt);
      const nvx = vx[i] * damp;
      const nvy = vy[i] * damp;
      const nvz = vz[i] * damp;

      px[i] += nvx * dt;
      py[i] += nvy * dt;
      pz[i] += nvz * dt;
      vx[i] = nvx;
      vy[i] = nvy;
      vz[i] = nvz;

      const e = 0.5 * (nvx * nvx + nvy * nvy + nvz * nvz);
      energy[i] = e;

      if (e > eps) {
        morton[i] = this._computeMorton(px[i], py[i], pz[i]);
        activeList[writeIdx++] = i;
      } else {
        vx[i] = 0; vy[i] = 0; vz[i] = 0;
        energy[i] = 0;
        flags[i] &= ~1;
      }
    }

    this.activeCount = writeIdx;
    return activeCount;
  }

  _computeMorton(x, y, z) {
    const inv = 1023 / (this.worldHalfExtent * 2);
    const ix = clamp(((x + this.worldHalfExtent) * inv) | 0, 0, 1023);
    const iy = clamp(((y + this.worldHalfExtent) * inv) | 0, 0, 1023);
    const iz = clamp(((z + this.worldHalfExtent) * inv) | 0, 0, 1023);
    return morton3D(ix, iy, iz);
  }

  get byteLength() {
    return (
      this.px.byteLength + this.py.byteLength + this.pz.byteLength +
      this.vx.byteLength + this.vy.byteLength + this.vz.byteLength +
      this.energy.byteLength + this.damping.byteLength +
      this.morton.byteLength + this.flags.byteLength + this.activeList.byteLength
    );
  }

  get sleepingRatio() {
    return this.count === 0 ? 1 : 1 - this.activeCount / this.count;
  }
}
