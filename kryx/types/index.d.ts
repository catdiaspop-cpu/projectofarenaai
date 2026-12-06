// KRYX v0.7 TypeScript Declarations — Modular Adaptive 3D Engine & Game SDK

export type MaterialId = 1 | 2 | 3 | 4 | 5 | 6;

export const MATERIAL_IDS: Readonly<{
  BASALT: 1;
  TRAVERTINE: 2;
  BRONZE_GOLD: 3;
  POOL_FLOOR: 4;
  FJORD_CLIFF: 5;
  OBSIDIAN_CORE: 6;
}>;

export const VERTEX_FLOATS: 12;
export const VERTEX_STRIDE: 48;
export const SHADOW_MAP_SIZE: 1536;
export const MAX_WAVES: number;
export const DNA_FLOAT_COUNT: number;

export type QualityPresetId = 'eco' | 'balanced' | 'ultra';

export interface QualityPreset {
  id: QualityPresetId;
  name: string;
  label: string;
  renderScale: number;
  maxDpr: number;
  qualityLevel: number;
  maxConvergence: number;
  bakeRowsPerFrame: number;
  shadowSize: number;
  materialSize: number;
  materialLayers: number;
  environmentSize: number;
  maxAniso: number;
  targetFPS: number;
  minDynamicScale: number;
  maxDynamicScale: number;
  textureCacheMB: number;
  powerPreference: 'default' | 'low-power' | 'high-performance';
}

export const QUALITY_PRESETS: readonly QualityPreset[];

export function resolveQualityPreset(q?: number | QualityPresetId | Partial<QualityPreset>): QualityPreset;
export function estimateProfileBytes(profile: QualityPreset, geometryBytes?: number, hdrBytesPerPixel?: number): number;
export function qualityResourceSummary(profile: QualityPreset): string;

export type PowerMode = 'auto' | 'performance' | 'saver';
export type ThermalState = 'nominal' | 'fair' | 'serious' | 'critical';
export const POWER_MODES: readonly PowerMode[];
export const THERMAL_STATES: readonly ThermalState[];

export interface CacheEntry<T = unknown> {
  key: string;
  value: T;
  bytes: number;
  refs: number;
  lastUsed: number;
}

export interface CacheStats {
  entries: number;
  bytes: number;
  maxBytes: number;
  maxEntries: number;
  evictions: number;
}

export class LruCache<T = unknown> {
  constructor(options?: {
    maxBytes?: number;
    maxEntries?: number;
    onEvict?: (entry: { key: string; value: T; bytes: number; reason: string }) => void;
  });
  readonly size: number;
  readonly byteLength: number;
  maxBytes: number;
  maxEntries: number;
  entries: Map<string, CacheEntry<T>>;
  get(key: string): T | undefined;
  peek(key: string): T | undefined;
  set(key: string, value: T, options?: number | { bytes?: number; size?: number; refs?: number }): T;
  acquire(key: string, factory: T | (() => T), options?: { bytes?: number; refs?: number }): T;
  release(key: string): boolean;
  has(key: string): boolean;
  delete(key: string, reason?: string): boolean;
  clear(reason?: string): void;
  resize(options?: { maxBytes?: number; maxEntries?: number }): void;
  trim(targetBytes?: number): void;
  getStats(): CacheStats;
}

export interface CachedImage {
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  bytes: number;
  close?: () => void;
}

export class TextureCache extends LruCache<unknown> {
  constructor(options?: {
    gl?: WebGL2RenderingContext;
    maxBytes?: number;
    maxEntries?: number;
    onEvict?: (entry: { key: string; value: unknown; bytes: number; reason: string }) => void;
  });
  inFlight: Map<string, Promise<unknown>>;
  hits: number;
  misses: number;
  loads: number;
  get(key: string): unknown | undefined;
  getOrCreate<T>(key: string, factory: T | (() => T), options?: { bytes?: number }): T;
  load<T>(key: string, loader: (() => Promise<T> | T) | T, options?: { bytes?: number }): Promise<T>;
  loadImage(url: string, options?: Record<string, unknown>): Promise<CachedImage>;
  acquireTexture(key: string, source: unknown, options?: Record<string, unknown>): unknown;
  loadTexture(url: string, options?: Record<string, unknown> & { key?: string }): Promise<unknown>;
  getGpuByteLength(): number;
  getStats(): CacheStats & {
    inFlight: number;
    hits: number;
    misses: number;
    loads: number;
    hitRate: number;
    gpuBytes: number;
  };
}

