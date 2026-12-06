// KRYX MeshBuilder — Zero-Dependency Procedural 3D Manifold Library
// Vertex layout (12 floats / 48 bytes, 16-byte GPU-aligned):
//   [0..2]  position (px, py, pz)
//   [3..5]  unit normal (nx, ny, nz)
//   [6..7]  texture coords (u, v)
//   [8..11] metadata (matId, contactAO, partId, edgeHint)

const PI = Math.PI;
const TAU = PI * 2.0;

export const VERTEX_FLOATS = 12;
export const VERTEX_STRIDE = VERTEX_FLOATS * 4; // 48 bytes

function hash31(x, y, z) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

export class MeshBuilder {
  constructor() {
    this.verts = [];
    this.indices = [];
  }

  get vertexCount() {
    return this.verts.length / VERTEX_FLOATS;
  }

  /**
   * Append one vertex with normalized normal and explicit UV / AO / material metadata.
   */
  pushVertex(
    px, py, pz,
    nx, ny, nz,
    u = 0, v = 0,
    matId = 1,
    contactAO = 1.0,
    partId = 0.0,
    edgeHint = 0.0
  ) {
    const len = Math.hypot(nx, ny, nz) || 1.0;
    const idx = this.verts.length / VERTEX_FLOATS;
    this.verts.push(
      px, py, pz,
      nx / len, ny / len, nz / len,
      u, v,
      matId, contactAO, partId, edgeHint
    );
    return idx;
  }

  /**
   * Push triangle while automatically enforcing outward CCW winding matching vertex normals
   * and pruning zero-area degenerate slivers.
   */
  pushTri(a, b, c) {
    const v = this.verts;
    const oa = a * VERTEX_FLOATS;
    const ob = b * VERTEX_FLOATS;
    const oc = c * VERTEX_FLOATS;

    const e1x = v[ob] - v[oa], e1y = v[ob + 1] - v[oa + 1], e1z = v[ob + 2] - v[oa + 2];
    const e2x = v[oc] - v[oa], e2y = v[oc + 1] - v[oa + 1], e2z = v[oc + 2] - v[oa + 2];
    const fx = e1y * e2z - e1z * e2y;
    const fy = e1z * e2x - e1x * e2z;
    const fz = e1x * e2y - e1y * e2x;
    if (fx * fx + fy * fy + fz * fz < 1e-18) return;

    const nx = v[oa + 3] + v[ob + 3] + v[oc + 3];
    const ny = v[oa + 4] + v[ob + 4] + v[oc + 4];
    const nz = v[oa + 5] + v[ob + 5] + v[oc + 5];
    if (fx * nx + fy * ny + fz * nz >= 0.0) {
      this.indices.push(a, b, c);
    } else {
      this.indices.push(a, c, b);
    }
  }

  pushQuad(a, b, c, d) {
    this.pushTri(a, b, c);
    this.pushTri(a, c, d);
  }

  // Ergonomic SDK aliases for external JS/TS developers
  addVertex(px, py, pz, nx, ny, nz, u = 0, v = 0, matId = 1, contactAO = 1.0, partId = 0.0, edgeHint = 0.0) {
    return this.pushVertex(px, py, pz, nx, ny, nz, u, v, matId, contactAO, partId, edgeHint);
  }
  addTri(a, b, c) { this.pushTri(a, b, c); return this; }
  addQuad(a, b, c, d) { this.pushQuad(a, b, c, d); return this; }

