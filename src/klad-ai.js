// SPDX-License-Identifier: AGPL-3.0-or-later
// Хитрые человечки для «Клада». Оригинальный ИИ жадный: шаг по горизонтали к герою, если нельзя - по вертикали,
// иначе стоит. Ходит он к клетке, на которую указывает одно слово в его коде. Мы направляем это слово
// на свою цель - следующую клетку пути - и оставляем оригиналу всё остальное: шаги, падение, поимку.
// Характер: видит или слышит героя - гонится (второй обходит с другой стороны), потерял - ищет там,
// где видел, потом бродит, но чует, куда идти. Иногда ошибается и бежит напрямик, как в 1987 году.
(function (root) {
'use strict';
const K = typeof module !== 'undefined' ? require('./klad.js') : root.Klad;
const { A, T } = K;
// Биты в старшем байте клетки, по коду человечков: куда можно идти и есть ли опора.
const RIGHT = 0o100000, LEFT = 0o40000, UP = 0o20000, DOWN = 0o10000, FLOOR = 0o4000, THROUGH = 0o2000;
const FALLING = 8, N = 704, FAR = 1e9;
const MEN = [{ a: 0o14430, aim: A.AIM1, goal: A.GOAL1 }, { a: 0o14440, aim: A.AIM2, goal: A.GOAL2 }];
// По скорости 1..4: как часто ошибается и за сколько шагов слышит героя.
const TUNE = { 1: { blunder: 0.06, hear: 8 }, 2: { blunder: 0.12, hear: 7 }, 3: { blunder: 0.2, hear: 6 }, 4: { blunder: 0.3, hear: 5 } };
const MEMORY = 6, STUCK = 2.5;            // секунды
const SCENT = 0.5;                        // как часто, бродя, идёт на запах героя
const SHARE = 4, CROWD = 10;              // цена клетки на пути первого и клетки, где стоит другой

const w = (bk, a) => bk.mem[a] | bk.mem[a + 1] << 8;
const at = (bk, a) => (w(bk, a + 2) - A.MAP) >> 1;

function rng(seed) {                      // mulberry32: в тестах ходы повторяются
  return () => {
    seed = seed + 0x6d2b79f5 | 0; let t = seed;
    t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// Куда человечек может шагнуть из клетки i - те же проверки, что в его коде.
function moves(cell, i) {
  const c = cell[i], out = [];
  const deadly = j => { const t = cell[j] & 255; return t === T.water || t === T.deep; };
  const go = j => { if (!deadly(j)) out.push(j); };
  if (!(c & FLOOR)) {                     // без опоры падает, пока клетки сквозные (0o2000)
    let j = i + 32;
    while (j < N && cell[j] & THROUGH && !deadly(j)) j += 32;
    if (j < N) go(j);
    return out;
  }
  if (c & RIGHT && (i & 31) < 31 && (cell[i + 1] & 255) !== T.wall) go(i + 1);
  if (c & LEFT && (i & 31) > 0 && (cell[i - 1] & 255) !== T.wall) go(i - 1);
  if (c & UP && i >= 32) go(i - 32);
  if (c & DOWN && i + 32 < N) go(i + 32);
  return out;
}

// Кратчайшие пути из from; extra(j) - добавка за вход в клетку j. Очередь по корзинам: цены маленькие.
function search(cell, from, extra) {
  const dist = new Int32Array(N).fill(FAR), prev = new Int16Array(N).fill(-1), q = [];
  dist[from] = 0; q[0] = [from];
  for (let d = 0; d < q.length; d++) {
    const b = q[d]; if (!b) continue;
    for (const i of b) {
      if (dist[i] !== d) continue;
      for (const j of moves(cell, i)) {
        const nd = d + 1 + extra(j);
        if (nd < dist[j]) { dist[j] = nd; prev[j] = i; (q[nd] ||= []).push(j); }
      }
    }
  }
  return { dist, prev };
}
function path(prev, from, to) {
  const p = [to];
  while (p[0] !== from) p.unshift(prev[p[0]]);
  return p;
}
// Дальняя клетка, до которой путь идёт прямо: жадный шаг оригинала дойдёт до неё без остановок.
function straight(p) {
  if (p.length < 2) return p[0];
  const d = p[1] - p[0]; let k = 1;
  while (k + 1 < p.length && p[k + 1] - p[k] === d) k++;
  return p[k];
}
// Видит, если герой в том же ряду или на той же лестнице и туда можно пройти напрямую.
function sees(cell, from, to) {
  if (from === to) return true;
  const sameRow = from >> 5 === to >> 5, sameCol = (from & 31) === (to & 31);
  if (!sameRow && !sameCol) return false;
  const d = sameRow ? Math.sign(to - from) : 32 * Math.sign(to - from);
  for (let i = from; i !== to; i += d) if (!moves(cell, i).includes(i + d)) return false;
  return true;
}

function attach(bk, { speed = 4, rng: rand = Math.random } = {}) {
  const tune = TUNE[speed] || TUNE[4], hz = 3000000;
  const st = MEN.map(() => ({ cell: -1, mode: 'wander', last: -1, seenAt: -FAR, wander: -1, blunder: false, movedAt: 0, plan: [] }));
  const heroCell = () => (w(bk, A.HERO) - A.MAP) >> 1;
  const aimAt = (m, i) => { bk.mem[m.goal] = A.MAP + 2 * i; bk.mem[m.goal + 1] = A.MAP + 2 * i >> 8; };
  MEN.forEach(m => { aimAt(m, heroCell()); bk.mem[m.aim] = m.goal; bk.mem[m.aim + 1] = m.goal >> 8; });

  // Бродит, но чует героя: в половине случаев идёт туда, где тот сейчас.
  function pickWander(s, dist, here, cell, hero) {
    if (dist[hero] < FAR && rand() < SCENT) { s.wander = hero; return; }
    const near = [], any = [];
    for (let i = 0; i < N; i++) if (i !== here && dist[i] < FAR && cell[i] & FLOOR) (dist[i] >= 4 && dist[i] <= 16 ? near : any).push(i);
    const from = near.length ? near : any;
    s.wander = from.length ? from[Math.floor(rand() * from.length)] : here;
  }

  function step() {
    const now = bk.cycles, hero = heroCell(), cell = new Uint16Array(N);
    for (let i = 0; i < N; i++) cell[i] = w(bk, A.MAP + 2 * i);
    if (hero < 0 || hero >= N) return;
    const where = MEN.map(m => at(bk, m.a));
    MEN.forEach((m, k) => {
      const s = st[k], here = where[k];
      if (here <= 0 || here >= N) { s.cell = -1; s.plan = []; return aimAt(m, hero); }   // человечка нет
      if (w(bk, m.a) === FALLING) return;
      if (here !== s.cell) {
        const near = s.cell >= 0 && [1, 32].includes(Math.abs(here - s.cell));
        if (!near) Object.assign(s, { mode: 'wander', last: -1, wander: -1, seenAt: -FAR });  // новый зал или поймал
        s.cell = here; s.movedAt = now; s.blunder = rand() < tune.blunder;
      }
      const other = where[1 - k], shared = new Set(k === 1 && st[0].mode === 'chase' ? st[0].plan.slice(0, -2) : []);
      const { dist, prev } = search(cell, here, j => (j === other ? CROWD : 0) + (shared.has(j) ? SHARE : 0));
      if (sees(cell, here, hero) || dist[hero] <= tune.hear) { s.mode = 'chase'; s.last = hero; s.seenAt = now; }
      else if (s.mode === 'chase') s.mode = 'search';
      if (s.mode === 'search' && (now - s.seenAt > MEMORY * hz || here === s.last || dist[s.last] >= FAR)) { s.mode = 'wander'; s.wander = -1; }
      if (now - s.movedAt > STUCK * hz) { s.movedAt = now; s.blunder = false; s.wander = -1; }
      if (s.mode === 'wander' && (s.wander < 0 || s.wander === here || dist[s.wander] >= FAR)) pickWander(s, dist, here, cell, hero);
      let goal = s.mode === 'chase' ? hero : s.mode === 'search' ? s.last : s.wander;
      if (s.mode === 'chase' && s.blunder) { s.plan = []; return aimAt(m, hero); }   // напрямик, как в оригинале
      if (dist[goal] >= FAR) {                // не дойти: встать как можно ближе
        let best = here, bd = FAR;
        const r = goal >> 5, c = goal & 31;
        for (let i = 0; i < N; i++) if (dist[i] < FAR) { const d = Math.abs((i >> 5) - r) * 2 + Math.abs((i & 31) - c); if (d < bd) { bd = d; best = i; } }
        goal = best;
      }
      s.plan = path(prev, here, goal);
      aimAt(m, straight(s.plan));
    });
  }
  return { step, state: st };
}

const KladAI = { attach, rng, moves, search, sees };
if (typeof module !== 'undefined') module.exports = KladAI; else root.KladAI = KladAI;
})(this);
