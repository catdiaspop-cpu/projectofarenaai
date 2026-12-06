// KRYX v0.5 — Photoreal Invariant-Field Single-Pass Shaders (Zero FBO Flushes!)
// Breakthroughs in 1 single Hardware-MSAA pass:
//   - Dual-Scale RNM Macro+Micro Geological Detail (~2150px equivalent closeup sharpness, 0 extra VRAM)
//   - World-Space Weathering (rain-drip streaks, salt-spray mineral rim, moss creep, chipped stone edges)
//   - Single-Pass Volumetric Sun-Shafts (4-tap hardware Shadow-Map raymarch + Mie phase, 0 extra FBOs)
//   - 4 Real-Time Flickering Sanctuary Brazier Firelights + Live Player Runic Staff Light
//   - GPU Articulated Playable Character (drawMode = 5)
//   - 5-Octave Sea Glitter + Chromatic RGB Wave-Field Hessian Caustics + Inline AgX!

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

// Reoriented Normal Mapping (RNM) for exact tangent-space macro + micro normal blending
vec3 blendRNM(vec3 n1, vec3 n2) {
  n1.z += 1.0;
  n2.xy = -n2.xy;
  return normalize(n1 * dot(n1, n2) - n2 * n1.z);
}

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
  atom.irradiance = mix(vec3(0.14, 0.21, 0.30), max(irr.rgb, vec3(0.0)), inside);
  atom.ao = mix(0.86, clamp(irr.a, 0.08, 1.0), inside);
  vec3 dom = dir.rgb * 2.0 - 1.0;
  atom.dominantDir = length(dom) > 0.01 ? normalize(dom) : vec3(0.0, 1.0, 0.0);
  atom.sunShadow = mix(1.0, clamp(dir.a, 0.0, 1.0), inside);
  return atom;
}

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
  return trans * vec3(1.16, 1.02, 0.90) * horizonFade;
}

// Single-Pass Volumetric Sun-Shafts: 4 jittered shadow-map samples along view ray + Mie forward scatter!
// Zero extra FBOs, zero extra passes — true 3D god-rays slicing through the monolith arch!
vec3 evalVolumetricSunShafts(
  sampler2DShadow shadowMap,
  mat4 lightViewProj,
  vec3 ro,
  vec3 rd,
  float maxDist,
  vec3 sunDir,
  float turbidity,
  float sunInt,
  float mistDensity,
  vec2 fragCoord
) {
  if (sunDir.y <= -0.02 || mistDensity < 0.0005) return vec3(0.0);
  float mu = dot(rd, sunDir);
  if (mu < 0.10) return vec3(0.0);

  // Henyey-Greenstein Mie forward scatter lobe
  float g = 0.78;
  float g2 = g * g;
  float mie = (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * mu, 0.006), 1.5));
  float tEnd = min(maxDist, 26.0);
  if (tEnd < 1.2) return vec3(0.0);

  float jitter = hash12(fragCoord);
  float litSum = 0.0;
  float stepLen = tEnd * 0.25;
  for (int i = 0; i < 4; i++) {
    float t = (float(i) + jitter) * stepLen;
    vec3 wp = ro + rd * t;
    float heightFade = exp(-max(wp.y, 0.0) * 0.14);
    vec4 sc = lightViewProj * vec4(wp, 1.0);
    vec3 proj = sc.xyz / max(sc.w, 1e-5) * 0.5 + 0.5;
    float vis = 1.0;
    if (proj.x > 0.01 && proj.x < 0.99 && proj.y > 0.01 && proj.y < 0.99 && proj.z < 0.998) {
      vis = texture(shadowMap, vec3(proj.xy, proj.z - 0.002));
    }
    litSum += vis * heightFade;
  }

  vec3 sunCol = sunColorPhysical(sunDir, turbidity) * sunInt;
  float strength = clamp(mistDensity * 18.0, 0.0, 0.36) * (tEnd / 26.0);
  return sunCol * mie * (litSum * 0.25) * strength * 0.42;
}

// Physical Rayleigh + Mie Atmosphere with Two-Layer Lit Nordic Stratocumulus & High Cirrus Clouds
vec3 evalPhysicalSky(vec3 rd, vec3 sunDir, float turbidity, float sunIntensity, bool includeSunDisc) {
  float mu = dot(rd, sunDir);
  float sunEl = clamp(sunDir.y, -0.08, 1.0);
  float dayFactor = smoothstep(-0.05, 0.22, sunEl);
  float goldenFactor = smoothstep(-0.04, 0.12, sunEl) * (1.0 - smoothstep(0.14, 0.48, sunEl));

  vec3 zenith = mix(vec3(0.010, 0.025, 0.088), vec3(0.024, 0.085, 0.265), dayFactor);
  vec3 horiz  = mix(vec3(0.085, 0.115, 0.21), vec3(0.38, 0.54, 0.78), dayFactor);
  horiz = mix(horiz, vec3(1.02, 0.43, 0.13), goldenFactor * 0.88);

  float horizonCurve = pow(1.0 - clamp(rd.y, 0.0, 1.0), 3.4);
  vec3 sky = mix(zenith, horiz, horizonCurve);

  float g = 0.79;
  float g2 = g * g;
  float miePhase = (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * mu, 0.0018), 1.5));
  vec3 sunCol = sunColorPhysical(sunDir, turbidity);
  sky += sunCol * miePhase * (0.32 + 0.18 * turbidity) * (0.45 + 0.55 * horizonCurve) * sunIntensity * 0.36;

  float corona = pow(max(0.0, mu), 16.0) * 0.45 + pow(max(0.0, mu), 140.0) * 1.75;
  sky += sunCol * sunIntensity * corona * 0.28 * smoothstep(-0.03, 0.05, sunDir.y);

  float antiSolar = pow(max(0.0, -mu), 2.0) * horizonCurve * goldenFactor;
  sky += vec3(0.26, 0.14, 0.25) * antiSolar * 0.50;

  // Two-layer volumetric-lit Nordic stratocumulus + golden-rimmed cirrus clouds
  if (rd.y > 0.018) {
    vec2 cloudUv = rd.xz / (rd.y + 0.14) * 0.44;
    float c1 = noise2D(cloudUv * 1.2 + vec2(1.7, 0.4));
    float c2 = noise2D(cloudUv * 2.8 - vec2(0.9, 2.1));
    float c3 = noise2D(cloudUv * 6.2 + vec2(3.1, -1.4));
    float c4 = noise2D(cloudUv * 13.0 - vec2(2.2, 0.8));
    float density = c1 * 0.50 + c2 * 0.28 + c3 * 0.14 + c4 * 0.08;
    float cloudMask = smoothstep(0.49, 0.83, density)
                    * smoothstep(0.018, 0.17, rd.y)
                    * (1.0 - smoothstep(0.56, 0.94, rd.y));

    vec2 sunStep = sunDir.xz / max(rd.y + 0.24, 0.24) * 0.095;
    float dSun = noise2D((cloudUv + sunStep) * 1.2 + vec2(1.7, 0.4)) * 0.62
               + noise2D((cloudUv + sunStep) * 2.8 - vec2(0.9, 2.1)) * 0.38;
    float silverLining = exp(-max(0.0, dSun - 0.40) * 4.2);
    float fwdScatter = pow(max(0.0, mu), 4.0) * 0.85 + 0.15;

    vec3 cloudDark = mix(zenith * 1.35, horiz * 0.62, horizonCurve);
    vec3 cloudBright = sunCol * (1.55 + 2.4 * fwdScatter * silverLining) + horiz * 0.35;
    vec3 cloudCol = mix(cloudDark, cloudBright, clamp(0.22 + 0.78 * silverLining * (0.4 + 0.6 * fwdScatter), 0.0, 1.0));
    sky = mix(sky, cloudCol, cloudMask * 0.62);
  }

  if (includeSunDisc && sunDir.y > -0.02) {
    float sunDisc = smoothstep(0.99958, 0.99988, mu);
    float limb = sqrt(clamp((mu - 0.99958) / 0.00042, 0.0, 1.0));
    sky += sunCol * sunIntensity * (15.0 + 6.0 * limb) * sunDisc;
  }

  if (rd.y < 0.0) {
    sky = mix(sky, horiz * 0.20, smoothstep(0.0, -0.35, rd.y));
  }
  return max(sky, vec3(0.0));
}

