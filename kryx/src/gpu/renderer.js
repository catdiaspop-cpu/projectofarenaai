// KRYX v0.3 — Field-Atom Continuum WebGL2 Renderer (ZERO Per-Pixel Raymarching!)
// Architecture:
//   Startup (<5 ms): SceneDNA (524 B) compiles directly into GPU Field Atoms (0 .glb, 0 PNGs)
//   Pass 1  (World Delta Only): Persistent 3D World Radiance Cache (131,072 Light Atoms, 0 ms on camera move!)
//   Pass 1b (Sun/Ring Only)   : Frozen 2048x2048 Hardware PCF Sun Shadow Field (0 ms on camera move!)
//   Pass 2  (Camera/Ring Only): Half-Res Hardware Planar Mirror Reflection FBO (0 reflection raymarching!)
//   Pass 3  (Early-Z Hardware): World Field Atoms + Instanced Basalt + Scale-Renormalized Cone Algebra + Sky
//   Pass 4  (Zero-Loop Water) : Hardware Blit + Displaced Causal Water Continuum (Beer-Lambert Depth + Mirror) + God-Rays
//   Pass 5  (Cold SSAA)       : Subpixel Halton Convergence (runs ONLY when camera settles -> Cold Sleep 0% GPU!)
//   Pass 6  (Cinema Output)   : 3-Stage Dual-Filter Kawase Optical Bloom + Authentic AgX + RCAS Sharpening

import { FULLSCREEN_VERT } from '../shaders/common.glsl.js';
import { RADIANCE_CACHE_FRAG } from '../shaders/radiance-cache.glsl.js';
import { CONVERGE_FRAG } from '../shaders/converge.glsl.js';
import {
  SHADOW_VERT,
  SHADOW_FRAG,
  ATOM_VERT,
  ATOM_FRAG,
  WATER_VERT,
  WATER_FRAG,
  SKY_VERT,
  SKY_FRAG,
  GODRAY_FRAG,
} from '../shaders/field-atoms.glsl.js';
import {
  BLOOM_PREFILTER_FRAG,
  BLOOM_BLUR_FRAG,
  COMPOSITE_AGX_FRAG,
} from '../shaders/post.glsl.js';
import { compileSceneFieldAtoms } from '../core/field-compiler.js';
import { RADIANCE_GRID } from '../core/radiance.js';
import { ENGINE_STATES } from '../core/equilibrium.js';
import {
  halton,
  DEG2RAD,
  vec3Create,
  vec3Set,
  vec3Sub,
  vec3Cross,
  vec3Norm,
  mat4Create,
  mat4LookAt,
  mat4Ortho,
  mat4Multiply,
} from '../core/math.js';

export const SHADOW_MAP_SIZE = 2048;

export const QUALITY_PRESETS = Object.freeze([
  { id: 0, name: 'Eco / Cold',   renderScale: 0.80, maxDpr: 1.0, maxPixels: 921_600,   reflScale: 0.35, maxConvergence: 4 },
  { id: 1, name: 'Balanced',     renderScale: 0.95, maxDpr: 1.5, maxPixels: 1_440_000, reflScale: 0.50, maxConvergence: 6 },
  { id: 2, name: 'Ultra Cinema', renderScale: 1.00, maxDpr: 2.0, maxPixels: 2_304_000, reflScale: 0.50, maxConvergence: 8 },
]);

export const VIZ_MODES = Object.freeze([
  { id: 0, name: 'Cinema (AgX)',    short: 'Cinema' },
  { id: 1, name: 'Radiance Cache',  short: 'GI Cache' },
  { id: 2, name: 'Field Atoms',     short: 'Atoms' },
  { id: 3, name: 'Equilibrium',     short: 'Sleep' },
  { id: 4, name: 'Cone Scale (σ)',  short: 'Cone σ' },
]);

