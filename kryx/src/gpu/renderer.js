// KRYX v0.7 — Modular Adaptive Single-Pass WebGL2 Renderer
// Architecture:
//   - Startup Invariant Synthesis (runs ONCE per active quality/resource profile):
//       1. Geological Material Forge: quality-sized mipmapped TEXTURE_2D_ARRAYs (0 PNGs)
//       2. Persistent 3D World Radiance Cache: 64x32x64 GI + AO (0 rebuilds on camera move)
//       3. Quality-sized Hardware PCF Shadow Field (DEPTH24, frozen until light/geometry changes)
//       4. Quality-sized Parallax-Corrected HDR Reflection Cubemap + Mipmaps
//   - Per-Frame Execution:
//       1 SINGLE RENDER PASS DIRECTLY TO SCREEN with Native Hardware MSAA (0 intermediate FBO flushes!)
//       Dual-Scale RNM Detail + Specular AA + Volumetric Sun-Shafts + Articulated Player + Inline AgX!
//   - Adaptive Energy: quality-specific VRAM/bandwidth, FPS caps, dynamic resolution,
//     battery/thermal governance and 0-draw COLD_SLEEP.

import {
  QUALITY_PRESETS,
  SHADOW_MAP_SIZE,
  resolveQualityPreset,
  estimateProfileBytes,
  qualityResourceSummary,
} from './quality.js';
import {
  acquireProgram,
  releaseProgram,
  getUniformLocations,
  maxAnisotropy,
} from './gl-utils.js';
import {
  createMeshVao,
  createMoteVao,
  deleteMeshVao,
} from './mesh-vao.js';
import {
  TextureCache,
  estimateTextureBytes,
} from './texture-cache.js';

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

export { QUALITY_PRESETS, SHADOW_MAP_SIZE, resolveQualityPreset, estimateProfileBytes, qualityResourceSummary };

const MAX_DYNAMIC_INSTANCES = 256;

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

export class KryxRenderer {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.qualityPreset = resolveQualityPreset(options.quality ?? 1);
    this.qualityIndex = this.qualityPreset.qualityLevel;
    this.vizMode = 0;
    this.reprojectionEnabled = true; // Controls Parallax Cubemap Water Reflection
    this.renderPassCount = 1;
    this.dynamicScale = 1.0;
    this.contextLost = false;
    this.onContextLost = typeof options.onContextLost === 'function' ? options.onContextLost : null;
    this.onContextRestored = typeof options.onContextRestored === 'function' ? options.onContextRestored : null;

    const requestedPower = options.powerPreference || this.qualityPreset.powerPreference || 'default';
    const gl = canvas.getContext('webgl2', {
      antialias: options.antialias !== false,
      alpha: false,
      depth: true,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: requestedPower,
      failIfMajorPerformanceCaveat: options.failIfMajorPerformanceCaveat === true,
    });
    if (!gl) {
      throw new Error('KRYX requires WebGL2. Please enable hardware acceleration or use a modern browser.');
    }
    this.gl = gl;
    this.powerPreference = requestedPower;

    this._contextLostHandler = (event) => {
      event.preventDefault();
      this.contextLost = true;
      if (this.onContextLost) this.onContextLost();
    };
    this._contextRestoredHandler = () => {
      this.contextLost = false;
      if (this.onContextRestored) this.onContextRestored();
    };
    if (typeof canvas.addEventListener === 'function') {
      canvas.addEventListener('webglcontextlost', this._contextLostHandler, false);
      canvas.addEventListener('webglcontextrestored', this._contextRestoredHandler, false);
    }

    this.extColorBufferFloat = gl.getExtension('EXT_color_buffer_float');
    this.extColorBufferHalfFloat = gl.getExtension('EXT_color_buffer_half_float');
    this.extTimerQuery = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.extDebugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    this.extAniso = gl.getExtension('EXT_texture_filter_anisotropic') ||
                    gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');

