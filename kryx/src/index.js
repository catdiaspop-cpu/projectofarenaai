// KRYX v0.5 — Photoreal Zero-Flush Single-Pass 3D Engine & JS/TS/HTML Game SDK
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
export { KryxRenderer, QUALITY_PRESETS, VIZ_MODES, XRAY_MODES, SHADOW_MAP_SIZE } from './gpu/renderer.js';

// JS / TS / HTML Game SDK
export { KryxGame, EventBus } from './sdk/game.js';
export { InputManager } from './sdk/input.js';
export { ProceduralAudio } from './sdk/audio.js';
export { parseOBJ } from './sdk/obj-loader.js';
export { registerKryxElements } from './sdk/html-element.js';

export * as KryxMath from './core/math.js';