export class RenderTargetPool {
  constructor(options?: {
    maxBytes?: number;
    maxEntries?: number;
    createTarget?: (width: number, height: number, options: Record<string, unknown>) => unknown;
    destroyTarget?: (target: unknown) => void;
  });
  static key(width: number, height: number, format?: string, depth?: boolean): string;
  acquire(width: number, height: number, options?: Record<string, unknown>): unknown;
  release(width: number, height: number, options?: Record<string, unknown>): boolean;
  clear(): void;
  getStats(): CacheStats;
}

export function estimateTextureBytes(width: number, height: number, depth?: number, bytesPerPixel?: number, mipmaps?: boolean): number;

export interface PowerMetrics {
  mode: PowerMode;
  adaptive: boolean;
  targetFps: number;
  frameIntervalMs: number;
  renderScale: number;
  minScale: number;
  maxScale: number;
  maxAllowedScale: number;
  batteryLevel: number;
  charging: boolean;
  thermalState: ThermalState;
  lowPower: boolean;
  frameTimeEma: number;
  cpuTimeEma: number;
  gpuTimeEma: number;
}

export class AdaptivePowerController {
  constructor(options?: {
    mode?: PowerMode;
    adaptive?: boolean;
    baseFps?: number;
    targetFPS?: number;
    fpsCap?: number;
    minScale?: number;
    maxScale?: number;
    initialScale?: number;
    onScaleChange?: (scale: number) => void;
  });
  mode: PowerMode;
  adaptive: boolean;
  baseFps: number;
  targetFps: number;
  frameInterval: number;
  scale: number;
  minScale: number;
  maxScale: number;
  batteryLevel: number;
  charging: boolean;
  thermalState: ThermalState;
  readonly isLowPower: boolean;
  readonly scaleCeiling: number;
  setQualityProfile(profile: QualityPreset): void;
  setMode(mode: PowerMode | 'balanced'): boolean;
  setAdaptive(enabled: boolean): void;
  setTargetFPS(fps: number): number;
  setBattery(state?: { level?: number; charging?: boolean }): void;
  setThermalState(state: ThermalState): void;
  update(sample?: { cpuMs?: number; gpuMs?: number; frameMs?: number }): boolean;
  shouldRender(nowMs: number, lastRenderMs: number): boolean;
  nextDelay(nowMs: number, lastRenderMs: number): number;
  getMetrics(): PowerMetrics;
}

export { AdaptivePowerController as PowerGovernor };

export interface VizModeInfo {
  id: number;
  key: string;
  short: string;
  name: string;
  label: string;
}

export const VIZ_MODES: readonly VizModeInfo[];
export const XRAY_MODES: readonly VizModeInfo[];

export interface CompiledMesh {
  vertices: Float32Array;
  indices: Uint16Array | Uint32Array;
  vertexCount: number;
  indexCount: number;
  isUint32: boolean;
}

