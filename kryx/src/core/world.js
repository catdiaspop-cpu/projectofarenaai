// KRYX World — Declarative Custom 3D Scene Builder API
// Allows library users to assemble custom procedural worlds (custom meshes, instanced fields,
// lighting laws, and SoA physics entities) on top of KRYX's Invariant-Field Single-Pass Engine.

import { SceneDNA, SpatialFieldArena, MATERIAL_IDS } from './arena.js';
import { MeshBuilder, VERTEX_FLOATS } from './mesh-builder.js';

export class KryxWorld {
  constructor(options = {}) {
    this.dna = options.dna instanceof SceneDNA ? options.dna : new SceneDNA(options.scene);
    this.entities = new SpatialFieldArena(options.maxEntities ?? 8192);
    this.customMeshes = [];
    this.customInstanced = [];
    this.includeSanctuary = options.includeSanctuary ?? true;
    this._sunSpec = null;
    this._atmoSpec = null;
    this.version = 0;
  }

  createMeshBuilder() {
    return new MeshBuilder();
  }

  /**
   * Register a static procedural mesh (output of MeshBuilder.finish()) into the world.
   */
  addMesh(meshData, options = {}) {
    this.customMeshes.push({
      id: this.customMeshes.length,
      name: options.name || `mesh-${this.customMeshes.length}`,
      mesh: meshData,
      castShadow: options.castShadow ?? true,
      drawMode: options.drawMode ?? 0,
    });
    this.version++;
    return this;
  }

  /**
   * Register a hardware-instanced mesh batch (template + Float32Array OR array of transforms).
   * Instance layout (8 floats): [tx, ty, tz, scale, rotY, tiltX, tiltZ, ao]
   */
  addInstanced(nameOrMesh, meshOrData, instancesOrCount, options = {}) {
    let name = `instanced-${this.customInstanced.length}`;
    let templateMesh;
    let rawInstances;

    if (typeof nameOrMesh === 'string') {
      name = nameOrMesh;
      templateMesh = meshOrData;
      rawInstances = instancesOrCount;
    } else {
      templateMesh = nameOrMesh;
      rawInstances = meshOrData;
    }

    let floatData;
    if (rawInstances instanceof Float32Array) {
      floatData = rawInstances;
    } else if (Array.isArray(rawInstances)) {
      floatData = new Float32Array(rawInstances.length * 8);
      for (let i = 0; i < rawInstances.length; i++) {
        const t = rawInstances[i];
        const o = i * 8;
        floatData[o]     = t.x ?? 0;
        floatData[o + 1] = t.y ?? 0;
        floatData[o + 2] = t.z ?? 0;
        floatData[o + 3] = t.scale ?? 1.0;
        floatData[o + 4] = t.rotY ?? 0;
        floatData[o + 5] = t.tiltX ?? 0;
        floatData[o + 6] = t.tiltZ ?? 0;
        floatData[o + 7] = t.ao ?? 1.0;
      }
    } else {
      floatData = new Float32Array(0);
    }

    const count = Math.floor(floatData.length / 8);
    this.customInstanced.push({
      id: this.customInstanced.length,
      name,
      mesh: templateMesh,
      instances: floatData,
      count,
      castShadow: options.castShadow ?? true,
      drawMode: options.drawMode ?? 3,
    });
    this.version++;
    return this;
  }

  /**
   * Convenience helper: add a beveled stone/metal box.
   * Accepts either (x, y, z, hx, hy, hz, material, bevel) or ({ x, y, z, hx, hy, hz, material, bevel }).
   */
  addBox(xOrOpts, y = 0, z = 0, hx = 0.5, hy = 0.5, hz = 0.5, material = MATERIAL_IDS.TRAVERTINE, bevel = 0.04) {
    let x = xOrOpts;
    if (xOrOpts && typeof xOrOpts === 'object') {
      x = xOrOpts.x ?? 0;
      y = xOrOpts.y ?? 0;
      z = xOrOpts.z ?? 0;
      hx = xOrOpts.hx ?? 0.5;
      hy = xOrOpts.hy ?? 0.5;
      hz = xOrOpts.hz ?? 0.5;
      material = xOrOpts.material ?? MATERIAL_IDS.TRAVERTINE;
      bevel = xOrOpts.bevel ?? 0.04;
    }
    const b = new MeshBuilder();
    b.addBeveledBox(x, y, z, hx, hy, hz, bevel, material);
    return this.addMesh(b.finish());
  }

  /**
   * Convenience helper: add a sculpted faceted volcanic boulder.
   * Accepts either (x, y, z, radius, seed, material) or ({ x, y, z, radius, seed, material }).
   */
  addBoulder(xOrOpts, y = 0, z = 0, radius = 0.8, seed = 1.0, material = MATERIAL_IDS.BASALT) {
    let x = xOrOpts;
    if (xOrOpts && typeof xOrOpts === 'object') {
      x = xOrOpts.x ?? 0;
      y = xOrOpts.y ?? 0;
      z = xOrOpts.z ?? 0;
      radius = xOrOpts.radius ?? 0.8;
      seed = xOrOpts.seed ?? 1.0;
      material = xOrOpts.material ?? MATERIAL_IDS.BASALT;
    }
    const b = new MeshBuilder();
    b.addBoulder(radius, seed, material, 1);
    const data = b.finish();
    const v = data.vertices;
    for (let i = 0; i < data.vertexCount; i++) {
      v[i * VERTEX_FLOATS] += x;
      v[i * VERTEX_FLOATS + 1] += y;
      v[i * VERTEX_FLOATS + 2] += z;
    }
    return this.addMesh(data);
  }

  /**
   * Convenience helper: add a heightfield terrain surface y = fn(x, z).
   */
  addTerrain(sizeX, sizeZ, segsX, segsZ, heightFn, material = MATERIAL_IDS.FJORD_CLIFF) {
    const b = new MeshBuilder();
    b.addTerrain(sizeX, sizeZ, segsX, segsZ, heightFn, material);
    return this.addMesh(b.finish());
  }

  setSun(elevationDeg, azimuthDeg) {
    this.dna.setSun(elevationDeg, azimuthDeg);
    this._sunSpec = { elevationDeg, azimuthDeg };
    return this;
  }

  setAtmosphere(params) {
    this.dna.setAtmosphere(params);
    this._atmoSpec = { ...(this._atmoSpec || {}), ...params };
    return this;
  }

  /**
   * Compile the declarative world into a GPU-ready descriptor for KryxEngine.loadWorld().
   */
  compile() {
    let totalTriangles = 0;
    let gpuBytes = 0;
    for (const m of this.customMeshes) {
      totalTriangles += Math.floor(m.mesh.indexCount / 3);
      gpuBytes += m.mesh.vertices.byteLength + m.mesh.indices.byteLength;
    }
    for (const g of this.customInstanced) {
      totalTriangles += Math.floor(g.mesh.indexCount / 3) * g.count;
      gpuBytes += g.mesh.vertices.byteLength + g.mesh.indices.byteLength + g.instances.byteLength;
    }
    return {
      includeSanctuary: this.includeSanctuary,
      meshes: this.customMeshes,
      instanced: this.customInstanced,
      sun: this._sunSpec,
      atmosphere: this._atmoSpec,
      totalTriangles,
      gpuBytes,
    };
  }
}
