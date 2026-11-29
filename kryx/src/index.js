// KRYX — Continuum Field 3D Rendering & Causal Logic Engine
// Public Library Entry Point (Zero External Runtime Dependencies)

export { KryxEngine } from './core/engine.js';
export { SceneDNA, SpatialFieldArena, MATERIAL_IDS, DNA_FLOAT_COUNT } from './core/arena.js';
export { compileSceneFieldAtoms } from './core/field-compiler.js';
export { EquilibriumEngine, ENGINE_STATES, MAX_WAVES } from './core/equilibrium.js';
export { CameraReader, CAMERA_PRESETS } from './core/camera.js';
export { WorldRadianceCache, RADIANCE_GRID, BOUND_FIELD } from './core/radiance.js';
export { KryxProfiler } from './core/profiler.js';
export { KryxRenderer, QUALITY_PRESETS, VIZ_MODES, SHADOW_MAP_SIZE } from './gpu/renderer.js';
export * as KryxMath from './core/math.js';
