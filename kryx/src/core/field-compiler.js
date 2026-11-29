// KRYX Field-Atom Compiler: 524-byte SceneDNA -> GPU-Native Analytic Continuum Manifolds
// Zero external .glb/.obj model files. Compiles in < 5 ms directly from continuous mathematical laws.
// Vertex layout (9 floats / 36 bytes): [px, py, pz, nx, ny, nz, matId, edgeHint, partId]

import { MATERIAL_IDS } from './arena.js';
import { clamp, smoothstep } from './math.js';

const PI = Math.PI;
const HEX_SCALE = 0.76;

function fract(x) {
  return x - Math.floor(x);
}

// Exact JS mirror of GLSL hash12 for bit-consistent procedural basalt placement
function hash12(x, y) {
  let px = fract(x * 0.1031);
  let py = fract(y * 0.1031);
  let pz = fract(x * 0.1031);
  const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  px += d; py += d; pz += d;
  return fract((px + py) * pz);
}

// Exact JS mirror of GLSL basaltClusterEnvelope
export function basaltClusterEnvelope(x, z) {
  const c1 = 1.0 - smoothstep(0.9, 3.6, Math.hypot(x + 6.1, z - 4.6));
  const c2 = 1.0 - smoothstep(0.8, 3.3, Math.hypot(x - 6.3, z - 4.3));
  const c3 = 1.0 - smoothstep(1.2, 4.4, Math.hypot(x + 8.2, z + 3.7));
  const c4 = 1.0 - smoothstep(1.2, 4.3, Math.hypot(x - 8.4, z + 3.4));
  const c5 = 1.0 - smoothstep(0.7, 2.5, Math.hypot(x + 3.9, z - 8.8));
  const c6 = 1.0 - smoothstep(0.7, 2.5, Math.hypot(x - 4.4, z - 8.4));
  return Math.max(
    c1 * 2.55, c2 * 2.15, c3 * 4.35, c4 * 4.05, c5 * 1.35, c6 * 1.20
  );
}

// Exact JS mirror of GLSL fjordCliffHeight
export function fjordCliffHeight(x, z) {
  const r = Math.hypot(x, z);
  if (r < 17.0) return -3.0;
  const ang = Math.atan2(x, -z);
  const gateway = smoothstep(0.24, 0.85, Math.abs(ang + 0.48));
  const ring = smoothstep(17.5, 34.0, r);
  const r1 = 1.0 - Math.abs(Math.sin(ang * 4.5 + 0.65));
  const r2 = 1.0 - Math.abs(Math.sin(ang * 9.5 - r * 0.055 + 1.2));
  const r3 = 1.0 - Math.abs(Math.cos(ang * 16.0 + r * 0.075));
  const crag = 0.25 + 0.45 * r1 * r1 + 0.28 * r2 * r2 + 0.14 * r3;
  const rawH = ring * gateway * (8.5 + 15.5 * crag);
  const terraced = rawH - 0.16 * Math.sin(rawH * 1.6);
  return terraced - 1.5;
}

// Exact JS mirror of GLSL poolFloorHeight
export function poolFloorHeight(x, z) {
  const r = Math.hypot(x, z);
  const basin = -0.62 + (-2.35 - (-0.62)) * smoothstep(3.4, 15.5, r);
  const causewayMask =
    (1.0 - smoothstep(1.15, 1.85, Math.abs(x))) *
    smoothstep(2.9, 3.8, z) *
    (1.0 - smoothstep(9.2, 11.0, z));
  const stepHeight = -0.14 + 0.04 * smoothstep(0.3, 0.7, Math.sin(z * 3.6));
  const sand = 0.045 * Math.sin(x * 1.7 + z * 1.1) * Math.cos(z * 1.9 - x * 0.7);
  const ringBench = (1.0 - smoothstep(0.0, 1.3, Math.abs(r - 4.7))) * 0.28;
  return Math.max(basin + sand + ringBench, basin + (stepHeight - basin) * causewayMask);
}

class MeshBuilder {
  constructor() {
    this.verts = [];
    this.indices = [];
  }

