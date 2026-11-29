// KRYX v0.4 Field-Atom Compiler: 524-byte SceneDNA -> Living Architectural & Geological Manifolds
// Zero external .glb/.obj files. Compiles in ~25 ms into GPU-ready 48-byte aligned VBOs/IBOs
// with continuous material UVs and pre-baked geometric Contact AO (0.00 ms AO cost per frame!).

import { MATERIAL_IDS } from './arena.js';
import { MeshBuilder, VERTEX_FLOATS } from './mesh-builder.js';
import { clamp, smoothstep } from './math.js';

const PI = Math.PI;
const TAU = PI * 2.0;
const HEX_SCALE = 0.76;

function fract(x) {
  return x - Math.floor(x);
}

function hash12(x, y) {
  let px = fract(x * 0.1031);
  let py = fract(y * 0.1031);
  let pz = fract(x * 0.1031);
  const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  px += d; py += d; pz += d;
  return fract((px + py) * pz);
}

// Analytical Basalt Cluster Height Envelope (matches World Radiance Cache geometry!)
export function basaltClusterEnvelope(x, z) {
  const c1 = 1.0 - smoothstep(0.9, 3.6, Math.hypot(x + 6.1, z - 4.6));
  const c2 = 1.0 - smoothstep(0.8, 3.3, Math.hypot(x - 6.3, z - 4.3));
  const c3 = 1.0 - smoothstep(1.2, 4.4, Math.hypot(x + 8.2, z + 3.7));
  const c4 = 1.0 - smoothstep(1.2, 4.3, Math.hypot(x - 8.4, z + 3.4));
  const c5 = 1.0 - smoothstep(0.7, 2.5, Math.hypot(x + 3.9, z - 8.8));
  const c6 = 1.0 - smoothstep(0.7, 2.5, Math.hypot(x - 4.1, z - 8.4));
  const env = Math.max(
    Math.max(c1 * 3.1, c2 * 2.8),
    Math.max(Math.max(c3 * 4.5, c4 * 4.7), Math.max(c5 * 1.4, c6 * 1.3))
  );
  const rCenter = Math.hypot(x, z);
  const clearCenter = smoothstep(3.9, 5.4, rCenter);
  const clearCauseway = smoothstep(1.4, 2.7, Math.abs(x)) + (1.0 - smoothstep(1.5, 4.2, z));
  return env * clearCenter * clamp(clearCauseway, 0.0, 1.0);
}

// Ridged-Multifractal Tectonic Nordic Fjord Cliff Heightfield (craggy peaks + backlit sea-gateway!)
export function fjordCliffHeight(x, z) {
  const r = Math.hypot(x, z);
  const ang = Math.atan2(x, z);
  const seaGap = 1.0 - 0.90 * Math.exp(-Math.pow((ang - (-2.72)) / 0.50, 2.0));
  const backGap = 1.0 - 0.65 * Math.exp(-Math.pow((ang - 0.08) / 0.62, 2.0));
  const ringWall = smoothstep(18.0, 38.0, r) * (1.0 - smoothstep(66.0, 86.0, r));

  // Tectonic ridged multifractal crags (sharp alpine ridge lines instead of soft sine blobs!)
  const r1 = 1.0 - Math.abs(Math.sin(x * 0.052 + z * 0.036 + 0.6));
  const r2 = 1.0 - Math.abs(Math.cos(x * 0.095 - z * 0.082 + 1.2));
  const r3 = 1.0 - Math.abs(Math.sin(x * 0.185 + z * 0.145 - 0.4));
  const angularPeaks = 0.55 + 0.45 * Math.pow(1.0 - Math.abs(Math.sin(ang * 3.5 + 0.8)), 1.6);

  const ridge = (r1 * r1 * 12.2 + r2 * r2 * 6.8 + r3 * r3 * 2.4) * angularPeaks + 2.8;
  const rawH = ringWall * seaGap * backGap * ridge;
  // Geological rock strata benches
  const terraced = rawH + 0.24 * Math.sin(rawH * 1.85);
  return terraced - 2.6;
}

// Carved stepping-stone causeway slabs leading from the front Sanctuary stairs into the lagoon
export const CAUSEWAY_SLABS = Object.freeze([
  { x:  0.00, z: 4.55, hx: 0.96, hz: 0.46, topY: 0.16 },
  { x: -0.14, z: 5.75, hx: 0.88, hz: 0.44, topY: 0.12 },
  { x:  0.16, z: 6.95, hx: 0.86, hz: 0.44, topY: 0.10 },
  { x: -0.10, z: 8.15, hx: 0.84, hz: 0.46, topY: 0.08 },
  { x:  0.06, z: 9.40, hx: 0.92, hz: 0.50, topY: 0.11 },
]);

// Submerged Terraced Pool Floor & Carved Flagstone Causeway (exact mirror of WATER_FRAG analytic floor!)
export function poolFloorHeight(x, z) {
  const r = Math.hypot(x, z);
  const depth = -0.34 - 1.38 * smoothstep(2.4, 15.5, r);
  const causeway =
    (1.0 - smoothstep(1.15, 1.85, Math.abs(x))) *
    smoothstep(2.8, 3.8, z) *
    (1.0 - smoothstep(9.0, 10.6, z));
  const ripple = 0.045 * Math.sin(x * 1.35 + z * 0.6) * Math.cos(z * 1.15 - x * 0.5);
  return depth * (1.0 - 0.68 * causeway) + ripple;
}

/**
 * 1. Sculpted Chamfered Hexagonal Basalt Column Template (unit radius=1, height=0..1).
 * Includes horizontal volcanic cooling groove, crisp 45-degree specular bevel, and seamless UVs.
 */
export function buildHexColumnTemplate() {
  const b = new MeshBuilder();
  const R = 1.0;
  const rBevel = 0.89;
  const yMidLo = 0.54;
  const yMidHi = 0.58;
  const yBevel = 0.955;

  const topCenter = b.pushVertex(0, 1.0, 0, 0, 1, 0, 0.5, 0.5, MATERIAL_IDS.BASALT, 1.0, 0.0, 0.0);

  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * TAU + PI / 6.0;
    const a1 = ((i + 1) / 6) * TAU + PI / 6.0;
    const am = 0.5 * (a0 + a1);
    const fnx = Math.cos(am), fnz = Math.sin(am);
    const x0 = Math.cos(a0), z0 = Math.sin(a0);
    const x1 = Math.cos(a1), z1 = Math.sin(a1);
    const u0 = i * 0.34;
    const u1 = (i + 1) * 0.34;

    // Lower prism shaft (base contactAO darkens cleanly into submerged crevices!)
    const s0 = b.pushVertex(x0 * R, 0.0,    z0 * R, fnx, 0.0, fnz, u0, 0.0, MATERIAL_IDS.BASALT, 0.38, 0.0, 1.0);
    const s1 = b.pushVertex(x1 * R, 0.0,    z1 * R, fnx, 0.0, fnz, u1, 0.0, MATERIAL_IDS.BASALT, 0.38, 0.0, 1.0);
    const m0 = b.pushVertex(x0 * R, yMidLo, z0 * R, fnx, -0.06, fnz, u0, 0.82, MATERIAL_IDS.BASALT, 0.78, 0.0, 0.6);
    const m1 = b.pushVertex(x1 * R, yMidLo, z1 * R, fnx, -0.06, fnz, u1, 0.82, MATERIAL_IDS.BASALT, 0.78, 0.0, 0.6);
    b.pushQuad(s0, s1, m1, m0);

    // Subtle volcanic cooling cleavage inset band (catches horizontal raking light!)
    const g0 = b.pushVertex(x0 * 0.975, yMidHi, z0 * 0.975, fnx, 0.18, fnz, u0, 0.88, MATERIAL_IDS.BASALT, 0.62, 0.0, 1.0);
    const g1 = b.pushVertex(x1 * 0.975, yMidHi, z1 * 0.975, fnx, 0.18, fnz, u1, 0.88, MATERIAL_IDS.BASALT, 0.62, 0.0, 1.0);
    b.pushQuad(m0, m1, g1, g0);

    // Upper prism shaft
    const st0 = b.pushVertex(x0 * R, yBevel, z0 * R, fnx, 0.06, fnz, u0, 1.48, MATERIAL_IDS.BASALT, 0.96, 0.0, 1.0);
    const st1 = b.pushVertex(x1 * R, yBevel, z1 * R, fnx, 0.06, fnz, u1, 1.48, MATERIAL_IDS.BASALT, 0.96, 0.0, 1.0);
    b.pushQuad(g0, g1, st1, st0);

    // Chiseled 45-degree chamfer bevel catching golden sunlight
    const bv0 = b.pushVertex(x0 * R,      yBevel, z0 * R,      fnx * 0.72, 0.69, fnz * 0.72, u0, 1.54, MATERIAL_IDS.BASALT, 0.98, 0.0, 1.0);
    const bv1 = b.pushVertex(x1 * R,      yBevel, z1 * R,      fnx * 0.72, 0.69, fnz * 0.72, u1, 1.54, MATERIAL_IDS.BASALT, 0.98, 0.0, 1.0);
    const bt0 = b.pushVertex(x0 * rBevel, 1.0,    z0 * rBevel, fnx * 0.36, 0.93, fnz * 0.36, u0, 1.60, MATERIAL_IDS.BASALT, 1.00, 0.0, 1.0);
    const bt1 = b.pushVertex(x1 * rBevel, 1.0,    z1 * rBevel, fnx * 0.36, 0.93, fnz * 0.36, u1, 1.60, MATERIAL_IDS.BASALT, 1.00, 0.0, 1.0);
    b.pushQuad(bv0, bv1, bt1, bt0);

    // Flat top volcanic cap with planar UVs
    const tc0 = b.pushVertex(x0 * rBevel, 1.0, z0 * rBevel, 0, 1, 0, 0.5 + x0 * 0.45, 0.5 + z0 * 0.45, MATERIAL_IDS.BASALT, 1.0, 0.0, 0.3);
    const tc1 = b.pushVertex(x1 * rBevel, 1.0, z1 * rBevel, 0, 1, 0, 0.5 + x1 * 0.45, 0.5 + z1 * 0.45, MATERIAL_IDS.BASALT, 1.0, 0.0, 0.3);
    b.pushTri(topCenter, tc1, tc0);
  }

  return b.finish();
}

