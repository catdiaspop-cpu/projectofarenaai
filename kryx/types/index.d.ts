// KRYX v0.5 TypeScript Declarations — Zero-Flush Single-Pass 3D Engine & Game SDK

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
}

export const QUALITY_PRESETS: readonly QualityPreset[];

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
  addTri(i0: number, i1: number, i2: number): void;
  addQuad(i0: number, i1: number, i2: number, i3: number): void;
  addBeveledBox(
    cx: number, cy: number, cz: number,
    hx: number, hy: number, hz: number,
    bevel: number, matId: MaterialId | number,
    options?: { baseAO?: number; topAO?: number; partId?: number; wet?: number }
  ): this;
  addLathe(
    profile: ReadonlyArray<[number, number]>,
    segments: number,
    matId: MaterialId | number,
    options?: { cx?: number; cy?: number; cz?: number; partId?: number; baseAO?: number; topAO?: number }
  ): this;
  addBoulder(
    cx: number, cy: number, cz: number,
    radius: number, seed: number, matId: MaterialId | number,
    options?: { segU?: number; segV?: number; squashY?: number; partId?: number }
  ): this;
  addTerrain(
    size: number, segs: number,
    heightFn: (x: number, z: number) => number,
    matId: MaterialId | number,
    options?: { centerX?: number; centerZ?: number; uvScale?: number; partId?: number }
  ): this;
  addSphere(
    cx: number, cy: number, cz: number,
    radius: number, segU?: number, segV?: number,
    matId?: MaterialId | number,
    options?: { partId?: number; baseAO?: number; topAO?: number; wet?: number; scaleX?: number; scaleY?: number; scaleZ?: number }
  ): this;
  addCylinder(
    cx: number, cy: number, cz: number,
    rTop: number, rBot: number, height: number, segments?: number,
    matId?: MaterialId | number,
    options?: { partId?: number; baseAO?: number; topAO?: number; wet?: number; capTop?: boolean; capBot?: boolean }
  ): this;
  addCone(
    cx: number, cy: number, cz: number,
    radius: number, height: number, segments?: number,
    matId?: MaterialId | number,
    options?: { partId?: number; baseAO?: number; topAO?: number; wet?: number }
  ): this;
  addStairs(
    cx: number, baseY: number, cz: number,
    width: number, totalHeight: number, totalDepth: number, steps: number,
    matId: MaterialId | number,
    options?: { dirZ?: number; partId?: number }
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

export class KryxWorld {
  entities: Map<string, unknown>;
  constructor(options?: { includeSanctuary?: boolean });
  addMesh(mesh: CompiledMesh, id?: string): this;
  addInstanced(mesh: CompiledMesh, instances: Float32Array, id?: string): this;
  addBox(spec: WorldBoxSpec): this;
  addBoulder(spec: WorldBoulderSpec): this;
  addTerrain(spec: {
    size?: number; segs?: number;
    heightFn: (x: number, z: number) => number;
    material?: MaterialId | number;
  }): this;
  setSun(elevationDeg: number, azimuthDeg: number): this;
  setAtmosphere(params: Partial<{ fogDensity: number; humidity: number; exposure: number; sunIntensity: number }>): this;
  compile(): {
    includeSanctuary: boolean;
    meshes: Array<{ id: string; mesh: CompiledMesh }>;
    instanced: Array<{ id: string; mesh: CompiledMesh; instances: Float32Array }>;
    sun: { elevationDeg: number; azimuthDeg: number } | null;
    atmosphere: Record<string, number> | null;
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

export class KryxEngine {
  canvas: HTMLCanvasElement;
  scene: SceneDNA;
  camera: CameraReader;
  player: KryxPlayer;
  input: InputManager;
  audio: ProceduralAudio;
  playerMode: boolean;
  constructor(
    canvas: HTMLCanvasElement,
    options?: {
      quality?: number | QualityPresetId;
      playerMode?: boolean;
      attachInput?: boolean;
      onTelemetry?: (profiler: unknown) => void;
      onStateChange?: (state: string, profiler: unknown) => void;
      onPlayerModeChange?: (enabled: boolean) => void;
    }
  );
  start(): void;
  stop(): void;
  wake(): void;
  resize(): boolean;
  setQuality(level: number | QualityPresetId): void;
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