  pushVertex(px, py, pz, nx, ny, nz, matId, edgeHint = 0.0, partId = 0.0) {
    const len = Math.hypot(nx, ny, nz) || 1.0;
    const idx = this.verts.length / 9;
    this.verts.push(px, py, pz, nx / len, ny / len, nz / len, matId, edgeHint, partId);
    return idx;
  }

  // Push triangle ensuring CCW outward winding matching vertex normals!
  pushTri(a, b, c) {
    const v = this.verts;
    const ax = v[a * 9], ay = v[a * 9 + 1], az = v[a * 9 + 2];
    const bx = v[b * 9], by = v[b * 9 + 1], bz = v[b * 9 + 2];
    const cx = v[c * 9], cy = v[c * 9 + 1], cz = v[c * 9 + 2];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const fx = e1y * e2z - e1z * e2y;
    const fy = e1z * e2x - e1x * e2z;
    const fz = e1x * e2y - e1y * e2x;
    if (fx * fx + fy * fy + fz * fz < 1e-18) return;
    const nx = v[a * 9 + 3] + v[b * 9 + 3] + v[c * 9 + 3];
    const ny = v[a * 9 + 4] + v[b * 9 + 4] + v[c * 9 + 4];
    const nz = v[a * 9 + 5] + v[b * 9 + 5] + v[c * 9 + 5];
    if (fx * nx + fy * ny + fz * nz >= 0.0) {
      this.indices.push(a, b, c);
    } else {
      this.indices.push(a, c, b);
    }
  }

  pushQuad(a, b, c, d) {
    this.pushTri(a, b, c);
    this.pushTri(a, c, d);
  }

  // Push a beveled box with crisp chamfered edges & smooth normals
  addBeveledBox(cx, cy, cz, hx, hy, hz, bevel, matId, partId = 0.0) {
    const bx = Math.max(0.005, hx - bevel);
    const by = Math.max(0.005, hy - bevel);
    const bz = Math.max(0.005, hz - bevel);

    // Build 6 faces + 12 bevel strips via clean 2D extruded chamfered loop in XZ, stacked over 4 Y rings
    const yLevels = [
      { y: cy - hy, rScale: 0, ny: -1, edge: 1 },
      { y: cy - by, rScale: 1, ny: -0.45, edge: 1 },
      { y: cy + by, rScale: 1, ny:  0.45, edge: 1 },
      { y: cy + hy, rScale: 0, ny:  1, edge: 1 },
    ];
    // 8 chamfered corners around XZ perimeter (CCW viewed from +Y)
    const ringProfile = [
      [ bx,  hz,  0,  1], [ hx,  bz,  1,  0],
      [ hx, -bz,  1,  0], [ bx, -hz,  0, -1],
      [-bx, -hz,  0, -1], [-hx, -bz, -1,  0],
      [-hx,  bz, -1,  0], [-bx,  hz,  0,  1],
    ];
    const innerProfile = [
      [ bx,  bz], [ bx,  bz],
      [ bx, -bz], [ bx, -bz],
      [-bx, -bz], [-bx, -bz],
      [-bx,  bz], [-bx,  bz],
    ];

    const rings = [];
    for (let li = 0; li < yLevels.length; li++) {
      const lv = yLevels[li];
      const row = [];
      for (let i = 0; i < 8; i++) {
        const px = cx + (lv.rScale ? ringProfile[i][0] : innerProfile[i][0]);
        const pz = cz + (lv.rScale ? ringProfile[i][1] : innerProfile[i][1]);
        const nx = lv.rScale ? ringProfile[i][2] : ringProfile[i][2] * 0.25;
        const nz = lv.rScale ? ringProfile[i][3] : ringProfile[i][3] * 0.25;
        row.push(this.pushVertex(px, lv.y, pz, nx, lv.ny, nz, matId, lv.edge, partId));
      }
      rings.push(row);
    }

    for (let li = 0; li < rings.length - 1; li++) {
      for (let i = 0; i < 8; i++) {
        const j = (i + 1) & 7;
        this.pushQuad(rings[li][i], rings[li][j], rings[li + 1][j], rings[li + 1][i]);
      }
    }

    // Top & bottom caps
    const topCenter = this.pushVertex(cx, cy + hy, cz, 0, 1, 0, matId, 0, partId);
    const botCenter = this.pushVertex(cx, cy - hy, cz, 0, -1, 0, matId, 0, partId);
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) & 7;
      this.pushTri(topCenter, rings[3][j], rings[3][i]);
      this.pushTri(botCenter, rings[0][i], rings[0][j]);
    }
  }

  // Push a revolved profile (radial cylinder / dais with recessed mirror bowl!)
  // profilePoints: array of [r, y, nr, ny, edgeHint]
  addLathe(profilePoints, segments, matId, notchAmp = 0.0, notchFreq = 8, partId = 0.0) {
    const rings = [];
    for (let pi = 0; pi < profilePoints.length; pi++) {
      const [baseR, baseY, nr, ny, edge] = profilePoints[pi];
      const row = [];
      for (let s = 0; s < segments; s++) {
        const a = (s / segments) * PI * 2.0;
        const ca = Math.cos(a), sa = Math.sin(a);
        let r = baseR;
        if (notchAmp > 0 && baseY > -0.18 && baseR > 3.2) {
          const notch = Math.abs(Math.sin(a * (notchFreq * 0.5)));
          r -= notchAmp * smoothstep(0.92, 1.0, notch);
        }
        row.push(this.pushVertex(ca * r, baseY, sa * r, ca * nr, ny, sa * nr, matId, edge, partId));
      }
      rings.push(row);
    }

    for (let pi = 0; pi < rings.length - 1; pi++) {
      for (let s = 0; s < segments; s++) {
        const sn = (s + 1) % segments;
        this.pushQuad(rings[pi][s], rings[pi][sn], rings[pi + 1][sn], rings[pi + 1][s]);
      }
    }
  }

  finish() {
    const useUint32 = (this.verts.length / 9) > 65535;
    return {
      vertices: new Float32Array(this.verts),
      indices: useUint32 ? new Uint32Array(this.indices) : new Uint16Array(this.indices),
      vertexCount: this.verts.length / 9,
      indexCount: this.indices.length,
      isUint32: useUint32,
    };
  }
}

