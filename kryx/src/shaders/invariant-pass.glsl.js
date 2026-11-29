// KRYX v0.4 — Invariant-Field Single-Pass Shaders (Zero FBO Flushes, Zero Per-Pixel Raymarching!)
// Unified mathematical paradigm:
//   L(x, w, t) = Invariant Fields (synthesized once: Material Array, 3D GI, Shadow Field, Env Cubemap)
//              + Live Analytical Dynamics (Wave-Field Hessian Caustics, Micro-Horizon Self-Shadow, Two-Lobe GGX)
//              -> Single Hardware-MSAA Pass directly to Screen (inline AgX)!

const INVARIANT_MATH_GLSL = `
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
const float MAT_FLORA = 7.0;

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

// HDR-in-RGBA8 Cubemap Codec (stores up to 28 EV dynamic range inside tiny mipmapped RGBA8 Cubemap!)
vec3 encodeCubeHdr(vec3 hdr) {
  vec3 h = max(hdr, vec3(0.0));
  return sqrt(h / (h + vec3(1.0)));
}

vec3 decodeCubeHdr(vec3 enc) {
  vec3 c2 = clamp(enc, vec3(0.0), vec3(0.982));
  c2 = c2 * c2;
  return c2 / max(vec3(1.0) - c2, vec3(0.035));
}

vec3 sunColorPhysical(vec3 sunDir, float turbidity) {
  float elev = clamp(sunDir.y, -0.05, 1.0);
  float airmass = 1.0 / (max(elev, 0.03) + 0.14 * pow(max(elev, 0.0) + 0.07, 1.25));
  vec3 opticalDepth = vec3(0.058, 0.135, 0.315) * airmass * (0.65 + 0.25 * turbidity);
  vec3 trans = exp(-opticalDepth);
  float horizonFade = smoothstep(-0.04, 0.06, sunDir.y);
  return trans * vec3(1.14, 1.02, 0.92) * horizonFade;
}

// Physical Rayleigh + Mie Atmosphere with Two-Layer Lit Nordic Cumulus & High Cirrus Clouds
vec3 evalPhysicalSky(vec3 rd, vec3 sunDir, float turbidity, float sunIntensity, bool includeSunDisc) {
  float mu = dot(rd, sunDir);
  float sunEl = clamp(sunDir.y, -0.08, 1.0);
  float dayFactor = smoothstep(-0.05, 0.22, sunEl);
  float goldenFactor = smoothstep(-0.04, 0.12, sunEl) * (1.0 - smoothstep(0.14, 0.48, sunEl));

  vec3 zenith = mix(vec3(0.012, 0.028, 0.092), vec3(0.028, 0.092, 0.275), dayFactor);
  vec3 horiz  = mix(vec3(0.085, 0.115, 0.21), vec3(0.40, 0.56, 0.78), dayFactor);
  horiz = mix(horiz, vec3(0.98, 0.44, 0.14), goldenFactor * 0.86);

  float horizonCurve = pow(1.0 - clamp(rd.y, 0.0, 1.0), 3.4);
  vec3 sky = mix(zenith, horiz, horizonCurve);

  // Analytical Mie Forward Scatter + Optical Solar Aureole (replaces Bloom FBOs!)
  float g = 0.79;
  float g2 = g * g;
  float miePhase = (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * mu, 0.0018), 1.5));
  vec3 sunCol = sunColorPhysical(sunDir, turbidity);
  sky += sunCol * miePhase * (0.30 + 0.18 * turbidity) * (0.45 + 0.55 * horizonCurve) * sunIntensity * 0.34;

  // Soft wide atmospheric corona around sun
  float corona = pow(max(0.0, mu), 18.0) * 0.45 + pow(max(0.0, mu), 160.0) * 1.65;
  sky += sunCol * sunIntensity * corona * 0.28 * smoothstep(-0.03, 0.05, sunDir.y);

  float antiSolar = pow(max(0.0, -mu), 2.0) * horizonCurve * goldenFactor;
  sky += vec3(0.28, 0.16, 0.26) * antiSolar * 0.48;

  // Two-layer volumetric-lit Nordic stratocumulus + golden-rimmed cirrus clouds
  if (rd.y > 0.02) {
    vec2 cloudUv = rd.xz / (rd.y + 0.15) * 0.42;
    float c1 = noise2D(cloudUv * 1.2 + vec2(1.7, 0.4));
    float c2 = noise2D(cloudUv * 2.7 - vec2(0.9, 2.1));
    float c3 = noise2D(cloudUv * 5.8 + vec2(3.1, -1.4));
    float density = c1 * 0.56 + c2 * 0.30 + c3 * 0.14;
    float cloudMask = smoothstep(0.50, 0.84, density)
                    * smoothstep(0.02, 0.18, rd.y)
                    * (1.0 - smoothstep(0.55, 0.94, rd.y));

    // Directional cloud silver-lining (sample density offset toward sun!)
    vec2 sunStep = sunDir.xz / max(rd.y + 0.25, 0.25) * 0.09;
    float dSun = noise2D((cloudUv + sunStep) * 1.2 + vec2(1.7, 0.4)) * 0.65
               + noise2D((cloudUv + sunStep) * 2.7 - vec2(0.9, 2.1)) * 0.35;
    float silverLining = exp(-max(0.0, dSun - 0.42) * 3.8);
    float fwdScatter = pow(max(0.0, mu), 4.0) * 0.85 + 0.15;

    vec3 cloudDark = mix(zenith * 1.4, horiz * 0.68, horizonCurve);
    vec3 cloudBright = sunCol * (1.45 + 2.2 * fwdScatter * silverLining) + horiz * 0.35;
    vec3 cloudCol = mix(cloudDark, cloudBright, clamp(0.25 + 0.75 * silverLining * (0.4 + 0.6 * fwdScatter), 0.0, 1.0));
    sky = mix(sky, cloudCol, cloudMask * 0.58);
  }

  if (includeSunDisc && sunDir.y > -0.02) {
    float sunDisc = smoothstep(0.99958, 0.99988, mu);
    sky += sunCol * sunIntensity * 16.0 * sunDisc;
  }

  if (rd.y < 0.0) {
    sky = mix(sky, horiz * 0.22, smoothstep(0.0, -0.35, rd.y));
  }
  return max(sky, vec3(0.0));
}

// Two-Lobe Optical GGX BRDF: Primary Sharp Specular + Wide Optical Scatter Tail (zero Bloom FBO needed!)
vec3 evalPBRTwoLobe(vec3 N, vec3 V, vec3 L, vec3 albedo, float roughness, float metallic, vec3 lightCol) {
  float NoL = max(dot(N, L), 0.0);
  if (NoL <= 0.0) return vec3(0.0);
  vec3 H = normalize(V + L);
  float NoV = max(dot(N, V), 0.001);
  float NoH = max(dot(N, H), 0.0);
  float VoH = max(dot(V, H), 0.0);

  // Lobe 1: Primary crisp GGX
  float a = roughness * roughness;
  float a2 = max(a * a, 0.00035);
  float dDen = (NoH * a2 - NoH) * NoH + 1.0;
  float D1 = a2 / (PI * dDen * dDen + 1e-6);

  // Lobe 2: Soft optical lens/surface scatter tail (replaces heavy 3-pass Bloom blur!)
  float rW = clamp(roughness * 2.2 + 0.14, 0.16, 0.85);
  float aW2 = rW * rW * rW * rW;
  float dDenW = (NoH * aW2 - NoH) * NoH + 1.0;
  float D2 = aW2 / (PI * dDenW * dDenW + 1e-6);

  float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  float gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  float Vis = 0.5 / max(gv + gl, 1e-5);

  vec3 F0 = mix(vec3(0.04), albedo, metallic);
  vec3 F = F0 + (1.0 - F0) * pow(clamp(1.0 - VoH, 0.0, 1.0), 5.0);

  float multiScatter = 1.0 + a * 0.42;
  vec3 spec = (D1 * Vis * multiScatter + D2 * 0.055) * F;
  vec3 kD = (1.0 - F) * (1.0 - metallic);
  return (kD * albedo / PI + spec) * lightCol * NoL;
}

vec3 applyAerialFog(vec3 col, vec3 ro, vec3 rd, float dist, vec3 sunDir, float turbidity, float sunInt, float mistDensity) {
  float d = min(dist, 105.0);
  float dFog = max(0.0, d - 6.0);
  float h0 = max(ro.y, 0.0);
  float h1 = max(ro.y + rd.y * d, 0.0);
  float avgHeightFactor = exp(-0.26 * (h0 + h1) * 0.5);
  float fogOptical = mistDensity * dFog * (0.30 + 0.95 * avgHeightFactor);
  float fogAmount = 1.0 - exp(-fogOptical);
  vec3 fogColor = evalPhysicalSky(normalize(vec3(rd.x, max(rd.y, 0.02), rd.z)), sunDir, turbidity, sunInt, false) * 0.86;
  return mix(col, fogColor, clamp(fogAmount, 0.0, 0.86));
}

// Inline Authentic AgX Filmic Cinema Tonemapper + Subtle Lens Vignette + Triangular Dither
// Zero post-processing FBOs!
vec3 agxContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         - 6.868    * x2 * x
         + 0.4298   * x2
         + 0.1191   * x
         - 0.00232;
}

vec3 finalizeDisplay(vec3 hdr, vec2 fragCoord, vec2 screenRes, float exposure, int vizMode, float tonemapFlag) {
  if (tonemapFlag < 0.5) {
    return encodeCubeHdr(hdr);
  }
  vec3 val = max(hdr * (vizMode == 0 ? exposure : 1.06), vec3(1e-6));

  const mat3 agx_mat = mat3(
    0.842479062253094,  0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772,  0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agx_mat_inv = mat3(
     1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433,  1.15107367264116
  );

  val = agx_mat * val;
  const float minEv = -12.47393;
  const float maxEv = 4.026069;
  val = (clamp(log2(max(val, vec3(1e-6))), minEv, maxEv) - minEv) / (maxEv - minEv);
  val = agx_mat_inv * agxContrastApprox(val);

  vec3 luma = vec3(dot(val, vec3(0.2126, 0.7152, 0.0722)));
  val = mix(luma, val, 1.15);
  val = pow(clamp(val, 0.0, 1.0), vec3(1.10));

  if (vizMode == 0) {
    vec2 q = fragCoord / max(screenRes, vec2(1.0)) - 0.5;
    float vig = 1.0 - dot(q, q) * 0.34;
    val *= clamp(vig, 0.70, 1.0);
  }

  float r1 = fract(sin(dot(fragCoord, vec2(12.9898, 78.233))) * 43758.5453);
  float r2 = fract(sin(dot(fragCoord + 19.31, vec2(39.346, 11.135))) * 24634.6345);
  return clamp(val + (r1 + r2 - 1.0) / 255.0, 0.0, 1.0);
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

// Shared GPU vertex transform supporting all 5 draw modes:
//   0 = static manifold (monolith, fjord, custom world meshes)
//   1 = instanced chamfered basalt columns (fixed 5.5cm top bevel + baked neighbor Contact AO!)
//   2 = dynamic hovering gyroscope rings & obsidian core
//   3 = instanced rigid boulders / props [tx, ty, tz, scale, rotY, tiltX, tiltZ, ao]
//   4 = instanced wind-swaying Nordic moss & grass tufts [tx, ty, tz, scale, rotY, tint, seed, ao]
const ATOM_VERTEX_TRANSFORM = `
mat2 vRot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void computeAtomWorld(
  vec3 localPos,
  vec3 localNorm,
  vec2 localUv,
  vec4 localMeta,
  int drawMode,
  float ringAngle,
  float time,
  vec4 inst0,
  vec4 inst1,
  out vec3 worldPos,
  out vec3 worldNorm,
  out vec2 outUv,
  out float outAO
) {
  outUv = localUv;
  outAO = localMeta.y;

  if (drawMode == 1) {
    // Instanced Hexagonal Basalt Column: inst0=(cx,cz,topY,radius), inst1=(tiltX,tiltZ,seed,neighborAO)
    vec2 wxz = inst0.xy + localPos.xz * inst0.w;
    float topHere = inst0.z + localPos.x * inst1.x + localPos.z * inst1.y;
    float bottomY = -1.65;
    float wy;
    if (localPos.y < 0.25) {
      wy = bottomY;
    } else if (localPos.y < 0.85) {
      wy = mix(bottomY, topHere - 0.055, localPos.y);
    } else {
      wy = topHere - (1.0 - localPos.y) * 1.22;
    }
    worldPos = vec3(wxz.x, wy, wxz.y);
    worldNorm = normalize(localNorm);
    // Offset UV per column seed + scale V to true world meters so basalt fractures never stretch!
    outUv = vec2(localUv.x + inst1.z * 3.7, (localPos.y > 0.99) ? (localUv.y + inst1.z * 2.1) : (wy * 0.48 + inst1.z * 1.9));
    // Multiply column's vertical contact AO by pre-baked neighbor crevice AO!
    outAO = localMeta.y * mix(inst1.w, 1.0, smoothstep(0.65, 1.0, localPos.y));
  } else if (drawMode == 2) {
    // Dynamic Hovering Harmonic Gyroscope Rings & Faceted Obsidian Core at (0, 4.35, 0)
    vec3 p = localPos;
    vec3 n = localNorm;
    float partId = localMeta.z;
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
  } else if (drawMode == 3) {
    // Instanced Rigid Volcanic Boulders / Custom Instanced Props:
    // inst0=(tx, ty, tz, scale), inst1=(rotY, tiltX, tiltZ, ao)
    vec3 p = localPos * inst0.w;
    vec3 n = localNorm;
    p.yz = vRot2(inst1.y) * p.yz; n.yz = vRot2(inst1.y) * n.yz;
    p.xy = vRot2(inst1.z) * p.xy; n.xy = vRot2(inst1.z) * n.xy;
    p.xz = vRot2(inst1.x) * p.xz; n.xz = vRot2(inst1.x) * n.xz;
    worldPos = p + inst0.xyz;
    worldNorm = normalize(n);
    outUv = localUv * (0.7 + inst0.w * 0.7) + vec2(inst1.x, inst1.y);
    outAO = localMeta.y * inst1.w;
  } else if (drawMode == 4) {
    // Instanced Wind-Swaying Nordic Moss & Grass Tufts:
    // inst0=(tx, ty, tz, scale), inst1=(rotY, tint, seed, ao)
    vec3 p = localPos * inst0.w;
    vec3 n = localNorm;
    p.xz = vRot2(inst1.x) * p.xz;
    n.xz = vRot2(inst1.x) * n.xz;
    float sway = sin(time * 1.65 + inst0.x * 0.9 + inst0.z * 0.7 + inst1.z * 6.28) * 0.045 * inst0.w * localMeta.z;
    p.x += sway;
    p.z += sway * 0.6;
    worldPos = p + inst0.xyz;
    worldNorm = normalize(n);
    outAO = localMeta.y * inst1.w;
  } else {
    worldPos = localPos;
    worldNorm = normalize(localNorm);
  }
}
`;

// ---- 1. FROZEN HARDWARE SUN SHADOW FIELD SHADER (1024x1024 DEPTH24, 0 ms on camera move!) ----

export const SHADOW_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aMeta;
layout(location = 4) in vec4 aInst0;
layout(location = 5) in vec4 aInst1;

uniform mat4 uLightViewProj;
uniform int uDrawMode;
uniform float uRingAngle;
uniform float uTime;

${ATOM_VERTEX_TRANSFORM}

void main() {
  vec3 wp, wn; vec2 uv; float ao;
  computeAtomWorld(aPos, aNorm, aUv, aMeta, uDrawMode, uRingAngle, uTime, aInst0, aInst1, wp, wn, uv, ao);
  gl_Position = uLightViewProj * vec4(wp, 1.0);
}
`;