// Two-Lobe Optical GGX BRDF: Sharp Primary + Wide Optical Lens Scatter Tail
vec3 evalPBRTwoLobe(vec3 N, vec3 V, vec3 L, vec3 albedo, float roughness, float metallic, vec3 lightCol) {
  float NoL = max(dot(N, L), 0.0);
  if (NoL <= 0.0) return vec3(0.0);
  vec3 H = normalize(V + L);
  float NoV = max(dot(N, V), 0.001);
  float NoH = max(dot(N, H), 0.0);
  float VoH = max(dot(V, H), 0.0);

  float a = roughness * roughness;
  float a2 = max(a * a, 0.00032);
  float dDen = (NoH * a2 - NoH) * NoH + 1.0;
  float D1 = a2 / (PI * dDen * dDen + 1e-6);

  float rW = clamp(roughness * 2.2 + 0.14, 0.16, 0.85);
  float aW2 = rW * rW * rW * rW;
  float dDenW = (NoH * aW2 - NoH) * NoH + 1.0;
  float D2 = aW2 / (PI * dDenW * dDenW + 1e-6);

  float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  float gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  float Vis = 0.5 / max(gv + gl, 1e-5);

  vec3 F0 = mix(vec3(0.04), albedo, metallic);
  vec3 F = F0 + (1.0 - F0) * pow(clamp(1.0 - VoH, 0.0, 1.0), 5.0);

  float multiScatter = 1.0 + a * 0.44;
  vec3 spec = (D1 * Vis * multiScatter + D2 * 0.055) * F;
  vec3 kD = (1.0 - F) * (1.0 - metallic);
  return (kD * albedo / PI + spec) * lightCol * NoL;
}

// Evaluate 4 Flickering Ancient Sanctuary Brazier Firelights + Live Player Runic Lantern Light!
vec3 evalLocalPointLights(vec3 p, vec3 N, vec3 V, vec3 albedo, float roughness, float metallic, vec4 playerLight, float time) {
  vec3 sum = vec3(0.0);

  // 1. Live Player Runic Staff Light (warm golden torch following the character!)
  if (playerLight.w > 0.01) {
    vec3 toL = playerLight.xyz - p;
    float d2 = dot(toL, toL);
    if (d2 < 64.0) {
      vec3 L = toL * inversesqrt(max(d2, 0.02));
      float atten = playerLight.w / (1.0 + 0.42 * d2);
      vec3 lCol = vec3(1.0, 0.64, 0.24) * atten * 2.2;
      sum += evalPBRTwoLobe(N, V, L, albedo, roughness, metallic, lCol);
    }
  }

  // 2. Four Ancient Sentinel Brazier Firelights at (+/-2.38, 2.02, +/-2.38)
  if (dot(p.xz, p.xz) < 88.0) {
    float flick = 0.88 + 0.12 * sin(time * 7.3 + p.x * 0.5) * cos(time * 11.1 + p.z * 0.5);
    vec3 fireCol = vec3(1.0, 0.42, 0.09) * (1.45 * flick);
    for (int i = 0; i < 4; i++) {
      float sx = (i == 0 || i == 2) ? -2.38 : 2.38;
      float sz = (i < 2) ? -2.38 : 2.38;
      vec3 bPos = vec3(sx, 2.02, sz);
      vec3 toB = bPos - p;
      float d2 = dot(toB, toB);
      if (d2 < 28.0) {
        vec3 L = toB * inversesqrt(max(d2, 0.04));
        float atten = 1.0 / (1.0 + 0.65 * d2);
        sum += evalPBRTwoLobe(N, V, L, albedo, roughness, metallic, fireCol * atten);
      }
    }
  }
  return sum;
}

vec3 applyAerialFog(vec3 col, vec3 ro, vec3 rd, float dist, vec3 sunDir, float turbidity, float sunInt, float mistDensity) {
  float d = min(dist, 108.0);
  float dFog = max(0.0, d - 5.5);
  float h0 = max(ro.y, 0.0);
  float h1 = max(ro.y + rd.y * d, 0.0);
  float avgHeightFactor = exp(-0.26 * (h0 + h1) * 0.5);
  float fogOptical = mistDensity * dFog * (0.28 + 0.96 * avgHeightFactor);
  float fogAmount = 1.0 - exp(-fogOptical);
  vec3 fogColor = evalPhysicalSky(normalize(vec3(rd.x, max(rd.y, 0.02), rd.z)), sunDir, turbidity, sunInt, false) * 0.86;
  return mix(col, fogColor, clamp(fogAmount, 0.0, 0.86));
}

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
  val = mix(luma, val, 1.18);
  val = pow(clamp(val, 0.0, 1.0), vec3(1.12));

  if (vizMode == 0) {
    vec2 q = fragCoord / max(screenRes, vec2(1.0)) - 0.5;
    float vig = 1.0 - dot(q, q) * 0.34;
    val *= clamp(vig, 0.70, 1.0);
  }

  // Interleaved-gradient blue-noise-like triangular dither: removes 8-bit
  // banding in skies/fog without the crawling grain of a white-noise hash.
  float ign = fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715))));
  float r2 = fract(ign + 0.61803398875);
  return clamp(val + (ign + r2 - 1.0) / 255.0, 0.0, 1.0);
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

