// KRYX v0.3 — Next-Gen Field-Atom Continuum Shaders (ZERO Per-Pixel Raymarching!)
// Ultra-low-register specialized WebGL2 GLSL ES 3.00 programs:
//   1. SHADOW_VERT / SHADOW_FRAG : Frozen 2048x2048 Hardware Sun Shadow Field (0 ms on camera move!)
//   2. ATOM_VERT   / ATOM_FRAG   : DNA-Compiled World Field Atoms + Scale-Renormalized Cone Algebra + 3D GI Cache
//   3. WATER_VERT  / WATER_FRAG  : Displaced Analytical Causal Wave Continuum + Hardware Depth Refraction + Planar Mirror
//   4. SKY_VERT    / SKY_FRAG    : Early-Z Zero-Overdraw Physical Rayleigh/Mie Atmosphere + Cirrus Clouds
//   5. GODRAY_FRAG               : Additive Volumetric Sun-Shafts sampled from Persistent 3D World Radiance Cache

const ATOM_SHARED_MATH = `
const float PI = 3.14159265359;
const float TAU = 6.28318530718;
const int MAX_WAVES = 24;

const vec3 RAD_MIN = vec3(-20.0, -2.5, -20.0);
const vec3 RAD_SIZE = vec3(40.0, 16.0, 40.0);

const float MAT_BASALT = 1.0;
const float MAT_TRAVERTINE = 2.0;
const float MAT_BRONZE = 3.0;
const float MAT_FLOOR = 4.0;
const float MAT_CLIFF = 5.0;
const float MAT_OBSIDIAN = 6.0;

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}

// Single-pass 3D value noise with exact analytical gradient (no finite differences!)
vec4 noise3DGrad(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  vec3 du = 6.0 * f * (1.0 - f);

  float a  = hash13(i + vec3(0.0, 0.0, 0.0));
  float b  = hash13(i + vec3(1.0, 0.0, 0.0));
  float c  = hash13(i + vec3(0.0, 1.0, 0.0));
  float d  = hash13(i + vec3(1.0, 1.0, 0.0));
  float e  = hash13(i + vec3(0.0, 0.0, 1.0));
  float f1 = hash13(i + vec3(1.0, 0.0, 1.0));
  float g  = hash13(i + vec3(0.0, 1.0, 1.0));
  float h  = hash13(i + vec3(1.0, 1.0, 1.0));

  float k0 = a;
  float k1 = b - a;
  float k2 = c - a;
  float k3 = e - a;
  float k4 = a - b - c + d;
  float k5 = a - c - e + g;
  float k6 = a - b - e + f1;
  float k7 = -a + b + c - d + e - f1 - g + h;

  float val = k0 + k1 * u.x + k2 * u.y + k3 * u.z
            + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x
            + k7 * u.x * u.y * u.z;

  vec3 grad = du * vec3(
    k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
    k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
    k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y
  );
  return vec4(val, grad);
}

// Persistent 3D World Radiance Cache Lookup (2 hardware bilinear fetches = 3D trilinear!)
struct WorldLightAtom {
  vec3 irradiance;
  float ao;
  vec3 dominantDir;
  float sunShadow;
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
  float sunEl = clamp(sunDir.y, -0.08, 1.0);
  float dayFactor = smoothstep(-0.05, 0.22, sunEl);
  float goldenFactor = smoothstep(-0.04, 0.12, sunEl) * (1.0 - smoothstep(0.14, 0.48, sunEl));

  vec3 zenith = mix(vec3(0.014, 0.032, 0.098), vec3(0.032, 0.098, 0.285), dayFactor);
  vec3 horiz = mix(vec3(0.09, 0.12, 0.22), vec3(0.42, 0.58, 0.78), dayFactor);
  horiz = mix(horiz, vec3(0.95, 0.42, 0.14), goldenFactor * 0.82);

  float horizonCurve = pow(1.0 - clamp(rd.y, 0.0, 1.0), 3.6);
  vec3 sky = mix(zenith, horiz, horizonCurve);

  float g = 0.78;
  float g2 = g * g;
  float miePhase = (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * mu, 0.002), 1.5));
  vec3 sunCol = sunColorPhysical(sunDir, turbidity);
  sky += sunCol * miePhase * (0.28 + 0.16 * turbidity) * (0.45 + 0.55 * horizonCurve) * sunIntensity * 0.32;

  float antiSolar = pow(max(0.0, -mu), 2.0) * horizonCurve * goldenFactor;
  sky += vec3(0.28, 0.16, 0.24) * antiSolar * 0.45;

  if (rd.y > 0.025) {
    vec2 cloudUv = rd.xz / (rd.y + 0.14) * 0.48;
    float c1 = noise2D(cloudUv * 1.4 + vec2(1.7, 0.4));
    float c2 = noise2D(cloudUv * 3.1 - vec2(0.8, 2.3));
    float cloud = smoothstep(0.56, 0.88, c1 * 0.68 + c2 * 0.32) * smoothstep(0.025, 0.20, rd.y) * (1.0 - smoothstep(0.45, 0.92, rd.y));
    vec3 cloudLit = mix(horiz * 0.95, sunCol * 2.2 + vec3(0.15), pow(max(0.0, mu), 3.0) * 0.75 + 0.25);
    sky = mix(sky, cloudLit, cloud * 0.42);
  }

  if (includeSunDisc && sunDir.y > -0.02) {
    float sunDisc = smoothstep(0.99962, 0.99988, mu);
    sky += sunCol * sunIntensity * 14.0 * sunDisc;
  }

  if (rd.y < 0.0) {
    sky = mix(sky, horiz * 0.22, smoothstep(0.0, -0.35, rd.y));
  }
  return max(sky, vec3(0.0));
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
  float dDen = (NoH * a2 - NoH) * NoH + 1.0;
  float D = a2 / (PI * dDen * dDen + 1e-6);

  float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  float gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  float Vis = 0.5 / max(gv + gl, 1e-5);

  vec3 F0 = mix(vec3(0.04), albedo, metallic);
  vec3 F = F0 + (1.0 - F0) * pow(clamp(1.0 - VoH, 0.0, 1.0), 5.0);

  float multiScatter = 1.0 + a * 0.42;
  vec3 spec = D * Vis * F * multiScatter;
  vec3 kD = (1.0 - F) * (1.0 - metallic);
  return (kD * albedo / PI + spec) * lightCol * NoL;
}

// Analytical Causal Wave-Vortex Field (Zero Particles!)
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

float fastCausticWeb(vec2 p, float t) {
  const mat2 m1 = mat2( 0.80, -0.60,  0.60,  0.80);
  const mat2 m2 = mat2(-0.42, -0.91,  0.91, -0.42);
  vec2 q1 = p * 2.15;
  vec2 q2 = m1 * p * 2.75 + vec2(0.45 * sin(q1.y + t * 0.6), 0.45 * cos(q1.x - t * 0.5));
  vec2 q3 = m2 * p * 3.40 + vec2(0.35 * cos(q2.y - t * 0.4), 0.35 * sin(q2.x + t * 0.55));
  float a = abs(sin(q1.x + sin(q1.y * 1.1 + t * 0.45)) + cos(q1.y - cos(q1.x * 1.1 - t * 0.38)));
  float b = abs(sin(q2.x + cos(q2.y * 1.2 - t * 0.52)) + cos(q2.y + sin(q2.x * 1.1 + t * 0.41)));
  float c = abs(sin(q3.x) + cos(q3.y));
  return exp(-a * 4.2) * 0.52 + exp(-b * 4.6) * 0.36 + exp(-c * 3.8) * 0.22;
}

vec3 applyAerialFog(vec3 col, vec3 ro, vec3 rd, float dist, vec3 sunDir, float turbidity, float sunInt, float mistDensity) {
  float d = min(dist, 95.0);
  float dFog = max(0.0, d - 5.5);
  float h0 = max(ro.y, 0.0);
  float h1 = max(ro.y + rd.y * d, 0.0);
  float avgHeightFactor = exp(-0.26 * (h0 + h1) * 0.5);
  float fogOptical = mistDensity * dFog * (0.32 + 0.95 * avgHeightFactor);
  float fogAmount = 1.0 - exp(-fogOptical);
  vec3 fogColor = evalPhysicalSky(normalize(vec3(rd.x, max(rd.y, 0.02), rd.z)), sunDir, turbidity, sunInt, false) * 0.85;
  return mix(col, fogColor, clamp(fogAmount, 0.0, 0.86));
}

vec3 heatmapIceToGold(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c0 = vec3(0.02, 0.09, 0.22);
  vec3 c1 = vec3(0.04, 0.52, 0.68);
  vec3 c2 = vec3(0.18, 0.92, 0.65);
  vec3 c3 = vec3(1.00, 0.72, 0.18);
  if (t < 0.33) return mix(c0, c1, t / 0.33);
  if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
  return mix(c2, c3, (t - 0.66) / 0.34);
}
`;