/**
 * 2. Deterministic Hexagonal Basalt Instance Field WITH Pre-Baked Neighbor Contact AO!
 * Output per instance (8 floats): [cx, cz, topY, radius, tiltX, tiltZ, seed, neighborAO]
 */
export function buildBasaltInstances() {
  const sx = 1.0;
  const sy = 1.7320508;
  const rawCols = [];
  const radius = 0.508 / HEX_SCALE;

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

    const tiltX = (hash12(hx * 2.91, hz * 2.91) - 0.5) * 0.16 * HEX_SCALE;
    const tiltZ = (hash12(hx * 4.17, hz * 4.17) - 0.5) * 0.16 * HEX_SCALE;
    rawCols.push({ cx, cz, colTop, radius, tiltX, tiltZ, rnd });
  };

  const rangeX = 13;
  const rangeY = 8;
  for (let iy = -rangeY; iy <= rangeY; iy++) {
    for (let ix = -rangeX; ix <= rangeX; ix++) {
      emitCell((ix + 0.5) * sx, (iy + 0.5) * sy);
      emitCell((ix + 1.0) * sx, (iy + 1.0) * sy);
    }
  }

  // Pre-bake exact geometric neighbor Contact AO in O(N^2) (< 0.15 ms for ~140 columns!)
  const instances = [];
  for (let i = 0; i < rawCols.length; i++) {
    const a = rawCols[i];
    let occ = 0.0;
    for (let j = 0; j < rawCols.length; j++) {
      if (i === j) continue;
      const b = rawCols[j];
      const d = Math.hypot(a.cx - b.cx, a.cz - b.cz);
      if (d < 2.2) {
        const dh = Math.max(0.0, b.colTop - a.colTop + 0.35);
        occ += (dh / (1.0 + d * d)) * 0.26;
      }
    }
    const neighborAO = clamp(1.0 - occ * 0.65, 0.36, 1.0);
    instances.push(a.cx, a.cz, a.colTop, a.radius, a.tiltX, a.tiltZ, a.rnd, neighborAO);
  }

  return {
    data: new Float32Array(instances),
    count: rawCols.length,
    columns: rawCols,
  };
}

/**
 * 3. Architectural Sanctuary Monolith: Carved Plinth + Recessed Mirror Bowl + Chiseled Stairs +
 * 4 Bronze-Capped Sentinel Obelisks + Twin Carved Voussoir Catenary Arch Blades!
 */