  /**
   * Carved beveled box with continuous world-scale UVs and optional base contact AO darkening.
   */
  addBeveledBox(cx, cy, cz, hx, hy, hz, bevel, matId, options = {}) {
    const partId = options.partId ?? 0.0;
    const uvScale = options.uvScale ?? 0.45;
    const baseAO = options.baseAO ?? 0.55;
    const topAO = options.topAO ?? 1.0;

    const bx = Math.max(0.004, hx - bevel);
    const by = Math.max(0.004, hy - bevel);
    const bz = Math.max(0.004, hz - bevel);

    // 6 crisp planar faces with world-aligned UVs + 12 beveled edges for real light catches
    const faces = [
      // +Y top
      {
        n: [0, 1, 0], ao: topAO, edge: 0.2,
        pts: [
          [cx - bx, cy + hy, cz + bz, (cx - bx) * uvScale, (cz + bz) * uvScale],
          [cx + bx, cy + hy, cz + bz, (cx + bx) * uvScale, (cz + bz) * uvScale],
          [cx + bx, cy + hy, cz - bz, (cx + bx) * uvScale, (cz - bz) * uvScale],
          [cx - bx, cy + hy, cz - bz, (cx - bx) * uvScale, (cz - bz) * uvScale],
        ],
      },
      // -Y bottom
      {
        n: [0, -1, 0], ao: baseAO, edge: 0.2,
        pts: [
          [cx - bx, cy - hy, cz - bz, (cx - bx) * uvScale, (cz - bz) * uvScale],
          [cx + bx, cy - hy, cz - bz, (cx + bx) * uvScale, (cz - bz) * uvScale],
          [cx + bx, cy - hy, cz + bz, (cx + bx) * uvScale, (cz + bz) * uvScale],
          [cx - bx, cy - hy, cz + bz, (cx - bx) * uvScale, (cz + bz) * uvScale],
        ],
      },
      // +Z front
      {
        n: [0, 0, 1], ao: -1, edge: 0.2,
        pts: [
          [cx - bx, cy - by, cz + hz, (cx - bx) * uvScale, (cy - by) * uvScale],
          [cx + bx, cy - by, cz + hz, (cx + bx) * uvScale, (cy - by) * uvScale],
          [cx + bx, cy + by, cz + hz, (cx + bx) * uvScale, (cy + by) * uvScale],
          [cx - bx, cy + by, cz + hz, (cx - bx) * uvScale, (cy + by) * uvScale],
        ],
      },
      // -Z back
      {
        n: [0, 0, -1], ao: -1, edge: 0.2,
        pts: [
          [cx + bx, cy - by, cz - hz, (cx + bx) * uvScale, (cy - by) * uvScale],
          [cx - bx, cy - by, cz - hz, (cx - bx) * uvScale, (cy - by) * uvScale],
          [cx - bx, cy + by, cz - hz, (cx - bx) * uvScale, (cy + by) * uvScale],
          [cx + bx, cy + by, cz - hz, (cx + bx) * uvScale, (cy + by) * uvScale],
        ],
      },
      // +X right
      {
        n: [1, 0, 0], ao: -1, edge: 0.2,
        pts: [
          [cx + hx, cy - by, cz + bz, (cz + bz) * uvScale, (cy - by) * uvScale],
          [cx + hx, cy - by, cz - bz, (cz - bz) * uvScale, (cy - by) * uvScale],
          [cx + hx, cy + by, cz - bz, (cz - bz) * uvScale, (cy + by) * uvScale],
          [cx + hx, cy + by, cz + bz, (cz + bz) * uvScale, (cy + by) * uvScale],
        ],
      },
      // -X left
      {
        n: [-1, 0, 0], ao: -1, edge: 0.2,
        pts: [
          [cx - hx, cy - by, cz - bz, (cz - bz) * uvScale, (cy - by) * uvScale],
          [cx - hx, cy - by, cz + bz, (cz + bz) * uvScale, (cy - by) * uvScale],
          [cx - hx, cy + by, cz + bz, (cz + bz) * uvScale, (cy + by) * uvScale],
          [cx - hx, cy + by, cz - bz, (cz - bz) * uvScale, (cy + by) * uvScale],
        ],
      },
    ];

    for (const f of faces) {
      const ids = [];
      for (const p of f.pts) {
        const tY = (p[1] - (cy - hy)) / Math.max(2 * hy, 1e-4);
        const ao = f.ao >= 0 ? f.ao : baseAO + (topAO - baseAO) * tY;
        ids.push(this.pushVertex(p[0], p[1], p[2], f.n[0], f.n[1], f.n[2], p[3], p[4], matId, ao, partId, f.edge));
      }
      this.pushQuad(ids[0], ids[1], ids[2], ids[3]);
    }

    // 45-degree chamfer strips connecting all faces seamlessly (catches crisp specular rims!)
    const ringProfile = [
      [ bx,  hz,  0,  1], [ hx,  bz,  1,  0],
      [ hx, -bz,  1,  0], [ bx, -hz,  0, -1],
      [-bx, -hz,  0, -1], [-hx, -bz, -1,  0],
      [-hx,  bz, -1,  0], [-bx,  hz,  0,  1],
    ];
    const topCap = [
      [ bx,  bz], [ bx,  bz], [ bx, -bz], [ bx, -bz],
      [-bx, -bz], [-bx, -bz], [-bx,  bz], [-bx,  bz],
    ];

    // 4 vertical corner chamfers
    for (let k = 0; k < 8; k += 2) {
      const a = ringProfile[k], b2 = ringProfile[k + 1];
      const nx = a[2] + b2[2], nz = a[3] + b2[3];
      const u0 = k * 0.25, u1 = u0 + 0.1;
      const v0 = this.pushVertex(cx + a[0], cy - by, cz + a[1], nx, 0, nz, u0, (cy - by) * uvScale, matId, baseAO, partId, 1.0);
      const v1 = this.pushVertex(cx + b2[0], cy - by, cz + b2[1], nx, 0, nz, u1, (cy - by) * uvScale, matId, baseAO, partId, 1.0);
      const v2 = this.pushVertex(cx + b2[0], cy + by, cz + b2[1], nx, 0, nz, u1, (cy + by) * uvScale, matId, topAO, partId, 1.0);
      const v3 = this.pushVertex(cx + a[0], cy + by, cz + a[1], nx, 0, nz, u0, (cy + by) * uvScale, matId, topAO, partId, 1.0);
      this.pushQuad(v0, v1, v2, v3);
    }

    // Top & bottom perimeter chamfers
    for (const sgn of [1, -1]) {
      const yOut = cy + sgn * by;
      const yIn = cy + sgn * hy;
      const ao = sgn > 0 ? topAO : baseAO;
      for (let k = 0; k < 8; k++) {
        const kn = (k + 1) & 7;
        const p0 = ringProfile[k], p1 = ringProfile[kn];
        const c0 = topCap[k], c1 = topCap[kn];
        const nx = 0.5 * (p0[2] + p1[2]);
        const nz = 0.5 * (p0[3] + p1[3]);
        const u0 = (cx + p0[0] + cz + p0[1]) * uvScale;
        const u1 = (cx + p1[0] + cz + p1[1]) * uvScale;
        const va = this.pushVertex(cx + p0[0], yOut, cz + p0[1], nx, sgn * 0.85, nz, u0, yOut * uvScale, matId, ao, partId, 1.0);
        const vb = this.pushVertex(cx + p1[0], yOut, cz + p1[1], nx, sgn * 0.85, nz, u1, yOut * uvScale, matId, ao, partId, 1.0);
        const vc = this.pushVertex(cx + c1[0], yIn,  cz + c1[1], nx, sgn * 0.85, nz, u1, yIn * uvScale, matId, ao, partId, 1.0);
        const vd = this.pushVertex(cx + c0[0], yIn,  cz + c0[1], nx, sgn * 0.85, nz, u0, yIn * uvScale, matId, ao, partId, 1.0);
        this.pushQuad(va, vb, vc, vd);
      }
    }
    return this;
  }

