// KRYX v0.7 Interactive Showcase, Playable Pilgrim Quest & Live GPU Laboratory
// Demonstrates: Photoreal Zero-Flush Single-Pass + Mobile Virtual Joystick + KryxGame SDK + Procedural Audio

import {
  KryxEngine,
  KryxGame,
  registerKryxElements,
  CAMERA_PRESETS,
  VIZ_MODES,
  ENGINE_STATES,
} from '../src/index.js';

// Register declarative <kryx-viewport> HTML Web Components globally
registerKryxElements();

const canvas = document.getElementById('kryx-canvas');
const hud = document.getElementById('hud');
const btnShowHud = document.getElementById('btn-show-hud');

// Playable Character & Quest Overlay refs
const gameOverlay = document.getElementById('game-overlay');
const questText = document.getElementById('quest-text');
const questScore = document.getElementById('quest-score');
const questToast = document.getElementById('quest-toast');
const btnResetQuest = document.getElementById('btn-reset-quest');
const btnPlayMode = document.getElementById('btn-play-mode');
const tgPlayer = document.getElementById('tg-player');
const tgAudio = document.getElementById('tg-audio');

const stickZone = document.getElementById('touch-stick-zone');
const stickKnob = document.getElementById('stick-knob');
const btnActJump = document.getElementById('btn-act-jump');
const btnActPulse = document.getElementById('btn-act-pulse');
const btnActSprint = document.getElementById('btn-act-sprint');

// Telemetry DOM refs
const elStatePill = document.getElementById('state-pill');
const elStateLabel = document.getElementById('state-label');
const elFps = document.getElementById('m-fps');
const elDraws = document.getElementById('m-draws');
const elSaved = document.getElementById('m-saved');
const elCache = document.getElementById('m-cache');
const elVram = document.getElementById('m-vram');
const elDna = document.getElementById('m-dna');
const elEnergyFill = document.getElementById('m-energy-fill');
const elWaves = document.getElementById('m-waves');
const elPower = document.getElementById('val-power');

// Inspector refs
const inspector = document.getElementById('inspector');
const inspectorHeader = document.getElementById('inspector-header');
const inspectorToggle = document.getElementById('inspector-toggle');
const slSunEl = document.getElementById('sl-sun-el');
const slSunAz = document.getElementById('sl-sun-az');
const slMist = document.getElementById('sl-mist');
const slExp = document.getElementById('sl-exp');
const valSunEl = document.getElementById('val-sun-el');
const valSunAz = document.getElementById('val-sun-az');
const valMist = document.getElementById('val-mist');
const valExp = document.getElementById('val-exp');

const tgReproj = document.getElementById('tg-reproj');
const tgOrbit = document.getElementById('tg-orbit');
const tgRain = document.getElementById('tg-rain');
const tgRing = document.getElementById('tg-ring');

const btnBench = document.getElementById('btn-bench');
const benchResults = document.getElementById('bench-results');
const btnDropStone = document.getElementById('btn-drop-stone');
const btnSleep = document.getElementById('btn-sleep');
const btnHideHud = document.getElementById('btn-hide-hud');
const presetContainer = document.getElementById('preset-buttons');
const vizContainer = document.getElementById('viz-buttons');