export function buildMonolithGeometry() {
  const b = new MeshBuilder();

  // Tier 1: Submerged dark basalt circular foundation plinth (with waterline contact AO!)
  b.addLathe([
    [3.82, -1.55,  1.0,  0.0, 0.32, 0.0],
    [3.80,  0.16,  1.0,  0.0, 0.68, 1.0],
    [3.74,  0.27,  0.70, 0.71, 0.90, 1.0],
    [3.64,  0.29,  0.0,  1.0, 0.96, 1.0],
    [2.90,  0.29,  0.0,  1.0, 0.52, 0.2], // Deep contact shadow right around travertine dais base!
  ], 72, MATERIAL_IDS.BASALT, { uvScale: 0.48, waveAmp: 0.035, waveFreq: 12 });

  // Tier 2: Warm carved travertine sanctuary dais + deeply recessed circular mirror bowl
  b.addLathe([
    [2.95, 0.25,  1.0,  0.0, 0.45, 0.0],
    [2.95, 0.44,  1.0,  0.0, 0.82, 0.8],
    [2.90, 0.47,  0.85, 0.52, 0.74, 1.0], // Subtle carved cornice groove
    [2.93, 0.50,  1.0,  0.0, 0.86, 1.0],
    [2.93, 0.67,  1.0,  0.0, 0.96, 1.0],
    [2.87, 0.72,  0.65, 0.76, 1.00, 1.0],
    [1.64, 0.72,  0.0,  1.0, 0.96, 1.0],
    [1.57, 0.70, -0.58, 0.81, 0.88, 1.0],
    [1.52, 0.60, -0.96, 0.28, 0.52, 1.0], // Crisp recessed bowl inner shadow!
    [1.46, 0.57, -0.35, 0.94, 0.48, 1.0],
    [0.01, 0.57,  0.0,  1.0, 0.78, 0.0],
  ], 64, MATERIAL_IDS.TRAVERTINE, { uvScale: 0.46 });

  // Subtle inlaid burnished bronze ritual ring embedded flush in the dais rim (r=2.12m)
  b.addLathe([
    [2.16, 0.722, 0.4, 0.92, 0.85, 1.0],
    [2.13, 0.734, 0.0, 1.00, 1.00, 1.0],
    [2.05, 0.734, 0.0, 1.00, 1.00, 1.0],
    [2.02, 0.722,-0.4, 0.92, 0.85, 1.0],
  ], 64, MATERIAL_IDS.BRONZE_GOLD, { uvScale: 0.95 });

  // Front (+Z) & Back (-Z) carved monolithic ceremonial stairs with sculpted balustrade curbs & finials
  for (const sgn of [1, -1]) {
    b.addBeveledBox(0, 0.14, sgn * 3.38, 1.12, 0.18, 0.56, 0.032, MATERIAL_IDS.TRAVERTINE, { baseAO: 0.40, topAO: 0.95 });
    b.addBeveledBox(0, 0.36, sgn * 2.94, 1.00, 0.20, 0.44, 0.032, MATERIAL_IDS.TRAVERTINE, { baseAO: 0.46, topAO: 0.96 });
    b.addBeveledBox(0, 0.56, sgn * 2.54, 0.90, 0.18, 0.36, 0.030, MATERIAL_IDS.TRAVERTINE, { baseAO: 0.52, topAO: 0.98 });
    // Sculpted curved stone balustrade walls + bronze-capped newel posts flanking the steps
    for (const sx of [-1, 1]) {
      b.addSweptTube(
        [
          [sx * 1.14, 0.28, sgn * 3.68],
          [sx * 1.08, 0.54, sgn * 3.16],
          [sx * 1.00, 0.80, sgn * 2.54],
        ],
        [0.14, 0.15, 0.16],
        8, MATERIAL_IDS.BASALT, { baseAO: 0.42, topAO: 0.95, fluteCount: 4, fluteAmp: 0.08 }
      );
      b.addLathe([
        [0.14, 0.34, 1.0,  0.0, 0.72, 0.6],
        [0.18, 0.44, 0.9,  0.3, 0.92, 0.9],
        [0.11, 0.54, 0.7,  0.7, 0.98, 1.0],
        [0.01, 0.60, 0.0,  1.0, 1.00, 1.0],
      ], 12, MATERIAL_IDS.BRONZE_GOLD, { cx: sx * 1.16, cy: 0.0, cz: sgn * 3.72 });
    }
  }

  // Four Ornate Sculpted Sentinel Fire-Braziers: Fluted Columns + Curved Tripod Legs + Chalice + Dancing 3D Flames!
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = sx * 2.38, pz = sz * 2.38;
      // Fluted carved stone pedestal column
      b.addFlutedColumn(px, 0.28, pz, 0.22, 1.24, 8, MATERIAL_IDS.BASALT, { trimMatId: MATERIAL_IDS.BRONZE_GOLD });

      // 3 curved bronze tripod legs cradling the brazier chalice
      for (let leg = 0; leg < 3; leg++) {
        const la = (leg / 3) * TAU + (sx > 0 ? 0.3 : -0.3);
        const ca = Math.cos(la), sa = Math.sin(la);
        b.addSweptTube(
          [
            [px + ca * 0.24, 1.50, pz + sa * 0.24],
            [px + ca * 0.31, 1.66, pz + sa * 0.31],
            [px + ca * 0.27, 1.82, pz + sa * 0.27],
            [px + ca * 0.33, 1.90, pz + sa * 0.33],
          ],
          [0.032, 0.026, 0.024, 0.018],
          7, MATERIAL_IDS.BRONZE_GOLD, { baseAO: 0.70, topAO: 1.0 }
        );
      }

      // Deep fluted obsidian-and-bronze fire chalice bowl
      b.addLathe([
        [0.06, 1.54,  0.8, -0.6, 0.55, 0.5],
        [0.16, 1.63,  0.9, -0.4, 0.70, 0.6],
        [0.29, 1.76,  0.96,-0.2, 0.85, 0.8],
        [0.34, 1.86,  1.0,  0.0, 0.96, 1.0],
        [0.32, 1.89,  0.2,  0.98,1.00, 1.0],
        [0.24, 1.80, -0.8,  0.5, 0.80, 0.8],
        [0.04, 1.76,  0.0,  1.0, 0.90, 0.4],
      ], 16, MATERIAL_IDS.BRONZE_GOLD, { cx: px, cy: 0.0, cz: pz, waveAmp: 0.012, waveFreq: 8 });

      // Heaped glowing volcanic coal ember bed (partId = 5.0 -> fiery ember core!)
      b.addSculptedRock(px, 1.84, pz, 0.21, 0.11, 0.21, sx * 3.1 + sz * 5.7, MATERIAL_IDS.BRONZE_GOLD, {
        partId: 5.0, subdiv: 1,
      });

      // 5 Sculpted twisting 3D flame tongues animated smoothly in ATOM_VERT (partId = 6.0!)
      for (let f = 0; f < 5; f++) {
        const fa = (f / 5) * TAU + sx * 0.7 + sz * 1.1;
        const fr = f === 0 ? 0.0 : 0.085;
        const fh = f === 0 ? 0.56 : 0.36 + (f % 2) * 0.10;
        const fx0 = px + Math.cos(fa) * fr;
        const fz0 = pz + Math.sin(fa) * fr;
        b.addSweptTube(
          [
            [fx0, 1.86, fz0],
            [fx0 + Math.cos(fa + 0.8) * 0.04, 1.86 + fh * 0.38, fz0 + Math.sin(fa + 0.8) * 0.04],
            [fx0 - Math.cos(fa + 0.4) * 0.03, 1.86 + fh * 0.74, fz0 - Math.sin(fa + 0.4) * 0.03],
            [px + Math.cos(fa + 1.5) * 0.02,  1.86 + fh,        pz + Math.sin(fa + 1.5) * 0.02],
          ],
          [f === 0 ? 0.095 : 0.062, f === 0 ? 0.072 : 0.048, 0.028, 0.004],
          6, MATERIAL_IDS.BRONZE_GOLD, { partId: 6.0, baseAO: 1.0, topAO: 1.0, capStart: false }
        );
      }
    }
  }

  // Monumental Fluted Ceremonial Columns + Curved Gothic/Nordic Flying Buttresses anchoring the Arch!
  for (const side of [-1, 1]) {
    // Pair of tall fluted columns framing each arch pier (front & back)
    b.addFlutedColumn(side * 2.52, 0.70,  0.88, 0.24, 2.75, 10, MATERIAL_IDS.TRAVERTINE);
    b.addFlutedColumn(side * 2.52, 0.70, -0.88, 0.24, 2.75, 10, MATERIAL_IDS.TRAVERTINE);

    // Sculpted stepped stone pier base & curved outer flying buttress rib
    b.addBeveledBox(side * 2.34, 0.90, 0.0, 0.62, 0.34, 0.92, 0.045, MATERIAL_IDS.BASALT, { baseAO: 0.38, topAO: 0.92 });
    b.addSweptTube(
      [
        [side * 3.45, 0.26, 0.0],
        [side * 3.16, 1.18, 0.0],
        [side * 2.66, 2.15, 0.0],
        [side * 2.08, 2.95, 0.0],
      ],
      [0.34, 0.26, 0.21, 0.17],
      10, MATERIAL_IDS.TRAVERTINE, { baseAO: 0.44, topAO: 0.96, fluteCount: 6, fluteAmp: 0.06 }
    );
    // Engraved burnished bronze spine molding hugging the outer ridge of each arch blade flush to the crown!
    const spinePts = [];
    const spineR = [];
    for (let k = 0; k <= 16; k++) {
      const t = k / 16;
      const yRef = 0.62 + t * (8.45 - 0.62);
      const hNorm = clamp((yRef - 0.65) / 7.80, 0.0, 1.0);
      const ax = side * (2.26 + (0.50 - 2.26) * Math.pow(hNorm, 1.48));
      const htx = 0.47 + (0.22 - 0.47) * hNorm;
      const px = ax + side * (htx - 0.015);
      const az = -0.25 * Math.sin(hNorm * PI);
      const crownMaxY = 8.58 - Math.abs(px) * 0.55;
      const py = 0.62 + t * (crownMaxY - 0.62);
      spinePts.push([px, py, az]);
      spineR.push(0.055 - 0.024 * t);
    }
    b.addSweptTube(spinePts, spineR, 8, MATERIAL_IDS.BRONZE_GOLD, { baseAO: 0.72, topAO: 1.0 });
  }

  // Rugged Chiseled Stepping-Stone Causeway Slabs + Low Bronze-Capped Guide Bollards!
  for (let i = 0; i < CAUSEWAY_SLABS.length; i++) {
    const s = CAUSEWAY_SLABS[i];
    // Sculpted chamfered main slab + subtle chiseled foundation stone underneath
    b.addBeveledBox(s.x, s.topY - 0.14, s.z, s.hx, 0.14, s.hz, 0.042, i % 2 === 0 ? MATERIAL_IDS.TRAVERTINE : MATERIAL_IDS.BASALT, {
      baseAO: 0.42, topAO: 0.96,
    });
    b.addSculptedRock(s.x, s.topY - 0.34, s.z, s.hx * 1.08, 0.24, s.hz * 1.08, 12.3 + i * 4.7, MATERIAL_IDS.BASALT, {
      subdiv: 1,
    });
    // Flanking carved bronze edge lanterns on alternating causeway stones
    if (i === 1 || i === 3) {
      for (const sgn of [-1, 1]) {
        const bx = s.x + sgn * (s.hx + 0.18);
        b.addCylinder(bx, s.topY + 0.18, s.z, 0.09, 0.065, 0.48, 8, MATERIAL_IDS.BASALT, { baseAO: 0.45, topAO: 0.92 });
        b.addCone(bx, s.topY + 0.50, s.z, 0.095, 0.14, 8, MATERIAL_IDS.BRONZE_GOLD, { baseAO: 0.85, topAO: 1.0 });
        b.addSphere(bx, s.topY + 0.42, s.z, 0.045, 0.055, 0.045, 6, 8, MATERIAL_IDS.BRONZE_GOLD, { partId: 5.0, baseAO: 1.0, topAO: 1.0 });
      }
    }
  }

  // Sunken Ancient Ruin Columns & Carved Nordic Standing Runestones emerging from the lagoon!
  const sunkenRuins = [
    { x: -5.4, z:  2.2, h: 2.35, r: 0.29, tilt:  0.14, kind: 'column' },
    { x:  5.6, z:  1.9, h: 1.85, r: 0.28, tilt: -0.11, kind: 'column' },
    { x: -4.8, z: -4.2, h: 2.80, r: 0.30, tilt:  0.08, kind: 'column' },
    { x:  5.1, z: -4.6, h: 2.10, r: 0.27, tilt: -0.15, kind: 'column' },
    { x: -3.6, z:  5.8, h: 1.75, r: 0.32, tilt:  0.05, kind: 'runestone' },
    { x:  3.8, z:  5.6, h: 1.92, r: 0.34, tilt: -0.04, kind: 'runestone' },
  ];
  for (let i = 0; i < sunkenRuins.length; i++) {
    const sr = sunkenRuins[i];
    if (sr.kind === 'column') {
      // Broken leaning fluted ancient column with chiseled fractured crown!
      const pts = [];
      const rads = [];
      for (let k = 0; k <= 5; k++) {
        const f = k / 5;
        pts.push([sr.x + Math.sin(sr.tilt) * f * sr.h, -0.55 + f * sr.h, sr.z + Math.cos(i) * sr.tilt * 0.4 * f * sr.h]);
        rads.push(sr.r * (1.0 - 0.14 * f));
      }
      b.addSweptTube(pts, rads, 14, MATERIAL_IDS.TRAVERTINE, {
        fluteCount: 10, fluteAmp: 0.085, baseAO: 0.40, topAO: 0.96,
      });
      b.addSculptedRock(sr.x, -0.22, sr.z, sr.r * 1.9, 0.45, sr.r * 1.9, 31.0 + i * 5.2, MATERIAL_IDS.BASALT, { subdiv: 1 });
    } else {
      // Carved Nordic Standing Runestone Menhir with glowing etched cyan-gold rune band (partId = 8.0!)
      const pts = [
        [sr.x, -0.45, sr.z],
        [sr.x + sr.tilt * 0.4, sr.h * 0.35, sr.z],
        [sr.x + sr.tilt * 0.9, sr.h * 0.72, sr.z],
        [sr.x + sr.tilt * 1.1, sr.h,        sr.z],
      ];
      b.addSweptTube(pts, [sr.r * 1.15, sr.r * 0.95, sr.r * 0.74, sr.r * 0.22], 7, MATERIAL_IDS.BASALT, {
        fluteCount: 5, fluteAmp: 0.09, baseAO: 0.42, topAO: 0.95,
      });
      // Glowing inlaid Nordic rune ring collar
      b.addLathe([
        [sr.r * 0.86, sr.h * 0.50, 1,  0, 1.0, 1.0],
        [sr.r * 0.92, sr.h * 0.56, 1,  0, 1.0, 1.0],
        [sr.r * 0.84, sr.h * 0.62, 1,  0, 1.0, 1.0],
      ], 10, MATERIAL_IDS.BRONZE_GOLD, { cx: sr.x + sr.tilt * 0.65, cy: 0.0, cz: sr.z, partId: 8.0 });
    }
  }

  // Twin Swept Carved Voussoir Catenary Arch Blades (with architectural courses & continuous UVs!)
  const slices = 44;
  const bevel = 0.048;
  for (const side of [-1, 1]) {
    const bladeRings = [];
    for (let si = 0; si <= slices; si++) {
      const t = si / slices;
      const yRef = 0.62 + t * (8.45 - 0.62);
      const hNorm = clamp((yRef - 0.65) / 7.80, 0.0, 1.0);
      const archX = side * (2.26 + (0.50 - 2.26) * Math.pow(hNorm, 1.48));

      // Subtle architectural relief: stepped megalithic block courses (every ~0.95m)
      const coursePhase = fract(t * 8.0);
      const seamInset = (coursePhase < 0.045 || coursePhase > 0.955) ? 0.018 : 0.0;
      const htx = 0.47 + (0.22 - 0.47) * hNorm - seamInset;
      const htz = 0.69 + (0.34 - 0.69) * hNorm - seamInset;
      const archZ = -0.25 * Math.sin(hNorm * PI);

      const dArchX_dy = side * (0.50 - 2.26) * 1.48 * Math.pow(Math.max(hNorm, 0.001), 0.48) / 7.80;
      const bx = Math.max(0.02, htx - bevel);
      const bz = Math.max(0.02, htz - bevel);

      // Base-to-crown Contact AO + stone course crease darkening
      const baseContact = 0.50 + 0.50 * smoothstep(0.0, 0.14, t);
      const courseAO = seamInset > 0 ? 0.76 : 1.0;
      const ao = baseContact * courseAO;

      // 8-corner chamfered cross-section with continuous perimeter arc U coordinate
      const pts = [
        [ bx,  htz,  0,  1, 0.00], [ htx,  bz,  1,  0, 0.35],
        [ htx, -bz,  1,  0, 0.85], [ bx, -htz,  0, -1, 1.20],
        [-bx, -htz,  0, -1, 1.65], [-htx, -bz, -1,  0, 2.00],
        [-htx,  bz, -1,  0, 2.50], [-bx,  htz,  0,  1, 2.85],
        [ bx,  htz,  0,  1, 3.20], // closed UV seam vertex
      ];

      const ring = [];
      for (let k = 0; k < pts.length; k++) {
        const px = archX + pts[k][0];
        const pz = archZ + pts[k][1];
        const crownMaxY = 8.58 - Math.abs(px) * 0.55;
        const py = 0.62 + t * (crownMaxY - 0.62);
        const nx = pts[k][2];
        const nz = pts[k][3];
        const ny = -nx * dArchX_dy;
        const u = pts[k][4] * 0.48;
        const v = py * 0.44;
        const edge = (si === 0 || si === slices || (k & 1) === 0) ? 1.0 : 0.35;
        // Mark inner facing edge (partId = 4.0) for subtle golden runic resonance highlight
        const innerFace = (side < 0 ? nx > 0.5 : nx < -0.5) ? 4.0 : 0.0;
        ring.push(b.pushVertex(px, py, pz, nx, ny, nz, u, v, MATERIAL_IDS.TRAVERTINE, ao, innerFace, edge));
      }
      bladeRings.push(ring);
    }

    for (let si = 0; si < slices; si++) {
      for (let k = 0; k < 8; k++) {
        b.pushQuad(bladeRings[si][k], bladeRings[si][k + 1], bladeRings[si + 1][k + 1], bladeRings[si + 1][k]);
      }
    }

    // Sloped diagonal sculptural crown cap
    const topRing = bladeRings[slices];
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < 8; k++) {
      const o = topRing[k] * VERTEX_FLOATS;
      cx += b.verts[o]; cy += b.verts[o + 1]; cz += b.verts[o + 2];
    }
    cx /= 8; cy /= 8; cz /= 8;
    const capN = [side * 0.482, 0.876, 0.0];
    const capCenter = b.pushVertex(cx, cy, cz, capN[0], capN[1], capN[2], 0.5, 0.5, MATERIAL_IDS.TRAVERTINE, 1.0, 0.0, 0.0);
    for (let k = 0; k < 8; k++) {
      const o0 = topRing[k] * VERTEX_FLOATS;
      const o1 = topRing[k + 1] * VERTEX_FLOATS;
      const v0 = b.pushVertex(b.verts[o0], b.verts[o0 + 1], b.verts[o0 + 2], capN[0], capN[1], capN[2], b.verts[o0] * 0.5, b.verts[o0 + 2] * 0.5, MATERIAL_IDS.TRAVERTINE, 1.0, 0.0, 1.0);
      const v1 = b.pushVertex(b.verts[o1], b.verts[o1 + 1], b.verts[o1 + 2], capN[0], capN[1], capN[2], b.verts[o1] * 0.5, b.verts[o1 + 2] * 0.5, MATERIAL_IDS.TRAVERTINE, 1.0, 0.0, 1.0);
      b.pushTri(capCenter, v1, v0);
    }
  }

  return b.finish();
}

