// KRYX v0.7 — Zero-Dependency LRU, Texture & GPU Resource Caching
// Provides deterministic byte-budgeted caching for decoded images, GPU textures,
// procedural material arrays, render targets, and async loader de-duplication.

import { createTextureFromSource } from './gl-utils.js';

function nowTick() {
  return (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? performance.now()
    : Date.now();
}

export function estimateTextureBytes(width, height, depth = 1, bytesPerPixel = 4, mipmaps = true) {
  const w = Math.max(1, width | 0);
  const h = Math.max(1, height | 0);
  const d = Math.max(1, depth | 0);
  return Math.round(w * h * d * Math.max(1, bytesPerPixel) * (mipmaps ? 4 / 3 : 1));
}

/**
 * Byte-budgeted LRU with reference pinning and deterministic eviction callbacks.
 * `onEvict({ key, value, bytes, reason })` can release GPU resources.
 */
export class LruCache {
  constructor(options = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 128);
    this.maxBytes = Math.max(0, options.maxBytes ?? 64 * 1024 * 1024);
    this.onEvict = typeof options.onEvict === 'function' ? options.onEvict : null;
    this.entries = new Map();
    this.bytes = 0;
    this.evictions = 0;
    this.clock = 0;
  }

  get size() {
    return this.entries.size;
  }

  get byteLength() {
    return this.bytes;
  }

  has(key) {
    return this.entries.has(key);
  }

  peek(key) {
    const entry = this.entries.get(key);
    return entry ? entry.value : undefined;
  }

  get(key) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    entry.lastUsed = ++this.clock;
    // Map insertion order is the eviction order.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key, value, options = {}) {
    const opts = typeof options === 'number' ? { bytes: options } : options;
    const bytes = Math.max(0, opts.bytes ?? opts.size ?? value?.bytes ?? 0);
    const refs = Math.max(0, opts.refs ?? 0);

    if (this.entries.has(key)) {
      this._deleteEntry(key, 'replace');
    }

    const entry = {
      key,
      value,
      bytes,
      refs,
      lastUsed: ++this.clock,
      createdAt: nowTick(),
    };
    this.entries.set(key, entry);
    this.bytes += bytes;
    this._evict();
    return value;
  }

  acquire(key, factory, options = {}) {
    let entry = this.entries.get(key);
    if (entry) {
      entry.refs++;
      entry.lastUsed = ++this.clock;
      this.entries.delete(key);
      this.entries.set(key, entry);
      return entry.value;
    }
    const value = typeof factory === 'function' ? factory() : factory;
    if (value === undefined || value === null) return value;
    this.set(key, value, { ...options, refs: Math.max(1, options.refs ?? 1) });
    entry = this.entries.get(key);
    // If maxBytes is smaller than this resource, keep the explicitly acquired
    // resource alive instead of silently dropping a pinned handle.
    if (!entry) {
      this.entries.set(key, {
        key,
        value,
        bytes: Math.max(0, options.bytes ?? options.size ?? value?.bytes ?? 0),
        refs: 1,
        lastUsed: ++this.clock,
        createdAt: nowTick(),
      });
    }
    return value;
  }

  release(key) {
    const entry = this.entries.get(key);
    if (!entry) return false;
    if (entry.refs > 0) entry.refs--;
    if (entry.refs === 0 && (this.bytes > this.maxBytes || this.entries.size > this.maxEntries)) {
      this._evict();
    }
    return true;
  }

  delete(key, reason = 'delete') {
    return this._deleteEntry(key, reason);
  }

  clear(reason = 'clear') {
    if (this.entries.size === 0) return;
    const keys = [...this.entries.keys()];
    for (const key of keys) this._deleteEntry(key, reason);
  }

  resize({ maxBytes = this.maxBytes, maxEntries = this.maxEntries } = {}) {
    this.maxBytes = Math.max(0, maxBytes);
    this.maxEntries = Math.max(1, maxEntries);
    this._evict();
  }

  trim(targetBytes = this.maxBytes) {
    this._evict(Math.max(0, targetBytes));
  }

  _deleteEntry(key, reason) {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
    this.bytes = Math.max(0, this.bytes - entry.bytes);
    if (this.onEvict) {
      this.onEvict({ key, value: entry.value, bytes: entry.bytes, reason });
    }
    if (reason === 'evict') this.evictions++;
    return true;
  }

  _evict(targetBytes = this.maxBytes) {
    if (this.entries.size === 0) return;
    for (const [key, entry] of this.entries) {
      if (this.bytes <= targetBytes && this.entries.size <= this.maxEntries) break;
      if (entry.refs > 0) continue;
      this._deleteEntry(key, 'evict');
    }
  }

  getStats() {
    return {
      entries: this.entries.size,
      bytes: this.bytes,
      maxBytes: this.maxBytes,
      maxEntries: this.maxEntries,
      evictions: this.evictions,
    };
  }
}

