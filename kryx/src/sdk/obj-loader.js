// KRYX SDK — Zero-Dependency Wavefront .OBJ Importer
// Compiles .obj text (exported from Blender, Cinema4D, MagicaVoxel, etc.) directly
// into KRYX 48-byte MeshBuilder geometry with automatic outward normals, UVs & Contact AO.

import { MeshBuilder } from '../core/mesh-builder.js';
import { MATERIAL_IDS } from '../core/arena.js';

/**
 * Parse a Wavefront .obj string into a compiled KRYX mesh ready for KryxWorld.addMesh().
 *
 * @param {string} objText
 * @param {{
 *   materialId?: number,
 *   scale?: number,
 *   offset?: [number, number, number],
 *   centerBottom?: boolean,
 *   partId?: number,
 *   ao?: number
 * }} [options]
 */
export function parseOBJ(objText, options = {}) {
  const matId = options.materialId ?? MATERIAL_IDS.TRAVERTINE;
  const scale = options.scale ?? 1.0;
  const offset = options.offset ?? [0, 0, 0];
  const centerBottom = Boolean(options.centerBottom);
  const partId = options.partId ?? 0.0;
  const baseAO = options.ao ?? 0.92;

  const pos = [];
  const uvs = [];
  const norms = [];
  const faces = [];

  const lines = String(objText || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const tag = parts[0];
    if (tag === 'v' && parts.length >= 4) {
      pos.push([parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])]);
    } else if (tag === 'vt' && parts.length >= 3) {
      uvs.push([parseFloat(parts[1]), parseFloat(parts[2])]);
    } else if (tag === 'vn' && parts.length >= 4) {
      norms.push([parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])]);
    } else if (tag === 'f' && parts.length >= 4) {
      const poly = [];
      for (let k = 1; k < parts.length; k++) {
        const idx = parts[k].split('/');
        const vi = parseInt(idx[0], 10);
        const ti = idx[1] ? parseInt(idx[1], 10) : 0;
        const ni = idx[2] ? parseInt(idx[2], 10) : 0;
        poly.push([
          vi < 0 ? pos.length + vi : vi - 1,
          ti < 0 ? uvs.length + ti : ti - 1,
          ni < 0 ? norms.length + ni : ni - 1,
        ]);
      }
      // Fan-triangulate convex polygons / quads
      for (let t = 1; t < poly.length - 1; t++) {
        faces.push([poly[0], poly[t], poly[t + 1]]);
      }
    }
  }

  // Optional auto-centering on XZ & grounding at Y = 0
  let cx = 0, minY = Infinity, cz = 0;
  if (centerBottom && pos.length > 0) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < pos.length; i++) {
      const p = pos[i];
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[2] < minZ) minZ = p[2];
      if (p[2] > maxZ) maxZ = p[2];
    }
    cx = (minX + maxX) * 0.5;
    cz = (minZ + maxZ) * 0.5;
  } else {
    minY = 0;
  }

  const builder = new MeshBuilder();
  for (let i = 0; i < faces.length; i++) {
    const tri = faces[i];
    const p0 = pos[tri[0][0]];
    const p1 = pos[tri[1][0]];
    const p2 = pos[tri[2][0]];
    if (!p0 || !p1 || !p2) continue;

    const v0x = (p0[0] - cx) * scale + offset[0];
    const v0y = (p0[1] - minY) * scale + offset[1];
    const v0z = (p0[2] - cz) * scale + offset[2];

    const v1x = (p1[0] - cx) * scale + offset[0];
    const v1y = (p1[1] - minY) * scale + offset[1];
    const v1z = (p1[2] - cz) * scale + offset[2];

    const v2x = (p2[0] - cx) * scale + offset[0];
    const v2y = (p2[1] - minY) * scale + offset[1];
    const v2z = (p2[2] - cz) * scale + offset[2];

    // Fallback geometric face normal
    const e1x = v1x - v0x, e1y = v1y - v0y, e1z = v1z - v0z;
    const e2x = v2x - v0x, e2y = v2y - v0y, e2z = v2z - v0z;
    let fnx = e1y * e2z - e1z * e2y;
    let fny = e1z * e2x - e1x * e2z;
    let fnz = e1x * e2y - e1y * e2x;
    const fl = Math.hypot(fnx, fny, fnz) || 1.0;
    fnx /= fl; fny /= fl; fnz /= fl;

    const verts = [
      [v0x, v0y, v0z, tri[0][1], tri[0][2]],
      [v1x, v1y, v1z, tri[1][1], tri[1][2]],
      [v2x, v2y, v2z, tri[2][1], tri[2][2]],
    ];

    const indices = [];
    for (let k = 0; k < 3; k++) {
      const v = verts[k];
      const uv = v[3] >= 0 && uvs[v[3]] ? uvs[v[3]] : [v[0] * 0.5, v[2] * 0.5];
      const n = v[4] >= 0 && norms[v[4]] ? norms[v[4]] : [fnx, fny, fnz];
      const nl = Math.hypot(n[0], n[1], n[2]) || 1.0;
      indices.push(builder.pushVertex(
        v[0], v[1], v[2],
        n[0] / nl, n[1] / nl, n[2] / nl,
        uv[0], uv[1],
        matId, baseAO, partId, 0.0
      ));
    }
    builder.pushTri(indices[0], indices[1], indices[2]);
  }

  return builder.finish();
}
