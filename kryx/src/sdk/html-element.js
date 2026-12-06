// KRYX SDK — Declarative HTML Web Components (<kryx-viewport>, <kryx-box>, <kryx-boulder>, <kryx-relic>)
// Enables zero-bundler HTML-first 3D worlds & games!
//
// Example:
//   <kryx-viewport quality="balanced" player="true" sun-elevation="12">
//     <kryx-box x="0" y="0.6" z="-6" hx="1.0" hy="0.6" hz="0.8" material="travertine"></kryx-box>
//     <kryx-relic x="0" y="0.9" z="4.2"></kryx-relic>
//   </kryx-viewport>

import { KryxEngine } from '../core/engine.js';
import { KryxWorld } from '../core/world.js';
import { KryxGame } from './game.js';
import { MATERIAL_IDS } from '../core/arena.js';

const MAT_NAME_TO_ID = {
  basalt: MATERIAL_IDS.BASALT,
  travertine: MATERIAL_IDS.TRAVERTINE,
  bronze: MATERIAL_IDS.BRONZE_GOLD,
  gold: MATERIAL_IDS.BRONZE_GOLD,
  pool: MATERIAL_IDS.POOL_FLOOR,
  fjord: MATERIAL_IDS.FJORD_CLIFF,
  obsidian: MATERIAL_IDS.OBSIDIAN_CORE,
};

function attrNum(el, name, fallback) {
  const raw = el.getAttribute(name);
  if (raw === null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function attrMat(el, fallback = MATERIAL_IDS.TRAVERTINE) {
  const raw = (el.getAttribute('material') || '').toLowerCase().trim();
  if (raw in MAT_NAME_TO_ID) return MAT_NAME_TO_ID[raw];
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 && n <= 6 ? n : fallback;
}

export function registerKryxElements(registry = typeof customElements !== 'undefined' ? customElements : null) {
  if (!registry || typeof HTMLElement === 'undefined') return false;

  if (!registry.get('kryx-box')) {
    registry.define('kryx-box', class KryxBoxElement extends HTMLElement {});
  }
  if (!registry.get('kryx-boulder')) {
    registry.define('kryx-boulder', class KryxBoulderElement extends HTMLElement {});
  }
  if (!registry.get('kryx-relic')) {
    registry.define('kryx-relic', class KryxRelicElement extends HTMLElement {});
  }

  if (!registry.get('kryx-viewport')) {
    registry.define('kryx-viewport', class KryxViewportElement extends HTMLElement {
      constructor() {
        super();
        this.engine = null;
        this.game = null;
        this._canvas = null;
      }

      connectedCallback() {
        if (this.engine) return;
        this.style.display = this.style.display || 'block';
        this.style.position = this.style.position || 'relative';
        if (!this.style.width) this.style.width = '100%';
        if (!this.style.height) this.style.height = '100%';

        const canvas = document.createElement('canvas');
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        canvas.style.display = 'block';
        canvas.style.touchAction = 'none';
        this.appendChild(canvas);
        this._canvas = canvas;

        const qualityAttr = this.getAttribute('quality');
        const playerEnabled = this.getAttribute('player') === 'true';
        const includeSanctuary = this.getAttribute('sanctuary') !== 'false';
        const powerMode = this.getAttribute('power-mode') || 'auto';
        const targetFPS = attrNum(this, 'target-fps', 0);

        this.engine = new KryxEngine(canvas, {
          quality: qualityAttr || undefined,
          playerMode: playerEnabled,
          powerMode,
          targetFPS: targetFPS > 0 ? targetFPS : undefined,
          adaptiveResolution: this.getAttribute('adaptive') !== 'false',
        });

        // Parse declarative child geometry (<kryx-box>, <kryx-boulder>)
        const boxes = this.querySelectorAll('kryx-box');
        const boulders = this.querySelectorAll('kryx-boulder');
        if (boxes.length > 0 || boulders.length > 0 || !includeSanctuary) {
          const world = new KryxWorld({ includeSanctuary });
          boxes.forEach((b) => {
            world.addBox({
              x: attrNum(b, 'x', 0),
              y: attrNum(b, 'y', 0.5),
              z: attrNum(b, 'z', 0),
              hx: attrNum(b, 'hx', 0.6),
              hy: attrNum(b, 'hy', 0.6),
              hz: attrNum(b, 'hz', 0.6),
              bevel: attrNum(b, 'bevel', 0.05),
              material: attrMat(b, MATERIAL_IDS.TRAVERTINE),
            });
          });
          boulders.forEach((b) => {
            world.addBoulder({
              x: attrNum(b, 'x', 0),
              y: attrNum(b, 'y', 0.2),
              z: attrNum(b, 'z', 0),
              radius: attrNum(b, 'radius', 0.7),
              seed: attrNum(b, 'seed', 7),
              material: attrMat(b, MATERIAL_IDS.BASALT),
            });
          });
          this.engine.loadWorld(world);
        }

        const sunElev = this.getAttribute('sun-elevation');
        const sunAz = this.getAttribute('sun-azimuth');
        if (sunElev !== null || sunAz !== null) {
          this.engine.setSun(
            sunElev !== null ? Number(sunElev) : 12,
            sunAz !== null ? Number(sunAz) : 32
          );
        }

        // Parse declarative collectibles (<kryx-relic>)
        const relics = this.querySelectorAll('kryx-relic');
        if (relics.length > 0) {
          this.game = new KryxGame(this.engine);
          relics.forEach((r, idx) => {
            this.game.addCollectible({
              id: r.getAttribute('id') || `relic-${idx + 1}`,
              x: attrNum(r, 'x', 0),
              y: attrNum(r, 'y', 0.9),
              z: attrNum(r, 'z', 4),
              points: attrNum(r, 'points', 100),
            });
          });
        }

        this.engine.start();
        this.dispatchEvent(new CustomEvent('kryx:ready', {
          detail: { engine: this.engine, game: this.game },
        }));
      }

      disconnectedCallback() {
        if (this.game) this.game.dispose();
        if (this.engine) this.engine.dispose();
        if (this._canvas && this._canvas.parentNode === this) {
          this.removeChild(this._canvas);
        }
        this.game = null;
        this.engine = null;
        this._canvas = null;
      }
    });
  }

  return true;
}