    this.gpuRendererName = this.extDebugInfo
      ? String(gl.getParameter(this.extDebugInfo.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER) || 'WebGL2 GPU');

    this.canRenderFloat16 = Boolean(this.extColorBufferFloat || this.extColorBufferHalfFloat);
    this.hdrInternalFormat = this.canRenderFloat16 ? gl.RGBA16F : gl.RGBA8;
    this.hdrType = this.canRenderFloat16 ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    this.hdrBytesPerPixel = this.canRenderFloat16 ? 8 : 4;

    const maxTextureSize = Math.max(1024, gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096);
    this.maxTextureSize = maxTextureSize;
    this.resourceProfile = {
      ...this.qualityPreset,
      shadowSize: Math.min(this.qualityPreset.shadowSize, maxTextureSize),
      materialSize: Math.min(this.qualityPreset.materialSize, maxTextureSize),
      environmentSize: Math.min(this.qualityPreset.environmentSize, maxTextureSize),
    };
    this.shadowSize = this.resourceProfile.shadowSize;
    this.materialSize = this.resourceProfile.materialSize;
    this.materialLayers = this.resourceProfile.materialLayers;
    this.environmentSize = this.resourceProfile.environmentSize;
    this.maxAniso = maxAnisotropy(gl, this.extAniso, this.resourceProfile.maxAniso);

    // Public caches: SDK users can cache decoded/uploaded assets; renderer uses
    // a dedicated byte-budgeted cache for procedural material arrays.
    // TextureCache owns standard resources (WebGLTexture wrappers,
    // ImageBitmap/HTMLImage wrappers and custom dispose() values) and releases
    // them exactly once on eviction.
    this.textureCache = new TextureCache({
      gl,
      maxBytes: this.resourceProfile.textureCacheMB * 1024 * 1024,
      maxEntries: 96,
    });
    this.materialCache = new TextureCache({
      maxBytes: this.resourceProfile.textureCacheMB * 1024 * 1024,
      maxEntries: 6,
      onEvict: ({ value }) => {
        if (!value) return;
        if (value.albedo) gl.deleteTexture(value.albedo);
        if (value.relief) gl.deleteTexture(value.relief);
      },
    });
    this._activeMaterialKey = null;
    this._activeMaterialEntry = null;
    this._materialForgeCount = 0;

    // CPU-side copy preserves Game SDK dynamic instances across context restore.
    this._dynamicInstanceData = new Float32Array(MAX_DYNAMIC_INSTANCES * 8);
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
    this._gpuTimerFrame = 0;
    this._gpuTimerWarmup = 2;
    this.customMeshes = [];
    this.customInstanced = [];
    this.includeDefaultSanctuary = true;
    this.dynamicInstanceCount = 0;

    this._programs = [];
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

  /**
   * WebGL context restoration resets extension enablement on some drivers.
   * Re-query every extension before recreating GPU resources, otherwise stale
   * extension objects can raise INVALID_ENUM on anisotropy/timer/float calls.
   */
  _refreshGpuExtensions() {
    const gl = this.gl;
    this.extColorBufferFloat = gl.getExtension('EXT_color_buffer_float');
    this.extColorBufferHalfFloat = gl.getExtension('EXT_color_buffer_half_float');
    this.extTimerQuery = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.extDebugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    this.extAniso = gl.getExtension('EXT_texture_filter_anisotropic') ||
                     gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
    this.canRenderFloat16 = Boolean(this.extColorBufferFloat || this.extColorBufferHalfFloat);
    this.hdrInternalFormat = this.canRenderFloat16 ? gl.RGBA16F : gl.RGBA8;
    this.hdrType = this.canRenderFloat16 ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    this.hdrBytesPerPixel = this.canRenderFloat16 ? 8 : 4;
    this.maxAniso = maxAnisotropy(gl, this.extAniso, this.resourceProfile.maxAniso);
  }

