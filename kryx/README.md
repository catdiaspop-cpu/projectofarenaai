# KRYX v0.5 — Photoreal Zero-Flush Single-Pass 3D Engine & JS/TS/HTML Game SDK

**Zero-dependency WebGL2 photorealistic 3D engine & game SDK** (0 `.glb`, 0 `.png`, 0 `.mp3`, 524-byte `SceneDNA`, native mobile playable character, 1 single direct-to-screen Hardware-MSAA pass, 0% GPU `COLD_SLEEP`).

## What's New in KRYX v0.5

1. **Photoreal Micro-Detail & Atmospheric Lighting (Still 1 Direct-to-Screen Pass!)**:
   - **Dual-Scale RNM Micro-Detail**: blends `512×512` geological macro reliefs with a `4.2×` high-frequency Reoriented Normal Map micro-tap (~`2150px` equivalent close-up pore/grain sharpness, `0` extra VRAM).
   - **World-Space Weathering**: rain-drip streaks, shoreline salt-spray rims, crevice moss growth, and bright chipped stone corners.
   - **Single-Pass Volumetric Arch Sun-Shafts**: 4-tap shadow-map raymarch + Henyey-Greenstein Mie phase directly inside solid, water, and sky shaders (`0` extra FBOs).
   - **Live Dynamic Local Lights**: 4 flickering bronze Sentinel Fire-Braziers + the Pilgrim's glowing Runic Lantern Staff illuminate basalt, travertine, and water reflections in real time.
   - **Upgraded `1536×1536` Hardware Shadow Field**: 9-tap rotated Vogel-disk PCF (`1.7 cm/texel`).
   - **5-Octave Sea Glitter + Chromatic RGB Wave-Field Hessian Caustics**.
2. **Playable 3D Character & Mobile Touch Controls (`KryxPlayer` + `InputManager`)**:
   - Procedural GPU-articulated **Sanctuary Pilgrim** (`drawMode=5`, zero `.glb`) with walking/sprinting/jumping, 0.12 s coyote time, exact Sanctuary terrain/stairs/pillar collision, wading water ripples, and glowing Runic Staff wave pulses.
   - Multi-touch isolated **Virtual Thumbstick**, right-side swipe camera look, pinch zoom, thumb-arc **Jump / Pulse / Sprint** buttons, desktop `WASD`+`Space`+`E`, and **HTML5 Gamepad API**.
3. **Full JS / TypeScript / HTML Game SDK (`src/sdk/` + `types/index.d.ts`)**:
   - **`KryxGame` & `EventBus`**: gameplay update hooks, spatial triggers, zero-alloc GPU-instanced collectibles, AABB box colliders, and analytical raycasting.
   - **`<kryx-viewport>`, `<kryx-box>`, `<kryx-boulder>`, `<kryx-relic>`**: declarative HTML Web Components.
   - **`parseOBJ`**: zero-dependency Wavefront `.obj` loader into `MeshBuilder`.
   - **`ProceduralAudio`**: zero-asset Web Audio footsteps, splashes, jumps, staff pulse chimes & relic sparkles.
   - **Expanded `MeshBuilder`**: `addSphere`, `addCylinder`, `addCone`, `addStairs`, `translate`, `addBeveledBox`, `addLathe`, `addBoulder`, `addTerrain`.

## Quick Start 1 — Declarative HTML (`<kryx-viewport>`)

```html
<script type="module">
  import { registerKryxElements } from './src/index.js';
  registerKryxElements();
</script>

<kryx-viewport quality="balanced" player="true" sun-elevation="12" style="width:100vw;height:100vh">
  <kryx-box x="0" y="0.6" z="-6" hx="1.0" hy="0.6" hz="0.8" material="travertine"></kryx-box>
  <kryx-boulder x="3.5" y="0.2" z="4.5" radius="0.8" material="basalt"></kryx-boulder>
  <kryx-relic id="rune-1" x="0" y="0.9" z="5.4" points="100"></kryx-relic>
</kryx-viewport>
```

## Quick Start 2 — JavaScript / TypeScript Game SDK (`types/index.d.ts`)

```ts
import { KryxEngine, KryxGame, KryxWorld, parseOBJ, MATERIAL_IDS } from 'kryx-engine';

const engine = new KryxEngine(document.querySelector('canvas')!, {
  quality: 'balanced',
  playerMode: true,
});

const game = new KryxGame(engine);
game.addCollectible({ id: 'relic-1', x: 0, y: 0.8, z: 5.4, points: 100 });
game.addTrigger({
  id: 'arch-gate', x: 0, y: 1.0, z: 0, radius: 1.8,
  onEnter: () => engine.spawnWave(0, 2.2, 0.5),
});
game.events.on('collectible:pickup', ({ score }) => console.log('Score:', score));

// Optional: load a Blender .obj model or build procedural geometry
// const statue = parseOBJ(objText, { scale: 1.2, centerBottom: true, materialId: MATERIAL_IDS.TRAVERTINE });
// engine.loadWorld(new KryxWorld({ includeSanctuary: true }).addMesh(statue));

engine.start();
```

## Scripts

```bash
cd kryx
npm test      # 27 unit, geometry, player, SDK, Khronos glslang GLSL ES 3.00 & mock-WebGL2 single-pass tests
npm run bench # Memory, DNA->GPU compiler, zero-alloc & SoA 100k entity benchmarks
npm run build # Builds static bundle + TypeScript types to kryx/dist/
npm run dev   # Starts local preview on http://0.0.0.0:4173
```
