// KRYX Pass 4 — Physical Optical Bloom + Authentic AgX Cinema Tonemapper + RCAS Sharpening
// Crisp, medium-format photographic image: zero TAA smear, zero 8-bit sky banding.

export const BLOOM_PREFILTER_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outBloom;

uniform sampler2D uSource;
uniform vec2 uTexelSize;

void main() {
  // 4-tap Karis-averaged box filter prevents firefly flickering in HDR bloom
  vec3 a = texture(uSource, vUv + vec2(-0.5, -0.5) * uTexelSize).rgb;
  vec3 b = texture(uSource, vUv + vec2( 0.5, -0.5) * uTexelSize).rgb;
  vec3 c = texture(uSource, vUv + vec2(-0.5,  0.5) * uTexelSize).rgb;
  vec3 d = texture(uSource, vUv + vec2( 0.5,  0.5) * uTexelSize).rgb;

  float wa = 1.0 / (1.0 + max(a.r, max(a.g, a.b)));
  float wb = 1.0 / (1.0 + max(b.r, max(b.g, b.b)));
  float wc = 1.0 / (1.0 + max(c.r, max(c.g, c.b)));
  float wd = 1.0 / (1.0 + max(d.r, max(d.g, d.b)));

  vec3 col = (a * wa + b * wb + c * wc + d * wd) / max(wa + wb + wc + wd, 1e-4);

  // Soft-knee HDR threshold (only physically bright highlights & sun/ring glints bloom)
  float br = max(col.r, max(col.g, col.b));
  float threshold = 1.15;
  float knee = 0.65;
  float rq = clamp(br - threshold + knee, 0.0, 2.0 * knee);
  rq = (rq * rq) / (4.0 * knee + 1e-5);
  float contrib = max(rq, br - threshold) / max(br, 1e-4);
  outBloom = vec4(min(col * contrib, vec3(8.0)), 1.0);
}
`;

export const BLOOM_BLUR_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outBlur;

uniform sampler2D uSource;
uniform vec2 uTexelSize;
uniform float uSpread;

void main() {
  // Dual-filter 9-tap tent Kawase blur (ultra-smooth wide optical lens halo in 1 pass!)
  vec2 d = uTexelSize * uSpread;
  vec3 sum = texture(uSource, vUv).rgb * 4.0;
  sum += texture(uSource, vUv + vec2(-d.x, -d.y)).rgb;
  sum += texture(uSource, vUv + vec2( d.x, -d.y)).rgb;
  sum += texture(uSource, vUv + vec2(-d.x,  d.y)).rgb;
  sum += texture(uSource, vUv + vec2( d.x,  d.y)).rgb;
  sum += texture(uSource, vUv + vec2(0.0,  d.y * 1.5)).rgb * 2.0;
  sum += texture(uSource, vUv + vec2(0.0, -d.y * 1.5)).rgb * 2.0;
  sum += texture(uSource, vUv + vec2( d.x * 1.5, 0.0)).rgb * 2.0;
  sum += texture(uSource, vUv + vec2(-d.x * 1.5, 0.0)).rgb * 2.0;
  outBlur = vec4(sum / 16.0, 1.0);
}
`;

export const COMPOSITE_AGX_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outFrag;

uniform sampler2D uSceneHdr;
uniform sampler2D uBloom;
uniform vec2 uTexelSize;
uniform float uExposure;
uniform float uBloomStrength;
uniform int uVizMode;

// Authentic AgX Default Contrast Approximation (Troy Sobotka / Cinema Standard)
vec3 agxDefaultContrastApprox(vec3 x) {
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

vec3 agxTonemap(vec3 val) {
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

  val = max(val, vec3(1e-6));
  val = agx_mat * val;

  // Log2 encoding [-12.47393 .. +4.026069] EV dynamic range
  const float minEv = -12.47393;
  const float maxEv = 4.026069;
  val = clamp(log2(val), minEv, maxEv);
  val = (val - minEv) / (maxEv - minEv);

  val = agxDefaultContrastApprox(val);
  val = agx_mat_inv * val;

  // Authentic AgX output is ALREADY display-encoded (sRGB EOTF built into the sigmoid curve!).
  // Apply subtle punchy cinema look (deep clean obsidian blacks, natural saturation) without double-gamma!
  vec3 luma = vec3(dot(val, vec3(0.2126, 0.7152, 0.0722)));
  val = mix(luma, val, 1.14);
  // Subtle S-curve toe for rich photographic darks
  val = pow(clamp(val, 0.0, 1.0), vec3(1.12));
  return clamp(val, 0.0, 1.0);
}

// Lightweight Contrast-Adaptive Sharpening (RCAS) for razor-sharp photographic micro-detail
vec3 sampleSharpenedHdr(vec2 uv) {
  vec3 c = texture(uSceneHdr, uv).rgb;
  vec3 n = texture(uSceneHdr, uv + vec2(0.0,  uTexelSize.y)).rgb;
  vec3 s = texture(uSceneHdr, uv + vec2(0.0, -uTexelSize.y)).rgb;
  vec3 e = texture(uSceneHdr, uv + vec2( uTexelSize.x, 0.0)).rgb;
  vec3 w = texture(uSceneHdr, uv + vec2(-uTexelSize.x, 0.0)).rgb;

  vec3 mn = min(c, min(min(n, s), min(e, w)));
  vec3 mx = max(c, max(max(n, s), max(e, w)));
  vec3 amp = clamp(min(mn, 2.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0);
  float weight = -0.11 * sqrt(dot(amp, vec3(0.3333)));
  vec3 sharpened = (c + (n + s + e + w) * weight) / (1.0 + 4.0 * weight);
  return max(sharpened, vec3(0.0));
}

void main() {
  vec3 hdr = (uVizMode == 0) ? sampleSharpenedHdr(vUv) : texture(uSceneHdr, vUv).rgb;
  vec3 bloom = texture(uBloom, vUv).rgb;

  if (uVizMode == 0) {
    hdr += bloom * uBloomStrength;
    hdr *= uExposure;
  } else {
    // Diagnostic X-Ray modes use gentle bloom + neutral exposure so telemetry reads crisply
    hdr += bloom * (uBloomStrength * 0.45);
    hdr *= 1.05;
  }

  vec3 mapped = agxTonemap(hdr);

  // Subtle physical medium-format lens vignette (Cinema mode only)
  if (uVizMode == 0) {
    vec2 q = vUv - 0.5;
    float vig = 1.0 - dot(q, q) * 0.36;
    mapped *= clamp(vig, 0.68, 1.0);
  }

  // AgX already outputs sRGB display-referred values -> add triangular dither only (zero 8-bit banding!)
  float r1 = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  float r2 = fract(sin(dot(gl_FragCoord.xy + 19.31, vec2(39.346, 11.135))) * 24634.6345);
  vec3 finalCol = mapped + (r1 + r2 - 1.0) / 255.0;

  outFrag = vec4(clamp(finalCol, 0.0, 1.0), 1.0);
}
`;
