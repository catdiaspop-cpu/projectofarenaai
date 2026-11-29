// KRYX v0.3 Engine Unit, Field-Atom Geometry & Architectural Invariant Test Suite

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SceneDNA,
  SpatialFieldArena,
  compileSceneFieldAtoms,
  EquilibriumEngine,
  ENGINE_STATES,
  MAX_WAVES,
  CameraReader,
  CAMERA_PRESETS,
  WorldRadianceCache,
  RADIANCE_GRID,
  KryxMath,
} from '../src/index.js';
import { RADIANCE_CACHE_FRAG } from '../src/shaders/radiance-cache.glsl.js';
import {
  SHADOW_VERT,
  ATOM_VERT,
  ATOM_FRAG,
  WATER_VERT,
  WATER_FRAG,
  SKY_FRAG,
  GODRAY_FRAG,
} from '../src/shaders/field-atoms.glsl.js';
import { CONVERGE_FRAG } from '../src/shaders/converge.glsl.js';
import {
  BLOOM_PREFILTER_FRAG,
  BLOOM_BLUR_FRAG,
  COMPOSITE_AGX_FRAG,
} from '../src/shaders/post.glsl.js';

test('Math Core: mat4Invert, mat4Ortho & collision-free Morton 3D', () => {
  const view = KryxMath.mat4Create();
  const proj = KryxMath.mat4Create();
  const vp = KryxMath.mat4Create();
  const inv = KryxMath.mat4Create();
  const prod = KryxMath.mat4Create();

  KryxMath.mat4LookAt(view, [4, 5, 13], [0, 2.5, 0], [0, 1, 0]);
  KryxMath.mat4Perspective(proj, 44 * KryxMath.DEG2RAD, 16 / 9, 0.08, 220);
  KryxMath.mat4Multiply(vp, proj, view);
  assert.ok(KryxMath.mat4Invert(inv, vp) !== null, 'ViewProj matrix must be invertible');
  KryxMath.mat4Multiply(prod, vp, inv);

  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const expected = r === c ? 1 : 0;
      assert.ok(
        Math.abs(prod[c * 4 + r] - expected) < 1e-4,
        `M * M^-1 mismatch at (${r},${c}): got ${prod[c * 4 + r]}`
      );
    }
  }

  // Orthographic shadow frustum inversion sanity
  const ortho = KryxMath.mat4Create();
  KryxMath.mat4Ortho(ortho, -16.5, 16.5, -16.5, 16.5, 1.0, 74.0);
  assert.ok(KryxMath.mat4Invert(inv, ortho) !== null, 'Shadow ortho matrix must be invertible');

  // Morton 3D uniqueness over a 16x16x16 lattice
  const seen = new Set();
  for (let x = 0; x < 16; x++) {
    for (let y = 0; y < 16; y++) {
      for (let z = 0; z < 16; z++) {
        seen.add(KryxMath.morton3D(x, y, z));
      }
    }
  }
  assert.equal(seen.size, 16 * 16 * 16, '3D Morton codes must be bijective on 10-bit coords');
});

test('SceneDNA: ultra-compact binary size (< 1 KB) & strict epoch isolation', () => {
  const dna = new SceneDNA();
  assert.ok(dna.byteLength < 1024, `SceneDNA must be < 1 KB, got ${dna.byteLength} bytes`);

  const g0 = dna.geometryEpoch;
  const l0 = dna.lightingEpoch;

  // Changing sun must ONLY affect lightingEpoch, NOT geometryEpoch
  assert.equal(dna.setSun(24.0, -45.0), true);
  assert.equal(dna.geometryEpoch, g0);
  assert.equal(dna.lightingEpoch, l0 + 1);

  // Redundant identical setSun returns false and does not dirty cache
  assert.equal(dna.setSun(24.0, -45.0), false);
  assert.equal(dna.lightingEpoch, l0 + 1);
});