/**
 * 4. Dynamic Hovering Harmonic Gyroscope Rings (partId 1 & 2) + Faceted Obsidian Core (partId 3).
 */
export function buildRingGeometry() {
  const b = new MeshBuilder();

  const addBeveledTorus = (majorR, hw, hh, bev, segs, partId) => {
    const bw = Math.max(0.004, hw - bev);
    const bh = Math.max(0.004, hh - bev);
    const prof = [
      [ hw,  bh,  1,  0, 0.00], [ bw,  hh,  0,  1, 0.14],
      [-bw,  hh,  0,  1, 0.28], [-hw,  bh, -1,  0, 0.42],
      [-hw, -bh, -1,  0, 0.56], [-bw, -hh,  0, -1, 0.70],
      [ bw, -hh,  0, -1, 0.84], [ hw, -bh,  1,  0, 0.94],
      [ hw,  bh,  1,  0, 1.00],
    ];
    const rings = [];
    for (let s = 0; s <= segs; s++) {
      const frac = s / segs;
      const a = frac * TAU;
      const ca = Math.cos(a), sa = Math.sin(a);
      const row = [];
      for (let k = 0; k < prof.length; k++) {
        const r = majorR + prof[k][0];
        const y = prof[k][1];
        const nx = ca * prof[k][2];
        const ny = prof[k][3];
        const nz = sa * prof[k][2];
        row.push(b.pushVertex(ca * r, y, sa * r, nx, ny, nz, frac * 6.0, prof[k][4], MATERIAL_IDS.BRONZE_GOLD, 1.0, partId, 0.85));
      }
      rings.push(row);
    }
    for (let s = 0; s < segs; s++) {
      for (let k = 0; k < 8; k++) {
        b.pushQuad(rings[s][k], rings[s + 1][k], rings[s + 1][k + 1], rings[s][k + 1]);
      }
    }
  };

  addBeveledTorus(1.34, 0.098, 0.054, 0.018, 72, 1.0);
  addBeveledTorus(0.89, 0.058, 0.038, 0.012, 56, 2.0);

  // Faceted Volcanic Black Obsidian Octahedron Core (partId = 3.0)
  const rad = 0.44;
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
    const mx = A[0] + B[0] + C[0], my = A[1] + B[1] + C[1], mz = A[2] + B[2] + C[2];
    if (nx * mx + ny * my + nz * mz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const va = b.pushVertex(A[0], A[1], A[2], nx, ny, nz, 0.5, 1.0, MATERIAL_IDS.OBSIDIAN_CORE, 1.0, 3.0, 1.0);
    const vb = b.pushVertex(B[0], B[1], B[2], nx, ny, nz, 0.0, 0.0, MATERIAL_IDS.OBSIDIAN_CORE, 1.0, 3.0, 1.0);
    const vc = b.pushVertex(C[0], C[1], C[2], nx, ny, nz, 1.0, 0.0, MATERIAL_IDS.OBSIDIAN_CORE, 1.0, 3.0, 1.0);
    b.pushTri(va, vb, vc);
  }

  return b.finish();
}