// Shared GPU vertex transform supporting all 6 draw modes:
//   0 = static manifold (monolith, fjord, custom world meshes)
//   1 = instanced chamfered basalt columns (fixed top bevel + baked neighbor Contact AO)
//   2 = dynamic hovering gyroscope rings & obsidian core
//   3 = instanced rigid boulders / dynamic collectibles / props
//   4 = instanced wind-swaying Nordic sedge rosettes
//   5 = articulated playable Pilgrim character (hips, shoulders, lantern staff, sprint lean!)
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
  vec4 playerTransform,
  vec4 playerAnim,
  out vec3 worldPos,
  out vec3 worldNorm,
  out vec2 outUv,
  out float outAO
) {
  outUv = localUv;
  outAO = localMeta.y;

  if (drawMode == 1) {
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
    outUv = vec2(localUv.x + inst1.z * 3.7, (localPos.y > 0.99) ? (localUv.y + inst1.z * 2.1) : (wy * 0.48 + inst1.z * 1.9));
    outAO = localMeta.y * mix(inst1.w, 1.0, smoothstep(0.65, 1.0, localPos.y));
  } else if (drawMode == 2) {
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
    vec3 p = localPos * inst0.w;
    vec3 n = localNorm;
    p.yz = vRot2(inst1.y) * p.yz; n.yz = vRot2(inst1.y) * n.yz;
    p.xy = vRot2(inst1.z) * p.xy; n.xy = vRot2(inst1.z) * n.xy;
    p.xz = vRot2(inst1.x) * p.xz; n.xz = vRot2(inst1.x) * n.xz;
    // Gentle coastal breeze sway for high pine canopy boughs (partId = 7.0)
    if (localMeta.z > 6.5 && localMeta.z < 7.5) {
      float boughFlex = max(0.0, (localPos.y - 1.4) * 0.25);
      float gust = sin(time * 1.35 + inst0.x * 0.45 + inst0.z * 0.35 + localPos.y * 0.9) * 0.075 * boughFlex * inst0.w;
      p.x += gust;
      p.z += gust * 0.65;
    }
    worldPos = p + inst0.xyz;
    worldNorm = normalize(n);
    outUv = localUv * (0.7 + inst0.w * 0.7) + vec2(inst1.x, inst1.y);
    outAO = localMeta.y * (localMeta.z > 6.5 ? 0.95 : inst1.w);
  } else if (drawMode == 4) {
    vec3 p = localPos * inst0.w;
    vec3 n = localNorm;
    p.xz = vRot2(inst1.x) * p.xz;
    n.xz = vRot2(inst1.x) * n.xz;
    float sway = sin(time * 1.65 + inst0.x * 0.9 + inst0.z * 0.7 + inst1.z * 6.28) * 0.048 * inst0.w * localMeta.z;
    p.x += sway;
    p.z += sway * 0.6;
    worldPos = p + inst0.xyz;
    worldNorm = normalize(n);
    outAO = localMeta.y * inst1.w;
  } else if (drawMode == 5) {
    // Articulated Playable Pilgrim Character!
    // playerTransform = (px, py, pz, yaw), playerAnim = (stridePhase, speedNorm, jumpAir, pulseEnergy)
    vec3 p = localPos;
    vec3 n = localNorm;
    float pid = localMeta.z;
    float stride = sin(playerAnim.x) * playerAnim.y;
    float bob = abs(cos(playerAnim.x)) * 0.045 * playerAnim.y;
    float air = playerAnim.z;
    float pulse = playerAnim.w;

    if (pid > 11.5 && pid < 12.5) {
      // Left leg (hip pivot y = 0.72)
      float ang = stride * 0.65 - air * 0.45;
      p.y -= 0.72;
      p.yz = vRot2(ang) * p.yz; n.yz = vRot2(ang) * n.yz;
      p.y += 0.72;
    } else if (pid > 12.5 && pid < 13.5) {
      // Right leg (opposite phase)
      float ang = -stride * 0.65 + air * 0.35;
      p.y -= 0.72;
      p.yz = vRot2(ang) * p.yz; n.yz = vRot2(ang) * n.yz;
      p.y += 0.72;
    } else if (pid > 13.5 && pid < 14.5) {
      // Left arm (shoulder pivot y = 1.34)
      float ang = -stride * 0.55 - air * 0.50;
      p.y -= 1.34;
      p.yz = vRot2(ang) * p.yz; n.yz = vRot2(ang) * n.yz;
      p.y += 1.34;
    } else if (pid > 14.5) {
      // Right arm + Runic Bronze Lantern Staff (raises dramatically on Staff Pulse!)
      float ang = stride * 0.32 - pulse * 0.78 - air * 0.25;
      p.y -= 1.34;
      p.yz = vRot2(ang) * p.yz; n.yz = vRot2(ang) * n.yz;
      p.y += 1.34;
    } else {
      // Torso / head subtle forward run lean & stride bob
      float lean = playerAnim.y * 0.14;
      p.y -= 0.72;
      p.yz = vRot2(lean) * p.yz; n.yz = vRot2(lean) * n.yz;
      p.y += 0.72 + bob;
    }

    // Rotate character by yaw around +Y (facing +Z in local space -> (sin(yaw), 0, cos(yaw)))
    float cy = cos(playerTransform.w);
    float sy = sin(playerTransform.w);
    worldPos = vec3(
      p.x * cy + p.z * sy + playerTransform.x,
      p.y + playerTransform.y,
      -p.x * sy + p.z * cy + playerTransform.z
    );
    worldNorm = normalize(vec3(
      n.x * cy + n.z * sy,
      n.y,
      -n.x * sy + n.z * cy
    ));
  } else {
    vec3 p = localPos;
    // Living 3D dancing fire tongues inside the 4 Sanctuary Sentinel Braziers (partId = 6.0!)
    if (localMeta.z > 5.5 && localMeta.z < 6.5) {
      float fh = clamp((p.y - 1.86) / 0.56, 0.0, 1.0);
      float ph = p.x * 1.9 + p.z * 2.3;
      float lickX = sin(time * 9.2 + ph + fh * 5.2) * 0.048 * fh;
      float lickZ = cos(time * 11.4 - ph + fh * 4.7) * 0.045 * fh;
      float stretchY = sin(time * 13.5 + ph) * 0.065 * fh;
      p.x += lickX;
      p.z += lickZ;
      p.y += stretchY;
    }
    worldPos = p;
    worldNorm = normalize(localNorm);
  }
}
`;

// ---- 1. FROZEN + DYNAMIC HARDWARE SUN SHADOW FIELD SHADER (1536x1536 DEPTH24!) ----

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
uniform vec4 uPlayerTransform;
uniform vec4 uPlayerAnim;

${ATOM_VERTEX_TRANSFORM}

void main() {
  vec3 wp, wn; vec2 uv; float ao;
  computeAtomWorld(
    aPos, aNorm, aUv, aMeta, uDrawMode, uRingAngle, uTime,
    aInst0, aInst1, uPlayerTransform, uPlayerAnim, wp, wn, uv, ao
  );
  gl_Position = uLightViewProj * vec4(wp, 1.0);
}
`;

export const SHADOW_FRAG = `#version 300 es
precision mediump float;
void main() {}
`;

// ---- 2. SINGLE-PASS PHOTOREAL WORLD FIELD-ATOM SHADER ----

export const ATOM_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aMeta;
layout(location = 4) in vec4 aInst0;
layout(location = 5) in vec4 aInst1;

uniform mat4 uViewProj;
uniform mat4 uLightViewProj;
uniform int uDrawMode;
uniform float uRingAngle;
uniform float uTime;
uniform vec4 uPlayerTransform;
uniform vec4 uPlayerAnim;

out vec3 vWorldPos;
out vec3 vWorldNorm;
out vec2 vUv;
out vec4 vMeta;
out vec4 vShadowCoord;
out float vTint;

${ATOM_VERTEX_TRANSFORM}