// Shared vertex world-position transform for static / instanced basalt / dynamic gyroscope ring
const ATOM_VERTEX_TRANSFORM = `
mat2 vRot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void computeAtomWorldPosNorm(
  vec3 localPos,
  vec3 localNorm,
  float partId,
  int drawMode,
  float ringAngle,
  vec4 instXZTopR,
  vec4 instTiltSeed,
  out vec3 worldPos,
  out vec3 worldNorm
) {
  if (drawMode == 1) {
    // Instanced Chamfered Hexagonal Basalt Column with exact 5.5cm top bevel!
    vec2 wxz = instXZTopR.xy + localPos.xz * instXZTopR.w;
    float topHere = instXZTopR.z + localPos.x * instTiltSeed.x + localPos.z * instTiltSeed.y;
    float bottomY = instTiltSeed.w;
    float wy = (localPos.y < 0.5) ? bottomY : (topHere - (1.0 - localPos.y) * 1.22);
    worldPos = vec3(wxz.x, wy, wxz.y);
    worldNorm = normalize(localNorm);
  } else if (drawMode == 2) {
    // Dynamic Hovering Harmonic Gyroscope Rings & Faceted Obsidian Core at (0, 4.35, 0)
    vec3 p = localPos;
    vec3 n = localNorm;
    if (partId < 1.5) {
      p.yz = vRot2(-0.36) * p.yz; n.yz = vRot2(-0.36) * n.yz;
      p.xz = vRot2(-ringAngle) * p.xz; n.xz = vRot2(-ringAngle) * n.xz;
    } else if (partId < 2.5) {
      p.xy = vRot2(-0.62) * p.xy; n.xy = vRot2(-0.62) * n.xy;
      p.xz = vRot2(ringAngle * 1.55 - 0.8) * p.xz; n.xz = vRot2(ringAngle * 1.55 - 0.8) * n.xz;
    } else {
      p.yz = vRot2(-0.25) * p.yz; n.yz = vRot2(-0.25) * n.yz;
      p.xz = vRot2(-ringAngle * 0.75 - 0.35) * p.xz; n.xz = vRot2(-ringAngle * 0.75 - 0.35) * n.xz;
    }
    worldPos = p + vec3(0.0, 4.35, 0.0);
    worldNorm = normalize(n);
  } else {
    worldPos = localPos;
    worldNorm = normalize(localNorm);
  }
}
`;

// ---- 1. FROZEN HARDWARE SUN SHADOW FIELD SHADER (Baked ONCE on startup / Sun delta!) ----

export const SHADOW_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aMatMeta;
layout(location = 3) in vec4 aInstXZTopR;
layout(location = 4) in vec4 aInstTiltSeed;

uniform mat4 uLightViewProj;
uniform int uDrawMode;
uniform float uRingAngle;

${ATOM_VERTEX_TRANSFORM}

void main() {
  vec3 wp, wn;
  computeAtomWorldPosNorm(aPos, aNorm, aMatMeta.z, uDrawMode, uRingAngle, aInstXZTopR, aInstTiltSeed, wp, wn);
  gl_Position = uLightViewProj * vec4(wp, 1.0);
}
`;

export const SHADOW_FRAG = `#version 300 es
precision mediump float;
void main() {
  // Depth-only hardware write!
}
`;

// ---- 2. WORLD FIELD-ATOM SHADER (Zero Raymarching, Scale-Renormalized PBR + 3D GI + Hardware PCF Shadows) ----

export const ATOM_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aMatMeta;      // x=matId, y=edgeHint, z=partId
layout(location = 3) in vec4 aInstXZTopR;
layout(location = 4) in vec4 aInstTiltSeed;

uniform mat4 uViewProj;
uniform mat4 uLightViewProj;
uniform int uDrawMode;
uniform float uRingAngle;
uniform vec2 uJitterNdc;

out vec3 vWorldPos;
out vec3 vWorldNorm;
out vec3 vMatMeta;
out vec4 vShadowCoord;

${ATOM_VERTEX_TRANSFORM}

void main() {
  vec3 wp, wn;
  computeAtomWorldPosNorm(aPos, aNorm, aMatMeta.z, uDrawMode, uRingAngle, aInstXZTopR, aInstTiltSeed, wp, wn);
  vWorldPos = wp;
  vWorldNorm = wn;
  vMatMeta = aMatMeta;
  vShadowCoord = uLightViewProj * vec4(wp + wn * 0.035, 1.0);

  vec4 clip = uViewProj * vec4(wp, 1.0);
  clip.xy += uJitterNdc * clip.w;
  gl_Position = clip;
}
`;

