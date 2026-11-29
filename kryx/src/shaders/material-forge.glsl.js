// KRYX v0.4 — Startup GPU Geological Material Synthesis (0 PNG files!)
// Runs ONCE at startup (~20 ms) into two 512x512x6 RGBA8 TEXTURE_2D_ARRAYs with hardware mipmaps + 16x AF:
//   MRT 0 (outAlbedoCavity): RGB = rich physical Albedo, A = micro Cavity AO
//   MRT 1 (outReliefRough) : RG = tangent-space Normal XY (0..1), B = Height (0..1), A = Roughness (0..1)
//
// Layers:
//   0: Icelandic Volcanic Basalt (Voronoi cleavage cracks, mineral flecks, horizontal cooling fractures)
//   1: Carved Sanctuary Travertine / Limestone (running-bond ashlar blocks, mortar joints, sedimentary pores)
//   2: Ancient Engraved Burnished Bronze / Gold (brushed metal grain, concentric filigree, recessed patina)
//   3: Submerged Flagstone Paving & Volcanic Sand (carved slabs, pebble mortar joints, micro sand ripples)
//   4: Tectonic Stratified Volcanic Fjord Cliff (jagged ridged fracture slate, mineral veins, erosion gullies)
//   5: Nordic Velvet Moss & Organic Lichen (dense fibrous cellular clumps, rich emerald/olive micro-relief)