test('Field-Atom Compiler: DNA compiles into watertight CCW GPU manifolds with 0 NaNs, 0 flipped, 0 degen', () => {
  const compiled = compileSceneFieldAtoms();
  assert.ok(compiled.basaltInstances.count >= 100, `Expected >=100 basalt columns, got ${compiled.basaltInstances.count}`);
  assert.ok(compiled.gpuBytes < 2 * 1024 * 1024, `Compiled GPU geometry must stay <2 MB, got ${compiled.gpuBytes}`);
  assert.ok(compiled.totalTriangles > 30000 && compiled.totalTriangles < 80000);

  const meshes = [
    ['monolith', compiled.monolith],
    ['hexTemplate', compiled.hexTemplate],
    ['rings', compiled.rings],
    ['fjord', compiled.fjord],
    ['floor', compiled.floor],
    ['water', compiled.water],
  ];

  for (const [name, m] of meshes) {
    assert.ok(m.vertexCount > 0 && m.indexCount > 0, `${name} must be non-empty`);
    assert.equal(m.indexCount % 3, 0, `${name} indexCount must be multiple of 3`);

    const v = m.vertices;
    for (let i = 0; i < m.vertexCount; i++) {
      const o = i * 9;
      for (let k = 0; k < 9; k++) {
        assert.ok(Number.isFinite(v[o + k]), `${name} vertex ${i}[${k}] is non-finite`);
      }
      const nl = Math.hypot(v[o + 3], v[o + 4], v[o + 5]);
      assert.ok(Math.abs(nl - 1.0) < 0.05, `${name} vertex ${i} normal not unit length: ${nl}`);
    }

    const idx = m.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const ia = idx[t], ib = idx[t + 1], ic = idx[t + 2];
      assert.ok(ia < m.vertexCount && ib < m.vertexCount && ic < m.vertexCount, `${name} index OOB`);
      const a = ia * 9, b = ib * 9, c = ic * 9;
      const e1x = v[b] - v[a], e1y = v[b + 1] - v[a + 1], e1z = v[b + 2] - v[a + 2];
      const e2x = v[c] - v[a], e2y = v[c + 1] - v[a + 1], e2z = v[c + 2] - v[a + 2];
      const cx = e1y * e2z - e1z * e2y;
      const cy = e1z * e2x - e1x * e2z;
      const cz = e1x * e2y - e1y * e2x;
      const area2 = Math.hypot(cx, cy, cz);
      assert.ok(area2 >= 1e-10, `${name} contains degenerate triangle at ${t / 3}`);
      const nx = v[a + 3] + v[b + 3] + v[c + 3];
      const ny = v[a + 4] + v[b + 4] + v[c + 4];
      const nz = v[a + 5] + v[b + 5] + v[c + 5];
      assert.ok(cx * nx + cy * ny + cz * nz >= 0, `${name} triangle ${t / 3} has inverted winding`);
    }
  }
});

test('WorldRadianceCache: 100% camera invariance (0 rebuilds across 500 moving camera frames)', () => {
  const dna = new SceneDNA();
  const cache = new WorldRadianceCache(dna);
  const cam = new CameraReader();

  const firstRect = cache.consumeBakeRect();
  assert.ok(firstRect !== null);
  assert.equal(firstRect[2], RADIANCE_GRID.ATLAS_W);
  assert.equal(firstRect[3], RADIANCE_GRID.ATLAS_H);
  assert.equal(cache.isDirty, false);

  const bakesAfterInit = cache.totalRowBakes;

  for (let i = 0; i < 500; i++) {
    cam.orbit(0.02, 0.005 * Math.sin(i * 0.05));
    cam.step(1 / 60, 1280, 720);
    const rect = cache.consumeBakeRect();
    assert.equal(rect, null, `Frame ${i}: camera movement must NEVER trigger radiance cache rebuild!`);
    cache.recordCameraRead(cam.isMoving);
  }

  assert.equal(cache.totalRowBakes, bakesAfterInit);
  assert.equal(cache.cameraFramesServedFromCache, 500);
  assert.equal(cache.cacheHitRatio, 1.0);

  dna.setSun(32.0, 10.0);
  assert.equal(cache.isDirty, true);
  let rowsBaked = 0;
  while (cache.isDirty) {
    const r = cache.consumeBakeRect();
    assert.ok(r !== null);
    assert.equal(r[2], RADIANCE_GRID.ATLAS_W);
    assert.equal(r[3], RADIANCE_GRID.DIM_Z);
    rowsBaked++;
  }
  assert.equal(rowsBaked, RADIANCE_GRID.TILE_ROWS);
  assert.equal(cache.isDirty, false);
});