export class MeshBuilder {
  addVertex(
    x: number, y: number, z: number,
    nx: number, ny: number, nz: number,
    u: number, v: number,
    matId: number, ao?: number, wet?: number, partId?: number
  ): number;
  addTri(i0: number, i1: number, i2: number): this;
  addQuad(i0: number, i1: number, i2: number, i3: number): this;
  addBeveledBox(
    cx: number, cy: number, cz: number,
    hx: number, hy: number, hz: number,
    bevel: number, matId: MaterialId | number,
    options?: { baseAO?: number; topAO?: number; partId?: number; wet?: number }
  ): this;
  addLathe(
    profile: ReadonlyArray<[number, number, number?, number?, number?, number?]>,
    segments: number,
    matId: MaterialId | number,
    options?: {
      cx?: number; cy?: number; cz?: number;
      partId?: number; baseAO?: number; topAO?: number;
      uvScale?: number; waveAmp?: number; waveFreq?: number;
    }
  ): this;
  addBoulder(
    radius?: number,
    seed?: number,
    matId?: MaterialId | number,
    subdivisions?: number
  ): this;
  addTerrain(
    sizeX: number,
    sizeZ: number,
    segsX: number,
    segsZ: number,
    heightFn: (x: number, z: number) => number,
    matId?: MaterialId | number,
    uvScale?: number
  ): this;
  addSphere(
    cx: number, cy: number, cz: number,
    rx: number, ry: number, rz: number,
    latSegs?: number, lonSegs?: number,
    matId?: MaterialId | number,
    options?: { partId?: number; baseAO?: number; topAO?: number; wet?: number; squashY?: number }
  ): this;
  addCylinder(
    cx: number, cy: number, cz: number,
    rBottom: number, rTop: number, height: number,
    segs?: number,
    matId?: MaterialId | number,
    options?: { partId?: number; baseAO?: number; topAO?: number; wet?: number }
  ): this;
  addCone(
    cx: number, cy: number, cz: number,
    radius: number, height: number, segments?: number,
    matId?: MaterialId | number,
    options?: { partId?: number; baseAO?: number; topAO?: number; wet?: number }
  ): this;
  addStairs(
    cx: number, baseY: number, startZ: number,
    width: number, totalHeight: number, totalDepth: number,
    stepCount?: number,
    matId?: MaterialId | number,
    dirZ?: number
  ): this;
  addSweptTube(
    points: ReadonlyArray<[number, number, number]>,
    radii: number | ReadonlyArray<number>,
    radialSegs?: number,
    matId?: MaterialId | number,
    options?: { partId?: number; baseAO?: number; topAO?: number; uvScale?: number; fluteCount?: number; fluteAmp?: number; twistRate?: number; capStart?: boolean; capEnd?: boolean }
  ): this;
  addSculptedRock(
    cx: number, cy: number, cz: number,
    rx: number, ry: number, rz: number,
    seed?: number, matId?: MaterialId | number,
    options?: { partId?: number; subdiv?: number; uvScale?: number }
  ): this;
  addSculptedCloak(
    cx: number, topY: number, cz: number,
    rTop: number, rBot: number, height: number,
    segU?: number, segV?: number, pleats?: number, flareBack?: number,
    matId?: MaterialId | number,
    options?: { partId?: number; baseAO?: number; topAO?: number; angleStart?: number; angleSpan?: number; thickness?: number; pleatDepth?: number; squashZ?: number }
  ): this;
  addFlutedColumn(
    cx: number, baseY: number, cz: number,
    radius: number, height: number, flutes?: number,
    matId?: MaterialId | number,
    options?: { partId?: number; trimMatId?: MaterialId | number }
  ): this;
  translate(dx: number, dy: number, dz: number): this;
  finish(): CompiledMesh;
}

export interface WorldBoxSpec {
  id?: string;
  x?: number; y?: number; z?: number;
  hx?: number; hy?: number; hz?: number;
  bevel?: number;
  material?: MaterialId | number;
}

export interface WorldBoulderSpec {
  id?: string;
  x?: number; y?: number; z?: number;
  radius?: number;
  seed?: number;
  material?: MaterialId | number;
}

export interface InstanceTransform {
  x?: number; y?: number; z?: number;
  scale?: number;
  rotY?: number;
  tiltX?: number;
  tiltZ?: number;
  ao?: number;
}

export interface WorldMeshOptions {
  name?: string;
  castShadow?: boolean;
  drawMode?: number;
}

export interface WorldInstancedOptions {
  castShadow?: boolean;
  drawMode?: number;
}

export class KryxWorld {
  dna: SceneDNA;
  entities: SpatialFieldArena;
  customMeshes: Array<{ id: number; name: string; mesh: CompiledMesh; castShadow: boolean; drawMode: number }>;
  customInstanced: Array<{ id: number; name: string; mesh: CompiledMesh; instances: Float32Array; count: number; castShadow: boolean; drawMode: number }>;
  includeSanctuary: boolean;
  version: number;
  constructor(options?: {
    includeSanctuary?: boolean;
    maxEntities?: number;
    dna?: SceneDNA;
    scene?: Record<string, number>;
  });
  createMeshBuilder(): MeshBuilder;
  addMesh(mesh: CompiledMesh, options?: WorldMeshOptions): this;
  addInstanced(name: string, mesh: CompiledMesh, instances: Float32Array | InstanceTransform[], options?: WorldInstancedOptions): this;
  addInstanced(mesh: CompiledMesh, instances: Float32Array | InstanceTransform[], options?: WorldInstancedOptions): this;
  addBox(spec: WorldBoxSpec): this;
  addBox(x: number, y?: number, z?: number, hx?: number, hy?: number, hz?: number, material?: MaterialId | number, bevel?: number): this;
  addBoulder(spec: WorldBoulderSpec): this;
  addBoulder(x: number, y?: number, z?: number, radius?: number, seed?: number, material?: MaterialId | number): this;
  addTerrain(
    sizeX: number,
    sizeZ: number,
    segsX: number,
    segsZ: number,
    heightFn: (x: number, z: number) => number,
    material?: MaterialId | number
  ): this;
  setSun(elevationDeg: number, azimuthDeg: number): this;
  setAtmosphere(params: Record<string, number>): this;
  compile(): {
    includeSanctuary: boolean;
    meshes: Array<{ id: number; name: string; mesh: CompiledMesh; castShadow: boolean; drawMode: number }>;
    instanced: Array<{ id: number; name: string; mesh: CompiledMesh; instances: Float32Array; count: number; castShadow: boolean; drawMode: number }>;
    sun: { elevationDeg: number; azimuthDeg: number } | null;
    atmosphere: Record<string, number> | null;
    totalTriangles: number;
    gpuBytes: number;
  };
}

