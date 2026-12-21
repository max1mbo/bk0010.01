// SPDX-License-Identifier: AGPL-3.0-or-later
// «Башня»: подъём по вращающейся башне, в духе игр конца 80-х. Только правила, без картинки.
(function (root) {
'use strict';
const W = 16;                                         // столько клеток по кругу башни
const EMPTY = 0, LEDGE = 1, CRUMBLE = 2, DOOR = 3, LIFT = 4, SHAFT = 5, EXIT = 6;
// Карты нарисованы символами, верхний ряд - верх башни:
// # уступ, * уступ с камушком, o уступ с мячиком, c рассыпается, D дверь насквозь (выход с другой стороны),
// = лифт, | шахта лифта, E выход наверху, P начало, > < птица, . стена.
const TOWERS = [
  { name: 'Первая башня', en: 'First tower', rows: [
    '............E...', '..........#*....', '.........|......', '.........|......',
    '.........|......', '.........|......', '........#=......', '.......#........',
    '......#.........', '###.##..........', '...............#', '...#*#D.......D.',
    '..#.............', '.#..............', 'P#####....######',
  ] },
  { name: 'Мост', en: 'Bridge', rows: [
    '..........E.....', '.........#......', '.....#.*#.......', '....#...........',
    '..|#............', '..|.............', '..|.............', '..|.............',
    '..|.............', '##=...........>#', '..............#.', '.............#..',
    '......###ccc#...', '.....D.......D..', '............#...', '.........#.#....',
    '........#.......', '..##*o##........', '.#..............', 'P#####....######',
  ] },
  { name: 'Двери', en: 'Doors', rows: [
    '..............E.', '............#*..', '...........#....', '##D.......D.....',
    '...............|', '...............|', '...............|', '...............|',
    '...............|', '...............|', '..............#=', '.............#..',
    '........##*.#...', '......>#........', '...#cc#.........', '..#.............',
    '.D......|D......', '........|.......', '........|.......', '........|.......',
    '.......#=.......', '......#.........', '.....#..........', '...#............',
    '..#.............', '##...D.......Do#', '....#...........', '.##*............',
    'P#####....######',
  ] },
  { name: 'Лифты', en: 'Lifts', rows: [
    '...............E', '..............#.', '.........<...#..', '.........*##....',
    '........#.......', '......|#........', '......|.........', '......|.........',
    '......|.........', '......|.........', '......|.........', '.....#=.........',
    '..#cc...........', '.#..............', 'D....#o#D.......', '....#...........',
    '.#.#............', '*.............|#', '..............|.', '..............|.',
    '..............|.', '..............|.', '.............#=.', '...........>#...',
    '...........#....', '......##ccc.....', '....#...........', '...#............',
    '..D...*o##D.....', '.....#..........', '...|#...........', '...|............',
    '...|............', '..#=............', '.#..............', 'P#####....######',
  ] },
  { name: 'Высокая', en: 'The tall one', rows: [
    '..E.............', '.#.............#', '.............>#.', '...........##*..',
    '..........|.....', '..........|.....', '..........|.....', '..........|.....',
    '..........|.....', '.........#=.....', '........#.......', '.......D...*o##D',
    '......<...#.....', '......###.......', '.....#..........', '|##cc...........',
    '|...............', '|...............', '|...............', '|...............',
    '|...............', '=..............#', '..............#.', '.............*..',
    '....D.......D...', '...#............', '..#.............', '#..........>##o#',
    '...........#....', '..........#.....', '.....|#ccc......', '.....|..........',
    '.....|..........', '.....|..........', '....#=..........', '...#............',
    '#.*.............', '...............#', '...#o#D.......D.', '..#.............',
    '.#..............', 'P#####....######',
  ] },
];
const wrap = c => ((c % W) + W) % W;
const wdist = (a, b) => { const d = wrap(a - b); return d > W / 2 ? d - W : d; };
const smooth = u => u * u * (3 - 2 * u);

function parse(def) {
  const H = def.rows.length, tile = [], gems = new Set(), balls = [], birds = [], lifts = []; let start = null;
  def.rows.forEach((s, i) => {
    if (s.length !== W) throw new Error(`${def.name}: ряд ${i} длиной ${s.length}`);
    const r = H - 1 - i; tile[r] = [];
    for (let c = 0; c < W; c++) {
      const ch = s[c];
      tile[r][c] = '#*oP'.includes(ch) ? LEDGE : { c: CRUMBLE, D: DOOR, '=': LIFT, '|': SHAFT, E: EXIT }[ch] ?? EMPTY;
      if (ch === '*') gems.add(r * W + c);
      if (ch === 'o') balls.push({ c, r });
      if (ch === '>' || ch === '<') birds.push({ c, r, dir: ch === '>' ? 1 : -1 });
      if (ch === 'P') start = { c, r };
    }
  });
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (tile[r][c] === LIFT) {
    let r1 = r; while (tile[r1 + 1] && tile[r1 + 1][c] === SHAFT) r1++;
    lifts.push({ c, r0: r, r1 });
  }
  return { name: def.name, H, tile, gems, balls, birds, lifts, start };
}
const at = (m, c, r) => r < 0 || r >= m.H ? EMPTY : m.tile[r][wrap(c)];

// Куда приводит шаг или прыжок; solid(c, r) - можно ли стоять на клетке.
function walkTo(solid, c, r, d) {
  const n = wrap(c + d);
  if (solid(n, r + 1)) return { c: n, r: r + 1 };       // ступенька вверх - сама
  if (solid(n, r)) return { c: n, r };
  return { c: n, r, fall: true };
}
function jumpTo(solid, c, r, d) {
  const n = wrap(c + 2 * d);
  if (solid(n, r + 1)) return { c: n, r: r + 1 };
  if (solid(n, r)) return { c: n, r };
  return { c: n, r: r + 1, fall: true };
}
const landing = (solid, c, r) => { for (let y = Math.ceil(r) - 1; y >= 0; y--) if (solid(c, y)) return y; return -1; };

// Поиск пути до выхода (лифты считаются стоящими внизу). Нужен тестам и подсказке.
// Для малышей: у края ямы шаг сам становится прыжком, а в воду героиня не шагает.
function kidWalk(solid, c, r, d) {
  const w = walkTo(solid, c, r, d); if (!w.fall) return w;
  const j = jumpTo(solid, c, r, d); if (!j.fall) return { ...j, jump: true };
  return landing(solid, w.c, w.r) < 0 ? null : w;
}
function solve(m, from = m.start, kid = false) {
  const solid = (c, r) => { const v = at(m, c, r); return v === LEDGE || v === DOOR || v === EXIT || v === CRUMBLE || v === LIFT; };
  const key = (c, r) => r * W + c, prev = new Map([[key(from.c, from.r), null]]), q = [from];
  while (q.length) {
    const p = q.shift();
    if (at(m, p.c, p.r) === EXIT) {
      const path = []; for (let s = p; s; s = prev.get(key(s.c, s.r))) path.unshift(s);
      return path;
    }
    const next = [];
    for (const d of [1, -1]) for (const [kind, f] of [['walk', kid ? kidWalk : walkTo], ['jump', jumpTo]]) {
      let t = f(solid, p.c, p.r, d); if (!t) continue;
      if (t.fall) { const y = landing(solid, t.c, t.r); if (y < 0) continue; t = { c: t.c, r: y }; }
      next.push({ act: kind, d, c: t.c, r: t.r });
    }
    if (at(m, p.c, p.r) === DOOR) next.push({ act: 'door', c: wrap(p.c + 8), r: p.r });
    for (const L of m.lifts) if (L.c === p.c) {
      if (L.r0 === p.r) next.push({ act: 'up', c: p.c, r: L.r1 });
      if (L.r1 === p.r) next.push({ act: 'down', c: p.c, r: L.r0 });
    }
    for (const n of next) if (!prev.has(key(n.c, n.r))) { prev.set(key(n.c, n.r), p); q.push(n); }
  }
  return null;
}

class Tower {
  constructor({ level = 0, kid = true, enemies = true, lives = 3, score = 0 } = {}) {
    this.kid = kid; this.level = level; this.def = TOWERS[level]; const m = this.m = parse(this.def);
    this.score = score; this.lives = lives; this.time = 60 + m.H * 2; this.t = 0; this.evs = []; this.over = false; this.won = false;
    this.gems = new Set(m.gems); this.crumble = new Map(); this.shots = []; this.cool = 0; this.prev = {};
    this.lifts = m.lifts.map(L => ({ ...L, y: L.r0, target: L.r0, idle: 0 }));
    const e = enemies ? 1 : 0;
    this.balls = m.balls.slice(0, e * 99).map(b => ({ kind: 'ball', c0: b.c, r: b.r, x: b.c, y: b.r, dir: 1, alive: true, wait: 0 }));
    this.birds = m.birds.slice(0, e * 99).map(b => ({ kind: 'bird', c0: b.c, y0: b.r + 0.1, x: b.c, y: b.r + 0.1, dir: b.dir, alive: true, wait: 0 }));
    const s = m.start;
    this.hero = { c: s.c, r: s.r, x: s.c, y: s.r, face: 1, state: 'stand', t: 0, inv: 0, safe: { ...s } };
    this.best = s.r;
  }
  get H() { return this.m.H; }
  tile(c, r) { return at(this.m, c, r); }
  liftAt(c, r) { return this.lifts.find(L => L.c === wrap(c) && r >= L.r0 - 0.5 && r <= L.r1 + 0.5); }
  gone(c, r) { const k = this.crumble.get(r * W + wrap(c)); return !!(k && k.gone > 0); }
  solid(c, r) {
    const v = this.tile(c, r);
    if (v === LEDGE || v === DOOR || v === EXIT) return true;
    if (v === CRUMBLE) return !this.gone(c, r);
    if (v === LIFT || v === SHAFT) { const L = this.liftAt(c, r); return !!L && Math.abs(L.y - r) < 0.02; }
    return false;
  }
  enemies() { return [...this.balls, ...this.birds]; }
  emit(type, o = {}) { this.evs.push({ type, ...o }); }
  drain() { const e = this.evs; this.evs = []; return e; }
  hint() { const h = this.hero; if (h.state !== 'stand') return null; const p = solve(this.m, { c: h.c, r: h.r }, this.kid); return p && p.slice(1); }

  tick(dt, inp = {}) {
    const h = this.hero, prev = this.prev, edge = k => inp[k] && !prev[k]; this.prev = { ...inp };
    if (this.over) return;
    this.t += dt; h.inv = Math.max(0, h.inv - dt); this.cool = Math.max(0, this.cool - dt);
    if (h.state === 'win') { h.t += dt; return; }
    if (!this.kid && h.state !== 'water') { this.time -= dt; if (this.time <= 0) { this.time = 60 + this.m.H * 2; this.emit('timeout'); this.lose(); if (this.over) return; } }
    this.liftsTick(dt); this.crumbleTick(dt); this.enemiesTick(dt);
    const solid = (c, r) => this.solid(c, r);
    switch (h.state) {
      case 'stand': {
        if (this.tile(h.c, h.r) === EXIT) return this.win();
        if (!solid(h.c, h.r)) { this.fall(h.r); break; }
        const L = this.liftAt(h.c, h.r);
        if (L && inp.up && h.r < L.r1) { h.state = 'ride'; h.lift = L; L.target = L.r1; this.emit('lift'); break; }
        if (L && inp.down && h.r > L.r0) { h.state = 'ride'; h.lift = L; L.target = L.r0; this.emit('lift'); break; }
        if (edge('up') && this.tile(h.c, h.r) === DOOR) { h.state = 'door'; h.t = 0; h.from = h.x; this.emit('door'); break; }
        if (edge('shoot') && this.cool <= 0 && this.shots.length < 2) { this.cool = 0.35; this.shots.push({ x: h.x + h.face * 0.3, y: h.y + 0.6, dir: h.face, d: 0 }); this.emit('shot'); }
        const d = inp.left ? -1 : inp.right ? 1 : 0;
        if (edge('jump') || (edge('up') && !L)) { if (d) h.face = d; this.start(jumpTo(solid, h.c, h.r, h.face), 2, this.kid ? 0.5 : 0.42); this.emit('jump'); break; }
        if (d) {
          h.face = d; const w = this.kid ? kidWalk(solid, h.c, h.r, d) : walkTo(solid, h.c, h.r, d);
          if (!w) { if ((h.balk = (h.balk || 0) - dt) <= 0) { h.balk = 0.6; this.emit('edge'); } break; }
          if (w.jump) { this.start(w, 2, 0.5); this.emit('jump'); } else this.start(w, 1, this.kid ? 0.22 : 0.16);
        } else h.balk = 0;
        break;
      }
      case 'move': {
        const u = Math.min(1, (h.t += dt) / h.dur), m = h.move;
        h.x = h.from.x + h.face * m.n * u;
        h.y = m.n === 2 ? h.from.y + (m.r - h.from.y) * u + 4 * 1.1 * u * (1 - u) : h.from.y + (m.r - h.from.y) * smooth(u);
        if (u >= 1) {
          h.c = m.c; h.x = m.c;
          if (m.fall) this.fall(m.r);
          else this.land(m.r);
        }
        break;
      }
      case 'fall': {
        h.vy = Math.min(14, h.vy + 26 * dt); const ny = h.y - h.vy * dt;
        let landed = false;
        for (let rr = Math.ceil(h.y) - 1; rr >= Math.ceil(ny) && rr >= 0; rr--) if (solid(h.c, rr)) { this.land(rr); landed = true; break; }
        if (!landed) { h.y = ny; if (ny < -0.9) { h.state = 'water'; h.t = 0; this.emit('splash'); } }
        break;
      }
      case 'ride': {
        const L = h.lift; h.y = L.y;
        if (L.y === L.target) { h.r = L.y; h.state = 'stand'; this.arrive(); }
        break;
      }
      case 'door': {
        const u = Math.min(1, (h.t += dt) / 1.0);
        h.x = h.from + h.face * 8 * smooth(u);
        if (u >= 1) { h.c = wrap(h.c + 8); h.x = h.c; h.state = 'stand'; this.arrive(); }
        break;
      }
      case 'water': {
        if ((h.t += dt) > 1.4) {
          if (!this.kid) { this.lose(); if (this.over) return; }
          Object.assign(h, { c: h.safe.c, r: h.safe.r, x: h.safe.c, y: h.safe.r, state: 'stand', inv: 2 }); this.emit('rescue');
        }
        break;
      }
    }
    h.x = wrap(h.x);
    this.shotsTick(dt); this.collide();
  }
  start(m, n, dur) { const h = this.hero; h.state = 'move'; h.move = { ...m, n }; h.from = { x: h.c, y: h.r }; h.t = 0; h.dur = dur; }
  fall(y) { const h = this.hero; h.state = 'fall'; h.y = y; h.vy = 0; }
  land(r) { const h = this.hero; const hard = h.state === 'fall' && h.vy > 6; h.r = r; h.y = r; h.state = 'stand'; this.emit('land', { hard }); this.arrive(); }
  arrive() {
    const h = this.hero, k = h.r * W + h.c, v = this.tile(h.c, h.r);
    if (this.gems.delete(k)) { this.score += 100; this.emit('gem', { c: h.c, r: h.r }); }
    if (h.r > this.best) { this.score += 10 * (h.r - this.best); this.best = h.r; }
    if (v === LEDGE || v === DOOR) h.safe = { c: h.c, r: h.r };
  }
  win() { const h = this.hero; h.state = 'win'; h.t = 0; this.won = true; const bonus = 500 + (this.kid ? 0 : Math.floor(this.time) * 10); this.score += bonus; this.emit('win', { bonus }); }
  lose() { if (--this.lives <= 0) { this.over = true; this.emit('over'); } else this.emit('life'); }
  liftsTick(dt) {
    const h = this.hero;
    for (const L of this.lifts) {
      const on = (h.state === 'ride' && h.lift === L) || ((h.state === 'stand' || (h.state === 'move' && h.t < 0.1)) && h.c === L.c && Math.abs(L.y - h.r) < 0.02);
      if (L.y !== L.target) { const s = 2.6 * dt, d = L.target - L.y; L.y = Math.abs(d) <= s ? L.target : L.y + Math.sign(d) * s; }
      else if (!on && L.y !== L.r0) { if ((L.idle += dt) > 1.2) { L.target = L.r0; L.idle = 0; } }
      else L.idle = 0;
    }
  }
  crumbleTick(dt) {
    const h = this.hero;
    for (const [k, s] of this.crumble) if (s.gone > 0 && (s.gone -= dt) <= 0) { s.gone = 0; s.stood = 0; this.emit('restore', { c: k % W, r: k / W | 0 }); }
    if ((h.state === 'stand' || (h.state === 'move' && h.t < 0.12)) && this.tile(h.c, h.r) === CRUMBLE && !this.gone(h.c, h.r)) {
      const k = h.r * W + h.c, s = this.crumble.get(k) || { stood: 0, gone: 0 }; this.crumble.set(k, s);
      if ((s.stood += dt) > (this.kid ? 0.9 : 0.55)) { s.gone = 6; s.stood = 0; this.emit('crumble', { c: h.c, r: h.r }); }
    }
  }
  enemiesTick(dt) {
    const sp = this.kid ? 0.6 : 1;
    for (const e of this.enemies()) {
      if (!e.alive) { if ((e.wait -= dt) <= 0) { e.alive = true; e.x = e.c0; this.emit('back', { e }); } continue; }
      if (e.kind === 'ball') {
        e.x = wrap(e.x + e.dir * 1.6 * sp * dt);
        const front = wrap(Math.floor(e.x + 0.5 + e.dir * 0.5)), v = this.tile(front, e.r);
        if (!(v === LEDGE || v === DOOR || (v === CRUMBLE && !this.gone(front, e.r)))) { e.dir = -e.dir; e.x = wrap(Math.round(e.x)); }
      } else { e.x = wrap(e.x + e.dir * 1.8 * sp * dt); e.y = e.y0 + Math.sin(this.t * 2.2 + e.c0) * 0.25; }
    }
  }
  shotsTick(dt) {
    this.shots = this.shots.filter(s => {
      s.x = wrap(s.x + s.dir * 7 * dt); s.d += 7 * dt; if (s.d > 5.5) return false;
      for (const e of this.enemies()) if (e.alive && Math.abs(wdist(s.x, e.x)) < 0.5 && Math.abs(s.y - this.center(e)) < 0.65) {
        e.alive = false; e.wait = this.kid ? 6 : 8; this.score += 250; this.emit('pop', { e }); return false;
      }
      return true;
    });
  }
  center(e) { return e.kind === 'ball' ? e.r + 0.35 : e.y + 0.4; }
  collide() {
    const h = this.hero;
    if (h.inv > 0 || !['stand', 'move', 'ride', 'fall'].includes(h.state)) return;
    for (const e of this.enemies()) {
      if (!e.alive || Math.abs(wdist(h.x, e.x)) > 0.55 || Math.abs(h.y + 0.7 - this.center(e)) > 0.75) continue;
      e.dir = -e.dir; this.emit('hit', { e });
      if (this.kid) { h.inv = 1.6; return; }
      h.inv = 1.2;
      if (h.state === 'stand' || h.state === 'move') { h.c = wrap(Math.round(h.x)); h.x = h.c; this.fall(h.y - 0.01); }
      return;
    }
  }
}
Object.assign(Tower, { Tower, W, TOWERS, EMPTY, LEDGE, CRUMBLE, DOOR, LIFT, SHAFT, EXIT, parse, solve, walkTo, jumpTo, kidWalk, wrap, wdist });
if (typeof module !== 'undefined') module.exports = Tower; else root.Tower = Tower;
})(this);
