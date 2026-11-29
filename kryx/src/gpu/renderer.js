// KRYX v0.5 — Photoreal Zero-Flush Invariant-Field Single-Pass WebGL2 Renderer
// Architecture:
//   - Startup Invariant Synthesis (runs ONCE):
//       1. Geological Material Forge: 2 x (512x512x6 RGBA8) mipmapped + 16x AF TEXTURE_2D_ARRAYs (0 PNGs)
//       2. Persistent 3D World Radiance Cache: 64x32x64 GI + AO + Shadow Atlas (0 rebuilds on camera move)
//       3. Crisp 1536x1536 Hardware PCF Shadow Field (DEPTH24, 1.7 cm/texel, 0 ms on camera move)
//       4. Parallax-Corrected 512x512x6 HDR-codec Reflection Cubemap + Mipmaps (0 ms reflection cost)
//   - Per-Frame Execution:
//       1 SINGLE RENDER PASS DIRECTLY TO SCREEN with Native Hardware MSAA (0 intermediate FBO flushes!)
//       Dual-Scale RNM Detail + Volumetric Arch Sun-Shafts + 4 Braziers + Articulated Player + Dynamic Relics + Inline AgX!
//   - Cold Equilibrium: 0 draw calls, 0 framebuffer touches, 0% GPU/CPU when still!

import { FULLSCREEN_VERT } from '../shaders/common.glsl.js';
import { RADIANCE_CACHE_FRAG } from '../shaders/radiance-cache.glsl.js';
import { MATERIAL_FORGE_FRAG } from '../shaders/material-forge.glsl.js';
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
} from '../shaders/invariant-pass.glsl.js';
import { compileSceneFieldAtoms } from '../core/field-compiler.js';
import { buildPlayerGeometry } from '../core/player.js';
import { MeshBuilder, VERTEX_STRIDE } from '../core/mesh-builder.js';
import { MATERIAL_IDS } from '../core/arena.js';
import { ENGINE_STATES } from '../core/equilibrium.js';
import { RADIANCE_GRID } from '../core/radiance.js';
import {
  mat4Create,
  mat4LookAt,
  mat4Ortho,
  mat4Perspective,
  mat4Multiply,
} from '../core/math.js';

export const SHADOW_MAP_SIZE = 1536;
const SHADOW_SIZE = SHADOW_MAP_SIZE;
const MAT_SIZE = 512;
const MAT_LAYERS = 6;
const CUBE_SIZE = 512;
const MAX_DYNAMIC_INSTANCES = 256;

export const QUALITY_PRESETS = Object.freeze([
  {
    id: 'eco',
    name: 'Eco Cold',
    label: 'Eco Cold',
    renderScale: 0.85,
    maxDpr: 1.25,
    qualityLevel: 0,
    maxConvergence: 2,
    bakeRowsPerFrame: 4,
  },
  {
    id: 'balanced',
    name: 'Balanced',
    label: 'Balanced',
    renderScale: 1.0,
    maxDpr: 1.75,
    qualityLevel: 1,
    maxConvergence: 2,
    bakeRowsPerFrame: 4,
  },
  {
    id: 'ultra',
    name: 'Ultra Cinema',
    label: 'Ultra Cinema',
    renderScale: 1.0,
    maxDpr: 2.0,
    qualityLevel: 2,
    maxConvergence: 2,
    bakeRowsPerFrame: 8,
  },
]);

export const VIZ_MODES = Object.freeze([
  { id: 0, key: 'beauty',   short: 'Финал',  name: 'Final Beauty',           label: 'Final Beauty' },
  { id: 1, key: 'radiance', short: 'GI Кэш', name: '3D World GI Cache',      label: '3D World GI Cache' },
  { id: 2, key: 'atoms',    short: 'Атомы',  name: 'Field Atoms & Mesh',     label: 'Field Atoms & Mesh' },
  { id: 3, key: 'sleep',    short: 'Сон 0%', name: 'Equilibrium & Scissor',  label: 'Equilibrium & Scissor' },
  { id: 4, key: 'relief',   short: 'Рельеф', name: 'Micro-Relief & Hessian', label: 'Micro-Relief & Hessian' },
]);

export const XRAY_MODES = VIZ_MODES;

const CUBE_FACES = [
  { dir: [ 1,  0,  0], up: [0, -1,  0] },
  { dir: [-1,  0,  0], up: [0, -1,  0] },
  { dir: [ 0,  1,  0], up: [0,  0,  1] },
  { dir: [ 0, -1,  0], up: [0,  0, -1] },
  { dir: [ 0,  0,  1], up: [0, -1,  0] },
  { dir: [ 0,  0, -1], up: [0, -1,  0] },
];

function resolveQualityPreset(q) {
  if (typeof q === 'number' && Number.isFinite(q)) {
    return QUALITY_PRESETS[Math.max(0, Math.min(QUALITY_PRESETS.length - 1, q | 0))];
  }
  if (typeof q === 'string') {
    const found = QUALITY_PRESETS.find((p) => p.id === q);
    if (found) return found;
  }
  if (q && typeof q === 'object' && typeof q.renderScale === 'number') return q;
  return QUALITY_PRESETS[1];
}