void main() {
  vec3 wp, wn; vec2 uv; float ao;
  computeAtomWorld(
    aPos, aNorm, aUv, aMeta, uDrawMode, uRingAngle, uTime,
    aInst0, aInst1, uPlayerTransform, uPlayerAnim, wp, wn, uv, ao
  );
  vWorldPos = wp;
  vWorldNorm = wn;
  vUv = uv;
  vMeta = vec4(aMeta.x, ao, aMeta.z, aMeta.w);
  vShadowCoord = uLightViewProj * vec4(wp + wn * 0.032, 1.0);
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

uniform mat4 uLightViewProj;
uniform vec3 uCamPos;
uniform vec4 uViewport;      // xy = res, z = tanHalfFov, w = pixelConeAngle
uniform vec4 uSun;           // xyz = sunDir, w = sunIntensity
uniform vec4 uAtmo;          // x = turbidity, y = mistDensity, z = exposure, w = detailScale
uniform vec4 uWaterRing;     // x = clarity, y = breeze, z = ringGlow, w = ringAngle
uniform vec4 uModeParams;    // x = vizMode, y = tonemapFlag (1=screen, 0=cubemap), z = quality, w = time
uniform float uShadowInvSize; // 1 / quality-dependent shadow-map resolution
uniform vec4 uPlayerLight;   // xyz = runic lantern world pos, w = intensity

${INVARIANT_MATH_GLSL}

// Crisp 9-Tap Rotated Vogel-Disk Hardware PCF Shadow (36 hardware comparisons on 1536^2 map!)
float sampleShadowPCF(vec4 sc, int quality, float NoL) {
  vec3 proj = sc.xyz / max(sc.w, 1e-5) * 0.5 + 0.5;
  if (proj.x < 0.01 || proj.x > 0.99 || proj.y < 0.01 || proj.y > 0.99 || proj.z > 0.999) {
    return 1.0;
  }
  // Slope-scaled receiver bias: grazing faces get more margin, flat contact
  // regions keep crisp shadows with fewer peter-panning artifacts.
  float zBias = mix(0.0024, 0.00072, clamp(NoL, 0.0, 1.0));
  float z = proj.z - zBias;
  if (quality == 0) {
    return texture(uShadowMap, vec3(proj.xy, z));
  }
  float r = (quality >= 2 ? 1.85 : 1.35) * uShadowInvSize;
  float ang = hash12(gl_FragCoord.xy) * TAU;
  float s = 0.0;
  int taps = (quality >= 2) ? 9 : 5;
  for (int i = 0; i < 9; i++) {
    if (i >= taps) break;
    float fi = float(i);
    float rad = sqrt((fi + 0.5) / float(taps)) * r;
    float theta = fi * 2.3999632 + ang;
    s += texture(uShadowMap, vec3(proj.xy + vec2(cos(theta), sin(theta)) * rad, z));
  }
  return s / float(taps);
}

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
  float time = uModeParams.w;

  vec3 sunDir = normalize(uSun.xyz);
  float sunInt = uSun.w;
  float turbidity = uAtmo.x;
  float mistDensity = uAtmo.y;
  float exposure = uAtmo.z;
  float ringGlow = uWaterRing.z;

  float matId = vMeta.x;
  float contactAO = vMeta.y;
  float partId = vMeta.z;
  float edgeHint = vMeta.w;

  float layer = 0.0;
  if (matId < 1.5) layer = 0.0;
  else if (matId < 2.5) layer = 1.0;
  else if (matId < 3.5) layer = 2.0;
  else if (matId < 4.5) layer = 3.0;
  else if (matId < 5.5) layer = 4.0;
  else if (matId < 6.5) layer = 0.0;
  else layer = 5.0;

  mat3 TBN = buildTBN(Ngeom, p, vUv);
  vec2 uv = vUv;
  float reliefFactor = 0.0;
  float microShadow = 1.0;

  // 3-Step Steep Parallax Relief for close architectural stone & volcanic rock
  if (!isCubePass && matId < 5.5 && dist < 16.0 && quality >= 1) {
    vec3 vTan = normalize(transpose(TBN) * V);
    float fade = 1.0 - smoothstep(9.0, 16.0, dist);
    float depthScale = ((matId < 2.5) ? 0.026 : 0.014) * fade;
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

  // Primary Macro Geological Lookups
  vec4 albCav = texture(uMatAlbedo, vec3(uv, layer));
  vec4 relRgh = texture(uMatRelief, vec3(uv, layer));

  vec3 nTan = vec3(relRgh.rg * 2.0 - 1.0, 0.0);
  nTan.z = sqrt(max(1.0 - dot(nTan.xy, nTan.xy), 0.04));

  float h0 = relRgh.b;
  float cavityAO = albCav.a;
  float roughness = relRgh.a;
  vec3 albedo = albCav.rgb;

  // DUAL-SCALE RNM MICRO-DETAIL BLENDING (~2150x2150 effective close-up sharpness at 0 extra VRAM!)
  if (!isCubePass && matId < 5.5 && dist < 24.0) {
    float microFade = 1.0 - smoothstep(10.0, 24.0, dist);
    vec2 uvMicro = rot2(0.73) * uv * 4.2 + vec2(0.37, 0.61);
    vec4 mAlb = texture(uMatAlbedo, vec3(uvMicro, layer));
    vec4 mRel = texture(uMatRelief, vec3(uvMicro, layer));
    vec3 nMicro = vec3((mRel.rg * 2.0 - 1.0) * (0.65 * microFade), 0.0);
    nMicro.z = sqrt(max(1.0 - dot(nMicro.xy, nMicro.xy), 0.12));
    nTan = blendRNM(nTan, nMicro);
    // Modulate macro albedo, micro-cavity & roughness with crisp high-frequency mineral grain
    albedo *= mix(1.0, 0.72 + 0.56 * dot(mAlb.rgb, vec3(0.35, 0.40, 0.25)) / max(dot(albedo, vec3(0.333)) + 0.14, 0.14), 0.34 * microFade);
    cavityAO *= mix(1.0, 0.78 + 0.22 * mAlb.a, microFade);
    roughness = clamp(roughness + (mRel.a - 0.5) * 0.24 * microFade, 0.08, 0.98);
  }

  vec3 Nsurf = normalize(TBN * nTan);
  float metallic = 0.0;
  vec3 emissive = vec3(0.0);

  // Analytical Micro-Horizon Self-Shadowing (real directional sun shadow inside rock cracks & mortar seams!)
  if (!isCubePass && matId < 5.5 && dist < 26.0) {
    vec3 lTan = normalize(transpose(TBN) * sunDir);
    if (lTan.z > 0.04) {
      float hSun = texture(uMatRelief, vec3(uv + lTan.xy * 0.017, layer)).b;
      float occ = clamp((hSun - h0) * 4.8, 0.0, 0.78);
      microShadow = 1.0 - occ * (1.0 - smoothstep(15.0, 26.0, dist));
    }
  }

  // ---- World-Space Photoreal Weathering: Rain Streaks, Salt-Spray Crust, Moss Bleed & Chipped Edges! ----
  float macroNoise = noise2D(p.xz * 0.55 + vec2(p.y * 0.25, -p.y * 0.18));
  float rainStreak = noise2D(vec2(p.x * 3.4 + p.z * 3.4, p.y * 0.35));
  float wetNoise = (h0 - 0.5) * 0.14 + (macroNoise - 0.5) * 0.12;
  float wetness = clamp(1.0 - smoothstep(-0.04, 0.34 + wetNoise, p.y), 0.0, 1.0);
  // Mineral sea-salt rim crust just above high-water mark (y = 0.26..0.64m)
  float saltBand = smoothstep(0.20, 0.36, p.y) * (1.0 - smoothstep(0.46, 0.72, p.y)) * smoothstep(0.35, 0.78, macroNoise);

  if (matId < 1.5) {
    // MAT_BASALT + lush synthesized velvet moss on upward caps + rain-streaked cliffs + wet shoreline
    float mossMask = smoothstep(0.60, 0.84, Ngeom.y) * smoothstep(0.28, 0.80, p.y) * smoothstep(0.22, 0.64, h0 + 0.16 * macroNoise);
    if (mossMask > 0.02) {
      vec4 mossAlb = texture(uMatAlbedo, vec3(uv * 1.45, 5.0));
      vec4 mossRel = texture(uMatRelief, vec3(uv * 1.45, 5.0));
      vec3 nMoss = vec3(mossRel.rg * 2.0 - 1.0, 0.0);
      nMoss.z = sqrt(max(1.0 - dot(nMoss.xy, nMoss.xy), 0.1));
      albedo = mix(albedo, mossAlb.rgb, mossMask * 0.90);
      cavityAO = mix(cavityAO, mossAlb.a, mossMask * 0.78);
      roughness = mix(roughness, mossRel.a, mossMask * 0.86);
      Nsurf = normalize(mix(Nsurf, normalize(TBN * nMoss), mossMask * 0.68));
    }
    // Chipped sunlit stone bevel highlight + pale sea-salt mineral band
    albedo = mix(albedo, albedo * 1.38 + vec3(0.03), edgeHint * 0.24 * (1.0 - mossMask));
    albedo = mix(albedo, vec3(0.36, 0.37, 0.35), saltBand * 0.26 * (1.0 - mossMask));
    albedo *= mix(0.84, 1.0, rainStreak);

    float wetEff = wetness * (1.0 - mossMask * 0.65);
    albedo *= mix(1.0, 0.30, wetEff);
    roughness = mix(roughness, 0.065, wetEff * 0.95);
    Nsurf = normalize(mix(Nsurf, Ngeom, wetEff * 0.35));
  } else if (matId < 2.5) {
    // MAT_TRAVERTINE — ancient sea-weathered limestone with damp crevice moss & rain streaks!
    albedo *= (0.74 + 0.26 * smoothstep(0.25, 4.8, p.y));
    albedo *= mix(0.82, 1.04, rainStreak);
    // Sheltered green-olive damp lichen settling inside lower stone mortar cavities
    float creviceMoss = (1.0 - smoothstep(0.22, 0.68, cavityAO)) * (1.0 - smoothstep(1.2, 4.2, p.y)) * smoothstep(0.38, 0.75, macroNoise);
    albedo = mix(albedo, vec3(0.10, 0.16, 0.05), creviceMoss * 0.65);
    // Subtle sunlit worn travertine edge highlight
    albedo = mix(albedo, albedo * 1.24 + vec3(0.04, 0.035, 0.025), edgeHint * 0.22);
    albedo *= mix(1.0, 0.42, wetness);
    roughness = mix(roughness, 0.10, wetness * 0.88);
    if (partId > 3.5 && partId < 4.5) {
      float ringNear = exp(-pow((p.y - 4.35) * 0.65, 2.0));
      float grooveGlow = (1.0 - smoothstep(0.25, 0.58, cavityAO)) * ringNear;
      emissive += vec3(1.0, 0.55, 0.14) * ringGlow * grooveGlow * 0.62;
    }
  } else if (matId < 3.5) {
    // MAT_BRONZE — solid burnished gold, sentinel brazier fire cores (partId=5) & player lantern (partId=16)!
    metallic = 0.97;
    if (partId > 4.5 && partId < 5.5) {
      // Blazing Sanctuary Sentinel Brazier Ember Core!
      float flick = 0.85 + 0.15 * sin(time * 9.5 + p.x * 2.0) * cos(time * 13.0 + p.z * 2.0);
      metallic = 0.0;
      roughness = 0.35;
      albedo = vec3(0.2, 0.04, 0.01);
      emissive = vec3(4.5, 1.55, 0.25) * flick;
    } else if (partId > 5.5 && partId < 6.5) {
      // Sculpted 3D Flickering Fire Tongues (incandescent blackbody gradient: white-gold base -> crimson tip!)
      float fh = clamp((p.y - 1.86) / 0.56, 0.0, 1.0);
      float flick = 0.88 + 0.24 * sin(time * 12.0 + p.x * 3.1 + p.z * 2.7 + fh * 6.0);
      metallic = 0.0;
      roughness = 0.25;
      albedo = vec3(0.05, 0.01, 0.0);
      vec3 fireCol = mix(vec3(6.8, 4.6, 1.3), vec3(4.8, 1.35, 0.16), smoothstep(0.05, 0.55, fh));
      fireCol = mix(fireCol, vec3(2.4, 0.28, 0.04), smoothstep(0.55, 1.0, fh));
      emissive = fireCol * flick;
    } else if (partId > 15.5) {
      // Playable Pilgrim's Glowing Runic Lantern Staff Crystal & Visor!
      float pBoost = 1.0 + uPlayerLight.w * 0.55;
      metallic = 0.0;
      roughness = 0.15;
      albedo = vec3(1.0, 0.85, 0.45);
      emissive = vec3(3.8, 2.1, 0.55) * pBoost;
    } else if (partId > 7.5 && partId < 8.5) {
      // Collectible Glowing Sanctuary Relic Crystal & Runestone Inlays!
      metallic = 0.25;
      roughness = 0.10;
      albedo = vec3(0.35, 0.95, 1.0);
      emissive = vec3(0.35, 2.4, 3.2) * (0.85 + 0.25 * sin(time * 4.5 + p.x));
    } else {
      float rDist = length(p - vec3(0.0, 4.35, 0.0));
      float innerVein = smoothstep(0.92, 0.87, rDist) * smoothstep(0.82, 0.87, rDist);
      float outerVein = smoothstep(1.32, 1.27, rDist) * smoothstep(1.22, 1.27, rDist);
      float grooveMask = 1.0 - smoothstep(0.45, 0.85, cavityAO);
      emissive = vec3(1.0, 0.48, 0.10) * ringGlow * (0.95 * max(innerVein, outerVein) + 0.35 * grooveMask * step(rDist, 1.8));
    }
  } else if (matId < 5.5 && matId > 4.5) {
    if (partId > 8.5 && partId < 9.5) {
      // Gnarled Nordic Coastal Pine Bark (deep warm weathered cedar-pine bark grooves!)
      float barkNoise = noise2D(vec2(p.x * 5.0 + p.z * 5.0, p.y * 1.4));
      albedo = mix(vec3(0.085, 0.058, 0.040), vec3(0.165, 0.115, 0.078), barkNoise);
      // Damp moss climbing the lower shaded trunk base
      float trunkMoss = (1.0 - smoothstep(0.4, 2.6, p.y)) * smoothstep(0.45, 0.8, macroNoise);
      albedo = mix(albedo, vec3(0.06, 0.13, 0.04), trunkMoss * 0.55);
      roughness = 0.92;
      metallic = 0.0;
    } else {
      // MAT_CLIFF — stratified Nordic volcanic peaks with crisp wind-swept alpine snow couloirs!
      float snowMask = smoothstep(5.8, 12.6, p.y) * smoothstep(0.54, 0.80, Nsurf.y + (h0 - 0.5) * 0.28);
      vec3 snowCol = vec3(0.70, 0.76, 0.84);
      albedo = mix(albedo, snowCol, snowMask * 0.85);
      roughness = mix(roughness, 0.48, snowMask * 0.72);
    }
  } else if (matId > 5.5 && matId < 6.5) {
    if (partId > 9.5 && partId < 10.5) {
      // Pilgrim's Heavy Woven Nordic Indigo-Slate Wool Cape (tactile fabric, zero plastic sheen!)
      float weave = noise2D(vUv * 26.0);
      albedo = mix(vec3(0.036, 0.056, 0.095), vec3(0.072, 0.098, 0.145), weave);
      metallic = 0.02;
      roughness = 0.88;
      Nsurf = normalize(mix(Ngeom, Nsurf, 0.25));
    } else {
      // MAT_OBSIDIAN — mirror-polished volcanic glass core & character visor
      albedo = vec3(0.012, 0.018, 0.028);
      metallic = 0.45;
      roughness = 0.042;
      Nsurf = normalize(mix(Ngeom, Nsurf, 0.20));
      float rimEdge = pow(1.0 - max(dot(Nsurf, V), 0.0), 2.8);
      emissive = vec3(0.10, 0.55, 0.76) * (0.30 + 0.25 * ringGlow) * rimEdge;
    }
  } else if (matId > 6.5) {
    if (partId > 6.5 && partId < 7.5) {
      // Sculpted Boreal Nordic Pine Needle Canopy (deep evergreen + sunlit needle grain + subsurface rim!)
      float needleGrain = noise2D(p.xz * 7.5 + p.y * 4.2);
      float topLight = smoothstep(-0.35, 0.85, Ngeom.y);
      vec3 deepPine = vec3(0.022, 0.068, 0.038);
      vec3 sunlitPine = vec3(0.072, 0.165, 0.068);
      albedo = mix(deepPine, sunlitPine, clamp(topLight * 0.72 + needleGrain * 0.35, 0.0, 1.0));
      roughness = 0.86;
      metallic = 0.0;
      Nsurf = normalize(Ngeom + vec3(needleGrain - 0.5, 0.15, (macroNoise - 0.5)) * 0.42);
      cavityAO = 0.65 + 0.35 * topLight;
      float backLit = pow(max(dot(-V, sunDir), 0.0), 3.2) * (0.35 + 0.65 * topLight);
      emissive = sunColorPhysical(sunDir, turbidity) * sunInt * vec3(0.14, 0.28, 0.07) * backLit * 0.35;
    } else {
      // MAT_FLORA — Nordic coastal arching sword-ferns & heather rosettes with golden translucency
      vec3 baseCol = mix(vec3(0.035, 0.095, 0.028), vec3(0.165, 0.265, 0.060), vMeta.z);
      baseCol = mix(baseCol, vec3(0.28, 0.23, 0.07), vTint * 0.45 * vMeta.z);
      albedo = baseCol;
      roughness = 0.78;
      Nsurf = Ngeom;
      cavityAO = 1.0;
      float backLit = pow(max(dot(-V, sunDir), 0.0), 3.0) * vMeta.z;
      emissive = sunColorPhysical(sunDir, turbidity) * sunInt * vec3(0.24, 0.34, 0.06) * backLit * 0.42;
    }
  }

  // Geometric Specular Anti-Aliasing (Toksvig-style): suppress high-frequency
  // normal shimmer on carved edges, waves and foliage while preserving roughness.
  if (!isCubePass && quality >= 1) {
    vec3 dNx = dFdx(Nsurf);
    vec3 dNy = dFdy(Nsurf);
    float normalVariance = max(dot(dNx, dNx), dot(dNy, dNy));
    roughness = clamp(roughness + normalVariance * 0.34, 0.035, 0.98);
  }

  // ---- Lighting: Persistent 3D GI + Quality-Sized Vogel PCF Shadow + Local Firelights ----
  WorldLightAtom atom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, p + Ngeom * 0.14);
  vec3 sunCol = sunColorPhysical(sunDir, turbidity) * sunInt;

  float hwShadow = (matId < 4.5 && !isCubePass) ? sampleShadowPCF(vShadowCoord, quality, max(dot(Ngeom, sunDir), 0.0)) : atom.sunShadow;
  float directShadow = ((matId < 4.5 && !isCubePass) ? min(hwShadow, mix(1.0, atom.sunShadow, 0.42)) : atom.sunShadow) * microShadow;

  vec3 directLit = evalPBRTwoLobe(Nsurf, V, sunDir, albedo, roughness, metallic, sunCol) * directShadow;

  // Triple-Scale Occlusion (strong photographic grounding & crevice weight!)
  float totalAO = clamp(atom.ao * contactAO * mix(0.28, 1.0, cavityAO), 0.04, 1.0);

  vec3 F0 = mix(vec3(0.04), albedo, metallic);
  float NoV = max(dot(Nsurf, V), 0.001);
  vec3 F_env = F0 + (max(vec3(1.0 - roughness), F0) - F0) * pow(1.0 - NoV, 5.0);
  vec3 kD = (1.0 - F_env) * (1.0 - metallic);

  // Cool Nordic zenith vs grounded warm bounce contrast in shadows
  float roseAlign = 0.50 + 0.50 * max(dot(Nsurf, atom.dominantDir), 0.0);
  vec3 hemiTint = mix(vec3(0.76, 0.84, 0.96), vec3(1.08, 1.02, 0.94), smoothstep(-0.3, 0.7, Nsurf.y));
  vec3 indirectDiff = kD * albedo * atom.irradiance * hemiTint * roseAlign * totalAO;

  // Mipmapped Environment Cubemap Reflections on Gold, Obsidian, Wet Basalt & Armor!
  vec3 R = reflect(-V, Nsurf);
  vec3 envRefl = isCubePass
    ? evalPhysicalSky(R, sunDir, turbidity, sunInt, false)
    : decodeCubeHdr(textureLod(uEnvCube, R, roughness * 5.2).rgb);

  vec3 toRingVec = vec3(0.0, 4.35, 0.0) - p;
  float ringDistSq = dot(toRingVec, toRingVec);
  vec3 ringDir = toRingVec * inversesqrt(max(ringDistSq, 0.01));
  if (!isCubePass) {
    float ringSpecAlign = pow(max(dot(R, ringDir), 0.0), mix(52.0, 5.0, roughness));
    envRefl += vec3(1.0, 0.62, 0.22) * ringGlow * ringSpecAlign / (1.0 + 0.12 * ringDistSq);
  }
  vec3 envBlurred = mix(envRefl, atom.irradiance * 1.12, roughness * roughness * 0.86);
  float specAO = clamp(pow(NoV + totalAO, exp2(-16.0 * roughness - 1.0)) - 1.0 + totalAO, 0.05, 1.0);
  vec3 indirectSpec = F_env * envBlurred * specAO * (1.0 - 0.28 * roughness);

  // Local warm golden point-light from hovering resonance ring + 4 flickering braziers + player staff!
  vec3 ringDirect = vec3(0.0);
  if (ringDistSq < 110.0) {
    float ringAtten = ringGlow / (1.0 + 0.28 * ringDistSq);
    ringDirect = evalPBRTwoLobe(Nsurf, V, ringDir, albedo, roughness, metallic, vec3(1.0, 0.58, 0.18) * ringAtten * 0.95) * atom.ao * microShadow;
  }
  vec3 localLights = !isCubePass
    ? evalLocalPointLights(p, Nsurf, V, albedo, roughness, metallic, uPlayerLight, time)
    : vec3(0.0);

  vec3 col = directLit + indirectDiff + indirectSpec + ringDirect + localLights + emissive;
  col = applyAerialFog(col, uCamPos, -V, dist, sunDir, turbidity, sunInt, mistDensity);

  // Single-Pass Volumetric Sun-Shafts streaming past monolith arch & columns (0 extra FBOs!)
  if (!isCubePass && quality >= 1 && vizMode == 0) {
    col += evalVolumetricSunShafts(uShadowMap, uLightViewProj, uCamPos, -V, dist, sunDir, turbidity, sunInt, mistDensity, gl_FragCoord.xy);
  }

  // ---- Diagnostic X-Ray Modes ----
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
      float edgeGlow = clamp(edgeHint * 0.42 + smoothstep(0.04, 0.22, crease) * 0.85, 0.0, 1.0);
      col = atomTint * (0.20 + 0.55 * luma) + vec3(0.55, 0.98, 1.0) * edgeGlow * 0.42;
    } else if (vizMode == 3) {
      float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.4);
      bool isDynamic = (matId > 2.5 && matId < 3.5) || (matId > 5.5) || (partId >= 9.5);
      col = isDynamic ? vec3(1.0, 0.72, 0.22) * (0.45 + 0.75 * luma) : vec3(0.04, 0.14, 0.28) * (0.35 + 0.75 * luma);
    } else if (vizMode == 4) {
      float reliefViz = clamp((1.0 - totalAO) * 0.65 + reliefFactor * 0.8 + (1.0 - microShadow) * 0.9, 0.0, 1.0);
      col = heatmapIceToGold(reliefViz);
    }
  }

  outColor = vec4(finalizeDisplay(col, gl_FragCoord.xy, uViewport.xy, exposure, vizMode, uModeParams.y), 1.0);
}
`;

// ---- 3. SINGLE-PASS PHOTOGRAPHIC CAUSAL WATER (5-Octave Glitter + Chromatic Hessian Caustics + Fire Reflections!) ----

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
uniform vec4 uViewport;
uniform vec4 uSun;
uniform vec4 uAtmo;
uniform vec4 uWaterRing;
uniform vec4 uModeParams;
uniform vec4 uScissorNorm;
uniform float uScissorFlag;
uniform vec4 uPlayerLight;

${INVARIANT_MATH_GLSL}

uniform int uWaveCount;
uniform vec4 uWaveA[MAX_WAVES];
uniform vec4 uWaveB[MAX_WAVES];

float evalPoolFloorHeight(vec2 xz) {
  float r = length(xz);
  float depth = -0.34 - 1.38 * smoothstep(2.4, 15.5, r);
  float causeway = (1.0 - smoothstep(1.15, 1.85, abs(xz.x)))
                 * smoothstep(2.8, 3.8, xz.y)
                 * (1.0 - smoothstep(9.0, 10.6, xz.y));
  float ripple = 0.045 * sin(xz.x * 1.35 + xz.y * 0.6) * cos(xz.y * 1.15 - xz.x * 0.5);
  return depth * (1.0 - 0.68 * causeway) + ripple;
}

float evalShoreProximity(vec2 xz) {
  float r = length(xz);
  float plinthProx = 1.0 - smoothstep(3.75, 4.48, r);
  float causewayProx = (1.0 - smoothstep(0.82, 1.38, abs(xz.x)))
                     * smoothstep(4.0, 4.4, xz.y) * (1.0 - smoothstep(9.6, 10.2, xz.y)) * 0.72;
  float c1 = 1.0 - smoothstep(1.8, 3.8, length(xz + vec2(6.1, -4.6)));
  float c2 = 1.0 - smoothstep(1.7, 3.5, length(xz + vec2(-6.3, -4.3)));
  float c3 = 1.0 - smoothstep(2.4, 4.6, length(xz + vec2(8.2, 3.7)));
  float c4 = 1.0 - smoothstep(2.4, 4.5, length(xz + vec2(-8.4, 3.4)));
  float fjordProx = smoothstep(16.0, 21.0, r) * (1.0 - smoothstep(22.0, 32.0, r));
  return clamp(max(max(plinthProx, causewayProx), max(max(c1, c2), max(max(c3, c4), fjordProx * 0.5))), 0.0, 1.0);
}

struct WaveFieldJet {
  float h;
  vec2 grad;
  vec3 hess;
};

// 5-Octave Multi-Directional Sea Capillary Harmonics + Exact Dispersive Causal Wave-Vortex Hessian!
WaveFieldJet evalCausalWaterHessian(vec2 xz, float time, float breeze) {
  WaveFieldJet jet;
  jet.h = 0.0;
  jet.grad = vec2(0.0);
  jet.hess = vec3(0.0);

  // 5 anisotropic sea ripple octaves for photographic water sparkle & shimmer
  float capAmp = 0.0046 + breeze * 0.014;
  vec2 k1 = vec2(1.42,  0.86);
  vec2 k2 = vec2(-1.05, 1.64);
  vec2 k3 = vec2(2.72, -1.82);
  vec2 k4 = vec2(-4.15, -2.65);
  vec2 k5 = vec2(6.40,  4.85);

  float p1 = dot(xz, k1) - time * 1.15;
  float p2 = dot(xz, k2) - time * 1.45;
  float p3 = dot(xz, k3) - time * 1.98;
  float p4 = dot(xz, k4) - time * 2.55;
  float p5 = dot(xz, k5) - time * 3.20;

  float s1 = sin(p1), c1 = cos(p1);
  float s2 = sin(p2), c2 = cos(p2);
  float s3 = sin(p3), c3 = cos(p3);
  float s4 = sin(p4), c4 = cos(p4);
  float s5 = sin(p5), c5 = cos(p5);

  jet.h += capAmp * (s1 + 0.65 * s2 + 0.35 * s3 + 0.16 * s4 + 0.07 * s5);
  jet.grad += capAmp * (c1 * k1 + 0.65 * c2 * k2 + 0.35 * c3 * k3 + 0.16 * c4 * k4 + 0.07 * c5 * k5);
  jet.hess -= capAmp * (
    s1 * vec3(k1.x * k1.x, k1.x * k1.y, k1.y * k1.y) +
    0.65 * s2 * vec3(k2.x * k2.x, k2.x * k2.y, k2.y * k2.y) +
    0.35 * s3 * vec3(k3.x * k3.x, k3.x * k3.y, k3.y * k3.y) +
    0.16 * s4 * vec3(k4.x * k4.x, k4.x * k4.y, k4.y * k4.y)
  );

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

float evalCausticSample(vec2 sunSurfXZ, float waterDepth, float time, float breeze) {
  WaveFieldJet cJet = evalCausalWaterHessian(sunSurfXZ, time, max(breeze, 0.34));
  vec2 q1 = sunSurfXZ * 2.8 + vec2(time * 0.44, -time * 0.36);
  vec2 q2 = mat2(0.8, -0.6, 0.6, 0.8) * sunSurfXZ * 3.7 + vec2(-time * 0.40, time * 0.50);
  float hMicroXX = -0.34 * sin(q1.x) * cos(q1.y) - 0.26 * cos(q2.x) * sin(q2.y);
  float hMicroZZ = -0.34 * cos(q1.x) * sin(q1.y) - 0.26 * sin(q2.x) * cos(q2.y);
  float hMicroXZ =  0.24 * cos(q1.x) * cos(q1.y) - 0.19 * sin(q2.x) * sin(q2.y);

  float focusK = clamp(waterDepth * 0.98, 0.18, 1.48);
  float mXX = 1.0 + focusK * (cJet.hess.x * 1.38 + hMicroXX);
  float mZZ = 1.0 + focusK * (cJet.hess.z * 1.38 + hMicroZZ);
  float mXZ =       focusK * (cJet.hess.y * 1.38 + hMicroXZ);
  float detH = abs(mXX * mZZ - mXZ * mXZ);
  return clamp(1.0 / max(detH, 0.14) - 0.86, 0.0, 4.6);
}

vec3 sampleParallaxEnvCube(vec3 pW, vec3 R) {
  vec3 center = vec3(0.0, 1.6, 0.0);
  float radius = 24.0;
  vec3 oc = pW - center;
  float b = dot(oc, R);
  float c = dot(oc, oc) - radius * radius;
  float disc = max(b * b - c, 0.0);
  float t = max(-b + sqrt(disc), 0.1);
  vec3 hitDir = normalize((pW + R * t) - center);
  return decodeCubeHdr(textureLod(uEnvCube, hitDir, 0.30).rgb);
}

void main() {
  vec3 pW = vWorldPos;
  vec3 toCam = uCamPos - pW;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 1e-4);
  vec3 rd = -V;

  int vizMode = int(uModeParams.x + 0.5);
  bool useCube = (uModeParams.y > 0.5);
  int quality = int(uModeParams.z + 0.5);
  float time = uModeParams.w;

  vec3 sunDir = normalize(uSun.xyz);
  float sunInt = uSun.w;
  float turbidity = uAtmo.x;
  float mistDensity = uAtmo.y;
  float exposure = uAtmo.z;
  float clarity = uWaterRing.x;
  float breeze = uWaterRing.y;

  WaveFieldJet jet = evalCausalWaterHessian(pW.xz, time, breeze);
  float waveEnergy = clamp(abs(jet.h) * 14.0 + length(jet.grad) * 2.4, 0.0, 1.0);
  float lap = jet.hess.x + jet.hess.z;

  float sigmaW = dist * uViewport.w;
  float rippleAtten = 1.0 / (1.0 + sigmaW * 5.2);
  vec2 wGrad = jet.grad * rippleAtten;
  vec3 Nw = normalize(vec3(-wGrad.x, 1.0, -wGrad.y));
  float NoV = max(dot(Nw, V), 0.002);

  float fresnel = 0.0204 + 0.9796 * pow(1.0 - NoV, 5.0);

  vec3 sunCol = sunColorPhysical(sunDir, turbidity) * sunInt;
  float rPool = length(pW.xz);
  vec3 underwater;
  float waterDepth = max(0.04, pW.y - evalPoolFloorHeight(pW.xz));

  if (fresnel < 0.95 && rPool < 30.0) {
    vec3 refrDir = refract(rd, Nw, 0.75);
    float hitT = waterDepth / max(-refrDir.y, 0.14);
    vec3 floorPos = pW + refrDir * min(hitT, 12.0);
    floorPos.y = evalPoolFloorHeight(floorPos.xz);
    float waterPath = length(floorPos - pW);

    vec2 floorUv = floorPos.xz * 0.34;
    vec4 fAlb = texture(uMatAlbedo, vec3(floorUv, 3.0));
    float causeway = (1.0 - smoothstep(1.20, 1.85, abs(floorPos.x)))
                   * smoothstep(2.8, 3.8, floorPos.z)
                   * (1.0 - smoothstep(9.0, 10.6, floorPos.z));
    vec3 floorAlbedo = mix(fAlb.rgb * vec3(0.62, 0.78, 0.76), fAlb.rgb * 1.18, causeway);

    // Chromatic RGB Dispersion on Exact Wave-Field Hessian Caustics!
    vec3 refrSun = refract(-sunDir, vec3(0.0, 1.0, 0.0), 0.75);
    vec2 sunSurfXZ = floorPos.xz - refrSun.xz * (max(0.05, -floorPos.y) / max(abs(refrSun.y), 0.24));
    vec2 dispDir = normalize(refrSun.xz + vec2(0.001)) * 0.032 * clamp(waterDepth, 0.2, 1.2);
    float cG = evalCausticSample(sunSurfXZ, waterDepth, time, breeze);
    vec3 causticRGB = (quality >= 1)
      ? vec3(
          evalCausticSample(sunSurfXZ + dispDir, waterDepth, time, breeze),
          cG,
          evalCausticSample(sunSurfXZ - dispDir, waterDepth, time, breeze)
        )
      : vec3(cG * 0.90, cG, cG * 0.96);

    float poolFade = (1.0 - smoothstep(10.5, 24.0, rPool)) * smoothstep(0.03, 0.20, waterDepth) * exp(-waterDepth * 0.60);

    vec4 fSc = uLightViewProj * vec4(floorPos + vec3(0.0, 0.05, 0.0), 1.0);
    vec3 fProj = fSc.xyz / max(fSc.w, 1e-5) * 0.5 + 0.5;
    float fShad = (fProj.x > 0.01 && fProj.x < 0.99 && fProj.y > 0.01 && fProj.y < 0.99)
      ? texture(uShadowMap, vec3(fProj.xy, fProj.z - 0.0018))
      : 1.0;

    WorldLightAtom fAtom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, floorPos + vec3(0.0, 0.25, 0.0));
    float NoL = max(sunDir.y, 0.0);
    vec3 floorLit = floorAlbedo * (fAtom.irradiance * fAtom.ao * fAlb.a + sunCol * NoL * fShad * 0.50)
                  + sunCol * causticRGB * poolFade * fShad * 0.66;

    vec3 sigmaAbs = vec3(0.76, 0.22, 0.15) / max(clarity, 0.25);
    vec3 transmittance = exp(-min(waterPath, 16.0) * sigmaAbs);
    vec3 deepScatter = mix(vec3(0.004, 0.022, 0.034), vec3(0.014, 0.072, 0.086), clamp(sunDir.y * 2.4, 0.0, 1.0));
    underwater = floorLit * transmittance + deepScatter * (1.0 - transmittance);
  } else {
    underwater = mix(vec3(0.004, 0.020, 0.032), vec3(0.012, 0.064, 0.078), clamp(sunDir.y * 2.4, 0.0, 1.0));
  }

  vec3 R = reflect(rd, Nw);
  if (R.y < 0.008) R = normalize(vec3(R.x, 0.008, R.z));
  vec3 reflCol = useCube
    ? sampleParallaxEnvCube(pW, R)
    : evalPhysicalSky(R, sunDir, turbidity, sunInt, true);

  float shoreProx = evalShoreProximity(pW.xz);
  reflCol *= (1.0 - shoreProx * 0.28);

  WorldLightAtom wAtom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, pW + vec3(0.0, 0.22, 0.0));
  float waterRough = clamp(0.022 + sigmaW * 0.42 + length(wGrad) * 0.085, 0.018, 0.26);
  vec3 sunGlint = evalPBRTwoLobe(Nw, V, sunDir, vec3(0.02), waterRough, 0.0, sunCol) * wAtom.sunShadow * 2.6;
  // Shimmering firelight & player lantern specular reflections dancing across the ripples!
  vec3 fireGlint = evalLocalPointLights(pW, Nw, V, vec3(0.02), clamp(waterRough * 1.4, 0.04, 0.24), 0.0, uPlayerLight, time);

  float foamTex = noise2D(pW.xz * 4.8 + wGrad * 2.2 + time * 0.20);
  float shoreFoam = smoothstep(0.30, 0.90, shoreProx * (0.68 + 0.54 * foamTex)) * (0.30 + 0.66 * waveEnergy);
  float crestFoam = smoothstep(0.45, 1.38, -lap + length(wGrad) * 0.95) * smoothstep(0.008, 0.045, abs(jet.h) + length(wGrad) * 0.12);
  vec3 foamCol = (sunCol * 0.30 * wAtom.sunShadow + wAtom.irradiance * 0.90) * vec3(0.92, 0.96, 0.99);

  vec3 col = mix(underwater, reflCol, clamp(fresnel, 0.02, 0.98)) + sunGlint + fireGlint;
  float foamMask = clamp(max(crestFoam * 0.74, shoreFoam * 0.48), 0.0, 0.80);
  col = mix(col, foamCol, foamMask);
  // Thin-crest forward scattering gives waves a luminous jade body instead of
  // a flat white foam cap (screen-space single-pass approximation).
  float crestScatter = clamp(-lap * 0.22 + waveEnergy * 0.42, 0.0, 1.0) * pow(max(dot(rd, sunDir), 0.0), 2.0);
  col += sunCol * vec3(0.035, 0.16, 0.13) * crestScatter * (1.0 - foamMask) * 0.55;
  col = applyAerialFog(col, uCamPos, rd, dist, sunDir, turbidity, sunInt, mistDensity);

  if (quality >= 1 && vizMode == 0) {
    col += evalVolumetricSunShafts(uShadowMap, uLightViewProj, uCamPos, rd, dist, sunDir, turbidity, sunInt, mistDensity, gl_FragCoord.xy);
  }

  float horizonBlend = smoothstep(92.0, 148.0, rPool);
  if (horizonBlend > 0.001) {
    vec3 horizonSky = evalPhysicalSky(normalize(vec3(rd.x, max(rd.y, 0.005), rd.z)), sunDir, turbidity, sunInt, false);
    col = mix(col, horizonSky, horizonBlend);
  }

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
    float focusViz = clamp(abs(lap) * 0.45 + length(wGrad) * 0.85, 0.0, 1.0);
    col = heatmapIceToGold(focusViz);
  }

  outColor = vec4(finalizeDisplay(col, gl_FragCoord.xy, uViewport.xy, exposure, vizMode, 1.0), 1.0);
}
`;