export interface SanctuaryCollider {
  sampleFloorHeight(x: number, z: number, currentY?: number): number;
  resolveHorizontal(pos: Float32Array | number[], radius?: number): void;
}

export interface InputState {
  moveX: number;
  moveY: number;
  lookX: number;
  lookY: number;
  jump: boolean;
  sprint: boolean;
  action: boolean;
  anyActive: boolean;
}

export class InputManager {
  keys: Set<string>;
  deadzone: number;
  onWake: (() => void) | null;
  readonly state: InputState;
  constructor(target?: EventTarget | null);
  attach(target?: EventTarget | null): void;
  detach(): void;
  setVirtualStick(x: number, y: number): void;
  addVirtualLook(dx: number, dy: number): void;
  setVirtualButton(name: 'jump' | 'sprint' | 'action', pressed: boolean): void;
  resetVirtual(): void;
  poll(): InputState;
  dispose(): void;
}

export class ProceduralAudio {
  enabled: boolean;
  enable(): boolean;
  disable(): void;
  toggle(): boolean;
  playFootstep(inWater?: boolean, strength?: number): void;
  playJump(inWater?: boolean): void;
  playStaffPulse(): void;
  playRelicPickup(count?: number): void;
  dispose(): void;
}

export function buildPlayerGeometry(): CompiledMesh;

export class KryxPlayer {
  enabled: boolean;
  visible: boolean;
  position: Float32Array;
  velocity: Float32Array;
  yaw: number;
  radius: number;
  walkSpeed: number;
  sprintSpeed: number;
  jumpSpeed: number;
  gravity: number;
  grounded: boolean;
  inWater: boolean;
  waterDepth: number;
  stridePhase: number;
  speedNorm: number;
  pulseEnergy: number;
  isMoving: boolean;
  readonly uniformTransform: Float32Array;
  readonly uniformAnim: Float32Array;
  readonly staffLight: Float32Array;
  onFootstep: ((pos: Float32Array, inWater: boolean, speedNorm: number) => void) | null;
  onJump: ((pos: Float32Array, inWater: boolean) => void) | null;
  onPulse: ((pos: Float32Array) => void) | null;
  constructor(options?: {
    enabled?: boolean;
    spawn?: [number, number, number];
    yaw?: number;
    radius?: number;
    walkSpeed?: number;
    sprintSpeed?: number;
    jumpSpeed?: number;
    gravity?: number;
    onFootstep?: (pos: Float32Array, inWater: boolean, speedNorm: number) => void;
    onJump?: (pos: Float32Array, inWater: boolean) => void;
    onPulse?: (pos: Float32Array) => void;
  });
  setEnabled(enabled: boolean, snapSpawn?: boolean): void;
  teleport(x: number, y: number, z: number, yaw?: number): void;
  triggerPulse(equilibrium?: unknown): void;
  step(
    dt: number,
    input: Partial<InputState>,
    camera: CameraReader,
    collider: SanctuaryCollider,
    equilibrium?: unknown
  ): boolean;
}

export class EventBus {
  on(event: string, fn: (payload: any) => void): () => void;
  off(event: string, fn: (payload: any) => void): void;
  emit(event: string, payload?: any): void;
  clear(): void;
}

export interface RaycastHit {
  hit: true;
  t: number;
  point: [number, number, number];
  id: string;
  tag: string;
  kind: 'box' | 'collectible';
}