export const ATOM_FRAG = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;

in vec3 vWorldPos;
in vec3 vWorldNorm;
in vec3 vMatMeta;
in vec4 vShadowCoord;

out vec4 outColor;

uniform sampler2D uRadianceIrrad;
uniform sampler2D uRadianceDir;
uniform sampler2DShadow uShadowMap;

uniform vec3 uCamPos;
uniform vec4 uViewport;      // xy = res, z = tanHalfFov, w = pixelConeAngle
uniform vec4 uSun;           // xyz = sunDir, w = sunIntensity
uniform vec4 uAtmo;          // x = turbidity, y = mistDensity, z = exposure, w = detailScale
uniform vec4 uWaterRing;     // x = clarity, y = breeze, z = ringGlow, w = ringAngle
uniform vec4 uModeParams;    // x = vizMode, y = isReflectionPass (0/1), z = quality, w = time
uniform float uClipPlaneY;   // > -50.0 clips geometry below water for Planar Mirror Reflection!

${ATOM_SHARED_MATH}

uniform int uWaveCount;
uniform vec4 uWaveA[MAX_WAVES];
uniform vec4 uWaveB[MAX_WAVES];

struct ConeSpectrum {
  float val;
  vec3 grad;
  float subVar;
  float foldedRatio;
};

ConeSpectrum evalConeSpectrumGrad(vec3 p, float sigma, float baseFreq, float detailScale, bool needGrad, int maxOctaves) {
  ConeSpectrum outS;
  outS.val = 0.0;
  outS.grad = vec3(0.0);
  outS.subVar = 0.0;
  float amp = 0.50;
  float freq = baseFreq;
  float totalWeight = 0.0;
  float foldedWeight = 0.0;

  for (int k = 0; k < 4; k++) {
    float wavelength = 1.0 / freq;
    float resolve = (k < maxOctaves)
      ? smoothstep(0.35, 1.45, wavelength / max(2.2 * sigma, 1e-5)) * detailScale
      : 0.0;
    float fold = clamp(1.0 - resolve, 0.0, 1.0);

    if (resolve > 0.015) {
      vec4 ng = noise3DGrad(p * freq);
      outS.val += (ng.x * 2.0 - 1.0) * amp * resolve;
      if (needGrad) {
        outS.grad += ng.yzw * (2.0 * amp * resolve * min(freq, 18.0));
      }
    }
    outS.subVar += fold * amp * amp * 1.15;
    totalWeight += amp;
    foldedWeight += amp * fold;
    freq *= 2.15;
    amp *= 0.50;
  }
  outS.foldedRatio = foldedWeight / max(totalWeight, 1e-4);
  return outS;
}

// Hardware 5-tap rotated Poisson PCF Shadow (each tap = 4 hardware bilinear comparisons -> 20-sample soft penumbra!)
float sampleHardwareShadowPCF(vec4 sc, float dist, int quality) {
  vec3 proj = sc.xyz / max(sc.w, 1e-5) * 0.5 + 0.5;
  if (proj.x < 0.01 || proj.x > 0.99 || proj.y < 0.01 || proj.y > 0.99 || proj.z > 0.999) {
    return 1.0;
  }
  float bias = 0.0014;
  float z = proj.z - bias;
  if (quality == 0) {
    return texture(uShadowMap, vec3(proj.xy, z));
  }
  float texel = 1.0 / 2048.0;
  float spread = (quality >= 2) ? 1.65 : 1.15;
  float r = texel * spread;

  // Deterministic per-pixel rotation removes banding
  float ang = hash12(gl_FragCoord.xy) * TAU;
  mat2 rot = rot2(ang);

  float sum = texture(uShadowMap, vec3(proj.xy, z)) * 0.28;
  sum += texture(uShadowMap, vec3(proj.xy + rot * vec2( 0.85,  0.35) * r, z)) * 0.18;
  sum += texture(uShadowMap, vec3(proj.xy + rot * vec2(-0.85, -0.35) * r, z)) * 0.18;
  sum += texture(uShadowMap, vec3(proj.xy + rot * vec2(-0.35,  0.85) * r, z)) * 0.18;
  sum += texture(uShadowMap, vec3(proj.xy + rot * vec2( 0.35, -0.85) * r, z)) * 0.18;
  return sum;
}

float evalFloorCaustics(vec3 floorPos, vec3 sunDir, float time, float breeze) {
  if (sunDir.y <= 0.03) return 0.0;
  float rPool = length(floorPos.xz);
  if (rPool > 16.5) return 0.0;

  vec3 refrSun = refract(-sunDir, vec3(0.0, 1.0, 0.0), 0.75);
  float depth = max(0.02, -floorPos.y);
  vec2 surfXZ = floorPos.xz - refrSun.xz * (depth / max(abs(refrSun.y), 0.25));

  vec4 w = evalCausalWater(surfXZ, time, breeze, uWaveCount, uWaveA, uWaveB);
  float waveFocus = clamp(-w.w * 2.2 * (0.45 + depth * 0.85), 0.0, 3.2);
  float causalCaustic = pow(waveFocus, 1.45) * 2.0;

  float web = fastCausticWeb(surfXZ + w.yz * 0.55, time);
  float poolMask = 1.0 - smoothstep(9.5, 16.5, rPool);
  float depthMask = smoothstep(0.03, 0.22, depth) * exp(-depth * 1.05) * poolMask;
  return (causalCaustic + web * 1.05) * depthMask;
}