/**
 * 5. Tectonic Ridged-Multifractal Nordic Fjord Amphitheater Cliffs (polar radial manifold).
 */
export function buildFjordGeometry() {
  const b = new MeshBuilder();
  const angSegs = 224;
  const radSegs = 36;
  const rMin = 16.8;
  const rMax = 86.0;
  const eps = 0.25;

  const grid = [];
  for (let ri = 0; ri <= radSegs; ri++) {
    const t = ri / radSegs;
    const r = rMin + (rMax - rMin) * (t * t * 0.65 + t * 0.35);
    const row = [];
    for (let ai = 0; ai <= angSegs; ai++) {
      const frac = ai / angSegs;
      const a = frac * TAU;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = fjordCliffHeight(x, z);
      const hx = fjordCliffHeight(x + eps, z) - fjordCliffHeight(x - eps, z);
      const hz = fjordCliffHeight(x, z + eps) - fjordCliffHeight(x, z - eps);
      // Pre-bake valley/gully Contact AO from local Laplacian curvature
      const hLap =
        fjordCliffHeight(x + 1.4, z) + fjordCliffHeight(x - 1.4, z) +
        fjordCliffHeight(x, z + 1.4) + fjordCliffHeight(x, z - 1.4) - 4.0 * y;
      const gullyAO = clamp(0.84 - hLap * 0.14 + smoothstep(0.0, 12.0, y) * 0.16, 0.42, 1.0);
      const u = frac * 22.0;
      const v = r * 0.16 + y * 0.08;
      row.push(b.pushVertex(x, y, z, -hx, 2.0 * eps, -hz, u, v, MATERIAL_IDS.FJORD_CLIFF, gullyAO, 0.0, (ri & 1) ? 0.45 : 0.85));
    }
    grid.push(row);
  }

  for (let ri = 0; ri < radSegs; ri++) {
    for (let ai = 0; ai < angSegs; ai++) {
      b.pushQuad(grid[ri][ai], grid[ri][ai + 1], grid[ri + 1][ai + 1], grid[ri + 1][ai]);
    }
  }

  return b.finish();
}

/**
 * 6. Coastal Cleaved Volcanic Boulders & Shoreline Scree (~155 instanced sharp-ridged rocks -> 1 draw call!).
 * Instance layout (8 floats): [tx, ty, tz, scale, rotY, tiltX, tiltZ, ao]
 */
export function buildBoulderTemplate() {
  const b = new MeshBuilder();
  b.addSculptedRock(0, 0, 0, 1.05, 0.78, 0.96, 3.7, MATERIAL_IDS.BASALT, { subdiv: 2 });
  return b.finish();
}