let toastTimer = null;
function showToast(msg) {
  questToast.textContent = msg;
  questToast.classList.add('visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => questToast.classList.remove('visible'), 2800);
}

function showFatalError(msg) {
  const box = document.getElementById('fallback-error');
  const txt = document.getElementById('fallback-msg');
  txt.textContent = msg;
  box.classList.add('visible');
}

function updateTelemetryUI(p) {
  elStatePill.classList.remove('sleep', 'motion', 'scissor');
  if (p.state === ENGINE_STATES.COLD_SLEEP) {
    elStatePill.classList.add('sleep');
    elStateLabel.textContent = 'COLD SLEEP · 0%';
  } else if (p.state === ENGINE_STATES.ACTIVE_MOTION) {
    elStatePill.classList.add('motion');
    elStateLabel.textContent = engine && engine.playerMode ? 'PLAY · 1-PASS' : 'FIELD ATOMS';
  } else if (p.state === ENGINE_STATES.ACTIVE_SCISSOR) {
    elStatePill.classList.add('scissor');
    elStateLabel.textContent = `SCISSOR ${Math.round(p.scissorCoveragePct)}%`;
  } else {
    elStateLabel.textContent = `CONVERGE ${Math.round(p.convergenceProgress * 100)}%`;
  }

  if (p.state === ENGINE_STATES.COLD_SLEEP) {
    elFps.textContent = '0 (СОН)';
    elFps.className = 'metric-val cryo';
  } else {
    const msStr = p.gpuMs >= 0 ? `${p.gpuMs.toFixed(1)}ms` : `${p.frameMs.toFixed(1)}ms`;
    elFps.textContent = `${Math.round(p.fps)} · ${msStr}`;
    elFps.className = 'metric-val';
  }

  elDraws.textContent = p.state === ENGINE_STATES.COLD_SLEEP ? '0 / сек' : `${p.drawCallsPerSec}`;
  elSaved.textContent = `${Math.round(p.raysSavedPct)}%`;
  elCache.textContent = `${Math.round(p.cacheHitPct)}%`;
  const vramMB = (p.vramBytes / (1024 * 1024)).toFixed(1);
  elVram.textContent = p.jsHeapMB >= 0 ? `${vramMB}M · ${p.jsHeapMB.toFixed(0)}H` : `${vramMB} MB`;
  elDna.textContent = `${p.sceneDnaBytes} B`;
  if (elPower) {
    const battery = p.batteryLevel < 0.995 ? ` · ${Math.round(p.batteryLevel * 100)}%` : '';
    elPower.textContent = `${p.targetFps} FPS · ${Math.round(p.renderScale * 100)}%${battery}`;
  }

  const energyPct = Math.min(100, Math.round(p.totalEnergy * 280));
  elEnergyFill.style.width = `${energyPct}%`;
  elWaves.textContent = `${p.activeWaves} волн`;
}

let engine;
let game;
let sprintToggled = false;

function syncPlayerModeUI(active) {
  document.body.classList.toggle('player-mode', active);
  gameOverlay.classList.toggle('active', active);
  btnPlayMode.classList.toggle('active', active);
  btnPlayMode.textContent = active ? '📷 Камера (P)' : '▶ Играть (Пилигрим)';
  tgPlayer.classList.toggle('active', active);
  tgPlayer.textContent = active ? '📷 Камера (P)' : '▶ Игрок (P)';
  if (active && window.innerWidth < 960) {
    inspector.classList.add('collapsed');
    inspectorToggle.textContent = 'Открыть';
  }
}

function updateQuestUI() {
  if (!game) return;
  const total = game.collectibles.length;
  questText.textContent = `Руны Святилища: ${game.collectedCount} / ${total}`;
  questScore.textContent = `${game.score} очк.`;
}

try {
  const defaultQuality = window.innerWidth < 760 ? 0 : 1;
  engine = new KryxEngine(canvas, {
    quality: defaultQuality,
    powerMode: 'auto',
    adaptiveResolution: true,
    playerMode: false,
    onTelemetry: updateTelemetryUI,
    onPlayerModeChange: syncPlayerModeUI,
  });

  // Build Sanctuary Rune Relics Mini-Game via KRYX Game SDK!
  game = new KryxGame(engine);
  const RELIC_SPOTS = [
    { id: 'causeway-south', x:  0.0, y: 0.72, z:  5.4, points: 100 },
    { id: 'sanctum-altar',  x:  0.0, y: 1.48, z:  0.0, points: 200 },
    { id: 'brazier-east',   x:  4.6, y: 0.76, z:  1.6, points: 120 },
    { id: 'brazier-west',   x: -4.6, y: 0.76, z:  1.6, points: 120 },
    { id: 'basalt-north',   x:  2.8, y: 0.88, z: -4.6, points: 150 },
    { id: 'shore-arch',     x: -3.2, y: 0.75, z: -4.4, points: 150 },
  ];
  RELIC_SPOTS.forEach((r) => game.addCollectible(r));

  // Add an interactive trigger under the Grand Monolith Arch
  game.addTrigger({
    id: 'arch-sanctum',
    x: 0, y: 1.0, z: 0, radius: 1.85,
    onEnter: () => {
      engine.dropStoneAtWorld(0.0, 2.2, 0.45);
      showToast('✦ Вы вошли под Арку Святилища!');
    },
  });

  game.events.on('collectible:pickup', ({ collected, total, score }) => {
    updateQuestUI();
    showToast(`◆ Руна найдена (${collected}/${total}) · +${score} очк.`);
  });
  game.events.on('quest:complete', ({ score }) => {
    updateQuestUI();
    showToast(`✦ Все 6 рун собраны! Итог: ${score} очк.`);
  });
  game.events.on('reset', () => {
    updateQuestUI();
    showToast('↻ Руны Святилища восстановлены!');
  });
  updateQuestUI();

  // Keep dynamic relics invisible in Free Showcase Mode until Play starts so Cold Sleep reaches 0%!
  engine.renderer.dynamicInstanceCount = 0;

  document.querySelectorAll('#quality-group .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.quality) === defaultQuality);
  });

  if (window.innerWidth < 900) {
    inspector.classList.add('collapsed');
    inspectorToggle.textContent = 'Открыть';
  }

  engine.start();

  // Graceful welcome wave pulse across the sanctuary pool
  setTimeout(() => {
    if (engine && !engine.playerMode) engine.dropStoneAtWorld(1.8, 5.1, 0.95);
  }, 420);
} catch (err) {
  showFatalError(err?.message || 'Не удалось инициализировать WebGL2 контекст KRYX.');
  throw err;
}