void main() {
  if (vWorldPos.y < uClipPlaneY) discard;

  vec3 p = vWorldPos;
  vec3 Ngeom = normalize(vWorldNorm);
  vec3 toCam = uCamPos - p;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 1e-4);

  int vizMode = int(uModeParams.x + 0.5);
  bool isRefl = (uModeParams.y > 0.5);
  int quality = int(uModeParams.z + 0.5);
  float time = uModeParams.w;

  vec3 sunDir = normalize(uSun.xyz);
  float sunInt = uSun.w;
  float turbidity = uAtmo.x;
  float mistDensity = uAtmo.y;
  float detailScale = uAtmo.w;
  float ringGlow = uWaterRing.z;
  float matId = vMatMeta.x;

  float sigma = max(dist * uViewport.w * (isRefl ? 2.2 : 1.0), 0.00025);
  int octs = isRefl ? 1 : (quality >= 2 ? 4 : (quality == 1 ? 3 : 2));
  bool wantGrad = !isRefl;

  // Capillary waterline physics: wet glossy basalt & travertine near y = 0..0.34m!
  float wetVar = isRefl ? 0.04 : (noise2D(p.xz * 2.8) * 0.12);
  float wetness = clamp(1.0 - smoothstep(-0.04, 0.32 + wetVar, p.y), 0.0, 1.0);

  vec3 albedo = vec3(0.2);
  vec3 Nsurf = Ngeom;
  float roughness = 0.6;
  float metallic = 0.0;
  float microAO = 1.0;
  vec3 emissive = vec3(0.0);
  float subConeEnergy = 0.0;

  if (matId < 1.5) {
    // MAT_BASALT — Fractured Icelandic Volcanic Basalt + Capillary Wetness + Nordic Moss
    ConeSpectrum sp = evalConeSpectrumGrad(p, sigma, 2.8, detailScale, wantGrad, octs);
    if (wantGrad) {
      vec3 g = sp.grad - Ngeom * dot(sp.grad, Ngeom);
      Nsurf = normalize(Ngeom - g * 0.044);
    }
    float strata = 0.5 + 0.5 * sin(p.y * 7.5 + sp.val * 2.4);
    vec3 dryBasalt = mix(vec3(0.028, 0.033, 0.040), vec3(0.074, 0.078, 0.085), strata * 0.55 + sp.val * 0.38 + 0.22);
    float lichen = smoothstep(0.42, 0.82, sp.val) * smoothstep(0.65, 1.5, p.y) * smoothstep(0.45, 0.82, Ngeom.y);
    dryBasalt = mix(dryBasalt, vec3(0.20, 0.22, 0.18), lichen * 0.35);

    float mossMask = smoothstep(0.64, 0.86, Ngeom.y) * smoothstep(0.32, 0.88, p.y) * smoothstep(-0.15, 0.35, sp.val + 0.15);
    vec3 mossCol = mix(vec3(0.032, 0.078, 0.024), vec3(0.078, 0.148, 0.042), clamp(sp.val + 0.5, 0.0, 1.0));

    albedo = mix(dryBasalt, mossCol, mossMask * 0.78);
    float baseRough = mix(0.70 - 0.16 * sp.val, 0.88, mossMask * 0.78);
    albedo *= mix(1.0, 0.36, wetness * (1.0 - mossMask * 0.5));
    baseRough = mix(baseRough, 0.08, wetness * 0.94);

    roughness = clamp(sqrt(baseRough * baseRough + sp.subVar * 0.42), 0.05, 0.96);
    microAO = clamp(0.82 + 0.32 * sp.val, 0.45, 1.0);
    subConeEnergy = sp.foldedRatio;
  } else if (matId < 2.5) {
    // MAT_TRAVERTINE — Monumental Carved Sanctuary Limestone / Travertine + Architectural Fluting & Seams
    vec3 pStrata = vec3(p.x * 0.8, p.y * 2.4, p.z * 0.8);
    ConeSpectrum sp = evalConeSpectrumGrad(pStrata, sigma, 3.2, detailScale, wantGrad, octs);
    if (wantGrad) {
      vec3 g = sp.grad * vec3(0.8, 2.4, 0.8);
      // Analytical vertical fluting & horizontal architectural stone seams
      float archZone = smoothstep(0.85, 1.35, p.y);
      g.z += cos(p.z * 16.0) * 0.85 * archZone * (1.0 - abs(Ngeom.z));
      g.y += sin(p.y * 5.2) * smoothstep(0.88, 1.0, cos(p.y * 5.2)) * 2.2 * archZone;
      g -= Ngeom * dot(g, Ngeom);
      Nsurf = normalize(Ngeom - g * 0.025);
    }
    float vein = 0.5 + 0.5 * sin(p.y * 6.2 + sp.val * 3.1);
    float jointDark = 1.0 - 0.38 * smoothstep(0.93, 1.0, cos(p.y * 5.2)) * smoothstep(0.72, 1.1, p.y);
    albedo = mix(vec3(0.22, 0.19, 0.16), vec3(0.44, 0.39, 0.33), 0.42 + 0.46 * vein + 0.18 * sp.val) * jointDark;
    albedo *= (1.0 - smoothstep(3.5, 0.4, p.y) * 0.25);
    albedo *= mix(1.0, 0.44, wetness);
    float baseRough = mix(0.58 + 0.16 * (1.0 - vein), 0.12, wetness * 0.88);
    roughness = clamp(sqrt(baseRough * baseRough + sp.subVar * 0.35), 0.08, 0.95);
    microAO = clamp(0.84 + 0.28 * sp.val, 0.52, 1.0);
    subConeEnergy = sp.foldedRatio;
  } else if (matId < 3.5) {
    // MAT_BRONZE — Solid Burnished Aged Gold / Bronze Gyroscope Rings
    ConeSpectrum sp = evalConeSpectrumGrad(p * vec3(4.0, 1.5, 4.0), sigma, 6.0, detailScale, false, min(octs, 2));
    albedo = mix(vec3(0.76, 0.52, 0.20), vec3(0.95, 0.74, 0.34), clamp(0.5 + sp.val, 0.0, 1.0));
    metallic = 0.98;
    float baseRough = 0.18 + 0.08 * sp.val;
    roughness = clamp(sqrt(baseRough * baseRough + sp.subVar * 0.22), 0.08, 0.55);
    subConeEnergy = sp.foldedRatio;

    float rDist = length(p - vec3(0.0, 4.35, 0.0));
    float innerVein = smoothstep(0.87, 0.82, rDist) * smoothstep(0.78, 0.82, rDist);
    float outerVein = smoothstep(1.26, 1.22, rDist) * smoothstep(1.18, 1.22, rDist);
    emissive = vec3(1.0, 0.46, 0.09) * ringGlow * 1.15 * max(innerVein, outerVein);
  } else if (matId < 4.5) {
    // MAT_FLOOR — Submerged Carved Flagstones & Rippled Volcanic Sand
    ConeSpectrum sp = evalConeSpectrumGrad(p, sigma, 3.6, detailScale, false, min(octs, 2));
    vec2 tileUv = fract(p.xz * 0.92) - 0.5;
    float mortar = smoothstep(0.44, 0.49, max(abs(tileUv.x), abs(tileUv.y)));
    float causeway = (1.0 - smoothstep(1.25, 1.8, abs(p.x))) * smoothstep(2.8, 3.6, p.z) * (1.0 - smoothstep(9.2, 10.6, p.z));
    vec3 sandCol = mix(vec3(0.08, 0.10, 0.095), vec3(0.16, 0.155, 0.13), clamp(0.5 + sp.val * 0.6, 0.0, 1.0));
    vec3 flagCol = mix(vec3(0.17, 0.165, 0.145), vec3(0.04, 0.045, 0.05), mortar);
    albedo = mix(sandCol, flagCol, causeway);
    roughness = clamp(sqrt(0.42 * 0.42 + sp.subVar * 0.3), 0.16, 0.92);
    microAO = mix(0.90, 0.58, mortar * causeway);
    subConeEnergy = sp.foldedRatio;
  } else if (matId < 5.5) {
    // MAT_CLIFF — Stratified Volcanic Nordic Fjord Cliffs with Alpine Snow Ledges
    ConeSpectrum sp = evalConeSpectrumGrad(p * vec3(0.35, 0.85, 0.35), sigma, 1.2, detailScale, false, min(octs, 2));
    float strata = 0.5 + 0.5 * sin(p.y * 1.45 + sp.val * 2.8);
    vec3 rock = mix(vec3(0.038, 0.044, 0.054), vec3(0.105, 0.110, 0.118), strata);
    float snowMask = smoothstep(7.2, 13.5, p.y) * smoothstep(0.60, 0.84, Ngeom.y + sp.val * 0.2);
    albedo = mix(rock, vec3(0.56, 0.62, 0.70), snowMask * 0.74);
    roughness = clamp(sqrt(0.84 * 0.84 + sp.subVar * 0.28), 0.35, 0.97);
    subConeEnergy = sp.foldedRatio;
  } else {
    // MAT_OBSIDIAN — Polished Black Volcanic Glass Octahedron Core
    ConeSpectrum sp = evalConeSpectrumGrad(p, sigma, 8.0, detailScale, false, min(octs, 2));
    albedo = vec3(0.012, 0.016, 0.024);
    metallic = 0.35;
    roughness = clamp(sqrt(0.045 * 0.045 + sp.subVar * 0.12), 0.03, 0.28);
    float facetLine = smoothstep(0.32, 0.55, abs(sp.val));
    emissive = vec3(0.06, 0.32, 0.46) * (0.18 + 0.12 * ringGlow) * facetLine;
    subConeEnergy = sp.foldedRatio;
  }

  // Persistent 3D World Radiance Cache Lookup (0 ms lighting cost on camera move!)
  WorldLightAtom atom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, p + Ngeom * 0.14);

  // Frozen 2048x2048 Hardware PCF Sun Shadow (0 ms on camera move!)
  vec3 sunCol = sunColorPhysical(sunDir, turbidity) * sunInt;
  float hwShadow = (matId < 4.5 && !isRefl) ? sampleHardwareShadowPCF(vShadowCoord, dist, quality) : atom.sunShadow;
  float directShadow = (matId < 4.5 && !isRefl) ? min(hwShadow, mix(1.0, atom.sunShadow, 0.45)) : atom.sunShadow;

  vec3 directLit = evalPBRDirect(Nsurf, V, sunDir, albedo, roughness, metallic, sunCol) * directShadow;

  float totalAO = clamp(atom.ao * microAO, 0.07, 1.0);
  vec3 F0 = mix(vec3(0.04), albedo, metallic);
  float NoV = max(dot(Nsurf, V), 0.001);
  vec3 F_env = F0 + (max(vec3(1.0 - roughness), F0) - F0) * pow(1.0 - NoV, 5.0);
  vec3 kD = (1.0 - F_env) * (1.0 - metallic);

  float roseAlign = 0.55 + 0.45 * max(dot(Nsurf, atom.dominantDir), 0.0);
  vec3 indirectDiff = kD * albedo * atom.irradiance * roseAlign * totalAO;

  vec3 R = reflect(-V, Nsurf);
  vec3 envRefl = isRefl ? (atom.irradiance * 1.15) : evalPhysicalSky(R, sunDir, turbidity, sunInt, false);

  vec3 toRingVec = vec3(0.0, 4.35, 0.0) - p;
  float ringDistSq = dot(toRingVec, toRingVec);
  vec3 ringDir = toRingVec * inversesqrt(max(ringDistSq, 0.01));
  if (!isRefl) {
    float ringSpecAlign = pow(max(dot(R, ringDir), 0.0), mix(44.0, 4.0, roughness));
    envRefl += vec3(1.0, 0.62, 0.22) * ringGlow * ringSpecAlign / (1.0 + 0.12 * ringDistSq);
  }
  vec3 envBlurred = mix(envRefl, atom.irradiance * 1.15, roughness * roughness);
  float specAO = clamp(pow(NoV + totalAO, exp2(-16.0 * roughness - 1.0)) - 1.0 + totalAO, 0.05, 1.0);
  vec3 indirectSpec = F_env * envBlurred * specAO * (1.0 - 0.35 * roughness);

  vec3 ringDirect = vec3(0.0);
  if (ringDistSq < 110.0) {
    float ringAtten = ringGlow / (1.0 + 0.32 * ringDistSq);
    ringDirect = evalPBRDirect(Nsurf, V, ringDir, albedo, roughness, metallic, vec3(1.0, 0.58, 0.18) * ringAtten * 0.85) * atom.ao;
  }

  vec3 col = directLit + indirectDiff + indirectSpec + ringDirect + emissive;

  // Live Refracted Solar Caustics directly painted onto submerged pool flagstones & sand!
  if (matId > 3.5 && matId < 4.5 && p.y < 0.0 && !isRefl) {
    float caustic = evalFloorCaustics(p, sunDir, time, uWaterRing.y);
    col += sunCol * caustic * directShadow * vec3(0.86, 1.0, 0.94) * 0.68;
  }

  // Aerial perspective height mist (skipped on submerged floor since water handles Beer-Lambert depth!)
  if (!(matId > 3.5 && matId < 4.5 && p.y < 0.0)) {
    col = applyAerialFog(col, uCamPos, -V, dist, sunDir, turbidity, sunInt, mistDensity);
  }

  // ---- Live X-Ray Diagnostic Modes ----
  if (!isRefl) {
    if (vizMode == 1) {
      vec3 gridF = abs(fract((p - RAD_MIN) / (RAD_SIZE / vec3(64.0, 32.0, 64.0))) - 0.5);
      float cellLine = smoothstep(0.45, 0.495, max(gridF.x, max(gridF.y, gridF.z)));
      col = atom.irradiance * 1.45 + vec3(0.06, 0.65, 0.72) * cellLine * 0.18;
    } else if (vizMode == 2) {
      // Field Atoms X-Ray: highlights DNA-compiled procedural Field Atoms (zero pixel raymarching!)
      float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.4);
      vec3 atomTint = (matId < 1.5) ? vec3(0.08, 0.88, 0.98)
                    : (matId < 2.5) ? vec3(0.18, 0.98, 0.56)
                    : (matId < 3.5) ? vec3(1.00, 0.74, 0.22)
                    : (matId < 4.5) ? vec3(0.12, 0.52, 0.82)
                    : vec3(0.48, 0.56, 0.98);
      // Crisp analytical derivative edge highlight showing manifold structure
      vec3 dpdx = dFdx(p);
      vec3 dpdy = dFdy(p);
      vec3 fN = normalize(cross(dpdx, dpdy));
      float crease = 1.0 - abs(dot(fN, Ngeom));
      float edgeGlow = clamp(vMatMeta.y * 0.45 + smoothstep(0.04, 0.22, crease) * 0.9, 0.0, 1.0);
      col = atomTint * (0.20 + 0.55 * luma) + vec3(0.55, 0.98, 1.0) * edgeGlow * 0.45;
    } else if (vizMode == 3) {
      float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.4);
      bool isRing = (matId > 2.5 && matId < 3.5) || (matId > 5.5);
      col = isRing ? vec3(1.0, 0.72, 0.22) * (0.45 + 0.75 * luma) : vec3(0.04, 0.14, 0.28) * (0.35 + 0.75 * luma);
    } else if (vizMode == 4) {
      float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.3);
      col = heatmapIceToGold(subConeEnergy) * (0.38 + 0.75 * luma);
    }
  }

  outColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

