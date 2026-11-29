// KRYX Engine Unit & Architectural Invariant Test Suite

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SceneDNA,
  SpatialFieldArena,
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
import { CAMERA_READER_FRAG } from '../src/shaders/camera-reader.glsl.js';
import { CONVERGE_FRAG } from '../src/shaders/converge.glsl.js';
import {
  BLOOM_PREFILTER_FRAG,
  BLOOM_BLUR_FRAG,
  COMPOSITE_AGX_FRAG,
} from '../src/shaders/post.glsl.js';

test('Math Core: mat4Invert produces exact identity & Morton 3D is collision-free', () => {
  const view = KryxMath.mat4Create();
  const proj = KryxMath.mat4Create();
  const vp = KryxMath.mat4Create();
  const inv = KryxMath.mat4Create();
  const prod = KryxMath.mat4Create();

  KryxMath.mat4LookAt(view, [4, 5, 13], [0, 2.5, 0], [0, 1, 0]);
  KryxMath.mat4Perspective(proj, 44 * KryxMath.DEG2RAD, 16 / 9, 0.08, 160);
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

test('WorldRadianceCache: 100% camera invariance (0 rebuilds across 500 moving camera frames)', () => {
  const dna = new SceneDNA();
  const cache = new WorldRadianceCache(dna);
  const cam = new CameraReader();

  // Initial full startup bake
  const firstRect = cache.consumeBakeRect();
  assert.ok(firstRect !== null);
  assert.equal(firstRect[2], RADIANCE_GRID.ATLAS_W);
  assert.equal(firstRect[3], RADIANCE_GRID.ATLAS_H);
  assert.equal(cache.isDirty, false);

  const bakesAfterInit = cache.totalRowBakes;

  // Move camera aggressively for 500 frames -> ZERO world radiance rebuilds!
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

  // Now move the sun -> progressive 4-row incremental bake (1 row = 8 Y-slices per frame)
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
    // Ensure eye does not sit inside central monolith plinth (r < 3.8, y < 0.9)
    const insidePlinth = rXZ < 3.8 && cam.position[1] < 0.9;
    assert.equal(insidePlinth, false, `Preset ${preset.id} eye sits inside central plinth`);
    assert.ok(cam.pixelConeAngle > 0 && cam.pixelConeAngle < 0.01);
  }

  // Smooth damping settles completely so Cold Sleep can engage
  const cam = new CameraReader(CAMERA_PRESETS[0]);
  cam.orbit(0.25, 0.05);
  for (let i = 0; i < 180; i++) cam.step(1 / 60, 1280, 720);
  assert.equal(cam.isMoving, false, 'Camera damping must cleanly settle to isMoving=false');

  // Exact ray-water picking in lower half of viewport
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

  // Settle camera completely
  cam.isMoving = false;
  for (let i = 0; i < 12; i++) {
    eq.step(1 / 60, cam, 1280, 720, false);
  }
  assert.equal(eq.state, ENGINE_STATES.COLD_SLEEP, 'Calm settled world must enter COLD_SLEEP');
  assert.equal(eq.scissorCoverage, 0.0, 'COLD_SLEEP must shade 0% of viewport');

  // Drop stone near central monolith plinth -> wakes engine into ACTIVE_SCISSOR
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

  // Stress cap: spawning > MAX_WAVES gracefully evicts weakest without overflowing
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

  // Localized impulse wakes only a small disc (~5% of world)
  const woken = arena.applyImpulse(0, 0, 0, 6.0, 4.0);
  assert.ok(woken > 50 && woken < 300, `Expected localized wake count, got ${woken}`);
  assert.ok(arena.sleepingRatio > 0.90, 'Over 90% of world must remain asleep');

  // Advance until equilibrium restores automatically
  for (let s = 0; s < 300; s++) arena.step(1 / 30);
  assert.equal(arena.activeCount, 0, 'All woken entities must re-enter equilibrium sleep');
});

test('Shader Uniform Contract: every uniform referenced by KryxRenderer exists in GLSL source', () => {
  const contracts = [
    {
      name: 'RADIANCE_CACHE_FRAG',
      src: RADIANCE_CACHE_FRAG,
      uniforms: ['uSun', 'uAtmo', 'uWaterRing'],
    },
    {
      name: 'CAMERA_READER_FRAG',
      src: CAMERA_READER_FRAG,
      uniforms: [
        'uRadianceIrrad', 'uRadianceDir', 'uPrevColor', 'uPrevGeom',
        'uCamPos', 'uCamForward', 'uCamRight', 'uCamUp', 'uPrevCamPos',
        'uViewProj', 'uPrevViewProj',
        'uViewport', 'uFrameParams', 'uModeParams', 'uScissorNorm',
        'uSun', 'uAtmo', 'uWaterRing',
        'uWaveCount', 'uWaveA', 'uWaveB',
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
