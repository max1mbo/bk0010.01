// SPDX-License-Identifier: AGPL-3.0-or-later
// Картинки «Лабиринта»: терминал 15ИЭ для SP13, вид БК (256x256, 4 цвета, шрифт из ПЗУ) и HD.
(function (root) {
'use strict';
const MZ = root.Maze, TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;
const hash = (a, b = 0) => { let h = (a * 374761393 + b * 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
const KOI = 'юабцдефгхийклмнопярстужвьызшэщчъ';
// Где в ПЗУ Монитора БК лежит буква: 8x10 точек, латиница и КОИ-8.
const glyph = ch => { const lo = KOI.indexOf(ch), up = KOI.toUpperCase().indexOf(ch), c = ch.charCodeAt(0); return 0x141e + (lo >= 0 ? 0xc0 + lo - 48 : up >= 0 ? 0xe0 + up - 48 : c >= 32 && c < 128 ? c - 16 : 16) * 10; };

// ---------------- терминал 15ИЭ: 80x24, зелёный люминофор ----------------
function TermView(canvas, rom) {
  const W = 640, H = 240, g = canvas.getContext('2d'); canvas.width = W; canvas.height = H;
  const img = g.createImageData(W, H), px = new Uint32Array(img.data.buffer), ON = 0xff70ff90, DIM = 0xff103018, BG = 0xff040a05;
  const last = new Array(24).fill('');
  function draw(dvk) {
    let dirty = false;
    for (let y = 0; y < 24; y++) {
      const row = dvk.screen[y].join(''); if (row === last[y]) continue; last[y] = row; dirty = true;
      for (let x = 0; x < 80; x++) {
        const a = glyph(row[x] || ' ');
        for (let j = 0; j < 10; j++) { const b = rom[a + j], p = (y * 10 + j) * W + x * 8; for (let i = 0; i < 8; i++) px[p + i] = b >> i & 1 ? ON : j === 9 ? BG : (b >> (i - 1) & 1) && i ? DIM : BG; }
      }
    }
    if (dirty) g.putImageData(img, 0, 0);
  }
  return { draw, reset() { last.fill(null); } };
}

// ---------------- БК ----------------
function BKView(canvas, rom) {
  const g = canvas.getContext('2d'); canvas.width = canvas.height = 256;
  const img = g.createImageData(256, 256), px = new Uint32Array(img.data.buffer);
  const C = [0xff000000, 0xffff6040, 0xff00e000, 0xff2030ff], K = 0, B = 1, G = 2, R = 3;
  const put = (x, y, c) => { x |= 0; y |= 0; if (x >= 0 && x < 256 && y >= 0 && y < 256) px[y * 256 + x] = C[c]; };
  const rect = (x0, y0, x1, y1, c, dither) => { for (let y = Math.max(0, y0 | 0); y < Math.min(256, y1); y++) for (let x = Math.max(0, x0 | 0); x < Math.min(256, x1); x++) if (!dither || (x + y) % 2) put(x, y, c); };
  const text = (s, x, y, c) => { for (const ch of s) { const a = glyph(ch); for (let j = 0; j < 10; j++) for (let i = 0; i < 8; i++) if (rom[a + j] >> i & 1) put(x + i, y + j, c); x += 8; } };
  const HERO = ['..RRR..', '.RRRRR.', '..GGG..', '.RRRRR.', 'G.RRR.G', '..B.B..', '.BB.BB.'];
  const HERO2 = ['..RRR..', '.RRRRR.', '..GGG..', 'GRRRRRG', '..RRR..', '.B...B.', 'B.....B'];
  const FOE = ['B.....B', '.BBBBB.', 'BBRBRBB', 'BBBBBBB', '.BKKKB.', '.B...B.', 'BB...BB'];
  const FOE2 = ['B.....B', '.BBBBB.', 'BBRBRBB', 'BBBBBBB', '.BKKKB.', '.B...B.', '.BB.BB.'];
  const sprite = (s, x, y, face, recolor) => s.forEach((row, j) => [...row].forEach((ch, i) => { let v = '.KBGR'.indexOf(ch) - 1; if (v < 0) return; if (recolor) v = recolor(v, i, j); if (v >= 0) put(face > 0 ? x + i - 3 : x + 3 - i, y + j - 3, v); }));
  function draw(game, t, o = {}) {
    px.fill(C[K]);
    const T = Math.floor(Math.min(256 / game.W, 244 / game.H)), m = T >> 1, ox = 128 - game.W * T / 2 | 0, oy = 12 + ((244 - game.H * T) >> 1), wall = (x, y) => game.at(x, y) === MZ.WALL && y >= 0 && y < game.H;
    for (let y = 0; y < game.H; y++) for (let x = 0; x < game.W; x++) {
      const v = game.g[y * game.W + x], X = ox + x * T, Y = oy + y * T;
      if (v === MZ.WALL) {
        rect(X, Y, X + T, Y + T, B, true);
        if (!wall(x, y - 1)) rect(X, Y, X + T, Y + 1, B); if (!wall(x, y + 1)) rect(X, Y + T - 1, X + T, Y + T, B);
        if (!wall(x - 1, y) && x > 0) rect(X, Y, X + 1, Y + T, B); if (!wall(x + 1, y) && x < game.W - 1) rect(X + T - 1, Y, X + T, Y + T, B);
      } else if (v === MZ.COIN) rect(X + m - 1, Y + m - 1, X + m + 1, Y + m + 1, G);
      else if (v === MZ.CHEST && (t / 250 | 0) % 2) { rect(X + m - 3, Y + m - 2, X + m + 3, Y + m + 3, R); rect(X + m - 3, Y + m, X + m + 3, Y + m + 1, G); }
    }
    const cx = a => ox + a.x * T + m, cy = a => oy + a.y * T + m;
    for (const f of game.foes) {
      if (f.state === 'wait' && (t / 400 + f.i) % 2 < 1) continue;
      if (f.state === 'home') { put(cx(f) - 2, cy(f) - 1, R); put(cx(f) + 2, cy(f) - 1, R); continue; }
      const sl = f.state === 'sleep', blink = sl && f.t < 2 && (t / 150 | 0) % 2;
      sprite((f.walk * 2 | 0) % 2 ? FOE2 : FOE, cx(f), cy(f), 1, sl ? (v, i, j) => v === R ? (blink ? R : K) : v === B ? (blink ? B : G) : v : null);
    }
    const h = game.hero;
    if (h.state !== 'caught' || (t / 120 | 0) % 2) sprite(h.state === 'play' && h.dir >= 0 && (h.walk * 2 | 0) % 2 ? HERO2 : HERO, cx(h), cy(h), h.face);
    text(String(game.score).padStart(5, '0'), 2, 1, G);
    text(o.title || '', 128 - (o.title || '').length * 4, 1, R);
    if (!game.kid) for (let i = 0; i < game.lives; i++) rect(244 - i * 7, 3, 249 - i * 7, 9, R);
    if (o.banner) { rect(0, 118, 256, 138, K); text(o.banner, 128 - o.banner.length * 4, 123, (t / 300 | 0) % 2 ? G : R); }
    g.putImageData(img, 0, 0);
  }
  return { draw, events() {} };
}

// ---------------- HD ----------------
const VW = 1200, VH = 900;
const FOES = [['#9cf5ff', '#2aa8d8', '#145a8a'], ['#ffb0f0', '#d84ab8', '#7a1a6a'], ['#c8ff9a', '#4ab84a', '#1a6a2a'], ['#ffe09a', '#e8a030', '#8a5010']];
function HDView(canvas) {
  const g = canvas.getContext('2d');
  let k = 1, last = 0, parts = [], pops = [], cache = null, cacheKey = '', walkH = 0, cur = null, S = 30, OX = 0, OY = 0;
  const grad = (x0, y0, x1, y1, ...cs) => { const f = g.createLinearGradient(x0, y0, x1, y1); cs.forEach((c, i) => f.addColorStop(i / (cs.length - 1), c)); return f; };
  const ell = (x, y, a, b, f, q = g) => { q.beginPath(); q.ellipse(x, y, a, b, 0, 0, TAU); q.fillStyle = f; q.fill(); };
  const rr = (x, y, w, h, r, q = g) => { q.beginPath(); q.roundRect(x, y, w, h, r); };
  const line = (w, c, ...p) => { g.lineWidth = w; g.strokeStyle = c; g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
  const limb = (w, c, ...p) => { g.lineCap = g.lineJoin = 'round'; line(w, c, ...p); g.lineCap = 'butt'; };
  const glows = {};
  function glow(x, y, r, c, a) {
    let s = glows[c]; if (!s) { s = glows[c] = document.createElement('canvas'); s.width = s.height = 128; const q = s.getContext('2d'), f = q.createRadialGradient(64, 64, 0, 64, 64, 64); f.addColorStop(0, `rgba(${c},1)`); f.addColorStop(0.3, `rgba(${c},.4)`); f.addColorStop(1, `rgba(${c},0)`); q.fillStyle = f; q.fillRect(0, 0, 128, 128); }
    g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = clamp(a, 0, 1); g.drawImage(s, x - r, y - r, 2 * r, 2 * r); g.restore();
  }
  function burst(x, y, n, colors, o = {}) {
    for (let i = 0; i < n && parts.length < 500; i++) {
      const a = Math.random() * TAU, v = (o.v || 200) * (0.3 + Math.random());
      parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: o.g ?? 300, life: 0, max: (o.life || 0.8) * (0.5 + Math.random() * 0.8), s: (o.s || 4) * (0.5 + Math.random()), c: colors[Math.random() * colors.length | 0], star: o.star });
    }
  }
  const px = x => OX + (x + 0.5) * S, py = y => OY + (y + 0.5) * S;
  // Неподвижная часть: трава, дорожки, живая изгородь. Рисуется заново только при смене лабиринта.
  function paintMaze(game) {
    const c = document.createElement('canvas'); c.width = VW; c.height = VH; const q = c.getContext('2d');
    q.fillStyle = grad(0, 0, 0, VH, '#3a7a3a', '#2a5a30'); q.fillRect(0, 0, VW, VH);
    for (let i = 0; i < 900; i++) { q.fillStyle = `rgba(${hash(i, 1) < 0.5 ? '160,220,120' : '20,60,20'},${0.15 + hash(i, 2) * 0.2})`; q.fillRect(hash(i, 3) * VW, hash(i, 4) * VH, 2, 5 + hash(i, 5) * 5); }
    const wall = (x, y) => game.at(x, y) === MZ.WALL && y >= 0 && y < game.H;
    for (let y = 0; y < game.H; y++) for (let x = 0; x < game.W; x++) if (!wall(x, y)) {   // песчаная дорожка
      q.fillStyle = '#d8c08a'; q.fillRect(OX + x * S - 0.5, OY + y * S - 0.5, S + 1, S + 1);
      if (hash(x, y) < 0.4) { q.fillStyle = 'rgba(140,110,60,.35)'; q.beginPath(); q.arc(OX + (x + hash(x, y + 9)) * S, OY + (y + hash(y, x + 3)) * S, 1.5 + hash(x * y, 2) * 2, 0, TAU); q.fill(); }
    }
    q.fillStyle = 'rgba(70,50,20,.25)';                                                    // тень от изгороди
    for (let y = 0; y < game.H; y++) for (let x = 0; x < game.W; x++) if (wall(x, y)) q.fillRect(OX + x * S + S * 0.15, OY + y * S + S * 0.3, S, S);
    const pad = S * 0.08;
    for (let y = 0; y < game.H; y++) for (let x = 0; x < game.W; x++) if (wall(x, y)) {   // кусты, сросшиеся с соседями
      const X = OX + x * S, Y = OY + y * S;
      const f = q.createLinearGradient(0, Y, 0, Y + S); f.addColorStop(0, '#62c862'); f.addColorStop(0.6, '#2e8e3c'); f.addColorStop(1, '#1a5a28'); q.fillStyle = f;
      rr(X + pad, Y + pad, S - 2 * pad, S - 2 * pad, S * 0.3, q); q.fill();
      if (wall(x + 1, y) && x < game.W - 1) q.fillRect(X + S / 2, Y + pad, S, S - 2 * pad);
      if (wall(x, y + 1)) q.fillRect(X + pad, Y + S / 2, S - 2 * pad, S);
    }
    for (let y = 0; y < game.H; y++) for (let x = 0; x < game.W; x++) if (wall(x, y)) {   // листья и цветы
      for (let i = 0; i < 3; i++) { const a = hash(x * 3 + i, y), b = hash(y * 5 + i, x); q.fillStyle = `rgba(170,240,140,${0.25 + 0.3 * a})`; q.beginPath(); q.ellipse(OX + (x + 0.2 + 0.6 * a) * S, OY + (y + 0.15 + 0.5 * b) * S, S * 0.12, S * 0.07, a * 3, 0, TAU); q.fill(); }
      if (hash(x, y * 7) < 0.12) { const fx = OX + (x + 0.5) * S, fy = OY + (y + 0.4) * S, col = hash(x, y) < 0.5 ? '#ff9ad8' : '#fff4a0'; for (let i = 0; i < 5; i++) ell(fx + Math.cos(i * 1.256) * S * 0.09, fy + Math.sin(i * 1.256) * S * 0.09, S * 0.07, S * 0.07, col, q); ell(fx, fy, S * 0.05, S * 0.05, '#ffb030', q); }
    }
    const hx = px(game.home.x), hy = py(game.home.y);                                      // домик человечков
    q.fillStyle = '#8a5a3a'; rr(hx - S * 0.45, hy - S * 0.2, S * 0.9, S * 0.65, 4, q); q.fill();
    q.fillStyle = '#c03a2a'; q.beginPath(); q.moveTo(hx - S * 0.6, hy - S * 0.15); q.lineTo(hx, hy - S * 0.65); q.lineTo(hx + S * 0.6, hy - S * 0.15); q.fill();
    q.fillStyle = '#2a1a10'; rr(hx - S * 0.15, hy, S * 0.3, S * 0.45, [S * 0.15, S * 0.15, 0, 0], q); q.fill();
    return c;
  }
  function coin(x, y, t, i) {
    const w = Math.abs(Math.cos(t / 400 + i * 0.7)) * 0.8 + 0.2, r = S * 0.16;
    ell(x, y + r * 0.9, r * 0.9, r * 0.3, 'rgba(60,40,10,.3)');
    g.save(); g.translate(x, y); g.scale(w, 1); ell(0, 0, r, r, grad(-r, -r, r, r, '#fff6b0', '#ffc830', '#b87a10')); g.strokeStyle = '#8a5a08'; g.lineWidth = 1.2; g.stroke();
    ell(-r * 0.3, -r * 0.35, r * 0.3, r * 0.2, 'rgba(255,255,255,.7)'); g.restore();
  }
  function chest(x, y, t) {
    const s = S / 32, b = Math.sin(t / 220) * 2;
    glow(x, y, S * 1.2, '255,220,120', 0.5 + 0.2 * Math.sin(t / 200));
    g.save(); g.translate(x - 16 * s, y - 16 * s + b); g.scale(s, s);
    ell(16, 25, 13, 2.2, 'rgba(0,0,0,.35)');
    g.fillStyle = grad(0, 14, 0, 23, '#e0432e', '#8a1a1a'); rr(5, 14, 22, 9, 1.5); g.fill();
    g.fillStyle = grad(0, 7, 0, 14, '#ff7a50', '#b82a20'); g.beginPath(); g.moveTo(5, 14); g.quadraticCurveTo(5, 7, 11, 7); g.lineTo(21, 7); g.quadraticCurveTo(27, 7, 27, 14); g.fill();
    g.fillStyle = grad(0, 7, 0, 23, '#fff0a0', '#f0b030', '#a86a14'); g.fillRect(4.6, 13, 22.8, 2); for (const q of [7.5, 22]) g.fillRect(q, 7.4, 2.4, 15.6); g.fillRect(4.6, 21.4, 22.8, 1.6);
    rr(13.6, 12, 4.8, 5.4, 1.2); g.fill(); g.restore();
  }
  function heroine(h, x, y, t, dt) {                  // та же девочка, что в HD-«Кладе» и «Башне»
    const sc = S / 26, moving = h.state === 'play' && h.dir >= 0, cheer = cur.won, caught = h.state === 'caught';
    if (moving) walkH += dt * 13; const s = Math.sin(walkH), bob = moving ? Math.abs(Math.cos(walkH)) * 1.3 : cheer ? Math.abs(Math.sin(t / 160)) * 5 : Math.sin(t / 420) * 0.4;
    const skin = '#ffd2a8', red = '#f0382c', dark = '#a81c20', boot = '#5a3420';
    ell(x, y + S * 0.42, S * 0.4, S * 0.1, 'rgba(0,0,0,.3)');
    g.save(); g.translate(x, y + S * 0.45 - bob * sc); if (caught) g.rotate(Math.sin(h.t * 20) * 0.3); g.scale(sc * h.face, sc); g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 3;
    const legs = moving ? s * 4.4 : 0, wind = Math.sin(t / (moving ? 90 : 380));
    limb(3.2, dark, -1.5, -7, -1.5 - legs * 0.6, -4, -1.8 - legs, -1.4); ell(-1 - legs, -1, 2.5, 1.5, boot);
    limb(3, '#7a4420', -4.5, -17, -8, -16 + wind * 0.6, -10.4 + (moving ? -1 : 1.6), -13.5 + (moving ? -0.5 : 2.5) + wind);
    g.fillStyle = '#d89a3c'; rr(-7, -13.5, 4.5, 7.6, 1.6); g.fill();
    g.fillStyle = grad(0, -14, 0, -5, '#ff5a44', red, dark); rr(-4, -14, 8, 9, 3); g.fill(); g.fillStyle = '#ffd24a'; g.fillRect(-4, -7.3, 8, 1.4);
    limb(3.2, red, 1.5, -7, 1.5 + legs * 0.6 + 0.8, -4, 1.8 + legs, -1.4); ell(2.8 + legs, -1, 2.5, 1.5, boot);
    ell(0.8, -18, 5.4, 5.2, skin); g.shadowBlur = 0;
    if (caught) { line(0.8, '#2a1810', 1.6, -18.6, 3.2, -17); line(0.8, '#2a1810', 1.6, -17, 3.2, -18.6); line(0.8, '#2a1810', 4.2, -18.6, 5.8, -17); line(0.8, '#2a1810', 4.2, -17, 5.8, -18.6); }
    else if (t % 3400 < 110) { g.fillStyle = '#2a1810'; g.fillRect(2, -17.8, 3.2, 0.8); }
    else { ell(2.4, -17.8, 0.95, 1.5, '#2a1810'); ell(5, -17.8, 0.85, 1.4, '#2a1810'); ell(2.7, -18.4, 0.35, 0.45, '#fff'); ell(5.2, -18.4, 0.3, 0.4, '#fff'); }
    ell(1.6, -15.6, 1.1, 0.7, 'rgba(255,110,100,.55)'); g.strokeStyle = '#a84838'; g.lineWidth = 0.8; g.beginPath(); if (caught) g.ellipse(4, -15, 0.9, 1.2, 0, 0, TAU); else g.arc(3.9, -16, 1.4, 0.3, 2.5); g.stroke();
    g.fillStyle = grad(0, -25, 0, -18, '#ff8a6a', red); g.beginPath(); g.arc(0.6, -19, 6, Math.PI * 1.02, Math.PI * 1.98); g.fill(); g.fillStyle = dark; rr(-5.8, -20, 14, 1.8, 0.9); g.fill(); ell(5.6, -22, 1.9, 1.9, '#fff6c0');
    if (cheer || caught) { limb(2.8, red, -1, -12, -5, -16, -6, -20); limb(2.8, red, 1, -12, 6, -15, 7.5, -19); }
    else limb(2.8, red, 0, -12, 1 - legs * 0.5, -9, 2.6 - legs * 0.8, -7.4);
    g.fillStyle = '#ffd24a'; rr(-3.6, -14.4, 7.6, 2.2, 1.1); g.fill();
    g.restore();
  }
  function foe(f, x, y, t, target) {                  // человечек из HD-«Клада»: рожки, глаза следят за героиней
    const sc = S / 28, sl = f.state === 'sleep', warn = sl && f.t < 2 && (t / 150 | 0) % 2;
    const [hi, mid, lo] = sl && !warn ? ['#e0e8ff', '#8a9ad8', '#4a5a9a'] : FOES[f.i % FOES.length];
    const s = Math.sin(f.walk * 6), sq = sl ? Math.sin(t / 500 + f.i) * 0.8 : Math.abs(s) * 1.2;
    ell(x, y + S * 0.42, S * 0.36, S * 0.09, 'rgba(0,0,0,.3)');
    g.save(); g.translate(x, y + S * 0.45); g.scale(sc, sc); g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 3;
    const l = sl ? 0 : s * 3.4; limb(3, lo, -3, -6, -3.6, -3, -3.4 + l, -1.2); limb(3, lo, 3, -6, 3.6, -3, 3.4 - l, -1.2);
    limb(2.6, mid, -6, -10, -9.4, -9 + s * 2, -9.6, -12 - s * 2); limb(2.6, mid, 6, -10, 9.4, -9 - s * 2, 9.6, -12 + s * 2);
    g.fillStyle = mid; for (const q of [-1, 1]) { g.beginPath(); g.moveTo(q * 4, -18 + sq); g.lineTo(q * 9.6, -22.5 + sq + Math.sin(t / 200 + q) * 0.7); g.lineTo(q * 7.4, -14 + sq); g.fill(); }
    const fg = g.createRadialGradient(-2, -16, 1, 0, -11, 11); fg.addColorStop(0, hi); fg.addColorStop(0.6, mid); fg.addColorStop(1, lo);
    g.fillStyle = fg; g.beginPath(); g.ellipse(0, -11.5 + sq / 2, 7.8 + sq * 0.3, 8.6 - sq, 0, 0, TAU); g.fill(); g.shadowBlur = 0;
    if (sl) { for (const q of [-2.9, 2.9]) line(1, lo, q - 1.8, -13.4, q + 1.8, -13.2); g.strokeStyle = lo; g.lineWidth = 0.9; g.beginPath(); g.arc(0, -8.4, 1.6, 0, Math.PI); g.stroke(); }
    else {
      const a = Math.atan2(target.y - y, target.x - x), ex = Math.cos(a) * 1.1, ey = Math.sin(a) * 0.9;
      for (const q of [-2.9, 2.9]) { ell(q, -13.5 + sq / 2, 2.4, 2.7, '#fffbe0'); ell(q + ex, -13.5 + sq / 2 + ey, 1.15, 1.4, '#301010'); }
      g.fillStyle = '#2a0a10'; g.beginPath(); g.ellipse(0, -8.6 + sq / 2, 3.2, 1.6, 0, 0, Math.PI); g.fill(); g.fillStyle = '#fff'; g.fillRect(-2, -8.6 + sq / 2, 1.2, 1.1); g.fillRect(0.9, -8.6 + sq / 2, 1.2, 1.1);
    }
    g.restore();
    if (sl) for (let i = 0; i < 3; i++) { const u = (t / 1400 + i / 3 + f.i * 0.21) % 1; g.globalAlpha = 1 - u; g.font = `bold ${S * (0.25 + u * 0.25)}px system-ui,sans-serif`; g.fillStyle = '#ffffff'; g.fillText('z', x + S * (0.25 + u * 0.4), y - S * (0.3 + u * 0.7)); } g.globalAlpha = 1;
  }
  function puff(f, x, y, t) {                         // прогнанный человечек облачком летит домой
    for (let i = 0; i < 5; i++) ell(x + Math.cos(t / 120 + i * 1.3) * S * 0.18, y + Math.sin(t / 150 + i) * S * 0.12, S * 0.18, S * 0.15, 'rgba(240,246,255,.75)');
    ell(x - S * 0.1, y - S * 0.02, S * 0.05, S * 0.06, '#301010'); ell(x + S * 0.1, y - S * 0.02, S * 0.05, S * 0.06, '#301010');
  }
  function big(txt, x, y, size, color) { g.font = `800 ${size}px "Avenir Next","Trebuchet MS",system-ui,sans-serif`; g.textAlign = 'center'; g.lineWidth = size / 6; g.strokeStyle = 'rgba(20,10,40,.75)'; g.strokeText(txt, x, y); g.fillStyle = color; g.fillText(txt, x, y); g.textAlign = 'left'; }
  function events(evs) {
    if (!cur) return;
    for (const e of evs) {
      if (e.type === 'coin' && Math.random() < 0.5) burst(px(e.x), py(e.y), 4, ['#fff6b0', '#ffd860'], { v: 90, g: 0, s: 2.5, life: 0.4, star: true });
      if (e.type === 'chest') { burst(px(e.x), py(e.y), 30, ['#fff6a0', '#ff9ad8', '#9af0ff', '#ffd860'], { v: 260, g: 120, s: 4, star: true, life: 1 }); pops.push({ txt: '+50', x: px(e.x), y: py(e.y) - S, t: 0 }); }
      if (e.type === 'shoo') { burst(px(e.x), py(e.y), 22, ['#ffffff', '#c8e8ff'], { v: 180, g: 0, s: 5, life: 0.8 }); pops.push({ txt: '+' + e.points, x: px(e.x), y: py(e.y) - S, t: 0 }); }
      if (e.type === 'caught') burst(px(cur.hero.x), py(cur.hero.y) - S * 0.4, 14, ['#ffe860', '#ffffff'], { v: 160, g: 0, s: 4, star: true, life: 0.8 });
      if (e.type === 'clear') for (let i = 0; i < 5; i++) setTimeout(() => burst(200 + Math.random() * 800, 200 + Math.random() * 400, 60, ['#ff6a6a', '#ffd84a', '#6aff8a', '#6ad8ff', '#d86aff', '#ffffff'], { v: 340, g: 220, s: 4, star: true, life: 1.6 }), i * 400);
    }
  }
  function draw(game, t, o = {}) {
    const dt = Math.min(0.05, (t - last) / 1000); last = t; cur = game;
    k = canvas.width / VW; g.setTransform(k, 0, 0, k, 0, 0);
    S = Math.min(1140 / game.W, 800 / game.H); OX = (VW - S * game.W) / 2; OY = 92 + (800 - S * game.H) / 2;
    const key = `${game.level}:${game.W}x${game.H}`;
    if (key !== cacheKey) { cache = paintMaze(game); cacheKey = key; }
    g.drawImage(cache, 0, 0);
    let i = 0;
    for (let y = 0; y < game.H; y++) for (let x = 0; x < game.W; x++, i++) {
      const v = game.g[i]; if (v === MZ.COIN) coin(px(x), py(y), t, i); else if (v === MZ.CHEST) chest(px(x), py(y), t);
    }
    const h = game.hero, hx = px(h.x), hy = py(h.y), actors = [];
    for (const f of game.foes) {
      const x = px(f.x), y = py(f.y);
      if (f.state === 'home') actors.push({ y, f: () => puff(f, x, y, t) });
      else if (f.state !== 'wait' || (t / 400 + f.i) % 2 < 1.4) actors.push({ y, f: () => foe(f, x, y, t, { x: hx, y: hy }) });
    }
    actors.push({ y: hy + 0.01, f: () => heroine(h, hx, hy, t, dt) });
    actors.sort((a, b) => a.y - b.y).forEach(a => a.f());
    parts = parts.filter(p => (p.life += dt) < p.max);
    for (const p of parts) { p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; g.globalAlpha = 1 - (p.life / p.max) ** 2; g.fillStyle = p.c; if (p.star) { g.save(); g.translate(p.x, p.y); g.rotate(p.life * 6); g.fillRect(-p.s, -p.s / 4, 2 * p.s, p.s / 2); g.fillRect(-p.s / 4, -p.s, p.s / 2, 2 * p.s); g.restore(); } else { g.beginPath(); g.arc(p.x, p.y, p.s, 0, TAU); g.fill(); } }
    g.globalAlpha = 1;
    pops = pops.filter(p => (p.t += dt) < 1); for (const p of pops) { g.globalAlpha = 1 - p.t; big(p.txt, p.x, p.y - p.t * 40, 30, '#fff3a8'); } g.globalAlpha = 1;
    // HUD
    g.fillStyle = 'rgba(10,20,10,.55)'; rr(20, 16, 280, 62, 16); g.fill(); coin(56, 47, t, 0); big(String(game.score), 180, 62, 38, '#fff3a8');
    big(o.title || '', VW / 2, 62, 36, '#ffffff');
    g.fillStyle = 'rgba(10,20,10,.55)'; rr(900, 16, 280, 62, 16); g.fill();
    if (game.kid) big(L(`осталось ${game.left}`, `left: ${game.left}`), 1040, 60, 28, '#ffffff');
    else for (let j = 0; j < game.lives; j++) { const x = 940 + j * 36, y = 44; g.fillStyle = '#ff4a5a'; g.beginPath(); g.moveTo(x, y + 12); g.bezierCurveTo(x - 22, y - 3, x - 11, y - 17, x, y - 6); g.bezierCurveTo(x + 11, y - 17, x + 22, y - 3, x, y + 12); g.fill(); }
    if (!game.kid) big(String(game.left), 1120, 60, 28, '#ffffff');
    if (o.banner) { g.fillStyle = 'rgba(10,20,10,.6)'; rr(VW / 2 - 400, 390, 800, 120, 30); g.fill(); big(o.banner, VW / 2, 472, 60, '#fff3a8'); }
    const vg = g.createRadialGradient(VW / 2, VH / 2, 440, VW / 2, VH / 2, 820); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,10,0,.4)'); g.fillStyle = vg; g.fillRect(0, 0, VW, VH);
  }
  return { draw, events };
}
root.MazeView = { TermView, BKView, HDView };
})(this);