// ---- 3. CAUSAL WATER CONTINUUM SHADER (Vertex-Displaced Waves + Hardware Depth Refraction + Planar Mirror) ----

export const WATER_VERT = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aMatMeta;

uniform mat4 uViewProj;
uniform mat4 uReflViewProj;
uniform vec2 uJitterNdc;
uniform float uTime;
uniform float uBreeze;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;
const int MAX_WAVES = 24;

uniform int uWaveCount;
uniform vec4 uWaveA[MAX_WAVES];
uniform vec4 uWaveB[MAX_WAVES];

out vec3 vWorldPos;
out vec4 vClipPos;
out vec4 vReflClip;
out float vEdgeHint;

float evalWaveHeightOnly(vec2 xz) {
  float h = 0.0;
  if (uBreeze > 0.001) {
    float b = uBreeze * 0.014;
    h += b * (sin(dot(xz, vec2(1.35, 0.82)) - uTime * 1.45)
            + 0.65 * sin(dot(xz, vec2(-0.92, 1.54)) - uTime * 1.75)
            + 0.35 * sin(dot(xz, vec2(2.45, -1.68)) - uTime * 2.35));
  }
  for (int i = 0; i < MAX_WAVES; i++) {
    if (i >= uWaveCount) break;
    vec4 wa = uWaveA[i];
    vec4 wb = uWaveB[i];
    float amp0 = wa.w;
    if (amp0 <= 0.0005) continue;
    float age = uTime - wa.z;
    if (age < 0.0) continue;
    vec2 d = xz - wa.xy;
    float r2 = dot(d, d);
    float frontR = wb.y * age;
    float rMax = frontR + wb.z * 3.1;
    if (r2 > rMax * rMax) continue;
    float rMin = max(0.0, frontR - wb.z * 3.1);
    if (rMin > 0.0 && r2 < rMin * rMin) continue;
    float r = sqrt(r2 + 0.012);
    float dr = r - frontR;
    float env = exp(-0.5 * dr * dr / (wb.z * wb.z));
    float A = amp0 * exp(-wb.w * age) * inversesqrt(1.0 + r * 0.72) * env;
    float kw = TAU / wb.x;
    h += A * cos(kw * r - kw * wb.y * 1.18 * age);
  }
  return h;
}

