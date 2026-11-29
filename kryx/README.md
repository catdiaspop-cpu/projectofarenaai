# KRYX v0.4 — Invariant Field Single-Pass 3D Engine

**Zero-dependency WebGL2 procedural 3D engine & library** (0 `.glb`/`.obj`, 0 PNGs, 524-byte `SceneDNA`, 0% GPU `COLD_SLEEP`).

## Core Paradigm: Invariant Field Single-Pass

Every frame evaluates one clean separation:

$$L(x, \omega, t) = \underbrace{\text{Invariant Fields}}_{\text{synthesized once}} + \underbrace{\text{Live Analytical Dynamics}}_{\text{1 direct-to-screen Hardware-MSAA pass}}$$

1. **Zero-Flush Single-Pass Direct-to-Screen**: Collapses traditional multi-FBO deferred/HDR/Bloom/Mirror/Blit pipelines into **1 single render pass directly to the default screen framebuffer with native Hardware MSAA** (`antialias: true, preserveDrawingBuffer: false`, 0 intermediate per-frame FBO flushes, ~9 draw calls/frame).
2. **Startup GPU Geological Material Forge** (`src/shaders/material-forge.glsl.js`): Synthesizes 6 seamless periodic `512×512` PBR materials (volcanic basalt, carved ashlar travertine, engraved bronze-gold, submerged flagstones, tectonic cliff, Nordic moss) into two hardware-mipmapped + `16×` anisotropic `TEXTURE_2D_ARRAY` targets in ~20 ms.
3. **Analytical Micro-Horizon Self-Shadowing + 3-Step Steep Parallax + Baked Contact AO**: Real-time directional micro-shadows across mortar seams, Voronoi basalt cracks, and pores paired with pre-baked geometric neighbor Contact AO (`0.00 ms` AO cost).
4. **Single-Pass Analytical Water + Exact Wave-Field Hessian Caustics**: Evaluates exact analytical height, gradient, and 2×2 Hessian of dispersive causal wave-vortex packets to render exact optical Jacobian caustics $C = 1 / |\det(I + k \cdot \mathbf{H}(h))|$ directly on the analytical pool floor, paired with a startup `512²×6` HDR-codec parallax-corrected Reflection Cubemap (`0` `opaqueFbo` / `0` `blitFramebuffer`).
5. **Two-Lobe Optical GGX + Inline AgX**: Physical primary specular + wide optical scatter tail and inline AgX filmic tonemapping eliminate Bloom/HDR/Composite FBOs completely.
6. **True Event-Time `COLD_SLEEP`**: Suspends `requestAnimationFrame` (`0` draw calls, `0%` CPU/GPU) when camera and wave fields reach equilibrium.

## Quick Start (Library API)

```js
import { KryxEngine, KryxWorld, MeshBuilder, MATERIAL_IDS } from './src/index.js';

const engine = new KryxEngine(document.querySelector('canvas'), { quality: 'balanced' });

// Optional: build custom procedural geometry & instanced scenes
const world = new KryxWorld({ includeSanctuary: true, maxEntities: 10000 })
  .setSun(14, -145)
  .addBox({ x: 0, y: 1.5, z: -5, hx: 0.8, hy: 1.5, hz: 0.8, material: MATERIAL_IDS.TRAVERTINE })
  .addBoulder({ x: 3.5, y: 0.2, z: 4.5, radius: 0.9, material: MATERIAL_IDS.BASALT });

engine.loadWorld(world);
engine.start();
```

## Scripts

```bash
cd kryx
npm test      # 24 unit, geometry, Khronos glslang GLSL ES 3.00 & mock-WebGL2 single-pass tests
npm run bench # Memory, DNA->GPU compiler, zero-alloc & SoA 100k entity benchmarks
npm run build # Builds static bundle to kryx/dist/
npm start     # Starts local preview on http://localhost:4173
```