export class KryxGame {
  engine: KryxEngine;
  events: EventBus;
  score: number;
  collectedCount: number;
  elapsedTime: number;
  readonly collectibles: Array<{
    id: string;
    x: number; y: number; z: number;
    radius: number;
    points: number;
    scale: number;
    collected: boolean;
  }>;
  readonly remainingCollectibles: number;
  constructor(engine: KryxEngine, options?: { autoAttach?: boolean });
  onUpdate(fn: (dt: number, input: InputState, engine: KryxEngine) => void): () => void;
  addBoxCollider(spec: {
    id?: string;
    minX: number; minY: number; minZ: number;
    maxX: number; maxY: number; maxZ: number;
    tag?: string;
  }): unknown;
  addTrigger(spec: {
    id?: string;
    x: number; y?: number; z: number;
    radius?: number;
    once?: boolean;
    onEnter?: (ev: { trigger: unknown; player: KryxPlayer }) => void;
    onExit?: (ev: { trigger: unknown; player: KryxPlayer }) => void;
  }): unknown;
  addCollectible(spec: {
    id?: string;
    x: number; y?: number; z: number;
    radius?: number;
    points?: number;
    scale?: number;
    onCollect?: (ev: { collectible: unknown; score: number; collected: number; total: number }) => void;
  }): unknown;
  resetCollectibles(): void;
  raycast(origin: [number, number, number], dir: [number, number, number], maxDist?: number): RaycastHit | null;
  step(dt: number, input: InputState, ctx?: KryxEngine): void;
  dispose(): void;
}

export function parseOBJ(
  objText: string,
  options?: {
    materialId?: MaterialId | number;
    scale?: number;
    offset?: [number, number, number];
    centerBottom?: boolean;
    partId?: number;
    ao?: number;
  }
): CompiledMesh;

export function registerKryxElements(registry?: CustomElementRegistry | null): boolean;

export class SceneDNA {
  readonly lawBuffer: Float32Array;
  readonly byteLength: number;
  constructor(overrides?: Record<string, number>);
  setSun(elevationDeg: number, azimuthDeg: number): boolean;
  setAtmosphere(params: Record<string, number>): boolean;
  setWater(params: Record<string, number>): boolean;
  setRingSpin(speed: number): boolean;
}

export class SpatialFieldArena {
  readonly capacity: number;
  readonly byteLength: number;
  activeCount: number;
  constructor(capacity?: number);
  spawn(x: number, y: number, z: number, vx?: number, vy?: number, vz?: number, drag?: number): number;
  applyImpulse(cx: number, cy: number, cz: number, radius: number, strength: number): number;
  step(dt: number): number;
}

export class CameraReader {
  position: Float32Array;
  target: Float32Array;
  forward: Float32Array;
  right: Float32Array;
  up: Float32Array;
  viewProj: Float32Array;
  yaw: number;
  pitch: number;
  distance: number;
  fovDeg: number;
  aspect: number;
  autoOrbit: boolean;
  isMoving: boolean;
  constructor(preset?: unknown);
  orbit(dYaw: number, dPitch: number): void;
  zoom(delta: number): void;
  applyPreset(id: string, instant?: boolean): boolean;
  updateMatrices(w: number, h: number, snapHistory?: boolean): void;
  step(dt: number, w: number, h: number): void;
}

export interface PowerState extends PowerMetrics {
  effectiveRenderScale: number;
  renderWidth: number;
  renderHeight: number;
  textureCache: ReturnType<TextureCache['getStats']>;
  materialCache: ReturnType<TextureCache['getStats']>;
}

export class KryxProfiler {
  fps: number;
  frameMs: number;
  cpuMs: number;
  gpuMs: number;
  drawCallsThisFrame: number;
  drawCallsPerSec: number;
  raysSavedPct: number;
  cacheHitPct: number;
  scissorCoveragePct: number;
  state: string;
  convergenceProgress: number;
  activeWaves: number;
  totalEnergy: number;
  sceneDnaBytes: number;
  vramBytes: number;
  jsHeapMB: number;
  targetFps: number;
  renderScale: number;
  powerMode: PowerMode;
  batteryLevel: number;
  thermalState: ThermalState;
  sleepDurationSec: number;
  activeDurationSec: number;
  readonly coldSleepRatioPct: number;
  recordFrame(sample: Record<string, number | string>): void;
}

