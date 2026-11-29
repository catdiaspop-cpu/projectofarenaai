const canvas = document.querySelector('#game');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;
const startOverlay = document.querySelector('#startOverlay');
const endOverlay = document.querySelector('#endOverlay');
const promptEl = document.querySelector('#prompt');
const partsCountEl = document.querySelector('#partsCount');
const threatFill = document.querySelector('#threatFill');
const threatText = document.querySelector('#threatText');
const clockEl = document.querySelector('#clock');
const taskHint = document.querySelector('#taskHint');
const statusLine = document.querySelector('#statusLine');
const missionText = document.querySelector('#missionText');

const bounds = { x: 42, y: 82, w: 1036, h: 580 };
const walls = [
  { x: 330, y: 185, w: 145, h: 90, label: 'СТЕЛЛАЖ 01' },
  { x: 645, y: 176, w: 156, h: 94, label: 'СТЕЛЛАЖ 02' },
  { x: 385, y: 464, w: 138, h: 98, label: 'ТАРА' },
  { x: 790, y: 510, w: 118, h: 68, label: 'КОНТЕЙНЕРЫ' },
];
const belts = [
  { id: 'A', x: 168, y: 294, w: 322, h: 72, dir: 1, on: true, panel: { x: 136, y: 330 } },
  { id: 'B', x: 616, y: 392, w: 352, h: 72, dir: -1, on: true, panel: { x: 994, y: 427 } },
];
const partsStart = [
  { x: 218, y: 145, id: 'СЕРВОПРИВОД' },
  { x: 522, y: 396, id: 'ПРЕДОХРАНИТЕЛЬ' },
  { x: 936, y: 552, id: 'КОНТАКТНАЯ ПЛАТА' },
];
const patrol = [{ x: 764, y: 133 }, { x: 1021, y: 316 }, { x: 883, y: 520 }, { x: 616, y: 432 }, { x: 534, y: 300 }, { x: 251, y: 385 }, { x: 321, y: 127 }];
let player, animatronic, crawler, parts, delivered, elapsed, gameState, promptTarget, lastTimestamp, flicker, toastTime, toastText;
let keys = new Set();
let held = new Set();
let soundEnabled = false;
let audioContext = null;

function resetGame() {
  player = { x: 520, y: 580, r: 12, speed: 137, carrying: null, run: false, facing: 0 };
  animatronic = { x: 762, y: 126, r: 18, targetIndex: 0, mode: 'patrol', alert: 0, chaseTimer: 0, phase: 0 };
  crawler = { active: false, x: 0, y: 0, r: 12, mode: 'hidden', phase: 0 };
  parts = partsStart.map((p, i) => ({ ...p, index: i, collected: false }));
  delivered = 0;
  elapsed = 0;
  gameState = 'menu';
  promptTarget = null;
  toastTime = 0;
  toastText = '';
  updateHUD();
}

function startGame() {
  resetGame();
  gameState = 'playing';
  startOverlay.classList.add('hidden');
  endOverlay.classList.add('hidden');
  setToast('Смена началась. Забери детали и держись подальше от линии.', 3.2);
  lastTimestamp = performance.now();
}

function endGame(won) {
  if (gameState !== 'playing') return;
  gameState = won ? 'won' : 'lost';
  const title = document.querySelector('#endTitle');
  const text = document.querySelector('#endText');
  const eyebrow = document.querySelector('#endEyebrow');
  if (won) {
    eyebrow.textContent = '06:00 AM · СМЕНА ЗАВЕРШЕНА';
    title.textContent = 'Линия запущена.';
    text.textContent = 'Три реле на месте. Утренний персонал скоро придёт — если он ещё существует.';
  } else if (elapsed >= 180) {
    eyebrow.textContent = '06:00 AM · ЗАКАЗ НЕ ВЫПОЛНЕН';
    title.textContent = 'Смена окончена.';
    text.textContent = 'Линия так и не запустилась. Заказ сорван, а в цехе всё ещё кто-то ходит.';
  } else {
    eyebrow.textContent = 'СВЯЗЬ ПОТЕРЯНА';
    title.textContent = 'Он тебя нашёл.';
    text.textContent = 'Попробуй менять направление лент, не бегай без нужды и не задерживайся у панели.';
  }
  endOverlay.classList.remove('hidden');
  playTone(won ? 520 : 110, won ? .28 : .48, won ? 'sine' : 'sawtooth');
}

function updateHUD() {
  partsCountEl.textContent = String(delivered);
  document.querySelectorAll('.part-pips i').forEach((pip, i) => pip.classList.toggle('filled', i < delivered));
  if (player?.carrying) taskHint.textContent = 'Отнеси реле к сборочному столу';
  else taskHint.textContent = delivered === 3 ? 'Линия запущена' : 'Найди реле';
}

function setToast(text, seconds = 2) {
  toastText = text;
  toastTime = seconds;
  statusLine.textContent = text;
}