export const MATERIAL_FORGE_FRAG = `#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;

layout(location = 0) out vec4 outAlbedoCavity;
layout(location = 1) out vec4 outReliefRough;

uniform int uLayer;
uniform float uTexSize;

const float TAU = 6.28318530718;

vec2 hash22p(vec2 p, vec2 period) {
  p = mod(mod(p, period) + period, period);
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float hash12p(vec2 p, vec2 period) {
  p = mod(mod(p, period) + period, period);
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// 100% seamless periodic value noise
float tileNoise(vec2 uv, vec2 period) {
  vec2 p = uv * period;
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12p(i, period);
  float b = hash12p(i + vec2(1.0, 0.0), period);
  float c = hash12p(i + vec2(0.0, 1.0), period);
  float d = hash12p(i + vec2(1.0, 1.0), period);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float tileFbm(vec2 uv, float basePeriod, int octaves) {
  float sum = 0.0;
  float amp = 0.5;
  float freq = basePeriod;
  float norm = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= octaves) break;
    sum += tileNoise(uv, vec2(freq)) * amp;
    norm += amp;
    freq *= 2.0;
    amp *= 0.5;
  }
  return sum / max(norm, 1e-4);
}

float tileRidged(vec2 uv, float basePeriod, int octaves) {
  float sum = 0.0;
  float amp = 0.55;
  float freq = basePeriod;
  float norm = 0.0;
  for (int i = 0; i < 5; i++) {
    if (i >= octaves) break;
    float n = 1.0 - abs(tileNoise(uv, vec2(freq)) * 2.0 - 1.0);
    sum += n * n * amp;
    norm += amp;
    freq *= 2.0;
    amp *= 0.5;
  }
  return sum / max(norm, 1e-4);
}

// 100% seamless periodic Voronoi: returns vec3(f1, edgeDist = f2 - f1, cellId)
vec3 tileVoronoi(vec2 uv, vec2 period, float jitter) {
  vec2 p = uv * period;
  vec2 n = floor(p);
  vec2 f = fract(p);

  float d1 = 8.0;
  float d2 = 8.0;
  float id = 0.0;
  vec2 bestOffset = vec2(0.0);

  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 cell = n + g;
      vec2 o = hash22p(cell, period) * jitter + (0.5 - 0.5 * jitter);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        bestOffset = r;
        id = hash12p(cell, period);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  float f1 = sqrt(d1);
  float edge = sqrt(d2) - f1;
  return vec3(f1, edge, id);
}

// Evaluate heightfield + micro-material channels for layer at any UV (used for both shading & Sobel normals!)
void evalMaterialSample(int layer, vec2 uv, out vec3 albedo, out float cavity, out float height, out float rough) {
  if (layer == 0) {
    // LAYER 0: Icelandic Columnar Volcanic Basalt — crisp Voronoi fractures + cooling cleavage + mineral grain
    vec3 vLarge = tileVoronoi(uv, vec2(5.0, 4.0), 0.88);
    vec3 vMed   = tileVoronoi(uv, vec2(12.0, 10.0), 0.90);
    float fbm   = tileFbm(uv, 8.0, 5);
    float micro = tileNoise(uv, vec2(64.0));
    float strata = 0.5 + 0.5 * sin((uv.y * 6.0 + fbm * 0.65) * TAU);

    float crackL = smoothstep(0.0, 0.065, vLarge.y);
    float crackM = smoothstep(0.0, 0.055, vMed.y);
    float horizCrack = smoothstep(0.0, 0.08, abs(fract(uv.y * 3.0 + fbm * 0.14) - 0.5));
    float cracks = min(crackL, mix(1.0, crackM, 0.55)) * mix(0.68, 1.0, horizCrack);

    // Chiseled fracture facet height
    height = clamp((0.36 + 0.28 * fbm + 0.14 * strata + 0.12 * vLarge.z + 0.10 * micro) * (0.28 + 0.72 * cracks), 0.0, 1.0);
    cavity = clamp(cracks * (0.68 + 0.32 * fbm) * (0.85 + 0.15 * micro), 0.12, 1.0);

    vec3 darkSlate = vec3(0.042, 0.047, 0.056);
    vec3 midBasalt = vec3(0.105, 0.112, 0.124);
    vec3 paleEdge  = vec3(0.175, 0.180, 0.185);
    float edgeWear = (1.0 - smoothstep(0.06, 0.20, vLarge.y)) * smoothstep(0.02, 0.06, vLarge.y);
    albedo = mix(darkSlate, midBasalt, clamp(fbm * 0.75 + vLarge.z * 0.35, 0.0, 1.0));
    albedo = mix(albedo, paleEdge, edgeWear * 0.45);
    albedo *= mix(0.32, 1.0, cavity);

    // Subtle gleaming micro-crystals inside matte volcanic rock
    float crystal = smoothstep(0.84, 0.96, micro) * cracks;
    rough = clamp(0.76 - 0.18 * fbm - 0.42 * crystal + (1.0 - cracks) * 0.20, 0.16, 0.96);
  } else if (layer == 1) {
    // LAYER 1: Megalithic Carved Sanctuary Travertine / Limestone — running-bond blocks + pores + mineral veins
    float rows = 4.0;
    float cols = 2.0;
    float rowIdx = floor(uv.y * rows);
    float shift = mod(rowIdx, 2.0) * 0.5;
    vec2 blockUv = vec2(fract(uv.x * cols + shift), fract(uv.y * rows));
    vec2 blockId = vec2(floor(mod(uv.x * cols + shift, cols)), mod(rowIdx, rows));
    float bHash = hash12p(blockId, vec2(cols, rows));

    // Chiseled beveled mortar joints with subtle organic wear
    float wobble = (tileFbm(uv, 16.0, 3) - 0.5) * 0.024;
    float dx = min(blockUv.x, 1.0 - blockUv.x) + wobble * 0.6;
    float dy = min(blockUv.y, 1.0 - blockUv.y) + wobble;
    float joint = smoothstep(0.012, 0.042, min(dx * 0.75, dy));
    float bevelRim = smoothstep(0.012, 0.085, min(dx * 0.75, dy));

    // Authentic porous sedimentary travertine veins & pits
    float strata = tileFbm(vec2(uv.x * 1.0, uv.y * 4.0), 8.0, 5);
    float veins = 0.5 + 0.5 * sin((uv.y * 5.0 + strata * 1.35) * TAU);
    vec3 pitsV = tileVoronoi(vec2(uv.x * 1.0, uv.y * 2.0), vec2(24.0, 16.0), 0.92);
    float pores = smoothstep(0.14, 0.34, pitsV.x);
    float micro = tileNoise(uv, vec2(64.0));

    height = clamp((0.35 + 0.35 * bevelRim + 0.18 * strata + 0.08 * micro) * mix(0.22, 1.0, joint) * mix(0.68, 1.0, pores), 0.0, 1.0);
    cavity = clamp(mix(0.24, 1.0, joint) * mix(0.56, 1.0, pores) * (0.82 + 0.18 * strata), 0.18, 1.0);

    vec3 warmOchre = vec3(0.42, 0.35, 0.27);
    vec3 ivoryStone = vec3(0.64, 0.58, 0.49);
    vec3 dustyCream = vec3(0.52, 0.46, 0.38);
    albedo = mix(warmOchre, ivoryStone, clamp(0.32 + 0.45 * veins + 0.25 * (bHash - 0.5) + 0.16 * strata, 0.0, 1.0));
    albedo = mix(albedo, dustyCream, (1.0 - pores) * 0.55);
    albedo *= mix(0.42, 1.0, joint);

    rough = clamp(0.56 + 0.24 * (1.0 - veins) + 0.22 * (1.0 - pores) + 0.18 * (1.0 - joint), 0.28, 0.94);
  } else if (layer == 2) {
    // LAYER 2: Engraved Ancient Celestial Bronze / Gold — brushed anisotropic sheen + filigree + patina
    float brush = tileNoise(vec2(uv.x, uv.y), vec2(8.0, 64.0));
    float hammer = tileVoronoi(uv, vec2(12.0, 12.0), 0.85).x;
    // Crisp geometric engraved grooves along ring circumference
    float g1 = smoothstep(0.035, 0.075, abs(fract(uv.y * 4.0) - 0.5));
    float g2 = smoothstep(0.025, 0.065, abs(fract(uv.x * 8.0) - 0.5));
    float filigree = min(g1, mix(1.0, g2, smoothstep(0.25, 0.45, abs(fract(uv.y * 2.0) - 0.5))));

    height = clamp(0.55 + 0.22 * filigree + 0.14 * hammer + 0.06 * brush, 0.0, 1.0);
    cavity = clamp(mix(0.38, 1.0, filigree) * (0.84 + 0.16 * hammer), 0.30, 1.0);

    vec3 burnishedGold = vec3(0.96, 0.76, 0.35);
    vec3 agedBronze    = vec3(0.66, 0.44, 0.17);
    vec3 darkPatina    = vec3(0.18, 0.24, 0.20);
    albedo = mix(agedBronze, burnishedGold, clamp(0.45 + 0.42 * brush + 0.20 * hammer, 0.0, 1.0));
    albedo = mix(darkPatina, albedo, smoothstep(0.20, 0.85, filigree));

    rough = clamp(0.16 + 0.12 * (1.0 - brush) + 0.38 * (1.0 - filigree), 0.09, 0.62);
  } else if (layer == 3) {
    // LAYER 3: Submerged Carved Flagstone Paving & Volcanic Pebbles / Sand
    vec2 cell = fract(uv * 3.0);
    vec2 cid  = floor(uv * 3.0);
    float cRnd = hash12p(cid, vec2(3.0));
    float fbm = tileFbm(uv, 12.0, 4);
    float wobble = (fbm - 0.5) * 0.04;
    float edge = min(min(cell.x, 1.0 - cell.x), min(cell.y, 1.0 - cell.y)) + wobble;
    float slab = smoothstep(0.02, 0.07, edge);
    float pebbles = tileVoronoi(uv, vec2(20.0), 0.9).x;

    height = clamp(mix(0.18 + 0.25 * pebbles, 0.58 + 0.28 * fbm + 0.10 * cRnd, slab), 0.0, 1.0);
    cavity = clamp(mix(0.42, 1.0, slab) * (0.78 + 0.22 * fbm), 0.30, 1.0);

    vec3 wetSand = vec3(0.11, 0.13, 0.12);
    vec3 flagStone = mix(vec3(0.18, 0.19, 0.17), vec3(0.28, 0.26, 0.22), clamp(cRnd * 0.6 + fbm * 0.5, 0.0, 1.0));
    albedo = mix(wetSand, flagStone, slab);
    rough = clamp(mix(0.75, 0.42, slab) + 0.15 * (1.0 - fbm), 0.25, 0.92);
  } else if (layer == 4) {
    // LAYER 4: Tectonic Stratified Volcanic Fjord Cliff — sharp ridged slate + erosion gullies
    float ridged = tileRidged(uv, 6.0, 5);
    float strata = 0.5 + 0.5 * sin((uv.y * 8.0 + ridged * 1.1) * TAU);
    vec3 cracks = tileVoronoi(uv, vec2(8.0, 12.0), 0.88);
    float fissure = smoothstep(0.0, 0.07, cracks.y);
    float fine = tileNoise(uv, vec2(64.0));

    height = clamp((0.28 + 0.42 * ridged + 0.18 * strata + 0.10 * fine) * (0.35 + 0.65 * fissure), 0.0, 1.0);
    cavity = clamp(fissure * (0.55 + 0.45 * ridged), 0.20, 1.0);

    vec3 deepCliff = vec3(0.045, 0.052, 0.064);
    vec3 slateGray = vec3(0.145, 0.152, 0.164);
    vec3 warmVein  = vec3(0.21, 0.19, 0.16);
    albedo = mix(deepCliff, slateGray, clamp(ridged * 0.72 + strata * 0.35, 0.0, 1.0));
    albedo = mix(albedo, warmVein, smoothstep(0.74, 0.94, strata) * 0.32);
    albedo *= mix(0.45, 1.0, cavity);

    rough = clamp(0.84 - 0.16 * ridged + 0.14 * (1.0 - fissure), 0.48, 0.98);
  } else {
    // LAYER 5: Lush Nordic Velvet Moss & Organic Lichen — dense fibrous clumps
    vec3 clumps = tileVoronoi(uv, vec2(14.0, 14.0), 0.92);
    float fibers = tileFbm(uv, 24.0, 4);
    float micro  = tileNoise(uv, vec2(64.0));

    float tuft = 1.0 - smoothstep(0.0, 0.62, clumps.x);
    height = clamp(0.22 + 0.48 * tuft + 0.22 * fibers + 0.08 * micro, 0.0, 1.0);
    cavity = clamp(0.38 + 0.62 * smoothstep(0.04, 0.28, clumps.y) * (0.7 + 0.3 * fibers), 0.26, 1.0);

    vec3 deepForest = vec3(0.036, 0.082, 0.026);
    vec3 brightMoss = vec3(0.125, 0.235, 0.055);
    vec3 goldenTip  = vec3(0.220, 0.260, 0.072);
    albedo = mix(deepForest, brightMoss, clamp(tuft * 0.7 + fibers * 0.45, 0.0, 1.0));
    albedo = mix(albedo, goldenTip, smoothstep(0.68, 0.95, tuft * fibers * 1.45) * 0.55);
    albedo *= mix(0.55, 1.0, cavity);

    rough = clamp(0.86 + 0.10 * (1.0 - tuft), 0.72, 0.98);
  }
}

void main() {
  vec3 albedo;
  float cavity, hC, rough;
  evalMaterialSample(uLayer, vUv, albedo, cavity, hC, rough);

  // Crisp Sobel tangent-space micro-normal directly from synthesized heightfield
  float e = 1.0 / uTexSize;
  vec3 tmpA; float tmpC, tmpR;
  float hL, hR, hD, hU;
  evalMaterialSample(uLayer, fract(vUv + vec2(-e, 0.0)), tmpA, tmpC, hL, tmpR);
  evalMaterialSample(uLayer, fract(vUv + vec2( e, 0.0)), tmpA, tmpC, hR, tmpR);
  evalMaterialSample(uLayer, fract(vUv + vec2(0.0, -e)), tmpA, tmpC, hD, tmpR);
  evalMaterialSample(uLayer, fract(vUv + vec2(0.0,  e)), tmpA, tmpC, hU, tmpR);

  float bumpStrength = (uLayer == 2) ? 2.6 : (uLayer == 5 ? 3.2 : 4.2);
  vec3 nTan = normalize(vec3((hL - hR) * bumpStrength, (hD - hU) * bumpStrength, 1.0));

  outAlbedoCavity = vec4(clamp(albedo, 0.0, 1.0), clamp(cavity, 0.0, 1.0));
  outReliefRough  = vec4(nTan.xy * 0.5 + 0.5, clamp(hC, 0.0, 1.0), clamp(rough, 0.0, 1.0));
}
`;