/**
 * Texture/image cache with async in-flight de-duplication.
 * Works with any value type; WebGL textures/ImageBitmaps can be disposed through onEvict.
 */
export class TextureCache extends LruCache {
  constructor(options = {}) {
    const gl = options.gl && typeof options.gl.createTexture === 'function' ? options.gl : null;
    const cacheOptions = { ...options };
    const userOnEvict = typeof options.onEvict === 'function' ? options.onEvict : null;
    delete cacheOptions.gl;
    cacheOptions.onEvict = (entry) => {
      const value = entry?.value;
      if (this.disposalEnabled === false) {
        // Context restoration invalidates all GPU handles. Still release
        // CPU-side decoders, but never call WebGL delete on foreign handles.
        if (value && typeof value.close === 'function') value.close();
        return;
      }
      if (value) {
        if (typeof value.dispose === 'function') value.dispose();
        else if (value.ownedTexture && value.texture && gl) gl.deleteTexture(value.texture);
        else if (typeof value.close === 'function') value.close();
      }
      if (userOnEvict) userOnEvict(entry);
    };
    super(cacheOptions);
    this.gl = gl;
    this.disposalEnabled = true;
    this.inFlight = new Map();
    this._generation = 0;
    this.hits = 0;
    this.misses = 0;
    this.loads = 0;
  }

  get(key) {
    const value = super.get(key);
    if (value === undefined) this.misses++;
    else this.hits++;
    return value;
  }

  getOrCreate(key, factory, options = {}) {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const value = typeof factory === 'function' ? factory() : factory;
    if (value === undefined || value === null) return value;
    return this.set(key, value, options);
  }

  async load(key, loader, options = {}) {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    if (this.inFlight.has(key)) return this.inFlight.get(key);

    this.loads++;
    const generation = this._generation;
    const promise = Promise.resolve()
      .then(() => (typeof loader === 'function' ? loader() : loader))
      .then((value) => {
        // A clear() during an async load invalidates the in-flight result.
        // This prevents stale decoded textures from repopulating a disposed
        // cache or crossing a WebGL context-restoration epoch.
        if (generation === this._generation && value !== undefined && value !== null) {
          this.set(key, value, options);
        }
        return value;
      })
      .finally(() => {
        if (this.inFlight.get(key) === promise) this.inFlight.delete(key);
      });
    this.inFlight.set(key, promise);
    return promise;
  }

  /**
   * Pin an already decoded image/canvas as a GPU texture in the cache.
   * Each acquisition must be paired with release(key).
   */
  acquireTexture(key, source, options = {}) {
    if (!this.gl) throw new Error('TextureCache.acquireTexture requires a WebGL2 context');
    if (this.entries.has(key)) return this.acquire(key, null);
    const descriptor = createTextureFromSource(this.gl, source, options);
    return this.acquire(key, descriptor, { bytes: descriptor.bytes });
  }

  /**
   * Load, decode, upload and cache a GPU texture with async de-duplication.
   * The decoded ImageBitmap is closed after upload; only GPU bytes remain.
   */
  async loadTexture(url, options = {}) {
    if (!this.gl) throw new Error('TextureCache.loadTexture requires a WebGL2 context');
    const key = options.key ?? `gpu:${url}`;
    return this.load(key, async () => {
      const decoded = await this._decodeImage(url, options);
      try {
        return createTextureFromSource(this.gl, decoded, options);
      } finally {
        if (options.keepDecoded !== true && decoded && typeof decoded.close === 'function') decoded.close();
      }
    }, options);
  }