/**
 * 1. Single Chamfered Hexagonal Basalt Column Template (unit radius=1, height=0..1).
 * Instanced ~220x in 1 single GPU draw call!
 */
export function buildHexColumnTemplate() {
  const b = new MeshBuilder();
  const R = 1.0;
  const rBevel = 0.90;
  const yBevel = 0.955; // Top 4.5% chamfer catch-light bevel

  // Flat-faceted hex sides + beveled top lip (12 crisp verts per ring -> sharp volcanic prism faces!)
  const topCenter = b.pushVertex(0, 1.0, 0, 0, 1, 0, MATERIAL_IDS.BASALT, 0.0, 0.0);

  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * PI * 2.0 + PI / 6.0;
    const a1 = ((i + 1) / 6) * PI * 2.0 + PI / 6.0;
    const am = 0.5 * (a0 + a1);
    const fnx = Math.cos(am), fnz = Math.sin(am);

    const x0 = Math.cos(a0), z0 = Math.sin(a0);
    const x1 = Math.cos(a1), z1 = Math.sin(a1);

    // Side prism wall (flat face normal for razor-sharp hexagonal basalt columns!)
    const sb0 = b.pushVertex(x0 * R, 0.0, z0 * R, fnx, 0.0, fnz, MATERIAL_IDS.BASALT, 1.0, 0.0);
    const sb1 = b.pushVertex(x1 * R, 0.0, z1 * R, fnx, 0.0, fnz, MATERIAL_IDS.BASALT, 1.0, 0.0);
    const st0 = b.pushVertex(x0 * R, yBevel, z0 * R, fnx, 0.08, fnz, MATERIAL_IDS.BASALT, 1.0, 0.0);
    const st1 = b.pushVertex(x1 * R, yBevel, z1 * R, fnx, 0.08, fnz, MATERIAL_IDS.BASALT, 1.0, 0.0);
    b.pushQuad(sb0, sb1, st1, st0);

    // Top 45-degree chamfer bevel catching golden sunlight
    const bv0 = b.pushVertex(x0 * R, yBevel, z0 * R, fnx * 0.72, 0.69, fnz * 0.72, MATERIAL_IDS.BASALT, 1.0, 0.0);
    const bv1 = b.pushVertex(x1 * R, yBevel, z1 * R, fnx * 0.72, 0.69, fnz * 0.72, MATERIAL_IDS.BASALT, 1.0, 0.0);
    const bt0 = b.pushVertex(x0 * rBevel, 1.0, z0 * rBevel, fnx * 0.38, 0.92, fnz * 0.38, MATERIAL_IDS.BASALT, 1.0, 0.0);
    const bt1 = b.pushVertex(x1 * rBevel, 1.0, z1 * rBevel, fnx * 0.38, 0.92, fnz * 0.38, MATERIAL_IDS.BASALT, 1.0, 0.0);
    b.pushQuad(bv0, bv1, bt1, bt0);

    // Flat top volcanic cap
    const tc0 = b.pushVertex(x0 * rBevel, 1.0, z0 * rBevel, 0.0, 1.0, 0.0, MATERIAL_IDS.BASALT, 0.25, 0.0);
    const tc1 = b.pushVertex(x1 * rBevel, 1.0, z1 * rBevel, 0.0, 1.0, 0.0, MATERIAL_IDS.BASALT, 0.25, 0.0);
    b.pushTri(topCenter, tc1, tc0);
  }

  return b.finish();
}