void main() {
  float wy = evalWaveHeightOnly(aPos.xz);
  vec3 wp = vec3(aPos.x, wy, aPos.z);
  vWorldPos = wp;
  vEdgeHint = aMatMeta.y;

  vec4 clip = uViewProj * vec4(wp, 1.0);
  clip.xy += uJitterNdc * clip.w;
  vClipPos = clip;
  vReflClip = uReflViewProj * vec4(aPos.x, 0.0, aPos.z, 1.0);
  gl_Position = clip;
}
`;

export const WATER_FRAG = `#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec4 vClipPos;
in vec4 vReflClip;
in float vEdgeHint;

out vec4 outColor;

uniform sampler2D uOpaqueColor;
uniform sampler2D uOpaqueDepth;
uniform sampler2D uReflectTex;
uniform sampler2D uRadianceIrrad;
uniform sampler2D uRadianceDir;

uniform vec3 uCamPos;
uniform vec4 uViewport;      // xy = renderRes, z = nearPlane (0.08), w = pixelConeAngle
uniform vec4 uClipPlanes;    // x = near (0.08), y = far (180.0), z = time, w = scissorOverlay (0/1)
uniform vec4 uSun;           // xyz = sunDir, w = sunIntensity
uniform vec4 uAtmo;          // x = turbidity, y = mistDensity, z = exposure, w = detailScale
uniform vec4 uWaterRing;     // x = clarity, y = breeze, z = ringGlow, w = ringAngle
uniform vec4 uModeParams;    // x = vizMode, y = 0, z = quality, w = 0
uniform vec4 uScissorNorm;   // xy = minUv, zw = maxUv

${ATOM_SHARED_MATH}

uniform int uWaveCount;
uniform vec4 uWaveA[MAX_WAVES];
uniform vec4 uWaveB[MAX_WAVES];

float linearizeDepth(float depth01, float zNear, float zFar) {
  float zNdc = depth01 * 2.0 - 1.0;
  return (2.0 * zNear * zFar) / max(zFar + zNear - zNdc * (zFar - zNear), 1e-4);
}

