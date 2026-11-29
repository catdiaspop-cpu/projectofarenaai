// KRYX Decoupled Camera-Reader
// The World is rendered ONCE into persistent World Radiance Memory.
// CameraReader is a pure lightweight optical reader: zero allocations, exact reprojection matrices,
// analytical ray-cone footprint sigma, and smooth cinema presets.

import {
  DEG2RAD,
  clamp,
  vec3Create,
  vec3Set,
  vec3Copy,
  vec3Sub,
  vec3Cross,
  vec3Norm,
  vec3DistSq,
  mat4Create,
  mat4Copy,
  mat4Multiply,
  mat4Perspective,
  mat4LookAt,
  mat4Invert,
} from './math.js';

export const CAMERA_PRESETS = Object.freeze([
  {
    id: 'vista',
    name: 'Sanctuary Vista',
    yaw: 0.24,
    pitch: 0.13,
    distance: 16.6,
    target: [0.0, 3.20, 0.0],
    fovDeg: 46,
  },
  {
    id: 'micro',
    name: 'Basalt Micro-Zoom (σ)',
    yaw: 0.85,
    pitch: 0.14,
    distance: 2.35,
    target: [-4.3, 0.65, 4.6],
    fovDeg: 38,
  },
  {
    id: 'caustics',
    name: 'Tidal Caustics',
    yaw: 0.08,
    pitch: 0.54,
    distance: 9.2,
    target: [0.0, 0.15, 3.3],
    fovDeg: 46,
  },
  {
    id: 'crown',
    name: 'Resonant Crown',
    yaw: -0.58,
    pitch: -0.04,
    distance: 7.4,
    target: [0.0, 4.25, 0.0],
    fovDeg: 40,
  },
  {
    id: 'fjord',
    name: 'Horizon Arch',
    yaw: 0.92,
    pitch: 0.10,
    distance: 18.5,
    target: [0.0, 2.2, -0.5],
    fovDeg: 48,
  },
]);

export class CameraReader {
  constructor(initial = CAMERA_PRESETS[0]) {
    this.fovDeg = initial.fovDeg ?? 44;
    this.near = 0.08;
    this.far = 220.0;
    this.aspect = 16 / 9;

    // Orbit target & current/goal spherical coordinates for silky damping
    this.target = vec3Create(...(initial.target ?? [0, 2.55, 0]));
    this.goalTarget = vec3Create(...(initial.target ?? [0, 2.55, 0]));
    this.yaw = initial.yaw ?? 0.28;
    this.goalYaw = this.yaw;
    this.pitch = initial.pitch ?? 0.17;
    this.goalPitch = this.pitch;
    this.distance = initial.distance ?? 14.2;
    this.goalDistance = this.distance;
    this.goalFovDeg = this.fovDeg;

    this.autoOrbit = false;
    this.autoOrbitSpeed = 0.14;

    // Derived camera basis (zero-alloc scratch)
    this.position = vec3Create();
    this.prevPosition = vec3Create();
    this.forward = vec3Create(0, 0, -1);
    this.right = vec3Create(1, 0, 0);
    this.up = vec3Create(0, 1, 0);
    this._worldUp = vec3Create(0, 1, 0);

    // GPU Matrices
    this.view = mat4Create();
    this.proj = mat4Create();
    this.viewProj = mat4Create();
    this.invViewProj = mat4Create();
    this.prevViewProj = mat4Create();

    // Motion state & reprojection metadata
    this.isMoving = true;
    this.hasValidHistory = false;
    this.cameraMoveCount = 0;
    this.pixelConeAngle = 0.0012;
    this.viewportWidth = 1280;
    this.viewportHeight = 720;

    // Scratch vectors for ray picking (0 GC)
    this._tmpOrigin = vec3Create();
    this._tmpDir = vec3Create();
    this._tmpClip = new Float32Array(4);

    this.updateMatrices(1280, 720, true);
  }

  applyPreset(presetOrId, instant = false) {
    const p = typeof presetOrId === 'string'
      ? CAMERA_PRESETS.find((item) => item.id === presetOrId)
      : presetOrId;
    if (!p) return false;
    this.goalYaw = p.yaw;
    this.goalPitch = p.pitch;
    this.goalDistance = p.distance;
    this.goalFovDeg = p.fovDeg ?? 44;
    vec3Set(this.goalTarget, p.target[0], p.target[1], p.target[2]);
    if (instant) {
      this.yaw = this.goalYaw;
      this.pitch = this.goalPitch;
      this.distance = this.goalDistance;
      this.fovDeg = this.goalFovDeg;
      vec3Copy(this.target, this.goalTarget);
      this.hasValidHistory = false;
    }
    this.isMoving = true;
    return true;
  }