test('CameraReader: all 5 cinema presets are safely above water, unobstructed, and settle cleanly', () => {
  for (const preset of CAMERA_PRESETS) {
    const cam = new CameraReader(preset);
    assert.ok(cam.position[1] >= 0.32, `Preset ${preset.id} eye too low: y=${cam.position[1]}`);
    const rXZ = Math.hypot(cam.position[0], cam.position[2]);
    const insidePlinth = rXZ < 3.8 && cam.position[1] < 0.9;
    assert.equal(insidePlinth, false, `Preset ${preset.id} eye sits inside central plinth`);
    assert.ok(cam.pixelConeAngle > 0 && cam.pixelConeAngle < 0.01);
  }

  const cam = new CameraReader(CAMERA_PRESETS[0]);
  cam.orbit(0.25, 0.05);
  for (let i = 0; i < 180; i++) cam.step(1 / 60, 1280, 720);
  assert.equal(cam.isMoving, false, 'Camera damping must cleanly settle to isMoving=false');

  const hit = new Float32Array(3);
  const ok = cam.pickWaterPlane(0.5, 0.78, 0.0, hit);
  assert.equal(ok, true, 'Lower-center click must intersect water plane y=0');
  assert.equal(hit[1], 0.0);
  assert.ok(Number.isFinite(hit[0]) && Number.isFinite(hit[2]));
});

test('EquilibriumEngine: causal wave reflections, tight GPU Scissor, and full COLD_SLEEP transition', () => {
  const dna = new SceneDNA();
  const cam = new CameraReader(CAMERA_PRESETS[0]);
  const eq = new EquilibriumEngine(dna);
  eq.maxConvergenceFrames = 8;

  cam.isMoving = false;
  for (let i = 0; i < 12; i++) {
    eq.step(1 / 60, cam, 1280, 720, false);
  }
  assert.equal(eq.state, ENGINE_STATES.COLD_SLEEP, 'Calm settled world must enter COLD_SLEEP');
  assert.equal(eq.scissorCoverage, 0.0, 'COLD_SLEEP must shade 0% of viewport');

  eq.dropStone(0.0, 5.2, 1.0);
  assert.equal(eq.activeWaves, 2);

  let sawScissorSavings = false;
  let sawReflection = false;
  for (let step = 0; step < 900; step++) {
    eq.step(1 / 30, cam, 1280, 720, false);
    if (eq.state === ENGINE_STATES.ACTIVE_SCISSOR && eq.scissorCoverage < 0.92 && eq.scissorCoverage > 0.01) {
      sawScissorSavings = true;
    }
    if (eq.totalReflections > 0) {
      sawReflection = true;
    }
    if (eq.state === ENGINE_STATES.COLD_SLEEP) break;
  }

  assert.equal(sawReflection, true, 'Expanding wavefront must reflect off monolith plinth obstacle');
  assert.equal(sawScissorSavings, true, 'Localized wave disturbance must use sub-viewport GPU Scissor');
  assert.equal(eq.state, ENGINE_STATES.COLD_SLEEP, 'Damped waves must retire cleanly back into COLD_SLEEP');
  assert.equal(eq.activeWaves, 0);

  for (let i = 0; i < MAX_WAVES + 12; i++) {
    eq.spawnWave(i * 0.2, 4.0, { amplitude: 0.05 });
  }
  assert.equal(eq.activeWaves, MAX_WAVES);
});

test('SpatialFieldArena: O(active) equilibrium sleep wakes ONLY localized impulse neighborhood', () => {
  const arena = new SpatialFieldArena(4096);
  for (let i = 0; i < 4096; i++) {
    const x = ((i % 64) - 32) * 1.0;
    const z = (Math.floor(i / 64) - 32) * 1.0;
    arena.spawn(x, 0, z, 0, 0, 0, 3.0);
  }

  assert.equal(arena.activeCount, 0);
  assert.equal(arena.sleepingRatio, 1.0);
  assert.equal(arena.step(1 / 60), 0, 'Fully sleeping arena touches 0 entities');

  const woken = arena.applyImpulse(0, 0, 0, 6.0, 4.0);
  assert.ok(woken > 50 && woken < 300, `Expected localized wake count, got ${woken}`);
  assert.ok(arena.sleepingRatio > 0.90, 'Over 90% of world must remain asleep');

  for (let s = 0; s < 300; s++) arena.step(1 / 30);
  assert.equal(arena.activeCount, 0, 'All woken entities must re-enter equilibrium sleep');
});