function togglePlayMode() {
  const next = !engine.playerMode;
  if (next) {
    // Restore remaining collectibles visibly in Play Mode
    game._syncDynamicGpu(game.elapsedTime);
    if (!engine.audio.enabled) {
      // Unlock procedural audio on user click when entering Play Mode
      if (engine.audio.enable()) {
        tgAudio.classList.add('active');
        tgAudio.textContent = '🔊 Звук';
      }
    }
    showToast('▶ Пилигрим активен! Идите к сияющим рунам');
  } else {
    // Hide dynamic spinning relics in Showcase mode so Cold Sleep reaches 0% GPU/CPU
    engine.renderer.dynamicInstanceCount = 0;
  }
  engine.setPlayerMode(next);
}

btnPlayMode.addEventListener('click', togglePlayMode);
tgPlayer.addEventListener('click', togglePlayMode);

tgAudio.addEventListener('click', () => {
  const on = engine.audio.toggle();
  tgAudio.classList.toggle('active', on);
  tgAudio.textContent = on ? '🔊 Звук' : '🔇 Звук';
});

btnResetQuest.addEventListener('click', () => {
  game.resetCollectibles();
});

// ============================================================================
// Multi-Touch Mobile Virtual Thumbstick & Action Buttons
// ============================================================================
let stickPointerId = null;
let stickCenterX = 0;
let stickCenterY = 0;
const STICK_MAX_R = 42;

function updateStickFromEvent(e) {
  const dx = e.clientX - stickCenterX;
  const dy = e.clientY - stickCenterY;
  const dist = Math.hypot(dx, dy);
  const clamped = Math.min(dist, STICK_MAX_R);
  const nx = dist > 0.001 ? (dx / dist) * (clamped / STICK_MAX_R) : 0;
  const ny = dist > 0.001 ? (dy / dist) * (clamped / STICK_MAX_R) : 0;

  stickKnob.style.transform = `translate3d(${(nx * STICK_MAX_R).toFixed(1)}px, ${(ny * STICK_MAX_R).toFixed(1)}px, 0)`;
  // Screen Y down -> negative forward
  engine.setVirtualStick(nx, -ny);
  // Auto-sprint if pushed past 90% radius OR sprint toggle active
  engine.setVirtualButton('sprint', sprintToggled || (clamped / STICK_MAX_R) > 0.9);
}

function resetStick() {
  stickPointerId = null;
  stickKnob.style.transform = 'translate3d(0, 0, 0)';
  engine.setVirtualStick(0, 0);
  engine.setVirtualButton('sprint', sprintToggled);
}

