// KRYX WebGL2 Multi-Pass Continuum Renderer
// Passes:
//   Pass 1: Persistent 3D World Radiance Cache (512x256 RGBA16F x 2 MRT -> 0 ms on camera move!)
//   Pass 2: Decoupled Camera-Reader + Analytical BVH + Sparse 2x2 Reprojection + Active Scissor (R11F_G11F_B10F + RGBA16F)
//   Pass 3: Ghost-Free Cold Convergence Accumulator (in-place scissor write with zero feedback loop)
//   Pass 4: 3-Stage Dual-Filter Kawase Optical Bloom + AgX Cinema Composite + RCAS Sharpening

import { FULLSCREEN_VERT } from '../shaders/common.glsl.js';
import { RADIANCE_CACHE_FRAG } from '../shaders/radiance-cache.glsl.js';
import { CAMERA_READER_FRAG } from '../shaders/camera-reader.glsl.js';
import { CONVERGE_FRAG } from '../shaders/converge.glsl.js';
import {
  BLOOM_PREFILTER_FRAG,
  BLOOM_BLUR_FRAG,
  COMPOSITE_AGX_FRAG,
} from '../shaders/post.glsl.js';
import { RADIANCE_GRID } from '../core/radiance.js';
import { ENGINE_STATES } from '../core/equilibrium.js';
import { halton, DEG2RAD } from '../core/math.js';

export const QUALITY_PRESETS = Object.freeze([
  { id: 0, name: 'Eco / Cold',   renderScale: 0.65, maxDpr: 1.0, maxPixels: 520_000,   maxConvergence: 8 },
  { id: 1, name: 'Balanced',     renderScale: 0.82, maxDpr: 1.5, maxPixels: 1_050_000, maxConvergence: 12 },
  { id: 2, name: 'Ultra Cinema', renderScale: 1.00, maxDpr: 2.0, maxPixels: 2_073_600, maxConvergence: 14 },
]);