/**
 * 2. Deterministic Hexagonal Basalt Instance Field compiled from SceneDNA (~200 volcanic columns).
 * Output per instance (8 floats): [cx, cz, topY, radius, tiltX, tiltZ, seed, bottomY]
 */
export function buildBasaltInstances() {
  const sx = 1.0;
  const sy = 1.7320508;
  const instances = [];
  const radius = (0.505 / HEX_SCALE);

  const emitCell = (hx, hz) => {
    const cx = hx / HEX_SCALE;
    const cz = hz / HEX_SCALE;
    const rCenter = Math.hypot(cx, cz);
    if (rCenter < 3.65 || rCenter > 15.2) return;

    const cellEnv = basaltClusterEnvelope(cx, cz);
    if (cellEnv < 0.06) return;

    const rnd = hash12(hx * 1.37 + 7.13, hz * 1.37 + 7.13);
    const colTop = cellEnv * (0.58 + 0.56 * rnd) - 0.22;
    if (colTop < -0.14) return;

    const tiltX = (hash12(hx * 2.91, hz * 2.91) - 0.5) * 0.14 * HEX_SCALE;
    const tiltZ = (hash12(hx * 4.17, hz * 4.17) - 0.5) * 0.14 * HEX_SCALE;
    const bottomY = -1.65;
    instances.push(cx, cz, colTop, radius, tiltX, tiltZ, rnd, bottomY);
  };

  // Scan both sub-lattices of the exact hexagonal tiling
  const rangeX = 13;
  const rangeY = 8;
  for (let iy = -rangeY; iy <= rangeY; iy++) {
    for (let ix = -rangeX; ix <= rangeX; ix++) {
      emitCell((ix + 0.5) * sx, (iy + 0.5) * sy);
      emitCell((ix + 1.0) * sx, (iy + 1.0) * sy);
    }
  }

  return {
    data: new Float32Array(instances),
    count: instances.length / 8,
  };
}

/**
 * 3. Central Sanctuary Monolith: Plinth + Carved Dais with Mirror Bowl + Stairs +
 * Twin Swept Catenary Arch Blades + 4 Sentinel Pillars.
 */
