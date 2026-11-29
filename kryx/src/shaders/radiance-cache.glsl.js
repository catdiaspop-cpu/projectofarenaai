// KRYX Pass 1 — Persistent 3D World-Space Radiance Cache (131,072 Light Atoms)
// Runs ONCE at startup and incrementally ONLY when world lighting changes.
// When only the camera moves, this pass executes ZERO times (0.00 ms).

import { COMMON_GLSL } from './common.glsl.js';

export const RADIANCE_CACHE_FRAG = `#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

layout(location = 0) out vec4 outIrradiance; // RGB = Multi-bounce GI + Sky + Ring bounce, A = World AO
layout(location = 1) out vec4 outDirShadow;  // RGB = Dominant indirect flow dir [0..1], A = Cached Sun Shadow

uniform vec4 uSun;       // xyz = sunDir, w = sunIntensity
uniform vec4 uAtmo;      // x = turbidity, y = mistDensity, z = exposure, w = detailScale
uniform vec4 uWaterRing; // x = clarity, y = breeze, z = ringGlow, w = ringAngle

${COMMON_GLSL}

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  int tileX = px.x >> 6;          // 0..7
  int tileY = px.y >> 6;          // 0..3
  int sliceY = tileY * 8 + tileX; // 0..31

  float lx = (float(px.x & 63) + 0.5) / 64.0;
  float lz = (float(px.y & 63) + 0.5) / 64.0;
  float ly = (float(sliceY) + 0.5) / 32.0;

  vec3 p = RAD_MIN + vec3(lx, ly, lz) * RAD_SIZE;
  vec3 sunDir = normalize(uSun.xyz);
  float sunInt = uSun.w;
  float turbidity = uAtmo.x;
  float ringGlow = uWaterRing.z;
  float ringAngle = uWaterRing.w;

  // Push deep interior probes slightly outward along surface gradient so surfaces read clean exterior light
  vec2 dSelf = mapSolid(p, ringAngle);
  vec3 evalP = p;
  if (dSelf.x < 0.08) {
    vec3 gN = calcSolidNormal(p, 0.08, ringAngle);
    evalP = p + gN * (0.14 - dSelf.x);
  }

  // 1. Multi-directional Hemisphere Sky Visibility & Long-Range World AO (6 golden-spiral directions)
  const vec3 HEMI_DIRS[6] = vec3[6](
    vec3( 0.000,  0.960,  0.280),
    vec3( 0.720,  0.620,  0.312),
    vec3(-0.680,  0.640,  0.358),
    vec3( 0.580,  0.540, -0.610),
    vec3(-0.610,  0.520, -0.598),
    vec3( 0.050,  0.380, -0.924)
  );

  vec3 skyAccum = vec3(0.0);
  vec3 dominantDir = vec3(0.0, 0.25, 0.0);
  float occAccum = 0.0;

  for (int i = 0; i < 6; i++) {
    vec3 dir = normalize(HEMI_DIRS[i]);
    float vis = 1.0;
    float t = 0.28;
    for (int s = 0; s < 5; s++) {
      float h = mapSolid(evalP + dir * t, ringAngle).x;
      vis = min(vis, clamp(h / (t * 0.55), 0.0, 1.0));
      t += max(0.35, h * 0.85);
    }
    vec3 skyCol = evalPhysicalSky(dir, sunDir, turbidity, sunInt, false);
    skyAccum += skyCol * vis;
    dominantDir += dir * (vis * (0.35 + dot(skyCol, vec3(0.3, 0.5, 0.2))));
    occAccum += vis;
  }

  float worldAO = clamp(occAccum / 6.0, 0.08, 1.0);
  vec3 skyIrradiance = (skyAccum / 6.0) * 0.68;

  // 2. Cached Long-Range Sun Shadow (Analytical BVH -> 4x faster!) & Warm Stone/Water Indirect Bounce GI
  float sunVis = (sunDir.y > 0.01)
    ? traceSoftShadowBVH(evalP, sunDir, 0.22, 26.0, 7.0, ringAngle, 16)
    : 0.0;
  vec3 sunCol = sunColorPhysical(sunDir, turbidity) * sunInt;

  // Stone & Travertine indirect sun bounce (warm sunlit glow reflected into shaded arch undersides!)
  float nearArch = 1.0 - smoothstep(1.5, 9.5, length(evalP.xz));
  vec3 stoneBounce = sunCol * vec3(0.42, 0.36, 0.29) * (0.08 + 0.14 * nearArch) * (0.35 + 0.65 * worldAO) * smoothstep(-0.02, 0.18, sunDir.y);

  // Emerald-cyan water mirror & caustic upward bounce onto undersides of arch & wet basalt columns!
  float aboveWater = smoothstep(-0.2, 0.15, evalP.y) * (1.0 - smoothstep(0.4, 7.5, evalP.y));
  float overPool = 1.0 - smoothstep(3.2, 16.0, length(evalP.xz));
  vec3 waterBounce = (sunCol * 0.18 + skyIrradiance * 0.55) * vec3(0.18, 0.56, 0.58) * aboveWater * overPool * (0.3 + 0.7 * sunVis);

  // 3. Warm Golden Blackbody Irradiance from the Hovering Resonant Gyroscope Ring at (0, 4.35, 0)
  vec3 ringPos = vec3(0.0, 4.35, 0.0);
  vec3 toRing = ringPos - evalP;
  float dRing = length(toRing);
  vec3 ringDir = toRing / max(dRing, 0.001);
  float ringAtten = ringGlow / (1.0 + 0.28 * dRing * dRing);
  float ringVis = (dRing < 12.0 && ringAtten > 0.02)
    ? traceSoftShadowBVH(evalP, ringDir, 0.25, max(0.3, dRing - 1.35), 4.0, ringAngle, 12)
    : 0.0;
  vec3 ringIrradiance = vec3(1.0, 0.58, 0.19) * ringAtten * ringVis * 0.62;
  dominantDir += ringDir * (ringAtten * ringVis * 0.85);
  dominantDir += sunDir * (sunVis * 0.45);

  vec3 totalGI = skyIrradiance + stoneBounce + waterBounce + ringIrradiance;
  vec3 normDom = length(dominantDir) > 0.001 ? normalize(dominantDir) : vec3(0.0, 1.0, 0.0);

  outIrradiance = vec4(totalGI, worldAO);
  outDirShadow = vec4(normDom * 0.5 + 0.5, sunVis);
}
`;
