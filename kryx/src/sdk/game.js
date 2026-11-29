// KRYX SDK — High-Level 3D Game Runtime (KryxGame + EventBus + Triggers + Collectibles + Raycaster)
// Lets developers build real 3D games in JS/TS/HTML on top of KRYX Zero-Flush Single-Pass Engine.

export class EventBus {
  constructor() {
    this._listeners = new Map();
  }

  on(event, fn) {
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(fn);
    return () => this.off(event, fn);
  }

  off(event, fn) {
    const set = this._listeners.get(event);
    if (set) set.delete(fn);
  }

  emit(event, payload) {
    const set = this._listeners.get(event);
    if (!set) return;
    for (const fn of set) fn(payload);
  }

  clear() {
    this._listeners.clear();
  }
}

export class KryxGame {
  constructor(engine, options = {}) {
    this.engine = engine;
    this.events = new EventBus();
    this.score = 0;
    this.collectedCount = 0;
    this.elapsedTime = 0;

    this._updateHooks = [];
    this._triggers = [];
    this._collectibles = [];
    this._boxColliders = [];
    this._dynamicBuffer = new Float32Array(256 * 8);
    this._detachHook = null;

    if (options.autoAttach !== false && engine && typeof engine.addUpdateHook === 'function') {
      this._detachHook = engine.addUpdateHook((dt, input, ctx) => this.step(dt, input, ctx));
    }
  }

  onUpdate(fn) {
    this._updateHooks.push(fn);
    return () => {
      const idx = this._updateHooks.indexOf(fn);
      if (idx >= 0) this._updateHooks.splice(idx, 1);
    };
  }

  addBoxCollider({ id = '', minX, minY, minZ, maxX, maxY, maxZ, tag = 'solid' }) {
    const box = { id, minX, minY, minZ, maxX, maxY, maxZ, tag };
    this._boxColliders.push(box);
    return box;
  }

  addTrigger({ id, x, y = 0, z, radius = 1.6, once = false, onEnter = null, onExit = null }) {
    const trig = {
      id: id || `trigger-${this._triggers.length}`,
      x, y, z,
      radius,
      once,
      onEnter,
      onExit,
      inside: false,
      fired: false,
    };
    this._triggers.push(trig);
    return trig;
  }

  addCollectible({ id, x, y = 0.8, z, radius = 1.15, points = 100, scale = 0.72, onCollect = null }) {
    const item = {
      id: id || `relic-${this._collectibles.length}`,
      x, y, z,
      radius,
      points,
      scale,
      collected: false,
      phase: this._collectibles.length * 1.17,
      onCollect,
    };
    this._collectibles.push(item);
    this._syncDynamicGpu(0);
    return item;
  }

  get collectibles() {
    return this._collectibles;
  }

  get remainingCollectibles() {
    let n = 0;
    for (let i = 0; i < this._collectibles.length; i++) {
      if (!this._collectibles[i].collected) n++;
    }
    return n;
  }

  resetCollectibles() {
    this.score = 0;
    this.collectedCount = 0;
    for (let i = 0; i < this._collectibles.length; i++) {
      this._collectibles[i].collected = false;
    }
    this._syncDynamicGpu(this.elapsedTime);
    if (this.engine && typeof this.engine.wake === 'function') this.engine.wake();
    this.events.emit('reset', { total: this._collectibles.length });
  }