export function buildMonolithGeometry() {
  const b = new MeshBuilder();

  // Tier 1: Submerged dark basalt circular foundation plinth (r=3.74m, y=-1.45..+0.28m)
  b.addLathe([
    [3.76, -1.45,  1.0,  0.0, 0.0],
    [3.76,  0.22,  1.0,  0.0, 1.0],
    [3.70,  0.28,  0.65, 0.76, 1.0],
    [2.84,  0.28,  0.0,  1.0, 0.0],
  ], 72, MATERIAL_IDS.BASALT, 0.04, 8);

  // Tier 2: Warm carved travertine sanctuary dais + recessed circular mirror bowl (r=1.55m)
  b.addLathe([
    [2.93, 0.25,  1.0,  0.0, 0.0],
    [2.93, 0.66,  1.0,  0.0, 1.0],
    [2.88, 0.71,  0.65, 0.76, 1.0],
    [1.62, 0.71,  0.0,  1.0, 1.0],
    [1.56, 0.69, -0.55, 0.83, 1.0],
    [1.53, 0.61, -0.95, 0.30, 1.0],
    [1.48, 0.59, -0.35, 0.94, 1.0],
    [0.01, 0.59,  0.0,  1.0, 0.0],
  ], 64, MATERIAL_IDS.TRAVERTINE);

  // Front (+Z) & Back (-Z) carved monolithic ceremonial stairs
  for (const sgn of [1, -1]) {
    b.addBeveledBox(0, 0.18, sgn * 3.25, 1.05, 0.22, 0.56, 0.035, MATERIAL_IDS.TRAVERTINE);
    b.addBeveledBox(0, 0.43, sgn * 2.74, 0.92, 0.22, 0.43, 0.035, MATERIAL_IDS.TRAVERTINE);
  }

  // Four carved dark basalt sentinel pedestals around plinth perimeter
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.addBeveledBox(sx * 2.38, 0.92, sz * 2.38, 0.25, 0.78, 0.25, 0.035, MATERIAL_IDS.BASALT);
    }
  }

  // Twin Swept Catenary Monolith Arch Blades (left & right)
  const slices = 36;
  const bevel = 0.045;
  for (const side of [-1, 1]) {
    const bladeRings = [];
    for (let si = 0; si <= slices; si++) {
      const t = si / slices;
      const yBase = 0.62 + t * (8.42 - 0.62);
      const hNorm = clamp((yBase - 0.65) / 7.75, 0.0, 1.0);
      const archX = side * (2.26 + (0.52 - 2.26) * Math.pow(hNorm, 1.48));
      const htx = 0.46 + (0.22 - 0.46) * hNorm;
      const htz = 0.68 + (0.34 - 0.68) * hNorm;
      const archZ = -0.25 * Math.sin(hNorm * PI);

      // Compute outward horizontal tilt for smooth vertical arch normals
      const dArchX_dy = side * (0.52 - 2.26) * 1.48 * Math.pow(Math.max(hNorm, 0.001), 0.48) / 7.75;
      const bx = Math.max(0.02, htx - bevel);
      const bz = Math.max(0.02, htz - bevel);

      // 8-corner chamfered cross-section (CCW around +Y)
      const pts = [
        [ bx,  htz,  0,  1], [ htx,  bz,  1,  0],
        [ htx, -bz,  1,  0], [ bx, -htz,  0, -1],
        [-bx, -htz,  0, -1], [-htx, -bz, -1,  0],
        [-htx,  bz, -1,  0], [-bx,  htz,  0,  1],
      ];

      const ring = [];
      for (let k = 0; k < 8; k++) {
        const px = archX + pts[k][0];
        const pz = archZ + pts[k][1];
        // Smooth parametric sweep up to the diagonal sculptural crown plane (0 degenerate quads!)
        const crownMaxY = 8.55 - Math.abs(px) * 0.55;
        const py = 0.62 + t * (crownMaxY - 0.62);
        const nx = pts[k][2];
        const nz = pts[k][3];
        // Sloped side normal matches inward catenary sweep
        const ny = -nx * dArchX_dy;
        const edge = (si === 0 || si === slices || (k & 1) === 0) ? 1.0 : 0.35;
        ring.push(b.pushVertex(px, py, pz, nx, ny, nz, MATERIAL_IDS.TRAVERTINE, edge, hNorm));
      }
      bladeRings.push(ring);
    }

    for (let si = 0; si < slices; si++) {
      for (let k = 0; k < 8; k++) {
        const kn = (k + 1) & 7;
        b.pushQuad(bladeRings[si][k], bladeRings[si][kn], bladeRings[si + 1][kn], bladeRings[si + 1][k]);
      }
    }

    // Sloped crown cap matching plane y = 8.55 - |x| * 0.55 -> exact normal (side * 0.55, 1.0, 0.0)
    const topRing = bladeRings[slices];
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < 8; k++) {
      cx += b.verts[topRing[k] * 9];
      cy += b.verts[topRing[k] * 9 + 1];
      cz += b.verts[topRing[k] * 9 + 2];
    }
    cx /= 8; cy /= 8; cz /= 8;
    const capN = [side * 0.482, 0.876, 0.0];
    const capCenter = b.pushVertex(cx, cy, cz, capN[0], capN[1], capN[2], MATERIAL_IDS.TRAVERTINE, 0.0, 1.0);
    for (let k = 0; k < 8; k++) {
      const kn = (k + 1) & 7;
      const v0 = b.pushVertex(b.verts[topRing[k] * 9], b.verts[topRing[k] * 9 + 1], b.verts[topRing[k] * 9 + 2], capN[0], capN[1], capN[2], MATERIAL_IDS.TRAVERTINE, 1.0, 1.0);
      const v1 = b.pushVertex(b.verts[topRing[kn] * 9], b.verts[topRing[kn] * 9 + 1], b.verts[topRing[kn] * 9 + 2], capN[0], capN[1], capN[2], MATERIAL_IDS.TRAVERTINE, 1.0, 1.0);
      b.pushTri(capCenter, v1, v0);
    }
  }

  return b.finish();
}

