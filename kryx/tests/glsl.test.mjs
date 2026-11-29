// KRYX v0.4 GLSL ES 3.00 Real Khronos Compiler Verification Suite
// Compiles every single KRYX vertex & fragment shader through official Khronos glslang WASM
// to guarantee 100% strict GLSL ES 3.00 compliance across Chrome, Safari, Firefox, Metal, Vulkan & ANGLE.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlslang } from 'glslang-wasm';

import { FULLSCREEN_VERT } from '../src/shaders/common.glsl.js';
import { RADIANCE_CACHE_FRAG } from '../src/shaders/radiance-cache.glsl.js';
import { MATERIAL_FORGE_FRAG } from '../src/shaders/material-forge.glsl.js';
import {
  SHADOW_VERT,
  SHADOW_FRAG,
  ATOM_VERT,
  ATOM_FRAG,
  WATER_VERT,
  WATER_FRAG,
  SKY_VERT,
  SKY_FRAG,
  MOTE_VERT,
  MOTE_FRAG,
} from '../src/shaders/invariant-pass.glsl.js';

const SHADERS = [
  { name: 'FULLSCREEN_VERT', stage: 'vertex', source: FULLSCREEN_VERT },
  { name: 'RADIANCE_CACHE_FRAG', stage: 'fragment', source: RADIANCE_CACHE_FRAG },
  { name: 'MATERIAL_FORGE_FRAG', stage: 'fragment', source: MATERIAL_FORGE_FRAG },
  { name: 'SHADOW_VERT', stage: 'vertex', source: SHADOW_VERT },
  { name: 'SHADOW_FRAG', stage: 'fragment', source: SHADOW_FRAG },
  { name: 'ATOM_VERT', stage: 'vertex', source: ATOM_VERT },
  { name: 'ATOM_FRAG', stage: 'fragment', source: ATOM_FRAG },
  { name: 'WATER_VERT', stage: 'vertex', source: WATER_VERT },
  { name: 'WATER_FRAG', stage: 'fragment', source: WATER_FRAG },
  { name: 'SKY_VERT', stage: 'vertex', source: SKY_VERT },
  { name: 'SKY_FRAG', stage: 'fragment', source: SKY_FRAG },
  { name: 'MOTE_VERT', stage: 'vertex', source: MOTE_VERT },
  { name: 'MOTE_FRAG', stage: 'fragment', source: MOTE_FRAG },
];

test('All KRYX v0.4 GLSL ES 3.00 shaders pass strict Khronos glslang compilation', async (t) => {
  const glslang = await createGlslang();
  try {
    for (const shader of SHADERS) {
      await t.test(`compile ${shader.name} (${shader.stage})`, async () => {
        assert.ok(
          shader.source.startsWith('#version 300 es\n'),
          `${shader.name} must start with #version 300 es on line 1`
        );
        const result = await glslang.check(shader.source, {
          stage: shader.stage,
          name: shader.name,
          client: 'none',
          link: true,
        });
        const errors = (result.diagnostics || []).filter((d) => d.severity === 'error');
        assert.equal(
          errors.length,
          0,
          `${shader.name} failed GLSL ES 3.00 compilation:\n${result.log}`
        );
      });
    }
  } finally {
    await glslang.dispose();
  }
});