function buildRelicCrystalTemplate() {
  const b = new MeshBuilder();
  // Faceted floating Nordic Rune Crystal (partId = 8.0 -> glowing cyan-gold crystal emission!)
  b.addCone(0,  0.22, 0, 0.145, 0.42, 6, MATERIAL_IDS.BRONZE_GOLD, { partId: 8.0, baseAO: 1.0, topAO: 1.0 });
  b.addCylinder(0, -0.16, 0, 0.002, 0.145, 0.34, 6, MATERIAL_IDS.BRONZE_GOLD, { partId: 8.0, baseAO: 1.0, topAO: 1.0 });
  // Ornate tilted bronze astrolabe halo orbiting the rune crystal!
  const ringPts = [];
  const ringR = [];
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * Math.PI * 2.0;
    ringPts.push([Math.cos(a) * 0.28, Math.sin(a) * 0.14 + 0.04, Math.sin(a) * 0.24]);
    ringR.push(0.018);
  }
  b.addSweptTube(ringPts, ringR, 6, MATERIAL_IDS.BRONZE_GOLD, { partId: 0.0, capStart: false, capEnd: false, baseAO: 0.9, topAO: 1.0 });
  return b.finish();
}

function compileShader(gl, type, source, label) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) || 'Unknown shader compile error';
    gl.deleteShader(sh);
    throw new Error(`KRYX shader compile failed (${label}):\n${info}`);
  }
  return sh;
}

function linkProgram(gl, vertSrc, fragSrc, label) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc, `${label}:vert`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc, `${label}:frag`);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) || 'Unknown link error';
    gl.deleteProgram(prog);
    throw new Error(`KRYX program link failed (${label}):\n${info}`);
  }
  return prog;
}

function getUniformLocations(gl, prog, names) {
  const out = {};
  for (let i = 0; i < names.length; i++) {
    out[names[i]] = gl.getUniformLocation(prog, names[i]);
  }
  return out;
}

