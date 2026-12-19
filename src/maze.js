// SPDX-License-Identifier: AGPL-3.0-or-later
// «Лабиринт»: своя игра в жанре «собери всё и не попадись», в мире «Клада».
// Героиня собирает монетки, человечки ходят за ней. Сундучок усыпляет человечков: спящего можно прогнать домой.
// Лабиринты строятся по номеру уровня: симметричные, без тупиков, коридоры в одну клетку.
(function (root) {
'use strict';
const WALL = 1, COIN = 2, CHEST = 3, EMPTY = 0;
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];            // вправо, вниз, влево, вверх
const SIZES = [[19, 15], [23, 17], [27, 21], [27, 21]];      // размер лабиринта по уровням, нечётные

function rng(seed) {                                         // mulberry32
  let a = seed >>> 0;
  return () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// Лабиринт уровня n: дерево на половине грубой сетки, отражение, затем петли вместо тупиков.
function build(n) {
  const [W, H] = SIZES[Math.min(n, SIZES.length - 1)], rnd = rng(1000 + n * 7919);
  const g = new Uint8Array(W * H).fill(WALL), cw = (W - 1) / 2, ch = (H - 1) / 2, half = cw >> 1;   // грубые клетки 0..cw-1, середина half
  const open = (x, y) => { g[y * W + x] = EMPTY; g[y * W + W - 1 - x] = EMPTY; };
  const seen = new Uint8Array(cw * ch), stack = [[half, ch >> 1]];
  seen[(ch >> 1) * cw + half] = 1; open(2 * half + 1, 2 * (ch >> 1) + 1);
  while (stack.length) {                                     // поиск в глубину только по левой половине и середине
    const [cx, cy] = stack[stack.length - 1];
    const next = DIRS.map(([dx, dy]) => [cx + dx, cy + dy]).filter(([x, y]) => x >= 0 && x <= half && y >= 0 && y < ch && !seen[y * cw + x]);
    if (!next.length) { stack.pop(); continue; }
    const [x, y] = next[rnd() * next.length | 0];
    seen[y * cw + x] = 1; open(cx + x + 1, cy + y + 1); open(2 * x + 1, 2 * y + 1); stack.push([x, y]);
  }
  const at = (x, y) => x < 0 || y < 0 || x >= W || y >= H ? WALL : g[y * W + x];
  const exits = (x, y) => DIRS.filter(([dx, dy]) => at(x + dx, y + dy) !== WALL).length;
  // убрать тупики: из тупика пробить стену туда, где за ней коридор (отражённо)
  for (let pass = 0; pass < 3; pass++) for (let y = 1; y < H - 1; y += 2) for (let x = 1; x <= W >> 1; x += 2) {
    if (at(x, y) === WALL || exits(x, y) > 1) continue;
    const opts = DIRS.filter(([dx, dy]) => at(x + dx, y + dy) === WALL && at(x + 2 * dx, y + 2 * dy) !== WALL && x + 2 * dx > 0 && y + 2 * dy > 0 && x + 2 * dx < W - 1 && y + 2 * dy < H - 1);
    if (opts.length) { const [dx, dy] = opts[rnd() * opts.length | 0]; open(x + dx, y + dy); }
  }
  // ещё немного петель, чтобы было куда убегать
  for (let k = 0; k < (W * H) / 60; k++) {
    const x = 1 + (rnd() * ((W >> 1) - 1) | 0), y = 1 + (rnd() * (H - 2) | 0);
    if (at(x, y) !== WALL) continue;
    if ((at(x - 1, y) !== WALL && at(x + 1, y) !== WALL && at(x, y - 1) === WALL && at(x, y + 1) === WALL) ||
        (at(x, y - 1) !== WALL && at(x, y + 1) !== WALL && at(x - 1, y) === WALL && at(x + 1, y) === WALL)) open(x, y);
  }
  // туннель по краям в средней строке, со второго уровня
  const my = 2 * (ch >> 1) + 1;
  if (n >= 1 && at(1, my) !== WALL) { g[my * W] = EMPTY; g[my * W + W - 1] = EMPTY; }
  // монетки везде, сундучки в углах, герой внизу посередине, человечки вверху посередине
  const hero = { x: W >> 1, y: H - 2 }, home = { x: W >> 1, y: 1 };
  for (let i = 0; i < W * H; i++) if (g[i] === EMPTY) g[i] = COIN;
  for (const [x, y] of [[1, 1], [W - 2, 1], [1, H - 2], [W - 2, H - 2]]) g[y * W + x] = CHEST;
  g[hero.y * W + hero.x] = EMPTY; g[home.y * W + home.x] = EMPTY;
  if (n >= 1) { g[my * W] = EMPTY; g[my * W + W - 1] = EMPTY; }
  return { W, H, g, hero, home };
}

// Расстояния до клетки по коридорам (с туннелем).
function distances(m, tx, ty) {
  const { W, H, g } = m, d = new Int16Array(W * H).fill(-1), q = [ty * W + tx]; d[q[0]] = 0;
  for (let k = 0; k < q.length; k++) {
    const i = q[k], x = i % W, y = i / W | 0;
    for (const [dx, dy] of DIRS) {
      const nx = (x + dx + W) % W, ny = y + dy; if (ny < 0 || ny >= H) continue;
      const j = ny * W + nx; if (g[j] !== WALL && d[j] < 0) { d[j] = d[i] + 1; q.push(j); }
    }
  }
  return d;
}

class Maze {
  constructor({ level = 0, kid = true, lives = 3, score = 0, seed = 1 } = {}) {
    this.level = level; this.kid = kid; this.lives = lives; this.score = score; this.rnd = rng(seed + level * 31);
    const m = build(level); this.W = m.W; this.H = m.H; this.g = m.g; this.start = m.hero; this.home = m.home; this.left = 0;
    for (const v of this.g) if (v === COIN || v === CHEST) this.left++;
    const fast = Math.min(level, 6) * 0.05;
    this.speed = { hero: kid ? 4.6 : 5.6, foe: kid ? 3 : 4.8 * (1 + fast), sleepy: 2.4, home: 9 };
    this.sleepTime = Math.max(4, (kid ? 12 : 8) - level);
    this.events = []; this.over = false; this.won = false; this.time = 0; this.combo = 0;
    this.reset();
  }
  reset() {                                                  // герой и человечки на места, монетки остаются
    this.hero = { x: this.start.x, y: this.start.y, dir: -1, want: -1, face: 1, state: 'play', t: 0, walk: 0 };
    const n = Math.min(this.kid ? 3 : 4, this.level + 2);
    this.foes = Array.from({ length: n }, (_, i) => ({ i, x: this.home.x, y: this.home.y, dir: -1, state: 'wait', wait: 1.5 + i * (this.kid ? 3 : 2), t: 0, walk: 0, hear: this.kid ? [7, 5, 4][i] : [99, 8, 6, 10][i], blunder: this.kid ? 0.35 : 0.08 }));
  }
  at(x, y) { x = (x + this.W) % this.W; return y < 0 || y >= this.H ? WALL : this.g[y * this.W + x]; }
  open(x, y, d) { const [dx, dy] = DIRS[d]; return this.at(x + dx, y + dy) !== WALL; }
  emit(type, o = {}) { this.events.push({ type, ...o }); }
  drain() { const e = this.events; this.events = []; return e; }
  // input: { dir } - куда хочет игрок (0..3 или -1)
  tick(dt, input = {}) {
    if (this.over || this.won) return;
    this.time += dt;
    const h = this.hero;
    if (h.state === 'caught') {
      h.t += dt;
      if (h.t > 1.4) {
        if (this.kid) { this.reset(); this.emit('rescue'); }
        else if (--this.lives > 0) { this.reset(); this.emit('rescue'); } else { this.over = true; this.emit('over'); }
      }
      return;
    }
    if (input.dir !== undefined && input.dir >= 0) h.want = input.dir;
    this.walk(h, this.speed.hero * dt, true);
    this.collect();
    for (const f of this.foes) this.foeTick(f, dt);
    this.touch();
  }
  // Шаг по сетке: в центре клетки можно повернуть; разворот в любой момент.
  walk(a, dist, hero) {
    if (hero && a.want >= 0 && a.dir >= 0 && a.want === (a.dir + 2) % 4) a.dir = a.want;
    for (let guard = 0; dist > 1e-9 && guard < 50; guard++) {
      const fx = a.x - Math.round(a.x), fy = a.y - Math.round(a.y);
      if (Math.abs(fx) < 1e-6 && Math.abs(fy) < 1e-6) {    // в центре клетки
        a.x = (Math.round(a.x) + this.W) % this.W; a.y = Math.round(a.y);
        if (hero) { if (a.want >= 0 && this.open(a.x, a.y, a.want)) a.dir = a.want; else if (a.dir >= 0 && !this.open(a.x, a.y, a.dir)) a.dir = -1; }
        else this.choose(a);
        if (a.dir < 0) return;
      }
      const [dx, dy] = DIRS[a.dir], v = dx ? a.x : a.y, s = dx || dy;
      let rest = s > 0 ? Math.ceil(v + 1e-9) - v : v - Math.floor(v - 1e-9);
      if (rest > 1) rest = 1;
      const step = Math.min(dist, rest);
      a.x += dx * step; a.y += dy * step; dist -= step; a.walk += step;
      if (dx) a.face = dx;
    }
    if (a.x < -0.5) a.x += this.W; if (a.x >= this.W - 0.5) a.x -= this.W;
  }
  collect() {
    const h = this.hero; if (Math.abs(h.x - Math.round(h.x)) > 0.3 || Math.abs(h.y - Math.round(h.y)) > 0.3) return;
    const x = (Math.round(h.x) + this.W) % this.W, i = Math.round(h.y) * this.W + x, v = this.g[i];
    if (v === COIN) { this.g[i] = EMPTY; this.score += 10; this.left--; this.emit('coin', { x, y: Math.round(h.y) }); }
    if (v === CHEST) {
      this.g[i] = EMPTY; this.score += 50; this.left--; this.combo = 0; this.emit('chest', { x, y: Math.round(h.y) });
      for (const f of this.foes) if (f.state === 'chase' || f.state === 'sleep') { f.state = 'sleep'; f.t = this.sleepTime; f.dir = f.dir >= 0 ? (f.dir + 2) % 4 : -1; }
    }
    if (!this.left) { this.won = true; this.emit('clear'); }
  }
  foeTick(f, dt) {
    if (f.state === 'wait') { f.wait -= dt; if (f.wait <= 0) { f.state = 'chase'; this.emit('out', { i: f.i }); } return; }
    if (f.state === 'sleep') { f.t -= dt; if (f.t <= 0) { f.state = 'chase'; this.emit('wake', { i: f.i }); } }
    const v = f.state === 'sleep' ? this.speed.sleepy : f.state === 'home' ? this.speed.home : this.speed.foe;
    this.walk(f, v * dt, false);
    if (f.state === 'home' && Math.round(f.x) === this.home.x && Math.round(f.y) === this.home.y && Math.abs(f.x - this.home.x) + Math.abs(f.y - this.home.y) < 0.05) { f.x = this.home.x; f.y = this.home.y; f.state = 'wait'; f.wait = 2; f.dir = -1; }
  }
  // Куда пойти человечку на развилке. Назад - только из тупика.
  choose(f) {
    const back = f.dir >= 0 ? (f.dir + 2) % 4 : -1;
    let opts = [0, 1, 2, 3].filter(d => d !== back && this.open(f.x, f.y, d));
    if (!opts.length) opts = [0, 1, 2, 3].filter(d => this.open(f.x, f.y, d));
    if (!opts.length) { f.dir = -1; return; }
    const h = this.hero, hx = (Math.round(h.x) + this.W) % this.W, hy = Math.round(h.y);
    let target = null;
    if (f.state === 'home') target = this.home;
    else if (f.state === 'chase') {
      const near = Math.abs(hx - f.x) + Math.abs(hy - f.y) <= f.hear;
      if (this.rnd() < f.blunder) target = null;
      else if (near) target = { x: hx, y: hy };
      else if (f.i === 1 && h.dir >= 0) { const [dx, dy] = DIRS[h.dir]; target = this.nearestOpen(hx + dx * 3, hy + dy * 3); }   // заходит спереди
      else if (this.rnd() < 0.5) target = { x: hx, y: hy };
    }
    if (f.state === 'sleep') {                               // спящий бредёт прочь от героини
      const d = distances(this, hx, hy);
      opts.sort((a, b) => d[this.idx(f, b)] - d[this.idx(f, a)]);
      f.dir = this.rnd() < 0.7 ? opts[0] : opts[this.rnd() * opts.length | 0]; return;
    }
    if (!target) { f.dir = opts[this.rnd() * opts.length | 0]; return; }
    const d = distances(this, target.x, target.y);
    opts.sort((a, b) => d[this.idx(f, a)] - d[this.idx(f, b)]);
    f.dir = opts[0];
  }
  idx(f, d) { const [dx, dy] = DIRS[d]; return (f.y + dy) * this.W + (f.x + dx + this.W) % this.W; }
  nearestOpen(x, y) {
    x = Math.max(0, Math.min(this.W - 1, x)); y = Math.max(0, Math.min(this.H - 1, y));
    for (let r = 0; r < 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (this.at(x + dx, y + dy) !== WALL) return { x: x + dx, y: y + dy };
    return { x: this.start.x, y: this.start.y };
  }
  touch() {
    const h = this.hero;
    for (const f of this.foes) {
      if (f.state === 'wait' || f.state === 'home') continue;
      let dx = Math.abs(f.x - h.x); dx = Math.min(dx, this.W - dx);
      if (dx + Math.abs(f.y - h.y) > 0.7) continue;
      if (f.state === 'sleep') { f.state = 'home'; this.combo++; const p = 100 * 2 ** this.combo; this.score += p; this.emit('shoo', { i: f.i, points: p, x: f.x, y: f.y }); continue; }
      h.state = 'caught'; h.t = 0; this.emit('caught'); return;
    }
  }
}

const API = { Maze, build, distances, WALL, COIN, CHEST, EMPTY, DIRS };
if (typeof module !== 'undefined') module.exports = API; else root.Maze = API;
})(this);
