// KRYX v0.7 — Shared WebGL2 Resource & Shader Program Utilities
// Extracted from the renderer so custom SDK pipelines can reuse robust, tested
// shader compilation, texture allocation and context-local program caching.

const programCaches = new WeakMap();

function getGLProgramCache(gl) {
  let cache = programCaches.get(gl);
  if (!cache) {
    cache = new Map();
    programCaches.set(gl, cache);
  }
  return cache;
}

export function compileShader(gl, type, source, label) {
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

export function linkProgram(gl, vertSrc, fragSrc, label) {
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

/**
 * Acquire a context-local shared program. The key includes both shader sources,
 * so two different programs may safely use the same human-readable label.
 */
export function acquireProgram(gl, vertSrc, fragSrc, label) {
  const cache = getGLProgramCache(gl);
  let records = cache.get(label);
  if (!records) {
    records = [];
    cache.set(label, records);
  }
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (record.vertSrc === vertSrc && record.fragSrc === fragSrc) {
      record.refs++;
      return record.program;
    }
  }

  const program = linkProgram(gl, vertSrc, fragSrc, label);
  records.push({ program, vertSrc, fragSrc, refs: 1 });
  return program;
}

export function releaseProgram(gl, program, disposeGpu = true) {
  const cache = getGLProgramCache(gl);
  for (const [label, records] of cache) {
    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      if (record.program !== program) continue;
      record.refs--;
      if (record.refs <= 0) {
        if (disposeGpu) gl.deleteProgram(program);
        records.splice(i, 1);
        if (records.length === 0) cache.delete(label);
      }
      return;
    }
  }
}

export function releaseAllPrograms(gl) {
  const cache = getGLProgramCache(gl);
  for (const records of cache.values()) {
    for (const { program } of records) gl.deleteProgram(program);
  }
  cache.clear();
}

export function getUniformLocations(gl, prog, names) {
  const out = {};
  for (let i = 0; i < names.length; i++) {
    out[names[i]] = gl.getUniformLocation(prog, names[i]);
  }
  return out;
}

export function createTexture2D(gl, width, height, internalFormat, format, type, options = {}) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const filter = options.filter ?? gl.LINEAR;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, options.minFilter ?? filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, options.magFilter ?? filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, options.wrapS ?? gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, options.wrapT ?? gl.CLAMP_TO_EDGE);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    internalFormat,
    width,
    height,
    0,
    format,
    type,
    options.data ?? null
  );
  return tex;
}

export function createTexture2DArray(gl, width, height, layers, options = {}) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
  gl.texImage3D(
    gl.TEXTURE_2D_ARRAY,
    0,
    options.internalFormat ?? gl.RGBA8,
    width,
    height,
    layers,
    0,
    options.format ?? gl.RGBA,
    options.type ?? gl.UNSIGNED_BYTE,
    options.data ?? null
  );
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, options.minFilter ?? gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, options.magFilter ?? gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, options.wrapS ?? gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, options.wrapT ?? gl.REPEAT);
  return tex;
}

export function maxAnisotropy(gl, extAniso, requested = 4) {
  if (!extAniso) return 1;
  const hardware = gl.getParameter(extAniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1;
  return Math.max(1, Math.min(requested, hardware));
}

export function deleteTexture(gl, texture) {
  if (texture) gl.deleteTexture(texture);
}

export function deleteFramebuffer(gl, framebuffer) {
  if (framebuffer) gl.deleteFramebuffer(framebuffer);
}

export function deleteRenderbuffer(gl, renderbuffer) {
  if (renderbuffer) gl.deleteRenderbuffer(renderbuffer);
}
/**
 * Upload an ImageBitmap/HTMLImage/canvas (or a { source, width, height } wrapper)
 * into a managed WebGL2 texture descriptor. Caller owns GPU lifetime and can
 * pass the result to TextureCache; owned textures are released on eviction.
 */
export function createTextureFromSource(gl, source, options = {}) {
  const raw = source?.source ?? source;
  const width = Math.max(1, options.width ?? source?.width ?? raw?.naturalWidth ?? raw?.videoWidth ?? raw?.width ?? 1);
  const height = Math.max(1, options.height ?? source?.height ?? raw?.naturalHeight ?? raw?.videoHeight ?? raw?.height ?? 1);
  const bytes = Math.max(0, options.bytes ?? Math.round(width * height * 4 * (options.mipmaps === false ? 1 : 4 / 3)));
  const tex = gl.createTexture();
  if (!tex) throw new Error('KRYX could not allocate a WebGL texture');

  const flipY = options.flipY === true;
  const premultiply = options.premultiplyAlpha === true;
  try {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (typeof gl.pixelStorei === 'function') {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY ? 1 : 0);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply ? 1 : 0);
    }
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      options.internalFormat ?? gl.RGBA8,
      options.format ?? gl.RGBA,
      options.type ?? gl.UNSIGNED_BYTE,
      raw
    );
    const mipmaps = options.mipmaps !== false;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, options.minFilter ?? (mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, options.magFilter ?? gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, options.wrapS ?? gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, options.wrapT ?? gl.CLAMP_TO_EDGE);
    if (mipmaps) gl.generateMipmap(gl.TEXTURE_2D);
    if (options.anisotropy > 1 && options.extAniso) {
      gl.texParameterf(
        gl.TEXTURE_2D,
        options.extAniso.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(options.anisotropy, gl.getParameter(options.extAniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1)
      );
    }
  } catch (error) {
    gl.deleteTexture(tex);
    throw error;
  } finally {
    if (typeof gl.pixelStorei === 'function') {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    }
  }

  return { texture: tex, width, height, bytes, ownedTexture: true };
}