export class KryxRenderer {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.qualityPreset = resolveQualityPreset(options.quality ?? 1);
    this.qualityIndex = this.qualityPreset.qualityLevel;
    this.vizMode = 0;
    this.reprojectionEnabled = true; // Controls Parallax Cubemap Water Reflection
    this.renderPassCount = 1;

    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      depth: true,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('KRYX requires WebGL2. Please enable hardware acceleration or use a modern browser.');
    }
    this.gl = gl;

    this.extColorBufferFloat = gl.getExtension('EXT_color_buffer_float');
    this.extColorBufferHalfFloat = gl.getExtension('EXT_color_buffer_half_float');
    this.extTimerQuery = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.extDebugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    this.extAniso = gl.getExtension('EXT_texture_filter_anisotropic') ||
                    gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
    this.maxAniso = this.extAniso
      ? Math.min(16, gl.getParameter(this.extAniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 4)
      : 1;

    this.gpuRendererName = this.extDebugInfo
      ? String(gl.getParameter(this.extDebugInfo.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER) || 'WebGL2 GPU');

    this.canRenderFloat16 = Boolean(this.extColorBufferFloat || this.extColorBufferHalfFloat);
    this.hdrInternalFormat = this.canRenderFloat16 ? gl.RGBA16F : gl.RGBA8;
    this.hdrType = this.canRenderFloat16 ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    this.hdrBytesPerPixel = this.canRenderFloat16 ? 8 : 4;

    this.renderW = 1;
    this.renderH = 1;
    this.vramBytes = 0;
    this.lastGpuMs = -1;
    this.shadowDirty = true;
    this.envDirty = true;
    this.materialsForged = false;
    this._shadowBakeCount = 0;
    this._envBakeCount = 0;
    this._lastRingShadowAngle = -999;
    this._lastPlayerShadowX = -999;
    this._lastPlayerShadowZ = -999;

    this._lightView = mat4Create();
    this._lightProj = mat4Create();
    this._lightViewProj = mat4Create();
    this._cubeView = mat4Create();
    this._cubeProj = mat4Create();
    this._cubeViewProj = mat4Create();
    this._lightPos = new Float32Array(3);
    this._origin = new Float32Array([0, 0, 0]);
    this._upY = new Float32Array([0, 1, 0]);
    this._cubePos = new Float32Array([0.0, 1.6, 0.0]);
    this._cubeTarget = new Float32Array(3);
    this._cubeUp = new Float32Array(3);
    this._zeroVec4 = new Float32Array(4);

    this._pendingQueries = [];
    this.customMeshes = [];
    this.customInstanced = [];
    this.includeDefaultSanctuary = true;
    this.dynamicInstanceCount = 0;

    this._initPrograms();
    this._initFullScreenVao();
    this._initFieldAtomMeshes();
    this._initRadianceCacheResources();
    this._initMaterialArrayResources();
    this._initShadowMapResources();
    this._initEnvCubemapResources();

    this._forgeGeologicalMaterials();
    this._updateVramAccounting();
  }

  _initPrograms() {
    const gl = this.gl;

    this.progBake = linkProgram(gl, FULLSCREEN_VERT, RADIANCE_CACHE_FRAG, 'radiance-bake');
    this.uBake = getUniformLocations(gl, this.progBake, ['uSun', 'uAtmo', 'uWaterRing']);

    this.progForge = linkProgram(gl, FULLSCREEN_VERT, MATERIAL_FORGE_FRAG, 'material-forge');
    this.uForge = getUniformLocations(gl, this.progForge, ['uLayer', 'uTexSize']);

    this.progShadow = linkProgram(gl, SHADOW_VERT, SHADOW_FRAG, 'shadow-field');
    this.uShadow = getUniformLocations(gl, this.progShadow, [
      'uLightViewProj', 'uDrawMode', 'uRingAngle', 'uTime', 'uPlayerTransform', 'uPlayerAnim',
    ]);

    this.progAtom = linkProgram(gl, ATOM_VERT, ATOM_FRAG, 'invariant-atom');
    this.uAtom = getUniformLocations(gl, this.progAtom, [
      'uViewProj', 'uLightViewProj', 'uDrawMode', 'uRingAngle', 'uTime',
      'uPlayerTransform', 'uPlayerAnim', 'uPlayerLight',
      'uMatAlbedo', 'uMatRelief', 'uRadianceIrrad', 'uRadianceDir', 'uShadowMap', 'uEnvCube',
      'uCamPos', 'uViewport', 'uSun', 'uAtmo', 'uWaterRing', 'uModeParams',
    ]);

    this.progWater = linkProgram(gl, WATER_VERT, WATER_FRAG, 'invariant-water');
    this.uWater = getUniformLocations(gl, this.progWater, [
      'uViewProj', 'uTime', 'uBreeze', 'uLightViewProj', 'uPlayerLight',
      'uMatAlbedo', 'uMatRelief', 'uEnvCube', 'uRadianceIrrad', 'uRadianceDir', 'uShadowMap',
      'uCamPos', 'uViewport', 'uSun', 'uAtmo', 'uWaterRing', 'uModeParams',
      'uScissorNorm', 'uScissorFlag', 'uWaveCount', 'uWaveA[0]', 'uWaveB[0]',
    ]);

    this.progSky = linkProgram(gl, SKY_VERT, SKY_FRAG, 'invariant-sky');
    this.uSky = getUniformLocations(gl, this.progSky, [
      'uShadowMap', 'uLightViewProj', 'uCamPos',
      'uCamForward', 'uCamRight', 'uCamUp', 'uViewport', 'uSun', 'uAtmo', 'uSkyMode',
    ]);

    this.progMote = linkProgram(gl, MOTE_VERT, MOTE_FRAG, 'sanctuary-motes');
    this.uMote = getUniformLocations(gl, this.progMote, [
      'uViewProj', 'uCamRight', 'uCamUp', 'uTime', 'uRingGlow',
    ]);
  }

  _initFullScreenVao() {
    this.fsVao = this.gl.createVertexArray();
  }

  _createMeshVao(mesh, instanceFloatArray = null, dynamicInstances = false) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);

    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERTEX_STRIDE, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERTEX_STRIDE, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, VERTEX_STRIDE, 32);

    let instVbo = null;
    let instanceCount = 0;
    if (dynamicInstances || (instanceFloatArray && instanceFloatArray.length > 0)) {
      instVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
      if (dynamicInstances) {
        gl.bufferData(gl.ARRAY_BUFFER, MAX_DYNAMIC_INSTANCES * 32, gl.DYNAMIC_DRAW);
      } else {
        gl.bufferData(gl.ARRAY_BUFFER, instanceFloatArray, gl.STATIC_DRAW);
        instanceCount = instanceFloatArray.length / 8;
      }
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 32, 0);
      gl.vertexAttribDivisor(4, 1);
      gl.enableVertexAttribArray(5);
      gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 32, 16);
      gl.vertexAttribDivisor(5, 1);
    }

    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);

    gl.bindVertexArray(null);
    return {
      vao,
      vbo,
      ibo,
      instVbo,
      indexCount: mesh.indexCount,
      indexType: mesh.isUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
      instanceCount,
      gpuBytes:
        mesh.vertices.byteLength +
        mesh.indices.byteLength +
        (dynamicInstances ? MAX_DYNAMIC_INSTANCES * 32 : (instanceFloatArray ? instanceFloatArray.byteLength : 0)),
    };
  }

  _createMoteVao(moteData) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const quad = new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

    const instVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
    gl.bufferData(gl.ARRAY_BUFFER, moteData.data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(2, 1);

    gl.bindVertexArray(null);
    return { vao, vbo, instVbo, count: moteData.count };
  }

  _initFieldAtomMeshes() {
    const compiled = compileSceneFieldAtoms();
    const playerMesh = buildPlayerGeometry();
    const relicMesh = buildRelicCrystalTemplate();

    this.sanctuaryCollider = compiled.collider;
    this.fieldStats = {
      ...compiled.stats,
      totalTriangles: compiled.stats.totalTriangles + Math.floor(playerMesh.indexCount / 3),
    };
    this.fieldGpuBytes =
      compiled.gpuBytes +
      playerMesh.vertices.byteLength + playerMesh.indices.byteLength +
      relicMesh.vertices.byteLength + relicMesh.indices.byteLength +
      MAX_DYNAMIC_INSTANCES * 32;

    this.meshBasalt       = this._createMeshVao(compiled.hexTemplate, compiled.basaltInstances.data);
    this.meshMonolith     = this._createMeshVao(compiled.monolith);
    this.meshRings        = this._createMeshVao(compiled.rings);
    this.meshFjord        = this._createMeshVao(compiled.fjord);
    this.meshBoulders     = this._createMeshVao(compiled.boulderTemplate, compiled.boulderInstances.data);
    this.meshFlora        = this._createMeshVao(compiled.floraTemplate, compiled.floraInstances.data);
    this.meshPineTrunks   = this._createMeshVao(compiled.pineTrunkTemplate, compiled.pineInstances.data);
    this.meshPineCanopies = this._createMeshVao(compiled.pineCanopyTemplate, compiled.pineInstances.data);
    this.meshWater        = this._createMeshVao(compiled.water);
    this.meshMotes        = this._createMoteVao(compiled.motes);
    this.meshPlayer       = this._createMeshVao(playerMesh);
    this.meshDynamic      = this._createMeshVao(relicMesh, null, true);
  }

  /**
   * Public Game SDK API: Update dynamic game instances (collectibles, props, physics cubes)
   * with zero GPU buffer reallocation (8 floats/instance: [tx, ty, tz, scale, rotY, tiltX, tiltZ, ao]).
   */
  setDynamicInstances(float32Data, count) {
    const clamped = Math.max(0, Math.min(MAX_DYNAMIC_INSTANCES, count | 0));
    this.dynamicInstanceCount = clamped;
    if (clamped > 0 && float32Data) {
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.meshDynamic.instVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, float32Data.subarray(0, clamped * 8));
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
  }

  loadCustomWorld(worldDescriptor) {
    this._disposeCustomWorld();
    if (!worldDescriptor) {
      this.includeDefaultSanctuary = true;
      this.shadowDirty = true;
      this.envDirty = true;
      this._updateVramAccounting();
      return;
    }

    this.includeDefaultSanctuary = worldDescriptor.includeSanctuary !== false;
    const meshes = worldDescriptor.meshes || [];
    for (let i = 0; i < meshes.length; i++) {
      this.customMeshes.push(this._createMeshVao(meshes[i].mesh));
    }
    const instGroups = worldDescriptor.instanced || [];
    for (let i = 0; i < instGroups.length; i++) {
      this.customInstanced.push(this._createMeshVao(instGroups[i].mesh, instGroups[i].instances));
    }
    this.shadowDirty = true;
    this.envDirty = true;
    this._updateVramAccounting();
  }

  _disposeCustomWorld() {
    const gl = this.gl;
    const free = (m) => {
      if (!m) return;
      gl.deleteVertexArray(m.vao);
      gl.deleteBuffer(m.vbo);
      gl.deleteBuffer(m.ibo);
      if (m.instVbo) gl.deleteBuffer(m.instVbo);
    };
    this.customMeshes.forEach(free);
    this.customInstanced.forEach(free);
    this.customMeshes = [];
    this.customInstanced = [];
  }

  _createTex2D(w, h, internalFormat, format, type, filter = this.gl.LINEAR) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, null);
    return tex;
  }

  _initRadianceCacheResources() {
    const gl = this.gl;
    const w = 512, h = 256;
    this.radianceIrradTex = this._createTex2D(w, h, this.hdrInternalFormat, gl.RGBA, this.hdrType);
    this.radianceDirTex = this._createTex2D(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE);
    this.radianceFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.radianceFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.radianceIrradTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.radianceDirTex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  _initMaterialArrayResources() {
    const gl = this.gl;
    const createMatArray = () => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, MAT_SIZE, MAT_SIZE, MAT_LAYERS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
      if (this.extAniso) {
        gl.texParameterf(gl.TEXTURE_2D_ARRAY, this.extAniso.TEXTURE_MAX_ANISOTROPY_EXT, this.maxAniso);
      }
      return tex;
    };
    this.matAlbedoArray = createMatArray();
    this.matReliefArray = createMatArray();
    this.matForgeFbo = gl.createFramebuffer();
  }

  _forgeGeologicalMaterials() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.matForgeFbo);
    gl.viewport(0, 0, MAT_SIZE, MAT_SIZE);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(this.progForge);
    gl.bindVertexArray(this.fsVao);
    gl.uniform1f(this.uForge.uTexSize, MAT_SIZE);

    for (let layer = 0; layer < MAT_LAYERS; layer++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.matAlbedoArray, 0, layer);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, this.matReliefArray, 0, layer);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.uniform1i(this.uForge.uLayer, layer);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.matAlbedoArray);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.matReliefArray);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    this.materialsForged = true;
  }

  _initShadowMapResources() {
    const gl = this.gl;
    this.shadowTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);

    this.shadowFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  _initEnvCubemapResources() {
    const gl = this.gl;
    this.envCube = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.envCube);
    for (let f = 0; f < 6; f++) {
      gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA8, CUBE_SIZE, CUBE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);

    this.dummyCube = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.dummyCube);
    const px = new Uint8Array([32, 42, 64, 255]);
    for (let f = 0; f < 6; f++) {
      gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    }
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);

    this.envCubeDepth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.envCubeDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, CUBE_SIZE, CUBE_SIZE);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    this.envCubeFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.envCubeFbo);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.envCubeDepth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  _updateVramAccounting() {
    const customBytes =
      this.customMeshes.reduce((s, m) => s + m.gpuBytes, 0) +
      this.customInstanced.reduce((s, m) => s + m.gpuBytes, 0);
    const radianceBytes = 512 * 256 * (this.hdrBytesPerPixel + 4);
    const matArrayBytes = Math.round(MAT_SIZE * MAT_SIZE * MAT_LAYERS * 4 * 2 * 1.333);
    const shadowBytes = SHADOW_SIZE * SHADOW_SIZE * 4;
    const envCubeBytes = Math.round(CUBE_SIZE * CUBE_SIZE * 6 * 4 * 1.333) + CUBE_SIZE * CUBE_SIZE * 4;
    this.vramBytes =
      radianceBytes + matArrayBytes + shadowBytes + envCubeBytes + this.fieldGpuBytes + customBytes;
  }

  get quality() { return this.qualityIndex; }
  set quality(v) {
    const next = resolveQualityPreset(v);
    this.qualityPreset = next;
    this.qualityIndex = next.qualityLevel;
  }

  setQuality(presetOrIndex) {
    const next = resolveQualityPreset(presetOrIndex);
    if (next.id === this.qualityPreset.id) return false;
    this.qualityPreset = next;
    this.qualityIndex = next.qualityLevel;
    return true;
  }

  setVizMode(mode) {
    const m = Math.max(0, Math.min(VIZ_MODES.length - 1, mode | 0));
    if (this.vizMode === m) return false;
    this.vizMode = m;
    return true;
  }

  markEnvironmentDirty() {
    this.shadowDirty = true;
    this.envDirty = true;
  }

  resize(cssWidth, cssHeight, dpr = 1) {
    const clampedDpr = Math.min(Math.max(dpr, 1), this.qualityPreset.maxDpr);
    const scale = this.qualityPreset.renderScale;
    const targetW = Math.max(240, Math.floor(cssWidth * clampedDpr * scale));
    const targetH = Math.max(180, Math.floor(cssHeight * clampedDpr * scale));
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.renderW = targetW;
      this.renderH = targetH;
      return true;
    }
    this.renderW = targetW;
    this.renderH = targetH;
    return false;
  }

  _updateLightMatrix(sceneDNA) {
    const law = sceneDNA.lawBuffer;
    const sx = law[0], sy = Math.max(law[1], 0.14), sz = law[2];
    const inv = 28.0 / (Math.hypot(sx, sy, sz) || 1.0);
    const d = this._lightPos;
    d[0] = sx * inv; d[1] = sy * inv; d[2] = sz * inv;
    mat4LookAt(this._lightView, d, this._origin, this._upY);
    mat4Ortho(this._lightProj, -13.5, 13.5, -13.5, 13.5, 4.0, 58.0);
    mat4Multiply(this._lightViewProj, this._lightProj, this._lightView);
  }

  _drawSolidGeometry(progLocs, ringAngle, time, player, drawFjord = true, drawFlora = true, drawPlayer = true) {
    const gl = this.gl;
    let draws = 0;

    // Upload articulated player uniforms once per solid draw group
    if (player && player.visible && drawPlayer) {
      gl.uniform4fv(progLocs.uPlayerTransform, player.uniformTransform);
      gl.uniform4fv(progLocs.uPlayerAnim, player.uniformAnim);
      gl.uniform1i(progLocs.uDrawMode, 5);
      gl.bindVertexArray(this.meshPlayer.vao);
      gl.drawElements(gl.TRIANGLES, this.meshPlayer.indexCount, this.meshPlayer.indexType, 0);
      draws++;
    }

    if (this.includeDefaultSanctuary) {
      gl.uniform1f(progLocs.uTime, time);

      gl.uniform1i(progLocs.uDrawMode, 0);
      gl.bindVertexArray(this.meshMonolith.vao);
      gl.drawElements(gl.TRIANGLES, this.meshMonolith.indexCount, this.meshMonolith.indexType, 0);
      draws++;

      gl.uniform1i(progLocs.uDrawMode, 2);
      gl.uniform1f(progLocs.uRingAngle, ringAngle);
      gl.bindVertexArray(this.meshRings.vao);
      gl.drawElements(gl.TRIANGLES, this.meshRings.indexCount, this.meshRings.indexType, 0);
      draws++;

      gl.uniform1i(progLocs.uDrawMode, 1);
      gl.bindVertexArray(this.meshBasalt.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, this.meshBasalt.indexCount, this.meshBasalt.indexType, 0, this.meshBasalt.instanceCount);
      draws++;

      if (this.meshBoulders.instanceCount > 0) {
        gl.uniform1i(progLocs.uDrawMode, 3);
        gl.bindVertexArray(this.meshBoulders.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, this.meshBoulders.indexCount, this.meshBoulders.indexType, 0, this.meshBoulders.instanceCount);
        draws++;
      }

      if (this.meshPineTrunks.instanceCount > 0) {
        gl.uniform1i(progLocs.uDrawMode, 3);
        gl.bindVertexArray(this.meshPineTrunks.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, this.meshPineTrunks.indexCount, this.meshPineTrunks.indexType, 0, this.meshPineTrunks.instanceCount);
        draws++;
        gl.bindVertexArray(this.meshPineCanopies.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, this.meshPineCanopies.indexCount, this.meshPineCanopies.indexType, 0, this.meshPineCanopies.instanceCount);
        draws++;
      }

      if (drawFlora && this.meshFlora.instanceCount > 0) {
        gl.uniform1i(progLocs.uDrawMode, 4);
        gl.bindVertexArray(this.meshFlora.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, this.meshFlora.indexCount, this.meshFlora.indexType, 0, this.meshFlora.instanceCount);
        draws++;
      }

      if (drawFjord) {
        gl.uniform1i(progLocs.uDrawMode, 0);
        gl.bindVertexArray(this.meshFjord.vao);
        gl.drawElements(gl.TRIANGLES, this.meshFjord.indexCount, this.meshFjord.indexType, 0);
        draws++;
      }
    }

    // Dynamic Game SDK instances (collectible crystals / runtime props!)
    if (this.dynamicInstanceCount > 0) {
      gl.uniform1i(progLocs.uDrawMode, 3);
      gl.bindVertexArray(this.meshDynamic.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, this.meshDynamic.indexCount, this.meshDynamic.indexType, 0, this.dynamicInstanceCount);
      draws++;
    }

    // Custom User KryxWorld Meshes & Instanced Batches
    if (this.customMeshes.length > 0) {
      gl.uniform1i(progLocs.uDrawMode, 0);
      for (let i = 0; i < this.customMeshes.length; i++) {
        const cm = this.customMeshes[i];
        gl.bindVertexArray(cm.vao);
        gl.drawElements(gl.TRIANGLES, cm.indexCount, cm.indexType, 0);
        draws++;
      }
    }
    if (this.customInstanced.length > 0) {
      gl.uniform1i(progLocs.uDrawMode, 3);
      for (let i = 0; i < this.customInstanced.length; i++) {
        const ci = this.customInstanced[i];
        if (ci.instanceCount <= 0) continue;
        gl.bindVertexArray(ci.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, ci.indexCount, ci.indexType, 0, ci.instanceCount);
        draws++;
      }
    }

    return draws;
  }

  _bakeShadowField(sceneDNA, time, player) {
    const gl = this.gl;
    this._updateLightMatrix(sceneDNA);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    gl.useProgram(this.progShadow);
    gl.uniformMatrix4fv(this.uShadow.uLightViewProj, false, this._lightViewProj);

    const draws = this._drawSolidGeometry(this.uShadow, sceneDNA.lawBuffer[11], time, player, false, false, true);
    this.shadowDirty = false;
    this._shadowBakeCount++;
    this._lastRingShadowAngle = sceneDNA.lawBuffer[11];
    if (player && player.visible) {
      this._lastPlayerShadowX = player.position[0];
      this._lastPlayerShadowZ = player.position[2];
    }
    return draws;
  }

  _bindSharedAtomUniforms(sceneDNA, viewProj, camPos, vw, vh, fovRad, vizMode, tonemapFlag, time, envCubeTex, playerLight) {
    const gl = this.gl;
    const law = sceneDNA.lawBuffer;
    const tanHalfFov = Math.tan(fovRad * 0.5);
    const pixelCone = (2.0 * tanHalfFov) / Math.max(1, vh);

    gl.useProgram(this.progAtom);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.matAlbedoArray);
    gl.uniform1i(this.uAtom.uMatAlbedo, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.matReliefArray);
    gl.uniform1i(this.uAtom.uMatRelief, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.radianceIrradTex);
    gl.uniform1i(this.uAtom.uRadianceIrrad, 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.radianceDirTex);
    gl.uniform1i(this.uAtom.uRadianceDir, 3);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.uniform1i(this.uAtom.uShadowMap, 4);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_CUBE_MAP, envCubeTex);
    gl.uniform1i(this.uAtom.uEnvCube, 5);

    gl.uniformMatrix4fv(this.uAtom.uViewProj, false, viewProj);
    gl.uniformMatrix4fv(this.uAtom.uLightViewProj, false, this._lightViewProj);
    gl.uniform3f(this.uAtom.uCamPos, camPos[0], camPos[1], camPos[2]);
    gl.uniform4f(this.uAtom.uViewport, vw, vh, tanHalfFov, pixelCone);
    gl.uniform4f(this.uAtom.uSun, law[0], law[1], law[2], law[3]);
    gl.uniform4f(this.uAtom.uAtmo, law[4], law[5], law[6], law[7]);
    gl.uniform4f(this.uAtom.uWaterRing, law[8], law[9], law[10], law[11]);
    gl.uniform4f(this.uAtom.uModeParams, vizMode, tonemapFlag, this.qualityPreset.qualityLevel, time);
    gl.uniform4fv(this.uAtom.uPlayerLight, playerLight || this._zeroVec4);
  }

  _bakeEnvCubemap(sceneDNA, time) {
    const gl = this.gl;
    const law = sceneDNA.lawBuffer;
    let draws = 0;

    mat4Perspective(this._cubeProj, Math.PI * 0.5, 1.0, 0.25, 220.0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.envCubeFbo);
    gl.viewport(0, 0, CUBE_SIZE, CUBE_SIZE);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);

    for (let f = 0; f < 6; f++) {
      const face = CUBE_FACES[f];
      this._cubeTarget[0] = this._cubePos[0] + face.dir[0];
      this._cubeTarget[1] = this._cubePos[1] + face.dir[1];
      this._cubeTarget[2] = this._cubePos[2] + face.dir[2];
      this._cubeUp[0] = face.up[0];
      this._cubeUp[1] = face.up[1];
      this._cubeUp[2] = face.up[2];

      mat4LookAt(this._cubeView, this._cubePos, this._cubeTarget, this._cubeUp);
      mat4Multiply(this._cubeViewProj, this._cubeProj, this._cubeView);

      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, this.envCube, 0);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      this._bindSharedAtomUniforms(
        sceneDNA, this._cubeViewProj, this._cubePos,
        CUBE_SIZE, CUBE_SIZE, Math.PI * 0.5, 0, 0.0, time, this.dummyCube, this._zeroVec4
      );
      draws += this._drawSolidGeometry(this.uAtom, law[11], time, null, true, false, false);

      const vm = this._cubeView;
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(this.progSky);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
      gl.uniform1i(this.uSky.uShadowMap, 0);
      gl.uniformMatrix4fv(this.uSky.uLightViewProj, false, this._lightViewProj);
      gl.uniform3f(this.uSky.uCamPos, this._cubePos[0], this._cubePos[1], this._cubePos[2]);
      gl.uniform3f(this.uSky.uCamRight, vm[0], vm[4], vm[8]);
      gl.uniform3f(this.uSky.uCamUp, vm[1], vm[5], vm[9]);
      gl.uniform3f(this.uSky.uCamForward, -vm[2], -vm[6], -vm[10]);
      gl.uniform4f(this.uSky.uViewport, CUBE_SIZE, CUBE_SIZE, 1.0, 1.0);
      gl.uniform4f(this.uSky.uSun, law[0], law[1], law[2], law[3]);
      gl.uniform4f(this.uSky.uAtmo, law[4], law[5], law[6], law[7]);
      gl.uniform3f(this.uSky.uSkyMode, 0.0, 0.0, 0.0);
      gl.bindVertexArray(this.fsVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.CULL_FACE);
      draws++;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.envCube);
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
    this.envDirty = false;
    this._envBakeCount++;
    return draws;
  }

  _pollGpuTimer() {
    if (!this.extTimerQuery || this._pendingQueries.length === 0) return;
    const gl = this.gl;
    const disjoint = gl.getParameter(this.extTimerQuery.GPU_DISJOINT_EXT);
    while (this._pendingQueries.length > 0) {
      const q = this._pendingQueries[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      this._pendingQueries.shift();
      if (!disjoint) {
        this.lastGpuMs = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      }
      gl.deleteQuery(q);
    }
  }

  /**
   * Execute 1 Zero-Flush Direct-to-Screen Hardware-MSAA Render Pass (or 0 draws in COLD_SLEEP!).
   */
  render({ sceneDNA, camera, equilibrium, radianceCache, player = null }) {
    const gl = this.gl;
    this._pollGpuTimer();

    const state = equilibrium.state;
    const needsRadianceBake = radianceCache.isDirty;

    // TRUE COLD EQUILIBRIUM: 0 draw calls, 0 framebuffer touches, 0% GPU!
    if (state === ENGINE_STATES.COLD_SLEEP && !needsRadianceBake && !this.shadowDirty && !this.envDirty) {
      this.lastGpuMs = 0.0;
      return 0;
    }

    let timerQuery = null;
    if (this.extTimerQuery && this._pendingQueries.length < 3) {
      timerQuery = gl.createQuery();
      gl.beginQuery(this.extTimerQuery.TIME_ELAPSED_EXT, timerQuery);
    }

    let drawCalls = 0;
    const law = sceneDNA.lawBuffer;
    const time = equilibrium.time;
    const playerLight = (player && player.visible) ? player.staffLight : this._zeroVec4;

    // 1. Incremental Persistent 3D World Radiance Cache Bake (0 ms on camera move!)
    const bakeRect = radianceCache.consumeBakeRect();
    if (bakeRect) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.radianceFbo);
      gl.viewport(0, 0, RADIANCE_GRID.ATLAS_W, RADIANCE_GRID.ATLAS_H);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(bakeRect[0], bakeRect[1], bakeRect[2], bakeRect[3]);

      gl.useProgram(this.progBake);
      gl.uniform4f(this.uBake.uSun, law[0], law[1], law[2], law[3]);
      gl.uniform4f(this.uBake.uAtmo, law[4], law[5], law[6], law[7]);
      gl.uniform4f(this.uBake.uWaterRing, law[8], law[9], law[10], law[11]);

      gl.bindVertexArray(this.fsVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.SCISSOR_TEST);
      drawCalls++;

      if (!radianceCache.isDirty) {
        this.shadowDirty = true;
        this.envDirty = true;
      }
    } else {
      radianceCache.recordCameraRead(camera.isMoving);
    }

    // 2. Frozen Hardware Shadow Field (updates ONLY on sun change, ring rotation, or player move!)
    const ringMoved = Math.abs(law[11] - this._lastRingShadowAngle) > 0.06;
    const playerMoved = Boolean(
      player && player.visible &&
      (Math.abs(player.position[0] - this._lastPlayerShadowX) > 0.08 ||
       Math.abs(player.position[2] - this._lastPlayerShadowZ) > 0.08)
    );
    if (this.shadowDirty || ((ringMoved || playerMoved) && state !== ENGINE_STATES.COLD_SLEEP)) {
      drawCalls += this._bakeShadowField(sceneDNA, time, player);
    }

    // 3. Startup / Sun-Change Parallax-Corrected Reflection Cubemap (0 ms during gameplay & camera flight!)
    if (this.envDirty && !radianceCache.isDirty) {
      drawCalls += this._bakeEnvCubemap(sceneDNA, time);
    }

    // =========================================================================
    // 4. SINGLE ZERO-FLUSH DIRECT-TO-SCREEN HARDWARE-MSAA RENDER PASS!!
    // =========================================================================
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.renderW, this.renderH);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);

    gl.clearColor(0.02, 0.03, 0.05, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 4a. Solid World + Playable Articulated Character + Dynamic Game Relics
    const fovRad = (camera.fovDeg * Math.PI) / 180.0;
    this._bindSharedAtomUniforms(
      sceneDNA, camera.viewProj, camera.position,
      this.renderW, this.renderH, fovRad, this.vizMode, 1.0, time, this.envCube, playerLight
    );
    drawCalls += this._drawSolidGeometry(this.uAtom, law[11], time, player, true, true, true);

    // 4b. Single-Pass Analytical Causal Water (5-Octave Glitter + Chromatic Hessian Caustics + Cubemap!)
    if (this.includeDefaultSanctuary) {
      gl.useProgram(this.progWater);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.matAlbedoArray);
      gl.uniform1i(this.uWater.uMatAlbedo, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.matReliefArray);
      gl.uniform1i(this.uWater.uMatRelief, 1);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.envCube);
      gl.uniform1i(this.uWater.uEnvCube, 2);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.radianceIrradTex);
      gl.uniform1i(this.uWater.uRadianceIrrad, 3);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.radianceDirTex);
      gl.uniform1i(this.uWater.uRadianceDir, 4);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
      gl.uniform1i(this.uWater.uShadowMap, 5);

      const tanHalfFov = Math.tan(fovRad * 0.5);
      const pixelCone = (2.0 * tanHalfFov) / Math.max(1, this.renderH);
      gl.uniformMatrix4fv(this.uWater.uViewProj, false, camera.viewProj);
      gl.uniformMatrix4fv(this.uWater.uLightViewProj, false, this._lightViewProj);
      gl.uniform1f(this.uWater.uTime, time);
      gl.uniform1f(this.uWater.uBreeze, law[9]);
      gl.uniform3f(this.uWater.uCamPos, camera.position[0], camera.position[1], camera.position[2]);
      gl.uniform4f(this.uWater.uViewport, this.renderW, this.renderH, tanHalfFov, pixelCone);
      gl.uniform4f(this.uWater.uSun, law[0], law[1], law[2], law[3]);
      gl.uniform4f(this.uWater.uAtmo, law[4], law[5], law[6], law[7]);
      gl.uniform4f(this.uWater.uWaterRing, law[8], law[9], law[10], law[11]);
      gl.uniform4f(
        this.uWater.uModeParams,
        this.vizMode,
        (this.reprojectionEnabled && !this.envDirty) ? 1.0 : 0.0,
        this.qualityPreset.qualityLevel,
        time
      );
      gl.uniform4fv(this.uWater.uPlayerLight, playerLight);

      const sc = equilibrium.scissor;
      gl.uniform4f(
        this.uWater.uScissorNorm,
        sc[0] / Math.max(1, this.renderW),
        sc[1] / Math.max(1, this.renderH),
        (sc[0] + sc[2]) / Math.max(1, this.renderW),
        (sc[1] + sc[3]) / Math.max(1, this.renderH)
      );
      gl.uniform1f(this.uWater.uScissorFlag, equilibrium.scissorActive ? 1.0 : 0.0);
      gl.uniform1i(this.uWater.uWaveCount, equilibrium.activeWaves);
      if (equilibrium.activeWaves > 0) {
        gl.uniform4fv(this.uWater['uWaveA[0]'], equilibrium.waveA);
        gl.uniform4fv(this.uWater['uWaveB[0]'], equilibrium.waveB);
      }

      gl.disable(gl.CULL_FACE);
      gl.bindVertexArray(this.meshWater.vao);
      gl.drawElements(gl.TRIANGLES, this.meshWater.indexCount, this.meshWater.indexType, 0);
      gl.enable(gl.CULL_FACE);
      drawCalls++;
    }

    // 4c. Early-Z Physical Sky + Volumetric Clouds + Arch Sun-Shafts!
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.progSky);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.uniform1i(this.uSky.uShadowMap, 0);
    gl.uniformMatrix4fv(this.uSky.uLightViewProj, false, this._lightViewProj);
    gl.uniform3f(this.uSky.uCamPos, camera.position[0], camera.position[1], camera.position[2]);
    gl.uniform3f(this.uSky.uCamForward, camera.forward[0], camera.forward[1], camera.forward[2]);
    gl.uniform3f(this.uSky.uCamRight, camera.right[0], camera.right[1], camera.right[2]);
    gl.uniform3f(this.uSky.uCamUp, camera.up[0], camera.up[1], camera.up[2]);
    gl.uniform4f(this.uSky.uViewport, this.renderW, this.renderH, Math.tan(fovRad * 0.5), camera.aspect);
    gl.uniform4f(this.uSky.uSun, law[0], law[1], law[2], law[3]);
    gl.uniform4f(this.uSky.uAtmo, law[4], law[5], law[6], law[7]);
    gl.uniform3f(this.uSky.uSkyMode, this.vizMode, 1.0, this.qualityPreset.qualityLevel);
    gl.bindVertexArray(this.fsVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    drawCalls++;

    // 4d. Floating Golden Sanctuary Motes & Brazier Embers
    if (this.includeDefaultSanctuary && this.vizMode === 0 && this.meshMotes.count > 0) {
      gl.depthFunc(gl.LESS);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.progMote);
      gl.uniformMatrix4fv(this.uMote.uViewProj, false, camera.viewProj);
      gl.uniform3f(this.uMote.uCamRight, camera.right[0], camera.right[1], camera.right[2]);
      gl.uniform3f(this.uMote.uCamUp, camera.up[0], camera.up[1], camera.up[2]);
      gl.uniform1f(this.uMote.uTime, time);
      gl.uniform1f(this.uMote.uRingGlow, law[10]);
      gl.bindVertexArray(this.meshMotes.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.meshMotes.count);
      gl.disable(gl.BLEND);
      drawCalls++;
    }

    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.enable(gl.CULL_FACE);
    gl.bindVertexArray(null);

    if (timerQuery) {
      gl.endQuery(this.extTimerQuery.TIME_ELAPSED_EXT);
      this._pendingQueries.push(timerQuery);
    }

    return drawCalls;
  }

  dispose() {
    const gl = this.gl;
    this._disposeCustomWorld();
    const deleteMesh = (m) => {
      if (!m) return;
      gl.deleteVertexArray(m.vao);
      gl.deleteBuffer(m.vbo);
      if (m.ibo) gl.deleteBuffer(m.ibo);
      if (m.instVbo) gl.deleteBuffer(m.instVbo);
    };
    deleteMesh(this.meshBasalt);
    deleteMesh(this.meshMonolith);
    deleteMesh(this.meshRings);
    deleteMesh(this.meshFjord);
    deleteMesh(this.meshBoulders);
    deleteMesh(this.meshFlora);
    deleteMesh(this.meshPineTrunks);
    deleteMesh(this.meshPineCanopies);
    deleteMesh(this.meshWater);
    deleteMesh(this.meshMotes);
    deleteMesh(this.meshPlayer);
    deleteMesh(this.meshDynamic);

    gl.deleteFramebuffer(this.radianceFbo);
    gl.deleteFramebuffer(this.matForgeFbo);
    gl.deleteFramebuffer(this.shadowFbo);
    gl.deleteFramebuffer(this.envCubeFbo);
    gl.deleteRenderbuffer(this.envCubeDepth);
    gl.deleteTexture(this.radianceIrradTex);
    gl.deleteTexture(this.radianceDirTex);
    gl.deleteTexture(this.matAlbedoArray);
    gl.deleteTexture(this.matReliefArray);
    gl.deleteTexture(this.shadowTex);
    gl.deleteTexture(this.envCube);
    gl.deleteTexture(this.dummyCube);
    gl.deleteVertexArray(this.fsVao);

    gl.deleteProgram(this.progBake);
    gl.deleteProgram(this.progForge);
    gl.deleteProgram(this.progShadow);
    gl.deleteProgram(this.progAtom);
    gl.deleteProgram(this.progWater);
    gl.deleteProgram(this.progSky);
    gl.deleteProgram(this.progMote);

    for (const q of this._pendingQueries) gl.deleteQuery(q);
    this._pendingQueries = [];
  }
}