export const VIZ_MODES = Object.freeze([
  { id: 0, name: 'Cinema (AgX)',    short: 'Cinema' },
  { id: 1, name: 'Radiance Cache',  short: 'GI Cache' },
  { id: 2, name: 'Reprojection',    short: 'Reproj' },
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

    // GPU Vendor/Renderer strings (when available)
    const dbgInfo = gl.getExtension('WEBGL_debug_renderer_info');
    this.gpuRendererName = dbgInfo
      ? gl.getParameter(dbgInfo.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER);

    this.emptyVao = gl.createVertexArray();
    this.dummyTex = this._create1x1DummyTexture();

    // Compile all 6 GPU programs
    this.progRadiance  = this._createProgram(FULLSCREEN_VERT, RADIANCE_CACHE_FRAG, 'RadianceCache');
    this.progReader    = this._createProgram(FULLSCREEN_VERT, CAMERA_READER_FRAG, 'CameraReader');
    this.progConverge  = this._createProgram(FULLSCREEN_VERT, CONVERGE_FRAG, 'Converge');
    this.progBloomPre  = this._createProgram(FULLSCREEN_VERT, BLOOM_PREFILTER_FRAG, 'BloomPrefilter');
    this.progBloomBlur = this._createProgram(FULLSCREEN_VERT, BLOOM_BLUR_FRAG, 'BloomBlur');
    this.progComposite = this._createProgram(FULLSCREEN_VERT, COMPOSITE_AGX_FRAG, 'CompositeAgX');

    this._cacheUniformLocations();

    // Create fixed Persistent 3D World Radiance Cache FBO (512 x 256 x 2 MRT)
    this.radianceTarget = this._createRadianceFBO();

    // Resolution-dependent FBOs (created in resize)
    this.renderW = 0;
    this.renderH = 0;
    this.canvasW = 0;
    this.canvasH = 0;
    this.readerTargets = [null, null];
    this.accumTargets = [null, null];
    this.bloomHalfA = null;
    this.bloomQuarter = null;
    this.bloomHalfB = null;

    this.readerPing = 0;
    this.accumPing = 0;
    this.frameCounter = 0;
    this.quality = 1;
    this.vizMode = 0;
    this.reprojectionEnabled = true;
    this.bloomStrength = 0.16;

    // Asynchronous GPU timer query ring (4 queries -> 0 pipeline stalls!)
    this._timerQueries = [];
    this._pendingQueries = [];
    this.lastGpuMs = -1;
    if (this.extTimerQuery) {
      for (let i = 0; i < 4; i++) {
        this._timerQueries.push(gl.createQuery());
      }
    }

    this.vramBytes = this.radianceTarget.vramBytes;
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
    this.uRead = loc(this.progReader, [
      'uRadianceIrrad', 'uRadianceDir', 'uPrevColor', 'uPrevGeom',
      'uCamPos', 'uCamForward', 'uCamRight', 'uCamUp', 'uPrevCamPos',
      'uViewProj', 'uPrevViewProj',
      'uViewport', 'uFrameParams', 'uModeParams', 'uScissorNorm',
      'uSun', 'uAtmo', 'uWaterRing',
      'uWaveCount', 'uWaveA[0]', 'uWaveB[0]',
    ]);
    this.uConv = loc(this.progConverge, ['uCurrentFrame', 'uPrevAccum', 'uBlendWeight']);
    this.uBloomPre = loc(this.progBloomPre, ['uSource', 'uTexelSize']);
    this.uBloomBlur = loc(this.progBloomBlur, ['uSource', 'uTexelSize', 'uSpread']);
    this.uComp = loc(this.progComposite, [
      'uSceneHdr', 'uBloom', 'uTexelSize', 'uExposure', 'uBloomStrength', 'uVizMode',
    ]);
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
      // Packed 32-bit HDR float (4 B/px): HALF the VRAM & memory bandwidth of RGBA16F!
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
    } else if (kind === 'geom16') {
      if (this.hasHalfFloatFBO) {
        internalFormat = gl.RGBA16F;
        format = gl.RGBA;
        type = gl.HALF_FLOAT;
        filter = gl.NEAREST;
        bpp = 8;
      } else {
        filter = gl.NEAREST;
      }
    }

    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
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

  _createMRTTarget(w, h) {
    const gl = this.gl;
    const fbo = gl.createFramebuffer();
    const col = this._createTexture(w, h, 'hdr11');
    const geom = this._createTexture(w, h, 'geom16');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, col.tex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, geom.tex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, colorTex: col.tex, geomTex: geom.tex, vramBytes: col.bytes + geom.bytes };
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
    const delMRT = (t) => {
      if (!t) return;
      gl.deleteFramebuffer(t.fbo);
      gl.deleteTexture(t.colorTex);
      gl.deleteTexture(t.geomTex);
    };
    const delSingle = (t) => {
      if (!t) return;
      gl.deleteFramebuffer(t.fbo);
      gl.deleteTexture(t.tex);
    };
    delMRT(this.readerTargets[0]);
    delMRT(this.readerTargets[1]);
    delSingle(this.accumTargets[0]);
    delSingle(this.accumTargets[1]);
    delSingle(this.bloomHalfA);
    delSingle(this.bloomQuarter);
    delSingle(this.bloomHalfB);
    this.readerTargets = [null, null];
    this.accumTargets = [null, null];
    this.bloomHalfA = null;
    this.bloomQuarter = null;
    this.bloomHalfB = null;
  }

  resize(cssWidth, cssHeight, devicePixelRatio = 1) {
    const preset = QUALITY_PRESETS[this.quality] || QUALITY_PRESETS[1];
    const dpr = Math.min(Math.max(devicePixelRatio || 1, 1), preset.maxDpr);
    const cw = Math.max(64, Math.floor(cssWidth * dpr));
    const ch = Math.max(64, Math.floor(cssHeight * dpr));

    // Apply quality renderScale + smart Retina/4K pixel ceiling (Pass 4 RCAS outputs crisp native Retina!)
    let rw = Math.max(64, Math.floor(cw * preset.renderScale));
    let rh = Math.max(64, Math.floor(ch * preset.renderScale));
    const pixels = rw * rh;
    if (preset.maxPixels && pixels > preset.maxPixels) {
      const s = Math.sqrt(preset.maxPixels / pixels);
      rw = Math.max(64, Math.floor(rw * s));
      rh = Math.max(64, Math.floor(rh * s));
    }

    if (cw === this.canvasW && ch === this.canvasH && rw === this.renderW && rh === this.renderH) {
      return false;
    }

    this.canvasW = cw;
    this.canvasH = ch;
    this.renderW = rw;
    this.renderH = rh;
    this.canvas.width = cw;
    this.canvas.height = ch;

    this._destroyViewportTargets();
    this.readerTargets[0] = this._createMRTTarget(rw, rh);
    this.readerTargets[1] = this._createMRTTarget(rw, rh);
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
      this.readerTargets[0].vramBytes +
      this.readerTargets[1].vramBytes +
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

  /**
   * Execute one frame of the KRYX pipeline.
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

    // Poll async GPU timer query without blocking
    this._pollGpuTimer();
    let activeQuery = null;
    if (this.extTimerQuery && this._timerQueries.length > 0) {
      activeQuery = this._timerQueries.pop();
      gl.beginQuery(this.extTimerQuery.TIME_ELAPSED_EXT, activeQuery);
    }

    const law = sceneDNA.lawBuffer;

    // ---- PASS 1: Persistent 3D World Radiance Cache (Runs ONLY on world/sun delta, 0 ms on camera move!) ----
    const bakeRect = radianceCache.consumeBakeRect();
    if (bakeRect) {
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

    // If camera is still & active scissor covers 0 pixels (offscreen wave), skip directly!
    if (state === ENGINE_STATES.ACTIVE_SCISSOR &&
        equilibrium.scissorActive &&
        (equilibrium.scissor[2] <= 0 || equilibrium.scissor[3] <= 0)) {
      if (activeQuery) {
        gl.endQuery(this.extTimerQuery.TIME_ELAPSED_EXT);
        this._pendingQueries.push(activeQuery);
      }
      return drawCalls;
    }

    // ---- PASS 2: Decoupled Camera-Reader + Analytical BVH + Sparse 2x2 Reprojection + Active Scissor ----
    const readPrev = this.readerTargets[1 - this.readerPing];
    const readCurr = this.readerTargets[this.readerPing];

    const useReproj =
      this.reprojectionEnabled &&
      state === ENGINE_STATES.ACTIVE_MOTION &&
      camera.hasValidHistory;

    const useScissor =
      state === ENGINE_STATES.ACTIVE_SCISSOR &&
      equilibrium.scissorActive &&
      this.vizMode !== 3; // In Equilibrium X-Ray mode we draw full frame so user sees live cyan scissor outline cleanly!

    gl.bindFramebuffer(gl.FRAMEBUFFER, readCurr.fbo);
    gl.viewport(0, 0, this.renderW, this.renderH);
    if (useScissor) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(
        equilibrium.scissor[0],
        equilibrium.scissor[1],
        equilibrium.scissor[2],
        equilibrium.scissor[3]
      );
    } else {
      gl.disable(gl.SCISSOR_TEST);
    }

    gl.useProgram(this.progReader);

    // Bind textures
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.radianceTarget.irradTex);
    gl.uniform1i(this.uRead.uRadianceIrrad, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.radianceTarget.dirTex);
    gl.uniform1i(this.uRead.uRadianceDir, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, readPrev.colorTex);
    gl.uniform1i(this.uRead.uPrevColor, 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, readPrev.geomTex);
    gl.uniform1i(this.uRead.uPrevGeom, 3);

    // Camera uniforms
    gl.uniform3fv(this.uRead.uCamPos, camera.position);
    gl.uniform3fv(this.uRead.uCamForward, camera.forward);
    gl.uniform3fv(this.uRead.uCamRight, camera.right);
    gl.uniform3fv(this.uRead.uCamUp, camera.up);
    gl.uniform3fv(this.uRead.uPrevCamPos, camera.prevPosition);
    gl.uniformMatrix4fv(this.uRead.uViewProj, false, camera.viewProj);
    gl.uniformMatrix4fv(this.uRead.uPrevViewProj, false, camera.prevViewProj);

    const tanHalfFov = Math.tan(camera.fovDeg * DEG2RAD * 0.5);
    gl.uniform4f(this.uRead.uViewport, this.renderW, this.renderH, tanHalfFov, camera.pixelConeAngle);

    // Halton subpixel jitter during static Cold Convergence (0 during motion & active scissor)
    let jx = 0.0;
    let jy = 0.0;
    if (state === ENGINE_STATES.CONVERGING && equilibrium.convergenceFrame > 1) {
      jx = halton(equilibrium.convergenceFrame, 2) - 0.5;
      jy = halton(equilibrium.convergenceFrame, 3) - 0.5;
    }
    gl.uniform4f(this.uRead.uFrameParams, equilibrium.time, this.frameCounter, jx, jy);

    const showScissorOverlay =
      (state === ENGINE_STATES.ACTIVE_SCISSOR && equilibrium.scissorActive) ||
      (sceneDNA.ringSpinSpeed > 1e-4) ? 1.0 : 0.0;
    gl.uniform4f(this.uRead.uModeParams, this.vizMode, useReproj ? 1.0 : 0.0, this.quality, showScissorOverlay);

    const sx0 = equilibrium.scissor[0] / Math.max(this.renderW, 1);
    const sy0 = equilibrium.scissor[1] / Math.max(this.renderH, 1);
    const sx1 = (equilibrium.scissor[0] + equilibrium.scissor[2]) / Math.max(this.renderW, 1);
    const sy1 = (equilibrium.scissor[1] + equilibrium.scissor[3]) / Math.max(this.renderH, 1);
    gl.uniform4f(this.uRead.uScissorNorm, sx0, sy0, sx1, sy1);

    // World DNA & Causal Waves
    gl.uniform4f(this.uRead.uSun, law[0], law[1], law[2], law[3]);
    gl.uniform4f(this.uRead.uAtmo, law[4], law[5], law[6], law[7]);
    gl.uniform4f(this.uRead.uWaterRing, law[8], law[9], law[10], law[11]);

    gl.uniform1i(this.uRead.uWaveCount, equilibrium.activeWaves);
    gl.uniform4fv(this.uRead['uWaveA[0]'], equilibrium.waveA);
    gl.uniform4fv(this.uRead['uWaveB[0]'], equilibrium.waveB);

    this._drawFullscreen();
    drawCalls++;
    gl.disable(gl.SCISSOR_TEST);

    // ---- PASS 3: Ghost-Free Cold Convergence Accumulator ----
    let activeAccumTex;
    gl.useProgram(this.progConverge);
    gl.viewport(0, 0, this.renderW, this.renderH);

    if (useScissor) {
      // In-place scissor update into CURRENT accumTarget (zero feedback loop: bind dummyTex to uPrevAccum!)
      const dstAccum = this.accumTargets[this.accumPing];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dstAccum.fbo);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(
        equilibrium.scissor[0],
        equilibrium.scissor[1],
        equilibrium.scissor[2],
        equilibrium.scissor[3]
      );
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, readCurr.colorTex);
      gl.uniform1i(this.uConv.uCurrentFrame, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
      gl.uniform1i(this.uConv.uPrevAccum, 1);
      gl.uniform1f(this.uConv.uBlendWeight, 1.0);
      this._drawFullscreen();
      drawCalls++;
      gl.disable(gl.SCISSOR_TEST);
      activeAccumTex = dstAccum.tex;
    } else {
      const prevAccum = this.accumTargets[this.accumPing];
      const nextPing = 1 - this.accumPing;
      const nextAccum = this.accumTargets[nextPing];
      const blendWeight =
        state === ENGINE_STATES.CONVERGING && equilibrium.convergenceFrame > 1
          ? 1.0 / equilibrium.convergenceFrame
          : 1.0;

      gl.bindFramebuffer(gl.FRAMEBUFFER, nextAccum.fbo);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, readCurr.colorTex);
      gl.uniform1i(this.uConv.uCurrentFrame, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, prevAccum.tex);
      gl.uniform1i(this.uConv.uPrevAccum, 1);
      gl.uniform1f(this.uConv.uBlendWeight, blendWeight);
      this._drawFullscreen();
      drawCalls++;

      this.accumPing = nextPing;
      activeAccumTex = nextAccum.tex;
    }

    // ---- PASS 4: Dual-Filter Kawase Optical Bloom + AgX Cinema Composite ----
    // 4a: Prefilter -> half-res
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomHalfA.fbo);
    gl.viewport(0, 0, this.bloomHalfA.w, this.bloomHalfA.h);
    gl.useProgram(this.progBloomPre);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, activeAccumTex);
    gl.uniform1i(this.uBloomPre.uSource, 0);
    gl.uniform2f(this.uBloomPre.uTexelSize, 1.0 / this.renderW, 1.0 / this.renderH);
    this._drawFullscreen();
    drawCalls++;

    // 4b: Kawase Downsample -> quarter-res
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

    // 4c: Kawase Upsample -> half-res B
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

    // 4d: Final AgX Filmic Composite + RCAS Sharpening -> Screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvasW, this.canvasH);
    gl.useProgram(this.progComposite);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, activeAccumTex);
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

    // Advance history ping-pong only on full-screen Camera-Reader passes
    if (!useScissor) {
      this.readerPing = 1 - this.readerPing;
      camera.hasValidHistory = true;
    }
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
    gl.deleteTexture(this.dummyTex);
    gl.deleteVertexArray(this.emptyVao);
    for (const p of [
      this.progRadiance,
      this.progReader,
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