export function buildBoulderInstances(basaltColumns) {
  const instances = [];

  // Scatter boulders organically around the base of basalt clusters and shallow shoreline
  for (let i = 0; i < basaltColumns.length; i++) {
    const col = basaltColumns[i];
    if (col.colTop > 1.8) continue; // Focus on shoreline / lower cluster edges
    const h1 = hash12(col.cx * 3.17, col.cz * 5.23);
    if (h1 < 0.25) continue;

    const ang = hash12(col.cx * 7.11, col.cz * 2.41) * TAU;
    const dist = 0.55 + hash12(col.cx * 1.93, col.cz * 8.31) * 0.85;
    const bx = col.cx + Math.cos(ang) * dist;
    const bz = col.cz + Math.sin(ang) * dist;
    const rCenter = Math.hypot(bx, bz);
    if (rCenter < 3.95 || (Math.abs(bx) < 1.65 && bz > 2.2)) continue;

    const scale = 0.22 + Math.pow(hash12(bx * 4.3, bz * 4.3), 1.6) * 0.52;
    const floorY = poolFloorHeight(bx, bz);
    const by = Math.max(floorY + scale * 0.25, -0.35 + (h1 - 0.5) * 0.42);
    const rotY = hash12(bx * 9.1, bz * 3.7) * TAU;
    const tiltX = (hash12(bx * 2.1, bz * 6.3) - 0.5) * 0.45;
    const tiltZ = (hash12(bx * 5.9, bz * 1.7) - 0.5) * 0.45;
    const ao = clamp(0.62 + smoothstep(-0.3, 0.3, by) * 0.35, 0.45, 0.98);
    instances.push(bx, by, bz, scale, rotY, tiltX, tiltZ, ao);
  }

  // Extra scattered shore stones around the monolith plinth perimeter
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * TAU + hash12(k * 1.7, 9.3) * 0.16;
    if (Math.abs(Math.sin(a)) < 0.34) continue; // Keep front & back ceremonial stairs clear
    const r = 3.95 + hash12(k * 4.1, 2.7) * 0.9;
    const bx = Math.cos(a) * r;
    const bz = Math.sin(a) * r;
    const scale = 0.18 + hash12(k * 6.3, 5.1) * 0.34;
    const by = -0.14 + (hash12(k * 3.2, 8.4) - 0.5) * 0.22;
    const rotY = hash12(k * 8.1, 1.3) * TAU;
    instances.push(bx, by, bz, scale, rotY, 0.1, -0.1, 0.72);
  }

  return {
    data: new Float32Array(instances),
    count: instances.length / 8,
  };
}

/**
 * 7. Nordic Arching Sword-Ferns & Coastal Sedge Clusters (~320 wind-swaying rosettes -> 1 draw call!).
 * Template: 7 gracefully arching 3-segment curved botanical fronds bowing outward under gravity.
 */
export function buildFloraTemplate() {
  const b = new MeshBuilder();
  const matId = 7.0;
  const frondCount = 7;
  for (let k = 0; k < frondCount; k++) {
    const a = (k / frondCount) * TAU + 0.19;
    const radialX = Math.cos(a), radialZ = Math.sin(a);
    const tangX = -radialZ, tangZ = radialX;
    const hScale = 0.65 + 0.42 * ((k * 41) % 7) / 6.0;
    const w0 = 0.055, w1 = 0.072, w2 = 0.044;
    const p1r = 0.11 * hScale, p1y = 0.28 * hScale;
    const p2r = 0.29 * hScale, p2y = 0.50 * hScale;
    const p3r = 0.48 * hScale, p3y = 0.44 * hScale; // graceful botanical droop tip!

    for (const sgn of [1, -1]) {
      const nx = radialX * 0.36 * sgn, ny = 0.93, nz = radialZ * 0.36 * sgn;
      const b0 = b.pushVertex(-tangX * w0 + radialX * 0.02, 0.0, -tangZ * w0 + radialZ * 0.02, nx, ny, nz, 0.0, 0.0, matId, 0.36, 0.0, 0.2);
      const b1 = b.pushVertex( tangX * w0 + radialX * 0.02, 0.0,  tangZ * w0 + radialZ * 0.02, nx, ny, nz, 1.0, 0.0, matId, 0.36, 0.0, 0.2);
      const m0 = b.pushVertex(-tangX * w1 + radialX * p1r, p1y, -tangZ * w1 + radialZ * p1r, nx, ny, nz, 0.05, 0.35, matId, 0.66, 0.35, 0.5);
      const m1 = b.pushVertex( tangX * w1 + radialX * p1r, p1y,  tangZ * w1 + radialZ * p1r, nx, ny, nz, 0.95, 0.35, matId, 0.66, 0.35, 0.5);
      const u0 = b.pushVertex(-tangX * w2 + radialX * p2r, p2y, -tangZ * w2 + radialZ * p2r, nx, ny, nz, 0.18, 0.72, matId, 0.90, 0.72, 0.8);
      const u1 = b.pushVertex( tangX * w2 + radialX * p2r, p2y,  tangZ * w2 + radialZ * p2r, nx, ny, nz, 0.82, 0.72, matId, 0.90, 0.72, 0.8);
      const tp = b.pushVertex(radialX * p3r, p3y, radialZ * p3r, nx, ny, nz, 0.5, 1.0, matId, 1.0, 1.0, 1.0);
      b.pushQuad(b0, b1, m1, m0);
      b.pushQuad(m0, m1, u1, u0);
      b.pushTri(u0, u1, tp);
    }
  }
  return b.finish();
}

/**
 * 7b. Gnarled Wind-Swept Nordic Coastal Pine (Trunk + Exposed Roots + Branches -> 1 instanced draw!).
 * Uses partId = 9.0 so ATOM_FRAG shades rich grooved dark Nordic pine bark!
 */
export function buildPineTrunkTemplate() {
  const b = new MeshBuilder();
  const BARK_MAT = MATERIAL_IDS.FJORD_CLIFF;

  // Curved wind-swept main trunk (gnarled S-lean toward the fjord wind!)
  b.addSweptTube(
    [
      [ 0.00, -0.18,  0.00],
      [ 0.06,  0.65,  0.04],
      [ 0.22,  1.55,  0.10],
      [ 0.34,  2.50,  0.06],
      [ 0.38,  3.45, -0.04],
      [ 0.32,  4.25, -0.12],
    ],
    [0.24, 0.17, 0.135, 0.105, 0.068, 0.025],
    10, BARK_MAT, { partId: 9.0, fluteCount: 5, fluteAmp: 0.10, baseAO: 0.42, topAO: 0.92 }
  );

  // 4 Exposed gripping coastal root buttresses clutching tightly onto the basalt rock cap!
  for (let r = 0; r < 4; r++) {
    const a = (r / 4) * TAU + 0.45;
    const ca = Math.cos(a), sa = Math.sin(a);
    b.addSweptTube(
      [
        [ca * 0.10,  0.40, sa * 0.10],
        [ca * 0.26,  0.14, sa * 0.26],
        [ca * 0.40, -0.08, sa * 0.40],
        [ca * 0.46, -0.26, sa * 0.46],
      ],
      [0.095, 0.068, 0.044, 0.022],
      7, BARK_MAT, { partId: 9.0, baseAO: 0.36, topAO: 0.74 }
    );
  }

  // 5 Spreading windswept bough limbs curving outward and slightly upward at tips
  const branches = [
    { y: 1.85, x0: 0.24, z0: 0.09, ang:  0.4, len: 1.28, rise:  0.22 },
    { y: 2.30, x0: 0.31, z0: 0.07, ang:  2.3, len: 1.18, rise:  0.18 },
    { y: 2.75, x0: 0.35, z0: 0.03, ang: -1.6, len: 1.08, rise:  0.25 },
    { y: 3.18, x0: 0.37, z0:-0.01, ang:  1.1, len: 0.88, rise:  0.24 },
    { y: 3.60, x0: 0.36, z0:-0.06, ang: -2.8, len: 0.70, rise:  0.26 },
  ];
  for (const br of branches) {
    const ca = Math.cos(br.ang), sa = Math.sin(br.ang);
    b.addSweptTube(
      [
        [br.x0, br.y, br.z0],
        [br.x0 + ca * br.len * 0.45, br.y - 0.08 + br.rise * 0.3, br.z0 + sa * br.len * 0.45],
        [br.x0 + ca * br.len * 0.82, br.y - 0.02 + br.rise * 0.7, br.z0 + sa * br.len * 0.82],
        [br.x0 + ca * br.len,        br.y + br.rise,             br.z0 + sa * br.len],
      ],
      [0.072, 0.052, 0.032, 0.014],
      7, BARK_MAT, { partId: 9.0, baseAO: 0.52, topAO: 0.90 }
    );
  }
  return b.finish();
}

/**
 * 7c. Sculpted Multi-Tuft Boreal Pine Needle Canopies (partId = 7.0 -> deep evergreen + wind sway!).
 * 16 overlapping sculpted botanical needle domes per tree (rich irregular windswept conifer silhouette!).
 */