/**
 * 4. Dynamic Hovering Harmonic Gyroscope Rings (partId 1 & 2) + Obsidian Core (partId 3).
 * Centered at (0,0,0) -> placed at (0, 4.35, 0) and animated in vertex shader via uRingAngle!
 */
export function buildRingGeometry() {
  const b = new MeshBuilder();

  const addBeveledTorus = (majorR, hw, hh, bev, segs, partId) => {
    const bw = Math.max(0.004, hw - bev);
    const bh = Math.max(0.004, hh - bev);
    // 8-point chamfered rectangular cross-section in (dr, dy)
    const prof = [
      [ hw,  bh,  1,  0], [ bw,  hh,  0,  1],
      [-bw,  hh,  0,  1], [-hw,  bh, -1,  0],
      [-hw, -bh, -1,  0], [-bw, -hh,  0, -1],
      [ bw, -hh,  0, -1], [ hw, -bh,  1,  0],
    ];
    const rings = [];
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * PI * 2.0;
      const ca = Math.cos(a), sa = Math.sin(a);
      const row = [];
      for (let k = 0; k < 8; k++) {
        const r = majorR + prof[k][0];
        const y = prof[k][1];
        const nx = ca * prof[k][2];
        const ny = prof[k][3];
        const nz = sa * prof[k][2];
        row.push(b.pushVertex(ca * r, y, sa * r, nx, ny, nz, MATERIAL_IDS.BRONZE_GOLD, 0.85, partId));
      }
      rings.push(row);
    }
    for (let s = 0; s < segs; s++) {
      const sn = (s + 1) % segs;
      for (let k = 0; k < 8; k++) {
        const kn = (k + 1) & 7;
        b.pushQuad(rings[s][k], rings[sn][k], rings[sn][kn], rings[s][kn]);
      }
    }
  };

  addBeveledTorus(1.32, 0.095, 0.052, 0.018, 64, 1.0);
  addBeveledTorus(0.88, 0.055, 0.036, 0.012, 48, 2.0);

  // Faceted Volcanic Black Obsidian Octahedron Core (partId = 3.0)
  const rad = 0.43;
  const pts = [
    [0, rad, 0], [0, -rad, 0],
    [rad, 0, 0], [-rad, 0, 0],
    [0, 0, rad], [0, 0, -rad],
  ];
  const faces = [
    [0, 4, 2], [0, 2, 5], [0, 5, 3], [0, 3, 4],
    [1, 2, 4], [1, 5, 2], [1, 3, 5], [1, 4, 3],
  ];
  for (const [ia, ib, ic] of faces) {
    const A = pts[ia], B = pts[ib], C = pts[ic];
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
    const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    // Ensure outward normal points away from origin
    const mx = A[0] + B[0] + C[0], my = A[1] + B[1] + C[1], mz = A[2] + B[2] + C[2];
    if (nx * mx + ny * my + nz * mz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const va = b.pushVertex(A[0], A[1], A[2], nx, ny, nz, MATERIAL_IDS.OBSIDIAN_CORE, 1.0, 3.0);
    const vb = b.pushVertex(B[0], B[1], B[2], nx, ny, nz, MATERIAL_IDS.OBSIDIAN_CORE, 1.0, 3.0);
    const vc = b.pushVertex(C[0], C[1], C[2], nx, ny, nz, MATERIAL_IDS.OBSIDIAN_CORE, 1.0, 3.0);
    b.pushTri(va, vb, vc);
  }

  return b.finish();
}

