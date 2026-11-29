// KRYX v0.5 — High-Contrast Photographic GPU Geological Material Forge (0 PNG files!)
// Runs ONCE at startup (~22 ms) into two 512x512x6 RGBA8 TEXTURE_2D_ARRAYs with mipmaps + 16x AF.
// Combined with Dual-Scale RNM sampling in ATOM_FRAG -> ~2150x2150 equivalent surface micro-detail!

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

vec3 tileVoronoi(vec2 uv, vec2 period, float jitter) {
  vec2 p = uv * period;
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0, d2 = 8.0, id = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 cell = n + g;
      vec2 o = hash22p(cell, period) * jitter + (0.5 - 0.5 * jitter);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1; d1 = d;
        id = hash12p(cell, period);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  float f1 = sqrt(d1);
  return vec3(f1, sqrt(d2) - f1, id);
}

void evalMaterialSample(int layer, vec2 uv, out vec3 albedo, out float cavity, out float height, out float rough) {
  if (layer == 0) {
    // LAYER 0: Icelandic Columnar Volcanic Basalt — crisp Voronoi cleavage + vesicular pits + mica grit
    vec3 vLarge = tileVoronoi(uv, vec2(5.0, 4.0), 0.90);
    vec3 vMed   = tileVoronoi(uv, vec2(13.0, 11.0), 0.92);
    vec3 vPores = tileVoronoi(uv, vec2(32.0, 32.0), 0.95);
    float fbm   = tileFbm(uv, 8.0, 6);
    float micro = tileNoise(uv, vec2(96.0));
    float strata = 0.5 + 0.5 * sin((uv.y * 5.0 + fbm * 0.72) * TAU);

    float crackL = smoothstep(0.0, 0.058, vLarge.y);
    float crackM = smoothstep(0.0, 0.048, vMed.y);
    float horizCrack = smoothstep(0.0, 0.065, abs(fract(uv.y * 3.0 + fbm * 0.16) - 0.5));
    float cracks = min(crackL, mix(1.0, crackM, 0.65)) * mix(0.60, 1.0, horizCrack);
    float vesicles = smoothstep(0.10, 0.24, vPores.x);

    height = clamp(
      (0.32 + 0.28 * fbm + 0.14 * strata + 0.14 * vLarge.z + 0.12 * micro)
      * (0.20 + 0.80 * cracks) * mix(0.76, 1.0, vesicles),
      0.0, 1.0
    );
    cavity = clamp(cracks * mix(0.62, 1.0, vesicles) * (0.64 + 0.36 * fbm), 0.08, 1.0);

    vec3 deepBasalt = vec3(0.032, 0.037, 0.046);
    vec3 midSlate   = vec3(0.095, 0.102, 0.115);
    vec3 ashEdge    = vec3(0.195, 0.198, 0.205);
    vec3 ironRust   = vec3(0.155, 0.105, 0.075);

    float edgeChip = (1.0 - smoothstep(0.05, 0.16, vLarge.y)) * smoothstep(0.015, 0.05, vLarge.y);
    albedo = mix(deepBasalt, midSlate, clamp(fbm * 0.72 + vLarge.z * 0.38, 0.0, 1.0));
    albedo = mix(albedo, ironRust, smoothstep(0.62, 0.88, strata * fbm * 1.4) * 0.26);
    albedo = mix(albedo, ashEdge, edgeChip * 0.52);
    albedo *= mix(0.24, 1.0, cavity);

    float crystal = smoothstep(0.86, 0.97, micro) * cracks;
    rough = clamp(0.78 - 0.18 * fbm - 0.46 * crystal + (1.0 - cracks) * 0.22, 0.14, 0.97);
  } else if (layer == 1) {
    // LAYER 1: Megalithic Weathered Travertine Ashlar — deep mortar joints, chisel marks, porous veins
    float rows = 4.0;
    float cols = 2.0;
    float rowIdx = floor(uv.y * rows);
    float shift = mod(rowIdx, 2.0) * 0.5;
    vec2 blockUv = vec2(fract(uv.x * cols + shift), fract(uv.y * rows));
    vec2 blockId = vec2(floor(mod(uv.x * cols + shift, cols)), mod(rowIdx, rows));
    float bHash = hash12p(blockId, vec2(cols, rows));

    float chipNoise = tileFbm(uv, 20.0, 4);
    float wobble = (chipNoise - 0.5) * 0.032;
    float dx = min(blockUv.x, 1.0 - blockUv.x) + wobble * 0.65;
    float dy = min(blockUv.y, 1.0 - blockUv.y) + wobble;
    float joint = smoothstep(0.010, 0.044, min(dx * 0.78, dy));
    float bevelRim = smoothstep(0.010, 0.095, min(dx * 0.78, dy));

    float strata = tileFbm(vec2(uv.x * 1.0, uv.y * 4.0), 8.0, 5);
    float chisel = 0.5 + 0.5 * sin((uv.x * 36.0 + strata * 2.4) * TAU);
    float veins = 0.5 + 0.5 * sin((uv.y * 5.0 + strata * 1.45) * TAU);
    vec3 pitsV = tileVoronoi(vec2(uv.x * 1.5, uv.y * 3.0), vec2(28.0, 18.0), 0.94);
    float pores = smoothstep(0.13, 0.32, pitsV.x);
    float micro = tileNoise(uv, vec2(96.0));

    height = clamp(
      (0.32 + 0.36 * bevelRim + 0.16 * strata + 0.06 * chisel + 0.10 * micro)
      * mix(0.14, 1.0, joint) * mix(0.58, 1.0, pores),
      0.0, 1.0
    );
    cavity = clamp(mix(0.16, 1.0, joint) * mix(0.46, 1.0, pores) * (0.78 + 0.22 * strata), 0.12, 1.0);

    vec3 warmOchre   = vec3(0.38, 0.30, 0.22);
    vec3 ivoryStone  = vec3(0.66, 0.59, 0.49);
    vec3 agedBuff    = vec3(0.48, 0.43, 0.36);
    vec3 mortarDark  = vec3(0.11, 0.10, 0.09);

    albedo = mix(warmOchre, ivoryStone, clamp(0.28 + 0.44 * veins + 0.28 * (bHash - 0.5) + 0.18 * strata, 0.0, 1.0));
    albedo = mix(albedo, agedBuff, (1.0 - pores) * 0.62);
    albedo = mix(mortarDark, albedo, smoothstep(0.05, 0.85, joint));
    albedo *= (0.94 + 0.08 * chisel);

    rough = clamp(0.54 + 0.24 * (1.0 - veins) + 0.24 * (1.0 - pores) + 0.22 * (1.0 - joint), 0.24, 0.96);
  } else if (layer == 2) {
    // LAYER 2: Engraved Ancient Celestial Bronze / Gold — brushed grain, hammer dents & verdigris patina
    float brush = tileNoise(vec2(uv.x, uv.y), vec2(10.0, 96.0));
    float hammer = tileVoronoi(uv, vec2(14.0, 14.0), 0.88).x;
    float g1 = smoothstep(0.032, 0.072, abs(fract(uv.y * 4.0) - 0.5));
    float g2 = smoothstep(0.022, 0.058, abs(fract(uv.x * 8.0) - 0.5));
    float filigree = min(g1, mix(1.0, g2, smoothstep(0.24, 0.46, abs(fract(uv.y * 2.0) - 0.5))));

    height = clamp(0.52 + 0.26 * filigree + 0.14 * hammer + 0.08 * brush, 0.0, 1.0);
    cavity = clamp(mix(0.32, 1.0, filigree) * (0.82 + 0.18 * hammer), 0.24, 1.0);

    vec3 burnishedGold = vec3(0.98, 0.77, 0.34);
    vec3 agedBronze    = vec3(0.62, 0.40, 0.15);
    vec3 verdigris     = vec3(0.14, 0.28, 0.24);
    albedo = mix(agedBronze, burnishedGold, clamp(0.42 + 0.45 * brush + 0.22 * hammer, 0.0, 1.0));
    albedo = mix(verdigris, albedo, smoothstep(0.18, 0.86, filigree));

    rough = clamp(0.14 + 0.12 * (1.0 - brush) + 0.44 * (1.0 - filigree), 0.08, 0.68);
  } else if (layer == 3) {
    // LAYER 3: Submerged Carved Flagstone Paving & Volcanic Pebbles / Sand
    vec2 cell = fract(uv * 3.0);
    vec2 cid  = floor(uv * 3.0);
    float cRnd = hash12p(cid, vec2(3.0));
    float fbm = tileFbm(uv, 12.0, 5);
    float wobble = (fbm - 0.5) * 0.048;
    float edge = min(min(cell.x, 1.0 - cell.x), min(cell.y, 1.0 - cell.y)) + wobble;
    float slab = smoothstep(0.018, 0.068, edge);
    vec3 peb = tileVoronoi(uv, vec2(26.0), 0.92);

    height = clamp(mix(0.14 + 0.28 * (1.0 - peb.x), 0.56 + 0.28 * fbm + 0.12 * cRnd, slab), 0.0, 1.0);
    cavity = clamp(mix(0.34, 1.0, slab) * (0.74 + 0.26 * fbm), 0.22, 1.0);

    vec3 wetSand = vec3(0.09, 0.11, 0.10);
    vec3 pebbleCol = vec3(0.16, 0.17, 0.16);
    vec3 flagStone = mix(vec3(0.16, 0.18, 0.17), vec3(0.30, 0.27, 0.22), clamp(cRnd * 0.62 + fbm * 0.48, 0.0, 1.0));
    albedo = mix(mix(wetSand, pebbleCol, smoothstep(0.18, 0.52, peb.x)), flagStone, slab);
    rough = clamp(mix(0.76, 0.38, slab) + 0.16 * (1.0 - fbm), 0.22, 0.94);
  } else if (layer == 4) {
    // LAYER 4: Tectonic Stratified Volcanic Fjord Cliff — jagged ridged slate + quartz veins
    float ridged = tileRidged(uv, 6.0, 5);
    float strata = 0.5 + 0.5 * sin((uv.y * 9.0 + ridged * 1.25) * TAU);
    vec3 cracks = tileVoronoi(uv, vec2(9.0, 13.0), 0.90);
    float fissure = smoothstep(0.0, 0.065, cracks.y);
    float fine = tileNoise(uv, vec2(96.0));

    height = clamp((0.24 + 0.44 * ridged + 0.20 * strata + 0.12 * fine) * (0.28 + 0.72 * fissure), 0.0, 1.0);
    cavity = clamp(fissure * (0.48 + 0.52 * ridged), 0.16, 1.0);

    vec3 deepCliff = vec3(0.036, 0.044, 0.056);
    vec3 slateGray = vec3(0.145, 0.154, 0.168);
    vec3 warmVein  = vec3(0.24, 0.21, 0.18);
    albedo = mix(deepCliff, slateGray, clamp(ridged * 0.70 + strata * 0.38, 0.0, 1.0));
    albedo = mix(albedo, warmVein, smoothstep(0.76, 0.94, strata) * 0.36);
    albedo *= mix(0.38, 1.0, cavity);

    rough = clamp(0.86 - 0.18 * ridged + 0.14 * (1.0 - fissure), 0.46, 0.98);
  } else {
    // LAYER 5: Lush Nordic Velvet Moss & Organic Lichen — dense fibrous clumps + earthy shadows
    vec3 clumps = tileVoronoi(uv, vec2(16.0, 16.0), 0.94);
    float fibers = tileFbm(uv, 28.0, 5);
    float micro  = tileNoise(uv, vec2(96.0));

    float tuft = 1.0 - smoothstep(0.0, 0.64, clumps.x);
    height = clamp(0.18 + 0.50 * tuft + 0.22 * fibers + 0.10 * micro, 0.0, 1.0);
    cavity = clamp(0.32 + 0.68 * smoothstep(0.04, 0.26, clumps.y) * (0.68 + 0.32 * fibers), 0.20, 1.0);

    vec3 deepForest = vec3(0.028, 0.068, 0.020);
    vec3 brightMoss = vec3(0.115, 0.225, 0.048);
    vec3 goldenTip  = vec3(0.235, 0.265, 0.068);
    albedo = mix(deepForest, brightMoss, clamp(tuft * 0.72 + fibers * 0.45, 0.0, 1.0));
    albedo = mix(albedo, goldenTip, smoothstep(0.66, 0.94, tuft * fibers * 1.48) * 0.58);
    albedo *= mix(0.46, 1.0, cavity);

    rough = clamp(0.88 + 0.10 * (1.0 - tuft), 0.72, 0.98);
  }
}