  /**
   * Surface of revolution with continuous arc-length UVs and per-profile Contact AO.
   * profile entries: [radius, y, nr, ny, ao, edgeHint]
   */
  addLathe(profile, segments, matId, options = {}) {
    const partId = options.partId ?? 0.0;
    const uvScale = options.uvScale ?? 0.42;
    const waveAmp = options.waveAmp ?? 0.0;
    const waveFreq = options.waveFreq ?? 0.0;
    const cx = options.cx ?? 0.0;
    const cy = options.cy ?? 0.0;
    const cz = options.cz ?? 0.0;

    // Accumulate profile arc-length for distortion-free V coordinates
    const vCoords = [0];
    for (let i = 1; i < profile.length; i++) {
      const dr = profile[i][0] - profile[i - 1][0];
      const dy = profile[i][1] - profile[i - 1][1];
      vCoords.push(vCoords[i - 1] + Math.hypot(dr, dy) * uvScale);
    }

    const avgR = profile.reduce((s, p) => s + p[0], 0) / Math.max(profile.length, 1);
    const uTotal = Math.max(1.0, Math.round(TAU * avgR * uvScale));

    const rings = [];
    for (let pi = 0; pi < profile.length; pi++) {
      const [baseR, baseY, nr, ny, ao = 1.0, edge = 0.0] = profile[pi];
      const row = [];
      for (let s = 0; s <= segments; s++) {
        const frac = s / segments;
        const a = frac * TAU;
        const ca = Math.cos(a), sa = Math.sin(a);
        const r = baseR + (waveAmp ? waveAmp * Math.sin(a * waveFreq) : 0.0);
        const u = frac * uTotal;
        const v = vCoords[pi];
        row.push(this.pushVertex(cx + ca * r, cy + baseY, cz + sa * r, ca * nr, ny, sa * nr, u, v, matId, ao, partId, edge));
      }
      rings.push(row);
    }

    for (let pi = 0; pi < rings.length - 1; pi++) {
      for (let s = 0; s < segments; s++) {
        this.pushQuad(rings[pi][s], rings[pi][s + 1], rings[pi + 1][s + 1], rings[pi + 1][s]);
      }
    }
    return this;
  }

  /**
   * Sculpted faceted organic boulder / volcanic rock (subdivided icosahedron with cleavage planes).
   */
  addBoulder(radius = 1.0, seed = 1.0, matId = 1, subdivisions = 1) {
    const t = (1.0 + Math.sqrt(5.0)) * 0.5;
    let pts = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ].map((p) => {
      const l = Math.hypot(p[0], p[1], p[2]);
      return [p[0] / l, p[1] / l, p[2] / l];
    });