/**
 * 5. Sweeping Nordic Volcanic Fjord Amphitheater Cliffs (polar radial manifold).
 */
export function buildFjordGeometry() {
  const b = new MeshBuilder();
  const angSegs = 224;
  const radSegs = 36;
  const rMin = 16.8;
  const rMax = 84.0;
  const eps = 0.25;

  const grid = [];
  for (let ri = 0; ri <= radSegs; ri++) {
    const t = ri / radSegs;
    const r = rMin + (rMax - rMin) * (t * t * 0.65 + t * 0.35);
    const row = [];
    for (let ai = 0; ai < angSegs; ai++) {
      const a = (ai / angSegs) * PI * 2.0;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = fjordCliffHeight(x, z);
      const hx = fjordCliffHeight(x + eps, z) - fjordCliffHeight(x - eps, z);
      const hz = fjordCliffHeight(x, z + eps) - fjordCliffHeight(x, z - eps);
      row.push(b.pushVertex(x, y, z, -hx, 2.0 * eps, -hz, MATERIAL_IDS.FJORD_CLIFF, (ri & 1) ? 0.45 : 0.9, 0.0));
    }
    grid.push(row);
  }

  for (let ri = 0; ri < radSegs; ri++) {
    for (let ai = 0; ai < angSegs; ai++) {
      const an = (ai + 1) % angSegs;
      b.pushQuad(grid[ri][ai], grid[ri][an], grid[ri + 1][an], grid[ri + 1][ai]);
    }
  }

  return b.finish();
}

/**
 * 6. Submerged Terraced Pool Floor & Carved Stepping-Stone Causeway.
 */
export function buildFloorGeometry() {
  const b = new MeshBuilder();
  const angSegs = 96;
  const radSegs = 36;
  const rMax = 64.0;
  const eps = 0.14;

  const y0 = poolFloorHeight(0, 0);
  const centerIdx = b.pushVertex(0, y0, 0, 0, 1, 0, MATERIAL_IDS.POOL_FLOOR, 0.0, 0.0);

  const grid = [];
  for (let ri = 1; ri <= radSegs; ri++) {
    const t = ri / radSegs;
    const r = rMax * (t * t * 0.72 + t * 0.28);
    const row = [];
    for (let ai = 0; ai < angSegs; ai++) {
      const a = (ai / angSegs) * PI * 2.0;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = poolFloorHeight(x, z);
      const hx = poolFloorHeight(x + eps, z) - poolFloorHeight(x - eps, z);
      const hz = poolFloorHeight(x, z + eps) - poolFloorHeight(x, z - eps);
      row.push(b.pushVertex(x, y, z, -hx, 2.0 * eps, -hz, MATERIAL_IDS.POOL_FLOOR, 0.5, 0.0));
    }
    grid.push(row);
  }

  for (let ai = 0; ai < angSegs; ai++) {
    const an = (ai + 1) % angSegs;
    b.pushTri(centerIdx, grid[0][an], grid[0][ai]);
  }
  for (let ri = 0; ri < grid.length - 1; ri++) {
    for (let ai = 0; ai < angSegs; ai++) {
      const an = (ai + 1) % angSegs;
      b.pushQuad(grid[ri][ai], grid[ri][an], grid[ri + 1][an], grid[ri + 1][ai]);
    }
  }

  return b.finish();
}

