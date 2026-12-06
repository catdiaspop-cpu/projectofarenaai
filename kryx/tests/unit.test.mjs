// KRYX v0.4 Engine Unit, Procedural Library, Geometry & Zero-Flush Single-Pass Test Suite

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SceneDNA,
  SpatialFieldArena,
  MeshBuilder,
  KryxWorld,
  KryxPlayer,
  buildPlayerGeometry,
  KryxGame,
  InputManager,
  parseOBJ,
  SHADOW_MAP_SIZE,
  VERTEX_FLOATS,
  MATERIAL_IDS,
  compileSceneFieldAtoms,
  EquilibriumEngine,
  ENGINE_STATES,
  MAX_WAVES,
  CameraReader,
  CAMERA_PRESETS,
  WorldRadianceCache,
  RADIANCE_GRID,
  KryxMath,
  LruCache,
  TextureCache,
  RenderTargetPool,
  AdaptivePowerController,
  QUALITY_PRESETS,
  resolveQualityPreset,
  estimateProfileBytes,
  acquireProgram,
  releaseProgram,
  createTextureFromSource,
} from '../src/index.js';
import { RADIANCE_CACHE_FRAG } from '../src/shaders/radiance-cache.glsl.js';
import { MATERIAL_FORGE_FRAG } from '../src/shaders/material-forge.glsl.js';
import {
  SHADOW_VERT,
  ATOM_VERT,
  ATOM_FRAG,
  WATER_VERT,
  WATER_FRAG,
  SKY_FRAG,
  MOTE_VERT,
  MOTE_FRAG,
} from '../src/shaders/invariant-pass.glsl.js';

function assertManifoldValid(name, m, checkWinding = true) {
  assert.ok(m.vertexCount > 0 && m.indexCount > 0, `${name} must be non-empty`);
  assert.equal(m.indexCount % 3, 0, `${name} indexCount must be multiple of 3`);
  assert.equal(m.vertices.length, m.vertexCount * VERTEX_FLOATS, `${name} vertex buffer stride mismatch`);

  const v = m.vertices;
  for (let i = 0; i < m.vertexCount; i++) {
    const o = i * VERTEX_FLOATS;
    for (let k = 0; k < VERTEX_FLOATS; k++) {
      assert.ok(Number.isFinite(v[o + k]), `${name} vertex ${i}[${k}] is non-finite`);
    }
    const nl = Math.hypot(v[o + 3], v[o + 4], v[o + 5]);
    assert.ok(Math.abs(nl - 1.0) < 0.05, `${name} vertex ${i} normal not unit length: ${nl}`);
    // contactAO must be physically bounded [0..1]
    assert.ok(v[o + 9] >= 0.0 && v[o + 9] <= 1.001, `${name} vertex ${i} contactAO out of bounds: ${v[o + 9]}`);
  }

  const idx = m.indices;
  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t], ib = idx[t + 1], ic = idx[t + 2];
    assert.ok(ia < m.vertexCount && ib < m.vertexCount && ic < m.vertexCount, `${name} index OOB`);
    const a = ia * VERTEX_FLOATS, b = ib * VERTEX_FLOATS, c = ic * VERTEX_FLOATS;
    const e1x = v[b] - v[a], e1y = v[b + 1] - v[a + 1], e1z = v[b + 2] - v[a + 2];
    const e2x = v[c] - v[a], e2y = v[c + 1] - v[a + 1], e2z = v[c + 2] - v[a + 2];
    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    const area2 = Math.hypot(cx, cy, cz);
    assert.ok(area2 >= 1e-10, `${name} contains degenerate triangle at ${t / 3}`);
    if (checkWinding) {
      const nx = v[a + 3] + v[b + 3] + v[c + 3];
      const ny = v[a + 4] + v[b + 4] + v[c + 4];
      const nz = v[a + 5] + v[b + 5] + v[c + 5];
      assert.ok(cx * nx + cy * ny + cz * nz >= 0, `${name} triangle ${t / 3} has inverted winding`);
    }
  }
}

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

  const ortho = KryxMath.mat4Create();
  KryxMath.mat4Ortho(ortho, -16.5, 16.5, -16.5, 16.5, 1.0, 74.0);
  assert.ok(KryxMath.mat4Invert(inv, ortho) !== null, 'Shadow ortho matrix must be invertible');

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

  assert.equal(dna.setSun(24.0, -45.0), true);
  assert.equal(dna.geometryEpoch, g0);
  assert.equal(dna.lightingEpoch, l0 + 1);

  assert.equal(dna.setSun(24.0, -45.0), false);
  assert.equal(dna.lightingEpoch, l0 + 1);
});

test('Field-Atom Compiler: sculpted basalt, arch, fjords, boulders, flora & water are 100% watertight', () => {
  const compiled = compileSceneFieldAtoms();
  assert.ok(compiled.basaltInstances.count >= 100, `Expected >=100 basalt columns, got ${compiled.basaltInstances.count}`);
  assert.ok(compiled.boulderInstances.count >= 30, `Expected >=30 coastal boulders, got ${compiled.boulderInstances.count}`);
  assert.ok(compiled.floraInstances.count >= 100, `Expected >=100 moss/grass tufts, got ${compiled.floraInstances.count}`);
  assert.ok(compiled.motes.count >= 50, `Expected >=50 sanctuary motes, got ${compiled.motes.count}`);
  assert.ok(compiled.gpuBytes < 2.5 * 1024 * 1024, `Compiled GPU geometry must stay <2.5 MB, got ${compiled.gpuBytes}`);

  // Verify pre-baked neighbor Contact AO in basalt instance data (slot 7)
  let minAO = 1, maxAO = 0;
  for (let i = 0; i < compiled.basaltInstances.count; i++) {
    const ao = compiled.basaltInstances.data[i * 8 + 7];
    assert.ok(Number.isFinite(ao) && ao >= 0.30 && ao <= 1.0, `Invalid basalt neighborAO: ${ao}`);
    if (ao < minAO) minAO = ao;
    if (ao > maxAO) maxAO = ao;
  }
  assert.ok(maxAO > minAO, 'Pre-baked neighbor Contact AO must vary across exposed vs sheltered columns');

  assertManifoldValid('monolith', compiled.monolith);
  assertManifoldValid('hexTemplate', compiled.hexTemplate);
  assertManifoldValid('rings', compiled.rings);
  assertManifoldValid('fjord', compiled.fjord);
  assertManifoldValid('boulderTemplate', compiled.boulderTemplate);
  assertManifoldValid('floraTemplate', compiled.floraTemplate, false); // double-sided fern fronds
  assertManifoldValid('pineTrunkTemplate', compiled.pineTrunkTemplate);
  assertManifoldValid('pineCanopyTemplate', compiled.pineCanopyTemplate);
  assertManifoldValid('water', compiled.water);
  assert.ok(compiled.pineInstances.count >= 8, `Expected >=8 coastal Nordic pines, got ${compiled.pineInstances.count}`);
});

