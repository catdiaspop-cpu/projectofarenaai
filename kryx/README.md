# KRYX v0.7 — Modular Adaptive Photoreal 3D Engine & JS/TS/HTML Game SDK

**Zero-runtime-dependency WebGL2 engine** with sculpted procedural assets, a playable mobile character, one direct-to-screen Hardware-MSAA pass, persistent world-space GI, device-adaptive quality, battery/thermal governance, real texture/resource caches, and 0-draw `COLD_SLEEP`.

- Live showcase: `https://catdiaspop-cpu.github.io/projectofarenaai/`
- No `.glb`, `.png`, `.mp3`, bundler, or runtime npm packages required.
- Default sanctuary, pines, ruins, braziers, water, and Pilgrim character are built in.
- Custom objects can be supplied later through `MeshBuilder`, `KryxWorld`, `parseOBJ`, or declarative `<kryx-viewport>` HTML.

## What’s new in v0.7

### Separate modules instead of a monolith

The renderer now uses focused modules that are also exported for SDK users:

| Module | Responsibility |
|---|---|
| `gpu/quality.js` | Eco / Balanced / Ultra resource profiles and VRAM estimates |
| `gpu/texture-cache.js` | Byte-budgeted LRU, texture cache, async loader de-duplication, render-target pool |
| `gpu/gl-utils.js` | Shader compile/link, context-local shared program cache, texture allocation |
| `gpu/mesh-vao.js` | 48-byte mesh layout, instancing, GPU VAO lifetime |
| `core/power.js` | FPS limiter, dynamic resolution, Battery Status and Compute Pressure policy |
| `gpu/renderer.js` | Single-pass scene renderer and resource orchestration |

Package subpath exports are available for `kryx-engine/gpu/texture-cache`, `kryx-engine/gpu/quality`, `kryx-engine/gpu/gl-utils`, and `kryx-engine/core/power`.

### Real texture and resource caching

- `TextureCache` has a byte budget, LRU eviction, pinned acquisition, deterministic disposal, and in-flight Promise de-duplication.
- Procedural material arrays are cached by resolution, so quality switches do not repeatedly re-forge identical textures.
- `loadImage()` supports `fetch` → `Blob` → `ImageBitmap` with object-URL cleanup.
- `RenderTargetPool` is available for custom SDK pipelines; the built-in beauty path still uses **zero intermediate FBOs**.

### Lower phone energy use

- Default WebGL context no longer forces `high-performance`; Eco requests `low-power`, Ultra can request `high-performance`.
- Sustained FPS caps: **Eco 30 FPS**, Balanced/Ultra 60 FPS by default.
- Adaptive render scale reacts to sustained CPU/GPU pressure with hysteresis instead of thrashing every frame.
- Battery Status API: low battery reduces FPS and fill-rate; critical Compute Pressure reduces work further when supported.
- Hidden tabs cancel scheduled work immediately instead of relying on browser rAF throttling.
- Low-FPS scheduling avoids waking on every 60/120 Hz vsync.
- Dynamic resolution, battery, thermal state, and cache stats are exposed in telemetry.

### Better graphics without a second beauty pass

- Geometric specular anti-aliasing suppresses normal-map shimmer on carved stone, foliage, armor, and water.
- Slope-scaled shadow receiver bias improves contact shadows while reducing acne/peter-panning.
- Water crests receive thin-film-like forward scattering in addition to foam, caustics, and reflections.
- Sun disc has a subtle limb gradient; final output uses lower-pattern interleaved-gradient dithering to reduce sky banding.
- Quality presets now scale real resources, not just shader branches.

## Adaptive quality profiles

| Profile | Shadow | Materials | Reflections | Anisotropy | FPS cap | Typical invariant VRAM* |
|---|---:|---:|---:|---:|---:|---:|
| Eco Cold | 768² | 256² × 6 | 128² × 6 | 2× | 30 | ~10.4 MB |
| Balanced | 1024² | 384² × 6 | 256² × 6 | 4× | 60 | ~18.8 MB |
| Ultra Cinema | 1536² | 512² × 6 | 512² × 6 | 16× | 60 | ~37.6 MB |

\* Includes the 131k-triangle default scene and persistent GI; excludes the small canvas MSAA buffer and driver overhead. Eco is selected automatically for coarse/mobile or low-memory devices unless explicitly overridden.

## Power and cache API

```js
import {
  KryxEngine,
  TextureCache,
  AdaptivePowerController,
  QUALITY_PRESETS,
} from 'kryx-engine';

const engine = new KryxEngine(canvas, {
  quality: 'balanced',
  powerMode: 'auto',       // 'auto' | 'saver' | 'performance'
  adaptiveResolution: true,
  targetFPS: 60,           // optional explicit cap
});

engine.setPowerMode('saver'); // 30 FPS, lower fill-rate ceiling
engine.setTargetFPS(45);
console.log(engine.getPowerState());

const textures = new TextureCache({ maxBytes: 16 * 1024 * 1024 });
const stone = await textures.loadImage('./stone.png');
// loadImage uses the URL as its cache key; the decoded source is released by
// the LRU when its byte budget is needed (or explicitly via delete/trim).
console.log(stone.width, stone.height);
```

## Quick Start 1 — Declarative HTML

```html
<script type="module">
  import { registerKryxElements } from './src/index.js';
  registerKryxElements();
</script>

<kryx-viewport
  quality="balanced"
  power-mode="auto"
  target-fps="60"
  adaptive="true"
  player="true"
  sun-elevation="12"
  style="width:100vw;height:100vh"
>
  <kryx-box x="0" y="0.6" z="-6" hx="1" hy="0.6" hz="0.8" material="travertine"></kryx-box>
  <kryx-boulder x="3.5" y="0.2" z="4.5" radius="0.8" material="basalt"></kryx-boulder>
  <kryx-relic id="rune-1" x="0" y="0.9" z="5.4" points="100"></kryx-relic>
</kryx-viewport>
```

## Quick Start 2 — JavaScript / TypeScript custom objects

```ts
import {
  KryxEngine,
  KryxGame,
  KryxWorld,
  MeshBuilder,
  parseOBJ,
  MATERIAL_IDS,
} from 'kryx-engine';

const engine = new KryxEngine(document.querySelector('canvas')!, {
  quality: 'balanced',
  powerMode: 'auto',
  playerMode: true,
});

const world = new KryxWorld({ includeSanctuary: true });
const statue = parseOBJ(objText, {
  scale: 1.2,
  centerBottom: true,
  materialId: MATERIAL_IDS.TRAVERTINE,
});
world.addMesh(statue, { name: 'ancient-statue', castShadow: true });
world.addInstanced(
  'runestones',
  new MeshBuilder().addBoulder(0.5, 2.0, MATERIAL_IDS.BASALT, 1).finish(),
  [
    { x: -4, y: 0, z: -2, scale: 1.0, rotY: 0.4 },
    { x:  4, y: 0, z: -2, scale: 1.2, rotY: 1.1 },
  ]
);
engine.loadWorld(world);

const game = new KryxGame(engine);
game.addCollectible({ id: 'relic-1', x: 0, y: 0.8, z: 5.4, points: 100 });
game.events.on('collectible:pickup', ({ score }) => console.log('Score:', score));

engine.start();
```

## Scripts

```bash
cd kryx
npm test      # unit, geometry, SDK, cache/power tests + Khronos glslang GLSL ES 3.00
npm run bench # VRAM, energy policy, zero-alloc, cache-invariance and SoA scaling
npm run build # static library + demo + TypeScript declarations
npm run dev   # http://0.0.0.0:4173
```