/**
 * 7. Adaptive Polar Causal Water Continuum Sheet (vertex-displaced by 24 Wave-Vortex Packets!).
 */
export function buildWaterGeometry() {
  const b = new MeshBuilder();
  const angSegs = 128;
  const radSegs = 58;
  const rMax = 152.0;

  const centerIdx = b.pushVertex(0, 0, 0, 0, 1, 0, 0.0, 0.0, 0.0);
  const grid = [];
  for (let ri = 1; ri <= radSegs; ri++) {
    const t = ri / radSegs;
    // Dense sampling inside sanctuary mirror pool (r < 18m), smooth expansion to horizon!
    const r = rMax * (t * t * t * 0.78 + t * 0.22);
    const row = [];
    for (let ai = 0; ai < angSegs; ai++) {
      const a = (ai / angSegs) * PI * 2.0;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      row.push(b.pushVertex(x, 0.0, z, 0, 1, 0, 0.0, (ri & 1) ? 0.35 : 0.85, 0.0));
    }
    grid.push(row);
  }

  for (let ai = 0; ai < angSegs; ai++) {
    const an = (ai + 1) % angSegs;
    b.pushTri(centerIdx, grid[0][an], grid[0][ai]);
  }
  for (let ri = 0; ri < grid.length - 1; ri++) {
    for (let ai = 0; ai < angSegs; ai++) {
      const an = (ai + 1) % angSegs;
      b.pushQuad(grid[ri][ai], grid[ri][an], grid[ri + 1][an], grid[ri + 1][ai]);
    }
  }

  return b.finish();
}

/**
 * Compile the entire 524-byte SceneDNA into GPU-ready Procedural Field Atoms in < 5 ms!
 */
export function compileSceneFieldAtoms() {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const hexTemplate = buildHexColumnTemplate();
  const basaltInstances = buildBasaltInstances();
  const monolith = buildMonolithGeometry();
  const rings = buildRingGeometry();
  const fjord = buildFjordGeometry();
  const floor = buildFloorGeometry();
  const water = buildWaterGeometry();

  const totalTriangles =
    Math.floor(hexTemplate.indexCount / 3) * basaltInstances.count +
    Math.floor(monolith.indexCount / 3) +
    Math.floor(rings.indexCount / 3) +
    Math.floor(fjord.indexCount / 3) +
    Math.floor(floor.indexCount / 3) +
    Math.floor(water.indexCount / 3);

  const gpuBytes =
    hexTemplate.vertices.byteLength + hexTemplate.indices.byteLength +
    basaltInstances.data.byteLength +
    monolith.vertices.byteLength + monolith.indices.byteLength +
    rings.vertices.byteLength + rings.indices.byteLength +
    fjord.vertices.byteLength + fjord.indices.byteLength +
    floor.vertices.byteLength + floor.indices.byteLength +
    water.vertices.byteLength + water.indices.byteLength;

  const compileMs = typeof performance !== 'undefined' ? performance.now() - t0 : 0;

  return {
    hexTemplate,
    basaltInstances,
    monolith,
    rings,
    fjord,
    floor,
    water,
    totalTriangles,
    gpuBytes,
    stats: {
      totalTriangles,
      gpuBytes,
      basaltCount: basaltInstances.count,
      compileMs: +compileMs.toFixed(2),
    },
  };
}
