// SPDX-License-Identifier: AGPL-3.0-or-later
// Тетрис: только правила, без картинки. Картинки берут состояние и события.
(function (root) {
'use strict';
const W = 10, H = 22, VIS = 20;                     // две верхние строки скрыты
const SHAPES = {                                    // клетки фигур в состоянии 0, по стандарту
  I: [[0, 1], [1, 1], [2, 1], [3, 1]], O: [[1, 0], [2, 0], [1, 1], [2, 1]], T: [[1, 0], [0, 1], [1, 1], [2, 1]],
  S: [[1, 0], [2, 0], [0, 1], [1, 1]], Z: [[0, 0], [1, 0], [1, 1], [2, 1]], J: [[0, 0], [0, 1], [1, 1], [2, 1]], L: [[2, 0], [0, 1], [1, 1], [2, 1]],
};
const TYPES = 'IOTSZJL';
const SIZE = { I: 4, O: 4 };
// Отскоки от стен при повороте (SRS): [из состояния][в состояние].
const KICK = {
  '01': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]], '10': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '12': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]], '21': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '23': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]], '32': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '30': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]], '03': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
};
const KICK_I = {
  '01': [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]], '10': [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  '12': [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]], '21': [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  '23': [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]], '32': [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  '30': [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]], '03': [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
};
function cells(t, r) {                              // клетки фигуры t в повороте r
  const n = SIZE[t] || 3;
  return SHAPES[t].map(([x, y]) => { for (let i = 0; i < r; i++) [x, y] = [n - 1 - y, x]; return [x, y]; });
}
const POINTS = [0, 100, 300, 500, 800];

class Tetris {
  // kid: тихая скорость, тень и спасение вместо проигрыша
  constructor({ kid = true, level = 1, seed = Date.now() } = {}) {
    this.kid = kid; this.start = level; this.seed = seed >>> 0 || 1;
    this.reset();
  }
  rand() { let s = this.seed; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.seed = s >>> 0; return this.seed / 4294967296; }
  reset() {
    this.board = Array.from({ length: H }, () => Array(W).fill(null));
    this.bag = []; this.queue = []; this.score = 0; this.lines = 0; this.level = this.start;
    this.over = false; this.events = []; this.clearing = null; this.fallT = 0; this.lockT = 0; this.resets = 0;
    this.spawn();
  }
  take() {
    if (!this.bag.length) { this.bag = [...TYPES]; for (let i = 6; i > 0; i--) { const j = Math.floor(this.rand() * (i + 1)); [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]]; } }
    return this.bag.pop();
  }
  next(n = 3) { while (this.queue.length < n) this.queue.push(this.take()); return this.queue.slice(0, n); }
  spawn() {
    const t = this.next(1)[0]; this.queue.shift();
    this.piece = { t, r: 0, x: t === 'O' ? 3 : 3, y: 0 };
    this.fallT = 0; this.lockT = 0; this.resets = 0;
    if (!this.fits(this.piece)) {
      if (this.kid) { this.rescue(); this.piece.y = 0; } else { this.over = true; this.events.push({ type: 'over' }); }
    }
    this.events.push({ type: 'spawn', t });
  }
  rescue() {                                         // стакан полон: убираем всё, счёт остаётся
    const rows = []; for (let y = 0; y < H; y++) if (this.board[y].some(Boolean)) rows.push({ y, cells: this.board[y].slice() });
    this.board = Array.from({ length: H }, () => Array(W).fill(null));
    this.events.push({ type: 'rescue', rows });
  }
  fits(p, dx = 0, dy = 0, r = p.r) {
    for (const [cx, cy] of cells(p.t, r)) {
      const x = p.x + cx + dx, y = p.y + cy + dy;
      if (x < 0 || x >= W || y >= H || (y >= 0 && this.board[y][x])) return false;
    }
    return true;
  }
  ghost() { let d = 0; while (this.fits(this.piece, 0, d + 1)) d++; return d; }
  // Секунд на строку. Детям - мягкая кривая.
  gravity() {
    const l = this.level;
    return this.kid ? Math.max(0.18, 1.25 * Math.pow(0.88, l - 1)) : Math.pow(0.8 - (l - 1) * 0.007, l - 1);
  }
  touched() { if (this.lockT > 0 && this.resets < 15) { this.lockT = 0; this.resets++; } }
  move(dx) {
    if (!this.active() || !this.fits(this.piece, dx, 0)) return false;
    this.piece.x += dx; this.touched(); this.events.push({ type: 'move', dx }); return true;
  }
  rotate(dir = 1) {
    if (!this.active() || this.piece.t === 'O') return false;
    const p = this.piece, to = (p.r + dir + 4) % 4, kicks = (p.t === 'I' ? KICK_I : KICK)[`${p.r}${to}`];
    for (const [kx, ky] of kicks) if (this.fits(p, kx, -ky, to)) {
      p.x += kx; p.y -= ky; p.r = to; this.touched(); this.events.push({ type: 'rotate' }); return true;
    }
    return false;
  }
  soft() {
    if (!this.active()) return false;
    if (this.fits(this.piece, 0, 1)) { this.piece.y++; this.fallT = 0; this.score += 1; return true; }
    return false;
  }
  hard() {
    if (!this.active()) return;
    const d = this.ghost(); this.piece.y += d; this.score += 2 * d;
    this.events.push({ type: 'drop', d, piece: { ...this.piece } }); this.lock();
  }
  active() { return !this.over && !this.clearing; }
  lock() {
    const p = this.piece;
    for (const [cx, cy] of cells(p.t, p.r)) if (p.y + cy >= 0) this.board[p.y + cy][p.x + cx] = p.t;
    this.events.push({ type: 'lock', piece: { ...p } });
    const full = []; for (let y = 0; y < H; y++) if (this.board[y].every(Boolean)) full.push(y);
    if (full.length) {
      this.clearing = { rows: full, t: 0 };
      this.events.push({ type: 'clear', rows: full, cells: full.map(y => this.board[y].slice()) });
    } else this.spawn();
  }
  // Время идёт: падение, задержка перед фиксацией, исчезновение строк.
  tick(dt) {
    if (this.over) return;
    if (this.clearing) {
      if ((this.clearing.t += dt) < 0.35) return;
      const rows = this.clearing.rows; this.clearing = null;
      this.board = this.board.filter((_, y) => !rows.includes(y));
      while (this.board.length < H) this.board.unshift(Array(W).fill(null));
      const before = this.level; this.lines += rows.length; this.score += POINTS[rows.length] * this.level;
      this.level = this.start + Math.floor(this.lines / 10);
      this.events.push({ type: 'cleared', n: rows.length, rows });
      if (this.level > before) this.events.push({ type: 'level', level: this.level });
      this.spawn(); return;
    }
    if (this.fits(this.piece, 0, 1)) {
      this.lockT = 0; this.fallT += dt;
      while (this.fallT >= this.gravity() && this.fits(this.piece, 0, 1)) { this.fallT -= this.gravity(); this.piece.y++; }
    } else if ((this.lockT += dt) >= (this.kid ? 0.9 : 0.5)) this.lock();
  }
  drain() { const e = this.events; this.events = []; return e; }
}
Tetris.W = W; Tetris.H = H; Tetris.VIS = VIS; Tetris.cells = cells; Tetris.TYPES = TYPES;
if (typeof module !== 'undefined') module.exports = Tetris; else root.Tetris = Tetris;
})(this);