  orbit(deltaYaw, deltaPitch) {
    this.goalYaw += deltaYaw;
    this.goalPitch = clamp(this.goalPitch + deltaPitch, -0.22, 1.38);
    this.isMoving = true;
  }

  zoom(deltaFactor) {
    this.goalDistance = clamp(this.goalDistance * Math.exp(deltaFactor), 1.45, 36.0);
    this.isMoving = true;
  }

  pan(deltaRight, deltaUp) {
    const scale = this.distance * 0.0016;
    this.goalTarget[0] += (this.right[0] * deltaRight + this.up[0] * deltaUp) * scale;
    this.goalTarget[1] = clamp(
      this.goalTarget[1] + (this.right[1] * deltaRight + this.up[1] * deltaUp) * scale,
      0.15,
      10.5
    );
    this.goalTarget[2] += (this.right[2] * deltaRight + this.up[2] * deltaUp) * scale;
    // Keep target comfortably inside the caldera sanctuary
    const r = Math.hypot(this.goalTarget[0], this.goalTarget[2]);
    if (r > 16.0) {
      const k = 16.0 / r;
      this.goalTarget[0] *= k;
      this.goalTarget[2] *= k;
    }
    this.isMoving = true;
  }

  nudgeLocal(forwardDelta, rightDelta, upDelta) {
    const fx = this.forward[0], fz = this.forward[2];
    const fl = Math.hypot(fx, fz) || 1;
    const nfx = fx / fl, nfz = fz / fl;
    const rx = this.right[0], rz = this.right[2];
    const rl = Math.hypot(rx, rz) || 1;
    const nrx = rx / rl, nrz = rz / rl;

    this.goalTarget[0] += nfx * forwardDelta + nrx * rightDelta;
    this.goalTarget[1] = clamp(this.goalTarget[1] + upDelta, 0.2, 10.5);
    this.goalTarget[2] += nfz * forwardDelta + nrz * rightDelta;
    const r = Math.hypot(this.goalTarget[0], this.goalTarget[2]);
    if (r > 16.0) {
      const k = 16.0 / r;
      this.goalTarget[0] *= k;
      this.goalTarget[2] *= k;
    }
    this.isMoving = true;
  }

  /**
   * Advance camera damping & compute exact view/proj + prevViewProj matrices (0 allocations).
   */
  step(dt, viewportW, viewportH) {
    // Save previous frame matrices before mutating
    mat4Copy(this.prevViewProj, this.viewProj);
    vec3Copy(this.prevPosition, this.position);

    const clampedDt = Math.min(Math.max(dt, 0.001), 0.05);
    if (this.autoOrbit) {
      this.goalYaw += this.autoOrbitSpeed * clampedDt;
    }

    const alpha = 1.0 - Math.exp(-10.5 * clampedDt);
    const dyaw = this.goalYaw - this.yaw;
    const dpitch = this.goalPitch - this.pitch;
    const ddist = this.goalDistance - this.distance;
    const dfov = this.goalFovDeg - this.fovDeg;
    const dtargSq = vec3DistSq(this.target, this.goalTarget);

    const moved =
      this.autoOrbit ||
      Math.abs(dyaw) > 1e-4 ||
      Math.abs(dpitch) > 1e-4 ||
      Math.abs(ddist) > 2e-4 ||
      Math.abs(dfov) > 1e-3 ||
      dtargSq > 1e-6 ||
      viewportW !== this.viewportWidth ||
      viewportH !== this.viewportHeight;

    if (moved) {
      this.yaw += dyaw * alpha;
      this.pitch += dpitch * alpha;
      this.distance += ddist * alpha;
      this.fovDeg += dfov * alpha;
      this.target[0] += (this.goalTarget[0] - this.target[0]) * alpha;
      this.target[1] += (this.goalTarget[1] - this.target[1]) * alpha;
      this.target[2] += (this.goalTarget[2] - this.target[2]) * alpha;

      // Snap cleanly when microscopically close so Cold Sleep triggers crisply
      if (!this.autoOrbit &&
          Math.abs(this.goalYaw - this.yaw) < 1e-4 &&
          Math.abs(this.goalPitch - this.pitch) < 1e-4 &&
          Math.abs(this.goalDistance - this.distance) < 2e-4 &&
          Math.abs(this.goalFovDeg - this.fovDeg) < 1e-3 &&
          vec3DistSq(this.target, this.goalTarget) < 1e-6) {
        this.yaw = this.goalYaw;
        this.pitch = this.goalPitch;
        this.distance = this.goalDistance;
        this.fovDeg = this.goalFovDeg;
        vec3Copy(this.target, this.goalTarget);
      }

      this.updateMatrices(viewportW, viewportH, false);
      this.isMoving = true;
      this.cameraMoveCount++;
    } else {
      this.isMoving = false;
    }

    return this.isMoving;
  }