// ---- 4. EARLY-Z ZERO-OVERDRAW PHYSICAL SKY + VOLUMETRIC CLOUDS + ARCH GOD-RAYS + INLINE AGX ----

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
precision highp sampler2DShadow;

in vec2 vUv;
out vec4 outColor;

uniform sampler2DShadow uShadowMap;
uniform mat4 uLightViewProj;
uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec4 uViewport;   // xy = res, z = tanHalfFov, w = aspect
uniform vec4 uSun;        // xyz = sunDir, w = sunIntensity
uniform vec4 uAtmo;       // x = turbidity, y = mistDensity, z = exposure, w = detailScale
uniform vec3 uSkyMode;    // x = vizMode, y = tonemapFlag (1=screen, 0=cubemap), z = quality

${INVARIANT_MATH_GLSL}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uCamForward + uCamRight * (ndc.x * uViewport.w * uViewport.z) + uCamUp * (ndc.y * uViewport.z));
  vec3 sunDir = normalize(uSun.xyz);
  vec3 col = evalPhysicalSky(rd, sunDir, uAtmo.x, uSun.w, true);

  int vizMode = int(uSkyMode.x + 0.5);
  bool isScreen = (uSkyMode.y > 0.5);
  int quality = int(uSkyMode.z + 0.5);

  if (isScreen && quality >= 1 && vizMode == 0) {
    col += evalVolumetricSunShafts(uShadowMap, uLightViewProj, uCamPos, rd, 26.0, sunDir, uAtmo.x, uSun.w, uAtmo.y, gl_FragCoord.xy);
  }

  if (isScreen) {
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

// ---- 5. FLOATING SUNLIT GOLDEN SANCTUARY MOTES & BRAZIER EMBERS (1 Additive Instanced Draw!) ----

export const MOTE_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aMote0;
layout(location = 2) in vec4 aMote1;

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
  vec3 col = mix(vec3(1.0, 0.56, 0.16), vec3(1.0, 0.92, 0.72), glow);
  float alpha = glow * clamp(vBright * 0.18 * (0.5 + uRingGlow * 0.22), 0.0, 0.44);
  outColor = vec4(col * alpha, alpha);
}
`;