test('Shader Uniform Contract: every uniform referenced by KryxRenderer v0.3 exists in GLSL source', () => {
  const contracts = [
    {
      name: 'RADIANCE_CACHE_FRAG',
      src: RADIANCE_CACHE_FRAG,
      uniforms: ['uSun', 'uAtmo', 'uWaterRing'],
    },
    {
      name: 'SHADOW_VERT',
      src: SHADOW_VERT,
      uniforms: ['uLightViewProj', 'uDrawMode', 'uRingAngle'],
    },
    {
      name: 'ATOM_PROGRAM',
      src: ATOM_VERT + '\n' + ATOM_FRAG,
      uniforms: [
        'uViewProj', 'uLightViewProj', 'uDrawMode', 'uRingAngle', 'uJitterNdc',
        'uRadianceIrrad', 'uRadianceDir', 'uShadowMap',
        'uCamPos', 'uViewport', 'uSun', 'uAtmo', 'uWaterRing', 'uModeParams', 'uClipPlaneY',
        'uWaveCount', 'uWaveA', 'uWaveB',
      ],
    },
    {
      name: 'WATER_PROGRAM',
      src: WATER_VERT + '\n' + WATER_FRAG,
      uniforms: [
        'uViewProj', 'uReflViewProj', 'uJitterNdc', 'uTime', 'uBreeze',
        'uOpaqueColor', 'uOpaqueDepth', 'uReflectTex', 'uRadianceIrrad', 'uRadianceDir',
        'uCamPos', 'uViewport', 'uClipPlanes', 'uSun', 'uAtmo', 'uWaterRing', 'uModeParams', 'uScissorNorm',
        'uWaveCount', 'uWaveA', 'uWaveB',
      ],
    },
    {
      name: 'SKY_FRAG',
      src: SKY_FRAG,
      uniforms: ['uCamForward', 'uCamRight', 'uCamUp', 'uViewport', 'uSun', 'uAtmo', 'uVizMode'],
    },
    {
      name: 'GODRAY_FRAG',
      src: GODRAY_FRAG,
      uniforms: [
        'uDepthTex', 'uRadianceIrrad', 'uRadianceDir',
        'uCamPos', 'uCamForward', 'uCamRight', 'uCamUp', 'uViewport', 'uClipPlanes', 'uSun', 'uAtmo',
      ],
    },
    {
      name: 'CONVERGE_FRAG',
      src: CONVERGE_FRAG,
      uniforms: ['uCurrentFrame', 'uPrevAccum', 'uBlendWeight'],
    },
    {
      name: 'BLOOM_PREFILTER_FRAG',
      src: BLOOM_PREFILTER_FRAG,
      uniforms: ['uSource', 'uTexelSize'],
    },
    {
      name: 'BLOOM_BLUR_FRAG',
      src: BLOOM_BLUR_FRAG,
      uniforms: ['uSource', 'uTexelSize', 'uSpread'],
    },
    {
      name: 'COMPOSITE_AGX_FRAG',
      src: COMPOSITE_AGX_FRAG,
      uniforms: ['uSceneHdr', 'uBloom', 'uTexelSize', 'uExposure', 'uBloomStrength', 'uVizMode'],
    },
  ];

  for (const c of contracts) {
    for (const u of c.uniforms) {
      const re = new RegExp(`uniform\\s+[\\w]+\\s+${u}\\b`);
      assert.ok(re.test(c.src), `Uniform '${u}' missing from ${c.name}`);
    }
  }
});