void main() {
  vec3 albedo;
  float cavity, hC, rough;
  evalMaterialSample(uLayer, vUv, albedo, cavity, hC, rough);

  // High-contrast crisp Sobel tangent-space micro-normal from synthesized heightfield
  float e = 1.0 / uTexSize;
  vec3 tmpA; float tmpC, tmpR;
  float hL, hR, hD, hU;
  evalMaterialSample(uLayer, fract(vUv + vec2(-e, 0.0)), tmpA, tmpC, hL, tmpR);
  evalMaterialSample(uLayer, fract(vUv + vec2( e, 0.0)), tmpA, tmpC, hR, tmpR);
  evalMaterialSample(uLayer, fract(vUv + vec2(0.0, -e)), tmpA, tmpC, hD, tmpR);
  evalMaterialSample(uLayer, fract(vUv + vec2(0.0,  e)), tmpA, tmpC, hU, tmpR);

  float bumpStrength = (uLayer == 2) ? 3.2 : (uLayer == 5 ? 4.2 : 5.8);
  vec3 nTan = normalize(vec3((hL - hR) * bumpStrength, (hD - hU) * bumpStrength, 1.0));

  outAlbedoCavity = vec4(clamp(albedo, 0.0, 1.0), clamp(cavity, 0.0, 1.0));
  outReliefRough  = vec4(nTan.xy * 0.5 + 0.5, clamp(hC, 0.0, 1.0), clamp(rough, 0.0, 1.0));
}
`;