  _initPrograms() {
    const gl = this.gl;
    const acquire = (vs, fs, label) => {
      const program = acquireProgram(gl, vs, fs, label);
      this._programs.push(program);
      return program;
    };

    this.progBake = acquire(FULLSCREEN_VERT, RADIANCE_CACHE_FRAG, 'radiance-bake');
    this.uBake = getUniformLocations(gl, this.progBake, ['uSun', 'uAtmo', 'uWaterRing']);

    this.progForge = acquire(FULLSCREEN_VERT, MATERIAL_FORGE_FRAG, 'material-forge');
    this.uForge = getUniformLocations(gl, this.progForge, ['uLayer', 'uTexSize']);

    this.progShadow = acquire(SHADOW_VERT, SHADOW_FRAG, 'shadow-field');
    this.uShadow = getUniformLocations(gl, this.progShadow, [
      'uLightViewProj', 'uDrawMode', 'uRingAngle', 'uTime', 'uPlayerTransform', 'uPlayerAnim',
    ]);

    this.progAtom = acquire(ATOM_VERT, ATOM_FRAG, 'invariant-atom');
    this.uAtom = getUniformLocations(gl, this.progAtom, [
      'uViewProj', 'uLightViewProj', 'uDrawMode', 'uRingAngle', 'uTime',
      'uPlayerTransform', 'uPlayerAnim', 'uPlayerLight',
      'uMatAlbedo', 'uMatRelief', 'uRadianceIrrad', 'uRadianceDir', 'uShadowMap', 'uEnvCube',
      'uCamPos', 'uViewport', 'uSun', 'uAtmo', 'uWaterRing', 'uModeParams', 'uShadowInvSize',
    ]);

    this.progWater = acquire(WATER_VERT, WATER_FRAG, 'invariant-water');
    this.uWater = getUniformLocations(gl, this.progWater, [
      'uViewProj', 'uTime', 'uBreeze', 'uLightViewProj', 'uPlayerLight',
      'uMatAlbedo', 'uMatRelief', 'uEnvCube', 'uRadianceIrrad', 'uRadianceDir', 'uShadowMap',
      'uCamPos', 'uViewport', 'uSun', 'uAtmo', 'uWaterRing', 'uModeParams',
      'uScissorNorm', 'uScissorFlag', 'uWaveCount', 'uWaveA[0]', 'uWaveB[0]',
    ]);

    this.progSky = acquire(SKY_VERT, SKY_FRAG, 'invariant-sky');
    this.uSky = getUniformLocations(gl, this.progSky, [
      'uShadowMap', 'uLightViewProj', 'uCamPos',
      'uCamForward', 'uCamRight', 'uCamUp', 'uViewport', 'uSun', 'uAtmo', 'uSkyMode',
    ]);

    this.progMote = acquire(MOTE_VERT, MOTE_FRAG, 'sanctuary-motes');
    this.uMote = getUniformLocations(gl, this.progMote, [
      'uViewProj', 'uCamRight', 'uCamUp', 'uTime', 'uRingGlow',
    ]);
  }

  _initFullScreenVao() {
    this.fsVao = this.gl.createVertexArray();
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

    this.meshBasalt       = createMeshVao(this.gl, compiled.hexTemplate, { instances: compiled.basaltInstances.data, drawMode: 1 });
    this.meshMonolith     = createMeshVao(this.gl, compiled.monolith, { drawMode: 0 });
    this.meshRings        = createMeshVao(this.gl, compiled.rings, { drawMode: 2 });
    this.meshFjord        = createMeshVao(this.gl, compiled.fjord, { drawMode: 0 });
    this.meshBoulders     = createMeshVao(this.gl, compiled.boulderTemplate, { instances: compiled.boulderInstances.data, drawMode: 3 });
    this.meshFlora        = createMeshVao(this.gl, compiled.floraTemplate, { instances: compiled.floraInstances.data, drawMode: 4 });
    this.meshPineTrunks   = createMeshVao(this.gl, compiled.pineTrunkTemplate, { instances: compiled.pineInstances.data, drawMode: 3 });
    this.meshPineCanopies = createMeshVao(this.gl, compiled.pineCanopyTemplate, { instances: compiled.pineInstances.data, drawMode: 3 });
    this.meshWater        = createMeshVao(this.gl, compiled.water, { drawMode: 0 });
    this.meshMotes        = createMoteVao(this.gl, compiled.motes);
    this.meshPlayer       = createMeshVao(this.gl, playerMesh, { drawMode: 5 });
    this.meshDynamic      = createMeshVao(this.gl, relicMesh, { dynamicInstances: true, maxDynamicInstances: MAX_DYNAMIC_INSTANCES, drawMode: 3 });
  }