export class WorldRadianceCache {
  constructor(sceneDNA: SceneDNA);
  rowsPerFrame: number;
  dirtyRowMask: number;
  totalFullBakes: number;
  totalRowBakes: number;
  cameraFramesServedFromCache: number;
  readonly isDirty: boolean;
  readonly cacheHitRatio: number;
  readonly vramBytes: number;
  consumeBakeRect(): Int32Array | null;
  recordCameraRead(cameraMoved: boolean): void;
  syncEpochs(): void;
  invalidate(): void;
}

export class KryxRenderer {
  constructor(canvas: HTMLCanvasElement, options?: {
    quality?: number | QualityPresetId | Partial<QualityPreset>;
    powerPreference?: 'default' | 'low-power' | 'high-performance';
    antialias?: boolean;
    failIfMajorPerformanceCaveat?: boolean;
    onContextLost?: () => void;
    onContextRestored?: () => void;
  });
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  qualityPreset: QualityPreset;
  qualityIndex: number;
  resourceProfile: QualityPreset;
  renderW: number;
  renderH: number;
  dynamicScale: number;
  vramBytes: number;
  fieldStats: { totalTriangles: number; compileMs: number };
  textureCache: TextureCache;
  materialCache: TextureCache;
  contextLost: boolean;
  setQuality(presetOrIndex: number | QualityPresetId | Partial<QualityPreset>): boolean;
  setDynamicScale(scale: number): boolean;
  getEffectiveRenderScale(): number;
  resize(cssWidth: number, cssHeight: number, dpr?: number): boolean;
  setVizMode(mode: number): boolean;
  markEnvironmentDirty(): void;
  setDynamicInstances(float32Data: Float32Array, count: number): void;
  loadCustomWorld(worldDescriptor: ReturnType<KryxWorld['compile']> | null): void;
  rebuild(): void;
  dispose(): void;
}

export class KryxEngine {
  canvas: HTMLCanvasElement;
  scene: SceneDNA;
  camera: CameraReader;
  equilibrium: EquilibriumEngine;
  radiance: WorldRadianceCache;
  profiler: KryxProfiler;
  renderer: KryxRenderer;
  power: AdaptivePowerController;
  player: KryxPlayer;
  input: InputManager;
  audio: ProceduralAudio;
  playerMode: boolean;
  readonly isFrameScheduled: boolean;
  constructor(
    canvas: HTMLCanvasElement,
    options?: {
      quality?: number | QualityPresetId | Partial<QualityPreset>;
      powerMode?: PowerMode;
      powerSaver?: boolean;
      powerPreference?: 'default' | 'low-power' | 'high-performance';
      targetFPS?: number;
      fps?: number;
      adaptiveResolution?: boolean;
      antialias?: boolean;
      failIfMajorPerformanceCaveat?: boolean;
      scene?: Record<string, number>;
      camera?: unknown;
      player?: Record<string, unknown>;
      playerMode?: boolean;
      attachInput?: boolean;
      onTelemetry?: (profiler: KryxProfiler) => void;
      onStateChange?: (state: string, profiler: KryxProfiler) => void;
      onPlayerModeChange?: (enabled: boolean) => void;
    }
  );
  start(): void;
  stop(): void;
  wake(): void;
  resize(): boolean;
  setQuality(level: number | QualityPresetId | Partial<QualityPreset>): void;
  setPowerMode(mode: PowerMode): boolean;
  setAdaptiveResolution(enabled: boolean): void;
  setTargetFPS(fps: number): number;
  getPowerState(): PowerState;
  setPlayerMode(enabled: boolean): void;
  togglePlayerMode(): boolean;
  triggerPlayerPulse(): boolean;
  setVirtualStick(x: number, y: number): void;
  addVirtualLook(dx: number, dy: number): void;
  setVirtualButton(name: 'jump' | 'sprint' | 'action', pressed: boolean): void;
  addUpdateHook(fn: (dt: number, input: InputState, engine: KryxEngine) => void): () => void;
  loadWorld(world: KryxWorld | ReturnType<KryxWorld['compile']>): void;
  setVizMode(modeId: number): void;
  setReprojection(enabled: boolean): void;
  setSun(elevationDeg: number, azimuthDeg: number): void;
  setAtmosphere(params: Record<string, number>): void;
  setWater(params: Record<string, number>): void;
  setRingSpin(speed: number): void;
  setRain(enabled: boolean): void;
  setAutoOrbit(enabled: boolean): void;
  applyCameraPreset(id: string): void;
  dropStoneAtScreen(normX: number, normY: number, strength?: number): { x: number; z: number } | null;
  dropStoneAtWorld(x: number, z: number, strength?: number): void;
  spawnWave(x: number, z: number, strength?: number): void;
  restoreCalmEquilibrium(): void;
  runLiveBenchmark(onProgress?: (msg: string) => void): Promise<Record<string, unknown>>;
  dispose(): void;
}