stickZone.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  e.preventDefault();
  stickZone.setPointerCapture(e.pointerId);
  stickPointerId = e.pointerId;
  const rect = stickZone.getBoundingClientRect();
  stickCenterX = rect.left + rect.width * 0.5;
  stickCenterY = rect.top + rect.height * 0.5;
  updateStickFromEvent(e);
});

stickZone.addEventListener('pointermove', (e) => {
  if (e.pointerId !== stickPointerId) return;
  e.stopPropagation();
  e.preventDefault();
  updateStickFromEvent(e);
});

stickZone.addEventListener('pointerup', (e) => {
  if (e.pointerId !== stickPointerId) return;
  e.stopPropagation();
  resetStick();
});

stickZone.addEventListener('pointercancel', (e) => {
  if (e.pointerId !== stickPointerId) return;
  resetStick();
});

function bindTouchHoldButton(btn, actionName, onTap = null) {
  btn.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    e.preventDefault();
    btn.setPointerCapture(e.pointerId);
    btn.classList.add('pressed');
    if (actionName) engine.setVirtualButton(actionName, true);
    if (onTap) onTap();
  });
  const release = (e) => {
    e.stopPropagation();
    btn.classList.remove('pressed');
    if (actionName) engine.setVirtualButton(actionName, false);
  };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
}

bindTouchHoldButton(btnActJump, 'jump');
bindTouchHoldButton(btnActPulse, null, () => engine.triggerPlayerPulse());

btnActSprint.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  e.preventDefault();
  sprintToggled = !sprintToggled;
  btnActSprint.classList.toggle('active', sprintToggled);
  engine.setVirtualButton('sprint', sprintToggled);
});

// ============================================================================
// Camera Presets, X-Ray Modes, Sliders, Toggles & Live GPU Benchmark
// ============================================================================
const presetLabels = ['1 Вид', '2 Базальт σ', '3 Каустика', '4 Корона', '5 Фьорд'];
CAMERA_PRESETS.forEach((preset, idx) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dock-btn' + (idx === 0 ? ' active' : '');
  btn.dataset.preset = preset.id;
  btn.textContent = presetLabels[idx] || preset.name;
  btn.title = preset.name;
  btn.addEventListener('click', () => {
    if (engine.playerMode) {
      engine.renderer.dynamicInstanceCount = 0;
    }
    engine.applyCameraPreset(preset.id);
    presetContainer.querySelectorAll('.dock-btn').forEach((b) => b.classList.toggle('active', b === btn));
  });
  presetContainer.appendChild(btn);
});

VIZ_MODES.forEach((mode, idx) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dock-btn' + (idx === 0 ? ' active' : '');
  btn.dataset.viz = String(mode.id);
  btn.textContent = mode.short;
  btn.title = mode.name;
  btn.addEventListener('click', () => {
    engine.setVizMode(mode.id);
    vizContainer.querySelectorAll('.dock-btn').forEach((b) => b.classList.toggle('active', b === btn));
  });
  vizContainer.appendChild(btn);
});

document.querySelectorAll('#quality-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const q = Number(btn.dataset.quality);
    engine.setQuality(q);
    document.querySelectorAll('#quality-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
  });
});

document.querySelectorAll('#power-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.power;
    engine.setPowerMode(mode);
    document.querySelectorAll('#power-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    showToast(mode === 'saver' ? '🔋 Энергосбережение: 30 FPS' : mode === 'performance' ? '⚡ Максимальная производительность' : '♻ Адаптивное питание');
  });
});

function syncSun() {
  const el = Number(slSunEl.value);
  const az = Number(slSunAz.value);
  valSunEl.textContent = `${el.toFixed(1)}°`;
  valSunAz.textContent = `${az.toFixed(0)}°`;
  engine.setSun(el, az);
}
slSunEl.addEventListener('input', syncSun);
slSunAz.addEventListener('input', syncSun);

slMist.addEventListener('input', () => {
  const v = Number(slMist.value);
  valMist.textContent = v.toFixed(3);
  engine.setAtmosphere({ mistDensity: v });
});

slExp.addEventListener('input', () => {
  const v = Number(slExp.value);
  valExp.textContent = v.toFixed(2);
  engine.setAtmosphere({ exposure: v });
});