  /**
   * Browser helper: fetch -> Blob -> ImageBitmap (or HTMLImageElement fallback).
   * Object URLs are revoked immediately after decode to avoid leaks.
   */
  async loadImage(url, options = {}) {
    return this.load(url, () => this._decodeImage(url, options), options);
  }

  async _decodeImage(url, options = {}) {
      if (typeof fetch !== 'function') throw new Error('TextureCache.loadImage requires fetch()');
      const response = await fetch(url, options.fetchOptions);
      if (!response.ok) throw new Error(`Texture fetch failed (${response.status}): ${url}`);
      const blob = await response.blob();
      if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(blob, {
          premultiplyAlpha: options.premultiplyAlpha ?? 'none',
          colorSpaceConversion: options.colorSpaceConversion ?? 'default',
        });
        const bytes = options.bytes ?? estimateTextureBytes(
          bitmap.width, bitmap.height, 1, 4, options.mipmaps !== false
        );
        return { source: bitmap, width: bitmap.width, height: bitmap.height, bytes, close: () => bitmap.close() };
      }
      if (typeof Image === 'undefined' || typeof URL === 'undefined') {
        throw new Error('No ImageBitmap or HTMLImageElement decoder available');
      }
      const objectUrl = URL.createObjectURL(blob);
      try {
        const image = new Image();
        image.decoding = 'async';
        image.src = objectUrl;
        if (image.decode) await image.decode();
        else await new Promise((resolve, reject) => {
          image.onload = resolve;
          image.onerror = reject;
        });
        const bytes = options.bytes ?? estimateTextureBytes(
          image.naturalWidth, image.naturalHeight, 1, 4, options.mipmaps !== false
        );
        return { source: image, width: image.naturalWidth, height: image.naturalHeight, bytes };
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
  }

  clear(reason = 'clear') {
    this._generation++;
    super.clear(reason);
    this.inFlight.clear();
    this.hits = 0;
    this.misses = 0;
    this.loads = 0;
  }

  getGpuByteLength() {
    let bytes = 0;
    for (const entry of this.entries.values()) {
      const value = entry.value;
      if (Number.isFinite(value?.gpuBytes)) bytes += Math.max(0, value.gpuBytes);
      else if (value?.ownedTexture) bytes += entry.bytes;
    }
    return bytes;
  }

  getStats() {
    const totalReads = this.hits + this.misses;
    return {
      ...super.getStats(),
      inFlight: this.inFlight.size,
      hits: this.hits,
      misses: this.misses,
      loads: this.loads,
      hitRate: totalReads > 0 ? this.hits / totalReads : 1,
      gpuBytes: this.getGpuByteLength(),
    };
  }
}

/**
 * Small reusable pool for transient render targets / framebuffer attachments.
 * The renderer itself remains zero-intermediate-FBO; this is available to SDK
 * post-processing and custom pipelines without growing unbounded VRAM.
 */
export class RenderTargetPool {
  constructor(options = {}) {
    this.createTarget = options.createTarget;
    this.destroyTarget = options.destroyTarget || null;
    this.cache = new LruCache({
      maxBytes: options.maxBytes ?? 32 * 1024 * 1024,
      maxEntries: options.maxEntries ?? 24,
      onEvict: ({ value }) => {
        if (this.destroyTarget) this.destroyTarget(value);
      },
    });
  }

  static key(width, height, format = 'rgba8', depth = true) {
    return `${width | 0}x${height | 0}:${format}:${depth ? 1 : 0}`;
  }

  acquire(width, height, options = {}) {
    const key = options.key || RenderTargetPool.key(width, height, options.format, options.depth !== false);
    return this.cache.acquire(key, () => {
      if (typeof this.createTarget !== 'function') {
        throw new Error('RenderTargetPool requires a createTarget(width, height, options) factory');
      }
      return this.createTarget(width, height, options);
    }, { bytes: options.bytes ?? 0 });
  }

  release(width, height, options = {}) {
    const key = options.key || RenderTargetPool.key(width, height, options.format, options.depth !== false);
    return this.cache.release(key);
  }

  clear() {
    this.cache.clear();
  }

  getStats() {
    return this.cache.getStats();
  }
}