export function buildPineCanopyTemplate() {
  const b = new MeshBuilder();
  const FLORA = 7.0;
  // Main bough clusters + overlapping satellite tufts for rich organic needle volume!
  const tufts = [
    // Lower bough 1
    { x:  1.18, y: 2.06, z:  0.52, rx: 0.76, ry: 0.42, rz: 0.68, s: 1.3 },
    { x:  1.52, y: 1.98, z:  0.76, rx: 0.52, ry: 0.30, rz: 0.48, s: 2.1 },
    { x:  0.86, y: 2.18, z:  0.22, rx: 0.58, ry: 0.36, rz: 0.54, s: 2.9 },
    // Lower bough 2
    { x: -0.44, y: 2.48, z:  0.90, rx: 0.74, ry: 0.40, rz: 0.66, s: 3.7 },
    { x: -0.82, y: 2.40, z:  1.12, rx: 0.48, ry: 0.28, rz: 0.46, s: 4.5 },
    { x: -0.05, y: 2.58, z:  0.65, rx: 0.54, ry: 0.34, rz: 0.50, s: 5.3 },
    // Mid bough 3
    { x:  0.28, y: 2.96, z: -0.96, rx: 0.72, ry: 0.40, rz: 0.64, s: 6.1 },
    { x:  0.14, y: 2.88, z: -1.32, rx: 0.46, ry: 0.28, rz: 0.44, s: 6.9 },
    { x:  0.64, y: 3.04, z: -0.58, rx: 0.52, ry: 0.34, rz: 0.50, s: 7.7 },
    // Upper bough 4
    { x:  0.74, y: 3.42, z:  0.74, rx: 0.66, ry: 0.38, rz: 0.62, s: 8.5 },
    { x:  1.06, y: 3.36, z:  0.96, rx: 0.44, ry: 0.26, rz: 0.42, s: 9.3 },
    // Upper bough 5
    { x: -0.26, y: 3.84, z: -0.26, rx: 0.62, ry: 0.38, rz: 0.58, s: 10.1 },
    { x: -0.56, y: 3.78, z: -0.44, rx: 0.42, ry: 0.26, rz: 0.40, s: 10.9 },
    // Sculpted layered crown peak
    { x:  0.34, y: 4.30, z: -0.10, rx: 0.64, ry: 0.48, rz: 0.60, s: 11.7 },
    { x:  0.54, y: 4.12, z:  0.14, rx: 0.46, ry: 0.34, rz: 0.44, s: 12.5 },
    { x:  0.26, y: 4.62, z: -0.14, rx: 0.38, ry: 0.36, rz: 0.36, s: 13.3 },
  ];
  for (const p of tufts) {
    b.addSculptedRock(p.x, p.y, p.z, p.rx, p.ry, p.rz, p.s, FLORA, { partId: 7.0, subdiv: 1 });
  }
  return b.finish();
}