    let faces = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ];

    for (let s = 0; s < subdivisions; s++) {
      const midCache = new Map();
      const getMid = (i0, i1) => {
        const key = i0 < i1 ? `${i0}_${i1}` : `${i1}_${i0}`;
        if (midCache.has(key)) return midCache.get(key);
        const a = pts[i0], b = pts[i1];
        const mx = a[0] + b[0], my = a[1] + b[1], mz = a[2] + b[2];
        const l = Math.hypot(mx, my, mz) || 1;
        const id = pts.length;
        pts.push([mx / l, my / l, mz / l]);
        midCache.set(key, id);
        return id;
      };
      const next = [];
      for (const [a, b, c] of faces) {
        const ab = getMid(a, b), bc = getMid(b, c), ca = getMid(c, a);
        next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
      }
      faces = next;
    }

    // Displace along volcanic cleavage planes for realistic sharp rock facets
    const displaced = pts.map(([dx, dy, dz]) => {
      const n1 = Math.sin(dx * 3.1 + seed) * Math.cos(dz * 2.9 - seed * 0.7) * 0.18;
      const n2 = (hash31(Math.round(dx * 4) + seed, Math.round(dy * 4), Math.round(dz * 4)) - 0.5) * 0.16;
      // Flatten underside slightly so boulders rest solidly
      const flat = dy < -0.25 ? 0.68 : 1.0;
      const r = radius * (0.86 + n1 + n2);
      return [dx * r * 1.15, dy * r * 0.72 * flat, dz * r * 0.95];
    });

    for (const [ia, ib, ic] of faces) {
      const A = displaced[ia], B = displaced[ib], C = displaced[ic];
      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
      const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const mx = A[0] + B[0] + C[0], my = A[1] + B[1] + C[1], mz = A[2] + B[2] + C[2];
      if (nx * mx + ny * my + nz * mz < 0) { nx = -nx; ny = -ny; nz = -nz; }

      const emit = (P) => {
        const ao = Math.max(0.32, Math.min(1.0, 0.58 + P[1] * 0.65));
        const u = (P[0] + P[2]) * 0.65;
        const v = P[1] * 0.75 + P[0] * 0.25;
        return this.pushVertex(P[0], P[1], P[2], nx, ny, nz, u, v, matId, ao, 0.0, 0.8);
      };
      this.pushTri(emit(A), emit(B), emit(C));
    }
    return this;
  }

  /**
   * Build a rectangular heightfield terrain patch y = heightFn(x, z) with analytical normals & UVs.
   */
  addTerrain(sizeX, sizeZ, segsX, segsZ, heightFn, matId = 5, uvScale = 0.12) {
    const eps = 0.2;
    const grid = [];
    for (let iz = 0; iz <= segsZ; iz++) {
      const tz = iz / segsZ - 0.5;
      const z = tz * sizeZ;
      const row = [];
      for (let ix = 0; ix <= segsX; ix++) {
        const tx = ix / segsX - 0.5;
        const x = tx * sizeX;
        const y = heightFn(x, z);
        const hx = heightFn(x + eps, z) - heightFn(x - eps, z);
        const hz = heightFn(x, z + eps) - heightFn(x, z - eps);
        const ao = Math.max(0.45, Math.min(1.0, 0.72 + y * 0.06));
        row.push(this.pushVertex(x, y, z, -hx, 2 * eps, -hz, x * uvScale, z * uvScale, matId, ao, 0.0, 0.3));
      }
      grid.push(row);
    }
    for (let iz = 0; iz < segsZ; iz++) {
      for (let ix = 0; ix < segsX; ix++) {
        this.pushQuad(grid[iz][ix], grid[iz][ix + 1], grid[iz + 1][ix + 1], grid[iz + 1][ix]);
      }
    }
    return this;
  }

  /**
   * Build a UV-mapped smooth sphere / ellipsoid centered at (cx, cy, cz).
   */
  addSphere(cx, cy, cz, rx, ry, rz, latSegs = 10, lonSegs = 16, matId = 2, options = {}) {
    const partId = options.partId ?? 0.0;
    const baseAO = options.baseAO ?? 0.65;
    const topAO = options.topAO ?? 1.0;
    const uvScale = options.uvScale ?? 1.0;
    const grid = [];

    for (let j = 0; j <= latSegs; j++) {
      const v = j / latSegs;
      const phi = v * Math.PI;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const ao = baseAO + (topAO - baseAO) * (0.5 + 0.5 * cp);
      const row = [];
      for (let i = 0; i <= lonSegs; i++) {
        const u = i / lonSegs;
        const theta = u * TAU;
        const dx = sp * Math.cos(theta);
        const dy = cp;
        const dz = sp * Math.sin(theta);
        row.push(this.pushVertex(
          cx + dx * rx, cy + dy * ry, cz + dz * rz,
          dx / Math.max(rx, 1e-4), dy / Math.max(ry, 1e-4), dz / Math.max(rz, 1e-4),
          u * uvScale, v * uvScale, matId, ao, partId, 0.25
        ));
      }
      grid.push(row);
    }

    for (let j = 0; j < latSegs; j++) {
      for (let i = 0; i < lonSegs; i++) {
        const a = grid[j][i], b = grid[j][i + 1], c = grid[j + 1][i + 1], d = grid[j + 1][i];
        if (j > 0) this.pushTri(a, c, b);
        if (j < latSegs - 1) this.pushTri(a, d, c);
      }
    }
    return this;
  }

  /**
   * Build a tapered capped cylinder / pillar / limb segment centered at (cx, cy, cz) with height h.
   */
  addCylinder(cx, cy, cz, rBottom, rTop, height, segs = 12, matId = 1, options = {}) {
    const partId = options.partId ?? 0.0;
    const baseAO = options.baseAO ?? 0.55;
    const topAO = options.topAO ?? 1.0;
    const uvScale = options.uvScale ?? 0.65;
    const y0 = cy - height * 0.5;
    const y1 = cy + height * 0.5;
    const slope = (rBottom - rTop) / Math.max(height, 1e-4);

    const botRing = [];
    const topRing = [];
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const a = f * TAU;
      const ca = Math.cos(a), sa = Math.sin(a);
      const u = f * Math.max(1.0, Math.round(TAU * Math.max(rBottom, rTop) * uvScale));
      botRing.push(this.pushVertex(cx + ca * rBottom, y0, cz + sa * rBottom, ca, slope, sa, u, 0.0, matId, baseAO, partId, 0.6));
      topRing.push(this.pushVertex(cx + ca * rTop,    y1, cz + sa * rTop,    ca, slope, sa, u, height * uvScale, matId, topAO, partId, 0.6));
    }
    for (let i = 0; i < segs; i++) {
      this.pushQuad(botRing[i], botRing[i + 1], topRing[i + 1], topRing[i]);
    }

    if (rTop > 1e-4) {
      const tc = this.pushVertex(cx, y1, cz, 0, 1, 0, 0.5, 0.5, matId, topAO, partId, 0.0);
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
        const v0 = this.pushVertex(cx + Math.cos(a0) * rTop, y1, cz + Math.sin(a0) * rTop, 0, 1, 0, 0.5 + 0.5 * Math.cos(a0), 0.5 + 0.5 * Math.sin(a0), matId, topAO, partId, 1.0);
        const v1 = this.pushVertex(cx + Math.cos(a1) * rTop, y1, cz + Math.sin(a1) * rTop, 0, 1, 0, 0.5 + 0.5 * Math.cos(a1), 0.5 + 0.5 * Math.sin(a1), matId, topAO, partId, 1.0);
        this.pushTri(tc, v1, v0);
      }
    }
    if (rBottom > 1e-4) {
      const bc = this.pushVertex(cx, y0, cz, 0, -1, 0, 0.5, 0.5, matId, baseAO, partId, 0.0);
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * TAU, a1 = ((i + 1) / segs) * TAU;
        const v0 = this.pushVertex(cx + Math.cos(a0) * rBottom, y0, cz + Math.sin(a0) * rBottom, 0, -1, 0, 0.5 + 0.5 * Math.cos(a0), 0.5 + 0.5 * Math.sin(a0), matId, baseAO, partId, 1.0);
        const v1 = this.pushVertex(cx + Math.cos(a1) * rBottom, y0, cz + Math.sin(a1) * rBottom, 0, -1, 0, 0.5 + 0.5 * Math.cos(a1), 0.5 + 0.5 * Math.sin(a1), matId, baseAO, partId, 1.0);
        this.pushTri(bc, v0, v1);
      }
    }
    return this;
  }

  /**
   * Build a cone / spire centered at (cx, cy, cz) with base radius r and height h.
   */
  addCone(cx, cy, cz, radius, height, segs = 12, matId = 2, options = {}) {
    this.addCylinder(cx, cy, cz, radius, 0.002, height, segs, matId, options);
    return this;
  }

  /**
   * Build a flight of stone/wood stairs rising along +Z (or -Z when dirZ < 0).
   */
  addStairs(cx, baseY, startZ, width, totalHeight, totalDepth, stepCount = 6, matId = 2, dirZ = 1) {
    const stepH = totalHeight / stepCount;
    const stepD = totalDepth / stepCount;
    for (let i = 0; i < stepCount; i++) {
      const curH = stepH * (i + 1);
      const zCenter = startZ + dirZ * (stepD * (i + 0.5));
      this.addBeveledBox(cx, baseY + curH * 0.5, zCenter, width * 0.5, curH * 0.5, stepD * 0.52, Math.min(0.02, stepH * 0.2), matId, {
        baseAO: 0.45,
        topAO: 0.96,
      });
    }
    return this;
  }

  /**
   * Sweep a sculpted closed tubular cross-section along an arbitrary 3D polyline `points`.
   * Supports per-point radii, fluting (`fluteCount`, `fluteAmp`), twist, and end-caps.
   * Ideal for gnarled tree trunks/branches, curved arch moldings, staffs, tripod legs & scrolls.
   */
  addSweptTube(points, radii, radialSegs = 10, matId = 1, options = {}) {
    const n = points.length;
    if (n < 2) return this;
    const partId = options.partId ?? 0.0;
    const baseAO = options.baseAO ?? 0.58;
    const topAO = options.topAO ?? 0.96;
    const uvScale = options.uvScale ?? 0.55;
    const fluteCount = options.fluteCount ?? 0;
    const fluteAmp = options.fluteAmp ?? 0.0;
    const twistRate = options.twistRate ?? 0.0;
    const capStart = options.capStart !== false;
    const capEnd = options.capEnd !== false;

    // Parallel-transport frame along the 3D curve so tubes NEVER kink or pinch!
    const tangents = [];
    const normals = [];
    const binormals = [];
    const dists = [0];

    for (let i = 0; i < n; i++) {
      const pPrev = points[Math.max(0, i - 1)];
      const pNext = points[Math.min(n - 1, i + 1)];
      let tx = pNext[0] - pPrev[0], ty = pNext[1] - pPrev[1], tz = pNext[2] - pPrev[2];
      const tl = Math.hypot(tx, ty, tz) || 1.0;
      tx /= tl; ty /= tl; tz /= tl;
      tangents.push([tx, ty, tz]);
      if (i > 0) {
        const d = Math.hypot(
          points[i][0] - points[i - 1][0],
          points[i][1] - points[i - 1][1],
          points[i][2] - points[i - 1][2]
        );
        dists.push(dists[i - 1] + d);
      }
    }

    // Initial orthonormal normal/binormal
    const t0 = tangents[0];
    let ax = Math.abs(t0[1]) < 0.92 ? 0 : 1;
    let ay = Math.abs(t0[1]) < 0.92 ? 1 : 0;
    let az = 0;
    let nx = ay * t0[2] - az * t0[1];
    let ny = az * t0[0] - ax * t0[2];
    let nz = ax * t0[1] - ay * t0[0];
    let nl = Math.hypot(nx, ny, nz) || 1.0;
    nx /= nl; ny /= nl; nz /= nl;
    let bx = t0[1] * nz - t0[2] * ny;
    let by = t0[2] * nx - t0[0] * nz;
    let bz = t0[0] * ny - t0[1] * nx;
    normals.push([nx, ny, nz]);
    binormals.push([bx, by, bz]);

    for (let i = 1; i < n; i++) {
      const t = tangents[i];
      const pn = normals[i - 1];
      const dot = pn[0] * t[0] + pn[1] * t[1] + pn[2] * t[2];
      let nnx = pn[0] - t[0] * dot;
      let nny = pn[1] - t[1] * dot;
      let nnz = pn[2] - t[2] * dot;
      const nnl = Math.hypot(nnx, nny, nnz);
      if (nnl > 1e-5) {
        nnx /= nnl; nny /= nnl; nnz /= nnl;
      } else {
        nnx = pn[0]; nny = pn[1]; nnz = pn[2];
      }
      const nbx = t[1] * nnz - t[2] * nny;
      const nby = t[2] * nnx - t[0] * nnz;
      const nbz = t[0] * nny - t[1] * nnx;
      normals.push([nnx, nny, nnz]);
      binormals.push([nbx, nby, nbz]);
    }

    const rings = [];
    for (let i = 0; i < n; i++) {
      const frac = i / (n - 1);
      const p = points[i];
      const baseR = typeof radii === 'number' ? radii : (radii[i] ?? radii[radii.length - 1]);
      const N = normals[i];
      const B = binormals[i];
      const ao = baseAO + (topAO - baseAO) * frac;
      const vCoord = dists[i] * uvScale;
      const twist = twistRate * frac * TAU;
      const ring = [];
      for (let j = 0; j <= radialSegs; j++) {
        const uFrac = j / radialSegs;
        const a = uFrac * TAU + twist;
        const flute = fluteCount > 0 ? (1.0 - fluteAmp * (0.5 + 0.5 * Math.cos(uFrac * TAU * fluteCount))) : 1.0;
        const r = Math.max(0.002, baseR * flute);
        const ca = Math.cos(a), sa = Math.sin(a);
        const rx = N[0] * ca + B[0] * sa;
        const ry = N[1] * ca + B[1] * sa;
        const rz = N[2] * ca + B[2] * sa;
        ring.push(this.pushVertex(
          p[0] + rx * r, p[1] + ry * r, p[2] + rz * r,
          rx, ry, rz,
          uFrac * Math.max(1.0, Math.round(TAU * baseR * uvScale)), vCoord,
          matId, ao, partId, fluteCount > 0 ? 0.85 : 0.45
        ));
      }
      rings.push(ring);
    }

    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < radialSegs; j++) {
        this.pushQuad(rings[i][j], rings[i][j + 1], rings[i + 1][j + 1], rings[i + 1][j]);
      }
    }

    if (capStart) {
      const p = points[0], t = tangents[0], r0 = typeof radii === 'number' ? radii : radii[0];
      if (r0 > 0.004) {
        const cIdx = this.pushVertex(p[0], p[1], p[2], -t[0], -t[1], -t[2], 0.5, 0.5, matId, baseAO, partId, 0.2);
        const N = normals[0], B = binormals[0];
        for (let j = 0; j < radialSegs; j++) {
          const a0 = (j / radialSegs) * TAU, a1 = ((j + 1) / radialSegs) * TAU;
          const v0 = this.pushVertex(p[0] + (N[0] * Math.cos(a0) + B[0] * Math.sin(a0)) * r0, p[1] + (N[1] * Math.cos(a0) + B[1] * Math.sin(a0)) * r0, p[2] + (N[2] * Math.cos(a0) + B[2] * Math.sin(a0)) * r0, -t[0], -t[1], -t[2], 0.5, 0.5, matId, baseAO, partId, 0.8);
          const v1 = this.pushVertex(p[0] + (N[0] * Math.cos(a1) + B[0] * Math.sin(a1)) * r0, p[1] + (N[1] * Math.cos(a1) + B[1] * Math.sin(a1)) * r0, p[2] + (N[2] * Math.cos(a1) + B[2] * Math.sin(a1)) * r0, -t[0], -t[1], -t[2], 0.5, 0.5, matId, baseAO, partId, 0.8);
          this.pushTri(cIdx, v1, v0);
        }
      }
    }
    if (capEnd) {
      const p = points[n - 1], t = tangents[n - 1], r1 = typeof radii === 'number' ? radii : radii[n - 1];
      if (r1 > 0.004) {
        const cIdx = this.pushVertex(p[0], p[1], p[2], t[0], t[1], t[2], 0.5, 0.5, matId, topAO, partId, 0.2);
        const N = normals[n - 1], B = binormals[n - 1];
        for (let j = 0; j < radialSegs; j++) {
          const a0 = (j / radialSegs) * TAU, a1 = ((j + 1) / radialSegs) * TAU;
          const v0 = this.pushVertex(p[0] + (N[0] * Math.cos(a0) + B[0] * Math.sin(a0)) * r1, p[1] + (N[1] * Math.cos(a0) + B[1] * Math.sin(a0)) * r1, p[2] + (N[2] * Math.cos(a0) + B[2] * Math.sin(a0)) * r1, t[0], t[1], t[2], 0.5, 0.5, matId, topAO, partId, 0.8);
          const v1 = this.pushVertex(p[0] + (N[0] * Math.cos(a1) + B[0] * Math.sin(a1)) * r1, p[1] + (N[1] * Math.cos(a1) + B[1] * Math.sin(a1)) * r1, p[2] + (N[2] * Math.cos(a1) + B[2] * Math.sin(a1)) * r1, t[0], t[1], t[2], 0.5, 0.5, matId, topAO, partId, 0.8);
          this.pushTri(cIdx, v0, v1);
        }
      }
    }
    return this;
  }

  /**
   * Sculpt a sharp-ridged cleaved geological boulder using Voronoi fracture planes + terraced strata.
   * Unlike smooth displaced spheres, produces crisp rock faces, ridges & flat strata ledges!
   */
  addSculptedRock(cx, cy, cz, rx, ry, rz, seed = 1.0, matId = 1, options = {}) {
    const partId = options.partId ?? 0.0;
    const subdiv = options.subdiv ?? 2; // 2 -> 320 crisp faceted triangles!
    const uvScale = options.uvScale ?? 0.9;

    // Generate 11 deterministic fracture cleavage planes around the unit sphere
    const planes = [];
    for (let k = 0; k < 11; k++) {
      const u = hash31(seed * 3.1 + k * 7.3, k * 1.9, seed);
      const v = hash31(k * 5.7, seed * 2.3 + k * 4.1, k * 2.7);
      const th = u * TAU;
      const ph = Math.acos(2.0 * v - 1.0);
      const d = 0.62 + 0.34 * hash31(k * 11.1, seed * 5.3, u + v);
      planes.push([Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th), d]);
    }
    // Add flat base cleavage & slight top ledge for grounded coastal boulders
    planes.push([0, -1, 0, 0.62]);
    planes.push([0.12, 0.98, -0.1, 0.82]);

    const t = (1.0 + Math.sqrt(5.0)) * 0.5;
    let pts = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ].map(([x, y, z]) => {
      const l = Math.hypot(x, y, z);
      return [x / l, y / l, z / l];
    });

    let faces = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ];

    for (let s = 0; s < subdiv; s++) {
      const cache = new Map();
      const mid = (a, b) => {
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        if (cache.has(key)) return cache.get(key);
        const pa = pts[a], pb = pts[b];
        const mx = pa[0] + pb[0], my = pa[1] + pb[1], mz = pa[2] + pb[2];
        const ml = Math.hypot(mx, my, mz) || 1.0;
        const idx = pts.length;
        pts.push([mx / ml, my / ml, mz / ml]);
        cache.set(key, idx);
        return idx;
      };
      const next = [];
      for (const [a, b, c] of faces) {
        const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
        next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
      }
      faces = next;
    }

    // Clip every ray onto the convex intersection of fracture planes + micro-strata stepping!
    const carved = pts.map(([dx, dy, dz]) => {
      let rMin = 1.18;
      for (let k = 0; k < planes.length; k++) {
        const pl = planes[k];
        const denom = dx * pl[0] + dy * pl[1] + dz * pl[2];
        if (denom > 0.15) {
          const hit = pl[3] / denom;
          // Smooth-min blend so cleavage ridges stay sharp but watertight
          if (hit < rMin) rMin = hit + 0.04 * (rMin - hit);
        }
      }
      const strata = 0.045 * Math.sin(dy * 11.5 + seed * 3.0);
      const ridge = 0.055 * Math.abs(Math.sin(dx * 5.2 + seed) * Math.cos(dz * 4.8 - seed));
      const rr = Math.max(0.42, rMin + strata + ridge);
      return [cx + dx * rx * rr, cy + dy * ry * rr, cz + dz * rz * rr];
    });

    // Emit crisp faceted triangles with sharp cleavage normals (blended slightly with radial for rim catch)
    for (const [ia, ib, ic] of faces) {
      const a = carved[ia], b = carved[ib], c = carved[ic];
      const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
      const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
      let fnx = e1y * e2z - e1z * e2y;
      let fny = e1z * e2x - e1x * e2z;
      let fnz = e1x * e2y - e1y * e2x;
      const fl = Math.hypot(fnx, fny, fnz);
      if (fl < 1e-8) continue;
      fnx /= fl; fny /= fl; fnz /= fl;

      const emitV = (p) => {
        const hFrac = Math.max(0.0, Math.min(1.0, (p[1] - (cy - ry)) / Math.max(2 * ry, 0.2)));
        const ao = 0.42 + 0.56 * hFrac;
        const u = (Math.atan2(p[2] - cz, p[0] - cx) / TAU + 0.5) * 2.0 * uvScale;
        const v = (p[1] - cy) * uvScale;
        return this.pushVertex(p[0], p[1], p[2], fnx, fny, fnz, u, v, matId, ao, partId, 0.88);
      };
      this.pushTri(emitV(a), emitV(b), emitV(c));
    }
    return this;
  }

  /**
   * Sculpt a flowing pleated cloth mantle / cloak shell with organic vertical folds & flared back hem.
   */
  addSculptedCloak(cx, topY, cz, rTop, rBot, height, segU = 22, segV = 8, pleats = 9, flareBack = 0.22, matId = 6, options = {}) {
    const partId = options.partId ?? 10.0;
    const baseAO = options.baseAO ?? 0.56;
    const topAO = options.topAO ?? 0.94;
    const angleStart = options.angleStart ?? 0.0;
    const angleSpan = options.angleSpan ?? TAU;
    const closed = Math.abs(angleSpan - TAU) < 1e-3;
    const thickness = options.thickness ?? 0.024;
    const pleatDepth = options.pleatDepth ?? 0.026;
    const squashZ = options.squashZ ?? 0.82;

    const outer = [];
    const inner = [];

    for (let iv = 0; iv <= segV; iv++) {
      const v = iv / segV; // 0 = neck/top, 1 = flared hem
      const y = topY - v * height;
      const easeR = rTop + (rBot - rTop) * Math.pow(v, 0.78);
      const backSweep = flareBack * Math.pow(v, 1.45);
      const ao = topAO + (baseAO - topAO) * v;
      const ringO = [];
      const ringI = [];

      for (let iu = 0; iu <= segU; iu++) {
        const u = iu / segU;
        const ang = angleStart + u * angleSpan;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const pleat = Math.sin(ang * pleats + v * 1.4) * pleatDepth * Math.pow(v, 0.85);
        // Back (-Z when facing +Z) flares outward gracefully like wind-draped wool
        const backWeight = Math.max(0.0, -sa);
        const r = easeR + pleat + backSweep * backWeight;
        const px = cx + ca * r;
        const pz = cz + sa * r * squashZ - backSweep * 0.55 * backWeight;

        // Slight scalloped hem drop
        const hemWave = v > 0.85 ? -0.02 * Math.sin(ang * pleats * 0.5) * ((v - 0.85) / 0.15) : 0.0;
        const nx = ca;
        const ny = (rBot - rTop) / Math.max(height, 0.1) * 0.45;
        const nz = sa / Math.max(squashZ, 0.2);

        ringO.push(this.pushVertex(px, y + hemWave, pz, nx, ny, nz, u * 2.0, v * 1.5, matId, ao, partId, 0.4));
        ringI.push(this.pushVertex(
          px - ca * thickness, y + hemWave, pz - sa * thickness,
          -nx, -ny, -nz,
          u * 2.0, v * 1.5, matId, ao * 0.65, partId, 0.2
        ));
      }
      outer.push(ringO);
      inner.push(ringI);
    }

    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        this.pushQuad(outer[iv][iu], outer[iv][iu + 1], outer[iv + 1][iu + 1], outer[iv + 1][iu]);
        this.pushQuad(inner[iv][iu], inner[iv + 1][iu], inner[iv + 1][iu + 1], inner[iv][iu + 1]);
      }
    }
    // Stitch hem rim watertight
    for (let iu = 0; iu < segU; iu++) {
      this.pushQuad(outer[segV][iu], outer[segV][iu + 1], inner[segV][iu + 1], inner[segV][iu]);
      this.pushQuad(inner[0][iu], inner[0][iu + 1], outer[0][iu + 1], outer[0][iu]);
    }
    // Stitch open front cape edges watertight when not a 360-degree mantle
    if (!closed) {
      for (let iv = 0; iv < segV; iv++) {
        this.pushQuad(inner[iv][0], outer[iv][0], outer[iv + 1][0], inner[iv + 1][0]);
        this.pushQuad(outer[iv][segU], inner[iv][segU], inner[iv + 1][segU], outer[iv + 1][segU]);
      }
    }
    return this;
  }

  /**
   * Sculpt a monumental classical/Nordic fluted column with stepped plinth, torus base,
   * entasis fluted shaft, bronze neck collar & flared carved capital!
   */
  addFlutedColumn(cx, baseY, cz, radius, height, flutes = 12, matId = 2, options = {}) {
    const partId = options.partId ?? 0.0;
    const bronzeMat = options.trimMatId ?? 3;
    const plinthH = Math.min(0.42, height * 0.11);
    const capH = Math.min(0.48, height * 0.12);
    const shaftY0 = baseY + plinthH;
    const shaftH = Math.max(0.4, height - plinthH - capH);

    // 1. Stepped square plinth + beveled sub-base
    this.addBeveledBox(cx, baseY + plinthH * 0.35, cz, radius * 1.48, plinthH * 0.35, radius * 1.48, 0.035, matId, {
      partId, baseAO: 0.42, topAO: 0.85,
    });
    this.addBeveledBox(cx, baseY + plinthH * 0.82, cz, radius * 1.24, plinthH * 0.22, radius * 1.24, 0.03, matId, {
      partId, baseAO: 0.58, topAO: 0.90,
    });

    // 2. Entasis fluted shaft (slightly swells at 1/3 height, tapers gracefully toward top!)
    const shaftPts = [];
    const shaftR = [];
    const steps = 6;
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      shaftPts.push([cx, shaftY0 + f * shaftH, cz]);
      const entasis = 1.0 + 0.045 * Math.sin(f * PI) - 0.12 * f;
      shaftR.push(radius * entasis);
    }
    this.addSweptTube(shaftPts, shaftR, flutes * 2, matId, {
      partId, baseAO: 0.62, topAO: 0.95, fluteCount: flutes, fluteAmp: 0.085, capStart: false, capEnd: false,
    });

    // 3. Torus base collar + bronze neck astragal ring
    this.addLathe([
      [radius * 1.02, 0.00, 1, -0.3],
      [radius * 1.18, 0.07, 1,  0.0],
      [radius * 1.04, 0.14, 1,  0.4],
    ], 16, bronzeMat, { cx, cy: shaftY0, cz, partId });

    this.addLathe([
      [radius * 0.88, 0.00, 1, -0.3],
      [radius * 1.02, 0.06, 1,  0.0],
      [radius * 0.88, 0.12, 1,  0.3],
    ], 16, bronzeMat, { cx, cy: shaftY0 + shaftH - 0.08, cz, partId });

    // 4. Flared carved capital (echinus + heavy abacus slab)
    const capY = shaftY0 + shaftH;
    this.addLathe([
      [radius * 0.88, 0.00,  0.95, -0.3],
      [radius * 1.14, capH * 0.38, 0.9, -0.2],
      [radius * 1.32, capH * 0.65, 0.8,  0.4],
      [radius * 1.28, capH * 0.72, 0.0,  1.0],
    ], 16, matId, { cx, cy: capY, cz, partId });

    this.addBeveledBox(cx, capY + capH * 0.84, cz, radius * 1.46, capH * 0.18, radius * 1.46, 0.03, matId, {
      partId, baseAO: 0.65, topAO: 0.98,
    });
    return this;
  }

  /**
   * Translate all currently buffered vertices by (dx, dy, dz).
   */
  translate(dx, dy, dz) {
    for (let i = 0; i < this.verts.length; i += VERTEX_FLOATS) {
      this.verts[i]     += dx;
      this.verts[i + 1] += dy;
      this.verts[i + 2] += dz;
    }
    return this;
  }

  finish() {
    const vc = this.verts.length / VERTEX_FLOATS;
    const useUint32 = vc > 65535;
    return {
      vertices: new Float32Array(this.verts),
      indices: useUint32 ? new Uint32Array(this.indices) : new Uint16Array(this.indices),
      vertexCount: vc,
      indexCount: this.indices.length,
      isUint32: useUint32,
    };
  }
}
