// KRYX v0.7 — Modular Adaptive Photoreal Engine & JS/TS/HTML Game SDK
// Public Library Entry Point (Zero External Runtime Dependencies)

export { KryxEngine } from './core/engine.js';
export { KryxWorld } from './core/world.js';
export { KryxPlayer, buildPlayerGeometry } from './core/player.js';
export { MeshBuilder, VERTEX_FLOATS, VERTEX_STRIDE } from './core/mesh-builder.js';
export { SceneDNA, SpatialFieldArena, MATERIAL_IDS, DNA_FLOAT_COUNT } from './core/arena.js';
export { compileSceneFieldAtoms, createSanctuaryCollider, CAUSEWAY_SLABS } from './core/field-compiler.js';
export { EquilibriumEngine, ENGINE_STATES, MAX_WAVES } from './core/equilibrium.js';
export { CameraReader, CAMERA_PRESETS } from './core/camera.js';
export { WorldRadianceCache, RADIANCE_GRID, BOUND_FIELD } from './core/radiance.js';
export { KryxProfiler } from './core/profiler.js';
export {
  AdaptivePowerController,
  PowerGovernor,
  POWER_MODES,
  THERMAL_STATES,
} from './core/power.js';
export {
  KryxRenderer,
  QUALITY_PRESETS,
  VIZ_MODES,
  XRAY_MODES,
  SHADOW_MAP_SIZE,
} from './gpu/renderer.js';
export {
  resolveQualityPreset,
  estimateProfileBytes,
  qualityResourceSummary,
} from './gpu/quality.js';
export {
  LruCache,
  TextureCache,
  RenderTargetPool,
  estimateTextureBytes,
} from './gpu/texture-cache.js';
export {
  compileShader,
  linkProgram,
  acquireProgram,
  releaseProgram,
  releaseAllPrograms,
  getUniformLocations,
  maxAnisotropy,
  createTexture2D,
  createTexture2DArray,
  createTextureFromSource,
  deleteTexture,
  deleteFramebuffer,
  deleteRenderbuffer,
} from './gpu/gl-utils.js';
export {
  createMeshVao,
  createMoteVao,
  deleteMeshVao,
} from './gpu/mesh-vao.js';

// JS / TS / HTML Game SDK
export { KryxGame, EventBus } from './sdk/game.js';
export { InputManager } from './sdk/input.js';
export { ProceduralAudio } from './sdk/audio.js';
export { parseOBJ } from './sdk/obj-loader.js';
export { registerKryxElements } from './sdk/html-element.js';

export * as KryxMath from './core/math.js';