  updateMatrices(viewportW, viewportH, resetHistory = false) {
    this.viewportWidth = Math.max(1, viewportW | 0);
    this.viewportHeight = Math.max(1, viewportH | 0);
    this.aspect = this.viewportWidth / this.viewportHeight;

    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);

    // Camera eye position kept safely above water surface (y >= 0.32m)
    const eyeX = this.target[0] + this.distance * cp * sy;
    const eyeY = Math.max(0.32, this.target[1] + this.distance * sp);
    const eyeZ = this.target[2] + this.distance * cp * cy;
    vec3Set(this.position, eyeX, eyeY, eyeZ);

    vec3Sub(this.forward, this.target, this.position);
    vec3Norm(this.forward, this.forward);
    vec3Cross(this.right, this.forward, this._worldUp);
    vec3Norm(this.right, this.right);
    vec3Cross(this.up, this.right, this.forward);
    vec3Norm(this.up, this.up);

    const fovRad = this.fovDeg * DEG2RAD;
    mat4LookAt(this.view, this.position, this.target, this._worldUp);
    mat4Perspective(this.proj, fovRad, this.aspect, this.near, this.far);
    mat4Multiply(this.viewProj, this.proj, this.view);
    mat4Invert(this.invViewProj, this.viewProj);

    // Exact ray-cone angular footprint per pixel (for Scale-Renormalized Cone Algebra)
    this.pixelConeAngle = (2.0 * Math.tan(fovRad * 0.5)) / this.viewportHeight;

    if (resetHistory) {
      mat4Copy(this.prevViewProj, this.viewProj);
      vec3Copy(this.prevPosition, this.position);
      this.hasValidHistory = false;
    }
  }

  /**
   * Compute world ray (origin, dir) from normalized viewport coords nx, ny in [0, 1]
   * (top-left origin matching DOM pointer events).
   */
  screenToRay(nx, ny, outOrigin, outDir) {
    const ndcX = nx * 2.0 - 1.0;
    const ndcY = 1.0 - ny * 2.0;
    const tanHalfFov = Math.tan(this.fovDeg * DEG2RAD * 0.5);
    const sx = ndcX * this.aspect * tanHalfFov;
    const sy = ndcY * tanHalfFov;

    outOrigin[0] = this.position[0];
    outOrigin[1] = this.position[1];
    outOrigin[2] = this.position[2];

    outDir[0] = this.forward[0] + this.right[0] * sx + this.up[0] * sy;
    outDir[1] = this.forward[1] + this.right[1] * sx + this.up[1] * sy;
    outDir[2] = this.forward[2] + this.right[2] * sx + this.up[2] * sy;
    vec3Norm(outDir, outDir);
    return outDir;
  }

  /**
   * Intersect pointer ray with the water plane y = waterY (0 GC allocations).
   * Returns true if valid hit inside the sanctuary pool radius.
   */
  pickWaterPlane(nx, ny, waterY = 0.0, outPoint = new Float32Array(3)) {
    this.screenToRay(nx, ny, this._tmpOrigin, this._tmpDir);
    const dy = this._tmpDir[1];
    if (Math.abs(dy) < 1e-4) return false;
    const t = (waterY - this._tmpOrigin[1]) / dy;
    if (t <= 0.15 || t > 48.0) return false;

    const hx = this._tmpOrigin[0] + this._tmpDir[0] * t;
    const hz = this._tmpOrigin[2] + this._tmpDir[2] * t;
    const r = Math.hypot(hx, hz);
    if (r > 22.0) return false;

    outPoint[0] = hx;
    outPoint[1] = waterY;
    outPoint[2] = hz;
    return true;
  }
}