tgReproj.addEventListener('click', () => {
  const next = !tgReproj.classList.contains('active');
  tgReproj.classList.toggle('active', next);
  engine.setReprojection(next);
});

tgOrbit.addEventListener('click', () => {
  const next = !tgOrbit.classList.contains('active');
  tgOrbit.classList.toggle('active', next);
  if (next && engine.playerMode) engine.renderer.dynamicInstanceCount = 0;
  engine.setAutoOrbit(next);
});

tgRain.addEventListener('click', () => {
  const next = !tgRain.classList.contains('active');
  tgRain.classList.toggle('active', next);
  engine.setRain(next);
});

tgRing.addEventListener('click', () => {
  const next = !tgRing.classList.contains('active');
  tgRing.classList.toggle('active', next);
  engine.setRingSpin(next ? 0.55 : 0.0);
});

btnDropStone.addEventListener('click', () => {
  const a = Math.random() * Math.PI * 2;
  const r = 4.3 + Math.random() * 2.8;
  engine.dropStoneAtWorld(Math.cos(a) * r, Math.sin(a) * r, 1.05);
});

btnSleep.addEventListener('click', () => {
  if (engine.playerMode) {
    engine.renderer.dynamicInstanceCount = 0;
    engine.setPlayerMode(false);
  }
  tgOrbit.classList.remove('active');
  tgRain.classList.remove('active');
  tgRing.classList.remove('active');
  engine.restoreCalmEquilibrium();
});

inspectorHeader.addEventListener('click', () => {
  const collapsed = inspector.classList.toggle('collapsed');
  inspectorToggle.textContent = collapsed ? 'Открыть' : 'Свернуть';
});

function toggleHud(forceVisible = null) {
  const hide = forceVisible === null ? !hud.classList.contains('hidden') : !forceVisible;
  hud.classList.toggle('hidden', hide);
  btnShowHud.classList.toggle('visible', hide);
}
btnHideHud.addEventListener('click', () => toggleHud(false));
btnShowHud.addEventListener('click', () => toggleHud(true));

btnBench.addEventListener('click', async () => {
  btnBench.disabled = true;
  benchResults.classList.add('visible');
  benchResults.innerHTML = '<div>Подготовка бенчмарка KRYX v0.7...</div>';

  try {
    const res = await engine.runLiveBenchmark((stage) => {
      benchResults.innerHTML = `<div style="color:#47e6ff">${stage}</div>`;
    });

    tgOrbit.classList.remove('active');
    tgRain.classList.remove('active');
    tgRing.classList.remove('active');

    benchResults.innerHTML = `
      <div class="bench-row"><span>Разрешение / Проход</span><span>${res.resolution} · ${res.renderPasses} pass MSAA</span></div>
      <div class="bench-row"><span>ДНК всей 3D-сцены</span><span style="color:#f7b342">${res.sceneDnaBytes} байт (0 .glb / 0 PNG)</span></div>
      <div class="bench-row"><span>Атомы Поля (DNA→GPU)</span><span style="color:#47e6ff">${res.fieldTriangles.toLocaleString('ru-RU')} тр. (${res.fieldCompileMs}ms)</span></div>
      <div class="bench-row"><span>VRAM буферов</span><span style="color:#47e6ff">${res.vramMB} MB</span></div>
      ${res.jsHeapMB !== null ? `<div class="bench-row"><span>JS Heap</span><span>${res.jsHeapMB} MB</span></div>` : ''}
      <div class="bench-row"><span>Полёт камеры</span><span style="color:#34f5a8">${res.flightFps} FPS (${res.flightCpuMs}ms CPU)</span></div>
      <div class="bench-row"><span>Пересчёты GI в полёте</span><span style="color:#34f5a8">${res.cacheRebuildsDuringFlight} (0!)</span></div>
      <div class="bench-row"><span>Стресс волн (6+эхо)</span><span>${res.waveStressFps} FPS · Scissor ${res.waveAvgScissorPct}%</span></div>
      <div class="bench-row"><span>Логика SoA (20k суш.)</span><span style="color:#34f5a8">${res.logicStepUs} µs/шаг (${res.logicArenaKB} KB)</span></div>
      <div class="bench-row"><span>Холодный сон (0% GPU)</span><span style="color:${res.coldSleepVerified ? '#34f5a8' : '#f7b342'}">${res.coldSleepVerified ? 'PASS (0 draws)' : 'ACTIVE'}</span></div>
      <div class="bench-row"><span>Питание / FPS / масштаб</span><span>${res.powerMode.toUpperCase()} · ${res.targetFps} FPS · ${Math.round(res.adaptiveRenderScale * 100)}%</span></div>
      <div class="bench-row"><span>Термо / Батарея</span><span>${res.thermalState} · ${Math.round(res.batteryLevel * 100)}%</span></div>
      <div class="bench-row"><span>Кэши GPU / материалов</span><span>${res.textureCacheEntries} / ${res.materialCacheEntries}</span></div>
    `;
  } catch (err) {
    benchResults.innerHTML = `<div style="color:#ff6b6b">Ошибка теста: ${err.message}</div>`;
  } finally {
    btnBench.disabled = false;
  }
});

