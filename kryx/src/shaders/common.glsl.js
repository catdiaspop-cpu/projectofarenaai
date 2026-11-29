// KRYX Shared GLSL ES 3.00 Continuum Library
// Pure mathematics: Scene DNA Geometry, Hexagonal Basalt Fields, Scale-Renormalized Cone Algebra,
// Analytical Causal Wave-Vortex Optics & Caustics, Physical Rayleigh/Mie Sky, World Radiance Atlas.

export const FULLSCREEN_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const COMMON_GLSL = `
const float PI = 3.14159265359;
const float TAU = 6.28318530718;
const int MAX_WAVES = 24;

// World Radiance Cache 3D Atlas Domain: 64 x 32 x 64 = 131,072 Light Atoms (512x256, 8x4 tiles)
const vec3 RAD_MIN = vec3(-20.0, -2.5, -20.0);
const vec3 RAD_SIZE = vec3(40.0, 16.0, 40.0);

// Material IDs matching arena.js
const float MAT_BASALT = 1.0;
const float MAT_TRAVERTINE = 2.0;
const float MAT_BRONZE = 3.0;
const float MAT_FLOOR = 4.0;
const float MAT_CLIFF = 5.0;
const float MAT_OBSIDIAN = 6.0;

// ---- Fast Hash & Analytical Noise (zero textures, zero VRAM lookups) ----

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

// Smooth value noise with analytical gradient in 2D
vec3 noise2DGrad(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);

  float a = hash12(i + vec2(0.0, 0.0));
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));

  float k0 = a;
  float k1 = b - a;
  float k2 = c - a;
  float k3 = a - b - c + d;

  float val = k0 + k1 * u.x + k2 * u.y + k3 * u.x * u.y;
  vec2 grad = du * vec2(k1 + k3 * u.y, k2 + k3 * u.x);
  return vec3(val, grad);
}

// Smooth 3D value noise (used ONLY at surface hit for Scale-Renormalized Cone Algebra, never inside march loop!)
float noise3D(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);

  float n000 = hash13(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  float nxy0 = mix(nx00, nx10, f.y);
  float nxy1 = mix(nx01, nx11, f.y);
  return mix(nxy0, nxy1, f.z);
}

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

// ---- Exact Analytical SDF Primitives ----

float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

float sdCylinder(vec3 p, float r, float h) {
  vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, h);
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

float sdOctahedron(vec3 p, float s) {
  p = abs(p);
  return (p.x + p.y + p.z - s) * 0.57735027;
}

float sdHexPrism2D(vec2 p, float r) {
  const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
  p = abs(p);
  p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
  p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
  return length(p) * sign(p.y);
}

// Exact beveled rectangular-profile torus for the Resonant Gyroscope Rings
float sdBeveledRing(vec3 p, float majorR, float halfW, float halfH, float bevel) {
  vec2 q = vec2(length(p.xz) - majorR, p.y);
  vec2 d = abs(q) - vec2(halfW - bevel, halfH - bevel);
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - bevel;
}

// Exact analytical Hexagonal Tiling -> returns (localOffset.xy, cellCenter.xy)
vec4 hexTile(vec2 p) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
  vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
  return (dot(h.xy, h.xy) < dot(h.zw, h.zw))
    ? vec4(h.xy, hC.xy * s)
    : vec4(h.zw, (hC.zw + 0.5) * s);
}

vec2 opMin(vec2 a, vec2 b) {
  return (a.x < b.x) ? a : b;
}

// ---- Scene DNA: "Obsidian Tide Sanctuary" ----
// Ultra-fast Lipschitz-safe SDF (NO heavy 3D fBM inside the raymarch loop!)

float basaltClusterEnvelope(vec2 xz) {
  // Four natural volcanic headland clusters framing the sanctuary mirror pool
  float c1 = 1.0 - smoothstep(0.9, 3.6, length(xz - vec2(-6.1, 4.6)));  // Left foreground hero cluster
  float c2 = 1.0 - smoothstep(0.8, 3.3, length(xz - vec2(6.3, 4.3)));   // Right foreground pier
  float c3 = 1.0 - smoothstep(1.2, 4.4, length(xz - vec2(-8.2, -3.7))); // Left midground sentinel
  float c4 = 1.0 - smoothstep(1.2, 4.3, length(xz - vec2(8.4, -3.4)));  // Right midground sentinel
  float c5 = 1.0 - smoothstep(0.7, 2.5, length(xz - vec2(-3.9, 8.8)));  // Foreground left bank
  float c6 = 1.0 - smoothstep(0.7, 2.5, length(xz - vec2(4.4, 8.4)));   // Foreground right bank

  float h = 0.0;
  h = max(h, c1 * 2.55);
  h = max(h, c2 * 2.15);
  h = max(h, c3 * 4.35);
  h = max(h, c4 * 4.05);
  h = max(h, c5 * 1.35);
  h = max(h, c6 * 1.20);
  return h;
}

float fjordCliffHeight(vec2 xz) {
  float r = length(xz);
  if (r < 17.0) return -3.0;
  float ang = atan(xz.x, -xz.y); // 0 = -Z (sunlit fjord gateway)
  // Wide dramatic sunlit fjord sea-channel aligned with the golden horizon (-X, -Z)
  float gateway = smoothstep(0.24, 0.85, abs(ang + 0.48));
  float ring = smoothstep(17.5, 34.0, r);
  // Sharp jagged Nordic volcanic ridge profile (ridged multifractal harmonics)
  float r1 = 1.0 - abs(sin(ang * 4.5 + 0.65));
  float r2 = 1.0 - abs(sin(ang * 9.5 - r * 0.16 + 1.2));
  float r3 = 1.0 - abs(cos(ang * 19.0 + r * 0.29));
  float crag = 0.25 + 0.45 * r1 * r1 + 0.28 * r2 * r2 + 0.14 * r3;
  float rawH = ring * gateway * (8.5 + 15.5 * crag);
  // Crisp volcanic basalt strata ledges
  float terraced = rawH - 0.34 * sin(rawH * 2.3);
  return terraced - 1.5;
}

float poolFloorHeight(vec2 xz) {
  float r = length(xz);
  // Shallow terraced basin around sanctuary & submerged stepped ceremonial causeway
  float basin = mix(-0.62, -2.35, smoothstep(3.4, 15.5, r));
  // Submerged carved stepping-stone causeway leading from foreground (+Z) to plinth
  float causewayMask = (1.0 - smoothstep(1.15, 1.85, abs(xz.x)))
                     * smoothstep(2.9, 3.8, xz.y)
                     * (1.0 - smoothstep(9.2, 11.0, xz.y));
  float stepHeight = -0.14 + 0.04 * smoothstep(0.3, 0.7, sin(xz.y * 3.6));
  // Subtle sandy ripple undulation on floor
  float sand = 0.045 * sin(xz.x * 1.7 + xz.y * 1.1) * cos(xz.y * 1.9 - xz.x * 0.7);
  // Concentric submerged stone ring around the plinth
  float ringBench = (1.0 - smoothstep(0.0, 1.3, abs(r - 4.7))) * 0.28;
  return max(basin + sand + ringBench, mix(basin, stepHeight, causewayMask));
}

// Primary solid geometry distance field (excludes water plane y=0 which is traced analytically)
vec2 mapSolid(vec3 p, float ringAngle) {
  vec2 res = vec2(1e5, 0.0);

  // 1. Submerged Pool Floor + Stepped Causeway
  float floorY = poolFloorHeight(p.xz);
  res = opMin(res, vec2((p.y - floorY) * 0.82, MAT_FLOOR));

  // 2. Central Sanctuary Plinth & Twin Swept Monolith Arch (bounded within r < 5.5m, y < 10.0m)
  float rCenter = length(p.xz);
  if (rCenter < 6.2 && p.y < 10.5 && p.y > -2.4) {
    // Tier 1: Dark basalt submerged foundation plinth
    float dBase = sdCylinder(p - vec3(0.0, -0.58, 0.0), 3.72, 0.86) - 0.05;
    // Radial water-spillway notches on tier 1
    float ang = atan(p.z, p.x);
    float notch = abs(sin(ang * 4.0));
    dBase += 0.03 * smoothstep(0.95, 1.0, notch) * smoothstep(-0.2, 0.28, p.y);
    res = opMin(res, vec2(dBase, MAT_BASALT));

    // Tier 2: Warm carved travertine upper sanctuary dais
    float dDais = sdCylinder(p - vec3(0.0, 0.44, 0.0), 2.90, 0.27) - 0.045;
    // Recessed shallow reflection mirror bowl on top of dais
    float dBowl = sdCylinder(p - vec3(0.0, 0.78, 0.0), 1.55, 0.16) - 0.03;
    dDais = max(dDais, -dBowl);
    res = opMin(res, vec2(dDais, MAT_TRAVERTINE));

    // Four carved monolithic ceremonial stairs at front (+Z) & back (-Z)
    vec3 ps = vec3(abs(p.x), p.y, abs(p.z));
    float dStep1 = sdBox(ps - vec3(0.0, 0.18, 3.25), vec3(1.05, 0.18, 0.55)) - 0.03;
    float dStep2 = sdBox(ps - vec3(0.0, 0.42, 2.75), vec3(0.92, 0.20, 0.42)) - 0.03;
    res = opMin(res, vec2(min(dStep1, dStep2), MAT_TRAVERTINE));

    // Twin Swept Monumental Monolith Arch Blades (catenary curve with keystone light slit!)
    if (p.y > 0.35 && p.y < 9.6) {
      float hNorm = clamp((p.y - 0.65) / 7.75, 0.0, 1.0);
      // Graceful inward sweep leaving dramatic 0.26m vertical light slit at top!
      float archX = mix(2.26, 0.52, pow(hNorm, 1.48));
      float halfThickX = mix(0.46, 0.22, hNorm);
      float halfThickZ = mix(0.68, 0.34, hNorm);
      // Slight sculptural backward lean at crown for heroic silhouette
      float archZ = -0.25 * sin(hNorm * PI);

      vec3 pa = vec3(abs(p.x) - archX, p.y - 4.52, p.z - archZ);
      // Architectural vertical fluting grooves on the stone faces
      float flute = 0.018 * sin(pa.z * 16.0) * smoothstep(0.05, 0.15, hNorm) * (1.0 - smoothstep(0.88, 0.98, hNorm));
      // Horizontal architectural block joints
      float joint = 0.012 * smoothstep(0.92, 1.0, cos(p.y * 5.2));
      float dArch = sdBox(pa, vec3(halfThickX, 3.92, halfThickZ)) - 0.045 + flute + joint;
      // Cut diagonal chamfer near upper crown
      float dCrownCut = (abs(p.x) * 0.55 + (p.y - 8.55)) * 0.72;
      dArch = max(dArch, dCrownCut);
      // Use conservative step scale (0.72) because archX varies with y
      res = opMin(res, vec2(dArch * 0.72, MAT_TRAVERTINE));
    }

    // Four low carved dark basalt sentinel pedestals around plinth perimeter
    vec2 pCorner = abs(p.xz) - vec2(2.38, 2.38);
    float dPillar = sdBox(vec3(pCorner.x, p.y - 0.92, pCorner.y), vec3(0.24, 0.76, 0.24)) - 0.035;
    res = opMin(res, vec2(dPillar, MAT_BASALT));

    // Hovering Harmonic Gyroscope Ring & Obsidian Core at (0, 4.35, 0)
    vec3 pr = p - vec3(0.0, 4.35, 0.0);
    float rRingBound = length(pr);
    if (rRingBound < 2.2) {
      // Outer burnished bronze-gold beveled ring
      vec3 pr1 = pr;
      pr1.xz = rot2(ringAngle) * pr1.xz;
      pr1.yz = rot2(0.36) * pr1.yz;
      float dRing1 = sdBeveledRing(pr1, 1.32, 0.095, 0.052, 0.018);

      // Inner counter-tilted harmonic gold ring
      vec3 pr2 = pr;
      pr2.xz = rot2(-ringAngle * 1.55 + 0.8) * pr2.xz;
      pr2.xy = rot2(0.62) * pr2.xy;
      float dRing2 = sdBeveledRing(pr2, 0.88, 0.055, 0.036, 0.012);
      res = opMin(res, vec2(min(dRing1, dRing2), MAT_BRONZE));

      // Central suspended faceted dark obsidian core
      vec3 po = pr;
      po.xz = rot2(ringAngle * 0.75 + 0.35) * po.xz;
      po.yz = rot2(0.25) * po.yz;
      float dCore = sdOctahedron(po, 0.42) - 0.018;
      res = opMin(res, vec2(dCore, MAT_OBSIDIAN));
    } else {
      res = opMin(res, vec2(rRingBound - 1.55, MAT_BRONZE));
    }
  }

  // 3. O(1) Analytical Hexagonal Volcanic Basalt Columns (Reynisfjara / Giant's Causeway)
  if (rCenter > 2.8 && rCenter < 15.5 && p.y < 5.8 && p.y > -2.0) {
    float env = basaltClusterEnvelope(p.xz);
    if (env > 0.02) {
      // Conservative upper height envelope of this cell + immediate neighbors (fast air skip above columns!)
      float maxColY = (env + 1.45) * 1.20;
      if (p.y > maxColY + 0.15) {
        res = opMin(res, vec2(p.y - maxColY, MAT_BASALT));
      } else {
        const float HEX_SCALE = 0.76;
        vec4 ht = hexTile(p.xz * HEX_SCALE);
        vec2 cellWorld = ht.zw / HEX_SCALE;
        float cellEnv = basaltClusterEnvelope(cellWorld);

        // Deterministic volcanic height per hex column + organic slight top bevel tilt
        float rnd = hash12(ht.zw * 1.37 + 7.13);
        float colTop = cellEnv * (0.58 + 0.56 * rnd) - 0.22;
        float tilt = (hash12(ht.zw * 2.91) - 0.5) * 0.14 * ht.x + (hash12(ht.zw * 4.17) - 0.5) * 0.14 * ht.y;

        // Exact hexagonal column SDF inside cell
        float dHex2D = sdHexPrism2D(ht.xy, 0.445) / HEX_SCALE;
        float dTop = p.y - (colTop + tilt);
        vec2 qCol = vec2(dHex2D, dTop);
        float dCol = length(max(qCol, 0.0)) + min(max(qCol.x, qCol.y), 0.0) - 0.036;

        // Artifact-free neighbor boundary step:
        // Exact dCol near real rock (<0.055m), smooth 0.055m border hop in open air -> ZERO false air hits & ZERO slicing!
        float hexApothem = max(abs(ht.x), dot(abs(ht.xy), vec2(0.5, 0.8660254)));
        float distToCellEdge = max(0.0, 0.50 - hexApothem) / HEX_SCALE;
        float safeBasalt = (dCol < 0.055) ? dCol : min(dCol, max(distToCellEdge, 0.055));
        res = opMin(res, vec2(safeBasalt, MAT_BASALT));
      }
    }
  }

  // 4. Sweeping Background Volcanic Fjord Amphitheater Cliffs (r > 17m)
  if (rCenter > 15.5) {
    float cliffY = fjordCliffHeight(p.xz);
    float dCliff = (p.y - cliffY) * 0.36;
    res = opMin(res, vec2(dCliff, MAT_CLIFF));
  }

  return res;
}

// Fast central-difference tetrahedron normal (4 evaluations, unbiased)
vec3 calcSolidNormal(vec3 p, float eps, float ringAngle) {
  const vec2 e = vec2(1.0, -1.0);
  return normalize(
    e.xyy * mapSolid(p + e.xyy * eps, ringAngle).x +
    e.yyx * mapSolid(p + e.yyx * eps, ringAngle).x +
    e.yxy * mapSolid(p + e.yxy * eps, ringAngle).x +
    e.xxx * mapSolid(p + e.xxx * eps, ringAngle).x
  );
}

// ---- Analytical Causal Wave-Vortex Field (Zero Particles!) ----
// Returns vec4(height, dh/dx, dh/dz, laplacian) for exact water normals, foam & refracted caustics!
vec4 evalCausalWater(
  vec2 xz,
  float time,
  float breeze,
  int waveCount,
  vec4 waveA[MAX_WAVES],
  vec4 waveB[MAX_WAVES]
) {
  float h = 0.0;
  vec2 grad = vec2(0.0);
  float lap = 0.0;

  // Optional gentle equilibrium capillary breeze (0 when pure mirror Cold Sleep enabled)
  if (breeze > 0.001) {
    float b = breeze * 0.014;
    vec2 k1 = vec2(1.35, 0.82);
    vec2 k2 = vec2(-0.92, 1.54);
    vec2 k3 = vec2(2.45, -1.68);
    float p1 = dot(xz, k1) - time * 1.45;
    float p2 = dot(xz, k2) - time * 1.75;
    float p3 = dot(xz, k3) - time * 2.35;

    float s1 = sin(p1), c1 = cos(p1);
    float s2 = sin(p2), c2 = cos(p2);
    float s3 = sin(p3), c3 = cos(p3);

    h += b * (s1 + 0.65 * s2 + 0.35 * s3);
    grad += b * (c1 * k1 + 0.65 * c2 * k2 + 0.35 * c3 * k3);
    lap -= b * (s1 * dot(k1, k1) + 0.65 * s2 * dot(k2, k2) + 0.35 * s3 * dot(k3, k3));
  }

  // Superposition of active dispersive Causal Wave-Vortex Packets
  for (int i = 0; i < MAX_WAVES; i++) {
    if (i >= waveCount) break;
    vec4 wa = waveA[i];
    vec4 wb = waveB[i];
    float amp0 = wa.w;
    if (amp0 <= 0.0005) continue;

    float age = time - wa.z;
    if (age < 0.0) continue;

    vec2 d = xz - wa.xy;
    float r2 = dot(d, d);
    float cg = wb.y;
    float width = wb.z;
    float frontR = cg * age;

    // Early analytical culling: skip packets whose causal envelope cannot reach xz!
    float rMax = frontR + width * 3.1;
    if (r2 > rMax * rMax) continue;
    float rMin = max(0.0, frontR - width * 3.1);
    if (rMin > 0.0 && r2 < rMin * rMin) continue;

    float r = sqrt(r2 + 0.012);
    float dr = r - frontR;
    float invW2 = 1.0 / (width * width);
    float env = exp(-0.5 * dr * dr * invW2);
    float decay = amp0 * exp(-wb.w * age) * inversesqrt(1.0 + r * 0.72);
    float A = decay * env;

    float kw = TAU / wb.x;
    float omega = kw * cg * 1.18;
    float phase = kw * r - omega * age;
    float c = cos(phase);
    float s = sin(phase);

    // Exact height + exact radial derivative dH/dr + radial curvature d2H/dr2
    float dEnv_dr = -dr * invW2;
    float dh_dr = A * (dEnv_dr * c - kw * s);
    float d2h_dr2 = A * ((dEnv_dr * dEnv_dr - invW2 - kw * kw) * c - 2.0 * dEnv_dr * kw * s);

    vec2 radialDir = d / r;
    h += A * c;
    grad += radialDir * dh_dr;
    lap += d2h_dr2 + dh_dr / r;
  }

  return vec4(h, grad.x, grad.y, lap);
}

// ---- Physical Atmosphere (Analytical Nishita-inspired Rayleigh + Mie Sky) ----

vec3 sunColorPhysical(vec3 sunDir, float turbidity) {
  float elev = clamp(sunDir.y, -0.05, 1.0);
  float airmass = 1.0 / (max(elev, 0.03) + 0.14 * pow(max(elev, 0.0) + 0.07, 1.25));
  vec3 opticalDepth = vec3(0.058, 0.135, 0.315) * airmass * (0.65 + 0.25 * turbidity);
  vec3 trans = exp(-opticalDepth);
  float horizonFade = smoothstep(-0.04, 0.06, sunDir.y);
  return trans * vec3(1.12, 1.02, 0.94) * horizonFade;
}

vec3 evalPhysicalSky(vec3 rd, vec3 sunDir, float turbidity, float sunIntensity, bool includeSunDisc) {
  float mu = dot(rd, sunDir);
  float y = max(rd.y, 0.001);
  float sunEl = clamp(sunDir.y, -0.08, 1.0);

  // Day/golden-hour/twilight physical color blending
  float dayFactor = smoothstep(-0.05, 0.22, sunEl);
  float goldenFactor = smoothstep(-0.04, 0.12, sunEl) * (1.0 - smoothstep(0.14, 0.48, sunEl));

  // Rayleigh zenith-to-horizon scattering gradient (rich Nordic sapphire zenith -> molten golden horizon)
  vec3 zenithDay = vec3(0.032, 0.098, 0.285);
  vec3 zenithDusk = vec3(0.014, 0.032, 0.098);
  vec3 zenith = mix(zenithDusk, zenithDay, dayFactor);

  vec3 horizDay = vec3(0.42, 0.58, 0.78);
  vec3 horizGolden = vec3(0.95, 0.42, 0.14);
  vec3 horizDusk = vec3(0.09, 0.12, 0.22);
  vec3 horiz = mix(horizDusk, horizDay, dayFactor);
  horiz = mix(horiz, horizGolden, goldenFactor * 0.82);

  float horizonCurve = pow(1.0 - clamp(rd.y, 0.0, 1.0), 3.6);
  vec3 sky = mix(zenith, horiz, horizonCurve);

  // Forward Mie solar aureole (Cornette-Shanks phase function)
  float g = 0.78;
  float g2 = g * g;
  float miePhase = (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * mu, 0.002), 1.5));
  vec3 sunCol = sunColorPhysical(sunDir, turbidity);
  sky += sunCol * miePhase * (0.28 + 0.16 * turbidity) * (0.45 + 0.55 * horizonCurve) * sunIntensity * 0.32;

  // Warm opposite-horizon Belt of Venus / atmospheric scatter glow
  float antiSolar = pow(max(0.0, -mu), 2.0) * horizonCurve * goldenFactor;
  sky += vec3(0.28, 0.16, 0.24) * antiSolar * 0.45;

  // Subtle high-altitude cirrus cloud wisps (pure analytical, crisp at horizon)
  if (rd.y > 0.025) {
    vec2 cloudUv = rd.xz / (rd.y + 0.14) * 0.48;
    float c1 = noise2DGrad(cloudUv * 1.4 + vec2(1.7, 0.4)).x;
    float c2 = noise2DGrad(cloudUv * 3.1 - vec2(0.8, 2.3)).x;
    float cloud = smoothstep(0.56, 0.88, c1 * 0.68 + c2 * 0.32) * smoothstep(0.025, 0.20, rd.y) * (1.0 - smoothstep(0.45, 0.92, rd.y));
    vec3 cloudLit = mix(horiz * 0.95, sunCol * 2.2 + vec3(0.15), pow(max(0.0, mu), 3.0) * 0.75 + 0.25);
    sky = mix(sky, cloudLit, cloud * 0.42);
  }

  // Sharp physical sun disc
  if (includeSunDisc && sunDir.y > -0.02) {
    float sunDisc = smoothstep(0.99962, 0.99988, mu);
    sky += sunCol * sunIntensity * 14.0 * sunDisc;
  }

  // Below-horizon soft dark reflection bounce
  if (rd.y < 0.0) {
    sky = mix(sky, horiz * 0.22, smoothstep(0.0, -0.35, rd.y));
  }

  return max(sky, vec3(0.0));
}

// ---- Persistent World-Space Radiance Cache Lookup (2 Hardware Bilinear Fetches = 3D Trilinear!) ----

struct WorldLightAtom {
  vec3 irradiance;     // Multi-bounce sky + stone GI + warm ring bounce
  float ao;            // Long-range world ambient occlusion
  vec3 dominantDir;    // Dominant indirect light flow direction ("Light Rose")
  float sunShadow;     // Cached long-range sun shadow visibility
};

WorldLightAtom sampleWorldRadianceCache(sampler2D atlasIrrad, sampler2D atlasDir, vec3 worldPos) {
  vec3 uvw = (worldPos - RAD_MIN) / RAD_SIZE;
  float inside = step(0.0, uvw.x) * step(uvw.x, 1.0)
               * step(0.0, uvw.y) * step(uvw.y, 1.0)
               * step(0.0, uvw.z) * step(uvw.z, 1.0);
  uvw = clamp(uvw, 0.001, 0.999);

  float yf = uvw.y * 32.0 - 0.5;
  float y0 = clamp(floor(yf), 0.0, 31.0);
  float y1 = clamp(y0 + 1.0, 0.0, 31.0);
  float fy = clamp(yf - y0, 0.0, 1.0);

  // Leak-free tile-clamped XZ coordinates (never bleeds across 64x64 tile boundaries!)
  vec2 localXZ = (uvw.xz * 63.0 + 0.5) / 64.0;
  vec2 tile0 = vec2(mod(y0, 8.0), floor(y0 / 8.0));
  vec2 tile1 = vec2(mod(y1, 8.0), floor(y1 / 8.0));
  vec2 uv0 = (tile0 + localXZ) / vec2(8.0, 4.0);
  vec2 uv1 = (tile1 + localXZ) / vec2(8.0, 4.0);

  vec4 irr = mix(texture(atlasIrrad, uv0), texture(atlasIrrad, uv1), fy);
  vec4 dir = mix(texture(atlasDir, uv0), texture(atlasDir, uv1), fy);

  WorldLightAtom atom;
  atom.irradiance = mix(vec3(0.16, 0.22, 0.30), max(irr.rgb, vec3(0.0)), inside);
  atom.ao = mix(0.88, clamp(irr.a, 0.08, 1.0), inside);
  vec3 dom = dir.rgb * 2.0 - 1.0;
  atom.dominantDir = length(dom) > 0.01 ? normalize(dom) : vec3(0.0, 1.0, 0.0);
  atom.sunShadow = mix(1.0, clamp(dir.a, 0.0, 1.0), inside);
  return atom;
}

// ---- Multi-Scattering GGX PBR + Energy Conservation (Kulla-Conty approximation) ----

float D_GGX(float NoH, float a2) {
  float d = (NoH * a2 - NoH) * NoH + 1.0;
  return a2 / (PI * d * d + 1e-6);
}

float V_SmithGGX(float NoV, float NoL, float a2) {
  float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  float gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-5);
}

vec3 F_Schlick(float u, vec3 F0) {
  float f = pow(clamp(1.0 - u, 0.0, 1.0), 5.0);
  return F0 + (1.0 - F0) * f;
}

vec3 evalPBRDirect(vec3 N, vec3 V, vec3 L, vec3 albedo, float roughness, float metallic, vec3 lightCol) {
  float NoL = max(dot(N, L), 0.0);
  if (NoL <= 0.0) return vec3(0.0);

  vec3 H = normalize(V + L);
  float NoV = max(dot(N, V), 0.001);
  float NoH = max(dot(N, H), 0.0);
  float VoH = max(dot(V, H), 0.0);

  float a = roughness * roughness;
  float a2 = max(a * a, 0.0004);

  vec3 F0 = mix(vec3(0.04), albedo, metallic);
  float D = D_GGX(NoH, a2);
  float Vis = V_SmithGGX(NoV, NoL, a2);
  vec3 F = F_Schlick(VoH, F0);

  // Multi-scattering energy compensation (prevents dark dull metals & rough stone!)
  float multiScatter = 1.0 + roughness * roughness * 0.42;
  vec3 spec = D * Vis * F * multiScatter;
  vec3 kD = (1.0 - F) * (1.0 - metallic);
  vec3 diff = kD * albedo / PI;

  return (diff + spec) * lightCol * NoL;
}

// ---- Scale-Renormalized Cone Algebra (Infinite Detail, Zero Textures, Zero Aliasing!) ----
// Evaluates 5 octaves of triplanar procedural micro-relief band-limited by ray cone footprint sigma.
// Octaves finer than sigma fold analytically into GGX roughness variance (Toksvig renormalization).

struct RenormalizedSurface {
  vec3 albedo;
  vec3 normal;
  float roughness;
  float metallic;
  float microAO;
  vec3 emissive;
  float subConeEnergy; // Ratio [0..1] of detail analytically folded into roughness (for X-Ray mode!)
};

// Fast band-limited triplanar 3D procedural spectrum
// Returns: x = weighted height, y = sub-cone folded slope variance, z = coarse cavity mask
vec3 evalConeSpectrum(vec3 p, float sigma, float baseFreq, float detailScale) {
  float val = 0.0;
  float subVar = 0.0;
  float amp = 0.50;
  float freq = baseFreq;
  float totalWeight = 0.0;
  float foldedWeight = 0.0;

  for (int k = 0; k < 5; k++) {
    float wavelength = 1.0 / freq;
    // Smooth Nyquist-cone gate: 1 = geometrically resolved, 0 = analytically folded into roughness
    float resolve = smoothstep(0.35, 1.45, wavelength / max(2.2 * sigma, 1e-5)) * detailScale;
    float fold = clamp(1.0 - resolve, 0.0, 1.0);

    if (resolve > 0.01) {
      float n = noise3D(p * freq) * 2.0 - 1.0;
      val += n * amp * resolve;
    }
    // Analytically integrate sub-cone slope variance (no need to even evaluate noise for unseen octaves!)
    subVar += fold * amp * amp * 1.15;
    totalWeight += amp;
    foldedWeight += amp * fold;

    freq *= 2.13;
    amp *= 0.52;
  }

  return vec3(val, subVar, foldedWeight / max(totalWeight, 1e-4));
}

RenormalizedSurface evaluateScaleRenormalizedMaterial(
  vec3 p,
  vec3 N,
  float matId,
  float sigma,
  float detailScale,
  float ringGlow
) {
  RenormalizedSurface s;
  s.normal = N;
  s.metallic = 0.0;
  s.microAO = 1.0;
  s.emissive = vec3(0.0);
  s.subConeEnergy = 0.0;

  // Capillary waterline physics: rock within 0..0.34m of water surface is darkened & glossy wet!
  float wetness = (1.0 - smoothstep(-0.06, 0.34, p.y)) * smoothstep(-2.4, -0.35, p.y);
  // Subtle splash/capillary height variation along stone grain
  float wetVar = noise2DGrad(p.xz * 2.8).x * 0.12;
  wetness = clamp(1.0 - smoothstep(-0.04, 0.32 + wetVar, p.y), 0.0, 1.0);

  // Finite-difference step for resolved micro-normal (scales with cone footprint sigma -> zero shimmer!)
  float bumpEps = max(sigma * 1.25, 0.0025);

  if (matId < 1.5) {
    // MAT_BASALT — Fractured Icelandic Volcanic Basalt + Capillary Wetness + Nordic Moss
    vec3 sp0 = evalConeSpectrum(p, sigma, 2.8, detailScale);
    float hx = evalConeSpectrum(p + vec3(bumpEps, 0.0, 0.0), sigma, 2.8, detailScale).x;
    float hy = evalConeSpectrum(p + vec3(0.0, bumpEps, 0.0), sigma, 2.8, detailScale).x;
    float hz = evalConeSpectrum(p + vec3(0.0, 0.0, bumpEps), sigma, 2.8, detailScale).x;
    vec3 grad = (vec3(hx, hy, hz) - sp0.x) / bumpEps;
    grad -= N * dot(grad, N);
    s.normal = normalize(N - grad * 0.095);

    // Rich volcanic basalt mineral tones (deep obsidian-charcoal + iron mineral flecks)
    float strata = 0.5 + 0.5 * sin(p.y * 7.5 + sp0.x * 2.4);
    vec3 dryBasalt = mix(vec3(0.028, 0.033, 0.040), vec3(0.072, 0.076, 0.082), strata * 0.55 + sp0.x * 0.38 + 0.22);
    // Pale mineral lichen flecks on high dry surfaces
    float lichen = smoothstep(0.42, 0.82, sp0.x) * smoothstep(0.65, 1.5, p.y) * smoothstep(0.45, 0.82, N.y);
    dryBasalt = mix(dryBasalt, vec3(0.20, 0.22, 0.18), lichen * 0.35);

    // Velvet Nordic moss nestled in upward crevices above waterline
    float mossMask = smoothstep(0.66, 0.88, N.y) * smoothstep(0.32, 0.88, p.y) * smoothstep(-0.15, 0.35, sp0.x + 0.15);
    vec3 mossCol = mix(vec3(0.032, 0.078, 0.024), vec3(0.078, 0.148, 0.042), clamp(sp0.x + 0.5, 0.0, 1.0));

    s.albedo = mix(dryBasalt, mossCol, mossMask * 0.78);
    float baseRough = mix(0.70 - 0.16 * sp0.x, 0.88, mossMask * 0.78);

    // Wet capillary rock darkening & mirror sheen near waterline!
    s.albedo *= mix(1.0, 0.36, wetness * (1.0 - mossMask * 0.5));
    baseRough = mix(baseRough, 0.08, wetness * 0.94);

    // Toksvig scale-renormalized roughness folding
    s.roughness = clamp(sqrt(baseRough * baseRough + sp0.y * 0.42), 0.05, 0.96);
    s.microAO = clamp(0.82 + 0.32 * sp0.x, 0.45, 1.0);
    s.subConeEnergy = sp0.z;
  } else if (matId < 2.5) {
    // MAT_TRAVERTINE — Monumental Carved Sanctuary Limestone / Travertine Strata
    vec3 pStrata = vec3(p.x * 0.8, p.y * 2.4, p.z * 0.8);
    vec3 sp0 = evalConeSpectrum(pStrata, sigma, 3.2, detailScale);
    float hx = evalConeSpectrum(pStrata + vec3(bumpEps, 0.0, 0.0), sigma, 3.2, detailScale).x;
    float hy = evalConeSpectrum(pStrata + vec3(0.0, bumpEps * 2.2, 0.0), sigma, 3.2, detailScale).x;
    float hz = evalConeSpectrum(pStrata + vec3(0.0, 0.0, bumpEps), sigma, 3.2, detailScale).x;
    vec3 grad = (vec3(hx, hy, hz) - sp0.x) / bumpEps;
    grad -= N * dot(grad, N);
    s.normal = normalize(N - grad * 0.062);

    // Sedimentary travertine bands & carved block joints
    float vein = 0.5 + 0.5 * sin(p.y * 6.2 + sp0.x * 3.1);
    float jointDark = 1.0 - 0.38 * smoothstep(0.93, 1.0, cos(p.y * 5.2));
    vec3 stoneLight = vec3(0.44, 0.39, 0.33);
    vec3 stoneDark = vec3(0.22, 0.19, 0.16);
    s.albedo = mix(stoneDark, stoneLight, 0.42 + 0.46 * vein + 0.18 * sp0.x) * jointDark;

    // Subtle weathered patina darkening toward base & crevices
    float weathering = smoothstep(3.5, 0.4, p.y) * 0.25;
    s.albedo *= (1.0 - weathering);
    s.albedo *= mix(1.0, 0.44, wetness);

    float baseRough = mix(0.58 + 0.16 * (1.0 - vein), 0.12, wetness * 0.88);
    s.roughness = clamp(sqrt(baseRough * baseRough + sp0.y * 0.35), 0.08, 0.95);
    s.microAO = clamp(0.84 + 0.28 * sp0.x, 0.52, 1.0);
    s.subConeEnergy = sp0.z;
  } else if (matId < 3.5) {
    // MAT_BRONZE — True Solid Burnished Aged Gold / Bronze Gyroscope Rings
    vec3 sp0 = evalConeSpectrum(p * vec3(4.0, 1.5, 4.0), sigma, 6.0, detailScale);
    s.albedo = mix(vec3(0.76, 0.52, 0.20), vec3(0.95, 0.74, 0.34), clamp(0.5 + sp0.x, 0.0, 1.0));
    s.metallic = 0.98;
    float baseRough = 0.18 + 0.08 * sp0.x;
    s.roughness = clamp(sqrt(baseRough * baseRough + sp0.y * 0.22), 0.08, 0.55);
    s.subConeEnergy = sp0.z;

    // Razor-thin molten amber energy vein strictly inside the inner ring groove (body stays pure metallic gold!)
    vec3 pr = p - vec3(0.0, 4.35, 0.0);
    float rDist = length(pr);
    float innerVein = smoothstep(0.87, 0.82, rDist) * smoothstep(0.78, 0.82, rDist);
    float outerVein = smoothstep(1.26, 1.22, rDist) * smoothstep(1.18, 1.22, rDist);
    s.emissive = vec3(1.0, 0.46, 0.09) * ringGlow * 1.15 * max(innerVein, outerVein);
  } else if (matId < 4.5) {
    // MAT_FLOOR — Submerged Carved Flagstones & Rippled Volcanic Sand
    vec3 sp0 = evalConeSpectrum(p, sigma, 3.6, detailScale);
    // Flagstone tile grid along the submerged causeway
    vec2 tileUv = fract(p.xz * 0.92) - 0.5;
    float mortar = smoothstep(0.44, 0.49, max(abs(tileUv.x), abs(tileUv.y)));
    float causeway = (1.0 - smoothstep(1.25, 1.8, abs(p.x))) * smoothstep(2.8, 3.6, p.z) * (1.0 - smoothstep(9.2, 10.6, p.z));

    vec3 sandCol = mix(vec3(0.08, 0.10, 0.095), vec3(0.16, 0.155, 0.13), clamp(0.5 + sp0.x * 0.6, 0.0, 1.0));
    vec3 flagCol = mix(vec3(0.17, 0.165, 0.145), vec3(0.04, 0.045, 0.05), mortar);
    s.albedo = mix(sandCol, flagCol, causeway);
    s.roughness = clamp(sqrt(0.42 * 0.42 + sp0.y * 0.3), 0.16, 0.92);
    s.microAO = mix(0.90, 0.58, mortar * causeway);
    s.subConeEnergy = sp0.z;
  } else if (matId < 5.5) {
    // MAT_CLIFF — Distant Stratified Volcanic Fjord Cliffs with Alpine Snow Ledges
    vec3 sp0 = evalConeSpectrum(p * vec3(0.35, 0.85, 0.35), sigma, 1.2, detailScale);
    float strata = 0.5 + 0.5 * sin(p.y * 1.45 + sp0.x * 2.8);
    vec3 rock = mix(vec3(0.038, 0.044, 0.054), vec3(0.105, 0.110, 0.118), strata);
    // Pale alpine mineral/frost dusting on high flat ledges
    float snowMask = smoothstep(7.2, 13.5, p.y) * smoothstep(0.62, 0.85, N.y + sp0.x * 0.2);
    s.albedo = mix(rock, vec3(0.56, 0.62, 0.70), snowMask * 0.74);
    s.roughness = clamp(sqrt(0.84 * 0.84 + sp0.y * 0.28), 0.35, 0.97);
    s.subConeEnergy = sp0.z;
  } else {
    // MAT_OBSIDIAN — Polished Black Volcanic Glass Octahedron Core
    vec3 sp0 = evalConeSpectrum(p, sigma, 8.0, detailScale);
    s.albedo = vec3(0.012, 0.016, 0.024);
    s.metallic = 0.35;
    s.roughness = clamp(sqrt(0.045 * 0.045 + sp0.y * 0.12), 0.03, 0.28);
    // Subtle recessed cryo-cyan inner crystal glint
    float facetLine = smoothstep(0.32, 0.55, abs(sp0.x));
    s.emissive = vec3(0.06, 0.32, 0.46) * (0.18 + 0.12 * ringGlow) * facetLine;
    s.subConeEnergy = sp0.z;
  }

  return s;
}

// ---- Exact Analytical Penumbra Soft SDF Shadow (Aaltonen cone-ratio formula) ----
float traceSoftShadow(vec3 ro, vec3 rd, float tMin, float tMax, float k, float ringAngle, int maxSteps) {
  float res = 1.0;
  float ph = 1e10;
  float t = tMin;
  for (int i = 0; i < 36; i++) {
    if (i >= maxSteps || t >= tMax) break;
    float h = mapSolid(ro + rd * t, ringAngle).x;
    if (h < 0.0012) return 0.0;
    float y = h * h / (2.0 * ph);
    float d = sqrt(max(0.0, h * h - y * y));
    res = min(res, k * d / max(0.0001, t - y));
    ph = h;
    t += clamp(h, 0.04, 1.4);
  }
  return clamp(res, 0.0, 1.0);
}

// Fast 3-sample micro contact Ambient Occlusion
float calcMicroAO(vec3 p, vec3 n, float ringAngle) {
  float occ = 0.0;
  float w = 1.0;
  for (int i = 1; i <= 3; i++) {
    float h = 0.07 * float(i) * float(i);
    float d = mapSolid(p + n * h, ringAngle).x;
    occ += (h - d) * w;
    w *= 0.58;
  }
  return clamp(1.0 - 2.6 * occ, 0.12, 1.0);
}
`;
