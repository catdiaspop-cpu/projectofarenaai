// KRYX Pass 3 — Ghost-Free Cold Convergence Accumulator
// Zero TAA smear during motion (blend = 1.0), razor-sharp Halton supersampling on camera rest,
// and seamless localized updates inside the GPU Scissor Box while the rest of the screen sleeps.

export const CONVERGE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outAccum;

uniform sampler2D uCurrentFrame;
uniform sampler2D uPrevAccum;
uniform float uBlendWeight; // 1.0 in motion/scissor, 1.0/N during static Cold Convergence

void main() {
  vec4 curr = texture(uCurrentFrame, vUv);
  if (uBlendWeight >= 0.999) {
    outAccum = vec4(curr.rgb, 1.0);
    return;
  }
  vec3 prev = texture(uPrevAccum, vUv).rgb;
  // Firefly clamp on extreme isolated specular spikes for clean fast convergence
  vec3 clampedCurr = min(curr.rgb, max(prev * 3.5 + vec3(1.2), vec3(4.5)));
  vec3 blended = mix(prev, clampedCurr, clamp(uBlendWeight, 0.02, 1.0));
  outAccum = vec4(blended, 1.0);
}
`;