export class EquilibriumEngine {
  constructor(sceneDNA: SceneDNA);
  time: number;
  activeWaves: number;
  totalEnergy: number;
  state: string;
  scissor: Int32Array;
  scissorCoverage: number;
  scissorActive: boolean;
  waveA: Float32Array;
  waveB: Float32Array;
  spawnWaveDirect(x: number, z: number, amplitude?: number, wavelength?: number, groupSpeed?: number, packetWidth?: number, damping?: number, depth?: number, excludeObstacleBit?: number): number;
  spawnWave(x: number, z: number, options?: Record<string, number>): number;
  dropStone(x: number, z: number, strength?: number): void;
  restoreEquilibrium(): void;
  invalidateConvergence(): void;
  step(dt: number, camera: CameraReader, viewportW: number, viewportH: number, worldCacheDirty?: boolean): string;
}

export function createTextureFromSource(
  gl: WebGL2RenderingContext,
  source: unknown,
  options?: {
    width?: number;
    height?: number;
    bytes?: number;
    mipmaps?: boolean;
    flipY?: boolean;
    premultiplyAlpha?: boolean;
    internalFormat?: number;
    format?: number;
    type?: number;
    minFilter?: number;
    magFilter?: number;
    wrapS?: number;
    wrapT?: number;
    anisotropy?: number;
    extAniso?: unknown;
  }
): {
  texture: WebGLTexture;
  width: number;
  height: number;
  bytes: number;
  ownedTexture: true;
};

// ---- Public constants, field compiler and modular GPU helpers ----

export interface CameraPreset {
  id: string;
  name: string;
  yaw: number;
  pitch: number;
  distance: number;
  target: [number, number, number];
  fovDeg: number;
}

export const CAMERA_PRESETS: readonly CameraPreset[];

export const ENGINE_STATES: Readonly<{
  ACTIVE_MOTION: 'ACTIVE_MOTION';
  CONVERGING: 'CONVERGING';
  ACTIVE_SCISSOR: 'ACTIVE_SCISSOR';
  COLD_SLEEP: 'COLD_SLEEP';
}>;

export const RADIANCE_GRID: Readonly<{
  DIM_X: 64;
  DIM_Y: 32;
  DIM_Z: 64;
  TILE_COLS: 8;
  TILE_ROWS: 4;
  ATLAS_W: 512;
  ATLAS_H: 256;
  TOTAL_ATOMS: number;
  VRAM_BYTES: number;
}>;

export const BOUND_FIELD: Readonly<{
  SIZE: 256;
  VRAM_BYTES: number;
}>;

export const CAUSEWAY_SLABS: readonly Array<{
  x: number;
  z: number;
  hx: number;
  hz: number;
  topY: number;
}>;

export interface CompiledSceneField {
  hexTemplate: CompiledMesh;
  basaltInstances: { data: Float32Array; count: number; columns: unknown[] };
  monolith: CompiledMesh;
  rings: CompiledMesh;
  fjord: CompiledMesh;
  boulderTemplate: CompiledMesh;
  boulderInstances: { data: Float32Array; count: number };
  floraTemplate: CompiledMesh;
  floraInstances: { data: Float32Array; count: number };
  pineTrunkTemplate: CompiledMesh;
  pineCanopyTemplate: CompiledMesh;
  pineInstances: { data: Float32Array; count: number };
  motes: { data: Float32Array; count: number };
  water: CompiledMesh;
  collider: SanctuaryCollider;
  totalTriangles: number;
  gpuBytes: number;
  stats: {
    totalTriangles: number;
    gpuBytes: number;
    basaltCount: number;
    boulderCount: number;
    floraCount: number;
    pineCount: number;
    moteCount: number;
    compileMs: number;
  };
}

