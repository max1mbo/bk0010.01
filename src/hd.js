// SPDX-License-Identifier: AGPL-3.0-or-later
// HD-картинка: те же клетки и та же логика, но нарисовано как сегодня.
// Читает карту и героев из памяти БК и ничего в ней не меняет.
// Правило: что в оригинале выглядит одинаково, одинаково и здесь (ключ и жизнь не отличить от клада).
(function (root) {
'use strict';
const CW = 32, CH = 24, COLS = 32, ROWS = 22, VW = 1024, VH = 690, Y0 = 114;   // логические единицы
const MAP = 0o14550, FONT = 0o17450, LIVES = 0o17436, SCORE = 0o17440;
const HARD = 11, BRICK = 12, WATER = 13, DEEP = 14;
const DIRS = { 0: [1, 0], 2: [-1, 0], 4: [0, -1], 6: [0, 1], 8: [0, 1] };
const TAU = Math.PI * 2;
const hash = (a, b = 0) => { let h = (a * 374761393 + b * 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const isBrick = t => t === BRICK || (t >= 17 && t <= 23), solid = t => t === HARD || isBrick(t), chest = t => t >= 4 && t <= 6;
const wet = t => t === WATER || t === DEEP;

const THEMES = {
  jade: { sky: [['#0b2733', '#061018'], ['#1a1f45', '#080a1a'], ['#0d3228', '#05120f'], ['#33203f', '#0f0816'], ['#123048', '#050d18']],
    hard: ['#3fb98a', '#1c7a5c', '#0b3b33'], rune: '#8df0c0', rail: ['#ff9a6a', '#d8442c', '#7a1a18'], rung: '#ffb27a', foe: ['#a8f060', '#3f9a2c', '#17431a'] },
  clay: { sky: [['#2b1f47', '#0b0818'], ['#14304a', '#060d18'], ['#3a1d33', '#12070f'], ['#1c2f3a', '#070e13'], ['#2c2438', '#0c0912']],
    hard: ['#d9774c', '#a0432c', '#5a2019'], rune: '#ffc28a', rail: ['#9fe08a', '#3c9a52', '#174a2c'], rung: '#f0704a', foe: ['#8cc8ff', '#3560d8', '#142a6a'] },
  // скин «роботы»: машинный зал - металл, платы, светодиоды; герой - андроид, человечки - красные дроны
  robot: { sky: [['#0a1630', '#03060f'], ['#0b2a33', '#020a0e'], ['#1a1438', '#05030f'], ['#102238', '#03070f'], ['#0e1e2c', '#02060a']],
    hard: ['#8496b2', '#46566f', '#182030'], rune: '#5ae0ff', rail: ['#eef4ff', '#8a9cb8', '#36445e'], rung: '#ffcc33', foe: ['#ffa090', '#d6303c', '#5a0e18'] }
};

function create(canvas) {
  const ctx = canvas.getContext('2d');
  const mk = () => { const c = document.createElement('canvas'); return [c, c.getContext('2d')]; };
  const [bgC, bg] = mk(), [stC, st] = mk();
  let k = 0, grid = new Uint8Array(704), next = new Uint8Array(704), fresh = true, theme = THEMES.jade, clay = false, robot = false, sceneKey = '', fade = 0;
  let parts = [], runs = [], last = 0, lives = null, beat = 0, splashAt = 0, live = false, miss = 0, kind = '';
  const actors = [0o14420, 0o14430, 0o14440].map(a => ({ a, on: false, x: 0, y: 0, fx: 0, fy: 0, tx: 0, ty: 0, t0: 0, dur: 100, dir: 1, code: 0, walk: 0, moved: 0 }));
  const at = (g, r, c) => r < 0 || r >= ROWS || c < 0 || c >= COLS ? HARD : g[r * COLS + c];

  // ---------- кирпичики рисования ----------
  const rr = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
  const grad = (g, x0, y0, x1, y1, ...cs) => { const q = g.createLinearGradient(x0, y0, x1, y1); cs.forEach((c, i) => q.addColorStop(i / (cs.length - 1), c)); return q; };
  const ell = (g, x, y, a, b, f) => { g.beginPath(); g.ellipse(x, y, a, b, 0, 0, TAU); g.fillStyle = f; g.fill(); };
  const line = (g, w, color, ...p) => { g.lineWidth = w; g.strokeStyle = color; g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
  const glows = {};
  function glow(g, x, y, r, color, a = 1) {
    let s = glows[color];
    if (!s) {
      const [c, q] = mk(); c.width = c.height = 128;
      const f = q.createRadialGradient(64, 64, 0, 64, 64, 64);
      f.addColorStop(0, `rgba(${color},1)`); f.addColorStop(0.25, `rgba(${color},.5)`); f.addColorStop(0.6, `rgba(${color},.12)`); f.addColorStop(1, `rgba(${color},0)`);
      q.fillStyle = f; q.fillRect(0, 0, 128, 128); s = glows[color] = c;
    }
    g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = clamp(a, 0, 1); g.drawImage(s, x - r, y - r, 2 * r, 2 * r); g.restore();
  }

  // ---------- фон пещеры ----------
  function robotBackdrop(seed) {                          // машинный зал: сетка, стойки серверов, дорожки платы
    const g = bg, sky = theme.sky[seed % theme.sky.length];
    g.setTransform(k, 0, 0, k, 0, 0); g.fillStyle = grad(g, 0, 0, 0, VH, sky[0], sky[1]); g.fillRect(0, 0, VW, VH);
    g.strokeStyle = 'rgba(80,200,255,.05)'; g.lineWidth = 1;
    for (let x = 0; x <= VW; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, VH); g.stroke(); }
    for (let y = 0; y <= VH; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(VW, y); g.stroke(); }
    for (let i = 0; i < 10; i++) {
      const x = hash(i, seed) * VW, w = 60 + hash(i, seed + 1) * 70, h = 180 + hash(i, seed + 2) * 280;
      g.fillStyle = 'rgba(30,55,95,.32)'; g.fillRect(x, VH - h, w, h);
      g.fillStyle = 'rgba(120,170,230,.08)'; g.fillRect(x, VH - h, w, 2);
      for (let j = 0; j < h / 14; j++) if (hash(i * 31 + j, seed) > 0.55) { g.fillStyle = hash(j, i + seed) > 0.75 ? 'rgba(255,90,90,.4)' : 'rgba(90,255,180,.32)'; g.fillRect(x + 6 + hash(j, i) * (w - 14), VH - h + 6 + j * 14, 3, 2); }
    }
    g.lineWidth = 2;
    for (let i = 0; i < 26; i++) {
      let x = hash(i, seed + 20) * VW, y = hash(i, seed + 21) * VH;
      g.strokeStyle = 'rgba(90,220,255,.07)'; g.beginPath(); g.moveTo(x, y);
      for (let q = 0; q < 5; q++) { const d = hash(i * 7 + q, seed) * 4 | 0, L = 30 + hash(i, q + seed) * 90; if (d === 0) x += L; else if (d === 1) x -= L; else if (d === 2) y += L; else { x += L * 0.7; y += L * 0.7; } g.lineTo(x, y); }
      g.stroke(); g.fillStyle = 'rgba(90,220,255,.16)'; g.beginPath(); g.arc(x, y, 3, 0, TAU); g.fill();
    }
    for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(160,220,255,${hash(i, seed + 8) * 0.05})`; g.fillRect(hash(i, 1) * VW, hash(i, 2) * VH, 2, 2); }
  }
  function paintBackdrop(seed) {
    if (robot) return robotBackdrop(seed);
    const g = bg, sky = theme.sky[seed % theme.sky.length];
    g.setTransform(k, 0, 0, k, 0, 0); g.fillStyle = grad(g, 0, 0, 0, VH, sky[0], sky[1]); g.fillRect(0, 0, VW, VH);
    for (let l = 0; l < 3; l++) {                        // далёкие своды и сталактиты
      g.fillStyle = `rgba(${clay ? '190,140,200' : '130,220,210'},${0.035 + l * 0.012})`;
      g.beginPath(); g.moveTo(0, 0);
      for (let x = 0; x <= VW; x += 32) g.lineTo(x, 150 + l * 55 + hash(x, seed + l) * 90 * (hash(x, l + 9) > 0.6 ? 2.1 : 0.6));
      g.lineTo(VW, 0); g.fill();
      g.beginPath(); g.moveTo(0, VH);
      for (let x = 0; x <= VW; x += 32) g.lineTo(x, VH - 70 - l * 50 - hash(x, seed + l + 40) * 110 * (hash(x, l + 70) > 0.65 ? 1.9 : 0.6));
      g.lineTo(VW, VH); g.fill();
    }
    if (clay) for (let i = 0; i < 5; i++) {              // окна замка
      const x = 110 + i * 200, y = 210 + hash(i, seed) * 190;
      g.fillStyle = 'rgba(255,190,120,.07)'; g.beginPath(); g.roundRect(x, y, 46, 86, [23, 23, 0, 0]); g.fill();
      line(g, 3, sky[1], x + 23, y, x + 23, y + 86); line(g, 3, sky[1], x, y + 42, x + 46, y + 42);
    }
    g.save(); g.globalCompositeOperation = 'lighter';    // лучи света
    for (let i = 0; i < 4; i++) {
      const x = hash(i, seed + 5) * VW, w = 40 + hash(i, seed + 6) * 80;
      g.fillStyle = grad(g, 0, Y0, 0, 560, clay ? 'rgba(255,200,150,.07)' : 'rgba(150,255,230,.07)', 'rgba(0,0,0,0)');
      g.beginPath(); g.moveTo(x, Y0); g.lineTo(x + w, Y0); g.lineTo(x + w - 90, 560); g.lineTo(x - 170, 560); g.fill();
    }
    g.restore();
    for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(255,255,255,${hash(i, seed + 8) * 0.05})`; g.fillRect(hash(i, 1) * VW, hash(i, 2) * VH, 2, 2); }
  }

  // ---------- клетки ----------
  function stone(g, x, y, n, buried) {
    const [hi, mid, lo] = theme.hard; g.fillStyle = lo; g.fillRect(x - 0.3, y - 0.3, CW + 0.6, CH + 0.6);
    if (robot) {                                         // стальная панель с заклёпками
      g.fillStyle = grad(g, x, y, x + CW * 0.3, y + CH, hi, mid, lo); rr(g, x + 0.8, y + 0.8, CW - 1.6, CH - 1.6, 2.5); g.fill();
      line(g, 1, 'rgba(210,230,255,.28)', x + 2, y + CH - 3, x + 2, y + 2, x + CW - 3, y + 2);
      line(g, 1, 'rgba(0,0,12,.5)', x + CW - 1.5, y + 3, x + CW - 1.5, y + CH - 1.5, x + 3, y + CH - 1.5);
      for (const [a, b] of [[4, 4], [CW - 4, 4], [4, CH - 4], [CW - 4, CH - 4]]) { ell(g, x + a, y + b, 1.3, 1.3, '#1b2433'); ell(g, x + a - 0.3, y + b - 0.3, 0.55, 0.55, 'rgba(255,255,255,.6)'); }
      const v = hash(n, 11);
      if (v < 0.07) { const c = v < 0.025 ? '255,80,80' : v < 0.05 ? '80,255,160' : '90,200,255'; ell(g, x + 16, y + 12, 3, 3, '#141a24'); ell(g, x + 16, y + 12, 1.9, 1.9, `rgb(${c})`); glow(g, x + 16, y + 12, 12, c, 0.45); }
      else if (v < 0.22) for (let i = 0; i < 3; i++) { g.fillStyle = 'rgba(0,0,12,.45)'; rr(g, x + 9, y + 7 + i * 4, 14, 1.8, 0.9); g.fill(); }
      else if (v > 0.86) { g.globalAlpha = 0.55; line(g, 1, theme.rune, x + 6, y + 16, x + 12, y + 16, x + 15, y + 9, x + 25, y + 9); g.globalAlpha = 1; }
    } else if (clay) {                                          // терракотовая кладка
      for (let row = 0; row < 2; row++) for (let i = -1; i < 2; i++) {
        const bx = x + i * 21 + (row ? 0 : 10.5) + 1, by = y + row * 12 + 1, x0 = Math.max(bx, x), x1 = Math.min(bx + 19, x + CW);
        if (x1 <= x0) continue;
        const v = hash(n * 7 + i + row * 3, 3);
        g.fillStyle = grad(g, 0, by, 0, by + 10, v > 0.5 ? hi : '#c9613d', mid); rr(g, x0, by, x1 - x0, 10, 1.8); g.fill();
        g.fillStyle = 'rgba(255,235,200,.28)'; g.fillRect(x0 + 1, by + 0.8, x1 - x0 - 2, 1.1);
        g.fillStyle = 'rgba(40,0,0,.22)'; for (let j = 0; j < 3; j++) g.fillRect(x0 + hash(n, i * 5 + j + row) * (x1 - x0 - 3) + 1, by + 3 + hash(n, j + 30 + row) * 5, 1.4, 1.2);
      }
      g.fillStyle = 'rgba(70,160,80,.3)'; g.fillRect(x, y + 11, CW, 1.6);
    } else {                                             // резной нефрит
      g.fillStyle = grad(g, x, y, x + CW * 0.4, y + CH, hi, mid, lo); rr(g, x + 0.9, y + 0.9, CW - 1.8, CH - 1.8, 6); g.fill();
      g.strokeStyle = 'rgba(200,255,225,.38)'; g.lineWidth = 1.1; g.beginPath(); g.moveTo(x + 3, y + 15); g.lineTo(x + 3, y + 6); g.quadraticCurveTo(x + 3, y + 3, x + 7, y + 3); g.lineTo(x + CW - 7, y + 3); g.stroke();
      g.fillStyle = grad(g, 0, y + 5, 0, y + 19, mid, '#2c9672'); g.beginPath(); g.ellipse(x + 16, y + 12, 9.5, 6.8, 0, 0, TAU); g.fill();
      g.strokeStyle = 'rgba(0,25,20,.45)'; g.lineWidth = 1.3; g.stroke();
      const v = hash(n, 11);
      if (v < 0.16) {                                    // светящаяся руна
        g.strokeStyle = theme.rune; g.lineWidth = 1.3; g.globalAlpha = 0.75; g.beginPath();
        if (v < 0.05) { g.moveTo(x + 12, y + 15); g.lineTo(x + 16, y + 8); g.lineTo(x + 20, y + 15); } else if (v < 0.1) { for (const q of [-4, 0, 4]) { g.moveTo(x + 16 + q + 1.2, y + 12); g.arc(x + 16 + q, y + 12, 1.2, 0, TAU); } } else { g.moveTo(x + 16, y + 8); g.lineTo(x + 16, y + 16); g.moveTo(x + 12, y + 11); g.lineTo(x + 20, y + 11); }
        g.stroke(); g.globalAlpha = 1; glow(g, x + 16, y + 12, 13, '120,255,190', 0.25);
      } else if (v > 0.75) line(g, 0.9, 'rgba(0,25,20,.5)', x + 8 + v * 8, y + 2, x + 12 + v * 4, y + 9, x + 9 + v * 6, y + 14);
    }
    if (buried) { g.fillStyle = 'rgba(2,10,14,.42)'; g.fillRect(x - 0.3, y - 0.3, CW + 0.6, CH + 0.6); }
  }
  function robotBrick(g, x, y, n) {                      // плата с микросхемами - её можно прожечь
    g.fillStyle = '#04150f'; g.fillRect(x - 0.3, y - 0.3, CW + 0.6, CH + 0.6);
    for (let row = 0; row < 2; row++) for (let i = -1; i < 2; i++) {
      const bx = x + i * 16 + (row ? 8 : 0) + 0.8, by = y + row * 12 + 0.8, x0 = Math.max(bx, x), x1 = Math.min(bx + 14.4, x + CW), w = x1 - x0;
      if (w <= 0) continue;
      const v = hash(n * 13 + i, row + 50);
      g.fillStyle = grad(g, 0, by, 0, by + 10.4, v < 0.5 ? '#22a070' : '#1a8e80', '#0a4636'); rr(g, x0, by, w, 10.4, 1.5); g.fill();
      g.strokeStyle = 'rgba(170,255,215,.55)'; g.lineWidth = 0.8; g.beginPath(); g.moveTo(x0 + 1.5, by + 3 + v * 4); g.lineTo(x0 + w * 0.5, by + 3 + v * 4); g.lineTo(x0 + w * 0.5 + 2, by + 8); g.stroke();
      if (w > 9 && v > 0.4) {
        const cx = x0 + w / 2; g.fillStyle = '#10151c'; rr(g, cx - 3, by + 2.5, 6, 5, 0.8); g.fill();
        g.fillStyle = 'rgba(255,220,120,.85)'; for (let j = 0; j < 3; j++) { g.fillRect(cx - 3.8, by + 3 + j * 1.6, 0.8, 0.7); g.fillRect(cx + 3, by + 3 + j * 1.6, 0.8, 0.7); }
      }
      g.fillStyle = 'rgba(220,255,240,.3)'; g.fillRect(x0 + 1, by + 0.6, Math.max(0, w - 2), 0.8);
    }
  }
  function brick(g, x, y, n) {                           // мшистый кирпич, его можно прожечь
    if (robot) return robotBrick(g, x, y, n);
    g.fillStyle = '#1a3314'; g.fillRect(x - 0.3, y - 0.3, CW + 0.6, CH + 0.6);
    for (let row = 0; row < 3; row++) for (let i = -1; i < 3; i++) {
      const bx = x + i * 16 + (row & 1 ? 8 : 0) + 0.8, by = y + row * 8 + 0.8, x0 = Math.max(bx, x), x1 = Math.min(bx + 14.4, x + CW);
      if (x1 <= x0) continue;
      const v = hash(n * 13 + i, row + 50), c = v < 0.3 ? ['#a5d94e', '#5d9a2c'] : v < 0.6 ? ['#8bc845', '#4a8527'] : v < 0.85 ? ['#bddb5c', '#74a034'] : ['#d6bd62', '#94752e'];
      g.fillStyle = grad(g, 0, by, 0, by + 6.5, ...c); rr(g, x0, by, x1 - x0, 6.5, 1.5); g.fill();
      g.fillStyle = 'rgba(255,255,220,.35)'; g.fillRect(x0 + 1, by + 0.6, Math.max(0, x1 - x0 - 2), 0.9);
      if (v > 0.6) { g.fillStyle = 'rgba(20,50,10,.4)'; g.fillRect(x0 + (x1 - x0) * v * 0.7, by + 2.4, 2, 1.6); }
    }
  }
  const EATEN = { 17: [0.36, 1], 18: [0.62, 1], 19: [0, 0.7], 20: [0, 0.4] }, GROW = { 21: 0.3, 22: 0.55, 23: 0.82 };
  function damaged(g, x, y, n, t) {
    g.save(); g.beginPath();
    if (EATEN[t]) {
      const [a, b] = EATEN[t], edge = (s, c) => { for (let i = 0; i <= 6; i++) { const q = s > 0 ? i : 6 - i; g.lineTo(x + c * CW + (hash(n, q + t) - 0.5) * 8, y + q * 4); } };
      if (a > 0) { edge(1, a); g.lineTo(x + CW, y + CH); g.lineTo(x + CW, y); } else { g.moveTo(x, y); edge(1, b); g.lineTo(x, y + CH); }
      g.closePath(); g.save(); g.clip(); brick(g, x, y, n); g.restore();
      g.strokeStyle = '#ffb040'; g.lineWidth = 1.6; g.globalAlpha = 0.8; g.beginPath(); edge(1, a > 0 ? a : b); g.stroke();
    } else {                                             // зарастает снизу и сверху
      const h = GROW[t] * CH / 2; g.rect(x, y, CW, h); g.rect(x, y + CH - h, CW, h); g.clip(); brick(g, x, y, n);
    }
    g.restore();
  }
  function ladder(g, x, y, r, c, map) {
    const [hi, mid, lo] = theme.rail;
    g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(x + 7.5, y, 3, CH); g.fillRect(x + 23.5, y, 3, CH);
    for (let i = 0; i < 3; i++) {
      const yy = y + 2.5 + i * 8;
      g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(x + 5, yy + 3, 23, 1.6);
      g.fillStyle = grad(g, 0, yy, 0, yy + 3.2, theme.rung, mid); rr(g, x + 4, yy, 24, 3.2, 1.6); g.fill();
    }
    for (const rx of [5.5, 21.8]) {
      g.fillStyle = grad(g, x + rx, 0, x + rx + 4.6, 0, lo, hi, mid, lo); g.fillRect(x + rx, y - 0.3, 4.6, CH + 0.6);
      g.fillStyle = 'rgba(255,240,200,.65)'; for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(x + rx + 2.3, y + 4.1 + i * 8, 0.9, 0, TAU); g.fill(); }
    }
    const up = at(map, r - 1, c);
    if (up !== 8 && up !== 1 && !solid(up)) for (const rx of [7.8, 24.1]) ell(g, x + rx, y, 3.2, 2.6, hi);
  }
  function bridge(g, x, y, r, c, map) {
    const L = at(map, r, c - 1) === 7, R = at(map, r, c + 1) === 7, wood = clay ? ['#f08a5a', '#8c3424'] : ['#f0a05c', '#8a3f22'];
    if (robot) {                                         // решётчатый мостик
      g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(x, y + 7, CW, 2);
      g.fillStyle = grad(g, 0, y + 1, 0, y + 7, '#c4d2e8', '#4a5a78'); g.fillRect(x - 0.3, y + 1, CW + 0.6, 5.5);
      g.fillStyle = 'rgba(8,16,32,.75)'; for (let i = 0; i < 6; i++) g.fillRect(x + 1.5 + i * 5.2, y + 2.4, 3, 3);
      g.fillStyle = 'rgba(255,255,255,.45)'; g.fillRect(x, y + 1.2, CW, 0.8);
      if (!L) { g.fillStyle = '#ffcc33'; g.fillRect(x, y + 1, 2, 5.5); } if (!R) { g.fillStyle = '#ffcc33'; g.fillRect(x + CW - 2, y + 1, 2, 5.5); }
      return;
    }
    for (let i = 0; i < 4; i++) {
      const px = x + i * 8 + 0.6, dy = hash(c * 4 + i, r) * 0.9;
      g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(px, y + 6 + dy, 6.8, 2);
      g.fillStyle = grad(g, 0, y + 1, 0, y + 7, ...wood); rr(g, px, y + 1 + dy, 6.8, 5, 1.2); g.fill();
      g.fillStyle = 'rgba(255,240,200,.4)'; g.fillRect(px + 0.8, y + 1.5 + dy, 5.2, 0.8);
    }
    g.strokeStyle = '#e0c48a'; g.lineWidth = 1.3; g.beginPath(); g.moveTo(x, y + 8); g.quadraticCurveTo(x + 16, y + 12.5, x + CW, y + 8); g.stroke();
    for (const q of [8, 16, 24]) line(g, 0.8, '#c8a870', x + q, y + 6, x + q, y + 10);
    if (!L) line(g, 1.5, '#e0c48a', x, y + 8, x - 2, y + 2); if (!R) line(g, 1.5, '#e0c48a', x + CW, y + 8, x + CW + 2, y + 2);
  }
  function treasure(g, x, y) {                           // клад, ключ и жизнь выглядят одинаково
    ell(g, x + 16, y + 23, 13, 2.2, 'rgba(0,0,0,.45)');
    if (robot) {                                         // светящийся процессор
      g.fillStyle = '#c8d0dc'; for (let i = 0; i < 4; i++) { g.fillRect(x + 9.6 + i * 3.8, y + 6.8, 1.6, 3); g.fillRect(x + 9.6 + i * 3.8, y + 20.4, 1.6, 2.6); }
      for (let i = 0; i < 3; i++) { g.fillRect(x + 5.5, y + 11.4 + i * 3.4, 3.2, 1.6); g.fillRect(x + 23.3, y + 11.4 + i * 3.4, 3.2, 1.6); }
      g.fillStyle = grad(g, x + 8, y + 9, x + 24, y + 21, '#465468', '#151b26'); rr(g, x + 8.5, y + 9.4, 15, 11.4, 1.8); g.fill();
      g.fillStyle = grad(g, 0, y + 11.6, 0, y + 18.6, '#fff6b0', '#ffb020'); rr(g, x + 12, y + 11.8, 8, 6.8, 1); g.fill();
      line(g, 0.7, 'rgba(120,60,0,.6)', x + 13.5, y + 15.2, x + 18.5, y + 15.2); line(g, 0.7, 'rgba(120,60,0,.6)', x + 16, y + 12.6, x + 16, y + 17.8);
      g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(x + 9.6, y + 10.2, 12.8, 0.8);
    } else if (clay) {                                          // эмалевый горшок с крышкой
      g.fillStyle = grad(g, x + 6, 0, x + 26, 0, '#5a2a9a', '#c08cff', '#7a44c8', '#371468'); g.beginPath(); g.moveTo(x + 7, y + 13); g.bezierCurveTo(x + 4, y + 20, x + 9, y + 23, x + 11, y + 23); g.lineTo(x + 21, y + 23); g.bezierCurveTo(x + 23, y + 23, x + 28, y + 20, x + 25, y + 13); g.fill();
      for (let i = 0; i < 4; i++) { g.fillStyle = i & 1 ? '#ff6a5a' : '#ffd860'; g.beginPath(); g.moveTo(x + 9 + i * 4.2, y + 17); g.lineTo(x + 11 + i * 4.2, y + 14.8); g.lineTo(x + 13 + i * 4.2, y + 17); g.lineTo(x + 11 + i * 4.2, y + 19.2); g.fill(); }
      g.fillStyle = grad(g, 0, y + 6, 0, y + 13, '#9cf08a', '#2c8a48'); g.beginPath(); g.moveTo(x + 4, y + 13); g.quadraticCurveTo(x + 16, y + 1, x + 28, y + 13); g.closePath(); g.fill();
      ell(g, x + 16, y + 6, 3, 2.6, '#ff5a44'); ell(g, x + 15, y + 5.2, 1, 0.8, '#ffd0c0');
    } else {
      g.fillStyle = grad(g, 0, y + 14, 0, y + 23, '#e0432e', '#8a1a1a'); rr(g, x + 5, y + 14, 22, 9, 1.5); g.fill();
      g.fillStyle = grad(g, 0, y + 7, 0, y + 14, '#ff7a50', '#b82a20'); g.beginPath(); g.moveTo(x + 5, y + 14); g.quadraticCurveTo(x + 5, y + 7, x + 11, y + 7); g.lineTo(x + 21, y + 7); g.quadraticCurveTo(x + 27, y + 7, x + 27, y + 14); g.fill();
      g.fillStyle = grad(g, 0, y + 7, 0, y + 23, '#fff0a0', '#f0b030', '#a86a14');
      g.fillRect(x + 4.6, y + 13, 22.8, 2); for (const q of [7.5, 22]) g.fillRect(x + q, y + 7.4, 2.4, 15.6); g.fillRect(x + 4.6, y + 21.4, 22.8, 1.6);
      rr(g, x + 13.6, y + 12, 4.8, 5.4, 1.2); g.fill(); ell(g, x + 16, y + 14.4, 1, 1.2, '#4a2408');
      g.fillStyle = 'rgba(255,255,255,.45)'; g.fillRect(x + 11, y + 8.4, 9, 1);
    }
  }
  function door(g, x, y, open) {
    if (robot) {                                         // силовое поле между двумя стойками
      const c = open ? ['#ffb0a0', '#c02040'] : ['#d8f6ff', '#3aa0ff'];
      g.fillStyle = grad(g, x, 0, x + 5, 0, '#6a7a96', '#2a3446'); g.fillRect(x + 1, y - 0.3, 4, CH + 0.6); g.fillStyle = grad(g, x + 27, 0, x + 31, 0, '#6a7a96', '#2a3446'); g.fillRect(x + 27, y - 0.3, 4, CH + 0.6);
      g.globalAlpha = open ? 0.3 : 0.78; g.fillStyle = grad(g, x + 5, 0, x + 27, 0, c[1], c[0], c[1]); g.fillRect(x + 5, y, 22, CH); g.globalAlpha = 1;
      if (!open) for (let i = 0; i < 4; i++) line(g, 0.8, 'rgba(255,255,255,.75)', x + 6, y + 3 + i * 6, x + 26, y + 3 + i * 6);
      for (const q of [3, 29]) ell(g, x + q, y + 4, 1.1, 1.1, open ? '#ff5040' : '#5ae0ff');
    } else if (clay) {
      g.fillStyle = grad(g, 0, y, 0, y + CH, '#ff8a5c', '#8a2c1e'); g.beginPath(); g.roundRect(x + 2, y + 0.5, 28, 23.5, [12, 12, 0, 0]); g.fill();
      g.fillStyle = open ? '#16060a' : grad(g, x + 6, 0, x + 26, 0, '#2448c8', '#5f9cff', '#2448c8'); g.beginPath(); g.roundRect(x + 5.5, y + 4, 21, 20, [9, 9, 0, 0]); g.fill();
      if (!open) { for (const q of [12, 19]) line(g, 0.9, 'rgba(0,10,60,.5)', x + q, y + 5, x + q, y + 24); line(g, 1.6, '#c8d8ff', x + 6, y + 10, x + 26, y + 10); line(g, 1.6, '#c8d8ff', x + 6, y + 20, x + 26, y + 20); }
      ell(g, x + 18, y + 14, 2.6, 2.6, open ? '#ff5040' : '#ffd860'); g.fillStyle = '#200'; g.fillRect(x + 17.4, y + 13.6, 1.2, 3);
    } else {
      for (let i = 0; i < 3; i++) {                      // сапфировая решётка у левого края
        const yy = y + i * 8; g.fillStyle = open ? grad(g, x, yy, x + 14, yy + 8, '#ff9a80', '#c02040') : grad(g, x, yy, x + 14, yy + 8, '#d8f0ff', '#5aa0ff', '#1c3cc0');
        g.beginPath(); g.moveTo(x + 1, yy + 4); g.lineTo(x + 5, yy); g.lineTo(x + 12, yy); g.lineTo(x + 12, yy + 8); g.lineTo(x + 5, yy + 8); g.closePath(); g.fill();
        line(g, 0.9, 'rgba(255,255,255,.7)', x + 5, yy + 1, x + 5, yy + 7);
      }
    }
  }
  function portal(g, x, y, label, color) {
    g.fillStyle = grad(g, 0, y, 0, y + CH, '#ff9468', '#8a2c22'); g.beginPath(); g.roundRect(x + 2, y + 0.5, 28, 23.5, color === '#8cc4ff' ? 3 : [12, 12, 0, 0]); g.fill();
    g.fillStyle = '#120818'; g.beginPath(); g.roundRect(x + 5, y + 3, 22, 21, color === '#8cc4ff' ? 2 : [9, 9, 0, 0]); g.fill();
    glow(g, x + 16, y + 14, 17, color === '#8cc4ff' ? '80,150,255' : '255,90,60', 0.5);
    g.fillStyle = color; g.font = '800 15px "Avenir Next","Trebuchet MS",system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, x + 16, y + 14.5);
  }
  function overgrow(g, x, y, r, c, map, t) {             // мох сверху, лианы снизу, тени
    const n = r * 32 + c, up = at(map, r - 1, c), dn = at(map, r + 1, c);
    if (robot) {                                         // светлая кромка, полосы опасности, лампы, свисающие кабели
      if (r > 0 && !solid(up) && !wet(up)) {
        g.fillStyle = isBrick(t) ? 'rgba(150,255,210,.55)' : 'rgba(205,228,255,.6)'; g.fillRect(x - 0.3, y - 0.6, CW + 0.6, 1.6);
        const f = hash(n, 99);
        if (f < 0.07 && up === 0 && !isBrick(t)) for (let i = 0; i < 5; i++) { g.fillStyle = i & 1 ? '#1a1a1a' : '#ffcc33'; g.beginPath(); g.moveTo(x + i * 7, y + 1); g.lineTo(x + i * 7 + 4, y + 1); g.lineTo(x + i * 7 + 1.5, y + 3.6); g.lineTo(x + i * 7 - 2.5, y + 3.6); g.fill(); }
        else if (f > 0.95 && up === 0) { g.fillStyle = '#2a3446'; g.fillRect(x + 21, y - 2, 6, 2); ell(g, x + 24, y - 3, 2.2, 1.6, '#ff4a4a'); glow(g, x + 24, y - 3, 12, '255,70,70', 0.5); }
      }
      if (r < ROWS - 1 && !solid(dn) && !wet(dn)) {
        g.fillStyle = grad(g, 0, y + CH, 0, y + CH + 9, 'rgba(0,0,0,.45)', 'rgba(0,0,0,0)'); g.fillRect(x, y + CH, CW, 9);
        const v = hash(n, 120);
        if (v < 0.15 && dn === 0) { const a = x + 3 + hash(n, 121) * 8, b = a + 10 + hash(n, 122) * 12; g.strokeStyle = v < 0.07 ? '#ff7a3a' : '#3a8aff'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(a, y + CH); g.quadraticCurveTo((a + b) / 2, y + CH + 8 + hash(n, 123) * 9, b, y + CH); g.stroke(); }
      }
      return;
    }
    if (r > 0 && !solid(up) && !wet(up)) {
      const soft = isBrick(t) ? ['#d8f070', '#7cc040'] : clay ? ['#9ee07c', '#3c9048'] : ['#9cf5b0', '#2ea870'];
      g.fillStyle = grad(g, 0, y - 1.5, 0, y + 5, ...soft); g.beginPath(); g.moveTo(x - 0.3, y + 2.6);
      g.lineTo(x - 0.3, y - 0.6); g.lineTo(x + CW + 0.3, y - 0.6); g.lineTo(x + CW + 0.3, y + 2.6);
      for (let i = 7; i >= 0; i--) g.quadraticCurveTo(x + i * 4 + 3, y + 3 + hash(n, i + 80) * 4.5, x + i * 4, y + 2.4); g.fill();
      for (let i = 0; i < 4; i++) { const q = hash(n, i + 90); if (q > 0.45) line(g, 0.9, soft[0], x + i * 8 + q * 5, y, x + i * 8 + q * 5 + (q - 0.7) * 6, y - 1.5 - q * 2.5); }
      const f = hash(n, 99);
      if (f < 0.1 && up === 0) { ell(g, x + 6 + f * 190, y - 3, 1.7, 1.7, f < 0.05 ? '#ff9ad0' : '#ffe27a'); ell(g, x + 6 + f * 190, y - 3, 0.7, 0.7, '#fff'); }
      else if (f > 0.95 && up === 0) { const mx = x + 24; g.fillStyle = '#e8e0ff'; g.fillRect(mx - 0.8, y - 4, 1.6, 4); ell(g, mx, y - 4.4, 3.4, 2, clay ? '#ff9a5c' : '#6ae8ff'); glow(g, mx, y - 4, 13, clay ? '255,150,80' : '90,230,255', 0.45); }
    }
    if (r < ROWS - 1 && !solid(dn) && !wet(dn)) {
      g.fillStyle = grad(g, 0, y + CH, 0, y + CH + 9, 'rgba(0,0,0,.42)', 'rgba(0,0,0,0)'); g.fillRect(x, y + CH, CW, 9);
      const v = hash(n, 120);
      if (v < 0.2 && dn === 0) for (let i = 0; i < 2; i++) {
        const vx = x + 6 + hash(n, i + 121) * 20, len = 7 + hash(n, i + 123) * 12;
        g.strokeStyle = clay ? '#3f8a4a' : '#3aa56a'; g.lineWidth = 1.1; g.beginPath(); g.moveTo(vx, y + CH); g.quadraticCurveTo(vx + 4, y + CH + len / 2, vx, y + CH + len); g.stroke();
        for (let j = 4; j < len; j += 4) ell(g, vx + (j & 4 ? 2.6 : -0.6), y + CH + j, 1.7, 1.1, '#6cd080');
      }
    }
  }
  function paintCell(map, r, c) {
    const g = st, t = at(map, r, c), x = c * CW, y = Y0 + r * CH, n = r * 32 + c;
    if (t === HARD) { let b = true; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if (!solid(at(map, r + i, c + j))) b = false; stone(g, x, y, n, b); }
    else if (t === BRICK) brick(g, x, y, n); else if (t >= 17 && t <= 23) damaged(g, x, y, n, t);
    else if (t === 8 || (t === 1 && !clay)) ladder(g, x, y, r, c, map);
    else if (t === 1) portal(g, x, y, globalThis.I18n?.lang === 'en' ? 'E' : 'В', '#8cc4ff');   // выход
    else if (t === 2 && clay) portal(g, x, y, '1', '#ffb090'); else if (t === 3 && clay) portal(g, x, y, '2', '#ffb090');
    else if (t === 7) bridge(g, x, y, r, c, map); else if (chest(t)) treasure(g, x, y);
    else if (t === 9 || t === 10) door(g, x, y, false); else if (t === 15) door(g, x, y, true);
  }
  function paintRegion(map, r0, c0, r1, c1) {
    st.save(); st.setTransform(k, 0, 0, k, 0, 0); st.beginPath(); st.rect(c0 * CW, Y0 + r0 * CH, (c1 - c0 + 1) * CW, (r1 - r0 + 1) * CH); st.clip();
    st.drawImage(bgC, 0, 0, VW, VH);
    const A = Math.max(0, r0 - 1), B = Math.min(ROWS - 1, r1 + 1), C = Math.max(0, c0 - 1), D = Math.min(COLS - 1, c1 + 1);
    const over = t => solid(t) && !(t >= 17);
    for (let r = A; r <= B; r++) for (let c = C; c <= D; c++) if (over(at(map, r, c))) { paintCell(map, r, c); }
    for (let r = A; r <= B; r++) for (let c = C; c <= D; c++) { const t = at(map, r, c); if (over(t)) overgrow(st, c * CW, Y0 + r * CH, r, c, map, t); }
    for (let r = A; r <= B; r++) for (let c = C; c <= D; c++) if (!over(at(map, r, c))) paintCell(map, r, c);
    st.restore();
  }

  // ---------- частицы ----------
  function burst(x, y, n, colors, o = {}) {
    for (let i = 0; i < n && parts.length < 500; i++) {
      const a = o.up ? -Math.PI / 2 + (Math.random() - 0.5) * 1.6 : Math.random() * TAU, v = (o.v || 70) * (0.3 + Math.random());
      parts.push({ x: x + (Math.random() - 0.5) * (o.w || 8), y: y + (Math.random() - 0.5) * 8, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: o.g ?? 130, life: 0, max: (o.life || 0.8) * (0.6 + Math.random() * 0.8), s: (o.s || 2) * (0.6 + Math.random()), c: colors[Math.random() * colors.length | 0], shape: o.shape });
    }
  }
  function changed(i, a, b) {                            // клетка изменилась: показать, что случилось
    const x = (i % 32) * CW + 16, y = Y0 + (i >> 5) * CH + 12;
    if (chest(a)) { burst(x, y, 34, ['#fff2a0', '#ffc83c', '#ff9a3c', '#ffffff'], { up: true, v: 110, s: 2.2 }); if (a === 5) burst(x, y, 7, ['#ff5a78'], { up: true, v: 55, g: -20, life: 1.5, s: 4, shape: 'heart' }); }
    else if (a === 10 && b !== 10) burst(x, y, 40, ['#d8f0ff', '#5aa0ff', '#2c5cff'], { v: 100, s: 2.6 });
    else if (b === 15) burst(x, y, 30, ['#ff5040', '#ffb080'], { v: 90 });
    else if (isBrick(a) && (b === 0 || (b >= 17 && b <= 20))) burst(x, y, 12, robot ? ['#70ffc0', '#22a070', '#ffd060', '#ffffff'] : ['#a5d94e', '#5d9a2c', '#ffc050', '#ffe9a0'], { v: 75, s: 2 });
    else if (b >= 21 && b <= 23) burst(x, y, 6, ['#a0ff90'], { v: 22, g: -25, s: 1.6 });
  }
  function drawParts(g, dt) {
    parts = parts.filter(p => (p.life += dt) < p.max);
    for (const p of parts) {
      p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; g.globalAlpha = 1 - (p.life / p.max) ** 2; g.fillStyle = p.c;
      if (p.shape === 'heart') heart(g, p.x, p.y, p.s); else { g.beginPath(); g.arc(p.x, p.y, p.s * (1 - p.life / p.max * 0.5), 0, TAU); g.fill(); }
    }
    g.globalAlpha = 1;
  }
  function heart(g, x, y, s) { g.beginPath(); g.moveTo(x, y + s); g.bezierCurveTo(x - s * 2, y - s * 0.3, x - s, y - s * 1.5, x, y - s * 0.5); g.bezierCurveTo(x + s, y - s * 1.5, x + s * 2, y - s * 0.3, x, y + s); g.fill(); }

  // ---------- вода ----------
  function findRuns(map) {
    runs = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const t = at(map, r, c); if (!wet(t)) continue;
      let e = c; while (e + 1 < COLS && at(map, r, e + 1) === t) e++;
      let d = 0; while (r - d - 1 >= 0 && wet(at(map, r - d - 1, c))) d++;
      runs.push({ r, c, e, top: t === WATER, d }); c = e;
    }
  }
  function water(g, t) {
    const s = t / 1000;
    for (const q of runs) {
      const x0 = q.c * CW, x1 = (q.e + 1) * CW, y = Y0 + q.r * CH, deep = Math.min(q.d, 5);
      const wave = x => y + 6 + Math.sin(x * 0.05 + s * 2.1) * 1.5 + Math.sin(x * 0.021 - s * 1.4) * 1.3;
      g.fillStyle = grad(g, 0, y, 0, y + CH, `rgba(${52 - deep * 6},${150 - deep * 18},${235 - deep * 12},.86)`, `rgba(${40 - deep * 6},${125 - deep * 18},${222 - deep * 14},.92)`);
      g.beginPath(); g.moveTo(x0, y + CH + 0.3);
      if (q.top) for (let x = x0; x <= x1; x += 8) g.lineTo(x, wave(x)); else { g.lineTo(x0, y - 0.3); g.lineTo(x1, y - 0.3); }
      g.lineTo(x1, y + CH + 0.3); g.fill();
      g.strokeStyle = `rgba(190,240,255,${0.2 - deep * 0.025})`; g.lineWidth = 1;      // блики
      for (let i = 0; i < (x1 - x0) / 32; i++) { const bx = x0 + i * 32 + 6 + Math.sin(s * 0.9 + i * 2.3 + q.r) * 6, by = y + 13 + Math.sin(s * 1.2 + i * 1.7 + q.r * 2) * 4; g.beginPath(); g.moveTo(bx, by); g.quadraticCurveTo(bx + 7, by - 2.5, bx + 14, by); g.stroke(); }
      if (q.top) { g.strokeStyle = 'rgba(225,250,255,.9)'; g.lineWidth = 1.7; g.beginPath(); for (let x = x0; x <= x1; x += 8) x === x0 ? g.moveTo(x, wave(x)) : g.lineTo(x, wave(x)); g.stroke(); }
      const len = x1 - x0;                                // рыбки в длинных водоёмах
      if (!robot && len >= 128 && (q.top || hash(q.r, q.c) > 0.45)) {
        const u = (s * (14 + hash(q.r, 4) * 14) + hash(q.r, q.c) * 900) % (2 * (len - 24)), back = u > len - 24, fx = x0 + 12 + (back ? 2 * (len - 24) - u : u), fy = y + 16 + Math.sin(s * 2 + q.r) * 2.5, d = back ? -1 : 1, col = hash(q.c, q.r) > 0.5 ? '#ffb347' : '#ff7d9c';
        ell(g, fx, fy, 4.6, 2.5, col); g.beginPath(); g.moveTo(fx - d * 3.5, fy); g.lineTo(fx - d * 8, fy - 2.6 + Math.sin(s * 12)); g.lineTo(fx - d * 8, fy + 2.6 + Math.sin(s * 12)); g.fill(); ell(g, fx + d * 2.5, fy - 0.6, 0.8, 0.8, '#102');
      }
      if (deep > 0 && Math.random() < 0.004) parts.push({ x: x0 + Math.random() * len, y: y + 18, vx: 0, vy: -14, g: -4, life: 0, max: 1.4, s: 1.4, c: 'rgba(200,240,255,.7)' });
    }
  }

  // ---------- герой и человечки ----------
  const SC = 1.3;   // персонажи чуть крупнее клетки, как у современных игр
  function outline(g) { g.shadowColor = 'rgba(0,0,0,.75)'; g.shadowBlur = 3 * k; }
  function limb(g, w, color, x0, y0, x1, y1, x2, y2) { g.lineCap = 'round'; g.lineJoin = 'round'; line(g, w, color, x0, y0, x1, y1, x2, y2); g.lineCap = 'butt'; }
  function pose(m, map, t) {
    const c = clamp(Math.floor(m.x / CW), 0, 31), r = clamp(Math.floor((m.y - Y0) / CH - 0.2), 0, 21), here = at(map, r, c);
    const moving = t - m.moved < 260;
    return { climb: here === 8 && (m.code === 4 || m.code === 6 || m.code === 8 || !solid(at(map, r + 1, c))), fall: (m.code === 8 || m.code === 6) && moving && here !== 8, moving };
  }
  function android(g, m, p, t, fire, bob) {               // герой-андроид: белый корпус, визор, антенна
    const s = Math.sin(m.walk), W = '#f2f6fc', G = '#a8b4c8', D = '#46526a', O = '#ff8a2a', C = '#5ae0ff';
    if (!p.climb && !p.fall) ell(g, m.x, m.y - 0.4, 10, 2, 'rgba(0,0,0,.4)');
    g.save(); g.translate(m.x, m.y - 0.5 - bob); g.scale(SC, SC); outline(g);
    const lamp = t % 1200 < 600 ? O : '#ffd8b0';
    if (p.climb) {                                       // со спины
      const q = s * 2.6;
      limb(g, 3, D, -2.5, -7, -3.5, -4 - q, -3, -1 - q); limb(g, 3, D, 2.5, -7, 3.5, -4 + q, 3, -1 + q);
      limb(g, 2.6, G, -4, -12, -7, -14 + q, -6.5, -18 + q); limb(g, 2.6, G, 4, -12, 7, -14 - q, 6.5, -18 - q);
      ell(g, -6.5, -18.5 + q, 1.7, 1.7, D); ell(g, 6.5, -18.5 - q, 1.7, 1.7, D);
      g.fillStyle = grad(g, 0, -14, 0, -5, W, G); rr(g, -5, -14.5, 10, 9.5, 2.5); g.fill();
      g.fillStyle = D; rr(g, -3.4, -13, 6.8, 6, 1.2); g.fill(); ell(g, 0, -10, 1.2, 1.2, O);
      g.fillStyle = grad(g, 0, -24, 0, -15, W, G); rr(g, -5.6, -24, 11.2, 9, 3.2); g.fill();
      line(g, 1, D, 0, -24, 0, -28); ell(g, 0, -28.5, 1.5, 1.5, lamp);
      g.restore(); return;
    }
    g.scale(m.dir, 1);
    const legs = p.moving && !p.fall ? s * 4.4 : 0;
    limb(g, 3.2, D, -1.5, -7, -1.5 - legs * 0.6, -4, (p.fall ? -4 : -1.8) - legs, -1.6); g.fillStyle = D; rr(g, (p.fall ? -6 : -3.8) - legs, -2.6, 5, 2.6, 1); g.fill();
    if (!fire && !p.fall) limb(g, 2.6, D, -1, -12, -2 + legs * 0.5, -9, -2.6 + legs * 0.8, -7.4);
    g.fillStyle = grad(g, -4, -14, 4, -5, W, G); rr(g, -4.6, -14.5, 9.2, 9.5, 2.6); g.fill();
    g.fillStyle = D; rr(g, -3, -12.6, 6, 3.6, 1); g.fill(); ell(g, 1.3, -10.8, 1.1, 1.1, O); ell(g, -1.3, -10.8, 0.8, 0.8, C);
    g.fillStyle = O; g.fillRect(-4.6, -7.6, 9.2, 1.5); rr(g, -4.9, -14.6, 3.4, 2.6, 1); g.fill();
    limb(g, 3.2, G, 1.5, -7, 1.5 + legs * 0.6 + 0.8, -4, (p.fall ? 4 : 1.8) + legs, -1.6); g.fillStyle = D; rr(g, (p.fall ? 2.2 : 0) + legs, -2.6, 5.2, 2.6, 1); g.fill();
    g.fillStyle = D; g.fillRect(-1.2, -16, 2.4, 2);
    g.fillStyle = grad(g, 0, -25, 0, -16, W, G); rr(g, -5.2, -24.5, 11, 9, 3.2); g.fill();
    g.fillStyle = '#0d1420'; rr(g, -1, -22.6, 6.6, 4.6, 2); g.fill();             // визор
    if (t % 3400 < 110) line(g, 0.8, C, 0.8, -20.3, 4.8, -20.3); else { ell(g, 1.7, -20.3, 1, 1.3, C); ell(g, 4.1, -20.3, 0.9, 1.2, C); ell(g, 1.9, -20.8, 0.35, 0.4, '#fff'); }
    ell(g, -5.3, -20, 1.4, 2.1, D);
    line(g, 1, D, -1.6, -24.5, -2.6, -28.2); ell(g, -2.7, -28.8, 1.5, 1.5, lamp);
    if (fire) { limb(g, 2.8, G, 0, -12, 4, -11, 7.5, -11.2); g.fillStyle = D; rr(g, 6.5, -13, 6.5, 3, 1); g.fill(); ell(g, 13, -11.5, 1.5, 1.5, C); }
    else if (p.fall) { limb(g, 2.8, G, -1, -12, -5, -16, -6, -20); limb(g, 2.8, G, 1, -12, 6, -15, 7.5, -19); }
    else limb(g, 2.8, G, 0, -12, 1 - legs * 0.5, -9, 2.6 - legs * 0.8, -7.4);
    g.restore();
  }
  function drone(g, m, p, t, target, n) {                // человечек-дрон: красный корпус, один глаз, клешни
    const s = Math.sin(m.walk), [hi, mid, lo] = theme.foe, sq = p.moving ? Math.abs(s) * 1.2 : Math.sin(t / 300 + n) * 0.6;
    if (!p.climb && !p.fall) ell(g, m.x, m.y - 0.4, 10, 2, 'rgba(0,0,0,.45)');
    g.save(); g.translate(m.x, m.y - 0.5); g.scale(SC, SC); outline(g);
    const l = p.moving ? s * 3.4 : 0;
    limb(g, 3, '#3a1016', -3, -6, -4, -3, -3.6 + l, -1.4); limb(g, 3, '#3a1016', 3, -6, 4, -3, 3.6 - l, -1.4);
    g.fillStyle = '#2a0a10'; rr(g, -6 + l, -2.4, 4.6, 2.4, 1); g.fill(); rr(g, 1.4 - l, -2.4, 4.6, 2.4, 1); g.fill();
    for (const q of [-1, 1]) {
      const ey = -12 - (p.climb ? 5 - q * s * 3 : q * s * 2);
      limb(g, 2.4, lo, q * 6.5, -10, q * 9.6, -9 + q * s * 2, q * 9.8, ey);
      line(g, 1.2, '#c8ccd4', q * 9.8, ey, q * 11.4, ey - 1.6); line(g, 1.2, '#c8ccd4', q * 9.8, ey, q * 8.4, ey - 1.8);
    }
    const f = g.createRadialGradient(-2, -15 + sq, 1, 0, -11, 11); f.addColorStop(0, hi); f.addColorStop(0.55, mid); f.addColorStop(1, lo);
    g.fillStyle = f; rr(g, -7.6, -16.5 + sq, 15.2, 11.6 - sq * 0.5, 4); g.fill();
    g.beginPath(); g.arc(0, -16.3 + sq, 6.6, Math.PI, 0); g.fill();
    g.fillStyle = 'rgba(255,255,255,.25)'; rr(g, -5.6, -15.4 + sq, 11.2, 1, 0.5); g.fill();
    g.fillStyle = 'rgba(30,0,6,.55)'; for (const q of [-2.6, 0, 2.6]) g.fillRect(q - 0.6, -9.6 + sq / 2, 1.2, 2.6);    // решётка
    for (const q of [-1, 1]) { line(g, 1, lo, q * 3, -22 + sq, q * 5, -26 + sq); ell(g, q * 5.1, -26.4 + sq, 1.2, 1.2, (t + n * 400) % 900 < 450 ? '#ffe080' : '#ff6040'); }
    const a = Math.atan2(target.y - m.y, target.x - m.x), ex = Math.cos(a) * 1.6, ey = Math.sin(a) * 1.1, blink = (t + n * 900) % 2900 < 100;
    ell(g, 0, -16.2 + sq, 3.6, 3.4, '#1a0608');
    if (blink) line(g, 1, '#ff4030', -2.4, -16.2 + sq, 2.4, -16.2 + sq);
    else { ell(g, ex, -16.2 + sq + ey, 2, 2, '#ff3828'); ell(g, ex - 0.6, -16.9 + sq + ey, 0.6, 0.6, '#fff'); }
    g.restore();
  }
  function hero(g, m, map, t, fire) {
    const p = pose(m, map, t), s = Math.sin(m.walk), s2 = Math.cos(m.walk), bob = p.moving && !p.climb && !p.fall ? Math.abs(s2) * 1.3 : Math.sin(t / 420) * 0.4;
    if (robot) return android(g, m, p, t, fire, bob);
    const skin = '#ffd2a8', red = '#f0382c', dark = '#a81c20', boot = '#5a3420', d = m.dir;
    if (!p.climb && !p.fall) ell(g, m.x, m.y - 0.4, 10, 2, 'rgba(0,0,0,.4)');
    g.save(); g.translate(m.x, m.y - 0.5 - bob); g.scale(SC, SC); outline(g);
    if (p.climb) {                                       // вид со спины
      const q = Math.sin(m.walk) * 2.6;
      limb(g, 3, dark, -2.5, -7, -4, -4 - q, -3.4, -1 - q); limb(g, 3, dark, 2.5, -7, 4, -4 + q, 3.4, -1 + q);
      limb(g, 2.6, red, -4, -12, -7, -14 + q, -6.5, -18 + q); limb(g, 2.6, red, 4, -12, 7, -14 - q, 6.5, -18 - q);
      ell(g, -6.5, -18.5 + q, 1.6, 1.6, skin); ell(g, 6.5, -18.5 - q, 1.6, 1.6, skin);
      g.fillStyle = grad(g, 0, -14, 0, -5, red, dark); rr(g, -4.8, -14, 9.6, 9, 3); g.fill(); g.fillStyle = '#d89a3c'; rr(g, -3.4, -13, 6.8, 6.5, 1.6); g.fill(); line(g, 0.8, '#8a5a1c', -3.4, -10, 3.4, -10);
      limb(g, 3, '#6a3a1c', 0, -16, Math.sin(t / 260) * 1.4, -12.5, Math.sin(t / 260) * 2.2, -9.5);
      ell(g, 0, -18, 5.6, 5, '#7a4420'); g.fillStyle = grad(g, 0, -24, 0, -17, '#ff7a5c', red); g.beginPath(); g.arc(0, -18.4, 6, Math.PI, 0); g.fill(); g.fillStyle = dark; rr(g, -6.6, -19, 13.2, 1.7, 0.8); g.fill();
      g.restore(); return;
    }
    g.scale(d, 1);
    const legs = p.moving && !p.fall ? s * 4.4 : 0, wind = p.moving ? Math.sin(t / 90) : Math.sin(t / 380);
    limb(g, 3.2, dark, -1.5, -7, -1.5 - legs * 0.6, -4, (p.fall ? -4 : -1.8) - legs, -1.4); ell(g, (p.fall ? -3.4 : -1) - legs, -1, 2.5, 1.5, boot);
    const tail = p.fall ? -8 : p.moving ? -0.5 : 2.5;     // хвостик
    limb(g, 3, '#7a4420', -4.5, -17, -8, -16 + tail * 0.4 + wind * 0.6, -10.4 + (p.moving ? -1 : 1.6), -13.5 + tail + wind);
    g.fillStyle = '#d89a3c'; rr(g, -7, -13.5, 4.5, 7.6, 1.6); g.fill(); line(g, 0.8, '#8a5a1c', -7, -10, -2.6, -10);
    g.fillStyle = grad(g, 0, -14, 0, -5, '#ff5a44', red, dark); rr(g, -4, -14, 8, 9, 3); g.fill(); g.fillStyle = '#ffd24a'; g.fillRect(-4, -7.3, 8, 1.4);
    limb(g, 3.2, red, 1.5, -7, 1.5 + legs * 0.6 + 0.8, -4, (p.fall ? 4 : 1.8) + legs, -1.4); ell(g, (p.fall ? 4.6 : 2.8) + legs, -1, 2.5, 1.5, boot);
    ell(g, 0.8, -18, 5.4, 5.2, skin);                    // голова
    const blink = t % 3400 < 110; g.fillStyle = '#2a1810';
    if (blink) g.fillRect(2, -17.8, 3.2, 0.8); else { ell(g, 2.4, -17.8, 0.95, 1.5, '#2a1810'); ell(g, 5, -17.8, 0.85, 1.4, '#2a1810'); ell(g, 2.7, -18.4, 0.35, 0.45, '#fff'); ell(g, 5.2, -18.4, 0.3, 0.4, '#fff'); }
    ell(g, 1.6, -15.6, 1.1, 0.7, 'rgba(255,110,100,.55)'); g.strokeStyle = '#a84838'; g.lineWidth = 0.8; g.beginPath(); if (p.fall) { g.ellipse(4, -15, 0.9, 1.2, 0, 0, TAU); } else g.arc(3.9, -16, 1.4, 0.3, 2.5); g.stroke();
    g.fillStyle = grad(g, 0, -25, 0, -18, '#ff8a6a', red); g.beginPath(); g.arc(0.6, -19, 6, Math.PI * 1.02, Math.PI * 1.98); g.fill(); g.fillStyle = dark; rr(g, -5.8, -20, 14, 1.8, 0.9); g.fill();
    ell(g, 5.6, -22, 1.9, 1.9, '#fff6c0');
    if (fire) { limb(g, 2.8, red, 0, -12, 4, -11, 7.5, -11.2); g.fillStyle = '#38485c'; rr(g, 6.5, -13, 6, 3, 1); g.fill(); ell(g, 12.6, -11.6, 1.5, 1.5, '#ffe890'); }
    else if (p.fall) { limb(g, 2.8, red, -1, -12, -5, -16, -6, -20); limb(g, 2.8, red, 1, -12, 6, -15, 7.5, -19); }
    else limb(g, 2.8, red, 0, -12, 1 - legs * 0.5, -9, 2.6 - legs * 0.8, -7.4);
    g.fillStyle = '#ffd24a'; rr(g, -3.6, -14.4, 7.6, 2.2, 1.1); g.fill();
    g.restore();
  }
  function foe(g, m, map, t, target, n) {
    const p = pose(m, map, t), s = Math.sin(m.walk), [hi, mid, lo] = theme.foe, sq = p.moving ? Math.abs(s) * 1.2 : Math.sin(t / 300 + n) * 0.6;
    if (robot) return drone(g, m, p, t, target, n);
    if (!p.climb && !p.fall) ell(g, m.x, m.y - 0.4, 10, 2, 'rgba(0,0,0,.45)');
    g.save(); g.translate(m.x, m.y - 0.5); g.scale(SC, SC); outline(g);
    const l = p.moving ? s * 3.4 : 0; limb(g, 3, lo, -3, -6, -3.6, -3, -3.4 + l, -1.2); limb(g, 3, lo, 3, -6, 3.6, -3, 3.4 - l, -1.2);
    limb(g, 2.6, mid, -6, -10, -9.4, -9 + s * 2, -9.6, -12 - (p.climb ? 5 - s * 3 : s * 2)); limb(g, 2.6, mid, 6, -10, 9.4, -9 - s * 2, 9.6, -12 - (p.climb ? 5 + s * 3 : -s * 2));
    g.fillStyle = mid; for (const q of [-1, 1]) { g.beginPath(); g.moveTo(q * 4, -18 + sq); g.lineTo(q * 9.6, -22.5 + sq + Math.sin(t / 200 + q) * 0.7); g.lineTo(q * 7.4, -14 + sq); g.fill(); }
    const f = g.createRadialGradient(-2, -16, 1, 0, -11, 11); f.addColorStop(0, hi); f.addColorStop(0.6, mid); f.addColorStop(1, lo);
    g.fillStyle = f; g.beginPath(); g.ellipse(0, -11.5 + sq / 2, 7.8 + sq * 0.3, 8.6 - sq, 0, 0, TAU); g.fill();
    ell(g, 0, -8 + sq / 2, 4.4, 3.8, 'rgba(255,255,220,.22)');
    const a = Math.atan2(target.y - m.y, target.x - m.x), ex = Math.cos(a) * 1.1, ey = Math.sin(a) * 0.9, blink = (t + n * 900) % 2900 < 100;
    for (const q of [-2.9, 2.9]) { if (blink) { line(g, 1, lo, q - 1.8, -13.4, q + 1.8, -13.4); continue; } ell(g, q, -13.5 + sq / 2, 2.4, 2.7, '#fffbe0'); ell(g, q + ex, -13.5 + sq / 2 + ey, 1.15, 1.4, '#301010'); }
    g.fillStyle = '#2a0a10'; g.beginPath(); g.ellipse(0, -8.6 + sq / 2, 3.2, 1.6, 0, 0, Math.PI); g.fill(); g.fillStyle = '#fff'; g.fillRect(-2, -8.6 + sq / 2, 1.2, 1.1); g.fillRect(0.9, -8.6 + sq / 2, 1.2, 1.1);
    g.restore();
  }
  function track(bk, m, t, snap) {
    const code = bk.mem[m.a], cell = (bk.mem[m.a + 2] | bk.mem[m.a + 3] << 8) - MAP >> 1, ph = bk.mem[m.a + 4];
    m.on = cell >= 0 && cell < 704 && !(m.a !== 0o14420 && cell === 0);       // спящие человечки стоят в углу рамки
    if (!m.on) return false;
    const [dx, dy] = DIRS[code] || [0, 0], off = (Math.min(ph, 30) - 20) / 40;  // шаг идёт четвертями клетки
    const tx = ((cell & 31) + 0.5 + dx * off) * CW, ty = Y0 + ((cell >> 5) + 1 + dy * off) * CH;
    let jumped = false;
    if (tx !== m.tx || ty !== m.ty) {
      const far = Math.hypot(tx - m.tx, ty - m.ty) > 60;
      if (snap || far) { if (far && !snap) jumped = [m.x, m.y]; m.x = m.fx = tx; m.y = m.fy = ty; }
      else { m.fx = m.x; m.fy = m.y; m.dur = clamp(t - m.t0, 16, 135); if (tx !== m.tx) m.dir = tx > m.tx ? 1 : -1; m.moved = t; }
      m.tx = tx; m.ty = ty; m.t0 = t;
    }
    m.code = code; const u = clamp((t - m.t0) / m.dur, 0, 1), nx = lerp(m.fx, m.tx, u), ny = lerp(m.fy, m.ty, u);
    m.walk += (Math.abs(nx - m.x) + Math.abs(ny - m.y)) * 0.3; m.x = nx; m.y = ny;
    return jumped;
  }

  // ---------- откуда брать клетки ----------
  const glyphEq = (mem, t, r, c) => { for (let y = 0, f = FONT + t * 16, v = 0o46000 + r * 512 + c * 2; y < 8; y++, f += 2, v += 64) if (mem[f] !== mem[v] || mem[f + 1] !== mem[v + 1]) return false; return true; };
  function onScreen(mem) { let ok = 0; for (let i = 0; i < 704; i++) if (mem[MAP + i * 2] < 25 && glyphEq(mem, mem[MAP + i * 2], i >> 5, i & 31)) ok++; return ok > 600; }
  function decode(mem, out) {                            // заставка: узнаём клетки по картинке
    let some = 0, bad = 0;
    for (let i = 0; i < 704; i++) {
      out[i] = 0; let hit = false;
      for (const t of [0, 11, 12, 8, 4, 7, 10, 13, 14, 1, 2, 3]) if (glyphEq(mem, t, i >> 5, i & 31)) { out[i] = t; hit = true; break; }
      if (!hit) bad++; else if (out[i]) some++;
    }
    return some > 120 && bad < 110;
  }
  // Что сейчас на экране: 'play', 'title' или '' (текст - показываем оригинал).
  function look(bk) {
    const mem = bk.mem;
    if (onScreen(mem)) { miss = 0; kind = 'play'; } else if (kind === 'play' && ++miss < 8) kind = 'play'; else kind = decode(mem, next) ? 'title' : '';
    return kind;
  }

  function hud(g, bk, t, info) {
    const L = info.lives ?? lives, score = bk.mem[SCORE] | bk.mem[SCORE + 1] << 8;
    g.textBaseline = 'middle'; g.font = '700 30px "Avenir Next","Trebuchet MS",system-ui,sans-serif'; g.textAlign = 'left';
    g.save(); g.translate(40, 34); g.scale(1.5, 1.5); treasure(g, 0, 0); g.restore();
    g.fillStyle = '#ffe08a'; g.fillText(String(score * (info.scoreUnit || 1)), 100, 58);
    g.textAlign = 'center'; g.fillStyle = 'rgba(255,255,255,.75)'; if (info.title) g.fillText(info.title, VW / 2, 58);
    const n = Math.min(L, 9), beatS = 1 + Math.max(0, Math.sin(t / 260)) * 0.07;
    for (let i = 0; i < n; i++) { const hx = VW - 52 - i * 32; g.fillStyle = grad(g, 0, 44, 0, 72, '#ff8a90', '#e0203c'); heart(g, hx, 58, 11 * (i === n - 1 ? beatS : 1)); ell(g, hx - 5, 52, 2.2, 1.6, 'rgba(255,255,255,.7)'); }
    if (L > 9) { g.textAlign = 'right'; g.fillStyle = '#ff9aa4'; g.fillText(String(L), VW - 60 - n * 32, 58); }
  }

  // Кадр. Возвращает false, если на экране текст и надо показать оригинал.
  function draw(bk, t, info = {}) {
    const W = canvas.width, H = canvas.height, k1 = W / VW, dt = Math.min(0.05, (t - last) / 1000); last = t;
    const what = info.playing ? 'play' : look(bk); if (!what) { ctx.clearRect(0, 0, W, H); live = false; return false; }
    if (what === 'play') for (let i = 0; i < 704; i++) next[i] = bk.mem[MAP + i * 2];
    const rec = bk.mem[0o17430] | bk.mem[0o17431] << 8;
    // Тема - по самому рисунку игры: в «Кладе-2» и «Кладе-3» у выхода есть своя картинка.
    let isClay = false; for (let i = 0; i < 16; i++) if (bk.mem[FONT + 2 * 16 + i]) isClay = true;
    const isRobot = info.skin === 'robot';
    const key = [what, info.id || '', rec, isClay, isRobot].join(), resized = k1 !== k || stC.width !== W || stC.height !== H;
    const snap = key !== sceneKey || !live;
    if (snap || resized) {
      k = k1; clay = isClay; robot = isRobot; theme = robot ? THEMES.robot : clay ? THEMES.clay : THEMES.jade; sceneKey = key; live = true;
      for (const c of [bgC, stC]) if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      grid.set(next); paintBackdrop(Math.max(0, Math.round((rec - 0o10404) / 20)) + (clay && !robot ? 2 : 0));
      st.setTransform(1, 0, 0, 1, 0, 0); st.drawImage(bgC, 0, 0); paintRegion(grid, 0, 0, ROWS - 1, COLS - 1); findRuns(grid);
      if (snap) { parts = []; fade = 1; lives = null; }
    } else {
      const diff = []; for (let i = 0; i < 704; i++) if (grid[i] !== next[i]) diff.push([i, grid[i], next[i]]);
      if (diff.length) {
        grid.set(next);
        if (diff.length > 60) { paintRegion(grid, 0, 0, ROWS - 1, COLS - 1); parts = []; }
        else for (const [i, a, b] of diff) { const r = i >> 5, c = i & 31; changed(i, a, b); paintRegion(grid, Math.max(0, r - 1), Math.max(0, c - 1), Math.min(21, r + 1), Math.min(31, c + 1)); }
        findRuns(grid);
      }
    }
    const g = ctx, s = t / 1000; g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(stC, 0, 0); g.setTransform(k, 0, 0, k, 0, 0);

    for (let i = 0; i < 26; i++) {                       // светлячки
      const x = (hash(i, 7) * VW + Math.sin(s * 0.3 + i) * 50 + s * 5) % VW, y = Y0 + 20 + hash(i, 8) * 480 + Math.sin(s * 0.5 + i * 2) * 22;
      if (!solid(at(grid, Math.floor((y - Y0) / CH), Math.floor(x / CW)))) glow(g, x, y, robot ? 5 : 7, robot ? '90,220,255' : clay ? '255,190,110' : '170,255,150', 0.3 + 0.3 * Math.sin(s * 2 + i * 1.7));
    }
    for (let i = 0; i < 704; i++) {                      // живые мелочи
      const v = grid[i], x = (i & 31) * CW, y = Y0 + (i >> 5) * CH;
      if (chest(v)) {
        glow(g, x + 16, y + 15, 26, '255,190,70', 0.17 + 0.06 * Math.sin(s * 2 + i));
        const u = (s * 0.5 + hash(i, 60)) % 1; if (u < 0.14) { const z = Math.sin(u / 0.14 * Math.PI) * 4.5, px = x + 9 + hash(i, 61) * 14, py = y + 10; line(g, 1, '#fff', px - z, py, px + z, py); line(g, 1, '#fff', px, py - z, px, py + z); }
      } else if (v === 9 || v === 10) glow(g, x + (clay || robot ? 16 : 7), y + 12, 30, '80,150,255', 0.42 + 0.14 * Math.sin(s * 2.6));
      else if (v === 15) glow(g, x + (clay || robot ? 16 : 7), y + 12, 30, '255,60,50', 0.5 + 0.3 * Math.sin(s * 9));
      else if (v === 16) {                               // найденный ключ
        const ky = y + 12 + Math.sin(s * 3) * 1.8; glow(g, x + 16, ky, 32, '255,215,90', 0.75);
        g.save(); g.translate(x + 16, ky); g.rotate(-0.5); g.strokeStyle = grad(g, 0, -5, 0, 5, '#fff3a8', '#f0a820'); g.lineWidth = 2.6; g.beginPath(); g.arc(6, 0, 3.8, 0, TAU); g.moveTo(2.2, 0); g.lineTo(-9, 0); g.moveTo(-8, 0); g.lineTo(-8, 4.4); g.moveTo(-4.4, 0); g.lineTo(-4.4, 3.6); g.stroke(); g.restore();
      } else if (v >= 17 && v <= 20) glow(g, x + 16, y + 12, 24, '255,170,60', 0.6);
    }

    if (what === 'play') {
      const me = actors[0], [h, ...foes] = actors, from = track(bk, me, t, snap);
      if (from) { burst(from[0], from[1] - 10, 30, ['#ff8a6a', '#ffd24a', '#ffffff'], { v: 80 }); burst(me.x, me.y - 10, 16, ['#ffffff', '#ffe9a0'], { v: 45, g: 0 }); }
      const hr = clamp(Math.round((me.y - Y0) / CH - 1), 0, 21), hc = clamp(Math.floor(me.x / CW), 0, 31);
      if (wet(at(grid, hr, hc)) && t - splashAt > 900) { splashAt = t; burst(me.x, Y0 + hr * CH + 4, 46, ['#d0f4ff', '#7cc8ff', '#ffffff'], { up: true, v: 130, g: 260, w: 20 }); }
      const L = bk.mem[LIVES] | bk.mem[LIVES + 1] << 8; lives = L;
      const fire = bk.keyDown && (bk.keyCode === 0o16 || bk.keyCode === 0o17); if (fire) h.dir = bk.keyCode === 0o16 ? -1 : 1;
      glow(g, h.x, h.y - 12, 120, robot ? '140,200,255' : '255,200,130', 0.3); glow(g, h.x + h.dir * 34, h.y - 14, 62, robot ? '170,230,255' : '255,235,180', 0.22);
      foes.forEach((m, i) => { const j = track(bk, m, t, snap); if (j) burst(m.x, m.y - 10, 18, [theme.foe[0], '#ffffff'], { v: 50, g: 0 }); if (m.on) { glow(g, m.x, m.y - 12, 46, robot ? '255,70,60' : clay ? '90,140,255' : '140,255,90', 0.22); foe(g, m, grid, t, h, i); } });
      hero(g, h, grid, t, fire);
      if (fire) {
        const x0 = h.x + h.dir * 13 * SC, y0 = h.y - 12.2 * SC, len = 22 + Math.random() * 5; g.save(); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
        line(g, 6, robot ? 'rgba(60,200,255,.45)' : 'rgba(255,140,40,.45)', x0, y0, x0 + h.dir * len, y0); line(g, 2.2, robot ? '#d8f8ff' : '#fff4c0', x0, y0, x0 + h.dir * len, y0); g.restore(); glow(g, x0 + h.dir * len, y0, 22, robot ? '80,200,255' : '255,180,70', 0.8);
        if (Math.random() < 0.5) burst(x0 + h.dir * len, y0, 1, ['#ffe090', '#ff9a3c'], { v: 50, life: 0.35, s: 1.4 });
      }
    } else { // подписи заставки
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffd9b0'; g.font = '700 27px "Avenir Next","Trebuchet MS",system-ui,sans-serif';
      const ty = info.titleText || (globalThis.I18n?.lang === 'en' ? [['Nikolaev 1987', 13], ['Baranov D. G.', 15.5]] : [['Николаев 1987', 13], ['Баранов Д. Г.', 15.5]]); if (!clay) for (const [str, row] of ty) g.fillText(str, VW / 2, Y0 + row * CH);
    }
    water(g, t); drawParts(g, dt);
    if (what === 'play') hud(g, bk, t, info);
    const vg = g.createRadialGradient(VW / 2, VH / 2, 330, VW / 2, VH / 2, 690); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,10,.5)'); g.fillStyle = vg; g.fillRect(0, 0, VW, VH);
    if (fade > 0) { g.fillStyle = `rgba(0,0,0,${fade})`; g.fillRect(0, 0, VW, VH); fade -= dt * 3; }
    return true;
  }
  return { draw };
}
root.HD = { create };
})(this);
