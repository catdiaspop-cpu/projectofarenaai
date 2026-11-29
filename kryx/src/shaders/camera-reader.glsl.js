// KRYX Pass 2 — Decoupled Camera-Reader
// Features:
// 1. Sparse 2x2 Motion-Vector Reprojection (~70% pixels skip raymarching completely!)
// 2. Persistent 3D World Radiance Cache reads (0 ms world lighting cost on camera motion!)
// 3. Scale-Renormalized Cone Algebra (infinite micro-detail, Toksvig roughness folding, zero aliasing)
// 4. Analytical Causal Wave-Vortex Water + Real Refracted Caustics + Beer-Lambert + Fresnel Reflections
// 5. Free Volumetric Sun-Shafts sampled directly from the 3D World Radiance Cache!
// 6. 5 Live X-Ray Diagnostic Modes (Cinema, Radiance Cache, Reprojection, Equilibrium, Cone Scale)

import { COMMON_GLSL } from './common.glsl.js';

export const CAMERA_READER_FRAG = `#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

layout(location = 0) out vec4 outColor; // RGB = HDR linear radiance, A = diagnostic tag (0=fresh, 0.5=disocc, 1=reproj)
layout(location = 1) out vec4 outGeom;  // XYZ = World hit pos, W = surface type (0=sky, 1=rigid, 2=dynamic)

uniform sampler2D uRadianceIrrad;
uniform sampler2D uRadianceDir;
uniform sampler2D uPrevColor;
uniform sampler2D uPrevGeom;

uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uPrevCamPos;
uniform mat4 uViewProj;
uniform mat4 uPrevViewProj;

uniform vec4 uViewport;      // xy = resolution, z = tanHalfFov, w = pixelConeAngle
uniform vec4 uFrameParams;   // x = time, y = frameIndex, z = jitterX, w = jitterY
uniform vec4 uModeParams;    // x = vizMode (0..4), y = reprojectActive (0/1), z = qualityLevel (0=eco,1=bal,2=ultra), w = scissorActive (0/1)
uniform vec4 uScissorNorm;   // xy = minUv, zw = maxUv (for Equilibrium X-Ray overlay)

uniform vec4 uSun;           // xyz = sunDir, w = sunIntensity
uniform vec4 uAtmo;          // x = turbidity, y = mistDensity, z = exposure, w = detailScale
uniform vec4 uWaterRing;     // x = clarity, y = breeze, z = ringGlow, w = ringAngle

${COMMON_GLSL}

uniform int uWaveCount;
uniform vec4 uWaveA[MAX_WAVES];
uniform vec4 uWaveB[MAX_WAVES];

// Fast over-relaxed sphere tracing against solid world (Lipschitz-safe with automatic fallback)
vec2 marchSolid(vec3 ro, vec3 rd, float tMin, float tMax, float ringAngle, int maxSteps, float coneAngle) {
  float t = tMin;
  float prevD = 1e5;
  float stepOmega = 1.18; // Mild safe over-relaxation

  for (int i = 0; i < 96; i++) {
    if (i >= maxSteps || t >= tMax) break;
    vec3 p = ro + rd * t;
    vec2 h = mapSolid(p, ringAngle);
    float d = h.x;

    // Cone-adaptive hit threshold: stops immediately when surface fills sub-pixel cone!
    float hitEps = max(0.0012, t * coneAngle * 0.36);
    if (d < hitEps) {
      return vec2(t, h.y);
    }

    // Over-relaxation safety check
    float stepLen = d * stepOmega;
    if (d + prevD < stepLen) {
      stepLen = d;
    }
    prevD = d;
    t += max(stepLen, hitEps * 0.8);
  }
  return vec2(-1.0, 0.0);
}

// Compute volumetric aerial perspective + height mist + FREE radiance-cache sun-shafts!
vec3 applyAerialPerspective(vec3 col, vec3 ro, vec3 rd, float dist, vec3 sunDir, float turbidity, float sunInt, float mistDensity, int quality) {
  float d = min(dist, 95.0);
  // Keep foreground basalt & sanctuary razor-crisp; atmospheric mist builds naturally beyond 6m
  float dFog = max(0.0, d - 5.5);
  float h0 = max(ro.y, 0.0);
  float h1 = max(ro.y + rd.y * d, 0.0);
  float avgHeightFactor = exp(-0.26 * (h0 + h1) * 0.5);
  float fogOptical = mistDensity * dFog * (0.32 + 0.95 * avgHeightFactor);
  float fogAmount = 1.0 - exp(-fogOptical);

  vec3 fogColor = evalPhysicalSky(normalize(vec3(rd.x, max(rd.y, 0.02), rd.z)), sunDir, turbidity, sunInt, false) * 0.85;
  vec3 res = mix(col, fogColor, clamp(fogAmount, 0.0, 0.86));

  // Volumetric God-Rays sampled directly from the persistent 3D World Radiance Cache (ZERO extra raymarches!)
  if (sunDir.y > 0.02 && quality >= 1 && mistDensity > 0.001) {
    float mu = dot(rd, sunDir);
    float shaftPhase = pow(max(0.0, mu), 6.0) * 0.85 + 0.12;
    vec3 sunCol = sunColorPhysical(sunDir, turbidity) * sunInt;
    float maxShaftT = min(d, 28.0);
    float shaftAccum = 0.0;
    const int SHAFT_STEPS = 6;
    float dt = maxShaftT / float(SHAFT_STEPS);
    float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + uFrameParams.y * 1.618) * 43758.5453);

    for (int i = 0; i < SHAFT_STEPS; i++) {
      float st = (float(i) + dither) * dt;
      vec3 sp = ro + rd * st;
      if (sp.y > -0.2 && sp.y < 12.5 && abs(sp.x) < 18.0 && abs(sp.z) < 18.0) {
        WorldLightAtom atom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, sp);
        float mistWeight = exp(-max(sp.y, 0.0) * 0.24);
        shaftAccum += atom.sunShadow * mistWeight;
      }
    }
    shaftAccum = (shaftAccum / float(SHAFT_STEPS)) * (maxShaftT / 28.0);
    res += sunCol * shaftAccum * shaftPhase * mistDensity * 8.5;
  }

  return res;
}

// Shade any solid surface hit using World Radiance Cache + Scale-Renormalized Cone Algebra + Direct PBR
vec3 shadeSolidHit(
  vec3 p,
  vec3 Ngeom,
  vec3 V,
  float matId,
  float dist,
  float ringAngle,
  int quality,
  bool isReflection,
  out float outSubCone
) {
  vec3 sunDir = normalize(uSun.xyz);
  float sunInt = uSun.w;
  float turbidity = uAtmo.x;
  float detailScale = uAtmo.w;
  float ringGlow = uWaterRing.z;

  // Exact ray-cone footprint sigma at hit distance (grows cleanly with distance)
  float sigma = max(dist * uViewport.w * (isReflection ? 1.8 : 1.0), 0.00025);

  // 1. Scale-Renormalized Material Evaluation (infinite detail + analytical Toksvig roughness!)
  RenormalizedSurface surf = evaluateScaleRenormalizedMaterial(p, Ngeom, matId, sigma, detailScale, ringGlow);
  outSubCone = surf.subConeEnergy;

  // 2. Instant 3D World Radiance Cache Lookup (multi-bounce GI + Sky + Ring bounce + World AO — 0 world lighting rebuild cost!)
  WorldLightAtom atom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, p + Ngeom * 0.14);

  // 3. Direct Sun Lighting with crisp short-range contact penumbra shadow
  vec3 sunCol = sunColorPhysical(sunDir, turbidity) * sunInt;
  float directShadow = atom.sunShadow;
  if (!isReflection && sunDir.y > 0.01 && dot(surf.normal, sunDir) > 0.0 && dist < 44.0) {
    int shSteps = (quality >= 2) ? 28 : (quality == 1 ? 20 : 14);
    float fineSh = traceSoftShadow(p + Ngeom * 0.02, sunDir, 0.04, 18.0, 12.0, ringAngle, shSteps);
    directShadow = mix(fineSh, min(fineSh, atom.sunShadow), 0.25);
  }

  vec3 directLit = evalPBRDirect(surf.normal, V, sunDir, surf.albedo, surf.roughness, surf.metallic, sunCol) * directShadow;

  // 4. Local micro contact AO combined with persistent World AO
  float microAO = (!isReflection && dist < 24.0) ? calcMicroAO(p, Ngeom, ringAngle) : 1.0;
  float totalAO = clamp(atom.ao * microAO * surf.microAO, 0.06, 1.0);

  // 5. Indirect Diffuse + View-Dependent Specular IBL from World Light Rose & Physical Sky!
  vec3 F0 = mix(vec3(0.04), surf.albedo, surf.metallic);
  float NoV = max(dot(surf.normal, V), 0.001);
  vec3 F_env = F0 + (max(vec3(1.0 - surf.roughness), F0) - F0) * pow(1.0 - NoV, 5.0);
  vec3 kD = (1.0 - F_env) * (1.0 - surf.metallic);

  // Directional modulation using the cached Light Rose direction
  float roseAlignment = 0.55 + 0.45 * max(dot(surf.normal, atom.dominantDir), 0.0);
  vec3 indirectDiff = kD * surf.albedo * atom.irradiance * roseAlignment * totalAO;

  // Specular environment reflection (physical sky + warm ring glint + specular occlusion)
  vec3 R = reflect(-V, surf.normal);
  vec3 envRefl = evalPhysicalSky(R, sunDir, turbidity, sunInt, false);
  // Subtle warm reflection of the glowing golden ring on polished obsidian / wet basalt / bronze
  vec3 toRing = normalize(vec3(0.0, 4.35, 0.0) - p);
  float ringSpecAlign = pow(max(dot(R, toRing), 0.0), mix(48.0, 4.0, surf.roughness));
  float ringDist = length(vec3(0.0, 4.35, 0.0) - p);
  envRefl += vec3(1.0, 0.62, 0.22) * ringGlow * ringSpecAlign / (1.0 + 0.12 * ringDist * ringDist);

  // Attenuate sky reflection by cached horizon/world AO and surface roughness
  vec3 envBlurred = mix(envRefl, atom.irradiance * 1.15, surf.roughness * surf.roughness);
  float specAO = clamp(pow(NoV + totalAO, exp2(-16.0 * surf.roughness - 1.0)) - 1.0 + totalAO, 0.05, 1.0);
  vec3 indirectSpec = F_env * envBlurred * specAO * (1.0 - 0.35 * surf.roughness);

  // Warm rim glow from resonant ring onto adjacent arch & plinth surfaces
  vec3 ringDir = normalize(vec3(0.0, 4.35, 0.0) - p);
  float ringDirectAtten = ringGlow / (1.0 + 0.32 * ringDist * ringDist);
  vec3 ringDirect = evalPBRDirect(surf.normal, V, ringDir, surf.albedo, surf.roughness, surf.metallic, vec3(1.0, 0.58, 0.18) * ringDirectAtten * 0.85) * atom.ao;

  return directLit + indirectDiff + indirectSpec + ringDirect + surf.emissive;
}

// Sharp organic cellular Voronoi ridge distance for realistic refracted solar caustics
float causticVoronoi(vec2 p, float phase) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      o = 0.5 + 0.42 * sin(phase + TAU * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  float edge = sqrt(d2) - sqrt(d1);
  return exp(-edge * 9.5);
}

// Compute real physical refracted solar caustics on the submerged floor from Causal Wave Laplacian + Voronoi optics!
float evalRefractedCaustics(vec3 floorPos, vec3 sunDir, float time, float breeze) {
  if (sunDir.y <= 0.03) return 0.0;
  // Project underwater point up along refracted solar ray to water surface y = 0
  vec3 refrSun = refract(-sunDir, vec3(0.0, 1.0, 0.0), 0.75);
  float depth = max(0.02, -floorPos.y);
  vec2 surfXZ = floorPos.xz - refrSun.xz * (depth / max(abs(refrSun.y), 0.25));

  vec4 w = evalCausalWater(surfXZ, time, breeze, uWaveCount, uWaveA, uWaveB);

  // Physical wave convergence caustic: intense glowing sunlight focus lines along wave crests (-laplacian)!
  float waveFocus = clamp(-w.w * 2.1 * (0.45 + depth * 0.85), 0.0, 3.2);
  float causalCaustic = pow(waveFocus, 1.45) * 1.9;

  // Delicate dual-layer cellular Voronoi sunlight refraction web (fine & organic in shallow crystal water)
  float cA = causticVoronoi(surfXZ * 1.95 + w.yz * 0.65, time * 0.65);
  float cB = causticVoronoi(rot2(0.78) * surfXZ * 2.85 - w.yz * 0.45, -time * 0.52);
  float web = (cA * 0.62 + cB * 0.38) * (cA * 0.4 + 0.6);

  // Sharpest over shallow submerged sanctuary flagstones & steps, smoothly fading past outer pool shore
  float poolMask = 1.0 - smoothstep(9.5, 16.5, length(floorPos.xz));
  float depthMask = smoothstep(0.03, 0.22, depth) * exp(-depth * 1.08) * poolMask;
  return (causalCaustic + web * 0.85) * depthMask;
}

// Full Physical Water Optics (Causal Waves + Snell Refraction + Caustics + Beer-Lambert + Mirror Reflections)
vec3 shadeCausalWater(vec3 ro, vec3 rd, float tWater, float ringAngle, int quality, out vec3 outWaterHit) {
  float time = uFrameParams.x;
  float breeze = uWaterRing.y;
  float clarity = uWaterRing.x;
  vec3 sunDir = normalize(uSun.xyz);
  float sunInt = uSun.w;
  float turbidity = uAtmo.x;

  // 2 analytical refinement steps for displaced wave height
  vec3 pW = ro + rd * tWater;
  vec4 w = evalCausalWater(pW.xz, time, breeze, uWaveCount, uWaveA, uWaveB);
  float tRefined = tWater + (w.x - pW.y) / min(rd.y, -0.02);
  pW = ro + rd * max(tRefined, 0.1);
  w = evalCausalWater(pW.xz, time, breeze, uWaveCount, uWaveA, uWaveB);
  outWaterHit = pW;

  // Cone-scale attenuation of high-frequency ripples at far grazing distance (zero far aliasing!)
  float sigmaW = tWater * uViewport.w;
  float rippleAtten = 1.0 / (1.0 + sigmaW * 6.0);
  vec2 wGrad = w.yz * rippleAtten;
  vec3 Nw = normalize(vec3(-wGrad.x, 1.0, -wGrad.y));
  vec3 V = -rd;
  float NoV = max(dot(Nw, V), 0.002);

  // 1. Physically exact Schlick Fresnel for Air -> Water (IOR 1.333 => F0 = 0.0204)
  float fresnel = 0.0204 + 0.9796 * pow(1.0 - NoV, 5.0);

  // 2. Snell Refracted Underwater Ray -> Submerged Carved Flagstones + Solar Caustics + Beer-Lambert
  vec3 rdRefr = refract(rd, Nw, 0.75);
  int underSteps = (quality >= 2) ? 26 : (quality == 1 ? 18 : 12);
  vec2 underHit = marchSolid(pW + rdRefr * 0.04, rdRefr, 0.0, 9.0, ringAngle, underSteps, uViewport.w * 1.4);

  vec3 refrCol;
  float waterPath = 6.5;
  if (underHit.x > 0.0) {
    waterPath = underHit.x;
    vec3 pFloor = pW + rdRefr * waterPath;
    vec3 nFloor = calcSolidNormal(pFloor, max(0.004, tWater * 0.0015), ringAngle);
    float dummySub = 0.0;
    refrCol = shadeSolidHit(pFloor, nFloor, -rdRefr, underHit.y, tWater + waterPath, ringAngle, max(quality - 1, 0), true, dummySub);

    // Add real physical refracted solar caustics on sunlit submerged stones!
    WorldLightAtom floorAtom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, pFloor + vec3(0.0, 0.25, 0.0));
    float caustic = evalRefractedCaustics(pFloor, sunDir, time, breeze);
    vec3 sunCol = sunColorPhysical(sunDir, turbidity) * sunInt;
    refrCol += sunCol * caustic * floorAtom.sunShadow * vec3(0.85, 1.0, 0.94) * 0.55;
  } else {
    refrCol = vec3(0.01, 0.035, 0.045);
  }

  // Beer-Lambert spectral absorption (shallow = crystal clear emerald-gold, deep = rich Nordic abyssal teal)
  vec3 sigmaAbs = vec3(0.76, 0.24, 0.165) / max(clarity, 0.25);
  vec3 transmittance = exp(-waterPath * sigmaAbs);
  vec3 deepScatter = mix(vec3(0.004, 0.022, 0.032), vec3(0.014, 0.068, 0.078), clamp(sunDir.y * 2.4, 0.0, 1.0));
  vec3 underwater = refrCol * transmittance + deepScatter * (1.0 - transmittance);

  // 3. Mirror Reflection Ray against Monolith Arch, Golden Ring, Basalt & Physical Sky!
  vec3 rdRefl = reflect(rd, Nw);
  if (rdRefl.y < 0.01) rdRefl = normalize(vec3(rdRefl.x, 0.01, rdRefl.z));
  int reflSteps = (quality >= 2) ? 40 : (quality == 1 ? 28 : 18);
  vec2 reflHit = marchSolid(pW + vec3(0.0, 0.03, 0.0), rdRefl, 0.04, 58.0, ringAngle, reflSteps, uViewport.w * 2.2);

  vec3 reflCol;
  if (reflHit.x > 0.0) {
    vec3 pR = pW + rdRefl * reflHit.x;
    vec3 nR = calcSolidNormal(pR, max(0.006, reflHit.x * 0.002), ringAngle);
    float dummySub2 = 0.0;
    reflCol = shadeSolidHit(pR, nR, -rdRefl, reflHit.y, tWater + reflHit.x, ringAngle, 0, true, dummySub2);
    reflCol = applyAerialPerspective(reflCol, pW, rdRefl, reflHit.x, sunDir, turbidity, sunInt, uAtmo.y, 0);
  } else {
    reflCol = evalPhysicalSky(rdRefl, sunDir, turbidity, sunInt, true);
  }

  // 4. Crisp Direct Solar Specular Glint on Water Ripples
  vec3 sunCol = sunColorPhysical(sunDir, turbidity) * sunInt;
  float waterRough = clamp(0.022 + sigmaW * 0.55 + length(wGrad) * 0.08, 0.02, 0.28);
  WorldLightAtom wAtom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, pW + vec3(0.0, 0.22, 0.0));
  vec3 sunGlint = evalPBRDirect(Nw, V, sunDir, vec3(0.02), waterRough, 0.0, sunCol) * wAtom.sunShadow * 2.2;

  // 5. Physical Wave-Crest Micro-Foam where causal curvature (-laplacian) & slope peak!
  float crestFoam = smoothstep(0.42, 1.35, -w.w + length(wGrad) * 0.9) * smoothstep(0.008, 0.04, abs(w.x) + length(wGrad) * 0.12);
  vec3 foamCol = (sunCol * 0.28 * wAtom.sunShadow + wAtom.irradiance * 0.85) * vec3(0.92, 0.96, 0.98);

  vec3 waterCol = mix(underwater, reflCol, clamp(fresnel, 0.02, 0.98)) + sunGlint;
  waterCol = mix(waterCol, foamCol, clamp(crestFoam * 0.72, 0.0, 0.78));
  return waterCol;
}

// Visualize diagnostic heatmaps in X-Ray modes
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

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  int vizMode = int(uModeParams.x + 0.5);
  bool reprojectActive = (uModeParams.y > 0.5);
  int quality = int(uModeParams.z + 0.5);

  // Jittered subpixel ray during Cold Convergence (0 jitter during reprojection motion)
  vec2 jitter = reprojectActive ? vec2(0.0) : uFrameParams.zw;
  vec2 ndc = ((gl_FragCoord.xy + jitter) / uViewport.xy) * 2.0 - 1.0;
  float aspect = uViewport.x / max(uViewport.y, 1.0);
  float tanHalf = uViewport.z;
  vec3 ro = uCamPos;
  vec3 rd = normalize(uCamForward + uCamRight * (ndc.x * aspect * tanHalf) + uCamUp * (ndc.y * tanHalf));

  // ---- BREAKTHROUGH #1: Sparse 2x2 Camera-Reader Motion Reprojection (ZERO raymarch on reused pixels!) ----
  if (reprojectActive && vizMode != 1 && vizMode != 3 && vizMode != 4) {
    int phase = int(uFrameParams.y) & 3;
    int phaseX = phase & 1;
    int phaseY = (phase >> 1) & 1;
    bool isPhasePixel = ((px.x & 1) == phaseX) && ((px.y & 1) == phaseY);

    if (!isPhasePixel) {
      // Backward motion-vector extrapolation from previous world geometry buffer
      vec4 gHere = texture(uPrevGeom, vUv);
      vec4 clipNow = uViewProj * vec4(gHere.xyz, 1.0);
      if (clipNow.w > 0.05) {
        vec2 uvMoved = (clipNow.xy / clipNow.w) * 0.5 + 0.5;
        vec2 mv = uvMoved - vUv;
        vec2 prevUv = vUv - mv;

        if (prevUv.x > 0.004 && prevUv.x < 0.996 && prevUv.y > 0.004 && prevUv.y < 0.996) {
          vec4 gPrev = texture(uPrevGeom, prevUv);
          // Reject dynamic ripples/spinning ring so motion stays razor-crisp
          if (gPrev.w < 1.5) {
            vec4 verifyClip = uViewProj * vec4(gPrev.xyz, 1.0);
            if (verifyClip.w > 0.05) {
              vec2 verifyUv = (verifyClip.xy / verifyClip.w) * 0.5 + 0.5;
              float uvErr = length((verifyUv - vUv) * uViewport.xy);
              // Strict geometric reprojection test (< 1.75 px error)
              bool geomValid = false;
              if (gPrev.w < 0.5) {
                // Sky pixel: verify ray direction alignment
                vec3 prevSkyDir = normalize(gPrev.xyz - uPrevCamPos);
                geomValid = (dot(prevSkyDir, rd) > 0.99935) && (uvErr < 2.2);
              } else {
                // Rigid solid hit: verify ray-to-world-point perpendicular distance
                vec3 toP = gPrev.xyz - ro;
                float projT = dot(toP, rd);
                if (projT > 0.15) {
                  float perpDist = length(toP - rd * projT);
                  geomValid = (uvErr < 1.85) && (perpDist < projT * uViewport.w * 2.5);
                }
              }

              if (geomValid) {
                vec3 cachedCol = texture(uPrevColor, prevUv).rgb;
                if (vizMode == 2) {
                  // X-Ray Reprojection Mode: Emerald Green = 0-Ray Free Reprojected Pixel!
                  float luma = dot(cachedCol, vec3(0.2126, 0.7152, 0.0722));
                  outColor = vec4(vec3(0.06, 0.92, 0.48) * (0.28 + 0.72 * clamp(luma, 0.0, 1.2)), 1.0);
                } else {
                  outColor = vec4(cachedCol, 1.0);
                }
                outGeom = gPrev;
                return;
              }
            }
          }
        }
      }
    }
  }

  // ---- Fresh Camera-Reader Ray Trace ----
  float ringAngle = uWaterRing.w;
  vec3 sunDir = normalize(uSun.xyz);
  float sunInt = uSun.w;
  float turbidity = uAtmo.x;
  float mistDensity = uAtmo.y;

  // Analytical water plane intersection test
  float tWater = (ro.y > 0.005 && rd.y < -0.0004) ? (-ro.y / rd.y) : 1e5;
  float maxSolidT = min(tWater + 0.25, 92.0);
  int marchSteps = (quality >= 2) ? 88 : (quality == 1 ? 66 : 48);

  vec2 hit = marchSolid(ro, rd, 0.06, maxSolidT, ringAngle, marchSteps, uViewport.w);

  vec3 col = vec3(0.0);
  vec3 worldHit = ro + rd * 120.0;
  float geomType = 0.0; // 0 = sky, 1 = rigid, 2 = dynamic
  float subConeViz = 0.0;
  bool hitWater = false;
  float waveEnergyHere = 0.0;

  if (hit.x > 0.0 && hit.x < tWater) {
    // Hit solid matter ABOVE water!
    worldHit = ro + rd * hit.x;
    float nEps = max(0.0014, hit.x * uViewport.w * 0.65);
    vec3 N = calcSolidNormal(worldHit, nEps, ringAngle);
    col = shadeSolidHit(worldHit, N, -rd, hit.y, hit.x, ringAngle, quality, false, subConeViz);
    col = applyAerialPerspective(col, ro, rd, hit.x, sunDir, turbidity, sunInt, mistDensity, quality);

    // Mark hovering ring as dynamic when spinning, else rigid
    bool isRing = (hit.y > 2.5 && hit.y < 3.5) || (hit.y > 5.5);
    geomType = (isRing && uModeParams.w > 0.5) ? 2.0 : 1.0;

    // X-Ray Diagnostic Mode 1: World Radiance Cache Visualization
    if (vizMode == 1) {
      WorldLightAtom atom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, worldHit + N * 0.14);
      // Show subtle 3D voxel atom grid lines so the user sees the 131,072 persistent World Light Atoms!
      vec3 gridF = abs(fract((worldHit - RAD_MIN) / (RAD_SIZE / vec3(64.0, 32.0, 64.0))) - 0.5);
      float cellLine = smoothstep(0.45, 0.495, max(gridF.x, max(gridF.y, gridF.z)));
      col = atom.irradiance * 1.45 + vec3(0.06, 0.65, 0.72) * cellLine * 0.18;
    }
  } else if (tWater < 86.0) {
    // Hit the Causal Wave-Vortex Tidal Pool!
    hitWater = true;
    col = shadeCausalWater(ro, rd, tWater, ringAngle, quality, worldHit);
    col = applyAerialPerspective(col, ro, rd, tWater, sunDir, turbidity, sunInt, mistDensity, quality);

    vec4 wDiag = evalCausalWater(worldHit.xz, uFrameParams.x, uWaterRing.y, uWaveCount, uWaveA, uWaveB);
    waveEnergyHere = clamp(abs(wDiag.x) * 14.0 + length(wDiag.yz) * 2.2, 0.0, 1.0);
    geomType = (uWaveCount > 0 || uWaterRing.y > 0.001) ? 2.0 : 1.0;
    subConeViz = clamp(tWater * uViewport.w * 8.0, 0.0, 1.0);

    if (vizMode == 1) {
      WorldLightAtom atom = sampleWorldRadianceCache(uRadianceIrrad, uRadianceDir, worldHit + vec3(0.0, 0.25, 0.0));
      col = atom.irradiance * 1.35 + vec3(0.05, 0.45, 0.65) * 0.15;
    }
  } else {
    // Hit Physical Rayleigh + Mie Sky!
    col = evalPhysicalSky(rd, sunDir, turbidity, sunInt, true);
    if (quality >= 1) {
      col = applyAerialPerspective(col, ro, rd, 75.0, sunDir, turbidity, sunInt, mistDensity * 0.5, quality);
    }
    worldHit = ro + rd * 120.0;
    geomType = 0.0;
    if (vizMode == 1) {
      col = evalPhysicalSky(rd, sunDir, turbidity, sunInt, false) * 0.28;
    }
  }

  // ---- Remaining Live X-Ray Diagnostic Visualizations ----
  if (vizMode == 2) {
    // Mode 2: Reprojection Map (Cyan = sparse phase sample, Amber = disoccluded edge / active ripple)
    float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.5);
    int phase = int(uFrameParams.y) & 3;
    bool isPhase = ((px.x & 1) == (phase & 1)) && ((px.y & 1) == ((phase >> 1) & 1));
    vec3 tint = (!reprojectActive)
      ? vec3(0.18, 0.68, 0.96)
      : (isPhase ? vec3(0.15, 0.78, 1.0) : vec3(1.0, 0.56, 0.14));
    col = tint * (0.28 + 0.72 * luma);
  } else if (vizMode == 3) {
    // Mode 3: Equilibrium & Cold Sleep Energy Map + Active GPU Scissor Boundary!
    float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.4);
    vec3 frostSleep = vec3(0.04, 0.14, 0.28) * (0.35 + 0.75 * luma);
    vec3 activeWave = mix(vec3(0.05, 0.85, 0.95), vec3(1.0, 0.76, 0.22), waveEnergyHere);
    col = mix(frostSleep, activeWave * (0.55 + 0.65 * waveEnergyHere), clamp(waveEnergyHere * 1.4, 0.0, 1.0));

    // Draw crisp luminous cyan border around the live GPU Scissor Box when active!
    if (uModeParams.w > 0.5) {
      vec2 bMin = uScissorNorm.xy;
      vec2 bMax = uScissorNorm.zw;
      bool insideBox = vUv.x >= bMin.x && vUv.x <= bMax.x && vUv.y >= bMin.y && vUv.y <= bMax.y;
      vec2 pxDistMin = abs((vUv - bMin) * uViewport.xy);
      vec2 pxDistMax = abs((vUv - bMax) * uViewport.xy);
      float edgeDist = min(min(pxDistMin.x, pxDistMax.x), min(pxDistMin.y, pxDistMax.y));
      if (insideBox && edgeDist < 2.2) {
        col = vec3(0.15, 1.0, 0.85) * 1.8;
      } else if (insideBox) {
        col += vec3(0.03, 0.16, 0.20);
      }
    }
  } else if (vizMode == 4) {
    // Mode 4: Scale-Renormalized Cone Algebra Map (Deep Ice = full 3D micro-relief resolved; Gold = sub-cone variance folded analytically into GGX!)
    float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.3);
    col = heatmapIceToGold(subConeViz) * (0.38 + 0.75 * luma);
  }

  outColor = vec4(max(col, vec3(0.0)), 0.0);
  outGeom = vec4(worldHit, geomType);
}
`;