  /**
   * Public Game SDK API: Update dynamic game instances (collectibles, props, physics cubes)
   * with zero GPU buffer reallocation (8 floats/instance: [tx, ty, tz, scale, rotY, tiltX, tiltZ, ao]).
   */
  setDynamicInstances(float32Data, count) {
    let clamped = Math.max(0, Math.min(MAX_DYNAMIC_INSTANCES, count | 0));
    if (clamped > 0) {
      clamped = float32Data ? Math.min(clamped, Math.floor(float32Data.length / 8)) : 0;
    }
    this.dynamicInstanceCount = clamped;
    if (clamped > 0 && float32Data) {
      const source = float32Data.subarray(0, clamped * 8);
      if (float32Data !== this._dynamicInstanceData) this._dynamicInstanceData.set(source, 0);
      if (this.contextLost) return;
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.meshDynamic.instVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, source);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
  }

  loadCustomWorld(worldDescriptor) {
    this._disposeCustomWorld();
    this._customWorldDescriptor = worldDescriptor || null;
    if (!worldDescriptor) {
      this.includeDefaultSanctuary = true;
      this.shadowDirty = true;
      this.envDirty = true;
      this._updateVramAccounting();
      return;
    }

    this.includeDefaultSanctuary = worldDescriptor.includeSanctuary !== false;
    if (this.contextLost) {
      // Descriptor is authoritative; GPU upload is deferred to rebuild().
      this.shadowDirty = true;
      this.envDirty = true;
      this._updateVramAccounting();
      return;
    }
    const meshes = worldDescriptor.meshes || [];
    for (let i = 0; i < meshes.length; i++) {
      this.customMeshes.push(createMeshVao(this.gl, meshes[i].mesh, { drawMode: meshes[i].drawMode ?? 0, castShadow: meshes[i].castShadow }));
    }
    const instGroups = worldDescriptor.instanced || [];
    for (let i = 0; i < instGroups.length; i++) {
      this.customInstanced.push(createMeshVao(this.gl, instGroups[i].mesh, { instances: instGroups[i].instances, drawMode: instGroups[i].drawMode ?? 3, castShadow: instGroups[i].castShadow }));
    }
    this.shadowDirty = true;
    this.envDirty = true;
    this._updateVramAccounting();
  }