export const SHADOW_FRAG = `#version 300 es
precision mediump float;
void main() {}
`;

// ---- 2. SINGLE-PASS WORLD FIELD-ATOM SHADER (Synthesized Geology + Micro-Horizon Shadow + 3D GI + Inline AgX!) ----

export const ATOM_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aMeta; // x=matId, y=contactAO, z=partId, w=edgeHint
layout(location = 4) in vec4 aInst0;
layout(location = 5) in vec4 aInst1;

uniform mat4 uViewProj;
uniform mat4 uLightViewProj;
uniform int uDrawMode;
uniform float uRingAngle;
uniform float uTime;

out vec3 vWorldPos;
out vec3 vWorldNorm;
out vec2 vUv;
out vec4 vMeta;      // x=matId, y=bakedContactAO, z=partId, w=edgeHint
out vec4 vShadowCoord;
out float vTint;

${ATOM_VERTEX_TRANSFORM}

void main() {
  vec3 wp, wn; vec2 uv; float ao;
  computeAtomWorld(aPos, aNorm, aUv, aMeta, uDrawMode, uRingAngle, uTime, aInst0, aInst1, wp, wn, uv, ao);
  vWorldPos = wp;
  vWorldNorm = wn;
  vUv = uv;
  vMeta = vec4(aMeta.x, ao, aMeta.z, aMeta.w);
  vShadowCoord = uLightViewProj * vec4(wp + wn * 0.04, 1.0);
  vTint = (uDrawMode == 4) ? aInst1.y : 0.0;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const ATOM_FRAG = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
precision highp sampler2DArray;

in vec3 vWorldPos;
in vec3 vWorldNorm;
in vec2 vUv;
in vec4 vMeta;
in vec4 vShadowCoord;
in float vTint;

out vec4 outColor;

uniform sampler2DArray uMatAlbedo;
uniform sampler2DArray uMatRelief;
uniform sampler2D uRadianceIrrad;
uniform sampler2D uRadianceDir;
uniform sampler2DShadow uShadowMap;
uniform samplerCube uEnvCube;

uniform vec3 uCamPos;
uniform vec4 uViewport;      // xy = res, z = tanHalfFov, w = pixelConeAngle
uniform vec4 uSun;           // xyz = sunDir, w = sunIntensity
uniform vec4 uAtmo;          // x = turbidity, y = mistDensity, z = exposure, w = detailScale
uniform vec4 uWaterRing;     // x = clarity, y = breeze, z = ringGlow, w = ringAngle
uniform vec4 uModeParams;    // x = vizMode, y = tonemapFlag (1=screen, 0=cubemap), z = quality, w = time

${INVARIANT_MATH_GLSL}

// Hardware 5-tap rotated Poisson PCF Shadow (20 hardware comparisons via sampler2DShadow!)
float sampleShadowPCF(vec4 sc, int quality) {
  vec3 proj = sc.xyz / max(sc.w, 1e-5) * 0.5 + 0.5;
  if (proj.x < 0.01 || proj.x > 0.99 || proj.y < 0.01 || proj.y > 0.99 || proj.z > 0.999) {
    return 1.0;
  }
  float z = proj.z - 0.0018;
  if (quality == 0) {
    return texture(uShadowMap, vec3(proj.xy, z));
  }
  float r = (quality >= 2 ? 1.55 : 1.15) / 1024.0;
  float ang = hash12(gl_FragCoord.xy) * TAU;
  mat2 rot = rot2(ang);
  float s = texture(uShadowMap, vec3(proj.xy, z)) * 0.28;
  s += texture(uShadowMap, vec3(proj.xy + rot * vec2( 0.85,  0.35) * r, z)) * 0.18;
  s += texture(uShadowMap, vec3(proj.xy + rot * vec2(-0.85, -0.35) * r, z)) * 0.18;
  s += texture(uShadowMap, vec3(proj.xy + rot * vec2(-0.35,  0.85) * r, z)) * 0.18;
  s += texture(uShadowMap, vec3(proj.xy + rot * vec2( 0.35, -0.85) * r, z)) * 0.18;
  return s;
}

// Derivative-based Cotangent Frame (zero tangent vertex attributes needed!)
mat3 buildTBN(vec3 N, vec3 p, vec2 uv) {
  vec3 dp1 = dFdx(p);
  vec3 dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv);
  vec2 duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float maxLen = max(dot(T, T), dot(B, B));
  if (maxLen < 1e-10) {
    vec3 up = abs(N.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    T = normalize(cross(up, N));
    B = cross(N, T);
    return mat3(T, B, N);
  }
  float invMax = inversesqrt(maxLen);
  return mat3(T * invMax, B * invMax, N);
}

void main() {
  vec3 p = vWorldPos;
  vec3 Ngeom = normalize(vWorldNorm);
  vec3 toCam = uCamPos - p;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 1e-4);

  int vizMode = int(uModeParams.x + 0.5);
  bool isCubePass = (uModeParams.y < 0.5);
  int quality = int(uModeParams.z + 0.5);

  vec3 sunDir = normalize(uSun.xyz);
  float sunInt = uSun.w;
  float turbidity = uAtmo.x;
  float mistDensity = uAtmo.y;
  float exposure = uAtmo.z;
  float ringGlow = uWaterRing.z;

  float matId = vMeta.x;
  float contactAO = vMeta.y;
  float partId = vMeta.z;

  // Map material ID to our synthesized 512x512x6 Geological Material Array!
  float layer = 0.0;
  if (matId < 1.5) layer = 0.0;       // Basalt
  else if (matId < 2.5) layer = 1.0;  // Travertine
  else if (matId < 3.5) layer = 2.0;  // Bronze / Gold
  else if (matId < 4.5) layer = 3.0;  // Pool Floor
  else if (matId < 5.5) layer = 4.0;  // Fjord Cliff
  else if (matId < 6.5) layer = 0.0;  // Obsidian (uses crisp facet height)
  else layer = 5.0;                   // Nordic Moss / Flora

  // Build analytical TBN frame & perform 3-step Steep Parallax + Micro-Horizon Self-Shadowing!
  mat3 TBN = buildTBN(Ngeom, p, vUv);
  vec2 uv = vUv;
  float reliefFactor = 0.0;
  float microShadow = 1.0;

  if (!isCubePass && matId < 5.5 && dist < 15.0 && quality >= 1) {
    vec3 vTan = normalize(transpose(TBN) * V);
    float fade = 1.0 - smoothstep(8.5, 15.0, dist);
    float depthScale = ((matId < 2.5) ? 0.022 : 0.012) * fade;
    vec2 pStep = (vTan.xy / max(vTan.z, 0.35)) * (depthScale / 3.0);
    float curLayer = 1.0;
    vec2 curUv = uv;
    float h = texture(uMatRelief, vec3(curUv, layer)).b;
    for (int i = 0; i < 3; i++) {
      if (h < curLayer) {
        curUv -= pStep;
        curLayer -= 0.333;
        h = texture(uMatRelief, vec3(curUv, layer)).b;
      }
    }
    uv = curUv;
    reliefFactor = fade * (1.0 - h);
  }

  // 2 hardware mipmapped + 16x anisotropic geological lookups (replaces 60+ ALU noise ops!)
  vec4 albCav = texture(uMatAlbedo, vec3(uv, layer));
  vec4 relRgh = texture(uMatRelief, vec3(uv, layer));

  vec3 nTan = vec3(relRgh.rg * 2.0 - 1.0, 0.0);
  nTan.z = sqrt(max(1.0 - dot(nTan.xy, nTan.xy), 0.05));
  vec3 Nsurf = normalize(TBN * nTan);

  float h0 = relRgh.b;
  float cavityAO = albCav.a;
  float roughness = relRgh.a;
  vec3 albedo = albCav.rgb;
  float metallic = 0.0;
  vec3 emissive = vec3(0.0);

  // Analytical Micro-Horizon Self-Shadowing: 1 height lookup toward sun casts crisp micro-shadows!
  if (!isCubePass && matId < 5.5 && dist < 24.0) {
    vec3 lTan = normalize(transpose(TBN) * sunDir);
    if (lTan.z > 0.04) {
      float hSun = texture(uMatRelief, vec3(uv + lTan.xy * 0.016, layer)).b;
      float occ = clamp((hSun - h0) * 4.2, 0.0, 0.72);
      microShadow = 1.0 - occ * (1.0 - smoothstep(14.0, 24.0, dist));
    }
  }

  // Capillary waterline physics: dark, glossy wet volcanic rock & travertine near y = 0..0.34m!
  float wetNoise = (h0 - 0.5) * 0.14;
  float wetness = clamp(1.0 - smoothstep(-0.04, 0.32 + wetNoise, p.y), 0.0, 1.0);

  if (matId < 1.5) {
    // MAT_BASALT + lush synthesized velvet moss on upward-facing dry basalt caps!
    float mossMask = smoothstep(0.62, 0.85, Ngeom.y) * smoothstep(0.28, 0.82, p.y) * smoothstep(0.24, 0.66, h0 + 0.14);
    if (mossMask > 0.02) {
      vec4 mossAlb = texture(uMatAlbedo, vec3(uv * 1.4, 5.0));
      vec4 mossRel = texture(uMatRelief, vec3(uv * 1.4, 5.0));
      vec3 nMoss = vec3(mossRel.rg * 2.0 - 1.0, 0.0);
      nMoss.z = sqrt(max(1.0 - dot(nMoss.xy, nMoss.xy), 0.1));
      albedo = mix(albedo, mossAlb.rgb, mossMask * 0.88);
      cavityAO = mix(cavityAO, mossAlb.a, mossMask * 0.75);
      roughness = mix(roughness, mossRel.a, mossMask * 0.85);
      Nsurf = normalize(mix(Nsurf, normalize(TBN * nMoss), mossMask * 0.65));
    }
    // Wet glossy volcanic shoreline!
    float wetEff = wetness * (1.0 - mossMask * 0.65);
    albedo *= mix(1.0, 0.34, wetEff);
    roughness = mix(roughness, 0.075, wetEff * 0.94);
    Nsurf = normalize(mix(Nsurf, Ngeom, wetEff * 0.35));
  } else if (matId < 2.5) {
    // MAT_TRAVERTINE — subtle weathering gradient + warm golden resonance shimmer on inner arch faces!
    albedo *= (0.76 + 0.24 * smoothstep(0.3, 4.5, p.y));
    albedo *= mix(1.0, 0.44, wetness);
    roughness = mix(roughness, 0.11, wetness * 0.88);
    if (partId > 3.5) {
      // Subtle warm golden light reflection carved into inner sanctuary stone grooves near the ring
      float ringNear = exp(-pow((p.y - 4.35) * 0.65, 2.0));
      float grooveGlow = (1.0 - smoothstep(0.25, 0.58, cavityAO)) * ringNear;
      emissive += vec3(1.0, 0.55, 0.14) * ringGlow * grooveGlow * 0.55;
    }
  } else if (matId < 3.5) {
    // MAT_BRONZE — solid burnished gold / bronze with emissive resonance filigree veins!
    metallic = 0.97;
    float rDist = length(p - vec3(0.0, 4.35, 0.0));
    float innerVein = smoothstep(0.92, 0.87, rDist) * smoothstep(0.82, 0.87, rDist);
    float outerVein = smoothstep(1.32, 1.27, rDist) * smoothstep(1.22, 1.27, rDist);
    float grooveMask = 1.0 - smoothstep(0.45, 0.85, cavityAO);
    emissive = vec3(1.0, 0.48, 0.10) * ringGlow * (0.95 * max(innerVein, outerVein) + 0.35 * grooveMask * step(rDist, 1.8));
  } else if (matId < 5.5 && matId > 4.5) {
    // MAT_CLIFF — stratified Nordic volcanic peaks with crisp alpine snow couloirs!
    float snowMask = smoothstep(6.2, 13.0, p.y) * smoothstep(0.56, 0.82, Nsurf.y + (h0 - 0.5) * 0.25);
    vec3 snowCol = vec3(0.68, 0.74, 0.82);
    albedo = mix(albedo, snowCol, snowMask * 0.82);
    roughness = mix(roughness, 0.52, snowMask * 0.7);
  } else if (matId > 5.5 && matId < 6.5) {
    // MAT_OBSIDIAN — mirror-polished volcanic glass octahedron core with cyan-gold edge resonance
    albedo = vec3(0.014, 0.020, 0.030);
    metallic = 0.42;
    roughness = 0.045;
    Nsurf = normalize(mix(Ngeom, Nsurf, 0.22));
    float rimEdge = pow(1.0 - max(dot(Nsurf, V), 0.0), 3.0);
    emissive = vec3(0.08, 0.46, 0.62) * (0.25 + 0.22 * ringGlow) * rimEdge;
  } else if (matId > 6.5) {
    // MAT_FLORA — Nordic moss & coastal grass tufts with backlit golden subsurface translucency!
    vec3 baseCol = mix(vec3(0.045, 0.11, 0.032), vec3(0.18, 0.27, 0.065), vMeta.z);
    baseCol = mix(baseCol, vec3(0.28, 0.24, 0.08), vTint * 0.45 * vMeta.z);
    albedo = baseCol;
    roughness = 0.78;
    Nsurf = Ngeom;
    cavityAO = 1.0;
    // Translucent backlit golden glow when sunlight shines through grass tips
    float backLit = pow(max(dot(-V, sunDir), 0.0), 3.0) * vMeta.z;
    emissive = sunColorPhysical(sunDir, turbidity) * sunInt * vec3(0.22, 0.32, 0.06) * backLit * 0.35;
  }

  // ---- Lighting: Persistent 3D World GI + Frozen 1024^2 PCF Shadow + Pre-Baked Contact AO ----
  WorldLightAtom atom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, p + Ngeom * 0.14);
  vec3 sunCol = sunColorPhysical(sunDir, turbidity) * sunInt;

  float hwShadow = (matId < 4.5 && !isCubePass) ? sampleShadowPCF(vShadowCoord, quality) : atom.sunShadow;
  float directShadow = ((matId < 4.5 && !isCubePass) ? min(hwShadow, mix(1.0, atom.sunShadow, 0.45)) : atom.sunShadow) * microShadow;

  vec3 directLit = evalPBRTwoLobe(Nsurf, V, sunDir, albedo, roughness, metallic, sunCol) * directShadow;

  // Triple-Scale Occlusion: Macro World Radiance AO * Pre-Baked Geometric Contact AO * Micro Cavity AO!
  float totalAO = clamp(atom.ao * contactAO * mix(0.35, 1.0, cavityAO), 0.05, 1.0);

  vec3 F0 = mix(vec3(0.04), albedo, metallic);
  float NoV = max(dot(Nsurf, V), 0.001);
  vec3 F_env = F0 + (max(vec3(1.0 - roughness), F0) - F0) * pow(1.0 - NoV, 5.0);
  vec3 kD = (1.0 - F_env) * (1.0 - metallic);

  float roseAlign = 0.55 + 0.45 * max(dot(Nsurf, atom.dominantDir), 0.0);
  vec3 indirectDiff = kD * albedo * atom.irradiance * roseAlign * totalAO;

  // Mipmapped Environment Cubemap Reflection (real arch/fjord/sky reflections on gold, obsidian & wet basalt!)
  vec3 R = reflect(-V, Nsurf);
  vec3 envRefl = isCubePass
    ? evalPhysicalSky(R, sunDir, turbidity, sunInt, false)
    : decodeCubeHdr(textureLod(uEnvCube, R, roughness * 5.2).rgb);

  vec3 toRingVec = vec3(0.0, 4.35, 0.0) - p;
  float ringDistSq = dot(toRingVec, toRingVec);
  vec3 ringDir = toRingVec * inversesqrt(max(ringDistSq, 0.01));
  if (!isCubePass) {
    float ringSpecAlign = pow(max(dot(R, ringDir), 0.0), mix(48.0, 5.0, roughness));
    envRefl += vec3(1.0, 0.62, 0.22) * ringGlow * ringSpecAlign / (1.0 + 0.12 * ringDistSq);
  }
  vec3 envBlurred = mix(envRefl, atom.irradiance * 1.15, roughness * roughness * 0.85);
  float specAO = clamp(pow(NoV + totalAO, exp2(-16.0 * roughness - 1.0)) - 1.0 + totalAO, 0.06, 1.0);
  vec3 indirectSpec = F_env * envBlurred * specAO * (1.0 - 0.30 * roughness);

  // Local warm golden point-light from hovering resonance ring
  vec3 ringDirect = vec3(0.0);
  if (ringDistSq < 110.0) {
    float ringAtten = ringGlow / (1.0 + 0.30 * ringDistSq);
    ringDirect = evalPBRTwoLobe(Nsurf, V, ringDir, albedo, roughness, metallic, vec3(1.0, 0.58, 0.18) * ringAtten * 0.90) * atom.ao * microShadow;
  }

  vec3 col = directLit + indirectDiff + indirectSpec + ringDirect + emissive;
  col = applyAerialFog(col, uCamPos, -V, dist, sunDir, turbidity, sunInt, mistDensity);

  // ---- Live Diagnostic X-Ray Modes ----
  if (!isCubePass) {
    if (vizMode == 1) {
      vec3 gridF = abs(fract((p - RAD_MIN) / (RAD_SIZE / vec3(64.0, 32.0, 64.0))) - 0.5);
      float cellLine = smoothstep(0.45, 0.495, max(gridF.x, max(gridF.y, gridF.z)));
      col = atom.irradiance * 1.45 + vec3(0.06, 0.65, 0.72) * cellLine * 0.18;
    } else if (vizMode == 2) {
      float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.4);
      vec3 atomTint = (matId < 1.5) ? vec3(0.08, 0.88, 0.98)
                    : (matId < 2.5) ? vec3(0.18, 0.98, 0.56)
                    : (matId < 3.5) ? vec3(1.00, 0.74, 0.22)
                    : (matId > 6.5) ? vec3(0.45, 1.00, 0.32)
                    : vec3(0.52, 0.60, 0.98);
      vec3 fN = normalize(cross(dFdx(p), dFdy(p)));
      float crease = 1.0 - abs(dot(fN, Ngeom));
      float edgeGlow = clamp(vMeta.w * 0.42 + smoothstep(0.04, 0.22, crease) * 0.85, 0.0, 1.0);
      col = atomTint * (0.20 + 0.55 * luma) + vec3(0.55, 0.98, 1.0) * edgeGlow * 0.42;
    } else if (vizMode == 3) {
      float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.4);
      bool isDynamic = (matId > 2.5 && matId < 3.5) || (matId > 5.5);
      col = isDynamic ? vec3(1.0, 0.72, 0.22) * (0.45 + 0.75 * luma) : vec3(0.04, 0.14, 0.28) * (0.35 + 0.75 * luma);
    } else if (vizMode == 4) {
      // Visualize Triple-Scale Contact AO + Micro-Horizon Relief + Shadow!
      float reliefViz = clamp((1.0 - totalAO) * 0.65 + reliefFactor * 0.8 + (1.0 - microShadow) * 0.9, 0.0, 1.0);
      col = heatmapIceToGold(reliefViz);
    }
  }

  outColor = vec4(finalizeDisplay(col, gl_FragCoord.xy, uViewport.xy, exposure, vizMode, uModeParams.y), 1.0);
}
`;

// ---- 3. SINGLE-PASS ANALYTICAL CAUSAL WATER CONTINUUM (Exact Wave-Field Hessian Caustics + Parallax Cubemap!) ----

export const WATER_VERT = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aMeta;

uniform mat4 uViewProj;
uniform float uTime;
uniform float uBreeze;

const float TAU = 6.28318530718;
const int MAX_WAVES = 24;

uniform int uWaveCount;
uniform vec4 uWaveA[MAX_WAVES];
uniform vec4 uWaveB[MAX_WAVES];

out vec3 vWorldPos;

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
    if (wa.w <= 0.0005) continue;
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
    float A = wa.w * exp(-wb.w * age) * inversesqrt(1.0 + r * 0.72) * env;
    float kw = TAU / wb.x;
    h += A * cos(kw * r - kw * wb.y * 1.18 * age);
  }
  return h;
}

void main() {
  float wy = evalWaveHeightOnly(aPos.xz);
  vec3 wp = vec3(aPos.x, wy, aPos.z);
  vWorldPos = wp;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const WATER_FRAG = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
precision highp sampler2DArray;

in vec3 vWorldPos;
out vec4 outColor;

uniform sampler2DArray uMatAlbedo;
uniform sampler2DArray uMatRelief;
uniform samplerCube uEnvCube;
uniform sampler2D uRadianceIrrad;
uniform sampler2D uRadianceDir;
uniform sampler2DShadow uShadowMap;

uniform mat4 uLightViewProj;
uniform vec3 uCamPos;
uniform vec4 uViewport;      // xy = res, z = tanHalfFov, w = pixelConeAngle
uniform vec4 uSun;           // xyz = sunDir, w = sunIntensity
uniform vec4 uAtmo;          // x = turbidity, y = mistDensity, z = exposure, w = detailScale
uniform vec4 uWaterRing;     // x = clarity, y = breeze, z = ringGlow, w = ringAngle
uniform vec4 uModeParams;    // x = vizMode, y = useEnvCube (1=on, 0=skyOnly), z = quality, w = time
uniform vec4 uScissorNorm;   // xy = minUv, zw = maxUv (for Equilibrium X-Ray)
uniform float uScissorFlag;

${INVARIANT_MATH_GLSL}

uniform int uWaveCount;
uniform vec4 uWaveA[MAX_WAVES];
uniform vec4 uWaveB[MAX_WAVES];

// Exact analytical submerged pool floor height (eliminates Opaque FBO + blitFramebuffer completely!)
float evalPoolFloorHeight(vec2 xz) {
  float r = length(xz);
  float depth = -0.34 - 1.38 * smoothstep(2.4, 15.5, r);
  float causeway = (1.0 - smoothstep(1.15, 1.85, abs(xz.x)))
                 * smoothstep(2.8, 3.8, xz.y)
                 * (1.0 - smoothstep(9.0, 10.6, xz.y));
  float ripple = 0.045 * sin(xz.x * 1.35 + xz.y * 0.6) * cos(xz.y * 1.15 - xz.x * 0.5);
  return depth * (1.0 - 0.68 * causeway) + ripple;
}

// Analytical shoreline proximity (for natural shore foam & plinth/cluster water contact occlusion!)
float evalShoreProximity(vec2 xz) {
  float r = length(xz);
  float plinthProx = 1.0 - smoothstep(3.75, 4.45, r);
  float c1 = 1.0 - smoothstep(1.8, 3.8, length(xz + vec2(6.1, -4.6)));
  float c2 = 1.0 - smoothstep(1.7, 3.5, length(xz + vec2(-6.3, -4.3)));
  float c3 = 1.0 - smoothstep(2.4, 4.6, length(xz + vec2(8.2, 3.7)));
  float c4 = 1.0 - smoothstep(2.4, 4.5, length(xz + vec2(-8.4, 3.4)));
  float fjordProx = smoothstep(16.0, 21.0, r) * (1.0 - smoothstep(22.0, 32.0, r));
  return clamp(max(plinthProx, max(max(c1, c2), max(max(c3, c4), fjordProx * 0.5))), 0.0, 1.0);
}

// MATHEMATICAL BREAKTHROUGH: Exact Analytical Wave-Field Height, Gradient AND 2x2 Hessian Matrix!
// Enables exact optical Jacobian caustics: C = 1 / |det(I + d * H(h))| with ZERO photon buffers!
struct WaveFieldJet {
  float h;
  vec2 grad;
  vec3 hess; // (hxx, hxz, hzz)
};

WaveFieldJet evalCausalWaterHessian(vec2 xz, float time, float breeze) {
  WaveFieldJet jet;
  jet.h = 0.0;
  jet.grad = vec2(0.0);
  jet.hess = vec3(0.0);

  // Subtle living capillary micro-ripple harmonic for crisp natural water surface & caustic filigree
  float capAmp = 0.0042 + breeze * 0.013;
  vec2 k1 = vec2(1.45, 0.88);
  vec2 k2 = vec2(-1.02, 1.62);
  vec2 k3 = vec2(2.65, -1.78);
  float p1 = dot(xz, k1) - time * 1.15;
  float p2 = dot(xz, k2) - time * 1.42;
  float p3 = dot(xz, k3) - time * 1.95;
  float s1 = sin(p1), c1 = cos(p1);
  float s2 = sin(p2), c2 = cos(p2);
  float s3 = sin(p3), c3 = cos(p3);

  jet.h += capAmp * (s1 + 0.65 * s2 + 0.35 * s3);
  jet.grad += capAmp * (c1 * k1 + 0.65 * c2 * k2 + 0.35 * c3 * k3);
  // Exact 2x2 Hessian of A * sin(k . x - wt) = -A * sin(...) * (k outer k)
  jet.hess -= capAmp * (
    s1 * vec3(k1.x * k1.x, k1.x * k1.y, k1.y * k1.y) +
    0.65 * s2 * vec3(k2.x * k2.x, k2.x * k2.y, k2.y * k2.y) +
    0.35 * s3 * vec3(k3.x * k3.x, k3.x * k3.y, k3.y * k3.y)
  );

  // Sum active dispersive causal wave-vortex packets with exact analytical radial Hessian!
  for (int i = 0; i < MAX_WAVES; i++) {
    if (i >= uWaveCount) break;
    vec4 wa = uWaveA[i];
    vec4 wb = uWaveB[i];
    if (wa.w <= 0.0005) continue;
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
    float A = wa.w * exp(-wb.w * age) * inversesqrt(1.0 + r * 0.72) * env;

    float kw = TAU / wb.x;
    float omega = kw * cg * 1.18;
    float phase = kw * r - omega * age;
    float c = cos(phase);
    float s = sin(phase);

    float dEnv_dr = -dr * invW2;
    float f1 = A * (dEnv_dr * c - kw * s);
    float f2 = A * ((dEnv_dr * dEnv_dr - invW2 - kw * kw) * c - 2.0 * dEnv_dr * kw * s);

    vec2 u = d / r;
    float invR = f1 / r;
    // Exact 2D polar Hessian: H(f(r)) = f''(r) * (u u^T) + (f'(r)/r) * (I - u u^T)
    float diff = f2 - invR;
    jet.h += A * c;
    jet.grad += u * f1;
    jet.hess += vec3(
      diff * u.x * u.x + invR,
      diff * u.x * u.y,
      diff * u.y * u.y + invR
    );
  }
  return jet;
}

// Parallax-Corrected Reflection Cubemap Lookup (sphere radius 24m centered at (0, 1.6, 0))
vec3 sampleParallaxEnvCube(vec3 pW, vec3 R) {
  vec3 center = vec3(0.0, 1.6, 0.0);
  float radius = 24.0;
  vec3 oc = pW - center;
  float b = dot(oc, R);
  float c = dot(oc, oc) - radius * radius;
  float disc = max(b * b - c, 0.0);
  float t = max(-b + sqrt(disc), 0.1);
  vec3 hitDir = normalize((pW + R * t) - center);
  return decodeCubeHdr(textureLod(uEnvCube, hitDir, 0.35).rgb);
}

void main() {
  vec3 pW = vWorldPos;
  vec3 toCam = uCamPos - pW;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 1e-4);
  vec3 rd = -V;

  int vizMode = int(uModeParams.x + 0.5);
  bool useCube = (uModeParams.y > 0.5);
  float time = uModeParams.w;

  vec3 sunDir = normalize(uSun.xyz);
  float sunInt = uSun.w;
  float turbidity = uAtmo.x;
  float mistDensity = uAtmo.y;
  float exposure = uAtmo.z;
  float clarity = uWaterRing.x;
  float breeze = uWaterRing.y;

  // 1. Exact Analytical Wave-Field Height, Gradient & 2x2 Hessian
  WaveFieldJet jet = evalCausalWaterHessian(pW.xz, time, breeze);
  float waveEnergy = clamp(abs(jet.h) * 14.0 + length(jet.grad) * 2.4, 0.0, 1.0);
  float lap = jet.hess.x + jet.hess.z;

  float sigmaW = dist * uViewport.w;
  float rippleAtten = 1.0 / (1.0 + sigmaW * 5.5);
  vec2 wGrad = jet.grad * rippleAtten;
  vec3 Nw = normalize(vec3(-wGrad.x, 1.0, -wGrad.y));
  float NoV = max(dot(Nw, V), 0.002);

  // 2. Exact Air -> Water Schlick Fresnel (IOR 1.333 => F0 = 0.0204)
  float fresnel = 0.0204 + 0.9796 * pow(1.0 - NoV, 5.0);

  // 3. Single-Pass Snell Refraction onto Analytical Submerged Pool Floor + Exact Hessian Caustics!
  vec3 sunCol = sunColorPhysical(sunDir, turbidity) * sunInt;
  float rPool = length(pW.xz);
  vec3 underwater;
  float waterDepth = max(0.04, pW.y - evalPoolFloorHeight(pW.xz));

  if (fresnel < 0.94 && rPool < 28.0) {
    vec3 refrDir = refract(rd, Nw, 0.75);
    float hitT = waterDepth / max(-refrDir.y, 0.14);
    vec3 floorPos = pW + refrDir * min(hitT, 12.0);
    floorPos.y = evalPoolFloorHeight(floorPos.xz);
    float waterPath = length(floorPos - pW);

    // Sample synthesized submerged flagstone & sand material (Layer 3)!
    vec2 floorUv = floorPos.xz * 0.34;
    vec4 fAlb = texture(uMatAlbedo, vec3(floorUv, 3.0));
    float causeway = (1.0 - smoothstep(1.20, 1.85, abs(floorPos.x)))
                   * smoothstep(2.8, 3.8, floorPos.z)
                   * (1.0 - smoothstep(9.0, 10.6, floorPos.z));
    vec3 floorAlbedo = mix(fAlb.rgb * vec3(0.65, 0.78, 0.76), fAlb.rgb * 1.18, causeway);

    // Exact Wave-Field Hessian Jacobian Caustics: C = 1 / |det(I + k * H(h))|!
    vec3 refrSun = refract(-sunDir, vec3(0.0, 1.0, 0.0), 0.75);
    vec2 sunSurfXZ = floorPos.xz - refrSun.xz * (max(0.05, -floorPos.y) / max(abs(refrSun.y), 0.24));
    WaveFieldJet cJet = evalCausalWaterHessian(sunSurfXZ, time, max(breeze, 0.32));
    // Add crisp high-frequency capillary focusing wavelets to Hessian for razor-sharp sun caustic webs!
    vec2 q1 = sunSurfXZ * 2.6 + vec2(time * 0.42, -time * 0.34);
    vec2 q2 = mat2(0.8, -0.6, 0.6, 0.8) * sunSurfXZ * 3.4 + vec2(-time * 0.38, time * 0.48);
    float hMicroXX = -0.32 * sin(q1.x) * cos(q1.y) - 0.24 * cos(q2.x) * sin(q2.y);
    float hMicroZZ = -0.32 * cos(q1.x) * sin(q1.y) - 0.24 * sin(q2.x) * cos(q2.y);
    float hMicroXZ =  0.22 * cos(q1.x) * cos(q1.y) - 0.18 * sin(q2.x) * sin(q2.y);

    float focusK = clamp(waterDepth * 0.95, 0.18, 1.45);
    float mXX = 1.0 + focusK * (cJet.hess.x * 1.35 + hMicroXX);
    float mZZ = 1.0 + focusK * (cJet.hess.z * 1.35 + hMicroZZ);
    float mXZ =       focusK * (cJet.hess.y * 1.35 + hMicroXZ);
    float detH = abs(mXX * mZZ - mXZ * mXZ);
    float caustic = clamp(1.0 / max(detH, 0.16) - 0.85, 0.0, 4.2);
    float poolFade = (1.0 - smoothstep(10.0, 22.0, rPool)) * smoothstep(0.04, 0.22, waterDepth) * exp(-waterDepth * 0.65);

    // Floor shadow from Frozen Hardware Shadow Field + 3D World Radiance GI
    vec4 fSc = uLightViewProj * vec4(floorPos + vec3(0.0, 0.05, 0.0), 1.0);
    vec3 fProj = fSc.xyz / max(fSc.w, 1e-5) * 0.5 + 0.5;
    float fShad = (fProj.x > 0.01 && fProj.x < 0.99 && fProj.y > 0.01 && fProj.y < 0.99)
      ? texture(uShadowMap, vec3(fProj.xy, fProj.z - 0.002))
      : 1.0;

    WorldLightAtom fAtom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, floorPos + vec3(0.0, 0.25, 0.0));
    float NoL = max(sunDir.y, 0.0);
    vec3 floorLit = floorAlbedo * (fAtom.irradiance * fAtom.ao * fAlb.a + sunCol * NoL * fShad * 0.48)
                  + sunCol * caustic * poolFade * fShad * vec3(0.84, 1.00, 0.95) * 0.62;

    // Physical Beer-Lambert exponential spectral water absorption
    vec3 sigmaAbs = vec3(0.76, 0.23, 0.16) / max(clarity, 0.25);
    vec3 transmittance = exp(-min(waterPath, 16.0) * sigmaAbs);
    vec3 deepScatter = mix(vec3(0.004, 0.024, 0.036), vec3(0.014, 0.072, 0.084), clamp(sunDir.y * 2.4, 0.0, 1.0));
    underwater = floorLit * transmittance + deepScatter * (1.0 - transmittance);
  } else {
    underwater = mix(vec3(0.004, 0.022, 0.034), vec3(0.012, 0.064, 0.076), clamp(sunDir.y * 2.4, 0.0, 1.0));
  }

  // 4. Crisp Parallax-Corrected Cubemap Reflection (0.00 ms geometry cost per frame!)
  vec3 R = reflect(rd, Nw);
  if (R.y < 0.008) R = normalize(vec3(R.x, 0.008, R.z));
  vec3 reflCol = useCube
    ? sampleParallaxEnvCube(pW, R)
    : evalPhysicalSky(R, sunDir, turbidity, sunInt, true);

  // Subtle shoreline contact ambient darkening near monolith & basalt clusters
  float shoreProx = evalShoreProximity(pW.xz);
  reflCol *= (1.0 - shoreProx * 0.26);

  // 5. Two-Lobe Optical Solar Specular Glint + Wave-Crest & Shoreline Micro-Foam
  WorldLightAtom wAtom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, pW + vec3(0.0, 0.22, 0.0));
  float waterRough = clamp(0.024 + sigmaW * 0.45 + length(wGrad) * 0.09, 0.02, 0.28);
  vec3 sunGlint = evalPBRTwoLobe(Nw, V, sunDir, vec3(0.02), waterRough, 0.0, sunCol) * wAtom.sunShadow * 2.4;

  // Delicate organic shoreline foam lace around wet basalt & monolith plinth
  float foamTex = noise2D(pW.xz * 4.5 + wGrad * 2.0 + time * 0.18);
  float shoreFoam = smoothstep(0.32, 0.92, shoreProx * (0.65 + 0.55 * foamTex)) * (0.28 + 0.65 * waveEnergy);
  float crestFoam = smoothstep(0.45, 1.40, -lap + length(wGrad) * 0.95) * smoothstep(0.008, 0.045, abs(jet.h) + length(wGrad) * 0.12);
  vec3 foamCol = (sunCol * 0.30 * wAtom.sunShadow + wAtom.irradiance * 0.88) * vec3(0.92, 0.96, 0.99);

  vec3 col = mix(underwater, reflCol, clamp(fresnel, 0.02, 0.98)) + sunGlint;
  col = mix(col, foamCol, clamp(max(crestFoam * 0.72, shoreFoam * 0.45), 0.0, 0.78));
  col = applyAerialFog(col, uCamPos, rd, dist, sunDir, turbidity, sunInt, mistDensity);

  // Seamless infinite Nordic sea horizon blend
  float horizonBlend = smoothstep(92.0, 148.0, rPool);
  if (horizonBlend > 0.001) {
    vec3 horizonSky = evalPhysicalSky(normalize(vec3(rd.x, max(rd.y, 0.005), rd.z)), sunDir, turbidity, sunInt, false);
    col = mix(col, horizonSky, horizonBlend);
  }

  // ---- Live Diagnostic X-Ray Modes ----
  if (vizMode == 1) {
    col = wAtom.irradiance * 1.35 + vec3(0.05, 0.45, 0.65) * 0.15;
  } else if (vizMode == 2) {
    float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.4);
    float ringWave = abs(fract(rPool * 0.75) - 0.5);
    float gridLine = smoothstep(0.45, 0.495, ringWave);
    col = vec3(0.06, 0.68, 0.96) * (0.22 + 0.55 * luma) + vec3(0.35, 0.95, 1.0) * (gridLine * 0.35 + waveEnergy * 0.45);
  } else if (vizMode == 3) {
    vec2 screenUv = gl_FragCoord.xy / max(uViewport.xy, vec2(1.0));
    float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.4);
    vec3 frostSleep = vec3(0.04, 0.14, 0.28) * (0.35 + 0.75 * luma);
    vec3 activeWave = mix(vec3(0.05, 0.85, 0.95), vec3(1.0, 0.76, 0.22), waveEnergy);
    col = mix(frostSleep, activeWave * (0.55 + 0.65 * waveEnergy), clamp(waveEnergy * 1.4, 0.0, 1.0));
    if (uScissorFlag > 0.5) {
      vec2 bMin = uScissorNorm.xy;
      vec2 bMax = uScissorNorm.zw;
      bool insideBox = screenUv.x >= bMin.x && screenUv.x <= bMax.x && screenUv.y >= bMin.y && screenUv.y <= bMax.y;
      vec2 pxDistMin = abs((screenUv - bMin) * uViewport.xy);
      vec2 pxDistMax = abs((screenUv - bMax) * uViewport.xy);
      float edgeDist = min(min(pxDistMin.x, pxDistMax.x), min(pxDistMin.y, pxDistMax.y));
      if (insideBox && edgeDist < 2.2) col = vec3(0.15, 1.0, 0.85) * 1.8;
      else if (insideBox) col += vec3(0.03, 0.16, 0.20);
    }
  } else if (vizMode == 4) {
    // Visualize exact Hessian optical focus intensity on water!
    float focusViz = clamp(abs(lap) * 0.45 + length(wGrad) * 0.85, 0.0, 1.0);
    col = heatmapIceToGold(focusViz);
  }

  outColor = vec4(finalizeDisplay(col, gl_FragCoord.xy, uViewport.xy, exposure, vizMode, 1.0), 1.0);
}
`;