function playTone(freq, duration = .12, type = 'sine') {
  if (!soundEnabled) return;
  try {
    audioContext ||= new AudioContext();
    const osc = audioContext.createOscillator();
    const gain = audioContext.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(.035, audioContext.currentTime);
    gain.gain.exponentialRampToValueAtTime(.001, audioContext.currentTime + duration);
    osc.connect(gain).connect(audioContext.destination);
    osc.start();
    osc.stop(audioContext.currentTime + duration);
  } catch { /* звук — необязательный слой */ }
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const inRect = (x, y, r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
function overlapsCircleRect(x, y, radius, rect) {
  const cx = Math.max(rect.x, Math.min(x, rect.x + rect.w));
  const cy = Math.max(rect.y, Math.min(y, rect.y + rect.h));
  return Math.hypot(x - cx, y - cy) < radius;
}
function blocked(x, y, r) {
  if (x < bounds.x + r || x > bounds.x + bounds.w - r || y < bounds.y + r || y > bounds.y + bounds.h - r) return true;
  return walls.some(w => overlapsCircleRect(x, y, r, w));
}
function segmentHitsRect(a, b, rect) {
  // Coarse ray test used only for enemy sight; the rack gaps remain walkable around corners.
  const steps = 8;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (inRect(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, rect)) return true;
  }
  return false;
}
function hasLineOfSight(a, b) {
  return !walls.some(w => segmentHitsRect(a, b, w));
}
function nearestInteraction() {
  let best = null;
  const consider = (type, target, point, maxDist, label, text) => {
    const d = distance(player, point);
    if (d < maxDist && (!best || d < best.d)) best = { type, target, d, label, text };
  };
  for (const part of parts) if (!part.collected && !player.carrying) consider('part', part, part, 35, part.id, 'E — ЗАБРАТЬ РЕЛЕ');
  if (player.carrying) consider('station', null, { x: 1008, y: 135 }, 58, 'СБОРОЧНЫЙ СТОЛ', 'E — УСТАНОВИТЬ РЕЛЕ');
  for (const belt of belts) consider('panel', belt, belt.panel, 48, `ПУЛЬТ ЛИНИИ ${belt.id}`, `E — ${belt.on ? 'ОСТАНОВИТЬ' : 'ЗАПУСТИТЬ'} ЛЕНТУ ${belt.id} · R — РЕВЕРС`);
  return best;
}
function interact() {
  if (gameState !== 'playing') return;
  const target = nearestInteraction();
  if (!target) {
    setToast('Нечего делать. Ищи реле, панель или сборочный стол.', 1.5);
    return;
  }
  if (target.type === 'part') {
    target.target.collected = true;
    player.carrying = target.target.id;
    updateHUD();
    setToast(`Подобрано: ${target.target.id}. Теперь к сборочному столу.`, 2.2);
    playTone(660, .09, 'triangle');
  } else if (target.type === 'station') {
    player.carrying = null;
    delivered += 1;
    updateHUD();
    setToast(`Реле ${delivered}/3 установлено. В цехе стало заметно шумнее.`, 2.5);
    playTone(310 + delivered * 85, .18, 'square');
    if (delivered === 3) {
      setTimeout(() => endGame(true), 500);
    }
  } else if (target.type === 'panel') {
    target.target.on = !target.target.on;
    playTone(target.target.on ? 420 : 190, .12, 'square');
    setToast(`Линия ${target.target.id}: ${target.target.on ? 'запущена' : 'остановлена'}. R меняет направление.`, 2);
  }
}
function reverseNearestBelt() {
  if (gameState !== 'playing') return;
  const belt = [...belts].sort((a, b) => distance(player, a.panel) - distance(player, b.panel))[0];
  if (distance(player, belt.panel) > 58) {
    setToast('Подойди к пульту линии, чтобы изменить направление.', 1.6);
    return;
  }
  belt.dir *= -1;
  setToast(`Линия ${belt.id}: направление ${belt.dir > 0 ? '→' : '←'}.`, 1.8);
  playTone(245, .11, 'triangle');
}
function beltAt(entity) { return belts.find(b => b.on && inRect(entity.x, entity.y, b)); }
function moveEntity(entity, dx, dy) {
  if (!blocked(entity.x + dx, entity.y, entity.r)) entity.x += dx;
  if (!blocked(entity.x, entity.y + dy, entity.r)) entity.y += dy;
}
function update(dt) {
  if (gameState !== 'playing') return;
  elapsed += dt;
  if (elapsed >= 180) { elapsed = 180; endGame(false); }
  const mx = (keys.has('ArrowRight') || keys.has('d') || held.has('right') ? 1 : 0) - (keys.has('ArrowLeft') || keys.has('a') || held.has('left') ? 1 : 0);
  const my = (keys.has('ArrowDown') || keys.has('s') || held.has('down') ? 1 : 0) - (keys.has('ArrowUp') || keys.has('w') || held.has('up') ? 1 : 0);
  const mag = Math.hypot(mx, my) || 1;
  player.run = keys.has('Shift') || held.has('run');
  const carryingPenalty = player.carrying ? .92 : 1;
  const speed = player.speed * (player.run ? 1.58 : 1) * carryingPenalty;
  if (mx || my) {
    player.facing = Math.atan2(my, mx);
    moveEntity(player, (mx / mag) * speed * dt, (my / mag) * speed * dt);
  }
  const playerBelt = beltAt(player);
  if (playerBelt) moveEntity(player, playerBelt.dir * 52 * dt, 0);

  const d = distance(player, animatronic);
  const detectRange = player.run ? 340 : 247;
  const canSee = d < detectRange && hasLineOfSight(animatronic, player);
  const canHear = player.run && d < 365;
  if (canSee || canHear) {
    animatronic.mode = 'hunt';
    animatronic.chaseTimer = 2.9;
    animatronic.alert = Math.min(1, animatronic.alert + dt * 2.1);
  } else if (animatronic.chaseTimer > 0) {
    animatronic.chaseTimer -= dt;
    animatronic.alert = Math.max(.2, animatronic.alert - dt * .35);
  } else {
    animatronic.mode = 'patrol';
    animatronic.alert = Math.max(0, animatronic.alert - dt * .65);
  }

  let tx, ty;
  if (animatronic.mode === 'hunt') {
    tx = player.x; ty = player.y;
  } else {
    const waypoint = patrol[animatronic.targetIndex];
    tx = waypoint.x; ty = waypoint.y;
    if (distance(animatronic, waypoint) < 22) animatronic.targetIndex = (animatronic.targetIndex + 1) % patrol.length;
  }
  const angle = Math.atan2(ty - animatronic.y, tx - animatronic.x);
  const enemySpeed = (animatronic.mode === 'hunt' ? 77 + delivered * 12 : 45 + delivered * 5) * (playerBelt && playerBelt.id === 'B' ? 1 : 1);
  const ex = Math.cos(angle) * enemySpeed * dt, ey = Math.sin(angle) * enemySpeed * dt;
  moveEntity(animatronic, ex, ey);
  const enemyBelt = beltAt(animatronic);
  if (enemyBelt) moveEntity(animatronic, enemyBelt.dir * 62 * dt, 0);
  animatronic.phase += dt * (animatronic.mode === 'hunt' ? 9 : 4);
  if (distance(player, animatronic) < 28) endGame(false);

  // After the first delivery, a second unit rides out of line B. The panel can freeze or reverse it.
  if (!crawler.active && delivered >= 1 && elapsed > 38) {
    const belt = belts[1];
    crawler.active = true;
    crawler.mode = 'belt';
    crawler.x = belt.dir < 0 ? belt.x + belt.w - 21 : belt.x + 21;
    crawler.y = belt.y + belt.h / 2;
    setToast('ДАТЧИК ЛИНИИ B: кто-то выехал на конвейер. Пульт может его остановить.', 4);
    playTone(155, .32, 'sawtooth');
  }
  if (crawler.active) {
    const belt = belts[1];
    if (crawler.mode === 'belt' && belt.on) {
      crawler.x += belt.dir * 104 * dt;
      if ((belt.dir < 0 && crawler.x <= belt.x + 12) || (belt.dir > 0 && crawler.x >= belt.x + belt.w - 12)) {
        crawler.mode = 'hunt';
        setToast('ОНО СОШЛО С ЛИНИИ B. Теперь оно идёт за тобой.', 3);
        playTone(92, .4, 'sawtooth');
      }
    } else if (crawler.mode === 'hunt') {
      const angleToPlayer = Math.atan2(player.y - crawler.y, player.x - crawler.x);
      moveEntity(crawler, Math.cos(angleToPlayer) * (67 + delivered * 5) * dt, Math.sin(angleToPlayer) * (67 + delivered * 5) * dt);
      if (distance(player, crawler) < 25) endGame(false);
    }
    crawler.phase += dt * (crawler.mode === 'hunt' ? 10 : 7);
  }

  const next = nearestInteraction();
  promptTarget = next;
  if (next) {
    promptEl.textContent = next.text;
    promptEl.classList.add('visible');
  } else {
    promptEl.classList.remove('visible');
  }
  if (toastTime > 0) {
    toastTime -= dt;
    if (toastTime <= 0) statusLine.textContent = 'Пульты управляют линиями. Переключи поток, чтобы сбить преследование.';
  }
  const clockMinutes = Math.floor((elapsed / 180) * (6 * 60 - (1 * 60 + 47)) + 1 * 60 + 47);
  const hours24 = Math.floor(clockMinutes / 60);
  const minutes = clockMinutes % 60;
  const displayHour = hours24 % 12 || 12;
  clockEl.textContent = `${String(displayHour).padStart(2, '0')}:${String(minutes).padStart(2, '0')} AM`;
  const nearestThreat = crawler.active ? Math.min(d, distance(player, crawler)) : d;
  const threat = Math.min(100, Math.max(4, (1 - Math.min(nearestThreat, 360) / 360) * 100 + animatronic.alert * 20));
  threatFill.style.width = `${threat}%`;
  threatFill.style.background = threat > 60 ? '#ff594f' : threat > 34 ? '#e9a04e' : '#d9fa62';
  threatText.textContent = threat > 68 ? 'ОПАСНО' : threat > 38 ? 'РЯДОМ' : 'ТИХО';
  missionText.textContent = player.carrying ? `Отнеси реле к столу · ${delivered}/3` : `Собери реле и запусти линию · ${delivered}/3`;
  if (crawler.active && crawler.mode === 'belt') taskHint.textContent = 'Что-то едет по линии B';
  else if (crawler.active && crawler.mode === 'hunt') taskHint.textContent = 'Второй аниматроник в цехе';
  else if (player.carrying) taskHint.textContent = 'Отнеси реле к сборочному столу';
  else taskHint.textContent = 'Найди реле';
  if (threat > 70) statusLine.textContent = 'ОПАСНОСТЬ РЯДОМ. Используй реверс и останавливай ленты.';
}

function roundedRect(c, x, y, w, h, r, fill, stroke) {
  c.beginPath(); c.roundRect(x, y, w, h, r);
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1; c.stroke(); }
}
function drawFloor() {
  ctx.fillStyle = '#131a19'; ctx.fillRect(0, 0, W, H);
  // Floor tiles, with slightly irregular concrete panels.
  for (let y = 90; y < 665; y += 42) for (let x = 43; x < 1078; x += 54) {
    const shade = ((Math.floor(x / 54) * 3 + Math.floor(y / 42) * 7) % 5);
    ctx.fillStyle = ['#151d1c', '#17201f', '#141b1b', '#18201e', '#161e1d'][shade];
    ctx.fillRect(x, y, 53, 41);
    ctx.strokeStyle = '#27312d'; ctx.globalAlpha = .35; ctx.strokeRect(x + .5, y + .5, 52, 40); ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = '#657166'; ctx.globalAlpha = .4; ctx.lineWidth = 2; ctx.strokeRect(bounds.x, bounds.y, bounds.w, bounds.h); ctx.globalAlpha = 1;
  // Hazard stripe trim around the production floor.
  ctx.save(); ctx.beginPath(); ctx.rect(44, 84, 1032, 5); ctx.clip();
  for (let x = 40; x < 1090; x += 18) { ctx.fillStyle = x % 36 ? '#bd8c40' : '#232a25'; ctx.fillRect(x, 84, 10, 5); }
  ctx.restore();
  // Lanes and industrial floor markings.
  ctx.setLineDash([7, 7]); ctx.lineWidth = 1;
  ctx.strokeStyle = '#b4a354'; ctx.globalAlpha = .42;
  ctx.beginPath(); ctx.moveTo(56, 391); ctx.lineTo(1064, 391); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(557, 96); ctx.lineTo(557, 648); ctx.stroke();
  ctx.setLineDash([]); ctx.globalAlpha = 1;
  ctx.fillStyle = '#68766b'; ctx.font = '9px monospace'; ctx.fillText('SAFETY LANE  /  KEEP CLEAR', 62, 382);
  ctx.fillStyle = '#53615a'; ctx.fillText('BAY 04-B', 570, 109);
}
function drawBelt(belt, time) {
  const { x, y, w, h, dir, on, id } = belt;
  ctx.save();
  roundedRect(ctx, x, y, w, h, 5, '#090e10', '#5c6963');
  ctx.fillStyle = on ? '#202a28' : '#111615'; ctx.fillRect(x + 7, y + 8, w - 14, h - 16);
  ctx.strokeStyle = on ? '#91a08a' : '#3a4440'; ctx.globalAlpha = .55; ctx.lineWidth = 1;
  for (let yy = y + 14; yy < y + h - 10; yy += 11) { ctx.beginPath(); ctx.moveTo(x + 11, yy); ctx.lineTo(x + w - 11, yy); ctx.stroke(); }
  ctx.globalAlpha = 1;
  const offset = (time * 68 * dir) % 38;
  for (let xx = x + ((offset + 38) % 38) - 30; xx < x + w; xx += 38) {
    ctx.fillStyle = on ? '#68786d' : '#3c4540';
    ctx.beginPath(); ctx.moveTo(xx, y + 21); ctx.lineTo(xx + 14, y + h / 2); ctx.lineTo(xx, y + h - 21); ctx.lineTo(xx + 6, y + h - 21); ctx.lineTo(xx + 20, y + h / 2); ctx.lineTo(xx + 6, y + 21); ctx.closePath(); ctx.fill();
  }
  if (on) {
    ctx.fillStyle = '#d8fa63'; ctx.globalAlpha = .85; ctx.font = 'bold 10px monospace';
    ctx.fillText(dir > 0 ? '› › ›' : '‹ ‹ ‹', x + w / 2 - 16, y + 17); ctx.globalAlpha = 1;
  }
  ctx.fillStyle = on ? '#c1d36b' : '#78817b'; ctx.font = 'bold 9px monospace'; ctx.fillText(`ЛИНИЯ ${id} · ${on ? 'РАБОТАЕТ' : 'СТОП'}`, x + 11, y + h - 9);
  ctx.restore();
}
function drawPanel(belt, time) {
  const { x, y } = belt.panel;
  const glow = belt.on ? (Math.sin(time * 5) * .2 + .8) : .3;
  ctx.save();
  ctx.shadowColor = belt.on ? '#d9fa62' : '#d7794e'; ctx.shadowBlur = belt.on ? 13 : 4;
  roundedRect(ctx, x - 14, y - 17, 28, 34, 3, '#1c2825', '#a3b0a1');
  ctx.shadowBlur = 0;
  ctx.fillStyle = belt.on ? `rgba(217,250,98,${glow})` : '#d37b50';
  ctx.beginPath(); ctx.arc(x, y - 7, 3.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#a1aaa0'; ctx.fillRect(x - 8, y + 1, 16, 2);
  ctx.fillStyle = '#68756d'; ctx.font = '7px monospace'; ctx.fillText(belt.id, x - 2.5, y + 13);
  ctx.restore();
}
function drawStation(time) {
  const x = 961, y = 108, w = 94, h = 66;
  ctx.save();
  ctx.shadowColor = delivered === 3 ? '#d9fa62' : '#a8b9a5'; ctx.shadowBlur = delivered === 3 ? 20 : 6;
  roundedRect(ctx, x, y, w, h, 4, '#25302b', '#8f9d8e'); ctx.shadowBlur = 0;
  ctx.fillStyle = '#111716'; ctx.fillRect(x + 8, y + 8, w - 16, 21);
  ctx.fillStyle = delivered === 3 ? '#d9fa62' : '#cf994e';
  ctx.fillRect(x + 13, y + 13, Math.max(8, 20 * delivered), 4);
  ctx.fillStyle = '#9ba69b'; ctx.font = '7px monospace'; ctx.fillText('ASSEMBLY / 03', x + 10, y + 42);
  for (let i = 0; i < 3; i++) { ctx.fillStyle = i < delivered ? '#d9fa62' : '#435149'; ctx.fillRect(x + 11 + i * 19, y + 50, 12, 5); }
  ctx.fillStyle = '#748079'; ctx.fillRect(x + 80, y + 12, 4, 11);
  if (player.carrying) {
    ctx.fillStyle = `rgba(217,250,98,${.5 + Math.sin(time * 7) * .25})`;
    ctx.beginPath(); ctx.arc(x + 77, y + 47, 4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
function drawWall(w, time) {
  ctx.save();
  ctx.fillStyle = '#070b0d'; ctx.fillRect(w.x + 5, w.y + 8, w.w, w.h);
  roundedRect(ctx, w.x, w.y, w.w, w.h, 3, '#26312d', '#526158');
  ctx.fillStyle = '#34403a'; ctx.fillRect(w.x + 7, w.y + 7, w.w - 14, 7);
  for (let x = w.x + 11; x < w.x + w.w - 5; x += 19) {
    ctx.fillStyle = '#111918'; ctx.fillRect(x, w.y + 23, 12, w.h - 34);
    ctx.fillStyle = '#59655b'; ctx.fillRect(x + 2, w.y + 26, 8, 3);
    ctx.fillStyle = '#1a2220'; ctx.fillRect(x + 3, w.y + 33, 6, 7);
  }
  ctx.fillStyle = '#93a097'; ctx.font = '7px monospace'; ctx.fillText(w.label, w.x + 9, w.y + w.h - 8);
  ctx.fillStyle = '#b18b47'; ctx.globalAlpha = .7 + Math.sin(time * 3) * .12;
  ctx.fillRect(w.x + w.w - 9, w.y + 7, 3, 4); ctx.globalAlpha = 1;
  ctx.restore();
}
function drawPart(part, time) {
  if (part.collected) return;
  const pulse = .65 + Math.sin(time * 4 + part.index) * .2;
  ctx.save();
  ctx.shadowColor = '#d9fa62'; ctx.shadowBlur = 15 * pulse;
  ctx.translate(part.x, part.y); ctx.rotate(Math.sin(time * 1.5 + part.index) * .08);
  ctx.fillStyle = '#b7ca68'; ctx.strokeStyle = '#f0f5b2'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(-10, -7); ctx.lineTo(8, -7); ctx.lineTo(12, 0); ctx.lineTo(8, 7); ctx.lineTo(-10, 7); ctx.lineTo(-13, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.shadowBlur = 0; ctx.fillStyle = '#273128'; ctx.fillRect(-4, -3, 8, 6); ctx.fillStyle = '#dfec97'; ctx.fillRect(-2, -1, 4, 2);
  ctx.restore();
  ctx.fillStyle = '#cad2bd'; ctx.font = '7px monospace'; ctx.textAlign = 'center'; ctx.fillText(part.id, part.x, part.y + 24); ctx.textAlign = 'left';
}
function drawPlayer(time) {
  const moving = [...keys].some(k => ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','w','a','s','d'].includes(k)) || held.size > 0;
  const bounce = moving && gameState === 'playing' ? Math.sin(time * (player.run ? 17 : 11)) * 1.4 : 0;
  ctx.save();
  ctx.translate(player.x, player.y + bounce);
  ctx.fillStyle = '#05080988'; ctx.beginPath(); ctx.ellipse(0, 11, 15, 7, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#d2d5c4'; ctx.strokeStyle = '#18201d'; ctx.lineWidth = 2;
  roundedRect(ctx, -8, -11, 16, 22, 4, '#b5c0b3', '#222a26');
  ctx.fillStyle = '#34423c'; ctx.fillRect(-7, -5, 14, 10);
  ctx.fillStyle = '#d9fa62'; ctx.fillRect(-4, -3, 8, 3);
  ctx.fillStyle = '#212a26'; ctx.fillRect(-7, 7, 5, 6); ctx.fillRect(2, 7, 5, 6);
  // Facing flashlight cone.
  ctx.rotate(player.facing || -Math.PI / 2);
  const light = ctx.createRadialGradient(15, 0, 2, 75, 0, 100);
  light.addColorStop(0, '#d8e8be24'); light.addColorStop(1, '#d8e8be00');
  ctx.fillStyle = light; ctx.beginPath(); ctx.moveTo(5, -3); ctx.lineTo(105, -43); ctx.lineTo(105, 43); ctx.lineTo(5, 3); ctx.closePath(); ctx.fill();
  ctx.restore();
  if (player.carrying) {
    ctx.save(); ctx.translate(player.x + 13, player.y - 15 + Math.sin(time * 5) * 2); ctx.rotate(time * 1.5);
    ctx.fillStyle = '#d9fa62'; ctx.shadowColor = '#d9fa62'; ctx.shadowBlur = 12; ctx.fillRect(-5, -4, 10, 8); ctx.restore();
  }
}
function drawAnimatronic(time) {
  const a = animatronic; const danger = a.mode === 'hunt';
  ctx.save(); ctx.translate(a.x, a.y);
  ctx.fillStyle = '#050809aa'; ctx.beginPath(); ctx.ellipse(0, 17, 24, 10, 0, 0, Math.PI * 2); ctx.fill();
  // arms and exposed joints
  ctx.strokeStyle = '#5a6054'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-10, 0); ctx.lineTo(-19, 12 + Math.sin(a.phase) * 2); ctx.moveTo(10, 0); ctx.lineTo(19, 12 - Math.sin(a.phase) * 2); ctx.stroke();
  ctx.strokeStyle = '#8a7854'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-19, 12); ctx.lineTo(-22, 18); ctx.moveTo(19, 12); ctx.lineTo(22, 18); ctx.stroke();
  ctx.fillStyle = '#40493f'; ctx.strokeStyle = '#a5976e'; ctx.lineWidth = 1.5;
  roundedRect(ctx, -13, -1, 26, 22, 5, '#414a40', '#928767');
  ctx.fillStyle = '#282f2a'; ctx.fillRect(-9, 19, 7, 9); ctx.fillRect(3, 19, 7, 9);
  ctx.fillStyle = '#958660'; ctx.fillRect(-7, 6, 14, 2);
  // Mask, eye lights, jaw.
  ctx.fillStyle = '#676e5d'; ctx.strokeStyle = '#b4a078';
  ctx.beginPath(); ctx.ellipse(0, -11, 17, 16, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#252c27'; ctx.beginPath(); ctx.ellipse(-6, -12, 4.5, 5, 0, 0, Math.PI * 2); ctx.ellipse(6, -12, 4.5, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.shadowColor = danger ? '#ff453d' : '#d8fa62'; ctx.shadowBlur = danger ? 17 : 9;
  ctx.fillStyle = danger ? '#ff594f' : '#d9fa62'; ctx.beginPath(); ctx.arc(-6, -12, 2.2, 0, Math.PI * 2); ctx.arc(6, -12, 2.2, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
  ctx.strokeStyle = '#202722'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-6, -2); ctx.lineTo(0, 1); ctx.lineTo(6, -2); ctx.stroke();
  ctx.fillStyle = '#887b57'; ctx.fillRect(-3, -28, 6, 5); ctx.fillRect(-6, -31, 12, 3);
  if (danger) {
    ctx.strokeStyle = `rgba(255,79,66,${.3 + Math.sin(time * 12) * .18})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(0, 0, 29 + Math.sin(time * 8) * 3, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}
function drawBeltCrawler(time) {
  if (!crawler.active) return;
  ctx.save();
  ctx.translate(crawler.x, crawler.y + Math.sin(crawler.phase) * 1.5);
  const hunting = crawler.mode === 'hunt';
  ctx.fillStyle = '#050809aa'; ctx.beginPath(); ctx.ellipse(0, 9, 18, 7, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#78806c'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(-8, 1); ctx.lineTo(-14, 8); ctx.moveTo(8, 1); ctx.lineTo(14, 8); ctx.stroke();
  ctx.fillStyle = '#343d36'; ctx.strokeStyle = '#a3976e'; ctx.lineWidth = 1.2;
  roundedRect(ctx, -12, -7, 24, 15, 4, '#414a40', '#a3976e');
  ctx.fillStyle = '#5c6655'; ctx.beginPath(); ctx.ellipse(0, -8, 12, 10, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#1c231f'; ctx.fillRect(-7, -11, 5, 5); ctx.fillRect(2, -11, 5, 5);
  ctx.shadowColor = hunting ? '#ff493f' : '#e4b75a'; ctx.shadowBlur = hunting ? 15 : 9;
  ctx.fillStyle = hunting ? '#ff594f' : '#e5bf67'; ctx.fillRect(-6, -10, 3, 3); ctx.fillRect(3, -10, 3, 3); ctx.shadowBlur = 0;
  ctx.fillStyle = '#9d8c5c'; ctx.fillRect(-3, -18, 6, 4);
  if (hunting) {
    ctx.strokeStyle = `rgba(255,79,66,${.28 + Math.sin(time * 11) * .2})`; ctx.beginPath(); ctx.arc(0, 0, 21, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}
function drawVents(time) {
  const lights = [{ x: 248, y: 115 }, { x: 556, y: 145 }, { x: 900, y: 333 }, { x: 575, y: 570 }];
  for (let i = 0; i < lights.length; i++) {
    const l = lights[i];
    const flickerValue = Math.sin(time * (2.1 + i * .37) + i * 5) > .975 ? .23 : .1;
    const grad = ctx.createRadialGradient(l.x, l.y, 8, l.x, l.y, 190);
    grad.addColorStop(0, `rgba(205,210,161,${flickerValue})`); grad.addColorStop(1, 'rgba(205,210,161,0)');
    ctx.fillStyle = grad; ctx.fillRect(l.x - 190, l.y - 190, 380, 380);
    ctx.fillStyle = '#bac29c'; ctx.globalAlpha = .6; ctx.fillRect(l.x - 17, l.y - 4, 34, 8); ctx.globalAlpha = 1;
  }
}
function draw(time) {
  ctx.clearRect(0, 0, W, H);
  drawFloor();
  drawVents(time);
  // Doorways and workstation details.
  ctx.fillStyle = '#303a34'; ctx.fillRect(501, 82, 108, 12); ctx.fillRect(42, 477, 12, 96); ctx.fillRect(1066, 236, 12, 96);
  ctx.strokeStyle = '#728071'; ctx.lineWidth = 1; ctx.strokeRect(501, 82, 108, 12);
  drawBelt(belts[0], time); drawBelt(belts[1], time);
  // Industrial pipe/rail details.
  ctx.fillStyle = '#242f2b'; ctx.fillRect(66, 191, 11, 148); ctx.fillRect(1041, 355, 10, 122);
  ctx.fillStyle = '#6e7a67'; ctx.fillRect(65, 203, 13, 3); ctx.fillRect(1040, 372, 12, 3);
  walls.forEach(w => drawWall(w, time));
  drawStation(time);
  belts.forEach(b => drawPanel(b, time));
  parts.forEach(p => drawPart(p, time));
  // Moving belt crates act as small visual tells of the active direction.
  for (const b of belts) if (b.on) {
    const cx = b.x + b.w * .52 + Math.sin(time * b.dir * .7) * (b.w * .22);
    ctx.fillStyle = '#514834'; ctx.strokeStyle = '#9c8557'; ctx.lineWidth = 1;
    ctx.fillRect(cx - 9, b.y + 27, 18, 16); ctx.strokeRect(cx - 9, b.y + 27, 18, 16);
    ctx.fillStyle = '#776746'; ctx.fillRect(cx - 6, b.y + 31, 12, 2);
  }
  drawAnimatronic(time);
  drawBeltCrawler(time);
  drawPlayer(time);
  // Thin scanline texture and faint alarm glow while hunted.
  ctx.fillStyle = '#d1dec00a';
  for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
  if (animatronic.mode === 'hunt' && gameState === 'playing') {
    const alpha = .025 + Math.max(0, .06 - distance(player, animatronic) / 500) + Math.sin(time * 14) * .012;
    ctx.fillStyle = `rgba(226,56,45,${Math.max(.01, alpha)})`; ctx.fillRect(0, 0, W, H);
  }
}
function frame(timestamp) {
  const dt = Math.min(.04, Math.max(0, (timestamp - (lastTimestamp || timestamp)) / 1000));
  lastTimestamp = timestamp;
  flicker = timestamp / 1000;
  update(dt);
  draw(flicker);
  requestAnimationFrame(frame);
}

const appShell = document.querySelector('.app-shell');
let fullscreenWasRequested = false;
function isPhoneLayout() {
  return matchMedia('(max-width: 800px)').matches || matchMedia('(pointer: coarse)').matches;
}
function syncPhoneOrientation() {
  const portrait = isPhoneLayout() && matchMedia('(orientation: portrait)').matches;
  document.body.classList.toggle('phone-portrait', portrait && document.body.classList.contains('fullscreen-game'));
}
async function enterImmersiveMode() {
  document.body.classList.add('fullscreen-game');
  if (!document.fullscreenElement && appShell.requestFullscreen) {
    try {
      fullscreenWasRequested = true;
      await appShell.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      fullscreenWasRequested = false;
      // CSS immersive mode still fills the browser viewport if native fullscreen is unavailable.
    }
  }
  if (isPhoneLayout() && screen.orientation?.lock) {
    try { await screen.orientation.lock('landscape'); } catch { /* show rotate prompt as fallback */ }
  }
  syncPhoneOrientation();
}
async function exitImmersiveMode() {
  document.body.classList.remove('fullscreen-game', 'phone-portrait');
  if (screen.orientation?.unlock) screen.orientation.unlock();
  if (document.fullscreenElement && document.exitFullscreen) {
    try { await document.exitFullscreen(); } catch { /* browser may already have exited */ }
  }
}
async function startFromUserGesture() {
  await enterImmersiveMode();
  startGame();
}
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && fullscreenWasRequested) {
    fullscreenWasRequested = false;
    document.body.classList.remove('fullscreen-game', 'phone-portrait');
    if (screen.orientation?.unlock) screen.orientation.unlock();
  }
});
window.addEventListener('resize', syncPhoneOrientation);
window.addEventListener('orientationchange', syncPhoneOrientation);

document.querySelector('#fullscreenExit').addEventListener('click', exitImmersiveMode);
window.addEventListener('keydown', (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(key)) event.preventDefault();
  if (key === 'e' && !event.repeat) interact();
  if (key === 'r' && !event.repeat) reverseNearestBelt();
  keys.add(key);
});
window.addEventListener('keyup', (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  keys.delete(key);
});
window.addEventListener('blur', () => { keys.clear(); held.clear(); });
document.querySelector('#startButton').addEventListener('click', startFromUserGesture);
document.querySelector('#restartButton').addEventListener('click', startFromUserGesture);
document.querySelector('#soundButton').addEventListener('click', (event) => {
  soundEnabled = !soundEnabled;
  event.currentTarget.classList.toggle('is-on', soundEnabled);
  event.currentTarget.setAttribute('aria-label', soundEnabled ? 'Выключить звук' : 'Включить звук');
  event.currentTarget.title = `Звук: ${soundEnabled ? 'вкл' : 'выкл'}`;
  event.currentTarget.querySelector('span').textContent = soundEnabled ? 'ВКЛ' : 'ЗВУК';
  if (soundEnabled) playTone(440, .08);
});
for (const button of document.querySelectorAll('[data-dir]')) {
  const dir = button.dataset.dir;
  button.addEventListener('pointerdown', (e) => { e.preventDefault(); held.add(dir); button.setPointerCapture(e.pointerId); });
  const release = (e) => { e.preventDefault(); held.delete(dir); };
  button.addEventListener('pointerup', release); button.addEventListener('pointercancel', release); button.addEventListener('lostpointercapture', release);
}
const runButton = document.querySelector('#touchRun');
runButton.addEventListener('pointerdown', (e) => { e.preventDefault(); held.add('run'); runButton.classList.add('active'); runButton.setPointerCapture(e.pointerId); });
const stopRun = (e) => { e.preventDefault(); held.delete('run'); runButton.classList.remove('active'); };
runButton.addEventListener('pointerup', stopRun); runButton.addEventListener('pointercancel', stopRun); runButton.addEventListener('lostpointercapture', stopRun);
document.querySelector('#touchInteract').addEventListener('pointerdown', (e) => { e.preventDefault(); interact(); });

document.addEventListener('visibilitychange', () => { if (document.hidden) { keys.clear(); held.clear(); } });
resetGame();
requestAnimationFrame(frame);