  _disposeCustomWorld() {
    if (!this._rebuildingContext && !this.contextLost) {
      const gl = this.gl;
      this.customMeshes.forEach((mesh) => deleteMeshVao(gl, mesh));
      this.customInstanced.forEach((mesh) => deleteMeshVao(gl, mesh));
    }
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
    const size = this.materialSize;
    const layers = this.materialLayers;
    const key = `geology:${size}x${size}x${layers}`;

    // Drop the previous active pin before acquiring the next quality resource.
    // A lower quality's cache budget may then evict it immediately.
    if (this._activeMaterialKey) {
      this.materialCache.release(this._activeMaterialKey);
      this._activeMaterialKey = null;
      this._activeMaterialEntry = null;
    }

    let entry = this.materialCache.acquire(key, () => {
      const createMatArray = () => {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
        gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, size, size, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
        if (this.extAniso) {
          gl.texParameterf(gl.TEXTURE_2D_ARRAY, this.extAniso.TEXTURE_MAX_ANISOTROPY_EXT, this.maxAniso);
        }
        return tex;
      };
      const bytes = estimateTextureBytes(size, size, layers, 4, true) * 2;
      return {
        albedo: createMatArray(),
        relief: createMatArray(),
        bytes,
        gpuBytes: bytes,
        forged: false,
      };
    }, { bytes: estimateTextureBytes(size, size, layers, 4, true) * 2 });

    // acquire() always returns the existing or newly created entry; the local
    // `entry` assignment keeps the hot path allocation-free.
    if (!entry) entry = this.materialCache.get(key);
    this._activeMaterialKey = key;
    this._activeMaterialEntry = entry;
    this.matAlbedoArray = entry.albedo;
    this.matReliefArray = entry.relief;
    if (!this.matForgeFbo) this.matForgeFbo = gl.createFramebuffer();
    this.materialsForged = entry.forged === true;
  }

  _forgeGeologicalMaterials() {
    const gl = this.gl;
    const entry = this._activeMaterialEntry;
    if (entry?.forged) {
      this.materialsForged = true;
      if (this._activeMaterialKey) this.materialCache.get(this._activeMaterialKey);
      return;
    }
    const size = this.materialSize;
    const layers = this.materialLayers;
    this._materialForgeCount++;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.matForgeFbo);
    gl.viewport(0, 0, size, size);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(this.progForge);
    gl.bindVertexArray(this.fsVao);
    gl.uniform1f(this.uForge.uTexSize, size);

    for (let layer = 0; layer < layers; layer++) {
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
    if (entry) entry.forged = true;
    if (this._activeMaterialKey) this.materialCache.get(this._activeMaterialKey);
  }