void main() {
  vec2 screenUv = gl_FragCoord.xy / uViewport.xy;
  float zNear = uClipPlanes.x;
  float zFar = uClipPlanes.y;
  float time = uClipPlanes.z;
  int vizMode = int(uModeParams.x + 0.5);

  vec3 pW = vWorldPos;
  vec3 toCam = uCamPos - pW;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 1e-4);
  vec3 rd = -V;

  vec3 sunDir = normalize(uSun.xyz);
  float sunInt = uSun.w;
  float turbidity = uAtmo.x;
  float mistDensity = uAtmo.y;
  float clarity = uWaterRing.x;
  float breeze = uWaterRing.y;

  // Exact analytical causal wave normal & curvature Laplacian!
  vec4 w = evalCausalWater(pW.xz, time, breeze, uWaveCount, uWaveA, uWaveB);
  float waveEnergy = clamp(abs(w.x) * 14.0 + length(w.yz) * 2.2, 0.0, 1.0);

  float sigmaW = dist * uViewport.w;
  float rippleAtten = 1.0 / (1.0 + sigmaW * 6.0);
  vec2 wGrad = w.yz * rippleAtten;
  vec3 Nw = normalize(vec3(-wGrad.x, 1.0, -wGrad.y));
  float NoV = max(dot(Nw, V), 0.002);

  // 1. Physically exact Schlick Fresnel for Air -> Water (IOR 1.333 => F0 = 0.0204)
  float fresnel = 0.0204 + 0.9796 * pow(1.0 - NoV, 5.0);

  // 2. Hardware Depth-Based Beer-Lambert Underwater Refraction (0 underwater raymarching!)
  float waterLinZ = linearizeDepth(gl_FragCoord.z, zNear, zFar);
  float rawFloorZ = linearizeDepth(texture(uOpaqueDepth, screenUv).r, zNear, zFar);
  float baseWaterPath = max(0.02, rawFloorZ - waterLinZ);

  // Wave-perturbed refraction UV with foreground rock bleed protection
  vec2 refrOffset = wGrad * clamp(baseWaterPath * 0.028, 0.0, 0.032);
  vec2 refrUv = clamp(screenUv + refrOffset, vec2(0.002), vec2(0.998));
  float refrFloorZ = linearizeDepth(texture(uOpaqueDepth, refrUv).r, zNear, zFar);
  float waterPath = refrFloorZ - waterLinZ;
  if (waterPath <= 0.0) {
    refrUv = screenUv;
    waterPath = baseWaterPath;
  }
  vec3 floorCol = texture(uOpaqueColor, refrUv).rgb;

  // Beer-Lambert exponential spectral water absorption
  vec3 sigmaAbs = vec3(0.76, 0.24, 0.165) / max(clarity, 0.25);
  vec3 transmittance = exp(-min(waterPath, 16.0) * sigmaAbs);
  vec3 deepScatter = mix(vec3(0.004, 0.022, 0.032), vec3(0.014, 0.068, 0.078), clamp(sunDir.y * 2.4, 0.0, 1.0));
  vec3 underwater = floorCol * transmittance + deepScatter * (1.0 - transmittance);

  // 3. Real-Time Hardware Planar Mirror Reflection (0 reflection raymarching!)
  vec3 reflCol;
  if (uModeParams.y > 0.5) {
    vec3 rdRefl = reflect(rd, Nw);
    if (rdRefl.y < 0.01) rdRefl = normalize(vec3(rdRefl.x, 0.01, rdRefl.z));
    reflCol = evalPhysicalSky(rdRefl, sunDir, turbidity, sunInt, true);
  } else {
    vec2 reflUv = (vReflClip.xy / max(vReflClip.w, 1e-4)) * 0.5 + 0.5;
    vec2 reflDistort = vec2(wGrad.x, wGrad.y * 0.65) * 0.055;
    vec2 sampleReflUv = clamp(reflUv + reflDistort, vec2(0.002), vec2(0.998));
    reflCol = texture(uReflectTex, sampleReflUv).rgb;

    // Blend smoothly to physical sky near extreme viewport edges if reflection clips
    float edgeFade = smoothstep(0.0, 0.04, reflUv.x) * smoothstep(1.0, 0.96, reflUv.x)
                   * smoothstep(0.0, 0.04, reflUv.y) * smoothstep(1.0, 0.96, reflUv.y);
    if (edgeFade < 0.99) {
      vec3 rdRefl = reflect(rd, Nw);
      if (rdRefl.y < 0.01) rdRefl = normalize(vec3(rdRefl.x, 0.01, rdRefl.z));
      reflCol = mix(evalPhysicalSky(rdRefl, sunDir, turbidity, sunInt, true), reflCol, edgeFade);
    }
  }

  // 4. Crisp Direct Solar Specular Glint + Wave-Crest Micro-Foam
  vec3 sunCol = sunColorPhysical(sunDir, turbidity) * sunInt;
  float waterRough = clamp(0.022 + sigmaW * 0.55 + length(wGrad) * 0.08, 0.02, 0.28);
  WorldLightAtom wAtom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, pW + vec3(0.0, 0.22, 0.0));
  vec3 sunGlint = evalPBRDirect(Nw, V, sunDir, vec3(0.02), waterRough, 0.0, sunCol) * wAtom.sunShadow * 2.2;

  float crestFoam = smoothstep(0.42, 1.35, -w.w + length(wGrad) * 0.9) * smoothstep(0.008, 0.04, abs(w.x) + length(wGrad) * 0.12);
  // Subtle natural shoreline foam where water meets wet basalt/plinth (waterPath < 0.16m)
  float shoreFoam = (1.0 - smoothstep(0.02, 0.16, waterPath)) * (0.22 + 0.55 * waveEnergy);
  vec3 foamCol = (sunCol * 0.28 * wAtom.sunShadow + wAtom.irradiance * 0.85) * vec3(0.92, 0.96, 0.98);

  vec3 col = mix(underwater, reflCol, clamp(fresnel, 0.02, 0.98)) + sunGlint;
  col = mix(col, foamCol, clamp(max(crestFoam * 0.72, shoreFoam * 0.42), 0.0, 0.78));
  col = applyAerialFog(col, uCamPos, rd, dist, sunDir, turbidity, sunInt, mistDensity);

  // Seamless infinite sea horizon blend at extreme caldera perimeter
  float horizonBlend = smoothstep(92.0, 148.0, length(pW.xz));
  if (horizonBlend > 0.001) {
    vec3 horizonSky = evalPhysicalSky(normalize(vec3(rd.x, max(rd.y, 0.005), rd.z)), sunDir, turbidity, sunInt, false);
    col = mix(col, horizonSky, horizonBlend);
  }

  // ---- Live X-Ray Diagnostic Modes ----
  if (vizMode == 1) {
    col = wAtom.irradiance * 1.35 + vec3(0.05, 0.45, 0.65) * 0.15;
  } else if (vizMode == 2) {
    float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.4);
    float ringWave = abs(fract(length(pW.xz) * 0.75) - 0.5);
    float gridLine = smoothstep(0.45, 0.495, ringWave);
    col = vec3(0.06, 0.68, 0.96) * (0.22 + 0.55 * luma) + vec3(0.35, 0.95, 1.0) * (gridLine * 0.35 + waveEnergy * 0.45);
  } else if (vizMode == 3) {
    float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.4);
    vec3 frostSleep = vec3(0.04, 0.14, 0.28) * (0.35 + 0.75 * luma);
    vec3 activeWave = mix(vec3(0.05, 0.85, 0.95), vec3(1.0, 0.76, 0.22), waveEnergy);
    col = mix(frostSleep, activeWave * (0.55 + 0.65 * waveEnergy), clamp(waveEnergy * 1.4, 0.0, 1.0));
    if (uClipPlanes.w > 0.5) {
      vec2 bMin = uScissorNorm.xy;
      vec2 bMax = uScissorNorm.zw;
      bool insideBox = screenUv.x >= bMin.x && screenUv.x <= bMax.x && screenUv.y >= bMin.y && screenUv.y <= bMax.y;
      vec2 pxDistMin = abs((screenUv - bMin) * uViewport.xy);
      vec2 pxDistMax = abs((screenUv - bMax) * uViewport.xy);
      float edgeDist = min(min(pxDistMin.x, pxDistMax.x), min(pxDistMin.y, pxDistMax.y));
      if (insideBox && edgeDist < 2.2) {
        col = vec3(0.15, 1.0, 0.85) * 1.8;
      } else if (insideBox) {
        col += vec3(0.03, 0.16, 0.20);
      }
    }
  } else if (vizMode == 4) {
    float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.3);
    col = heatmapIceToGold(clamp(dist * uViewport.w * 8.0, 0.0, 1.0)) * (0.38 + 0.75 * luma);
  }

  outColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