test('Public Library API: MeshBuilder & KryxWorld compile custom 3D worlds cleanly', () => {
  const b = new MeshBuilder();
  b.addBeveledBox(0, 1, 0, 1.0, 0.5, 1.0, 0.08, MATERIAL_IDS.TRAVERTINE);
  b.addLathe([[1.0, 0, 1, 0], [0.8, 1.5, 0.7, 0.7], [0.05, 1.8, 0, 1]], 16, MATERIAL_IDS.BRONZE_GOLD);
  b.addBoulder(0.6, 2.3, MATERIAL_IDS.BASALT, 1);
  b.addTerrain(8, 8, 4, 4, (x, z) => Math.sin(x) * 0.2 + Math.cos(z) * 0.2, MATERIAL_IDS.FJORD_CLIFF);
  const mesh = b.finish();
  assertManifoldValid('customMeshBuilder', mesh);

  const world = new KryxWorld({ includeSanctuary: false, maxEntities: 512 });
  world
    .setSun(18, -120)
    .addBox({ x: 0, y: 1, z: 0, hx: 1, hy: 1, hz: 1, material: MATERIAL_IDS.TRAVERTINE })
    .addBoulder({ x: 3, y: 0.4, z: 2, radius: 0.7, material: MATERIAL_IDS.BASALT })
    .addInstanced('pillars', mesh, [
      { x: -4, y: 0, z: 0, scale: 1.0, rotY: 0.4 },
      { x:  4, y: 0, z: 0, scale: 1.2, rotY: 1.1 },
    ]);
  world.entities.spawn(0, 1, 0, 0, 0, 0, 2.0);
  const compiled = world.compile();

  assert.equal(compiled.includeSanctuary, false);
  assert.equal(compiled.meshes.length, 2);
  assert.equal(compiled.instanced.length, 1);
  assert.equal(compiled.instanced[0].count, 2);
  assert.equal(compiled.sun.elevationDeg, 18);
  assert.ok(compiled.totalTriangles > 100);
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
  assert.equal(cam.pickWaterPlane(0.5, 0.78, 0.0, hit), true);
  assert.equal(hit[1], 0.0);
  assert.ok(Number.isFinite(hit[0]) && Number.isFinite(hit[2]));
});