  _initShadowMapResources() {
    const gl = this.gl;
    this.shadowTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, this.shadowSize, this.shadowSize, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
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
      gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA8, this.environmentSize, this.environmentSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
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
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, this.environmentSize, this.environmentSize);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    this.envCubeFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.envCubeFbo);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.envCubeDepth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  _disposeShadowResources() {
    const gl = this.gl;
    if (this.shadowFbo) gl.deleteFramebuffer(this.shadowFbo);
    if (this.shadowTex) gl.deleteTexture(this.shadowTex);
    this.shadowFbo = null;
    this.shadowTex = null;
  }

  _disposeEnvResources() {
    const gl = this.gl;
    if (this.envCubeFbo) gl.deleteFramebuffer(this.envCubeFbo);
    if (this.envCubeDepth) gl.deleteRenderbuffer(this.envCubeDepth);
    if (this.envCube) gl.deleteTexture(this.envCube);
    if (this.dummyCube) gl.deleteTexture(this.dummyCube);
    this.envCubeFbo = null;
    this.envCubeDepth = null;
    this.envCube = null;
    this.dummyCube = null;
  }

  _updateVramAccounting() {
    const customBytes =
      this.customMeshes.reduce((s, m) => s + m.gpuBytes, 0) +
      this.customInstanced.reduce((s, m) => s + m.gpuBytes, 0);
    const radianceBytes = 512 * 256 * (this.hdrBytesPerPixel + 4);
    const matArrayBytes = this.materialCache.byteLength;
    const shadowBytes = this.shadowSize * this.shadowSize * 4;
    const envCubeBytes = Math.round(this.environmentSize * this.environmentSize * 6 * 4 * 1.333) +
      this.environmentSize * this.environmentSize * 4;
    this.vramBytes =
      radianceBytes + matArrayBytes + shadowBytes + envCubeBytes +
      this.fieldGpuBytes + customBytes + this.textureCache.getGpuByteLength();
  }

  get quality() { return this.qualityIndex; }
  set quality(v) {
    this.setQuality(v);
  }

  setQuality(presetOrIndex) {
    const next = resolveQualityPreset(presetOrIndex);
    const current = this.qualityPreset;
    const same =
      next.id === current.id &&
      next.shadowSize === current.shadowSize &&
      next.materialSize === current.materialSize &&
      next.environmentSize === current.environmentSize &&
      next.maxAniso === current.maxAniso &&
      next.targetFPS === current.targetFPS &&
      next.renderScale === current.renderScale &&
      next.maxDpr === current.maxDpr &&
      next.bakeRowsPerFrame === current.bakeRowsPerFrame &&
      next.materialLayers === current.materialLayers &&
      next.textureCacheMB === current.textureCacheMB;
    if (same) return false;

    this.qualityPreset = next;
    this.qualityIndex = next.qualityLevel;
    this.resourceProfile = {
      ...next,
      shadowSize: Math.min(next.shadowSize, this.maxTextureSize),
      materialSize: Math.min(next.materialSize, this.maxTextureSize),
      environmentSize: Math.min(next.environmentSize, this.maxTextureSize),
    };

    const shadowChanged = this.shadowSize !== this.resourceProfile.shadowSize;
    const materialChanged = this.materialSize !== this.resourceProfile.materialSize ||
      this.materialLayers !== this.resourceProfile.materialLayers;
    const envChanged = this.environmentSize !== this.resourceProfile.environmentSize;

    this.shadowSize = this.resourceProfile.shadowSize;
    this.materialSize = this.resourceProfile.materialSize;
    this.materialLayers = this.resourceProfile.materialLayers;
    this.environmentSize = this.resourceProfile.environmentSize;
    this.maxAniso = maxAnisotropy(this.gl, this.extAniso, this.resourceProfile.maxAniso);

    const cacheBytes = this.resourceProfile.textureCacheMB * 1024 * 1024;
    this.textureCache.resize({ maxBytes: cacheBytes, maxEntries: 96 });

    // If the target quality's procedural textures are still cached, pin them
    // while the byte budget shrinks so the old quality is evicted instead of
    // the resource we are about to reuse.
    const targetMaterialKey =
      `geology:${this.materialSize}x${this.materialSize}x${this.materialLayers}`;
    const targetWasPinned = targetMaterialKey !== this._activeMaterialKey &&
      this.materialCache.has(targetMaterialKey);
    if (targetWasPinned) this.materialCache.acquire(targetMaterialKey, null);
    this.materialCache.resize({ maxBytes: cacheBytes, maxEntries: 6 });

    if (shadowChanged) {
      this._disposeShadowResources();
      this._initShadowMapResources();
      this.shadowDirty = true;
    }
    const materialEvicted = this._activeMaterialKey && !this.materialCache.has(this._activeMaterialKey);
    if (materialChanged || materialEvicted) {
      this._initMaterialArrayResources();
      this._forgeGeologicalMaterials();
    }
    if (targetWasPinned) this.materialCache.release(targetMaterialKey);
    if (envChanged) {
      this._disposeEnvResources();
      this._initEnvCubemapResources();
      this.envDirty = true;
    }

    this._updateVramAccounting();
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

  setDynamicScale(scale) {
    const min = this.qualityPreset.minDynamicScale ?? 0.55;
    const max = this.qualityPreset.maxDynamicScale ?? 1.0;
    const next = Math.max(min, Math.min(max, Number.isFinite(scale) ? scale : 1.0));
    if (Math.abs(next - this.dynamicScale) < 0.005) return false;
    this.dynamicScale = next;
    return true;
  }

  getEffectiveRenderScale() {
    return this.qualityPreset.renderScale * this.dynamicScale;
  }

  resize(cssWidth, cssHeight, dpr = 1) {
    const clampedDpr = Math.min(Math.max(dpr, 1), this.qualityPreset.maxDpr);
    const scale = this.qualityPreset.renderScale * this.dynamicScale;
    const targetW = Math.max(160, Math.floor(cssWidth * clampedDpr * scale));
    const targetH = Math.max(120, Math.floor(cssHeight * clampedDpr * scale));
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
    const isShadowPass = progLocs === this.uShadow;
    if (this.customMeshes.length > 0) {
      for (let i = 0; i < this.customMeshes.length; i++) {
        const cm = this.customMeshes[i];
        if (isShadowPass && !cm.castShadow) continue;
        gl.uniform1i(progLocs.uDrawMode, cm.drawMode);
        gl.bindVertexArray(cm.vao);
        gl.drawElements(gl.TRIANGLES, cm.indexCount, cm.indexType, 0);
        draws++;
      }
    }
    if (this.customInstanced.length > 0) {
      for (let i = 0; i < this.customInstanced.length; i++) {
        const ci = this.customInstanced[i];
        if (ci.instanceCount <= 0 || (isShadowPass && !ci.castShadow)) continue;
        gl.uniform1i(progLocs.uDrawMode, ci.drawMode);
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
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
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
    gl.uniform1f(this.uAtom.uShadowInvSize, 1.0 / Math.max(1, this.shadowSize));
    gl.uniform4fv(this.uAtom.uPlayerLight, playerLight || this._zeroVec4);
  }

  _bakeEnvCubemap(sceneDNA, time) {
    const gl = this.gl;
    const law = sceneDNA.lawBuffer;
    let draws = 0;

    mat4Perspective(this._cubeProj, Math.PI * 0.5, 1.0, 0.25, 220.0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.envCubeFbo);
    gl.viewport(0, 0, this.environmentSize, this.environmentSize);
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
        this.environmentSize, this.environmentSize, Math.PI * 0.5, 0, 0.0, time, this.dummyCube, this._zeroVec4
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
      gl.uniform4f(this.uSky.uViewport, this.environmentSize, this.environmentSize, 1.0, 1.0);
      gl.uniform4f(this.uSky.uSun, law[0], law[1], law[2], law[3]);
      gl.uniform4f(this.uSky.uAtmo, law[4], law[5], law[6], law[7]);
      gl.uniform3f(this.uSky.uSkyMode, 0.0, 1.0, this.qualityPreset.qualityLevel);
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
        const elapsedMs = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        // The first sample can include one-time GI/shadow/environment bakes.
        // Do not let that startup spike drive the steady-state governor.
        if (this._gpuTimerWarmup > 0) this._gpuTimerWarmup--;
        else this.lastGpuMs = elapsedMs;
      }
      gl.deleteQuery(q);
    }
  }

  /**
   * Execute 1 Zero-Flush Direct-to-Screen Hardware-MSAA Render Pass (or 0 draws in COLD_SLEEP!).
   */
  render({ sceneDNA, camera, equilibrium, radianceCache, player = null }) {
    const gl = this.gl;
    if (this.contextLost) return 0;
    this._pollGpuTimer();

    const state = equilibrium.state;
    const needsRadianceBake = radianceCache.isDirty;

    // TRUE COLD EQUILIBRIUM: 0 draw calls, 0 framebuffer touches, 0% GPU!
    if (state === ENGINE_STATES.COLD_SLEEP && !needsRadianceBake && !this.shadowDirty && !this.envDirty) {
      this.lastGpuMs = 0.0;
      return 0;
    }

    let timerQuery = null;
    // GPU timers are a progressive enhancement for the slow adaptive
    // governor; sampling every fourth presented frame is enough and avoids
    // paying query/object overhead on every single frame.
    const sampleGpuTimer = this.extTimerQuery && ((this._gpuTimerFrame++ & 3) === 0);
    if (sampleGpuTimer && this._pendingQueries.length < 3) {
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

  /**
   * Rebuild all context-owned resources after a WebGL context restoration.
   * CPU-side scene/world descriptors are retained, so games do not need to
   * reconstruct their worlds.
   */
  rebuild() {
    const gl = this.gl;
    this._rebuildingContext = true;
    this._refreshGpuExtensions();
    if (this._programs) {
      for (const program of this._programs) releaseProgram(this.gl, program, false);
    }
    this._programs = [];
    this._activeMaterialKey = null;
    this._activeMaterialEntry = null;
    this.matForgeFbo = null;
    this.radianceFbo = null;
    this.shadowFbo = null;
    this.shadowTex = null;
    this.envCubeFbo = null;
    this.envCubeDepth = null;
    this.envCube = null;
    this.dummyCube = null;

    // All handles from the lost context are already gone. Drop cache records
    // without issuing delete calls that would raise INVALID_OPERATION.
    this.materialCache.disposalEnabled = false;
    this.textureCache.disposalEnabled = false;
    this.materialCache.clear('context-restore');
    this.textureCache.clear('context-restore');
    this.materialCache.disposalEnabled = true;
    this.textureCache.disposalEnabled = true;

    // Timer queries also belong to the lost context.
    this._pendingQueries = [];
    this._gpuTimerFrame = 0;
    this._gpuTimerWarmup = 2;
    this.lastGpuMs = -1;

    this._initPrograms();
    this._initFullScreenVao();
    this._initFieldAtomMeshes();
    if (this.dynamicInstanceCount > 0) {
      this.setDynamicInstances(this._dynamicInstanceData, this.dynamicInstanceCount);
    }
    this._initRadianceCacheResources();
    this._initMaterialArrayResources();
    this._initShadowMapResources();
    this._initEnvCubemapResources();
    this._forgeGeologicalMaterials();
    this.shadowDirty = true;
    this.envDirty = true;
    this._updateVramAccounting();

    if (this._customWorldDescriptor) {
      this.loadCustomWorld(this._customWorldDescriptor);
    }
    this._rebuildingContext = false;
  }

  dispose() {
    const gl = this.gl;
    const contextLost = this.contextLost;
    this._disposeCustomWorld();

    if (!contextLost) {
      deleteMeshVao(gl, this.meshBasalt);
      deleteMeshVao(gl, this.meshMonolith);
      deleteMeshVao(gl, this.meshRings);
      deleteMeshVao(gl, this.meshFjord);
      deleteMeshVao(gl, this.meshBoulders);
      deleteMeshVao(gl, this.meshFlora);
      deleteMeshVao(gl, this.meshPineTrunks);
      deleteMeshVao(gl, this.meshPineCanopies);
      deleteMeshVao(gl, this.meshWater);
      deleteMeshVao(gl, this.meshMotes);
      deleteMeshVao(gl, this.meshPlayer);
      deleteMeshVao(gl, this.meshDynamic);

      if (this.radianceFbo) gl.deleteFramebuffer(this.radianceFbo);
      if (this.matForgeFbo) gl.deleteFramebuffer(this.matForgeFbo);
      if (this.radianceIrradTex) gl.deleteTexture(this.radianceIrradTex);
      if (this.radianceDirTex) gl.deleteTexture(this.radianceDirTex);
      if (this.fsVao) gl.deleteVertexArray(this.fsVao);

      this._disposeShadowResources();
      this._disposeEnvResources();
    }

    this._activeMaterialKey = null;
    this._activeMaterialEntry = null;
    this.materialCache.disposalEnabled = !contextLost;
    this.textureCache.disposalEnabled = !contextLost;
    this.materialCache.clear();
    this.textureCache.clear();
    this.materialCache.disposalEnabled = true;
    this.textureCache.disposalEnabled = true;

    if (this._programs) {
      for (const program of this._programs) releaseProgram(gl, program, !contextLost);
      this._programs.length = 0;
    }

    if (!contextLost) {
      for (const q of this._pendingQueries) gl.deleteQuery(q);
    }
    this._pendingQueries = [];

    if (typeof this.canvas.removeEventListener === 'function') {
      this.canvas.removeEventListener('webglcontextlost', this._contextLostHandler, false);
      this.canvas.removeEventListener('webglcontextrestored', this._contextRestoredHandler, false);
    }
  }
}
