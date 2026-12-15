// SPDX-License-Identifier: AGPL-3.0-or-later
// Две картинки «Башни»: БК (256x256, 4 цвета, шрифт из ПЗУ) и HD. Башня поворачивается, героиня всегда спереди.
(function (root) {
'use strict';
const TW = root.Tower, W = TW.W, A = Math.PI * 2 / W, TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;
const hash = (a, b = 0) => { let h = (a * 374761393 + b * 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
const KOI = 'юабцдефгхийклмнопярстужвьызшэщчъ';
const rel = (c, cam) => TW.wdist(c, cam) * A;          // угол клетки относительно героини

// Камера по высоте: плавно за героиней.
function camera() {
  let y = null;
  return (g, dt) => { const h = g.hero, want = clamp(h.state === 'water' ? h.safe.r : h.y + 1.2, 3.2, g.H - 2.5); y = y === null || Math.abs(want - y) > 12 ? want : lerp(y, want, 1 - Math.exp(-dt * 5)); return y; };
}
// Что видно: уступы, двери, лифты, камушки, враги. Общее для обеих картинок.
function scene(g) {
  const cam = g.hero.x, items = [];
  for (let r = 0; r < g.H; r++) for (let c = 0; c < W; c++) {
    const v = g.tile(c, r), th = rel(c, cam);
    if (v === TW.LEDGE || v === TW.DOOR || v === TW.EXIT || (v === TW.CRUMBLE && !g.gone(c, r))) items.push({ kind: v === TW.CRUMBLE ? 'crumble' : 'ledge', c, r, y: r, th });
    if (v === TW.DOOR || v === TW.EXIT) items.push({ kind: v === TW.EXIT ? 'exit' : 'door', c, r, th, wall: true });
  }
  for (const L of g.lifts) { const th = rel(L.c, cam); items.push({ kind: 'shaft', c: L.c, r: L.r0, r1: L.r1, th, wall: true }); items.push({ kind: 'lift', c: L.c, r: L.y, y: L.y, th }); }
  return { cam, items };
}

// ---------------- БК ----------------
function BKView(canvas, rom) {
  const g = canvas.getContext('2d'); canvas.width = canvas.height = 256;
  const img = g.createImageData(256, 256), px = new Uint32Array(img.data.buffer);
  const C = [0xff000000, 0xffff6040, 0xff00e000, 0xff2030ff], K = 0, B = 1, G = 2, R = 3;
  const put = (x, y, c) => { x |= 0; y |= 0; if (x >= 0 && x < 256 && y >= 0 && y < 256) px[y * 256 + x] = C[c]; };
  const rect = (x0, y0, x1, y1, c, dither) => { for (let y = Math.max(0, y0 | 0); y < Math.min(256, y1); y++) for (let x = Math.max(0, x0 | 0); x < Math.min(256, x1); x++) if (!dither || (x + y) % 2) put(x, y, c); };
  const glyph = ch => { const lo = KOI.indexOf(ch), up = KOI.toUpperCase().indexOf(ch), c = ch.charCodeAt(0); return 0x141e + (lo >= 0 ? 0xc0 + lo - 48 : up >= 0 ? 0xe0 + up - 48 : c >= 32 && c < 128 ? c - 16 : 16) * 10; };
  const text = (s, x, y, c) => { for (const ch of s) { const a = glyph(ch); for (let j = 0; j < 10; j++) for (let i = 0; i < 8; i++) if (rom[a + j] >> i & 1) put(x + i, y + j, c); x += 8; } };
  const HERO = ['..RRR..', '.RRRRRR', '..GGG..', '..GGK..', '..GGG..', '.RRRRR.', 'G.RRR.G', '..RRR..', '..B.B..', '..B.B..', '.BB.BB.'];
  const HERO2 = ['..RRR..', '.RRRRRR', '..GGG..', '..GGK..', 'G.GGG.G', '.RRRRR.', '..RRR..', '..RRR..', '.B...B.', 'B.....B', '.......'];
  const sprite = (s, x, y, face) => s.forEach((row, j) => [...row].forEach((ch, i) => { const v = '.KBGR'.indexOf(ch) - 1; if (v >= 0) put(face > 0 ? x + i - 3 : x + 3 - i, y - s.length + j, v); }));
  const cam = camera(), CX = 128, RR = 62, D = 16, RH = 16, BY = 168, stars = Array.from({ length: 50 }, (_, i) => [hash(i, 1) * 256 * 4, hash(i, 2) * 230]);
  let last = 0;
  function draw(game, t, o = {}) {
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    const cy = cam(game, dt), Y = r => BY - (r - cy) * RH, { cam: ca, items } = scene(game), yw = Y(-0.6), top = Y(game.H);
    px.fill(C[K]);
    for (const [x, y] of stars) put(((x - ca * 20) % 256 + 256) % 256, y + (cy * 2) % 20, B);
    for (let y = Math.max(12, yw | 0); y < 256; y++) for (let x = 0; x < 256; x++) if ((y - yw) % 6 < 1 ? (x + (t / 80 | 0)) % 8 < 5 : (x + y) % 2 === 0) put(x, y, B);
    const ledge = it => {
      if (it.kind === 'crumble' && (t / 120 | 0) % 2 && game.crumble.get(it.r * W + it.c)?.stood > 0) return;
      const a0 = it.th - A / 2, a1 = it.th + A / 2, y = Y(it.y), c = it.kind === 'lift' ? B : G;
      const x0 = CX + (RR + D) * Math.sin(clamp(a0, -Math.PI / 2, Math.PI / 2)), x1 = CX + (RR + D) * Math.sin(clamp(a1, -Math.PI / 2, Math.PI / 2));
      rect(Math.min(x0, x1), y, Math.max(x0, x1), y + 4, c, it.kind === 'crumble');
      if (Math.sin(a0) > 0) rect(CX + RR * Math.sin(a0), y, CX + (RR + D) * Math.sin(a0), y + 4, c, true);
      if (Math.sin(a1) < 0) rect(CX + (RR + D) * Math.sin(a1), y, CX + RR * Math.sin(a1), y + 4, c, true);
    };
    const solidItems = items.filter(i => !i.wall);
    for (const it of solidItems) if (Math.cos(it.th) < 0) ledge(it);
    // тело башни: кирпичи
    for (let x = CX - RR; x < CX + RR; x++) {
      const s = (x + 0.5 - CX) / RR, th = Math.asin(clamp(s, -1, 1)), col = ca + th / A, cw = RR * A * Math.cos(th), shade = Math.cos(th) < 0.4;
      for (let y = Math.max(12, top | 0); y < Math.min(256, yw); y++) {
        const wy = (BY - y) / RH + cy, course = Math.floor(wy * 2), f = col + 0.5 + (course & 1) * 0.5;
        const mortar = (wy * 2 - course) < 0.13 || Math.abs(f - Math.round(f)) * cw < 0.6;
        if (!mortar && (!shade || (x + y) % 2)) put(x, y, R);
      }
    }
    for (let i = 0; i < W; i += 2) { const th = rel(i, ca); if (Math.cos(th) > 0) { const x0 = CX + RR * Math.sin(th - A / 2), x1 = CX + RR * Math.sin(th + A / 2); rect(Math.min(x0, x1), top - 6, Math.max(x0, x1), top, R); } }
    for (const it of items) if (it.wall && Math.cos(it.th) > 0.2) {
      const x0 = CX + RR * Math.sin(it.th - A * 0.3), x1 = CX + RR * Math.sin(it.th + A * 0.3);
      if (it.kind === 'shaft') { const xm = CX + RR * Math.sin(it.th); rect(xm - 1, Y(it.r1 + 1), xm + 2, Y(it.r), K); continue; }
      rect(x0, Y(it.r + 1.2), x1, Y(it.r), it.kind === 'exit' ? ((t / 250 | 0) % 2 ? G : R) : K);
      if (it.kind === 'door') { rect(x0 - 1, Y(it.r + 1.2) - 1, x1 + 1, Y(it.r + 1.2), B); rect(x0 - 1, Y(it.r + 1.2), x0, Y(it.r), B); rect(x1, Y(it.r + 1.2), x1 + 1, Y(it.r), B); }
    }
    solidItems.filter(i => Math.cos(i.th) >= 0).sort((a, b) => Math.cos(a.th) - Math.cos(b.th)).forEach(ledge);
    for (const k of game.gems) { const c = k % W, r = k / W | 0, th = rel(c, ca); if (Math.cos(th) > 0.3) { const x = CX + (RR + D / 2) * Math.sin(th), y = Y(r) - 5 + Math.sin(t / 200 + c) * 1.5; put(x, y - 2, R); rect(x - 1, y - 1, x + 2, y + 1, R); put(x, y + 1, R); } }
    if (o.hint) o.hint.slice(0, 6).forEach((p, i) => { const th = rel(p.c, ca); if (Math.cos(th) > 0 && (t / 150 + i) % 3 < 2) rect(CX + (RR + D / 2) * Math.sin(th) - 1, Y(p.r) - 3, CX + (RR + D / 2) * Math.sin(th) + 2, Y(p.r) - 1, G); });
    for (const e of game.enemies()) if (e.alive) {
      const th = rel(e.x, ca); if (Math.cos(th) < 0.05) continue;
      if (e.kind === 'ball') { const x = CX + (RR + D / 2) * Math.sin(th), y = Y(e.r) - 4; for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (i * i + j * j <= 10) put(x + i, y + j, (i + j + (t / 100 | 0)) % 3 ? B : G); }
      else { const x = CX + (RR + D * 1.4) * Math.sin(th), y = Y(e.y + 0.4), f = (t / 150 | 0) % 2; for (let i = -4; i <= 4; i++) put(x + i, y - (f ? Math.abs(i) / 2 : -Math.abs(i) / 3), G); put(x, y + 1, R); }
    }
    for (const s of game.shots) { const th = rel(s.x, ca); if (Math.cos(th) > 0) rect(CX + (RR + D) * Math.sin(th) - 1, Y(s.y) - 1, CX + (RR + D) * Math.sin(th) + 1, Y(s.y) + 1, G); }
    const h = game.hero;
    if (h.state === 'water') { if (h.t < 0.5) for (let i = 0; i < 6; i++) put(CX - 6 + i * 2 + hash(i, t / 50 | 0) * 2, yw - 3 - hash(i, 3) * 8 * h.t * 2, G); }
    else if (h.state !== 'door' && !(h.inv > 0 && (t / 80 | 0) % 2)) {
      const air = h.state === 'fall' || (h.state === 'move' && h.move.n === 2) || h.state === 'win' && (t / 300 | 0) % 2;
      sprite(air || (h.state === 'move' && (h.t / h.dur * 2 | 0) % 2) ? HERO2 : HERO, CX, Y(h.y) + 1, h.face);
    }
    rect(0, 0, 256, 12, K);
    text(String(game.score).padStart(5, '0'), 2, 1, G);
    text(o.title || '', 128 - (o.title || '').length * 4, 1, R);
    if (!game.kid) { text(String(Math.max(0, Math.ceil(game.time))), 200, 1, B); for (let i = 0; i < game.lives; i++) rect(240 + i * 5 - 5, 4, 243 + i * 5 - 5, 8, R); }
    const bar = 230 * clamp(h.y / (game.H - 1), 0, 1); rect(252, 14, 254, 244, B, true); rect(251, 244 - bar - 2, 255, 244 - bar, G);
    if (o.banner) { rect(0, 104, 256, 124, K); text(o.banner, 128 - o.banner.length * 4, 109, (t / 300 | 0) % 2 ? G : R); }
    g.putImageData(img, 0, 0);
  }
  return { draw, events() {} };
}

// ---------------- HD ----------------
const VW = 1200, VH = 900, CX = 600, R = 236, D = 84, RH = 60, BY = 560;
const HUE = [[184, 92, 70], [120, 128, 150], [176, 128, 84], [150, 96, 140], [96, 132, 110]];   // цвет камня у каждой башни
function HDView(canvas) {
  const g = canvas.getContext('2d'), cam = camera();
  let k = 1, last = 0, parts = [], walk = 0, pops = [];
  const grad = (x0, y0, x1, y1, ...cs) => { const f = g.createLinearGradient(x0, y0, x1, y1); cs.forEach((c, i) => f.addColorStop(i / (cs.length - 1), c)); return f; };
  const ell = (x, y, a, b, f) => { g.beginPath(); g.ellipse(x, y, a, b, 0, 0, TAU); g.fillStyle = f; g.fill(); };
  const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
  const line = (w, c, ...p) => { g.lineWidth = w; g.strokeStyle = c; g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
  const limb = (w, c, ...p) => { g.lineCap = g.lineJoin = 'round'; line(w, c, ...p); g.lineCap = 'butt'; };
  const rgb = (c, l, a = 1) => `rgba(${c[0] * l | 0},${c[1] * l | 0},${c[2] * l | 0},${a})`;
  const glows = {};
  function glow(x, y, r, c, a) {
    let s = glows[c]; if (!s) { s = glows[c] = document.createElement('canvas'); s.width = s.height = 128; const q = s.getContext('2d'), f = q.createRadialGradient(64, 64, 0, 64, 64, 64); f.addColorStop(0, `rgba(${c},1)`); f.addColorStop(0.3, `rgba(${c},.4)`); f.addColorStop(1, `rgba(${c},0)`); q.fillStyle = f; q.fillRect(0, 0, 128, 128); }
    g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = clamp(a, 0, 1); g.drawImage(s, x - r, y - r, 2 * r, 2 * r); g.restore();
  }
  function burst(x, y, n, colors, o = {}) {
    for (let i = 0; i < n && parts.length < 600; i++) {
      const a = o.up ? -Math.PI / 2 + (Math.random() - 0.5) * (o.spread || 2) : Math.random() * TAU, v = (o.v || 240) * (0.3 + Math.random());
      parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: o.g ?? 600, life: 0, max: (o.life || 1) * (0.5 + Math.random() * 0.8), s: (o.s || 5) * (0.5 + Math.random()), c: colors[Math.random() * colors.length | 0], star: o.star });
    }
  }
  let Yf = r => r, cur = null;
  const at = (c, r) => ({ x: CX + (R + D / 2) * Math.sin(rel(c, cur.hero.x)), y: Yf(r) });
  function events(evs) {
    if (!cur) return;
    const h = cur.hero, hx = CX, hy = Yf(h.y);
    for (const e of evs) {
      if (e.type === 'gem') { burst(hx, hy - 50, 18, ['#fff6a0', '#ff9ad8', '#9af0ff'], { v: 260, g: 200, s: 4, star: true }); pops.push({ txt: '+100', x: hx, y: hy - 90, t: 0 }); }
      if (e.type === 'pop') { const p = at(e.e.x, e.e.kind === 'ball' ? e.e.r : e.e.y); burst(p.x, p.y - 20, 26, ['#ff6a6a', '#ffd84a', '#6aff8a', '#6ad8ff', '#d86aff'], { v: 320, s: 5, life: 1.2 }); pops.push({ txt: '+250', x: p.x, y: p.y - 60, t: 0 }); }
      if (e.type === 'splash') { const yw = Yf(-0.6); burst(hx, yw, 40, ['#d8f4ff', '#8cd8ff', '#ffffff'], { up: true, spread: 1.2, v: 420, g: 900, s: 4.5 }); }
      if (e.type === 'crumble') { const p = at(e.c, e.r); burst(p.x, p.y + 8, 22, ['#c8a878', '#8a6a48', '#e8d0a0'], { v: 120, g: 900, s: 5, life: 1.4 }); }
      if (e.type === 'land' && e.hard) burst(hx, hy, 12, ['rgba(230,220,200,.7)'], { up: true, spread: 3, v: 120, g: 200, s: 6, life: 0.6 });
      if (e.type === 'hit') burst(hx, hy - 50, 12, ['#ffe860', '#ffffff'], { v: 200, g: 0, s: 4, star: true, life: 0.7 });
      if (e.type === 'rescue') burst(hx, hy - 30, 30, ['#bff0ff', '#ffffff'], { v: 160, g: -80, s: 6, life: 1.2 });
      if (e.type === 'win') for (let i = 0; i < 5; i++) setTimeout(() => burst(CX + (Math.random() - 0.5) * 700, 150 + Math.random() * 250, 60, ['#ff6a6a', '#ffd84a', '#6aff8a', '#6ad8ff', '#d86aff', '#ffffff'], { v: 340, g: 220, s: 4, star: true, life: 1.8 }), i * 420);
    }
  }
  function sky(q, cy, H, t, ca) {
    g.fillStyle = grad(0, 0, 0, VH, '#ff9e7a', '#ffc89a', '#ffe2b8'); g.fillRect(0, 0, VW, VH);
    g.globalAlpha = q; g.fillStyle = grad(0, 0, 0, VH, '#060a26', '#1a1850', '#4a3a7a'); g.fillRect(0, 0, VW, VH); g.globalAlpha = 1;
    if (q > 0.15) for (let i = 0; i < 90; i++) { const x = ((hash(i, 3) * VW * 2 - ca * 22) % VW + VW) % VW, y = hash(i, 4) * VH * 0.9; g.globalAlpha = (q - 0.15) * (0.5 + 0.5 * Math.sin(t / 500 + i)); ell(x, y, 1.3 + hash(i, 5) * 1.2, 1.3 + hash(i, 5) * 1.2, '#fff'); }
    g.globalAlpha = 1;
    const yw = Yf(-0.6), sx = ((900 - ca * 18) % (VW + 400) + VW + 400) % (VW + 400) - 200;
    glow(sx, yw - 70, 260, '255,220,150', 0.7 * (1 - q)); ell(sx, yw - 70, 46, 46, `rgba(255,236,190,${1 - q * 0.7})`);
    for (let i = 0; i < 7; i++) {
      const x = ((hash(i, 9) * VW * 1.6 - ca * (14 + i * 3)) % (VW + 500) + VW + 500) % (VW + 500) - 250, y = 80 + hash(i, 10) * 420 + (cy * RH * 0.25) % 900;
      g.globalAlpha = 0.5 + 0.3 * (1 - q); for (let j = 0; j < 4; j++) ell(x + j * 46 - 70, y - (j % 2) * 18, 70 - Math.abs(j - 1.5) * 12, 26, q > 0.5 ? '#3a3a70' : '#fff4ec'); g.globalAlpha = 1;
    }
    if (yw < VH) {
      g.fillStyle = q > 0.5 ? '#1a1a40' : '#8a6a8a';
      g.beginPath(); g.moveTo(0, yw); for (let x = 0; x <= VW; x += 40) { const u = ((x + ca * 10) / 300); g.lineTo(x, yw - 18 - Math.max(0, Math.sin(u) * 40 + Math.sin(u * 2.7) * 16)); } g.lineTo(VW, yw); g.fill();
      g.fillStyle = grad(0, yw, 0, VH, q > 0.5 ? '#1a3a7a' : '#4aa0d8', '#0a2a5a'); g.fillRect(0, yw, VW, VH - yw);
      for (let i = 0; i < 26; i++) { const y = yw + 8 + i * i * 1.3, x0 = ((hash(i, 2) * VW + t / 30 * (1 + i % 3) - ca * 30) % VW + VW) % VW; g.globalAlpha = 0.25; line(2, '#d8f4ff', x0, y, x0 + 60 + i * 6, y); g.globalAlpha = 1; }
      g.globalAlpha = 0.28; for (let y = yw; y < Math.min(VH, yw + 260); y += 8) { const w = Math.sin(y / 9 + t / 300) * 10; g.fillStyle = '#2a2040'; g.fillRect(CX - R + w, y, 2 * R, 6); } g.globalAlpha = 1;
      for (let i = 0; i < 18; i++) { const y = yw + 6 + hash(i, 7) * 160, w = 10 + hash(i, 8) * 40; g.globalAlpha = 0.5 * (0.5 + 0.5 * Math.sin(t / 200 + i)); line(2, '#fff6d8', sx - w + Math.sin(i + t / 400) * 30, y, sx + w + Math.sin(i + t / 400) * 30, y); } g.globalAlpha = 1;
    }
  }
  function ledge(it, hue, t, game) {
    const a0 = it.th - A / 2, a1 = it.th + A / 2, y = Yf(it.y), T = 24, mid = Math.cos(it.th + 0.5);
    let shake = 0; if (it.kind === 'crumble') { const s = game.crumble.get(it.r * W + it.c); if (s && s.stood > 0) shake = Math.sin(t / 25) * 2.5; }
    const x0 = CX + (R + D) * Math.sin(clamp(a0, -Math.PI / 2, Math.PI / 2)) + shake, x1 = CX + (R + D) * Math.sin(clamp(a1, -Math.PI / 2, Math.PI / 2)) + shake;
    const base = it.kind === 'lift' ? [230, 180, 80] : it.kind === 'crumble' ? [214, 180, 130] : [200, 196, 180], l = 0.55 + 0.45 * Math.max(0, mid);
    if (Math.sin(a0) > 0) { g.fillStyle = rgb(base, l * 0.55); g.fillRect(CX + R * Math.sin(a0), y, (R + D) * Math.sin(a0) - R * Math.sin(a0), T); }
    if (Math.sin(a1) < 0) { g.fillStyle = rgb(base, l * 0.55); g.fillRect(CX + (R + D) * Math.sin(a1), y, R * Math.sin(a1) - (R + D) * Math.sin(a1), T); }
    if (x1 - x0 < 0.5) return;
    g.fillStyle = grad(0, y, 0, y + T, rgb(base, l * 1.1), rgb(base, l * 0.8), rgb(base, l * 0.55)); rr(x0, y, x1 - x0, T, 4); g.fill();
    g.fillStyle = it.kind === 'lift' ? 'rgba(255,250,200,.8)' : it.kind === 'crumble' ? 'rgba(255,240,200,.6)' : 'rgba(150,230,120,.85)'; g.fillRect(x0 + 1, y, x1 - x0 - 2, 5); g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(x0 + 2, y + T, x1 - x0 - 4, 5);
    if (it.kind === 'crumble') { g.strokeStyle = 'rgba(70,40,20,.7)'; g.lineWidth = 1.4; g.beginPath(); for (let i = 1; i < 4; i++) { const xx = lerp(x0, x1, i / 4) + (hash(it.c, i) - 0.5) * 8; g.moveTo(xx, y + 2); g.lineTo(xx + 4, y + 9); g.lineTo(xx - 2, y + T); } g.stroke(); }
    if (it.kind === 'lift') { line(2, 'rgba(90,60,20,.8)', x0 + 6, y + T / 2, x1 - 6, y + T / 2); for (const xx of [lerp(x0, x1, 0.25), lerp(x0, x1, 0.75)]) line(1.5, 'rgba(60,50,40,.8)', xx, y, xx, y - 40); }
    else if (it.kind === 'ledge' && hash(it.c, it.r) < 0.35) { g.fillStyle = 'rgba(120,200,90,.8)'; for (let i = 0; i < 4; i++) { const xx = lerp(x0, x1, hash(it.c * 7 + i, it.r)); g.beginPath(); g.moveTo(xx, y + 3); g.quadraticCurveTo(xx + 2, y + 9 + hash(i, it.c) * 8, xx, y + 12 + hash(i, it.r) * 8); g.lineTo(xx + 2, y + 3); g.fill(); } }
  }
  function body(game, ca, cy, top, yw, hue, t) {
    const c0 = Math.max(0, top), c1 = Math.min(VH, yw), glowUp = game.won ? (game.hero.t * 1.2) * game.H : -1;
    if (c1 <= c0) return;
    g.fillStyle = rgb(hue, 0.28); g.fillRect(CX - R, c0, 2 * R, c1 - c0);
    const r0 = Math.floor(cy - (c1 - BY) / RH) - 1, r1 = Math.ceil(cy + (BY - c0) / RH) + 1, ch = RH / 2;
    for (let wr = Math.max(-1, r0) * 2; wr < Math.min(game.H, r1) * 2; wr++) {
      const y1 = Yf(wr / 2), y0 = y1 - ch; if (y1 < c0 || y0 > c1) continue;
      for (let b = 0; b < W; b++) {
        const th = rel(b + (wr & 1) * 0.5, ca), a0 = clamp(th - A / 2, -Math.PI / 2, Math.PI / 2), a1 = clamp(th + A / 2, -Math.PI / 2, Math.PI / 2);
        if (a1 - a0 < 0.01) continue;
        const x0 = CX + R * Math.sin(a0), x1 = CX + R * Math.sin(a1), l = (0.42 + 0.58 * Math.max(0, Math.cos((a0 + a1) / 2 + 0.5))) * (0.9 + hash(b, wr) * 0.18);
        const lit = glowUp > 0 && wr / 2 < glowUp ? 0.35 * clamp((glowUp - wr / 2) / 4, 0, 1) : 0;
        g.fillStyle = rgb(hue.map(v => v + (255 - v) * lit), l); g.fillRect(x0 + 1.2, Math.max(c0, y0 + 1.2), x1 - x0 - 2.4, Math.min(c1, y1 - 1.2) - Math.max(c0, y0 + 1.2));
        if (x1 - x0 > 6) { g.fillStyle = rgb([255, 255, 255], 1, 0.12 * l); g.fillRect(x0 + 1.2, y0 + 1.2, x1 - x0 - 2.4, 2.5); }
      }
    }
    g.fillStyle = grad(CX - R, 0, CX + R, 0, 'rgba(0,0,20,.55)', 'rgba(0,0,0,0)', 'rgba(255,250,230,.08)', 'rgba(0,0,0,0)', 'rgba(0,0,20,.35)', 'rgba(0,0,20,.7)'); g.fillRect(CX - R, c0, 2 * R, c1 - c0);
    if (top > -40) for (let b = 0; b < W; b += 2) {                   // зубцы наверху
      const th = rel(b, ca), a0 = clamp(th - A / 2, -Math.PI / 2, Math.PI / 2), a1 = clamp(th + A / 2, -Math.PI / 2, Math.PI / 2); if (a1 - a0 < 0.01) continue;
      const x0 = CX + R * Math.sin(a0), x1 = CX + R * Math.sin(a1); g.fillStyle = rgb(hue, 0.4 + 0.6 * Math.max(0, Math.cos(th + 0.5))); g.fillRect(x0, top - 34, x1 - x0, 34);
    }
  }
  function wall(it, ca, t, hue) {
    const c = Math.cos(it.th); if (c < 0.12) return;
    if (it.kind === 'shaft') { const xm = CX + R * Math.sin(it.th), w = R * A * 0.42 * c; g.fillStyle = 'rgba(20,10,10,.55)'; g.fillRect(xm - w / 2, Yf(it.r1 + 1.2), w, Yf(it.r) - Yf(it.r1 + 1.2)); line(2, 'rgba(255,220,140,.35)', xm, Yf(it.r1 + 1.2), xm, Yf(it.r)); return; }
    const x0 = CX + R * Math.sin(it.th - A * 0.32), x1 = CX + R * Math.sin(it.th + A * 0.32), yb = Yf(it.r), yt = Yf(it.r + 1.35), w = x1 - x0;
    const arch = () => { g.beginPath(); g.moveTo(x0, yb); g.lineTo(x0, yt + w / 2); g.ellipse((x0 + x1) / 2, yt + w / 2, w / 2, w / 2, 0, Math.PI, 0); g.lineTo(x1, yb); g.closePath(); };
    g.lineWidth = 6; g.strokeStyle = rgb(hue, 1.25 * (0.5 + 0.5 * c)); arch(); g.stroke();
    if (it.kind === 'exit') { arch(); g.fillStyle = grad(0, yt, 0, yb, '#fffbe0', '#ffd860', '#ff9a30'); g.fill(); glow((x0 + x1) / 2, (yt + yb) / 2, 120, '255,220,120', 0.6 + 0.3 * Math.sin(t / 200)); line(3, '#6a4a2a', x1 + 8, yt - 10, x1 + 8, yt - 80); g.fillStyle = '#ff4a5a'; g.beginPath(); g.moveTo(x1 + 9, yt - 80); g.quadraticCurveTo(x1 + 40, yt - 72 + Math.sin(t / 150) * 4, x1 + 60, yt - 66); g.lineTo(x1 + 9, yt - 52); g.fill(); }
    else { arch(); g.fillStyle = grad(0, yt, 0, yb, '#1a0c06', '#2e1a10'); g.fill(); }
  }
  function gem(x, y, t, s) {
    const b = Math.sin(t / 260 + x) * 5; glow(x, y + b, 40 * s, '255,140,220', 0.5);
    g.save(); g.translate(x, y + b); g.scale(s, s); g.beginPath(); g.moveTo(0, -13); g.lineTo(11, -3); g.lineTo(0, 13); g.lineTo(-11, -3); g.closePath();
    g.fillStyle = grad(-11, -13, 11, 13, '#ffe0f4', '#ff5ab0', '#a01a70'); g.fill(); g.fillStyle = 'rgba(255,255,255,.7)'; g.beginPath(); g.moveTo(0, -13); g.lineTo(-11, -3); g.lineTo(-3, -3); g.fill(); g.restore();
    if ((t / 300 + x) % 7 < 0.4) { line(1.5, '#fff', x - 8, y - 12 + b, x + 8, y - 12 + b); line(1.5, '#fff', x, y - 20 + b, x, y - 4 + b); }
  }
  function ball(e, x, y, t, s) {
    const rot = e.x * 3.2;
    g.save(); g.translate(x, y); g.scale(s, s);
    ell(0, 22, 18, 4, 'rgba(0,0,0,.25)');
    g.beginPath(); g.arc(0, 0, 20, 0, TAU); g.fillStyle = grad(-14, -16, 14, 18, '#a8f0ff', '#3a9aff', '#1a3a9a'); g.fill();
    g.save(); g.clip(); g.fillStyle = 'rgba(255,240,120,.85)'; for (let i = 0; i < 3; i++) { const a = rot + i * TAU / 3; g.beginPath(); g.ellipse(Math.cos(a) * 12, 0, 4.5, 22, 0, 0, TAU); g.fill(); } g.restore();
    const d = e.dir; ell(4 * d - 5, -4, 4.4, 5.2, '#fff'); ell(4 * d + 5, -4, 4.4, 5.2, '#fff'); ell(6 * d - 5, -3, 2, 2.6, '#1a1a3a'); ell(6 * d + 5, -3, 2, 2.6, '#1a1a3a');
    g.strokeStyle = '#1a1a3a'; g.lineWidth = 1.6; g.beginPath(); g.arc(4 * d, 6, 5, 0.2, Math.PI - 0.2); g.stroke();
    ell(-9, -11, 5, 3, 'rgba(255,255,255,.6)'); g.restore();
  }
  function bird(e, x, y, t, s) {
    const f = Math.sin(t / 90 + e.c0) * 0.9;
    g.save(); g.translate(x, y); g.scale(s * e.dir, s);
    g.fillStyle = '#f4f4f8'; g.beginPath(); g.ellipse(0, 0, 20, 9, 0, 0, TAU); g.fill();
    g.fillStyle = '#d8d8e8'; g.beginPath(); g.moveTo(-4, -2); g.quadraticCurveTo(-14, -26 * f, -30, -30 * f); g.quadraticCurveTo(-12, -6, 6, -2); g.fill();
    g.fillStyle = '#5a5a70'; g.beginPath(); g.moveTo(-26, -26 * f); g.lineTo(-31, -30 * f); g.lineTo(-20, -18 * f); g.fill();
    ell(16, -4, 7.5, 7, '#f4f4f8'); g.fillStyle = '#ffa020'; g.beginPath(); g.moveTo(22, -4); g.lineTo(32, -1); g.lineTo(22, 1); g.fill(); ell(18, -6, 1.6, 1.8, '#1a1a2a');
    g.fillStyle = '#e8e8f0'; g.beginPath(); g.moveTo(-18, 0); g.lineTo(-30, -6); g.lineTo(-30, 6); g.fill(); g.restore();
  }
  function heroine(h, x, y, t, dt) {                  // та же девочка, что в HD-«Кладе»
    const S = 2.5, moving = h.state === 'move' && h.move.n === 1, air = h.state === 'fall' || (h.state === 'move' && h.move.n === 2), cheer = h.state === 'win';
    if (moving) walk += dt * 13; const s = Math.sin(walk), bob = moving ? Math.abs(Math.cos(walk)) * 1.3 : cheer ? Math.abs(Math.sin(t / 160)) * 6 : Math.sin(t / 420) * 0.4;
    const skin = '#ffd2a8', red = '#f0382c', dark = '#a81c20', boot = '#5a3420';
    if (!air) ell(x, y, 26, 5, 'rgba(0,0,0,.35)');
    g.save(); g.translate(x, y - bob * S); g.scale(S * h.face, S); g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 4;
    const legs = moving ? s * 4.4 : 0, wind = Math.sin(t / (moving ? 90 : 380));
    limb(3.2, dark, -1.5, -7, -1.5 - legs * 0.6, -4, (air ? -4 : -1.8) - legs, -1.4); ell((air ? -3.4 : -1) - legs, -1, 2.5, 1.5, boot);
    const tail = air ? -8 : moving ? -0.5 : 2.5;
    limb(3, '#7a4420', -4.5, -17, -8, -16 + tail * 0.4 + wind * 0.6, -10.4 + (moving ? -1 : 1.6), -13.5 + tail + wind);
    g.fillStyle = '#d89a3c'; rr(-7, -13.5, 4.5, 7.6, 1.6); g.fill();
    g.fillStyle = grad(0, -14, 0, -5, '#ff5a44', red, dark); rr(-4, -14, 8, 9, 3); g.fill(); g.fillStyle = '#ffd24a'; g.fillRect(-4, -7.3, 8, 1.4);
    limb(3.2, red, 1.5, -7, 1.5 + legs * 0.6 + 0.8, -4, (air ? 4 : 1.8) + legs, -1.4); ell((air ? 4.6 : 2.8) + legs, -1, 2.5, 1.5, boot);
    ell(0.8, -18, 5.4, 5.2, skin);
    g.shadowBlur = 0;
    if (t % 3400 < 110) { g.fillStyle = '#2a1810'; g.fillRect(2, -17.8, 3.2, 0.8); } else { ell(2.4, -17.8, 0.95, 1.5, '#2a1810'); ell(5, -17.8, 0.85, 1.4, '#2a1810'); ell(2.7, -18.4, 0.35, 0.45, '#fff'); ell(5.2, -18.4, 0.3, 0.4, '#fff'); }
    ell(1.6, -15.6, 1.1, 0.7, 'rgba(255,110,100,.55)'); g.strokeStyle = '#a84838'; g.lineWidth = 0.8; g.beginPath(); if (air) g.ellipse(4, -15, 0.9, 1.2, 0, 0, TAU); else g.arc(3.9, -16, 1.4, 0.3, 2.5); g.stroke();
    g.fillStyle = grad(0, -25, 0, -18, '#ff8a6a', red); g.beginPath(); g.arc(0.6, -19, 6, Math.PI * 1.02, Math.PI * 1.98); g.fill(); g.fillStyle = dark; rr(-5.8, -20, 14, 1.8, 0.9); g.fill(); ell(5.6, -22, 1.9, 1.9, '#fff6c0');
    if (air || cheer) { limb(2.8, red, -1, -12, -5, -16, -6, -20); limb(2.8, red, 1, -12, 6, -15, 7.5, -19); }
    else limb(2.8, red, 0, -12, 1 - legs * 0.5, -9, 2.6 - legs * 0.8, -7.4);
    g.fillStyle = '#ffd24a'; rr(-3.6, -14.4, 7.6, 2.2, 1.1); g.fill();
    g.restore();
  }
  function big(txt, x, y, size, color) { g.font = `800 ${size}px "Avenir Next","Trebuchet MS",system-ui,sans-serif`; g.textAlign = 'center'; g.lineWidth = size / 6; g.strokeStyle = 'rgba(20,10,40,.75)'; g.strokeText(txt, x, y); g.fillStyle = color; g.fillText(txt, x, y); }
  function draw(game, t, o = {}) {
    const dt = Math.min(0.05, (t - last) / 1000); last = t; cur = game;
    const nk = canvas.width / VW; if (nk !== k) k = nk; g.setTransform(k, 0, 0, k, 0, 0);
    const cy = cam(game, dt), hue = HUE[game.level % HUE.length]; Yf = r => BY - (r - cy) * RH;
    const { cam: ca, items } = scene(game), yw = Yf(-0.6), top = Yf(game.H), q = clamp((cy - 4) / 34, 0, 0.92);
    sky(q, cy, game.H, t, ca);
    const solid = items.filter(i => !i.wall), front = [];
    for (const it of solid) if (Math.cos(it.th) < 0) ledge(it, hue, t, game); else front.push(it);
    const actors = [];
    for (const e of game.enemies()) if (e.alive) {
      const th = rel(e.x, ca), c = Math.cos(th), s = 0.75 + 0.25 * c;
      const f = e.kind === 'ball' ? () => ball(e, CX + (R + D * 0.55) * Math.sin(th), Yf(e.r) - 20 * s, t, s) : () => bird(e, CX + (R + D * 1.5) * Math.sin(th), Yf(e.y + 0.5), t, s);
      (c < 0 ? f : actors.push({ z: c, f })) && c < 0 && f();
    }
    body(game, ca, cy, top, yw, hue, t);
    for (const it of items) if (it.wall) wall(it, ca, t, hue);
    front.sort((a, b) => Math.cos(a.th) - Math.cos(b.th)).forEach(it => ledge(it, hue, t, game));
    for (const kk of game.gems) { const c = kk % W, r = kk / W | 0, th = rel(c, ca), cs = Math.cos(th); if (cs > 0.15) gem(CX + (R + D / 2) * Math.sin(th), Yf(r) - 30, t, 0.6 + 0.4 * cs); }
    if (o.hint) o.hint.slice(0, 7).forEach((p, i) => { const th = rel(p.c, ca); if (Math.cos(th) > 0.1) { const a = 0.85 - i * 0.1 + 0.15 * Math.sin(t / 150 - i); glow(CX + (R + D / 2) * Math.sin(th), Yf(p.r) - 10, 34, '140,255,200', a); ell(CX + (R + D / 2) * Math.sin(th), Yf(p.r) - 8, 7, 4, `rgba(220,255,240,${a})`); } });
    const h = game.hero;
    if (h.state === 'door') glow(CX, Yf(h.y) - 40, 110, '255,200,120', 0.4);
    else if (h.state !== 'water' && !(h.inv > 0 && (t / 90 | 0) % 2)) actors.push({ z: 1.01, f: () => heroine(h, CX, Yf(h.y), t, dt) });
    if (h.state === 'water' && h.t > 0.5) { const u = (h.t - 0.5) / 0.9, bx = CX, by = lerp(yw, Yf(h.safe.r) - 40, u); ell(bx, by, 34, 34, 'rgba(190,240,255,.35)'); g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 2; g.stroke(); }
    for (const s of game.shots) { const th = rel(s.x, ca); if (Math.cos(th) > 0) actors.push({ z: 1.02, f: () => { const x = CX + (R + D) * Math.sin(th), y = Yf(s.y) - 4; glow(x, y, 30, '200,240,255', 0.9); ell(x, y, 7, 7, '#f4fcff'); } }); }
    actors.sort((a, b) => a.z - b.z).forEach(a => a.f());
    parts = parts.filter(p => (p.life += dt) < p.max);
    for (const p of parts) { p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; g.globalAlpha = 1 - (p.life / p.max) ** 2; g.fillStyle = p.c; if (p.star) { g.save(); g.translate(p.x, p.y); g.rotate(p.life * 6); g.fillRect(-p.s, -p.s / 4, 2 * p.s, p.s / 2); g.fillRect(-p.s / 4, -p.s, p.s / 2, 2 * p.s); g.restore(); } else { g.beginPath(); g.arc(p.x, p.y, p.s, 0, TAU); g.fill(); } }
    g.globalAlpha = 1;
    pops = pops.filter(p => (p.t += dt) < 1); for (const p of pops) { g.globalAlpha = 1 - p.t; big(p.txt, p.x, p.y - p.t * 50, 34, '#fff3a8'); } g.globalAlpha = 1;
    // HUD
    g.fillStyle = 'rgba(10,8,30,.45)'; rr(20, 18, 300, 64, 16); g.fill(); gem(56, 54, 0, 0.9); big(String(game.score), 190, 66, 40, '#fff3a8');
    big(o.title || '', CX, 66, 38, '#ffffff');
    if (!game.kid) {
      g.fillStyle = 'rgba(10,8,30,.45)'; rr(880, 18, 300, 64, 16); g.fill(); big(`⏱ ${Math.max(0, Math.ceil(game.time))}`, 960, 66, 34, game.time < 15 && (t / 300 | 0) % 2 ? '#ff6a6a' : '#ffffff');
      for (let i = 0; i < game.lives; i++) { const x = 1080 + i * 30, y = 48; g.fillStyle = '#ff4a5a'; g.beginPath(); g.moveTo(x, y + 10); g.bezierCurveTo(x - 20, y - 3, x - 10, y - 15, x, y - 5); g.bezierCurveTo(x + 10, y - 15, x + 20, y - 3, x, y + 10); g.fill(); }
    }
    const by0 = 130, by1 = 830, p = clamp(h.y / (game.H - 1), 0, 1);       // высота
    g.fillStyle = 'rgba(10,8,30,.4)'; rr(1150, by0, 16, by1 - by0, 8); g.fill(); g.fillStyle = grad(0, by1, 0, by0, '#5ad8ff', '#ffd860'); rr(1150, lerp(by1, by0, p), 16, (by1 - by0) * p, 8); g.fill();
    ell(1158, lerp(by1, by0, p), 13, 13, '#f0382c'); ell(1158, lerp(by1, by0, p) - 3, 9, 6, '#ff8a6a'); line(3, '#6a4a2a', 1158, by0 - 6, 1158, by0 - 40); g.fillStyle = '#ff4a5a'; g.beginPath(); g.moveTo(1159, by0 - 40); g.lineTo(1185, by0 - 32); g.lineTo(1159, by0 - 24); g.fill();
    if (o.banner) { g.fillStyle = 'rgba(10,8,30,.5)'; rr(CX - 400, 380, 800, 120, 30); g.fill(); big(o.banner, CX, 462, 60, '#fff3a8'); }
    const vg = g.createRadialGradient(CX, VH / 2, 420, CX, VH / 2, 820); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(10,0,30,.45)'); g.fillStyle = vg; g.fillRect(0, 0, VW, VH);
  }
  return { draw, events };
}
root.TowerView = { BKView, HDView };
})(this);