export function compileSceneFieldAtoms(): CompiledSceneField;
export function createSanctuaryCollider(basaltColumns?: unknown[]): SanctuaryCollider;

export interface MeshVao {
  vao: WebGLVertexArray;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  instVbo: WebGLBuffer | null;
  indexCount: number;
  indexType: number;
  instanceCount: number;
  drawMode: number;
  castShadow: boolean;
  gpuBytes: number;
}

export function createMeshVao(
  gl: WebGL2RenderingContext,
  mesh: CompiledMesh,
  options?: {
    instances?: Float32Array | null;
    dynamicInstances?: boolean;
    maxDynamicInstances?: number;
    drawMode?: number;
    castShadow?: boolean;
  }
): MeshVao;
export function createMoteVao(
  gl: WebGL2RenderingContext,
  moteData: { data: Float32Array; count: number }
): MeshVao & { count: number };
export function deleteMeshVao(gl: WebGL2RenderingContext, mesh: MeshVao | null | undefined): void;

export function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
  label: string
): WebGLShader;
export function linkProgram(
  gl: WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string,
  label: string
): WebGLProgram;
export function acquireProgram(
  gl: WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string,
  label: string
): WebGLProgram;
export function releaseProgram(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  disposeGpu?: boolean
): void;
export function releaseAllPrograms(gl: WebGL2RenderingContext): void;
export function getUniformLocations<T extends string>(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  names: readonly T[]
): Record<T, WebGLUniformLocation | null>;
export function maxAnisotropy(
  gl: WebGL2RenderingContext,
  extAniso: unknown,
  requested?: number
): number;
export function createTexture2D(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  internalFormat: number,
  format: number,
  type: number,
  options?: Record<string, unknown>
): WebGLTexture;
export function createTexture2DArray(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  layers: number,
  options?: Record<string, unknown>
): WebGLTexture;
export function deleteTexture(gl: WebGL2RenderingContext, texture: WebGLTexture | null): void;
export function deleteFramebuffer(gl: WebGL2RenderingContext, framebuffer: WebGLFramebuffer | null): void;
export function deleteRenderbuffer(gl: WebGL2RenderingContext, renderbuffer: WebGLRenderbuffer | null): void;

export namespace KryxMath {
  const DEG2RAD: number;
  const RAD2DEG: number;
  function clamp(x: number, lo: number, hi: number): number;
  function mix(a: number, b: number, t: number): number;
  function smoothstep(edge0: number, edge1: number, x: number): number;
  function vec3Create(x?: number, y?: number, z?: number): Float32Array;
  function vec3Set(out: Float32Array, x: number, y: number, z: number): Float32Array;
  function vec3Copy(out: Float32Array, a: ArrayLike<number>): Float32Array;
  function vec3Add(out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>): Float32Array;
  function vec3Sub(out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>): Float32Array;
  function vec3Scale(out: Float32Array, a: ArrayLike<number>, s: number): Float32Array;
  function vec3ScaleAdd(out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>, s: number): Float32Array;
  function vec3Dot(a: ArrayLike<number>, b: ArrayLike<number>): number;
  function vec3Cross(out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>): Float32Array;
  function vec3Len(a: ArrayLike<number>): number;
  function vec3DistSq(a: ArrayLike<number>, b: ArrayLike<number>): number;
  function vec3Norm(out: Float32Array, a: ArrayLike<number>): Float32Array;
  function mat4Create(): Float32Array;
  function mat4Copy(out: Float32Array, m: ArrayLike<number>): Float32Array;
  function mat4Multiply(out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>): Float32Array;
  function mat4Perspective(out: Float32Array, fovYRad: number, aspect: number, near: number, far: number): Float32Array;
  function mat4Ortho(out: Float32Array, left: number, right: number, bottom: number, top: number, near: number, far: number): Float32Array;
  function mat4LookAt(out: Float32Array, eye: ArrayLike<number>, target: ArrayLike<number>, up: ArrayLike<number>): Float32Array;
  function mat4Invert(out: Float32Array, a: ArrayLike<number>): Float32Array | null;
  function projectPoint(out4: Float32Array, m: ArrayLike<number>, x: number, y: number, z: number): Float32Array;
  function halton(index: number, base: number): number;
  function morton3D(x: number, y: number, z: number): number;
  function sunDirectionFromAngles(out: Float32Array, elevationDeg: number, azimuthDeg: number): Float32Array;
}