// ---- 4. EARLY-Z ZERO-OVERDRAW PHYSICAL SKY SHADER (z = 1.0 -> shades ONLY open sky pixels!) ----

export const SKY_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 1.0, 1.0);
}
`;

export const SKY_FRAG = `#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
out vec4 outColor;

uniform vec3 uCamForward;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec4 uViewport;   // xy = res, z = tanHalfFov, w = aspect
uniform vec4 uSun;        // xyz = sunDir, w = sunIntensity
uniform vec4 uAtmo;       // x = turbidity, y = mistDensity, z = exposure, w = detailScale
uniform int uVizMode;

${ATOM_SHARED_MATH}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamForward + uCamRight * (ndc.x * uViewport.w * uViewport.z) + uCamUp * (ndc.y * uViewport.z));
  vec3 sunDir = normalize(uSun.xyz);
  vec3 col = evalPhysicalSky(rd, sunDir, uAtmo.x, uSun.w, true);

  if (uVizMode == 1) {
    col *= 0.28;
  } else if (uVizMode == 2) {
    col = vec3(0.02, 0.05, 0.11) + col * 0.14;
  } else if (uVizMode == 3) {
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = vec3(0.03, 0.09, 0.19) * (0.35 + 0.55 * clamp(luma, 0.0, 1.5));
  } else if (uVizMode == 4) {
    col *= 0.20;
  }

  outColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

// ---- 5. ADDITIVE VOLUMETRIC GOD-RAYS FROM PERSISTENT 3D WORLD RADIANCE CACHE (0 Raymarching!) ----

export const GODRAY_FRAG = `#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uDepthTex;
uniform sampler2D uRadianceIrrad;
uniform sampler2D uRadianceDir;

uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec4 uViewport;   // xy = res, z = tanHalfFov, w = aspect
uniform vec4 uClipPlanes; // x = zNear, y = zFar, z = frameIndex, w = 0
uniform vec4 uSun;        // xyz = sunDir, w = sunIntensity
uniform vec4 uAtmo;       // x = turbidity, y = mistDensity, z = exposure, w = detailScale

${ATOM_SHARED_MATH}

void main() {
  vec3 sunDir = normalize(uSun.xyz);
  float mistDensity = uAtmo.y;
  if (sunDir.y <= 0.02 || mistDensity <= 0.0008) {
    outColor = vec4(0.0);
    return;
  }

  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamForward + uCamRight * (ndc.x * uViewport.w * uViewport.z) + uCamUp * (ndc.y * uViewport.z));
  float mu = dot(rd, sunDir);
  if (mu <= 0.15) {
    outColor = vec4(0.0);
    return;
  }

  // Reconstruct linear scene distance from hardware depth buffer!
  float rawD = texture(uDepthTex, vUv).r;
  float zNear = uClipPlanes.x;
  float zFar = uClipPlanes.y;
  float zNdc = rawD * 2.0 - 1.0;
  float viewZ = (2.0 * zNear * zFar) / max(zFar + zNear - zNdc * (zFar - zNear), 1e-4);
  float dist = viewZ / max(dot(rd, uCamForward), 0.15);

  float maxShaftT = min(dist, 26.0);
  float shaftPhase = pow(mu, 6.0) * 0.85 + 0.10;
  vec3 sunCol = sunColorPhysical(sunDir, uAtmo.x) * uSun.w;

  float shaftAccum = 0.0;
  const int SHAFT_STEPS = 4;
  float dt = maxShaftT / float(SHAFT_STEPS);
  float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + uClipPlanes.z * 1.618) * 43758.5453);

  for (int i = 0; i < SHAFT_STEPS; i++) {
    float st = (float(i) + dither) * dt;
    vec3 sp = uCamPos + rd * st;
    if (sp.y > -0.2 && sp.y < 12.5 && abs(sp.x) < 18.0 && abs(sp.z) < 18.0) {
      WorldLightAtom atom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, sp);
      shaftAccum += atom.sunShadow * exp(-max(sp.y, 0.0) * 0.24);
    }
  }
  shaftAccum = (shaftAccum / float(SHAFT_STEPS)) * (maxShaftT / 26.0);
  vec3 godRay = sunCol * shaftAccum * shaftPhase * mistDensity * 8.5;
  outColor = vec4(max(godRay, vec3(0.0)), 1.0);
}
`;