// ============================================================================
// Canvas Pointer / Touch Camera Look / Pinch Zoom / Water Stone Drop
// ============================================================================
const activePointers = new Map();
let lastX = 0;
let lastY = 0;
let pointerMovedDist = 0;
let isPanning = false;
let prevPinchDist = 0;

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (activePointers.size === 1) {
    lastX = e.clientX;
    lastY = e.clientY;
    pointerMovedDist = 0;
    isPanning = !engine.playerMode && (e.button === 2 || e.button === 1 || e.shiftKey);
  } else if (activePointers.size === 2) {
    const pts = [...activePointers.values()];
    prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (!activePointers.has(e.pointerId)) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (activePointers.size === 2) {
    const pts = [...activePointers.values()];
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    if (prevPinchDist > 1) {
      const delta = (prevPinchDist - dist) * 0.006;
      engine.camera.zoom(delta);
      engine.wake();
    }
    prevPinchDist = dist;
    pointerMovedDist = 999;
    return;
  }

  const dx = e.clientX - lastX;
  const dy = e.clientY - lastY;
  lastX = e.clientX;
  lastY = e.clientY;
  pointerMovedDist += Math.hypot(dx, dy);

  if (pointerMovedDist >= 4) {
    if (engine.playerMode) {
      engine.addVirtualLook(-dx * 0.0062, dy * 0.0046);
    } else if (isPanning) {
      engine.camera.pan(-dx, dy);
      engine.wake();
    } else {
      engine.camera.orbit(-dx * 0.0055, dy * 0.0045);
      engine.wake();
    }
  }
});

canvas.addEventListener('pointerup', (e) => {
  const wasSingleClick = activePointers.size === 1 && pointerMovedDist < 6 && e.button === 0;
  activePointers.delete(e.pointerId);

  if (wasSingleClick && !engine.playerMode) {
    const rect = canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / Math.max(rect.width, 1);
    const ny = (e.clientY - rect.top) / Math.max(rect.height, 1);
    engine.dropStoneAtScreen(nx, ny, 1.05);
  }
});

canvas.addEventListener('pointercancel', (e) => {
  activePointers.delete(e.pointerId);
});

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const norm = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0018;
  engine.camera.zoom(norm);
  engine.wake();
}, { passive: false });

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;

  if (e.code === 'KeyP') {
    togglePlayMode();
    return;
  }
  if (e.code === 'KeyH') {
    toggleHud();
    return;
  }
  if (e.code === 'Space' && !engine.playerMode) {
    e.preventDefault();
    btnDropStone.click();
    return;
  }
  if (e.key >= '1' && e.key <= '5') {
    const idx = Number(e.key) - 1;
    const preset = CAMERA_PRESETS[idx];
    if (preset) {
      if (engine.playerMode) engine.renderer.dynamicInstanceCount = 0;
      engine.applyCameraPreset(preset.id);
      presetContainer.querySelectorAll('.dock-btn').forEach((b, bi) => b.classList.toggle('active', bi === idx));
    }
    return;
  }
  engine.setKeyState(e.code, true);
});

window.addEventListener('keyup', (e) => {
  engine.setKeyState(e.code, false);
});

window.addEventListener('resize', () => {
  engine.resize();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) engine.wake();
});
