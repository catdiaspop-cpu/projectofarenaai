// KRYX v0.7 — GPU Mesh / Instanced Vertex Array Assembly
// Isolated from the renderer so alternate renderers, tools and headless tests can
// share exactly the same 48-byte vertex layout and instancing path.

import { VERTEX_STRIDE } from '../core/mesh-builder.js';

export function createMeshVao(gl, mesh, options = {}) {
  const {
    instances = null,
    dynamicInstances = false,
    maxDynamicInstances = 256,
    drawMode = 0,
    castShadow = true,
  } = options;

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);

  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERTEX_STRIDE, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERTEX_STRIDE, 24);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 4, gl.FLOAT, false, VERTEX_STRIDE, 32);

  let instVbo = null;
  let instanceCount = 0;
  if (dynamicInstances || (instances && instances.length > 0)) {
    instVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
    if (dynamicInstances) {
      gl.bufferData(gl.ARRAY_BUFFER, maxDynamicInstances * 32, gl.DYNAMIC_DRAW);
    } else {
      gl.bufferData(gl.ARRAY_BUFFER, instances, gl.STATIC_DRAW);
      instanceCount = Math.floor(instances.length / 8);
    }
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(5, 1);
  }

  const ibo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return {
    vao,
    vbo,
    ibo,
    instVbo,
    indexCount: mesh.indexCount,
    indexType: mesh.isUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
    instanceCount,
    drawMode,
    castShadow: castShadow !== false,
    gpuBytes:
      mesh.vertices.byteLength +
      mesh.indices.byteLength +
      (dynamicInstances ? maxDynamicInstances * 32 : (instances ? instances.byteLength : 0)),
  };
}

export function createMoteVao(gl, moteData) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const quad = new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

  const instVbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
  gl.bufferData(gl.ARRAY_BUFFER, moteData.data, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);
  gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
  gl.vertexAttribDivisor(2, 1);

  gl.bindVertexArray(null);
  return {
    vao,
    vbo,
    instVbo,
    count: moteData.count,
    gpuBytes: quad.byteLength + moteData.data.byteLength,
  };
}

export function deleteMeshVao(gl, mesh) {
  if (!mesh) return;
  if (mesh.vao) gl.deleteVertexArray(mesh.vao);
  if (mesh.vbo) gl.deleteBuffer(mesh.vbo);
  if (mesh.ibo) gl.deleteBuffer(mesh.ibo);
  if (mesh.instVbo) gl.deleteBuffer(mesh.instVbo);
}

export function deleteMoteVao(gl, mote) {
  deleteMeshVao(gl, mote);
}