test('EquilibriumEngine: causal wave reflections, tight GPU Scissor, and full COLD_SLEEP transition', () => {
  const dna = new SceneDNA();
  const cam = new CameraReader(CAMERA_PRESETS[0]);
  const eq = new EquilibriumEngine(dna);
  eq.maxConvergenceFrames = 2;

  cam.isMoving = false;
  for (let i = 0; i < 5; i++) {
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
    if (eq.totalReflections > 0) sawReflection = true;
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
  assert.equal(arena.step(1 / 60), 0);

  const woken = arena.applyImpulse(0, 0, 0, 6.0, 4.0);
  assert.ok(woken > 50 && woken < 300);
  assert.ok(arena.sleepingRatio > 0.90);

  for (let s = 0; s < 300; s++) arena.step(1 / 30);
  assert.equal(arena.activeCount, 0);
});

test('Shader Uniform Contract: every uniform referenced by KryxRenderer exists in GLSL source', () => {
  const contracts = [
    {
      name: 'RADIANCE_CACHE_FRAG',
      src: RADIANCE_CACHE_FRAG,
      uniforms: ['uSun', 'uAtmo', 'uWaterRing'],
    },
    {
      name: 'MATERIAL_FORGE_FRAG',
      src: MATERIAL_FORGE_FRAG,
      uniforms: ['uLayer', 'uTexSize'],
    },
    {
      name: 'SHADOW_VERT',
      src: SHADOW_VERT,
      uniforms: ['uLightViewProj', 'uDrawMode', 'uRingAngle', 'uTime', 'uPlayerTransform', 'uPlayerAnim'],
    },
    {
      name: 'ATOM_PROGRAM',
      src: ATOM_VERT + '\n' + ATOM_FRAG,
      uniforms: [
        'uViewProj', 'uLightViewProj', 'uDrawMode', 'uRingAngle', 'uTime',
        'uPlayerTransform', 'uPlayerAnim', 'uPlayerLight',
        'uMatAlbedo', 'uMatRelief', 'uRadianceIrrad', 'uRadianceDir', 'uShadowMap', 'uEnvCube',
        'uCamPos', 'uViewport', 'uSun', 'uAtmo', 'uWaterRing', 'uModeParams', 'uShadowInvSize',
      ],
    },
    {
      name: 'WATER_PROGRAM',
      src: WATER_VERT + '\n' + WATER_FRAG,
      uniforms: [
        'uViewProj', 'uTime', 'uBreeze', 'uLightViewProj', 'uPlayerLight',
        'uMatAlbedo', 'uMatRelief', 'uEnvCube', 'uRadianceIrrad', 'uRadianceDir', 'uShadowMap',
        'uCamPos', 'uViewport', 'uSun', 'uAtmo', 'uWaterRing', 'uModeParams',
        'uScissorNorm', 'uScissorFlag', 'uWaveCount', 'uWaveA', 'uWaveB',
      ],
    },
    {
      name: 'SKY_FRAG',
      src: SKY_FRAG,
      uniforms: [
        'uShadowMap', 'uLightViewProj', 'uCamPos',
        'uCamForward', 'uCamRight', 'uCamUp', 'uViewport', 'uSun', 'uAtmo', 'uSkyMode',
      ],
    },
    {
      name: 'MOTE_PROGRAM',
      src: MOTE_VERT + '\n' + MOTE_FRAG,
      uniforms: ['uViewProj', 'uCamRight', 'uCamUp', 'uTime', 'uRingGlow'],
    },
  ];

  for (const c of contracts) {
    for (const u of c.uniforms) {
      const re = new RegExp(`uniform\\s+[\\w]+\\s+${u}\\b`);
      assert.ok(re.test(c.src), `Uniform '${u}' missing from ${c.name}`);
    }
  }
});

test('MeshBuilder Primitives & Wavefront .OBJ Loader produce watertight valid geometry', () => {
  const b = new MeshBuilder();
  b.addSphere(0, 1.5, 0, 0.5, 14, 10, MATERIAL_IDS.BRONZE_GOLD);
  b.addCylinder(2.0, 0.5, 0, 0.25, 0.35, 1.0, 12, MATERIAL_IDS.BASALT);
  b.addCone(-2.0, 0.6, 0, 0.4, 1.2, 12, MATERIAL_IDS.TRAVERTINE);
  b.addStairs(0, 0, 3.0, 2.0, 1.0, 2.0, 5, MATERIAL_IDS.TRAVERTINE);
  b.translate(0.5, 0.0, -0.5);
  const primMesh = b.finish();
  assertManifoldValid('v05Primitives', primMesh);

  // Quad + triangle Wavefront .obj with auto-centering & grounding
  const sampleObj = `
    # Simple 1x1x1 cube exported from Blender
    v -0.5 2.0 -0.5
    v  0.5 2.0 -0.5
    v  0.5 3.0 -0.5
    v -0.5 3.0 -0.5
    v -0.5 2.0  0.5
    v  0.5 2.0  0.5
    v  0.5 3.0  0.5
    v -0.5 3.0  0.5
    f 1 4 3 2
    f 5 6 7 8
    f 1 2 6 5
    f 3 4 8 7
    f 2 3 7 6
    f 1 5 8 4
  `;
  const objMesh = parseOBJ(sampleObj, { scale: 2.0, centerBottom: true, materialId: MATERIAL_IDS.TRAVERTINE });
  assert.equal(objMesh.indexCount, 36, 'Cube OBJ must triangulate to 12 triangles (36 indices)');
  assertManifoldValid('parsedOBJ', objMesh, false);
  // Check bottom vertex was grounded cleanly to y = 0
  let minY = Infinity;
  for (let i = 0; i < objMesh.vertexCount; i++) {
    minY = Math.min(minY, objMesh.vertices[i * VERTEX_FLOATS + 1]);
  }
  assert.ok(Math.abs(minY) < 1e-4, `centerBottom must ground minY to 0, got ${minY}`);
});

test('Playable Character (KryxPlayer): watertight manifold, collision, jump, water ripples & pulse', () => {
  const playerMesh = buildPlayerGeometry();
  assertManifoldValid('playerManifold', playerMesh);

  // Verify limb partIds exist at vertex slot 10 (aMeta.z): torso=10, head=11, arms=12/13, legs=14/15, crystal=16
  const seenParts = new Set();
  for (let i = 0; i < playerMesh.vertexCount; i++) {
    seenParts.add(Math.round(playerMesh.vertices[i * VERTEX_FLOATS + 10]));
  }
  for (const id of [10, 11, 12, 13, 14, 15, 16]) {
    assert.ok(seenParts.has(id), `Player geometry missing articulated partId=${id}`);
  }

  const compiled = compileSceneFieldAtoms();
  const dna = new SceneDNA();
  const eq = new EquilibriumEngine(dna);
  const cam = new CameraReader(CAMERA_PRESETS[0]);
  cam.updateMatrices(1280, 720, true);

  let jumpedCb = false;
  let pulseCb = false;
  const player = new KryxPlayer({
    enabled: true,
    spawn: [0, 0.16, 4.55],
    onJump: () => { jumpedCb = true; },
    onPulse: () => { pulseCb = true; },
  });

  // Walk forward onto the stepping-stone causeway toward the Sanctuary Monolith (-Z)
  const startZ = player.position[2];
  for (let i = 0; i < 30; i++) {
    player.step(1 / 60, { moveX: 0, moveY: 1, sprint: true, jump: false }, cam, compiled.collider, eq);
    cam.step(1 / 60, 1280, 720);
  }
  assert.ok(player.position[2] < startZ - 0.5, `Player must move forward relative to camera yaw (startZ=${startZ}, endZ=${player.position[2]})`);
  assert.ok(Number.isFinite(player.uniformTransform[0]) && Number.isFinite(player.uniformAnim[1]));

  // Jump test with gravity & Sanctuary floor landing
  player.step(1 / 60, { moveX: 0, moveY: 0, jump: true }, cam, compiled.collider, eq);
  assert.equal(jumpedCb, true, 'Grounded player must jump cleanly');
  assert.equal(player.grounded, false);
  for (let i = 0; i < 90; i++) {
    player.step(1 / 60, { moveX: 0, moveY: 0, jump: false }, cam, compiled.collider, eq);
  }
  assert.equal(player.grounded, true, 'Player must land cleanly back on sanctuary ground');

  // Staff wave pulse emits shockwaves + boosts dynamic staff light
  player.triggerPulse(eq);
  assert.equal(pulseCb, true);
  assert.ok(eq.activeWaves > 0, 'Staff wave pulse must spawn causal water waves');
  assert.ok(player.staffLight[3] > 2.0, 'Staff pulse must boost dynamic light intensity');

  // Third-person follow camera stays safely above water & tracks character
  cam.step(1 / 60, 1280, 720);
  assert.ok(cam.position[1] >= 0.4, 'Player follow camera must stay cleanly above water');
});

test('Game SDK: InputManager, KryxGame Triggers, Collectibles & Analytical Raycaster', () => {
  const input = new InputManager();
  input.setVirtualStick(1.0, 1.0); // diagonal > length 1 -> must clamp to unit circle
  input.setVirtualButton('jump', true);
  const s1 = input.poll();
  assert.ok(Math.hypot(s1.moveX, s1.moveY) <= 1.0001, 'Virtual stick diagonal must normalize to unit length');
  assert.equal(s1.jump, true);
  const s2 = input.poll();
  assert.equal(s1, s2, 'InputManager.poll() must reuse pre-allocated state object (0 GC)');

  const player = new KryxPlayer({ enabled: true, spawn: [0, 0.16, 4.0] });
  let spawnedWaves = 0;
  let dynamicCount = 0;

  const mockEngine = {
    player,
    renderer: { setDynamicInstances: (_buf, count) => { dynamicCount = count; } },
    spawnWave: () => { spawnedWaves++; },
    audio: { playRelicPickup: () => {} },
    wake: () => {},
  };

  const game = new KryxGame(mockEngine, { autoAttach: false });
  let triggerEntered = false;
  let questFinished = false;

  game.addTrigger({ id: 'zone1', x: 0, y: 0.7, z: 4.0, radius: 1.5, onEnter: () => { triggerEntered = true; } });
  game.addCollectible({ id: 'r1', x: 0, y: 0.7, z: 4.0, points: 250 });
  game.addBoxCollider({ id: 'crate', minX: -1, minY: 0, minZ: -6, maxX: 1, maxY: 2, maxZ: -4, tag: 'prop' });
  game.events.on('quest:complete', () => { questFinished = true; });

  assert.equal(dynamicCount, 1);

  // Raycast hits the crate cleanly
  const hit = game.raycast([0, 1, 0], [0, 0, -1], 50);
  assert.ok(hit !== null && hit.id === 'crate' && Math.abs(hit.t - 4.0) < 1e-4);

  // Step picks up collectible & fires trigger
  game.step(1 / 60, input.poll(), mockEngine);
  assert.equal(triggerEntered, true);
  assert.equal(questFinished, true);
  assert.equal(game.score, 250);
  assert.equal(game.remainingCollectibles, 0);
  assert.equal(spawnedWaves, 1);
  assert.equal(dynamicCount, 0);
});

test('KryxRenderer v0.7 Adaptive Zero-Flush Lifecycle: Quality Resources, Player Draw, Dynamic Relics & Cold Sleep', async () => {
  const { KryxRenderer } = await import('../src/gpu/renderer.js');

  assert.equal(SHADOW_MAP_SIZE, 1536, 'Ultra shadow field must be 1536x1536 for razor-sharp contact shadows');
  let fboBinds = [];
  let blitCalls = 0;

  const mockGl = new Proxy({
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    TEXTURE_2D: 5, TEXTURE_2D_ARRAY: 52, TEXTURE_CUBE_MAP: 53,
    TEXTURE_CUBE_MAP_POSITIVE_X: 60,
    RGBA8: 6, RGBA: 7, UNSIGNED_BYTE: 8, NEAREST: 9, LINEAR: 10, LINEAR_MIPMAP_LINEAR: 54, MAX_TEXTURE_SIZE: 201,
    CLAMP_TO_EDGE: 11, REPEAT: 55, TEXTURE_MIN_FILTER: 12, TEXTURE_MAG_FILTER: 13,
    TEXTURE_WRAP_S: 14, TEXTURE_WRAP_T: 15, TEXTURE_WRAP_R: 56,
    RGBA16F: 19, HALF_FLOAT: 18, DEPTH_COMPONENT24: 20, DEPTH_COMPONENT: 21, UNSIGNED_INT: 22, UNSIGNED_SHORT: 23,
    TEXTURE_COMPARE_MODE: 24, COMPARE_REF_TO_TEXTURE: 25, TEXTURE_COMPARE_FUNC: 26, LEQUAL: 27, LESS: 28,
    FRAMEBUFFER: 29, RENDERBUFFER: 32,
    COLOR_ATTACHMENT0: 33, COLOR_ATTACHMENT1: 34, DEPTH_ATTACHMENT: 35, NONE: 36,
    FRAMEBUFFER_COMPLETE: 37, ARRAY_BUFFER: 38, ELEMENT_ARRAY_BUFFER: 39, STATIC_DRAW: 40, DYNAMIC_DRAW: 49,
    FLOAT: 41, TRIANGLES: 42, DEPTH_TEST: 43, CULL_FACE: 44, BACK: 45, BLEND: 46, ONE: 47,
    SCISSOR_TEST: 48, DEPTH_BUFFER_BIT: 50, COLOR_BUFFER_BIT: 51,
    TEXTURE0: 100, TEXTURE1: 101, TEXTURE2: 102, TEXTURE3: 103, TEXTURE4: 104, TEXTURE5: 105,
    RENDERER: 200,
    getExtension: (n) => (n === 'EXT_color_buffer_float' ? {} : null),
    getParameter: (p) => (p === 200 ? 'MockGL2-SinglePass-v07' : p === 201 ? 4096 : 0),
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
    bindFramebuffer: (_target, fbo) => { fboBinds.push(fbo); },
    blitFramebuffer: () => { blitCalls++; },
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
  assert.equal(renderer.materialsForged, true, 'Geological materials must be forged once at startup');
  assert.equal(renderer.shadowSize, 1024, 'Balanced must use a 1024² shadow target');
  assert.equal(renderer.materialSize, 384, 'Balanced must use 384² material arrays');
  assert.ok(renderer.vramBytes < 20 * 1024 * 1024, 'Balanced VRAM must stay below 20 MB');
  assert.equal(renderer._materialForgeCount, 1, 'Balanced materials are forged exactly once at startup');
  renderer.setQuality(2);
  assert.equal(renderer.shadowSize, SHADOW_MAP_SIZE, 'Ultra must restore the flagship 1536² shadow field');
  assert.equal(renderer.materialSize, 512, 'Ultra must restore 512² geological materials');
  assert.equal(renderer._materialForgeCount, 2, 'Ultra materials are forged once per quality profile');
  renderer.setQuality(1);
  assert.equal(renderer._materialForgeCount, 2, 'Returning to Balanced must reuse cached textures without re-forging');
  assert.equal(renderer.materialCache.entries.get(renderer._activeMaterialKey).refs, 1, 'Active material textures stay pinned exactly once');
  renderer.resize(1920, 1080, 1);

  const dna = new SceneDNA();
  const cam = new CameraReader(CAMERA_PRESETS[0]);
  const eq = new EquilibriumEngine(dna);
  const rad = new WorldRadianceCache(dna);
  const player = new KryxPlayer({ enabled: true });

  // Startup frame bakes GI + Shadow + Reflection Cubemap + Direct-to-Screen pass
  cam.isMoving = true;
  eq.step(1 / 60, cam, renderer.renderW, renderer.renderH, rad.isDirty);
  const dInit = renderer.render({ sceneDNA: dna, camera: cam, equilibrium: eq, radianceCache: rad, player });
  assert.ok(dInit > 0);
  assert.equal(renderer._shadowBakeCount, 1);
  assert.equal(renderer._envBakeCount, 1);

  // Active Camera Flight with Player & Dynamic Relics: STRICTLY 1 Direct-to-Screen pass!
  renderer.setDynamicInstances(new Float32Array([0, 1, 4, 0.7, 0, 0, 0, 1]), 1);
  fboBinds = [];
  blitCalls = 0;
  cam.orbit(0.05, 0.01);
  cam.step(1 / 60, renderer.renderW, renderer.renderH);
  eq.step(1 / 60, cam, renderer.renderW, renderer.renderH, rad.isDirty);
  const flightDraws = renderer.render({ sceneDNA: dna, camera: cam, equilibrium: eq, radianceCache: rad, player });
  assert.equal(blitCalls, 0, 'Zero-Flush Single-Pass must NEVER call blitFramebuffer!');
  assert.deepEqual(fboBinds, [null], 'Active camera flight must bind ONLY the default screen framebuffer (1 pass!)');
  assert.ok(flightDraws <= 14, `Expected <=14 draws in single pass (incl. player+relics+pines), got ${flightDraws}`);
  assert.equal(renderer._shadowBakeCount, 1, 'Shadow field must stay frozen on camera move');
  assert.equal(renderer._envBakeCount, 1, 'Reflection cubemap must stay frozen on camera move');
  assert.equal(rad.isDirty, false, 'Radiance cache must stay frozen on camera move');

  // Converge into COLD_SLEEP -> STRICTLY 0 draw calls AND 0 framebuffer touches!
  cam.isMoving = false;
  eq.maxConvergenceFrames = 2;
  let sleepDraws = -1;
  for (let i = 0; i < 5; i++) {
    fboBinds = [];
    eq.step(1 / 60, cam, renderer.renderW, renderer.renderH, rad.isDirty);
    sleepDraws = renderer.render({ sceneDNA: dna, camera: cam, equilibrium: eq, radianceCache: rad, player });
  }
  assert.equal(eq.state, ENGINE_STATES.COLD_SLEEP);
  assert.equal(sleepDraws, 0, 'COLD_SLEEP must execute 0 WebGL draw calls');
  assert.deepEqual(fboBinds, [], 'COLD_SLEEP must NOT touch any framebuffer (safe with preserveDrawingBuffer:false!)');

  // Custom KryxWorld API uploads & renders cleanly
  const customWorld = new KryxWorld({ includeSanctuary: false });
  customWorld.addBox({ x: 0, y: 1, z: 0, hx: 1, hy: 1, hz: 1 });
  renderer.loadCustomWorld(customWorld.compile());
  assert.equal(renderer.customMeshes.length, 1);
  assert.equal(renderer.shadowDirty, true);
  assert.equal(renderer.envDirty, true);

  const dynamicBeforeRebuild = renderer.dynamicInstanceCount;
  const forgeBeforeRebuild = renderer._materialForgeCount;
  renderer.rebuild();
  assert.equal(renderer.customMeshes.length, 1, 'Context rebuild must preserve custom world descriptors');
  assert.equal(renderer.dynamicInstanceCount, dynamicBeforeRebuild, 'Context rebuild must preserve dynamic instances');
  assert.equal(renderer._materialForgeCount, forgeBeforeRebuild + 1, 'Context rebuild must recreate lost GPU textures');
  assert.equal(renderer.materialCache.entries.get(renderer._activeMaterialKey).refs, 1);

  renderer.dispose();
});


test('v0.7 LruCache: byte-budgeted eviction, pinning and deterministic disposal', () => {
  const evicted = [];
  const cache = new LruCache({
    maxBytes: 10,
    maxEntries: 2,
    onEvict: (entry) => evicted.push(entry),
  });

  cache.set('a', { id: 'a' }, { bytes: 6 });
  cache.set('b', { id: 'b' }, { bytes: 4 });
  assert.equal(cache.get('a').id, 'a');
  cache.set('c', { id: 'c' }, { bytes: 4 });

  assert.equal(cache.has('b'), false, 'least-recently-used entry must be evicted');
  assert.equal(cache.has('a'), true);
  assert.equal(cache.byteLength, 10);
  assert.ok(evicted.some((e) => e.key === 'b' && e.reason === 'evict'));

  cache.acquire('pinned', () => ({ id: 'p' }), { bytes: 8 });
  assert.equal(cache.get('pinned').id, 'p');
  assert.equal(cache.entries.get('pinned').refs, 1);
  cache.release('pinned');
  cache.trim(4);
  assert.ok(cache.byteLength <= 4);
});

test('v0.7 TextureCache: async loader de-duplication, cache hits and byte accounting', async () => {
  let loads = 0;
  const cache = new TextureCache({ maxBytes: 64, maxEntries: 4 });
  const loader = async () => {
    loads++;
    await new Promise((resolve) => setTimeout(resolve, 2));
    return { width: 4, height: 4, bytes: 16 };
  };

  const [a, b] = await Promise.all([
    cache.load('stone', loader, { bytes: 16 }),
    cache.load('stone', loader, { bytes: 16 }),
  ]);
  assert.equal(a, b, 'concurrent loads must share one decoded texture');
  assert.equal(loads, 1);
  assert.equal(cache.get('stone'), a);
  assert.equal(cache.byteLength, 16);
  assert.ok(cache.getStats().hitRate > 0);
  cache.delete('stone');
  assert.equal(cache.byteLength, 0);
});

test('v0.7 AdaptivePowerController: battery, thermal, FPS caps and dynamic scale', () => {
  const power = new AdaptivePowerController({ baseFps: 60, minScale: 0.55, maxScale: 1.0 });
  assert.equal(power.targetFps, 60);
  assert.equal(power.shouldRender(1000, 0), true);
  assert.equal(power.shouldRender(1010, 1000), false);
  assert.equal(power.shouldRender(1017, 1000), true);

  power.setBattery({ level: 0.15, charging: false });
  assert.equal(power.targetFps, 30, 'low battery must cap to 30 FPS');
  assert.ok(power.scale <= 0.85, 'low battery must reduce fill-rate');

  power.setThermalState('critical');
  assert.equal(power.targetFps, 24, 'critical thermal pressure must reduce sustained work');

  power.setBattery({ level: 1.0, charging: true });
  power.setThermalState('nominal');
  assert.equal(power.targetFps, 60);

  power.setMode('saver');
  assert.equal(power.targetFps, 30);
  const before = power.scale;
  for (let i = 0; i < 30; i++) power.update({ cpuMs: 20, frameMs: 42 });
  assert.ok(power.scale < before, 'sustained over-budget frames must lower resolution');

  power.setMode('performance');
  power.setTargetFPS(45);
  assert.equal(power.targetFps, 45);
  assert.equal(power.nextDelay(1010, 1000) > 0, true);
});

test('v0.7 Quality profiles: real Eco VRAM/bandwidth savings and custom merge', () => {
  const [eco, balanced, ultra] = QUALITY_PRESETS;
  assert.ok(eco.shadowSize < balanced.shadowSize && balanced.shadowSize < ultra.shadowSize);
  assert.ok(eco.materialSize < balanced.materialSize && balanced.materialSize < ultra.materialSize);
  assert.ok(eco.environmentSize < balanced.environmentSize && balanced.environmentSize < ultra.environmentSize);
  assert.equal(eco.targetFPS, 30);
  assert.ok(estimateProfileBytes(eco, 0) < estimateProfileBytes(balanced, 0));
  assert.ok(estimateProfileBytes(balanced, 0) < estimateProfileBytes(ultra, 0));
  assert.equal(resolveQualityPreset({ id: 'eco', shadowSize: 900 }).shadowSize, 900);
  const custom = resolveQualityPreset({ id: 'mobile-custom', qualityLevel: 0, shadowSize: 900 });
  assert.equal(custom.id, 'mobile-custom');
  assert.equal(custom.qualityLevel, 0, 'unknown custom ids must fall back to the requested quality level');
  assert.equal(custom.shadowSize, 900);
  assert.equal(custom.materialSize, eco.materialSize, 'custom profiles inherit the requested level defaults');
});


test('LruCache: LRU order, pinned over-budget resources and byte accounting', () => {
  const cache = new LruCache({ maxBytes: 10, maxEntries: 2 });
  cache.set('a', { id: 'a', bytes: 6 });
  cache.set('b', { id: 'b' }, { bytes: 4 });
  assert.equal(cache.get('a').id, 'a');
  cache.set('c', { id: 'c' }, { bytes: 4 });
  assert.equal(cache.has('b'), false, 'least-recently-used entry must be evicted');
  assert.equal(cache.byteLength, 10);

  const pinned = cache.acquire('pinned', () => ({ id: 'pinned' }), { bytes: 8 });
  assert.equal(pinned.id, 'pinned');
  assert.equal(cache.entries.get('pinned').refs, 1);
  assert.equal(cache.has('a'), false, 'pinned acquisition evicts unpinned pressure');
  assert.equal(cache.has('c'), false);
  assert.equal(cache.byteLength, 8);

  cache.set('too-big-transient', { id: 'x' }, { bytes: 20 });
  assert.equal(cache.has('too-big-transient'), false, 'unpinned oversized values must not leak');
  assert.equal(cache.has('pinned'), true, 'pinned resource survives an over-budget transient');
  assert.equal(cache.byteLength, 8);

  cache.release('pinned');
  cache.trim(4);
  assert.equal(cache.size, 0, 'released resource becomes evictable');
  assert.equal(cache.byteLength, 0);
});

test('gl-utils: program cache is source-keyed and GPU texture eviction is deterministic', () => {
  let nextProgram = 1;
  const deletedPrograms = [];
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => {},
    createProgram: () => ({ id: nextProgram++ }),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    deleteProgram: (p) => deletedPrograms.push(p),
  };

  const first = acquireProgram(gl, 'vert-A', 'frag-A', 'shared-label');
  const same = acquireProgram(gl, 'vert-A', 'frag-A', 'shared-label');
  const different = acquireProgram(gl, 'vert-A', 'frag-B', 'shared-label');
  assert.equal(first, same, 'identical source must share a program');
  assert.notEqual(first, different, 'same label with different source must not alias');
  releaseProgram(gl, first);
  assert.equal(deletedPrograms.length, 0, 'shared program stays alive until final release');
  releaseProgram(gl, same);
  assert.deepEqual(deletedPrograms, [first]);
  releaseProgram(gl, different);
  assert.deepEqual(deletedPrograms, [first, different]);

  let nextTexture = 1;
  const deletedTextures = [];
  const uploads = [];
  const texGl = {
    TEXTURE_2D: 10, RGBA8: 11, RGBA: 12, UNSIGNED_BYTE: 13,
    TEXTURE_MIN_FILTER: 14, TEXTURE_MAG_FILTER: 15,
    TEXTURE_WRAP_S: 16, TEXTURE_WRAP_T: 17,
    LINEAR: 18, LINEAR_MIPMAP_LINEAR: 19, CLAMP_TO_EDGE: 20,
    UNPACK_FLIP_Y_WEBGL: 21, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 22,
    createTexture: () => ({ id: nextTexture++ }),
    deleteTexture: (t) => deletedTextures.push(t),
    bindTexture: () => {},
    texParameteri: () => {},
    pixelStorei: () => {},
    texImage2D: (...args) => uploads.push(args),
    generateMipmap: () => {},
  };
  const direct = createTextureFromSource(texGl, { width: 16, height: 8 }, { mipmaps: false });
  assert.equal(direct.width, 16);
  assert.equal(direct.height, 8);
  assert.equal(direct.bytes, 16 * 8 * 4);
  assert.equal(uploads.length, 1);

  const cache = new TextureCache({ gl: texGl, maxBytes: 1024, maxEntries: 4 });
  const a = cache.acquireTexture('stone', { width: 16, height: 8 }, { mipmaps: false });
  const b = cache.acquireTexture('stone', { width: 16, height: 8 }, { mipmaps: false });
  assert.equal(a, b, 'texture cache must return the same GPU descriptor');
  assert.equal(cache.entries.get('stone').refs, 2);
  assert.equal(nextTexture, 3, 'cache hit must not allocate a second texture');
  cache.release('stone');
  cache.release('stone');
  cache.trim(0);
  assert.equal(deletedTextures.length, 1, 'eviction deletes exactly the owned GPU texture');
  assert.equal(deletedTextures[0], a.texture);
});

test('AdaptivePowerController: 45 FPS cap keeps a 33/17/17 ms cadence on 60 Hz', () => {
  const power = new AdaptivePowerController({ baseFps: 60 });
  power.setTargetFPS(45);
  let last = 0;
  let renders = 0;
  const start = 1000;
  for (let i = 0; i < 180; i++) {
    const now = start + i * (1000 / 60);
    if (power.shouldRender(now, last)) {
      renders++;
      last = now;
    }
  }
  assert.ok(renders >= 133 && renders <= 137, `45 FPS over 3 seconds should be ~135 renders, got ${renders}`);
});

test('AdaptivePowerController: capped frame pacing still recovers resolution from CPU headroom', () => {
  const power = new AdaptivePowerController({
    baseFps: 60,
    minScale: 0.55,
    maxScale: 1.0,
    initialScale: 0.70,
  });
  for (let i = 0; i < 30 * 4; i++) {
    power.update({ cpuMs: 1.0, frameMs: 1000 / 60 });
  }
  assert.ok(power.scale > 0.70, 'idle CPU headroom must allow scale recovery even at an exact FPS cap');

  const saver = new AdaptivePowerController({ baseFps: 60, initialScale: 1.0 });
  assert.equal(saver.setMode('saver'), true);
  assert.ok(saver.scale <= 0.85, 'saver mode must immediately reduce fill-rate');
});


test('WorldRadianceCache: GPU restoration invalidates resident GI without changing scene laws', () => {
  const cache = new WorldRadianceCache(new SceneDNA());
  assert.ok(cache.consumeBakeRect() !== null);
  assert.equal(cache.isDirty, false);
  cache.invalidate();
  assert.equal(cache.isDirty, true, 'fresh GPU textures must be marked dirty');
  const rect = cache.consumeBakeRect();
  assert.deepEqual(Array.from(rect), [0, 0, RADIANCE_GRID.ATLAS_W, RADIANCE_GRID.ATLAS_H]);
  assert.equal(cache.isDirty, false);
});

test('RenderTargetPool: reuses matching targets and releases GPU resources under pressure', () => {
  let created = 0;
  const destroyed = [];
  const pool = new RenderTargetPool({
    maxBytes: 16,
    maxEntries: 2,
    createTarget: (w, h) => ({ id: ++created, width: w, height: h, bytes: 8 }),
    destroyTarget: (target) => destroyed.push(target.id),
  });
  const a = pool.acquire(64, 64, { bytes: 8 });
  const b = pool.acquire(64, 64, { bytes: 8 });
  assert.equal(a, b, 'same dimensions/format must reuse one target');
  assert.equal(created, 1);
  pool.release(64, 64);
  const c = pool.acquire(64, 64, { bytes: 8 });
  assert.equal(c, a);
  pool.release(64, 64);
  const other = pool.acquire(128, 64, { bytes: 8 });
  assert.notEqual(other, a);
  assert.equal(pool.getStats().bytes, 16);
  pool.clear();
  assert.equal(destroyed.length, 2, 'both pooled targets are destroyed deterministically');
});


test('MeshBuilder: every procedural primitive is chainable for universal SDK code', () => {
  const builder = new MeshBuilder();
  assert.equal(builder.addBeveledBox(0, 0.5, 0, 0.5, 0.5, 0.5, 0.05, 1), builder);
  assert.equal(builder.addLathe([[0.5, 0], [0.4, 1.0], [0.05, 1.2]], 12, 2), builder);
  assert.equal(builder.addBoulder(0.6, 3, 1, 1), builder);
  assert.equal(builder.addTerrain(4, 4, 2, 2, () => 0, 5), builder);
  assert.equal(builder.addSphere(0, 0.5, 0, 0.5, 0.5, 0.5, 6, 8, 2), builder);
  assert.equal(builder.addCylinder(0, 0.5, 0, 0.3, 0.4, 1.0, 8, 2), builder);
  assert.equal(builder.addCone(0, 0.5, 0, 0.4, 1.0, 8, 2), builder);
  assert.equal(builder.addStairs(0, 0, 0, 1, 1, 1, 4, 2), builder);
  assert.equal(builder.addSweptTube([[0, 0, 0], [0, 1, 0]], 0.1, 6, 3), builder);
  assert.equal(builder.addSculptedRock(0, 0.4, 0, 0.6, 0.4, 0.6, 1, 1), builder);
  assert.equal(builder.addSculptedCloak(0, 2, 0, 0.3, 0.8, 1.2, 12, 4, 6, 0.1, 6), builder);
  assert.equal(builder.addFlutedColumn(0, 0, 0, 0.4, 2, 10, 2), builder);
  assert.equal(builder.translate(0, 0, 0), builder);
  assert.equal(builder.addTri(0, 1, 2), builder);
  assert.equal(builder.addQuad(0, 1, 2, 3), builder);
  const mesh = builder.finish();
  assert.ok(mesh.vertexCount > 0 && mesh.indexCount > 0);
});


test('TextureCache: clear invalidates in-flight loads without stale repopulation', async () => {
  const cache = new TextureCache({ maxBytes: 1024, maxEntries: 4 });
  let resolveLoad;
  const pending = cache.load('slow', () => new Promise((resolve) => {
    resolveLoad = resolve;
  }), { bytes: 8 });

  assert.equal(cache.getStats().inFlight, 1);
  cache.clear('context-restore');
  await Promise.resolve();
  resolveLoad({ id: 'stale', bytes: 8 });
  const value = await pending;
  assert.equal(value.id, 'stale', 'caller still receives its loaded value');
  assert.equal(cache.has('slow'), false, 'stale async result must not repopulate a cleared epoch');
  assert.equal(cache.getStats().inFlight, 0);
});

test('TextureCache: context-restore clear skips deletion of foreign GPU handles', () => {
  const deleted = [];
  const gl = {
    TEXTURE_2D: 1, RGBA8: 2, RGBA: 3, UNSIGNED_BYTE: 4,
    TEXTURE_MIN_FILTER: 5, TEXTURE_MAG_FILTER: 6, TEXTURE_WRAP_S: 7, TEXTURE_WRAP_T: 8,
    LINEAR: 9, LINEAR_MIPMAP_LINEAR: 10, CLAMP_TO_EDGE: 11,
    UNPACK_FLIP_Y_WEBGL: 12, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 13,
    createTexture: () => ({}),
    deleteTexture: (texture) => deleted.push(texture),
    bindTexture: () => {},
    texParameteri: () => {},
    texImage2D: () => {},
    pixelStorei: () => {},
    generateMipmap: () => {},
  };
  const cache = new TextureCache({ gl, maxBytes: 1024, maxEntries: 2 });
  cache.acquireTexture('stone', { width: 8, height: 8 }, { mipmaps: false });
  cache.disposalEnabled = false;
  cache.clear('context-restore');
  assert.equal(deleted.length, 0, 'lost-context handles are owned by the browser, not deleted');

  cache.disposalEnabled = true;
  cache.acquireTexture('stone', { width: 8, height: 8 }, { mipmaps: false });
  cache.clear();
  assert.equal(deleted.length, 1, 'normal eviction still deterministically deletes live textures');
});

test('AdaptivePowerController: explicit performance and non-adaptive mode are deterministic', () => {
  const power = new AdaptivePowerController({
    mode: 'performance',
    baseFps: 60,
    minScale: 0.55,
    maxScale: 1,
    initialScale: 1,
  });
  power.setBattery({ level: 0.05, charging: false });
  power.setThermalState('critical');
  assert.equal(power.targetFps, 60, 'explicit performance mode keeps its requested FPS');
  assert.equal(power.scaleCeiling, 1, 'explicit performance mode keeps full resolution ceiling');
  assert.equal(power.isLowPower, true, 'telemetry still reports the physical constraint');

  power.setMode('auto');
  power.setThermalState('nominal');
  power.setBattery({ level: 1, charging: true });
  power.setAdaptive(false);
  const scale = power.scale;
  for (let i = 0; i < 120; i++) power.update({ cpuMs: 50, frameMs: 60 });
  assert.equal(power.scale, scale, 'disabled adaptive resolution must not mutate render scale');

  power.setBattery({ level: 0.1, charging: false });
  power.setThermalState('critical');
  assert.equal(power.targetFps, 24, 'battery/thermal policy still limits FPS with fixed resolution');
  assert.equal(power.scale, 1, 'fixed-resolution mode must not silently reduce render scale');
  assert.equal(power.scaleCeiling, 1);
});
