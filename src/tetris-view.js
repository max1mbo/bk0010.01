// SPDX-License-Identifier: AGPL-3.0-or-later
// Две картинки тетриса: БК (256x256, 4 цвета, шрифт из ПЗУ) и HD.
(function (root) {
'use strict';
const T = root.Tetris, TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hash = (a, b = 0) => { let h = (a * 374761393 + b * 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
const KOI = 'юабцдефгхийклмнопярстужвьызшэщчъ';

// ---------------- БК ----------------
function BKView(canvas, rom) {
  const g = canvas.getContext('2d'); canvas.width = canvas.height = 256;
  const img = g.createImageData(256, 256), px = new Uint32Array(img.data.buffer);
  const C = [0xff000000, 0xffff6040, 0xff00e000, 0xff2030ff];          // чёрный, синий, зелёный, красный (ABGR)
  const BK_ = 0, BLUE = 1, GREEN = 2, RED = 3;
  const glyph = ch => {
    let c = ch.charCodeAt(0), i;
    const lo = KOI.indexOf(ch), up = KOI.toUpperCase().indexOf(ch);
    if (lo >= 0) i = 0xc0 + lo - 48; else if (up >= 0) i = 0xe0 + up - 48; else if (ch === 'ё') i = 0xc5 - 48; else if (ch === 'Ё') i = 0xe5 - 48;
    else i = c >= 32 && c < 128 ? c - 16 : 16;
    return 0x141e + i * 10;
  };
  const put = (x, y, c) => { if (x >= 0 && x < 256 && y >= 0 && y < 256) px[y * 256 + x] = C[c]; };
  const rect = (x, y, w, h, c) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) put(x + i, y + j, c); };
  function text(s, x, y, c) { for (const ch of s) { const a = glyph(ch); for (let j = 0; j < 10; j++) { const b = rom[a + j]; for (let i = 0; i < 8; i++) if (b >> i & 1) put(x + i, y + j, c); } x += 8; } }
  // Фигуры различаются цветом и узором, как было принято на БК.
  const LOOK = { I: [RED, 0], O: [GREEN, 0], T: [BLUE, 0], S: [GREEN, 1], Z: [RED, 1], J: [BLUE, 2], L: [RED, 2] };
  function block(x, y, t, ghost) {
    const [c, pat] = LOOK[t];
    if (ghost) { for (let i = 0; i < 7; i++) { put(x + i, y, c); put(x + i, y + 8, c); } for (let j = 0; j < 9; j++) { put(x, y + j, c); put(x + 6, y + j, c); } return; }
    for (let j = 0; j < 9; j++) for (let i = 0; i < 7; i++) {
      const on = pat === 0 || (pat === 1 ? (i + j) % 2 === 0 : j % 3 !== 1 || i === 0 || i === 6);
      if (on) put(x + i, y + j, c);
    }
  }
  const GX = 88, GY = 38, CW = 8, CH = 10;
  function draw(game, t, o) {
    px.fill(C[BK_]);
    text(L('ТЕТРИС', 'TETRIS'), 104, 6, RED);
    rect(GX - 2, GY, 2, 200, RED); rect(GX + 80, GY, 2, 200, RED); rect(GX - 2, GY + 200, 84, 2, RED);
    const clearing = game.clearing ? game.clearing.rows : [], blink = Math.floor(t / 70) % 2;
    for (let y = 0; y < T.VIS; y++) for (let x = 0; x < T.W; x++) {
      const v = game.board[y + 2][x], px0 = GX + x * CW, py0 = GY + y * CH;
      if (clearing.includes(y + 2)) { if (blink) rect(px0, py0, 7, 9, RED); continue; }
      if (v) block(px0, py0, v); else put(px0 + 3, py0 + 4, BLUE);
    }
    if (game.active()) {
      const p = game.piece, cs = T.cells(p.t, p.r);
      if (o.ghost) { const d = game.ghost(); if (d) for (const [cx, cy] of cs) if (p.y + cy + d >= 2) block(GX + (p.x + cx) * CW, GY + (p.y + cy + d - 2) * CH, p.t, true); }
      for (const [cx, cy] of cs) if (p.y + cy >= 2) block(GX + (p.x + cx) * CW, GY + (p.y + cy - 2) * CH, p.t);
    }
    text(L('ОЧКИ', 'SCORE'), 8, 50, GREEN); text(String(game.score), 8, 62, RED);
    text(L('ЛИНИИ', 'LINES'), 8, 90, GREEN); text(String(game.lines), 8, 102, RED);
    text(L('УРОВЕНЬ', 'LEVEL'), 8, 130, GREEN); text(String(game.level), 8, 142, RED);
    if (o.best) { text(L('РЕКОРД', 'BEST'), 8, 178, BLUE); text(String(o.best), 8, 190, BLUE); }
    text(L('ДАЛЬШЕ', 'NEXT'), 184, 50, GREEN);
    game.next(o.preview).forEach((q, i) => { for (const [cx, cy] of T.cells(q, 0)) block(184 + cx * CW, 66 + i * 34 + cy * CH, q); });
    if (o.banner) text(o.banner, 128 - o.banner.length * 4, 120, RED);
    g.putImageData(img, 0, 0);
  }
  return { draw, pixel: true };
}

// ---------------- HD ----------------
const VW = 1200, VH = 900, S = 38, GX = 410, GY = 70;
const GEM = { I: ['#7ff6ff', '#13b8d8', '#06556e'], O: ['#fff38a', '#f2c418', '#8a5a06'], T: ['#e6a8ff', '#a24ee6', '#4a1474'], S: ['#9cff9a', '#2ec84a', '#0c5a22'],
  Z: ['#ff9a9a', '#ee3040', '#7a0c1a'], J: ['#a8c4ff', '#3a6af0', '#122a7a'], L: ['#ffc890', '#ff8a1c', '#8a3a06'] };
function HDView(canvas) {
  const g = canvas.getContext('2d'), mk = () => { const c = document.createElement('canvas'); return [c, c.getContext('2d')]; };
  const [bgC, bg] = mk(), gems = {}; let k = 0, parts = [], pops = [], shake = 0, flash = 0, trail = null, banner = null, shown = { x: 3, y: 0 }, clearFx = null;
  const grad = (q, x0, y0, x1, y1, ...cs) => { const f = q.createLinearGradient(x0, y0, x1, y1); cs.forEach((c, i) => f.addColorStop(i / (cs.length - 1), c)); return f; };
  const glows = {};
  function glow(x, y, r, rgb, a) {
    let s = glows[rgb]; if (!s) { const [c, q] = mk(); c.width = c.height = 128; const f = q.createRadialGradient(64, 64, 0, 64, 64, 64); f.addColorStop(0, `rgba(${rgb},1)`); f.addColorStop(0.3, `rgba(${rgb},.45)`); f.addColorStop(1, `rgba(${rgb},0)`); q.fillStyle = f; q.fillRect(0, 0, 128, 128); s = glows[rgb] = c; }
    g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = clamp(a, 0, 1); g.drawImage(s, x - r, y - r, 2 * r, 2 * r); g.restore();
  }
  function gem(t) {                                  // готовая картинка самоцвета нужного размера
    const key = t + k; if (gems[key]) return gems[key];
    const [c, q] = mk(), n = Math.ceil(S * k); c.width = c.height = n; q.scale(k, k);
    const [hi, mid, lo] = GEM[t], m = 1.6;
    q.fillStyle = lo; q.beginPath(); q.roundRect(m, m, S - 2 * m, S - 2 * m, 7); q.fill();
    q.fillStyle = grad(q, 0, 0, S, S, hi, mid, lo); q.beginPath(); q.roundRect(m + 2.5, m + 2.5, S - 2 * m - 5, S - 2 * m - 5, 5); q.fill();
    q.fillStyle = 'rgba(255,255,255,.18)'; q.beginPath(); q.moveTo(m + 2.5, m + 2.5); q.lineTo(S - m - 2.5, m + 2.5); q.lineTo(S / 2, S / 2); q.fill();
    q.fillStyle = 'rgba(0,0,0,.16)'; q.beginPath(); q.moveTo(m + 2.5, S - m - 2.5); q.lineTo(S - m - 2.5, S - m - 2.5); q.lineTo(S / 2, S / 2); q.fill();
    q.fillStyle = grad(q, 0, S * 0.3, 0, S * 0.7, mid, hi); q.beginPath(); q.roundRect(S * 0.3, S * 0.3, S * 0.4, S * 0.4, 3); q.fill();
    q.fillStyle = 'rgba(255,255,255,.85)'; q.beginPath(); q.ellipse(S * 0.3, S * 0.24, S * 0.13, S * 0.06, -0.6, 0, TAU); q.fill();
    q.strokeStyle = 'rgba(255,255,255,.45)'; q.lineWidth = 1.2; q.beginPath(); q.roundRect(m + 0.6, m + 0.6, S - 2 * m - 1.2, S - 2 * m - 1.2, 7); q.stroke();
    return gems[key] = c;
  }
  function backdrop() {
    const q = bg; bgC.width = canvas.width; bgC.height = canvas.height; q.setTransform(k, 0, 0, k, 0, 0);
    q.fillStyle = grad(q, 0, 0, 0, VH, '#0c2c38', '#06121c'); q.fillRect(0, 0, VW, VH);
    for (let l = 0; l < 3; l++) {
      q.fillStyle = `rgba(130,220,210,${0.035 + l * 0.015})`; q.beginPath(); q.moveTo(0, 0);
      for (let x = 0; x <= VW; x += 30) q.lineTo(x, 120 + l * 60 + hash(x, l) * 110 * (hash(x, l + 9) > 0.6 ? 2 : 0.6)); q.lineTo(VW, 0); q.fill();
      q.beginPath(); q.moveTo(0, VH); for (let x = 0; x <= VW; x += 30) q.lineTo(x, VH - 80 - l * 60 - hash(x, l + 40) * 130 * (hash(x, l + 70) > 0.65 ? 1.8 : 0.6)); q.lineTo(VW, VH); q.fill();
    }
    q.save(); q.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 4; i++) { const x = 100 + hash(i, 5) * 1000, w = 50 + hash(i, 6) * 90; q.fillStyle = grad(q, 0, 0, 0, 700, 'rgba(150,255,230,.07)', 'rgba(0,0,0,0)'); q.beginPath(); q.moveTo(x, 0); q.lineTo(x + w, 0); q.lineTo(x + w - 120, 700); q.lineTo(x - 200, 700); q.fill(); }
    q.restore();
    // стеклянный стакан в нефритовой оправе
    q.fillStyle = grad(q, GX, GY, GX + 380, GY + 760, 'rgba(20,60,70,.55)', 'rgba(5,18,26,.8)'); q.fillRect(GX, GY, 380, 760);
    q.strokeStyle = 'rgba(140,240,220,.06)'; q.lineWidth = 1;
    for (let x = 1; x < 10; x++) { q.beginPath(); q.moveTo(GX + x * S, GY); q.lineTo(GX + x * S, GY + 760); q.stroke(); }
    for (let y = 1; y < 20; y++) { q.beginPath(); q.moveTo(GX, GY + y * S); q.lineTo(GX + 380, GY + y * S); q.stroke(); }
    q.fillStyle = 'rgba(255,255,255,.04)'; q.beginPath(); q.moveTo(GX, GY); q.lineTo(GX + 120, GY); q.lineTo(GX + 30, GY + 760); q.lineTo(GX, GY + 760); q.fill();
    const stone = (x, y, w, h) => {
      q.fillStyle = '#0b3b33'; q.fillRect(x, y, w, h);
      for (let yy = y; yy < y + h; yy += 30) for (let xx = x; xx < x + w; xx += 30) {
        const ww = Math.min(30, x + w - xx), hh = Math.min(30, y + h - yy);
        q.fillStyle = grad(q, xx, yy, xx + ww * 0.4, yy + hh, '#3fb98a', '#1c7a5c', '#0b3b33'); q.beginPath(); q.roundRect(xx + 1.2, yy + 1.2, ww - 2.4, hh - 2.4, 6); q.fill();
        q.fillStyle = grad(q, 0, yy + 6, 0, yy + hh - 6, '#1c7a5c', '#2c9672'); q.beginPath(); q.ellipse(xx + ww / 2, yy + hh / 2, ww * 0.3, hh * 0.24, 0, 0, TAU); q.fill();
        q.strokeStyle = 'rgba(0,25,20,.45)'; q.lineWidth = 1.3; q.stroke();
        if (hash(xx, yy) < 0.12) { q.strokeStyle = '#8df0c0'; q.globalAlpha = 0.7; q.beginPath(); q.moveTo(xx + ww / 2, yy + 9); q.lineTo(xx + ww / 2, yy + hh - 9); q.moveTo(xx + 10, yy + hh / 2); q.lineTo(xx + ww - 10, yy + hh / 2); q.stroke(); q.globalAlpha = 1; }
      }
      q.fillStyle = grad(q, 0, y - 3, 0, y + 7, '#9cf5b0', '#2ea870'); q.beginPath(); q.moveTo(x, y + 4);
      for (let i = 0; i <= w; i += 6) q.quadraticCurveTo(x + i + 3, y + 6 + hash(i, x) * 6, x + i + 6, y + 4); q.lineTo(x + w, y - 1); q.lineTo(x, y - 1); q.fill();
    };
    stone(GX - 30, GY - 10, 30, 800); stone(GX + 380, GY - 10, 30, 800); stone(GX - 30, GY + 760, 440, 30);
    for (const x of [GX - 30, GX + 380]) { q.strokeStyle = '#3aa56a'; q.lineWidth = 1.4; for (let i = 0; i < 3; i++) { const vx = x + 8 + i * 7, len = 30 + hash(i, x) * 50; q.beginPath(); q.moveTo(vx, GY - 4); q.quadraticCurveTo(vx + 6, GY + len / 2, vx, GY + len); q.stroke(); } }
    const panel = (x, y, w, h) => { q.fillStyle = 'rgba(4,18,24,.62)'; q.beginPath(); q.roundRect(x, y, w, h, 18); q.fill(); q.strokeStyle = 'rgba(140,240,210,.22)'; q.lineWidth = 2; q.stroke(); };
    panel(60, 120, 300, 470); panel(840, 120, 300, 470);
  }
  function burst(x, y, n, colors, o = {}) {
    for (let i = 0; i < n && parts.length < 700; i++) {
      const a = o.up ? -Math.PI / 2 + (Math.random() - 0.5) * 2.2 : Math.random() * TAU, v = (o.v || 260) * (0.3 + Math.random());
      parts.push({ x: x + (Math.random() - 0.5) * (o.w || 10), y: y + (Math.random() - 0.5) * (o.h || 10), vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: o.g ?? 700, life: 0, max: (o.life || 1) * (0.5 + Math.random() * 0.8), s: (o.s || 5) * (0.5 + Math.random()), c: colors[Math.random() * colors.length | 0], rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 12, shard: o.shard });
    }
  }
  const popText = (txt, x, y, color, size = 44, life = 1.2) => pops.push({ txt, x, y, color, size, life: 0, max: life });
  function events(evs) {
    for (const e of evs) {
      if (e.type === 'drop' && e.d > 1) { trail = { p: e.piece, d: e.d, t: 0 }; shake = Math.min(10, 3 + e.d * 0.5); }
      if (e.type === 'lock') { for (const [cx, cy] of T.cells(e.piece.t, e.piece.r)) { const x = GX + (e.piece.x + cx + 0.5) * S, y = GY + (e.piece.y + cy - 2 + 1) * S; burst(x, y, 3, ['rgba(220,255,240,.8)'], { v: 60, g: 60, life: 0.5, s: 2.4, up: true }); } }
      if (e.type === 'clear') {
        clearFx = { rows: e.rows, t: 0 };
        e.rows.forEach((y, i) => e.cells[i].forEach((t, x) => { if (t) burst(GX + (x + 0.5) * S, GY + (y - 2 + 0.5) * S, 6, GEM[t], { v: 380, g: 900, s: 7, shard: true, life: 1.3 }); }));
        const n = e.rows.length, cy = GY + (e.rows.reduce((a, b) => a + b, 0) / n - 2 + 0.5) * S;
        popText(L(['', 'Хорошо!', 'Здорово!', 'Супер!', 'ТЕТРИС!'], ['', 'Good!', 'Great!', 'Super!', 'TETRIS!'])[n], GX + 190, cy, n === 4 ? 'rainbow' : '#fff3a8', n === 4 ? 78 : 52, 1.4);
        flash = n === 4 ? 0.8 : 0.35; if (n === 4) shake = 14;
      }
      if (e.type === 'level') banner = { txt: L(`Уровень ${e.level}!`, `Level ${e.level}!`), t: 0 };
      if (e.type === 'rescue') {
        for (const r of e.rows) r.cells.forEach((t, x) => { if (t) burst(GX + (x + 0.5) * S, GY + (r.y - 2 + 0.5) * S, 3, GEM[t], { v: 300, g: -150, s: 6, shard: true, life: 1.6 }); });
        banner = { txt: L('Ух! Стакан чистый', 'Wow! The well is clear'), t: 0 };
      }
    }
  }
  function heading(txt, x, y) { g.font = '700 26px "Avenir Next","Trebuchet MS",system-ui,sans-serif'; g.textAlign = 'center'; g.fillStyle = 'rgba(170,255,220,.8)'; g.fillText(txt, x, y); }
  function big(txt, x, y, size = 54, color = '#fff3a8') { g.font = `800 ${size}px "Avenir Next","Trebuchet MS",system-ui,sans-serif`; g.textAlign = 'center'; g.lineWidth = size / 7; g.strokeStyle = 'rgba(0,10,20,.7)'; g.strokeText(txt, x, y); g.fillStyle = color; g.fillText(txt, x, y); }
  function piece(t, r, x, y, a = 1, size = S) {
    g.globalAlpha = a; const im = gem(t);
    for (const [cx, cy] of T.cells(t, r)) g.drawImage(im, x + cx * size, y + cy * size, size, size);
    g.globalAlpha = 1;
  }
  let last = 0;
  function draw(game, t, o) {
    const W = canvas.width, dt = Math.min(0.05, (t - last) / 1000); last = t;
    if (W / VW !== k || bgC.width !== W) { k = W / VW; backdrop(); for (const q in gems) delete gems[q]; }
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(bgC, 0, 0);
    const sx = shake ? (Math.random() - 0.5) * shake : 0, sy = shake ? (Math.random() - 0.5) * shake : 0; shake = Math.max(0, shake - dt * 40);
    g.setTransform(k, 0, 0, k, sx * k, sy * k); const s = t / 1000;
    for (let i = 0; i < 22; i++) { const x = (hash(i, 7) * VW + Math.sin(s * 0.3 + i) * 60 + s * 6) % VW, y = 60 + hash(i, 8) * 780 + Math.sin(s * 0.5 + i * 2) * 26; glow(x, y, 9, '170,255,150', 0.25 + 0.25 * Math.sin(s * 2 + i)); }
    // стакан
    g.save(); g.beginPath(); g.rect(GX, GY, 380, 760); g.clip();
    const clearing = game.clearing, crow = clearing ? clearing.rows : [];
    for (let y = 2; y < T.H; y++) for (let x = 0; x < T.W; x++) {
      const v = game.board[y][x]; if (!v) continue;
      const X = GX + x * S, Y = GY + (y - 2) * S;
      if (crow.includes(y)) { const u = clearing.t / 0.35; g.globalAlpha = 1 - u; g.drawImage(gem(v), X, Y, S, S); g.globalAlpha = 1; g.fillStyle = `rgba(255,255,255,${0.9 * (1 - u)})`; g.fillRect(X, Y, S, S); continue; }
      g.drawImage(gem(v), X, Y, S, S);
    }
    if (clearing) for (const y of crow) { const u = clearing.t / 0.35, Y = GY + (y - 2 + 0.5) * S; glow(GX + 190, Y, 260 * (0.5 + u), '255,250,220', 0.8 * (1 - u)); }
    if (trail) {
      const p = trail.p, u = (trail.t += dt) / 0.25; if (u >= 1) trail = null;
      else for (const [cx, cy] of T.cells(p.t, p.r)) { const X = GX + (p.x + cx) * S, Y1 = GY + (p.y + cy - 2) * S, Y0 = Y1 - trail.d * S; g.fillStyle = grad(g, 0, Y0, 0, Y1 + S, 'rgba(255,255,255,0)', `rgba(255,255,255,${0.35 * (1 - u)})`); g.fillRect(X + 4, Y0, S - 8, Y1 - Y0 + S); }
    }
    if (game.active()) {
      const p = game.piece, a = 1 - Math.exp(-dt * 30);
      if (Math.abs(shown.x - p.x) > 3 || shown.y > p.y + 0.01 || shown.y < p.y - 4) { shown.x = p.x; shown.y = p.y; }
      shown.x = lerp(shown.x, p.x, a); shown.y = lerp(shown.y, p.y, a);
      if (o.ghost) {
        const d = game.ghost();
        if (d) { g.strokeStyle = GEM[p.t][0]; g.lineWidth = 2.5; g.globalAlpha = 0.55; g.setLineDash([7, 5]);
          for (const [cx, cy] of T.cells(p.t, p.r)) { const X = GX + (p.x + cx) * S, Y = GY + (p.y + cy + d - 2) * S; g.beginPath(); g.roundRect(X + 4, Y + 4, S - 8, S - 8, 6); g.stroke(); }
          g.setLineDash([]); g.globalAlpha = 1; }
      }
      const lockA = game.lockT > 0 ? 0.5 + 0.5 * Math.cos(s * 18) : 1;
      for (const [cx, cy] of T.cells(p.t, p.r)) glow(GX + (shown.x + cx + 0.5) * S, GY + (shown.y + cy - 2 + 0.5) * S, 46, '255,255,255', 0.12);
      piece(p.t, p.r, GX + shown.x * S, GY + (shown.y - 2) * S, lockA < 1 ? 0.75 + 0.25 * lockA : 1);
    }
    g.restore();
    // панели
    heading(L('ОЧКИ', 'SCORE'), 210, 175); big(String(game.score), 210, 228, 50);
    heading(L('ЛИНИИ', 'LINES'), 210, 300); big(String(game.lines), 210, 350, 46, '#c8ffe8');
    heading(L('УРОВЕНЬ', 'LEVEL'), 210, 420); big(String(game.level), 210, 470, 46, '#c8ffe8');
    if (o.best) { heading(L('РЕКОРД', 'BEST'), 210, 535); big(String(o.best), 210, 572, 32, '#ffd0a0'); }
    heading(L('ДАЛЬШЕ', 'NEXT'), 990, 175);
    game.next(o.preview).forEach((q, i) => {
      const sz = i ? 30 : 40, n = q === 'I' ? 4 : q === 'O' ? 4 : 3, ox = 990 - n * sz / 2, oy = 210 + (i ? 120 + (i - 1) * 110 : 0) - (q === 'I' ? sz / 2 : 0);
      if (!i) glow(990, oy + sz, 90, '160,255,220', 0.18);
      piece(q, 0, ox, oy, i ? 0.8 : 1, sz);
    });
    // частицы и надписи
    parts = parts.filter(p => (p.life += dt) < p.max);
    for (const p of parts) {
      p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; g.globalAlpha = 1 - (p.life / p.max) ** 2; g.fillStyle = p.c;
      if (p.shard) { g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.beginPath(); g.moveTo(-p.s, -p.s * 0.6); g.lineTo(p.s, -p.s * 0.2); g.lineTo(p.s * 0.2, p.s); g.closePath(); g.fill(); g.restore(); }
      else { g.beginPath(); g.arc(p.x, p.y, p.s, 0, TAU); g.fill(); }
    }
    g.globalAlpha = 1;
    pops = pops.filter(p => (p.life += dt) < p.max);
    for (const p of pops) {
      const u = p.life / p.max, sc = u < 0.15 ? 0.6 + u / 0.15 * 0.5 : 1.1 - (u - 0.15) * 0.15;
      g.save(); g.globalAlpha = u > 0.75 ? (1 - u) / 0.25 : 1; g.translate(p.x, p.y - u * 60); g.scale(sc, sc);
      let color = p.color; if (color === 'rainbow') { color = grad(g, -200, 0, 200, 0, '#ff6a6a', '#ffd84a', '#6aff8a', '#6ad8ff', '#d86aff'); }
      big(p.txt, 0, 0, p.size, color); g.restore();
    }
    if (banner) {
      const u = (banner.t += dt) / 1.8; if (u >= 1) banner = null;
      else { g.save(); g.globalAlpha = u < 0.1 ? u * 10 : u > 0.8 ? (1 - u) * 5 : 1; big(banner.txt, GX + 190, GY + 300, 56, '#c8ffe8'); g.restore(); }
    }
    if (o.banner) { g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(GX, GY + 330, 380, 110); big(o.banner, GX + 190, GY + 400, 50, '#fff3a8'); }
    if (flash > 0) { g.fillStyle = `rgba(255,255,240,${flash * 0.35})`; g.fillRect(0, 0, VW, VH); flash -= dt * 2.5; }
    if (clearFx && (clearFx.t += dt) > 0.4) clearFx = null;
    g.setTransform(k, 0, 0, k, 0, 0);
    const vg = g.createRadialGradient(VW / 2, VH / 2, 380, VW / 2, VH / 2, 800); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,10,.55)'); g.fillStyle = vg; g.fillRect(0, 0, VW, VH);
  }
  return { draw, events };
}
root.TetrisView = { BKView, HDView };
})(this);