export class KryxRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      throw new Error('KRYX requires WebGL2 support.');
    }
    this.gl = gl;

    // Probe float render-target & GPU hardware timer extensions
    this.extColorFloat = gl.getExtension('EXT_color_buffer_float');
    this.extColorHalfFloat = gl.getExtension('EXT_color_buffer_half_float');
    this.extTimerQuery = gl.getExtension('EXT_disjoint_timer_query_webgl2');

    this.hasFloatFBO = Boolean(this.extColorFloat);
    this.hasHalfFloatFBO = Boolean(this.extColorFloat || this.extColorHalfFloat);
    this.hasR11G11B10F = this._probeR11G11B10F();

    // GPU Vendor/Renderer strings
    const dbgInfo = gl.getExtension('WEBGL_debug_renderer_info');
    this.gpuRendererName = dbgInfo
      ? gl.getParameter(dbgInfo.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER);

    this.emptyVao = gl.createVertexArray();
    this.dummyTex = this._create1x1DummyTexture();

    // Compile all 9 ultra-lean specialized WebGL2 GPU programs (0 raymarching in real-time passes!)
    this.progRadiance  = this._createProgram(FULLSCREEN_VERT, RADIANCE_CACHE_FRAG, 'RadianceCache');
    this.progShadow    = this._createProgram(SHADOW_VERT, SHADOW_FRAG, 'ShadowField');
    this.progAtom      = this._createProgram(ATOM_VERT, ATOM_FRAG, 'FieldAtom');
    this.progWater     = this._createProgram(WATER_VERT, WATER_FRAG, 'WaterContinuum');
    this.progSky       = this._createProgram(SKY_VERT, SKY_FRAG, 'PhysicalSky');
    this.progGodRay    = this._createProgram(FULLSCREEN_VERT, GODRAY_FRAG, 'GodRays');
    this.progConverge  = this._createProgram(FULLSCREEN_VERT, CONVERGE_FRAG, 'Converge');
    this.progBloomPre  = this._createProgram(FULLSCREEN_VERT, BLOOM_PREFILTER_FRAG, 'BloomPrefilter');
    this.progBloomBlur = this._createProgram(FULLSCREEN_VERT, BLOOM_BLUR_FRAG, 'BloomBlur');
    this.progComposite = this._createProgram(FULLSCREEN_VERT, COMPOSITE_AGX_FRAG, 'CompositeAgX');

    this._cacheUniformLocations();

    // DNA -> GPU Procedural Field-Atom Compilation (<5 ms, 0 .glb, 0 PNGs!)
    const compiled = compileSceneFieldAtoms();
    this.fieldStats = compiled.stats;
    this.meshes = {
      monolith: this._uploadMesh(compiled.monolith, null),
      basalt:   this._uploadMesh(compiled.hexTemplate, compiled.basaltInstances),
      ring:     this._uploadMesh(compiled.rings, null),
      fjord:    this._uploadMesh(compiled.fjord, null),
      floor:    this._uploadMesh(compiled.floor, null),
      water:    this._uploadMesh(compiled.water, null),
    };
    this.meshVramBytes =
      this.meshes.monolith.vramBytes +
      this.meshes.basalt.vramBytes +
      this.meshes.ring.vramBytes +
      this.meshes.fjord.vramBytes +
      this.meshes.floor.vramBytes +
      this.meshes.water.vramBytes;

    // Persistent 3D World Radiance Cache FBO (512 x 256 x 2 MRT)
    this.radianceTarget = this._createRadianceFBO();
    // Frozen 2048x2048 Hardware PCF Sun Shadow Field
    this.shadowTarget = this._createShadowFBO(SHADOW_MAP_SIZE);

    // Resolution-dependent FBOs (created in resize)
    this.renderW = 0;
    this.renderH = 0;
    this.canvasW = 0;
    this.canvasH = 0;
    this.opaqueTarget = null;
    this.sceneTarget = null;
    this.reflectTarget = null;
    this.accumTargets = [null, null];
    this.bloomHalfA = null;
    this.bloomQuarter = null;
    this.bloomHalfB = null;

    this.accumPing = 0;
    this.frameCounter = 0;
    this.quality = 1;
    this.vizMode = 0;
    this.reprojectionEnabled = true; // Toggles Hardware Planar Mirror & Cache Fast-Path
    this.bloomStrength = 0.16;

    // World-Space Light & Reflection Epoch Caching (0 ms when unchanged!)
    this._shadowSunKey = '';
    this._shadowRingAngle = -999;
    this._shadowBakeCount = 0;
    this._reflectKey = '';
    this._hasConvergedAccum = false;
    this._lastOpaqueJx = 0.0;
    this._lastOpaqueJy = 0.0;

    // Zero-allocation scratch matrices & vectors for Shadow & Planar Mirror cameras
    this._lightPos = vec3Create();
    this._lightTarget = vec3Create(0, 1.5, 0);
    this._lightUp = vec3Create(0, 1, 0);
    this._lightView = mat4Create();
    this._lightProj = mat4Create();
    this._lightViewProj = mat4Create();

    this._reflPos = vec3Create();
    this._reflTarget = vec3Create();
    this._reflFwd = vec3Create();
    this._reflRight = vec3Create();
    this._reflUp = vec3Create();
    this._worldUp = vec3Create(0, 1, 0);
    this._reflView = mat4Create();
    this._reflViewProj = mat4Create();

    // Asynchronous GPU timer query ring (4 queries -> 0 pipeline stalls!)
    this._timerQueries = [];
    this._pendingQueries = [];
    this.lastGpuMs = -1;
    if (this.extTimerQuery) {
      for (let i = 0; i < 4; i++) {
        this._timerQueries.push(gl.createQuery());
      }
    }

    this.vramBytes =
      this.radianceTarget.vramBytes +
      this.shadowTarget.vramBytes +
      this.meshVramBytes;
  }

  _compileShader(type, source, label) {
    const gl = this.gl;
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh) || 'unknown compile error';
      gl.deleteShader(sh);
      throw new Error(`KRYX shader [${label}] compile error:\n${log}`);
    }
    return sh;
  }

  _createProgram(vertSrc, fragSrc, label) {
    const gl = this.gl;
    const vs = this._compileShader(gl.VERTEX_SHADER, vertSrc, `${label}.vert`);
    const fs = this._compileShader(gl.FRAGMENT_SHADER, fragSrc, `${label}.frag`);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) || 'unknown link error';
      gl.deleteProgram(prog);
      throw new Error(`KRYX program [${label}] link error:\n${log}`);
    }
    return prog;
  }

  _cacheUniformLocations() {
    const gl = this.gl;
    const loc = (p, names) => {
      const map = Object.create(null);
      for (const n of names) map[n] = gl.getUniformLocation(p, n);
      return map;
    };

    this.uRad = loc(this.progRadiance, ['uSun', 'uAtmo', 'uWaterRing']);
    this.uShadow = loc(this.progShadow, ['uLightViewProj', 'uDrawMode', 'uRingAngle']);
    this.uAtom = loc(this.progAtom, [
      'uViewProj', 'uLightViewProj', 'uDrawMode', 'uRingAngle', 'uJitterNdc',
      'uRadianceIrrad', 'uRadianceDir', 'uShadowMap',
      'uCamPos', 'uViewport', 'uSun', 'uAtmo', 'uWaterRing', 'uModeParams', 'uClipPlaneY',
      'uWaveCount', 'uWaveA[0]', 'uWaveB[0]',
    ]);
    this.uWater = loc(this.progWater, [
      'uViewProj', 'uReflViewProj', 'uJitterNdc', 'uTime', 'uBreeze',
      'uOpaqueColor', 'uOpaqueDepth', 'uReflectTex', 'uRadianceIrrad', 'uRadianceDir',
      'uCamPos', 'uViewport', 'uClipPlanes', 'uSun', 'uAtmo', 'uWaterRing', 'uModeParams', 'uScissorNorm',
      'uWaveCount', 'uWaveA[0]', 'uWaveB[0]',
    ]);
    this.uSky = loc(this.progSky, [
      'uCamForward', 'uCamRight', 'uCamUp', 'uViewport', 'uSun', 'uAtmo', 'uVizMode',
    ]);
    this.uGod = loc(this.progGodRay, [
      'uDepthTex', 'uRadianceIrrad', 'uRadianceDir',
      'uCamPos', 'uCamForward', 'uCamRight', 'uCamUp', 'uViewport', 'uClipPlanes', 'uSun', 'uAtmo',
    ]);
    this.uConv = loc(this.progConverge, ['uCurrentFrame', 'uPrevAccum', 'uBlendWeight']);
    this.uBloomPre = loc(this.progBloomPre, ['uSource', 'uTexelSize']);
    this.uBloomBlur = loc(this.progBloomBlur, ['uSource', 'uTexelSize', 'uSpread']);
    this.uComp = loc(this.progComposite, [
      'uSceneHdr', 'uBloom', 'uTexelSize', 'uExposure', 'uBloomStrength', 'uVizMode',
    ]);
  }

  _uploadMesh(meshData, instanceData) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, meshData.vertices, gl.STATIC_DRAW);

    const stride = 9 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 24);

    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, meshData.indices, gl.STATIC_DRAW);

    let instVbo = null;
    let instanceCount = 0;
    let instBytes = 0;
    if (instanceData && instanceData.count > 0) {
      instVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
      gl.bufferData(gl.ARRAY_BUFFER, instanceData.data, gl.STATIC_DRAW);
      const iStride = 8 * 4;
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 4, gl.FLOAT, false, iStride, 0);
      gl.vertexAttribDivisor(3, 1);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 4, gl.FLOAT, false, iStride, 16);
      gl.vertexAttribDivisor(4, 1);
      instanceCount = instanceData.count;
      instBytes = instanceData.data.byteLength;
    }

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);

    return {
      vao,
      vbo,
      ibo,
      instVbo,
      indexCount: meshData.indexCount,
      indexType: meshData.isUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
      instanceCount,
      vramBytes: meshData.vertices.byteLength + meshData.indices.byteLength + instBytes,
    };
  }

  _create1x1DummyTexture() {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  _probeR11G11B10F() {
    if (!this.hasFloatFBO) return false;
    const gl = this.gl;
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R11F_G11F_B10F, 4, 4, 0, gl.RGB, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    return complete;
  }

  _createTexture(w, h, kind) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);

    let internalFormat = gl.RGBA8;
    let format = gl.RGBA;
    let type = gl.UNSIGNED_BYTE;
    let filter = gl.LINEAR;
    let bpp = 4;

    if (kind === 'hdr11' && this.hasR11G11B10F) {
      internalFormat = gl.R11F_G11F_B10F;
      format = gl.RGB;
      type = gl.HALF_FLOAT;
      filter = gl.LINEAR;
      bpp = 4;
    } else if ((kind === 'hdr16' || kind === 'hdr11') && this.hasHalfFloatFBO) {
      internalFormat = gl.RGBA16F;
      format = gl.RGBA;
      type = gl.HALF_FLOAT;
      filter = gl.LINEAR;
      bpp = 8;
    } else if (kind === 'depth24') {
      internalFormat = gl.DEPTH_COMPONENT24;
      format = gl.DEPTH_COMPONENT;
      type = gl.UNSIGNED_INT;
      filter = gl.NEAREST; // Mandatory for non-comparison sampler2D depth in WebGL2
      bpp = 4;
    } else if (kind === 'shadow24') {
      internalFormat = gl.DEPTH_COMPONENT24;
      format = gl.DEPTH_COMPONENT;
      type = gl.UNSIGNED_INT;
      filter = gl.LINEAR; // Hardware 4-tap PCF comparison!
      bpp = 4;
    }

    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (kind === 'shadow24') {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);

    return { tex, bytes: w * h * bpp };
  }

  _createRadianceFBO() {
    const gl = this.gl;
    const w = RADIANCE_GRID.ATLAS_W;
    const h = RADIANCE_GRID.ATLAS_H;
    const fbo = gl.createFramebuffer();
    const irrad = this._createTexture(w, h, 'hdr16');
    const dir = this._createTexture(w, h, 'hdr16');

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, irrad.tex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, dir.tex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    return { fbo, irradTex: irrad.tex, dirTex: dir.tex, vramBytes: irrad.bytes + dir.bytes };
  }

  _createShadowFBO(size) {
    const gl = this.gl;
    const fbo = gl.createFramebuffer();
    const depth = this._createTexture(size, size, 'shadow24');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth.tex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, depthTex: depth.tex, size, vramBytes: depth.bytes };
  }

  _createColorDepthTexTarget(w, h) {
    const gl = this.gl;
    const fbo = gl.createFramebuffer();
    const col = this._createTexture(w, h, 'hdr11');
    const depth = this._createTexture(w, h, 'depth24');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, col.tex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth.tex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, colorTex: col.tex, depthTex: depth.tex, w, h, vramBytes: col.bytes + depth.bytes };
  }

  _createColorDepthRbTarget(w, h) {
    const gl = this.gl;
    const fbo = gl.createFramebuffer();
    const col = this._createTexture(w, h, 'hdr11');
    const depthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, col.tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, colorTex: col.tex, depthRb, w, h, vramBytes: col.bytes + w * h * 4 };
  }

  _createSingleTarget(w, h) {
    const gl = this.gl;
    const fbo = gl.createFramebuffer();
    const col = this._createTexture(w, h, 'hdr11');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, col.tex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex: col.tex, w, h, vramBytes: col.bytes };
  }

  _destroyViewportTargets() {
    const gl = this.gl;
    if (this.opaqueTarget) {
      gl.deleteFramebuffer(this.opaqueTarget.fbo);
      gl.deleteTexture(this.opaqueTarget.colorTex);
      gl.deleteTexture(this.opaqueTarget.depthTex);
      this.opaqueTarget = null;
    }
    const delRb = (t) => {
      if (!t) return;
      gl.deleteFramebuffer(t.fbo);
      gl.deleteTexture(t.colorTex);
      gl.deleteRenderbuffer(t.depthRb);
    };
    const delSingle = (t) => {
      if (!t) return;
      gl.deleteFramebuffer(t.fbo);
      gl.deleteTexture(t.tex);
    };
    delRb(this.sceneTarget);
    delRb(this.reflectTarget);
    delSingle(this.accumTargets[0]);
    delSingle(this.accumTargets[1]);
    delSingle(this.bloomHalfA);
    delSingle(this.bloomQuarter);
    delSingle(this.bloomHalfB);
    this.sceneTarget = null;
    this.reflectTarget = null;
    this.accumTargets = [null, null];
    this.bloomHalfA = null;
    this.bloomQuarter = null;
    this.bloomHalfB = null;
    this._reflectKey = '';
    this._hasConvergedAccum = false;
  }

  resize(cssWidth, cssHeight, devicePixelRatio = 1) {
    const preset = QUALITY_PRESETS[this.quality] || QUALITY_PRESETS[1];
    const dpr = Math.min(Math.max(devicePixelRatio || 1, 1), preset.maxDpr);
    const cw = Math.max(64, Math.floor(cssWidth * dpr));
    const ch = Math.max(64, Math.floor(cssHeight * dpr));

    let rw = Math.max(64, Math.floor(cw * preset.renderScale));
    let rh = Math.max(64, Math.floor(ch * preset.renderScale));
    const pixels = rw * rh;
    if (preset.maxPixels && pixels > preset.maxPixels) {
      const s = Math.sqrt(preset.maxPixels / pixels);
      rw = Math.max(64, Math.floor(rw * s));
      rh = Math.max(64, Math.floor(rh * s));
    }

    const reflW = Math.max(64, Math.floor(rw * preset.reflScale));
    const reflH = Math.max(64, Math.floor(rh * preset.reflScale));

    if (
      cw === this.canvasW &&
      ch === this.canvasH &&
      rw === this.renderW &&
      rh === this.renderH &&
      this.reflectTarget &&
      this.reflectTarget.w === reflW &&
      this.reflectTarget.h === reflH
    ) {
      return false;
    }

    this.canvasW = cw;
    this.canvasH = ch;
    this.renderW = rw;
    this.renderH = rh;
    this.canvas.width = cw;
    this.canvas.height = ch;

    this._destroyViewportTargets();
    this.opaqueTarget = this._createColorDepthTexTarget(rw, rh);
    this.sceneTarget = this._createColorDepthRbTarget(rw, rh);
    this.reflectTarget = this._createColorDepthRbTarget(reflW, reflH);
    this.accumTargets[0] = this._createSingleTarget(rw, rh);
    this.accumTargets[1] = this._createSingleTarget(rw, rh);

    const bw = Math.max(32, rw >> 1);
    const bh = Math.max(32, rh >> 1);
    const qw = Math.max(16, rw >> 2);
    const qh = Math.max(16, rh >> 2);
    this.bloomHalfA = this._createSingleTarget(bw, bh);
    this.bloomQuarter = this._createSingleTarget(qw, qh);
    this.bloomHalfB = this._createSingleTarget(bw, bh);

    this.vramBytes =
      this.radianceTarget.vramBytes +
      this.shadowTarget.vramBytes +
      this.meshVramBytes +
      this.opaqueTarget.vramBytes +
      this.sceneTarget.vramBytes +
      this.reflectTarget.vramBytes +
      this.accumTargets[0].vramBytes +
      this.accumTargets[1].vramBytes +
      this.bloomHalfA.vramBytes +
      this.bloomQuarter.vramBytes +
      this.bloomHalfB.vramBytes;

    return true;
  }

  _pollGpuTimer() {
    if (!this.extTimerQuery || this._pendingQueries.length === 0) return;
    const gl = this.gl;
    const disjoint = gl.getParameter(this.extTimerQuery.GPU_DISJOINT_EXT);
    while (this._pendingQueries.length > 0) {
      const q = this._pendingQueries[0];
      const available = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
      if (!available) break;
      this._pendingQueries.shift();
      if (!disjoint) {
        const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
        this.lastGpuMs = ns * 1e-6;
      }
      this._timerQueries.push(q);
    }
  }

  _drawFullscreen() {
    const gl = this.gl;
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  _updateLightViewProj(sx, sy, sz) {
    let lx = sx;
    let ly = Math.max(sy, 0.14);
    let lz = sz;
    const len = Math.hypot(lx, ly, lz) || 1;
    lx /= len; ly /= len; lz /= len;

    vec3Set(this._lightPos, lx * 32.0, ly * 32.0 + 1.5, lz * 32.0);
    if (Math.abs(ly) > 0.96) {
      vec3Set(this._lightUp, 0, 0, 1);
    } else {
      vec3Set(this._lightUp, 0, 1, 0);
    }
    mat4LookAt(this._lightView, this._lightPos, this._lightTarget, this._lightUp);
    mat4Ortho(this._lightProj, -16.5, 16.5, -16.5, 16.5, 1.0, 74.0);
    mat4Multiply(this._lightViewProj, this._lightProj, this._lightView);
  }

  _updateReflectionCamera(camera) {
    vec3Set(this._reflPos, camera.position[0], -camera.position[1], camera.position[2]);
    vec3Set(this._reflTarget, camera.target[0], -camera.target[1], camera.target[2]);
    vec3Sub(this._reflFwd, this._reflTarget, this._reflPos);
    vec3Norm(this._reflFwd, this._reflFwd);
    vec3Cross(this._reflRight, this._reflFwd, this._worldUp);
    vec3Norm(this._reflRight, this._reflRight);
    vec3Cross(this._reflUp, this._reflRight, this._reflFwd);
    vec3Norm(this._reflUp, this._reflUp);

    mat4LookAt(this._reflView, this._reflPos, this._reflTarget, this._worldUp);
    mat4Multiply(this._reflViewProj, camera.proj, this._reflView);
  }

  _drawSolidFieldAtoms(uMap, ringAngle, includeFloor, includeFjord) {
    const gl = this.gl;
    let draws = 0;

    // 1. Central Sanctuary Monolith, Dais, Bowl, Stairs, Twin Catenary Arch & 4 Sentinels
    gl.uniform1i(uMap.uDrawMode, 0);
    gl.bindVertexArray(this.meshes.monolith.vao);
    gl.drawElements(gl.TRIANGLES, this.meshes.monolith.indexCount, this.meshes.monolith.indexType, 0);
    draws++;

    // 2. Hardware-Instanced Chamfered Hexagonal Basalt Columns (~130-200 columns in 1 draw!)
    gl.uniform1i(uMap.uDrawMode, 1);
    gl.bindVertexArray(this.meshes.basalt.vao);
    gl.drawElementsInstanced(
      gl.TRIANGLES,
      this.meshes.basalt.indexCount,
      this.meshes.basalt.indexType,
      0,
      this.meshes.basalt.instanceCount
    );
    draws++;

    // 3. Dynamic Hovering Harmonic Gyroscope Rings & Faceted Obsidian Core
    gl.uniform1i(uMap.uDrawMode, 2);
    gl.uniform1f(uMap.uRingAngle, ringAngle);
    gl.bindVertexArray(this.meshes.ring.vao);
    gl.drawElements(gl.TRIANGLES, this.meshes.ring.indexCount, this.meshes.ring.indexType, 0);
    draws++;

    // 4. Submerged Pool Floor & Carved Flagstone Causeway
    if (includeFloor) {
      gl.uniform1i(uMap.uDrawMode, 0);
      gl.bindVertexArray(this.meshes.floor.vao);
      gl.drawElements(gl.TRIANGLES, this.meshes.floor.indexCount, this.meshes.floor.indexType, 0);
      draws++;
    }

    // 5. Stratified Volcanic Nordic Fjord Amphitheater Cliffs
    if (includeFjord) {
      gl.uniform1i(uMap.uDrawMode, 0);
      gl.bindVertexArray(this.meshes.fjord.vao);
      gl.drawElements(gl.TRIANGLES, this.meshes.fjord.indexCount, this.meshes.fjord.indexType, 0);
      draws++;
    }

    return draws;
  }

  _bindAtomCommonUniforms(law, camera, equilibrium, viewProj, camPos, viewportW, viewportH, jxNdc, jyNdc, isRefl, clipY) {
    const gl = this.gl;
    const u = this.uAtom;
    gl.useProgram(this.progAtom);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.radianceTarget.irradTex);
    gl.uniform1i(u.uRadianceIrrad, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.radianceTarget.dirTex);
    gl.uniform1i(u.uRadianceDir, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTarget.depthTex);
    gl.uniform1i(u.uShadowMap, 2);

    gl.uniformMatrix4fv(u.uViewProj, false, viewProj);
    gl.uniformMatrix4fv(u.uLightViewProj, false, this._lightViewProj);
    gl.uniform2f(u.uJitterNdc, jxNdc, jyNdc);

    gl.uniform3fv(u.uCamPos, camPos);
    const tanHalfFov = Math.tan(camera.fovDeg * DEG2RAD * 0.5);
    gl.uniform4f(u.uViewport, viewportW, viewportH, tanHalfFov, camera.pixelConeAngle);
    gl.uniform4f(u.uSun, law[0], law[1], law[2], law[3]);
    gl.uniform4f(u.uAtmo, law[4], law[5], law[6], law[7]);
    gl.uniform4f(u.uWaterRing, law[8], law[9], law[10], law[11]);
    gl.uniform4f(u.uModeParams, isRefl ? 0 : this.vizMode, isRefl ? 1.0 : 0.0, this.quality, equilibrium.time);
    gl.uniform1f(u.uClipPlaneY, clipY);

    gl.uniform1i(u.uWaveCount, equilibrium.activeWaves);
    gl.uniform4fv(u['uWaveA[0]'], equilibrium.waveA);
    gl.uniform4fv(u['uWaveB[0]'], equilibrium.waveB);
  }

  _drawPhysicalSky(law, fwd, right, up, w, h, camera, vizMode) {
    const gl = this.gl;
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    gl.useProgram(this.progSky);
    gl.uniform3fv(this.uSky.uCamForward, fwd);
    gl.uniform3fv(this.uSky.uCamRight, right);
    gl.uniform3fv(this.uSky.uCamUp, up);
    const tanHalfFov = Math.tan(camera.fovDeg * DEG2RAD * 0.5);
    gl.uniform4f(this.uSky.uViewport, w, h, tanHalfFov, camera.aspect);
    gl.uniform4f(this.uSky.uSun, law[0], law[1], law[2], law[3]);
    gl.uniform4f(this.uSky.uAtmo, law[4], law[5], law[6], law[7]);
    gl.uniform1i(this.uSky.uVizMode, vizMode);
    this._drawFullscreen();

    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
  }

  /**
   * Execute one frame of the KRYX v0.3 Field-Atom Continuum pipeline.
   * Returns number of WebGL draw calls executed (0 in COLD_SLEEP!).
   */
  render({ sceneDNA, camera, equilibrium, radianceCache }) {
    const state = equilibrium.state;

    // ---- COLD SLEEP: 0 WebGL API calls, 0 draw calls, 0% GPU! ----
    if (state === ENGINE_STATES.COLD_SLEEP && !radianceCache.isDirty) {
      this._pollGpuTimer();
      return 0;
    }

    const gl = this.gl;
    let drawCalls = 0;

    this._pollGpuTimer();
    let activeQuery = null;
    if (this.extTimerQuery && this._timerQueries.length > 0) {
      activeQuery = this._timerQueries.pop();
      gl.beginQuery(this.extTimerQuery.TIME_ELAPSED_EXT, activeQuery);
    }

    const law = sceneDNA.lawBuffer;
    const ringAngle = law[11];

    // ---- PASS 1: Persistent 3D World Radiance Cache (Runs ONLY on world/sun delta, 0 ms on camera move!) ----
    const bakeRect = radianceCache.consumeBakeRect();
    if (bakeRect) {
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.radianceTarget.fbo);
      gl.viewport(0, 0, RADIANCE_GRID.ATLAS_W, RADIANCE_GRID.ATLAS_H);
      const isPartial = bakeRect[2] < RADIANCE_GRID.ATLAS_W || bakeRect[3] < RADIANCE_GRID.ATLAS_H;
      if (isPartial) {
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(bakeRect[0], bakeRect[1], bakeRect[2], bakeRect[3]);
      } else {
        gl.disable(gl.SCISSOR_TEST);
      }
      gl.useProgram(this.progRadiance);
      gl.uniform4f(this.uRad.uSun, law[0], law[1], law[2], law[3]);
      gl.uniform4f(this.uRad.uAtmo, law[4], law[5], law[6], law[7]);
      gl.uniform4f(this.uRad.uWaterRing, law[8], law[9], law[10], law[11]);
      this._drawFullscreen();
      drawCalls++;
      gl.disable(gl.SCISSOR_TEST);
    }

    // ---- PASS 1b: Frozen 2048x2048 Hardware PCF Sun Shadow Field (0 ms on camera move & ripples!) ----
    const sunKey = `${law[0].toFixed(4)}|${law[1].toFixed(4)}|${law[2].toFixed(4)}`;
    const shadowDirty =
      sunKey !== this._shadowSunKey ||
      Math.abs(ringAngle - this._shadowRingAngle) > 1e-4;
    if (shadowDirty) {
      this._updateLightViewProj(law[0], law[1], law[2]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowTarget.fbo);
      gl.viewport(0, 0, this.shadowTarget.size, this.shadowTarget.size);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.8, 2.5);
      gl.clear(gl.DEPTH_BUFFER_BIT);

      gl.useProgram(this.progShadow);
      gl.uniformMatrix4fv(this.uShadow.uLightViewProj, false, this._lightViewProj);
      drawCalls += this._drawSolidFieldAtoms(this.uShadow, ringAngle, false, false);

      gl.disable(gl.POLYGON_OFFSET_FILL);
      this._shadowSunKey = sunKey;
      this._shadowRingAngle = ringAngle;
      this._shadowBakeCount++;
    }

    // If camera is still & active scissor covers 0 pixels (offscreen wave), skip directly!
    if (
      state === ENGINE_STATES.ACTIVE_SCISSOR &&
      equilibrium.scissorActive &&
      (equilibrium.scissor[2] <= 0 || equilibrium.scissor[3] <= 0)
    ) {
      if (activeQuery) {
        gl.endQuery(this.extTimerQuery.TIME_ELAPSED_EXT);
        this._pendingQueries.push(activeQuery);
      }
      return drawCalls;
    }

    // ---- PASS 2: Cached Half-Res Hardware Planar Mirror Reflection (0 ms on ripples & convergence!) ----
    this._updateReflectionCamera(camera);
    const reflKey =
      `${camera.position[0].toFixed(3)}|${camera.position[1].toFixed(3)}|${camera.position[2].toFixed(3)}|` +
      `${camera.target[0].toFixed(3)}|${camera.target[1].toFixed(3)}|${camera.target[2].toFixed(3)}|` +
      `${camera.fovDeg.toFixed(2)}|${sunKey}|${law[4].toFixed(2)}|${law[5].toFixed(4)}|${law[10].toFixed(2)}|` +
      `${ringAngle.toFixed(3)}|${this.quality}`;

    if (this.reprojectionEnabled && reflKey !== this._reflectKey) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.reflectTarget.fbo);
      gl.viewport(0, 0, this.reflectTarget.w, this.reflectTarget.h);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.clear(gl.DEPTH_BUFFER_BIT);

      this._bindAtomCommonUniforms(
        law, camera, equilibrium,
        this._reflViewProj, this._reflPos,
        this.reflectTarget.w, this.reflectTarget.h,
        0.0, 0.0, true, -0.02
      );
      drawCalls += this._drawSolidFieldAtoms(this.uAtom, ringAngle, false, true);

      // Early-Z Physical Sky in mirror camera direction (0% overdraw!)
      this._drawPhysicalSky(
        law, this._reflFwd, this._reflRight, this._reflUp,
        this.reflectTarget.w, this.reflectTarget.h, camera, 0
      );
      drawCalls++;

      this._reflectKey = reflKey;
    }

    // Determine whether we can execute Ultra-Fast Active Scissor (ONLY water + floor caustics!)
    const ringMoving = sceneDNA.ringSpinSpeed > 1e-4;
    const useScissor =
      state === ENGINE_STATES.ACTIVE_SCISSOR &&
      equilibrium.scissorActive &&
      !ringMoving &&
      this._hasConvergedAccum &&
      this.vizMode !== 3; // In Equilibrium X-Ray mode draw full frame so cyan scissor border renders cleanly!

    // Subpixel Halton SSAA Jitter ONLY during static Cold Convergence
    let jxNdc = 0.0;
    let jyNdc = 0.0;
    if (useScissor) {
      jxNdc = this._lastOpaqueJx;
      jyNdc = this._lastOpaqueJy;
    } else if (state === ENGINE_STATES.CONVERGING && equilibrium.convergenceFrame > 1) {
      jxNdc = ((halton(equilibrium.convergenceFrame, 2) - 0.5) * 2.0) / this.renderW;
      jyNdc = ((halton(equilibrium.convergenceFrame, 3) - 0.5) * 2.0) / this.renderH;
    }

    // ---- PASS 3: Hardware Early-Z Opaque World Field Atoms (0 Per-Pixel Raymarching!) ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.opaqueTarget.fbo);
    gl.viewport(0, 0, this.renderW, this.renderH);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);

    if (useScissor) {
      // ULTRA-FAST SCISSOR PATH: Only re-shade shimmering solar caustics on the submerged floor inside wave box!
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(
        equilibrium.scissor[0],
        equilibrium.scissor[1],
        equilibrium.scissor[2],
        equilibrium.scissor[3]
      );
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      this._bindAtomCommonUniforms(
        law, camera, equilibrium,
        camera.viewProj, camera.position,
        this.renderW, this.renderH,
        jxNdc, jyNdc, false, -100.0
      );
      gl.uniform1i(this.uAtom.uDrawMode, 0);
      gl.bindVertexArray(this.meshes.floor.vao);
      gl.drawElements(gl.TRIANGLES, this.meshes.floor.indexCount, this.meshes.floor.indexType, 0);
      drawCalls++;
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
    } else {
      gl.disable(gl.SCISSOR_TEST);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      this._lastOpaqueJx = jxNdc;
      this._lastOpaqueJy = jyNdc;

      this._bindAtomCommonUniforms(
        law, camera, equilibrium,
        camera.viewProj, camera.position,
        this.renderW, this.renderH,
        jxNdc, jyNdc, false, -100.0
      );
      drawCalls += this._drawSolidFieldAtoms(this.uAtom, ringAngle, true, true);

      // Early-Z Physical Sky (z = 1.0 -> shades ONLY uncovered sky pixels, 0% overdraw!)
      this._drawPhysicalSky(
        law, camera.forward, camera.right, camera.up,
        this.renderW, this.renderH, camera, this.vizMode
      );
      drawCalls++;
    }

    // ---- PASS 4a: Hardware Color+Depth Blit (opaqueFbo -> sceneFbo, zero feedback loop!) ----
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.opaqueTarget.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.sceneTarget.fbo);
    if (useScissor) {
      const sx = equilibrium.scissor[0];
      const sy = equilibrium.scissor[1];
      const sw = equilibrium.scissor[2];
      const sh = equilibrium.scissor[3];
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(sx, sy, sw, sh);
      gl.blitFramebuffer(
        sx, sy, sx + sw, sy + sh,
        sx, sy, sx + sw, sy + sh,
        gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT,
        gl.NEAREST
      );
    } else {
      gl.disable(gl.SCISSOR_TEST);
      gl.blitFramebuffer(
        0, 0, this.renderW, this.renderH,
        0, 0, this.renderW, this.renderH,
        gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT,
        gl.NEAREST
      );
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);

    // ---- PASS 4b: Displaced Analytical Causal Water Continuum (Hardware Depth Beer-Lambert + Planar Mirror!) ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneTarget.fbo);
    gl.viewport(0, 0, this.renderW, this.renderH);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.disable(gl.BLEND);

    gl.useProgram(this.progWater);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.opaqueTarget.colorTex);
    gl.uniform1i(this.uWater.uOpaqueColor, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.opaqueTarget.depthTex);
    gl.uniform1i(this.uWater.uOpaqueDepth, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.reflectTarget.colorTex);
    gl.uniform1i(this.uWater.uReflectTex, 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.radianceTarget.irradTex);
    gl.uniform1i(this.uWater.uRadianceIrrad, 3);

    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.radianceTarget.dirTex);
    gl.uniform1i(this.uWater.uRadianceDir, 4);

    gl.uniformMatrix4fv(this.uWater.uViewProj, false, camera.viewProj);
    gl.uniformMatrix4fv(this.uWater.uReflViewProj, false, this._reflViewProj);
    gl.uniform2f(this.uWater.uJitterNdc, jxNdc, jyNdc);
    gl.uniform1f(this.uWater.uTime, equilibrium.time);
    gl.uniform1f(this.uWater.uBreeze, law[9]);

    gl.uniform3fv(this.uWater.uCamPos, camera.position);
    gl.uniform4f(this.uWater.uViewport, this.renderW, this.renderH, camera.near, camera.pixelConeAngle);

    const showScissorOverlay =
      (state === ENGINE_STATES.ACTIVE_SCISSOR && equilibrium.scissorActive) || ringMoving ? 1.0 : 0.0;
    gl.uniform4f(this.uWater.uClipPlanes, camera.near, camera.far, equilibrium.time, showScissorOverlay);
    gl.uniform4f(this.uWater.uSun, law[0], law[1], law[2], law[3]);
    gl.uniform4f(this.uWater.uAtmo, law[4], law[5], law[6], law[7]);
    gl.uniform4f(this.uWater.uWaterRing, law[8], law[9], law[10], law[11]);
    gl.uniform4f(this.uWater.uModeParams, this.vizMode, this.reprojectionEnabled ? 0.0 : 1.0, this.quality, 0.0);

    const sx0 = equilibrium.scissor[0] / Math.max(this.renderW, 1);
    const sy0 = equilibrium.scissor[1] / Math.max(this.renderH, 1);
    const sx1 = (equilibrium.scissor[0] + equilibrium.scissor[2]) / Math.max(this.renderW, 1);
    const sy1 = (equilibrium.scissor[1] + equilibrium.scissor[3]) / Math.max(this.renderH, 1);
    gl.uniform4f(this.uWater.uScissorNorm, sx0, sy0, sx1, sy1);

    gl.uniform1i(this.uWater.uWaveCount, equilibrium.activeWaves);
    gl.uniform4fv(this.uWater['uWaveA[0]'], equilibrium.waveA);
    gl.uniform4fv(this.uWater['uWaveB[0]'], equilibrium.waveB);

    gl.bindVertexArray(this.meshes.water.vao);
    gl.drawElements(gl.TRIANGLES, this.meshes.water.indexCount, this.meshes.water.indexType, 0);
    drawCalls++;

    // ---- PASS 4c: Additive Volumetric Golden-Hour God-Rays from Persistent 3D World Radiance Cache ----
    if (this.vizMode === 0 && law[1] > 0.02 && law[5] > 0.0008) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);

      gl.useProgram(this.progGodRay);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.opaqueTarget.depthTex);
      gl.uniform1i(this.uGod.uDepthTex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.radianceTarget.irradTex);
      gl.uniform1i(this.uGod.uRadianceIrrad, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.radianceTarget.dirTex);
      gl.uniform1i(this.uGod.uRadianceDir, 2);

      gl.uniform3fv(this.uGod.uCamPos, camera.position);
      gl.uniform3fv(this.uGod.uCamForward, camera.forward);
      gl.uniform3fv(this.uGod.uCamRight, camera.right);
      gl.uniform3fv(this.uGod.uCamUp, camera.up);
      const tanHalfFov = Math.tan(camera.fovDeg * DEG2RAD * 0.5);
      gl.uniform4f(this.uGod.uViewport, this.renderW, this.renderH, tanHalfFov, camera.aspect);
      gl.uniform4f(this.uGod.uClipPlanes, camera.near, camera.far, this.frameCounter, 0.0);
      gl.uniform4f(this.uGod.uSun, law[0], law[1], law[2], law[3]);
      gl.uniform4f(this.uGod.uAtmo, law[4], law[5], law[6], law[7]);
      this._drawFullscreen();
      drawCalls++;

      gl.disable(gl.BLEND);
      gl.depthMask(true);
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    // ---- PASS 5: Ghost-Free Cold SSAA Convergence (ZERO extra pass during Active Motion!) ----
    let activeHdrTex;
    if (useScissor) {
      // In-place scissor update into CURRENT converged accumTarget!
      const dstAccum = this.accumTargets[this.accumPing];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dstAccum.fbo);
      gl.viewport(0, 0, this.renderW, this.renderH);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(
        equilibrium.scissor[0],
        equilibrium.scissor[1],
        equilibrium.scissor[2],
        equilibrium.scissor[3]
      );
      gl.useProgram(this.progConverge);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneTarget.colorTex);
      gl.uniform1i(this.uConv.uCurrentFrame, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
      gl.uniform1i(this.uConv.uPrevAccum, 1);
      gl.uniform1f(this.uConv.uBlendWeight, 1.0);
      this._drawFullscreen();
      drawCalls++;
      gl.disable(gl.SCISSOR_TEST);
      activeHdrTex = dstAccum.tex;
    } else if (state === ENGINE_STATES.CONVERGING) {
      const prevAccum = this.accumTargets[this.accumPing];
      const nextPing = 1 - this.accumPing;
      const nextAccum = this.accumTargets[nextPing];
      const blendWeight =
        equilibrium.convergenceFrame > 1 ? 1.0 / equilibrium.convergenceFrame : 1.0;

      gl.bindFramebuffer(gl.FRAMEBUFFER, nextAccum.fbo);
      gl.viewport(0, 0, this.renderW, this.renderH);
      gl.useProgram(this.progConverge);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneTarget.colorTex);
      gl.uniform1i(this.uConv.uCurrentFrame, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, prevAccum.tex);
      gl.uniform1i(this.uConv.uPrevAccum, 1);
      gl.uniform1f(this.uConv.uBlendWeight, blendWeight);
      this._drawFullscreen();
      drawCalls++;

      this.accumPing = nextPing;
      this._hasConvergedAccum = true;
      activeHdrTex = nextAccum.tex;
    } else {
      // ACTIVE_MOTION / Full-frame dynamic: feed sceneTarget DIRECTLY into Bloom+AgX (saves 1 full HDR pass!)
      this._hasConvergedAccum = false;
      activeHdrTex = this.sceneTarget.colorTex;
    }

    // ---- PASS 6: Dual-Filter Kawase Optical Bloom + AgX Cinema Composite + RCAS Sharpening ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomHalfA.fbo);
    gl.viewport(0, 0, this.bloomHalfA.w, this.bloomHalfA.h);
    gl.useProgram(this.progBloomPre);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, activeHdrTex);
    gl.uniform1i(this.uBloomPre.uSource, 0);
    gl.uniform2f(this.uBloomPre.uTexelSize, 1.0 / this.renderW, 1.0 / this.renderH);
    this._drawFullscreen();
    drawCalls++;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomQuarter.fbo);
    gl.viewport(0, 0, this.bloomQuarter.w, this.bloomQuarter.h);
    gl.useProgram(this.progBloomBlur);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomHalfA.tex);
    gl.uniform1i(this.uBloomBlur.uSource, 0);
    gl.uniform2f(this.uBloomBlur.uTexelSize, 1.0 / this.bloomHalfA.w, 1.0 / this.bloomHalfA.h);
    gl.uniform1f(this.uBloomBlur.uSpread, 1.25);
    this._drawFullscreen();
    drawCalls++;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomHalfB.fbo);
    gl.viewport(0, 0, this.bloomHalfB.w, this.bloomHalfB.h);
    gl.useProgram(this.progBloomBlur);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomQuarter.tex);
    gl.uniform1i(this.uBloomBlur.uSource, 0);
    gl.uniform2f(this.uBloomBlur.uTexelSize, 1.0 / this.bloomQuarter.w, 1.0 / this.bloomQuarter.h);
    gl.uniform1f(this.uBloomBlur.uSpread, 1.6);
    this._drawFullscreen();
    drawCalls++;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvasW, this.canvasH);
    gl.useProgram(this.progComposite);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, activeHdrTex);
    gl.uniform1i(this.uComp.uSceneHdr, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.bloomHalfB.tex);
    gl.uniform1i(this.uComp.uBloom, 1);
    gl.uniform2f(this.uComp.uTexelSize, 1.0 / this.renderW, 1.0 / this.renderH);
    gl.uniform1f(this.uComp.uExposure, law[6]);
    gl.uniform1f(this.uComp.uBloomStrength, this.bloomStrength);
    gl.uniform1i(this.uComp.uVizMode, this.vizMode);
    this._drawFullscreen();
    drawCalls++;

    if (activeQuery) {
      gl.endQuery(this.extTimerQuery.TIME_ELAPSED_EXT);
      this._pendingQueries.push(activeQuery);
    }

    camera.hasValidHistory = true;
    this.frameCounter++;
    radianceCache.recordCameraRead(camera.isMoving);

    return drawCalls;
  }

  dispose() {
    const gl = this.gl;
    this._destroyViewportTargets();
    if (this.radianceTarget) {
      gl.deleteFramebuffer(this.radianceTarget.fbo);
      gl.deleteTexture(this.radianceTarget.irradTex);
      gl.deleteTexture(this.radianceTarget.dirTex);
    }
    if (this.shadowTarget) {
      gl.deleteFramebuffer(this.shadowTarget.fbo);
      gl.deleteTexture(this.shadowTarget.depthTex);
    }
    for (const key of Object.keys(this.meshes)) {
      const m = this.meshes[key];
      gl.deleteVertexArray(m.vao);
      gl.deleteBuffer(m.vbo);
      gl.deleteBuffer(m.ibo);
      if (m.instVbo) gl.deleteBuffer(m.instVbo);
    }
    gl.deleteTexture(this.dummyTex);
    gl.deleteVertexArray(this.emptyVao);
    for (const p of [
      this.progRadiance,
      this.progShadow,
      this.progAtom,
      this.progWater,
      this.progSky,
      this.progGodRay,
      this.progConverge,
      this.progBloomPre,
      this.progBloomBlur,
      this.progComposite,
    ]) {
      gl.deleteProgram(p);
    }
    for (const q of [...this._timerQueries, ...this._pendingQueries]) {
      gl.deleteQuery(q);
    }
  }
}