// ---- 4. EARLY-Z ZERO-OVERDRAW PHYSICAL SKY + VOLUMETRIC CLOUDS + INLINE AGX ----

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
uniform vec2 uSkyMode;    // x = vizMode, y = tonemapFlag (1=screen, 0=cubemap)

${INVARIANT_MATH_GLSL}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamForward + uCamRight * (ndc.x * uViewport.w * uViewport.z) + uCamUp * (ndc.y * uViewport.z));
  vec3 sunDir = normalize(uSun.xyz);
  vec3 col = evalPhysicalSky(rd, sunDir, uAtmo.x, uSun.w, true);

  int vizMode = int(uSkyMode.x + 0.5);
  if (uSkyMode.y > 0.5) {
    if (vizMode == 1) col *= 0.28;
    else if (vizMode == 2) col = vec3(0.02, 0.05, 0.11) + col * 0.14;
    else if (vizMode == 3) {
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = vec3(0.03, 0.09, 0.19) * (0.35 + 0.55 * clamp(luma, 0.0, 1.5));
    } else if (vizMode == 4) col *= 0.20;
  }

  outColor = vec4(finalizeDisplay(col, gl_FragCoord.xy, uViewport.xy, uAtmo.z, vizMode, uSkyMode.y), 1.0);
}
`;

// ---- 5. FLOATING SUNLIT GOLDEN SANCTUARY MOTES (1 Additive Instanced Draw Call!) ----

export const MOTE_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;  // [-1..1] billboard quad
layout(location = 1) in vec4 aMote0;   // xyz=basePos, w=size
layout(location = 2) in vec4 aMote1;   // x=phase, y=speed, z=orbitR, w=brightness

uniform mat4 uViewProj;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uTime;

out vec2 vQuad;
out float vBright;

void main() {
  float t = uTime * aMote1.y + aMote1.x;
  vec3 pos = aMote0.xyz + vec3(
    cos(t) * aMote1.z,
    sin(t * 0.75 + 1.1) * aMote1.z * 0.8,
    sin(t * 0.9) * aMote1.z
  );
  vec3 worldPos = pos + (uCamRight * aCorner.x + uCamUp * aCorner.y) * aMote0.w;
  vQuad = aCorner;
  vBright = aMote1.w * (0.65 + 0.35 * sin(t * 2.1));
  gl_Position = uViewProj * vec4(worldPos, 1.0);
}
`;

export const MOTE_FRAG = `#version 300 es
precision mediump float;

in vec2 vQuad;
in float vBright;
out vec4 outColor;

uniform float uRingGlow;

void main() {
  float r2 = dot(vQuad, vQuad);
  if (r2 > 1.0) discard;
  float glow = exp(-r2 * 4.8) * (1.0 - r2);
  vec3 col = mix(vec3(1.0, 0.62, 0.22), vec3(1.0, 0.92, 0.72), glow);
  float alpha = glow * clamp(vBright * 0.16 * (0.5 + uRingGlow * 0.22), 0.0, 0.42);
  outColor = vec4(col * alpha, alpha);
}
`;