  /**
   * Analytical raycast against registered box colliders & active collectibles!
   * Returns closest hit { hit, t, point: [x,y,z], id, tag, kind } or null.
   */
  raycast(origin, dir, maxDist = 100.0) {
    const ox = origin[0], oy = origin[1], oz = origin[2];
    const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1.0;
    const dx = dir[0] / dl, dy = dir[1] / dl, dz = dir[2] / dl;
    let bestT = maxDist;
    let best = null;

    // 1. Box colliders (slab method)
    for (let i = 0; i < this._boxColliders.length; i++) {
      const b = this._boxColliders[i];
      const invX = dx !== 0 ? 1 / dx : 1e9;
      const invY = dy !== 0 ? 1 / dy : 1e9;
      const invZ = dz !== 0 ? 1 / dz : 1e9;

      const t1 = (b.minX - ox) * invX, t2 = (b.maxX - ox) * invX;
      const t3 = (b.minY - oy) * invY, t4 = (b.maxY - oy) * invY;
      const t5 = (b.minZ - oz) * invZ, t6 = (b.maxZ - oz) * invZ;

      const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4), Math.min(t5, t6));
      const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4), Math.max(t5, t6));
      if (tmax >= 0 && tmin <= tmax && tmin >= 0 && tmin < bestT) {
        bestT = tmin;
        best = {
          hit: true,
          t: tmin,
          point: [ox + dx * tmin, oy + dy * tmin, oz + dz * tmin],
          id: b.id,
          tag: b.tag,
          kind: 'box',
        };
      }
    }

    // 2. Active collectibles (bounding sphere)
    for (let i = 0; i < this._collectibles.length; i++) {
      const c = this._collectibles[i];
      if (c.collected) continue;
      const ex = ox - c.x, ey = oy - c.y, ez = oz - c.z;
      const r = c.scale * 0.65;
      const b = ex * dx + ey * dy + ez * dz;
      const cc = ex * ex + ey * ey + ez * ez - r * r;
      const disc = b * b - cc;
      if (disc < 0) continue;
      const t = -b - Math.sqrt(disc);
      if (t >= 0 && t < bestT) {
        bestT = t;
        best = {
          hit: true,
          t,
          point: [ox + dx * t, oy + dy * t, oz + dz * t],
          id: c.id,
          tag: 'collectible',
          kind: 'collectible',
        };
      }
    }

    return best;
  }

  _syncDynamicGpu(time) {
    if (!this.engine || !this.engine.renderer || typeof this.engine.renderer.setDynamicInstances !== 'function') {
      return;
    }
    let count = 0;
    const buf = this._dynamicBuffer;
    for (let i = 0; i < this._collectibles.length && count < 256; i++) {
      const c = this._collectibles[i];
      if (c.collected) continue;
      const o = count * 8;
      const bob = Math.sin(time * 2.6 + c.phase) * 0.14;
      buf[o + 0] = c.x;
      buf[o + 1] = c.y + bob;
      buf[o + 2] = c.z;
      buf[o + 3] = c.scale;
      buf[o + 4] = time * 1.45 + c.phase;
      buf[o + 5] = Math.sin(time * 1.9 + c.phase) * 0.14;
      buf[o + 6] = Math.cos(time * 1.6 + c.phase) * 0.12;
      buf[o + 7] = 1.0;
      count++;
    }
    this.engine.renderer.setDynamicInstances(buf, count);
  }

  step(dt, input, ctx) {
    this.elapsedTime += dt;
    const player = ctx?.player || this.engine?.player;

    let pickedUpAny = false;
    if (player && player.visible) {
      const px = player.position[0];
      const py = player.position[1] + 0.7;
      const pz = player.position[2];

      // 1. Triggers
      for (let i = 0; i < this._triggers.length; i++) {
        const t = this._triggers[i];
        if (t.once && t.fired) continue;
        const d = Math.hypot(px - t.x, (py - t.y) * 0.5, pz - t.z);
        const nowInside = d <= t.radius;
        if (nowInside && !t.inside) {
          t.inside = true;
          t.fired = true;
          if (t.onEnter) t.onEnter({ trigger: t, player });
          this.events.emit('trigger:enter', { trigger: t, player });
        } else if (!nowInside && t.inside) {
          t.inside = false;
          if (t.onExit) t.onExit({ trigger: t, player });
          this.events.emit('trigger:exit', { trigger: t, player });
        }
      }

      // 2. Collectibles pickup
      for (let i = 0; i < this._collectibles.length; i++) {
        const c = this._collectibles[i];
        if (c.collected) continue;
        const d = Math.hypot(px - c.x, (py - c.y) * 0.65, pz - c.z);
        if (d <= c.radius) {
          c.collected = true;
          pickedUpAny = true;
          this.score += c.points;
          this.collectedCount++;
          if (this.engine && typeof this.engine.spawnWave === 'function') {
            this.engine.spawnWave(c.x, c.z, 0.24);
          }
          if (this.engine?.audio) {
            this.engine.audio.playRelicPickup(this.collectedCount);
          }
          const payload = {
            collectible: c,
            score: this.score,
            collected: this.collectedCount,
            total: this._collectibles.length,
          };
          if (c.onCollect) c.onCollect(payload);
          this.events.emit('collectible:pickup', payload);
          if (this.collectedCount === this._collectibles.length) {
            this.events.emit('quest:complete', payload);
          }
        }
      }
    }

    // Animate bobbing/spinning relics (or immediately flush count=0 when last relic picked up!)
    if (pickedUpAny || this.remainingCollectibles > 0) {
      this._syncDynamicGpu(this.elapsedTime);
    }

    // Run custom developer game hooks
    for (let i = 0; i < this._updateHooks.length; i++) {
      this._updateHooks[i](dt, input, ctx);
    }
  }

  dispose() {
    if (this._detachHook) this._detachHook();
    this._detachHook = null;
    this._updateHooks = [];
    this.events.clear();
  }
}
