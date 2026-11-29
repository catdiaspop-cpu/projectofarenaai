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
  addTri(a, b, c) { this.pushTri(a, b, c); }
  addQuad(a, b, c, d) { this.pushQuad(a, b, c, d); }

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
        row.push(this.pushVertex(ca * r, baseY, sa * r, ca * nr, ny, sa * nr, u, v, matId, ao, partId, edge));
      }
      rings.push(row);
    }

    for (let pi = 0; pi < rings.length - 1; pi++) {
      for (let s = 0; s < segments; s++) {
        this.pushQuad(rings[pi][s], rings[pi][s + 1], rings[pi + 1][s + 1], rings[pi + 1][s]);
      }
    }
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
  }

  /**
   * Build a cone / spire centered at (cx, cy, cz) with base radius r and height h.
   */
  addCone(cx, cy, cz, radius, height, segs = 12, matId = 2, options = {}) {
    this.addCylinder(cx, cy, cz, radius, 0.002, height, segs, matId, options);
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