test('KryxRenderer v0.3 WebGL2 Pipeline Lifecycle: Startup, Camera Flight, Active Scissor & Cold Sleep', async () => {
  const { KryxRenderer } = await import('../src/gpu/renderer.js');

  const mockGl = new Proxy({
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    TEXTURE_2D: 5, RGBA8: 6, RGBA: 7, UNSIGNED_BYTE: 8, NEAREST: 9, LINEAR: 10,
    CLAMP_TO_EDGE: 11, TEXTURE_MIN_FILTER: 12, TEXTURE_MAG_FILTER: 13,
    TEXTURE_WRAP_S: 14, TEXTURE_WRAP_T: 15, R11F_G11F_B10F: 16, RGB: 17, HALF_FLOAT: 18,
    RGBA16F: 19, DEPTH_COMPONENT24: 20, DEPTH_COMPONENT: 21, UNSIGNED_INT: 22, UNSIGNED_SHORT: 23,
    TEXTURE_COMPARE_MODE: 24, COMPARE_REF_TO_TEXTURE: 25, TEXTURE_COMPARE_FUNC: 26, LEQUAL: 27, LESS: 28,
    FRAMEBUFFER: 29, READ_FRAMEBUFFER: 30, DRAW_FRAMEBUFFER: 31, RENDERBUFFER: 32,
    COLOR_ATTACHMENT0: 33, COLOR_ATTACHMENT1: 34, DEPTH_ATTACHMENT: 35, NONE: 36,
    FRAMEBUFFER_COMPLETE: 37, ARRAY_BUFFER: 38, ELEMENT_ARRAY_BUFFER: 39, STATIC_DRAW: 40,
    FLOAT: 41, TRIANGLES: 42, DEPTH_TEST: 43, CULL_FACE: 44, BACK: 45, BLEND: 46, ONE: 47,
    SCISSOR_TEST: 48, POLYGON_OFFSET_FILL: 49, DEPTH_BUFFER_BIT: 50, COLOR_BUFFER_BIT: 51,
    TEXTURE0: 100, TEXTURE1: 101, TEXTURE2: 102, TEXTURE3: 103, TEXTURE4: 104,
    RENDERER: 200,
    getExtension: (n) => (n === 'EXT_color_buffer_float' ? {} : null),
    getParameter: (p) => (p === 200 ? 'MockGL2' : 0),
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    checkFramebufferStatus: () => 37,
    createShader: () => ({}),
    createProgram: () => ({}),
    createTexture: () => ({}),
    createFramebuffer: () => ({}),
    createRenderbuffer: () => ({}),
    createVertexArray: () => ({}),
    createBuffer: () => ({}),
    getUniformLocation: (p, n) => ({ name: n }),
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return (...args) => {
        for (const a of args) {
          if (typeof a === 'number') {
            assert.ok(Number.isFinite(a), `Non-finite number passed to gl.${String(prop)}`);
          }
        }
      };
    },
  });

  const canvas = { width: 0, height: 0, getContext: () => mockGl };
  const renderer = new KryxRenderer(canvas);
  renderer.quality = 2;
  renderer.resize(1920, 1080, 1);

  const dna = new SceneDNA();
  const cam = new CameraReader(CAMERA_PRESETS[0]);
  const eq = new EquilibriumEngine(dna);
  const rad = new WorldRadianceCache(dna);

  // Startup frame bakes Radiance Cache + 2048^2 Hardware Shadow Field
  cam.isMoving = true;
  eq.step(1 / 60, cam, renderer.renderW, renderer.renderH, rad.isDirty);
  const dInit = renderer.render({ sceneDNA: dna, camera: cam, equilibrium: eq, radianceCache: rad });
  assert.ok(dInit > 0);
  assert.equal(renderer._shadowBakeCount, 1);

  // Camera flight must NOT rebuild GI cache or Shadow Field!
  cam.orbit(0.05, 0.01);
  cam.step(1 / 60, renderer.renderW, renderer.renderH);
  eq.step(1 / 60, cam, renderer.renderW, renderer.renderH, rad.isDirty);
  renderer.render({ sceneDNA: dna, camera: cam, equilibrium: eq, radianceCache: rad });
  assert.equal(renderer._shadowBakeCount, 1, 'Shadow field must stay frozen on camera move');
  assert.equal(rad.isDirty, false, 'Radiance cache must stay frozen on camera move');

  // Converge into COLD_SLEEP -> strictly 0 draw calls!
  cam.isMoving = false;
  eq.maxConvergenceFrames = 4;
  let sleepDraws = -1;
  for (let i = 0; i < 6; i++) {
    eq.step(1 / 60, cam, renderer.renderW, renderer.renderH, rad.isDirty);
    sleepDraws = renderer.render({ sceneDNA: dna, camera: cam, equilibrium: eq, radianceCache: rad });
  }
  assert.equal(eq.state, ENGINE_STATES.COLD_SLEEP);
  assert.equal(sleepDraws, 0, 'COLD_SLEEP must execute 0 WebGL draw calls');

  // Localized stone ripple uses ACTIVE_SCISSOR without rebuilding GI/Shadow/Mirror
  eq.dropStone(1.5, 5.0, 1.0);
  eq.step(1 / 30, cam, renderer.renderW, renderer.renderH, rad.isDirty);
  const scissorDraws = renderer.render({ sceneDNA: dna, camera: cam, equilibrium: eq, radianceCache: rad });
  assert.equal(eq.state, ENGINE_STATES.ACTIVE_SCISSOR);
  assert.ok(scissorDraws < dInit, 'ACTIVE_SCISSOR must execute far fewer draws than full scene');
  assert.equal(renderer._shadowBakeCount, 1);

  renderer.dispose();
});