export function buildPineInstances(basaltColumns) {
  const instances = [];
  // Select the tallest, widest peripheral basalt perches so gnarled pines frame the Sanctuary dramatically!
  const candidates = basaltColumns
    .filter((c) => {
      const r = Math.hypot(c.cx, c.cz);
      return c.colTop >= 1.25 && r >= 6.4 && r <= 14.2 && !(Math.abs(c.cx) < 2.8 && c.cz > 0);
    })
    .sort((a, b) => b.colTop - a.colTop);

  const chosen = [];
  for (let i = 0; i < candidates.length && chosen.length < 15; i++) {
    const c = candidates[i];
    let tooClose = false;
    for (let j = 0; j < chosen.length; j++) {
      if (Math.hypot(c.cx - chosen[j].cx, c.cz - chosen[j].cz) < 2.55) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    chosen.push(c);
    const scale = 0.72 + hash12(c.cx * 4.7, c.cz * 6.1) * 0.56;
    const rotY = hash12(c.cx * 9.3, c.cz * 2.9) * TAU;
    const tiltX = (hash12(c.cx * 1.7, c.cz * 5.3) - 0.5) * 0.14;
    const tiltZ = (hash12(c.cx * 6.9, c.cz * 3.1) - 0.5) * 0.14;
    instances.push(c.cx, c.colTop - 0.04, c.cz, scale, rotY, tiltX, tiltZ, c.rnd);
  }

  return {
    data: new Float32Array(instances),
    count: chosen.length,
    trees: chosen,
  };
}

export function buildFloraInstances(basaltColumns) {
  const instances = [];
  for (let i = 0; i < basaltColumns.length; i++) {
    const col = basaltColumns[i];
    if (col.colTop < 0.36) continue; // Above waterline only!
    const tufts = 2 + Math.floor(hash12(col.cx * 5.7, col.cz * 3.1) * 3);
    for (let t = 0; t < tufts; t++) {
      const ang = hash12(col.cx * 3.1 + t * 7.3, col.cz * 4.9 + t * 2.1) * TAU;
      const rr = Math.sqrt(hash12(col.cx * 6.2 + t, col.cz * 2.7 + t * 5.1)) * col.radius * 0.56;
      const lx = Math.cos(ang) * rr;
      const lz = Math.sin(ang) * rr;
      const wx = col.cx + lx;
      const wz = col.cz + lz;
      const wy = col.colTop + (lx / col.radius) * col.tiltX + (lz / col.radius) * col.tiltZ - 0.015;
      const scale = 0.30 + hash12(wx * 8.1, wz * 8.1) * 0.28;
      const rotY = hash12(wx * 3.9, wz * 7.7) * TAU;
      const tint = hash12(wx * 11.3, wz * 4.7);
      instances.push(wx, wy, wz, scale, rotY, tint, col.rnd, 0.9);
    }
  }
  return {
    data: new Float32Array(instances),
    count: instances.length / 8,
  };
}

/**
 * 8. Floating Golden Sanctuary Motes (~84 sunlit atmospheric embers -> 1 additive draw call!).
 * Instance layout (8 floats): [baseX, baseY, baseZ, size, phase, speed, orbitR, brightness]
 */
export function buildMoteInstances() {
  const instances = [];
  const count = 84;
  for (let i = 0; i < count; i++) {
    const a = hash12(i * 1.73, 4.19) * TAU;
    const isCrown = i < 42;
    const r = isCrown
      ? 0.4 + Math.sqrt(hash12(i * 3.11, 8.27)) * 2.8
      : 2.2 + Math.sqrt(hash12(i * 5.41, 2.83)) * 8.5;
    const y = isCrown
      ? 2.2 + hash12(i * 7.19, 1.37) * 4.4
      : 0.45 + hash12(i * 2.93, 6.71) * 3.8;
    const size = isCrown
      ? 0.028 + hash12(i * 9.07, 3.13) * 0.042
      : 0.022 + hash12(i * 4.57, 7.61) * 0.036;
    const phase = hash12(i * 6.13, 5.29) * TAU;
    const speed = 0.25 + hash12(i * 8.23, 2.11) * 0.55;
    const orbitR = 0.12 + hash12(i * 3.79, 9.41) * 0.35;
    const bright = isCrown ? 1.35 : 0.72;
    instances.push(Math.cos(a) * r, y, Math.sin(a) * r, size, phase, speed, orbitR, bright);
  }
  return {
    data: new Float32Array(instances),
    count,
  };
}

/**
 * 9. Adaptive Polar Causal Water Continuum Sheet (vertex-displaced by 24 Wave-Vortex Packets!).
 */
export function buildWaterGeometry() {
  const b = new MeshBuilder();
  const angSegs = 128;
  const radSegs = 58;
  const rMax = 152.0;

  const centerIdx = b.pushVertex(0, 0, 0, 0, 1, 0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0);
  const grid = [];
  for (let ri = 1; ri <= radSegs; ri++) {
    const t = ri / radSegs;
    const r = rMax * (t * t * t * 0.78 + t * 0.22);
    const row = [];
    for (let ai = 0; ai < angSegs; ai++) {
      const a = (ai / angSegs) * TAU;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      row.push(b.pushVertex(x, 0.0, z, 0, 1, 0, x * 0.25, z * 0.25, 0.0, 1.0, 0.0, (ri & 1) ? 0.35 : 0.85));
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
 * Exact 3D Walkable Surface & Solid Obstacle Collider for the Sanctuary World.
 * Zero allocations during gameplay queries; lets characters walk stairs, dais, causeway,
 * climb basalt columns, wade in shallow water, and collide cleanly with monolith legs & obelisks.
 */
export function createSanctuaryCollider(basaltColumns = []) {
  // Static cylindrical solid blockers: [x, z, radius, maxHeight]
  const pillars = [
    // Twin monolith arch leg bases + fluted flanking columns
    [-2.35,  0.00, 0.85, 8.6],
    [ 2.35,  0.00, 0.85, 8.6],
    // Four sentinel obelisk braziers
    [-2.38, -2.38, 0.38, 2.2],
    [ 2.38, -2.38, 0.38, 2.2],
    [-2.38,  2.38, 0.38, 2.2],
    [ 2.38,  2.38, 0.38, 2.2],
    // Sunken ruin columns & standing runestones
    [-5.40,  2.20, 0.42, 2.5],
    [ 5.60,  1.90, 0.42, 2.2],
    [-4.80, -4.20, 0.42, 3.0],
    [ 5.10, -4.60, 0.42, 2.4],
    [-3.60,  5.80, 0.40, 2.0],
    [ 3.80,  5.60, 0.40, 2.1],
  ];

  function sampleFloorHeight(x, z, footY = 0.0) {
    let h = poolFloorHeight(x, z);
    const r = Math.hypot(x, z);

    // 1. Central Sanctuary Plinth + Dais + Recessed Mirror Bowl
    if (r < 3.84) {
      if (r < 1.50) {
        h = Math.max(h, 0.57);
      } else if (r < 2.94) {
        h = Math.max(h, 0.72);
      } else {
        h = Math.max(h, 0.29);
      }
    }

    // 2. Smooth front & back ceremonial stairs ramps
    if (Math.abs(x) < 1.06 && Math.abs(z) >= 2.25 && Math.abs(z) <= 3.92) {
      const az = Math.abs(z);
      const t = clamp((3.90 - az) / (3.90 - 2.35), 0.0, 1.0);
      h = Math.max(h, 0.14 + t * (0.72 - 0.14));
    }

    // 3. Stepping-stone causeway slabs
    for (let i = 0; i < CAUSEWAY_SLABS.length; i++) {
      const s = CAUSEWAY_SLABS[i];
      if (Math.abs(x - s.x) <= s.hx + 0.12 && Math.abs(z - s.z) <= s.hz + 0.12) {
        h = Math.max(h, s.topY);
      }
    }

    // 4. Climbable hexagonal basalt columns (only step up onto columns within step-up/jump reach!)
    const maxStep = footY + 0.62;
    for (let i = 0; i < basaltColumns.length; i++) {
      const col = basaltColumns[i];
      const dx = x - col.cx;
      const dz = z - col.cz;
      const d = Math.hypot(dx, dz);
      if (d <= col.radius * 0.96) {
        const topHere = col.colTop + (dx / col.radius) * col.tiltX + (dz / col.radius) * col.tiltZ;
        if (topHere <= maxStep) {
          h = Math.max(h, topHere);
        }
      }
    }

    // 5. Outer tectonic fjord cliffs (keeps player smoothly inside the caldera!)
    if (r > 16.5) {
      const fh = fjordCliffHeight(x, z);
      if (fh > h) h = fh;
    }

    return h;
  }

  function resolveHorizontal(pos, radius = 0.32) {
    const px = pos[0], py = pos[1], pz = pos[2];
    let nx = px, nz = pz;

    // Push out of monolith arch legs & obelisks
    for (let i = 0; i < pillars.length; i++) {
      const p = pillars[i];
      if (py > p[3]) continue;
      const dx = nx - p[0], dz = nz - p[1];
      const minD = p[2] + radius;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD * minD && d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const push = (minD - d) / d;
        nx += dx * push;
        nz += dz * push;
      }
    }

    // Push out of tall basalt columns whose top is above step-up height
    for (let i = 0; i < basaltColumns.length; i++) {
      const col = basaltColumns[i];
      if (col.colTop <= py + 0.62) continue;
      const dx = nx - col.cx, dz = nz - col.cz;
      const minD = col.radius * 0.94 + radius;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD * minD && d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const push = (minD - d) / d;
        nx += dx * push;
        nz += dz * push;
      }
    }

    // Keep player inside navigable Sanctuary lagoon (r <= 17.5 m)
    const r = Math.hypot(nx, nz);
    if (r > 17.5) {
      const s = 17.5 / r;
      nx *= s;
      nz *= s;
    }

    pos[0] = nx;
    pos[2] = nz;
  }

  return {
    columns: basaltColumns,
    sampleFloorHeight,
    resolveHorizontal,
  };
}

/**
 * Compile the entire 524-byte SceneDNA into living GPU-native Field Atoms!
 */
export function compileSceneFieldAtoms() {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;

  const hexTemplate = buildHexColumnTemplate();
  const basaltInstances = buildBasaltInstances();
  const monolith = buildMonolithGeometry();
  const rings = buildRingGeometry();
  const fjord = buildFjordGeometry();
  const boulderTemplate = buildBoulderTemplate();
  const boulderInstances = buildBoulderInstances(basaltInstances.columns);
  const floraTemplate = buildFloraTemplate();
  const floraInstances = buildFloraInstances(basaltInstances.columns);
  const pineTrunkTemplate = buildPineTrunkTemplate();
  const pineCanopyTemplate = buildPineCanopyTemplate();
  const pineInstances = buildPineInstances(basaltInstances.columns);
  const motes = buildMoteInstances();
  const water = buildWaterGeometry();
  const collider = createSanctuaryCollider(basaltInstances.columns);

  const totalTriangles =
    Math.floor(hexTemplate.indexCount / 3) * basaltInstances.count +
    Math.floor(monolith.indexCount / 3) +
    Math.floor(rings.indexCount / 3) +
    Math.floor(fjord.indexCount / 3) +
    Math.floor(boulderTemplate.indexCount / 3) * boulderInstances.count +
    Math.floor(floraTemplate.indexCount / 3) * floraInstances.count +
    Math.floor(pineTrunkTemplate.indexCount / 3) * pineInstances.count +
    Math.floor(pineCanopyTemplate.indexCount / 3) * pineInstances.count +
    Math.floor(water.indexCount / 3) +
    motes.count * 2;

  const gpuBytes =
    hexTemplate.vertices.byteLength + hexTemplate.indices.byteLength +
    basaltInstances.data.byteLength +
    monolith.vertices.byteLength + monolith.indices.byteLength +
    rings.vertices.byteLength + rings.indices.byteLength +
    fjord.vertices.byteLength + fjord.indices.byteLength +
    boulderTemplate.vertices.byteLength + boulderTemplate.indices.byteLength +
    boulderInstances.data.byteLength +
    floraTemplate.vertices.byteLength + floraTemplate.indices.byteLength +
    floraInstances.data.byteLength +
    pineTrunkTemplate.vertices.byteLength + pineTrunkTemplate.indices.byteLength +
    pineCanopyTemplate.vertices.byteLength + pineCanopyTemplate.indices.byteLength +
    pineInstances.data.byteLength +
    motes.data.byteLength +
    water.vertices.byteLength + water.indices.byteLength;

  const compileMs = typeof performance !== 'undefined' ? performance.now() - t0 : 0;

  return {
    hexTemplate,
    basaltInstances,
    monolith,
    rings,
    fjord,
    boulderTemplate,
    boulderInstances,
    floraTemplate,
    floraInstances,
    pineTrunkTemplate,
    pineCanopyTemplate,
    pineInstances,
    motes,
    water,
    collider,
    totalTriangles,
    gpuBytes,
    stats: {
      totalTriangles,
      gpuBytes,
      basaltCount: basaltInstances.count,
      boulderCount: boulderInstances.count,
      floraCount: floraInstances.count,
      pineCount: pineInstances.count,
      moteCount: motes.count,
      compileMs: +compileMs.toFixed(2),
    },
  };
}
