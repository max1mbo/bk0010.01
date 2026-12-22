// SPDX-License-Identifier: AGPL-3.0-or-later
// Ядро v2: уровень «Клада» на эмуляторе - снимок, ключ состояния, смысловые действия, раскрытие узла.
// Действие - данные, а не такты:
//   'left' 'right' 'up' 'down'  - держать стрелку, пока герой не сменит клетку (и долететь, если падает)
//   'wait'                      - постоять 0,25 с;  ['w', n] - постоять ровно n тактов страницы
//   'lat' 'rus'                 - огонь вправо / влево, пока кирпич не прогорит
//   ['fs', ход, огонь, ряд]     - шаг в пустоту и огонь, когда герой в падении войдёт в ряд: висит, пока жжёт
//   ['rec', клавиша, держать, ждать] - запись чужого плана как есть (подсказка поиску)
// Исполнение даёт записи плана [клавиша, держать, ждать] в тактах по 30000 - их проигрывает «Смотреть».
// Снимок - только младшие 16 КБ памяти (игра и её данные), экран и ПЗУ не нужны.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const BK = require('../src/bk.js'), K = require('../src/klad.js'), Bot = require('../src/klad-bot.js'), R = require('./rules.js');
const ROOT = path.join(__dirname, '..');
const LOW = 0o40000, LEAD = 300;
const MOVES = ['left', 'right', 'up', 'down'], BASIC = [...MOVES, 'wait', 'lat', 'rus'];
let ROMS = null;
const roms = () => ROMS ||= Object.fromEntries([['monitor', 'monitor.rom'], ...['klad1', 'klad1b', 'klad2', 'klad3'].map(g => [g, g + '.bin'])]
  .map(([k, f]) => [k, fs.readFileSync(path.join(ROOT, 'roms', f))]));

// game - 'klad1' 'klad1b' 'klad2' 'klad3'; walk - человечки ходят; all - набор «все клады» в «Кладе»
// (выйти можно, только собрав клады; клад-двойник 5 - тоже клад). В «Кладе-2» и «-3» клады нужны всегда.
function make({ game = 'klad1', level, walk = false, all = false, lead = LEAD }) {
  const L = level, LAST = K.GAMES[game].levels, needAll = all || game === 'klad2' || game === 'klad3';
  const ITEMS = all ? [4, 5] : [4];
  const fresh = () => K.start(roms(), game, { level: L, speed: 1, sleep: !walk });
  const b = fresh();
  for (let i = 0; i < lead; i++) b.run(R.CHUNK);
  const lives0 = K.lives(b);
  // гибель посреди действия: жизней стало меньше хоть на такт (жизнь за клад начислена и тут же списана -
  // итог «не меньше, чем до действия», а герой погиб: клад-1 14). Сторожим каждый такт
  let died = false, livesTick = lives0, drowned = 0;
  const run0 = b.run;
  b.run = function (cycles) {
    run0.call(this, cycles); const l = K.lives(this); if (l < livesTick) died = true; livesTick = l;
    drowned |= goneNow();
  };
  const of = (bk, t) => { const o = []; for (let i = 0; i < R.N; i++) if (bk.mem[K.A.MAP + 2 * i] === t) o.push(i); return o; };
  const left = (bk = b) => ITEMS.reduce((n, t) => n + of(bk, t).length, 0);
  const passed = bk => R.passed(bk, L, LAST);
  const BR = of(b, R.TYPE.brick), EXITS = of(b, R.TYPE.exit);

  const snap = () => { const s = {}; for (const k in b) { const v = b[k]; if (k === 'onSpeaker' || typeof v === 'function') continue; s[k] = k === 'mem' ? v.slice(0, LOW) : ArrayBuffer.isView(v) ? v.slice() : v; } return s; };
  const holes = () => { let s = ''; for (const i of BR) if (b.mem[K.A.MAP + 2 * i] !== R.TYPE.brick) s += i + ','; return s; };
  const key = () => {
    let s = R.heroAt(b) + ':' + R.foes(b).map(e => e.at).join(':') + ':';
    for (let i = 0; i < R.N; i++) s += String.fromCharCode(b.mem[K.A.MAP + 2 * i] + 48);
    return crypto.createHash('md5').update(s).digest('base64').slice(0, 16);
  };
  const fallingNow = () => { const c = R.cells(b)[R.heroAt(b)]; return !(c & R.BIT.FLOOR) || R.w(b, R.OBJ.hero.state) === R.FALLING && !!(c & R.BIT.THROUGH); };
  const brickIn = (row, col, dx) => { for (let x = col + dx; x >= 0 && x < R.COLS; x += dx) { const t = b.mem[K.A.MAP + 2 * (row * R.COLS + x)]; if (t === R.TYPE.wall) return -1; if (t === R.TYPE.brick) return row * R.COLS + x; } return -1; };
  function fallShot(move, fire, row) {
    const before = R.heroAt(b); let h1 = 0, w1 = 0, h2 = 0, w2 = 0;
    b.key(BK.KEY[move]); b.keyDown = true;
    while (h1 < 100 && R.heroAt(b) === before) { b.run(R.CHUNK); h1++; }
    b.keyDown = false; if (R.heroAt(b) === before) return null;
    while (R.heroAt(b) >> 5 < row && fallingNow() && w1 < 300) { b.run(R.CHUNK); w1++; }
    if (R.heroAt(b) >> 5 !== row) return null;
    const j = brickIn(row, R.heroAt(b) & 31, fire === 'lat' ? 1 : -1); if (j < 0) return null;
    const limit = 60 + 8 * Math.abs((j & 31) - (R.heroAt(b) & 31));
    b.key(BK.KEY[fire]); b.keyDown = true;
    while (h2 < limit && b.mem[K.A.MAP + 2 * j] !== 0) { b.run(R.CHUNK); h2++; }
    b.keyDown = false; if (b.mem[K.A.MAP + 2 * j] !== 0) return null;
    while (fallingNow() && w2 < 300) { b.run(R.CHUNK); w2++; }
    return [{ key: move, hold: h1, wait: w1 }, { key: fire, hold: h2, wait: w2 }];
  }
  // ряды пролёта после шага move в пустоту - где в падении есть по чему стрелять
  function fallShots() {
    const c = R.cells(b), h = R.heroAt(b), out = [];
    for (const [mv, d] of [['left', -1], ['right', 1], ['down', 32]]) {
      if (!R.moves(c, h).includes(h + d) || c[h + d] & R.BIT.FLOOR) continue;
      const to = R.land(c, h + d); if (to < 0) continue;
      for (let r = (h + d) >> 5; r <= to >> 5; r++) for (const f of ['lat', 'rus']) if (brickIn(r, (h + d) & 31, f === 'lat' ? 1 : -1) >= 0) out.push(['fs', mv, f, r]);
    }
    return out;
  }
  // исполнить действие от текущего состояния: записи плана или null (не вышло)
  function run(a) {
    died = false; livesTick = K.lives(b); drowned = 0;
    if (typeof a === 'string') { const m = Bot.act(b, a, 1, needAll); return m && [m]; }
    if (a[0] === 'w') { for (let i = 0; i < a[1]; i++) b.run(R.CHUNK); return [{ key: null, hold: 0, wait: a[1] }]; }
    if (a[0] === 'fs') return fallShot(a[1], a[2], a[3]);
    if (a[0] === 'rec') { const m = { key: a[1], hold: a[2], wait: a[3] }; Bot.replay(b, [m]); return [m]; }
    throw new Error('действие ' + JSON.stringify(a));
  }

  // Оценка: путь до цели по битам с выстрелами (Bot.dig); «все клады» - 40 за клад + путь до ближайшего.
  // Человечки ходят: гонка - человечек, успевающий к выходу раньше героя (36 вызовов на клетку против 20), - штраф.
  function race(h) {
    if (!walk || !EXITS.length) return 0;
    const c = R.cells(b), dh0 = R.bfs(c, R.heroAt(b)), dh = Math.min(...EXITS.map(x => dh0[x]));
    const hc = (dh < R.FAR ? dh : h) * R.TIME.HERO_STEP; let p = 0;
    for (const e of R.foes(b)) {
      if (e.at < 0) continue;
      const d = R.bfs(c, e.at), de = Math.min(...EXITS.map(x => d[x]));
      if (de < R.FAR && de * R.TIME.FOE_STEP < hc) p += Math.min(30, Math.ceil((hc - de * R.TIME.FOE_STEP) / R.TIME.FOE_STEP));
    }
    return p;
  }
  // «Все клады»: 40 за клад + путь до лучшего клада, после которого можно выбраться: клад берут на лету в колодце,
  // а падение может кончиться ямой у запертой двери (клад-1, 16: (14,10) над ямой (18,10), ключ (3,8) не взят).
  // Такой клад засчитывается только через ключ: путь к ключу, от него к кладу, а дверь тогда открыта.
  const outMemo = new Map(), UNSURE = 100;
  function out(cell, g, open) {
    const L = cell[g] & R.BIT.FLOOR && !(cell[g] & R.BIT.THROUGH) ? g : R.land(cell, g);
    if (L < 0) return false;
    const k = L + ':' + open + ':' + holes();
    let v = outMemo.get(k);
    if (v === undefined) {
      const e = R.dig(cell, L, open, true, EXITS);
      v = EXITS.some(x => e[x] < R.FAR);
      if (outMemo.size > 50000) outMemo.clear();
      outMemo.set(k, v);
    }
    return v;
  }
  function allEst() {
    const cell = R.cells(b), here = R.heroAt(b), items = ITEMS.flatMap(t => of(b, t)), keys = of(b, R.TYPE.key), goals = items.length ? items : EXITS;
    const near = (d, l) => l.reduce((m, i) => Math.min(m, d[i]), R.FAR);
    const d0 = R.dig(cell, here, !keys.length, true, keys.concat(goals));
    const viaKey = keys.filter(k => d0[k] < R.FAR).map(k => [d0[k], R.dig(cell, k, true, true, goals)]);
    if (!items.length) {
      let d = near(d0, EXITS);
      for (const [dk, dd] of viaKey) d = Math.min(d, dk + near(dd, EXITS));
      return d >= R.FAR ? 500 : d;
    }
    // прямо (двери как сейчас) и через ключ (двери открыты) - отдельно, по 3 ближайших: прямые за закрытой дверью
    // проваливаются все, и «через ключ» не должны теряться за ними
    const direct = [], key = [];
    for (const g of items) {
      if (d0[g] < R.FAR) direct.push([d0[g], g]);
      for (const [dk, dd] of viaKey) if (dd[g] < R.FAR) key.push([dk + dd[g], g]);
    }
    let best = R.FAR;
    for (const [list, open] of [[direct, !keys.length], [key, true]]) {
      list.sort((p, q) => p[0] - q[0]);
      for (const [d, g] of list.slice(0, 3)) if (d < best && out(cell, g, open)) { best = d; break; }
    }
    if (best < R.FAR) return items.length * 40 + best;
    // ни после одного из ближайших кладов модель не видит выхода. Это не доказанный тупик: модель может не знать
    // трюка (к ключу на клад-1 14 и 16 - тоннель с таймингом). Штраф UNSURE, а «тупик» (500) - только когда
    // не достать ни одного клада
    direct.sort((p, q) => p[0] - q[0]);
    return items.length * 40 + (direct.length ? direct[0][0] + UNSURE : 500);
  }
  const est = () => { const h = all ? allEst() : Bot.estimate(b, needAll); return needAll && left() ? h : h + race(h); };
  // sig - что осталось собрать: клетки кладов и ключей (ячейка архива подцелей)
  const sig = () => ITEMS.flatMap(t => of(b, t)).concat(['k'], of(b, R.TYPE.key)).join(',');
  // gone - кто из человечков убран: утонул и стоит в точке появления, ждёт счётчика (бит 1 - первый, 2 - второй)
  // утонувший стоит в точке появления 1-2 с, и долгое действие это проскакивает: сторожим каждый такт действия
  function goneNow() { const sp = R.spawn(b); return R.foes(b).reduce((m, e, j) => m | (e.at === sp[j] && e.delay > 0 ? 1 << j : 0), 0); }
  const gone = () => goneNow() | drowned;
  const info = () => { const f = R.foes(b); return { hero: R.heroAt(b), foes: f.map(e => e.at), holes: holes(), left: needAll ? left() : 0, sig: sig(), gone: gone() }; };

  const mine = new Set();          // ключи, уже отданные этим ядром
  // раскрыть узел: потомки { s, acts, mv, key, h, ...info } или { done, acts, mv } / { dead } / { dup }
  function expand(s) {
    b.load(s);
    const left0 = needAll ? left() : 0, out = [];
    for (const a of [...BASIC, ...fallShots()]) {
      b.load(s);
      const m = run(a); if (!m) continue;
      if (passed(b)) { if (all && left0) { out.push({ dead: true }); continue; } out.push({ done: true, act: a, mv: m }); break; }
      if (dead()) { out.push({ dead: true }); continue; }
      const k = key(); if (mine.has(k)) { out.push({ dup: true }); continue; }
      mine.add(k);
      out.push({ s: snap(), act: a, mv: m, key: k, h: est(), ...info() });
    }
    return out;
  }
  const start = snap();
  const root = () => { b.load(start); return { s: start, key: key(), h: est(), ...info() }; };
  // исполнить список действий с нуля: записи плана (с ожиданием старта) или null
  function exec(acts) {
    b.load(start); const out = [{ key: null, hold: 0, wait: lead }];
    for (const a of acts) {
      const n0 = all ? left() : 0, m = run(a); if (!m) return null;
      out.push(...m);
      if (dead()) return null;
      if (passed(b)) return all && n0 ? null : out;
    }
    return null;
  }
  // проверка записей плана с нуля на свежей машине: пройден и (для «все клады») без кладов на карте
  function verify(recs) {
    const r = fresh();
    for (const m of recs) { const n = needAll ? left(r) : 0; Bot.replay(r, [m]); if (passed(r)) return !needAll || n === 0; }
    return false;
  }
  // узел из текущего состояния машины (для подсказки): как потомок в expand
  const node = () => ({ s: snap(), key: key(), h: est(), ...info() });
  function dead() { return died || R.foes(b).some(e => e.at === R.heroAt(b)); }
  return { b, game, level: L, walk, all, start, root, expand, run, exec, verify, passed, left, lives0, fallingNow, lead, node, dead, est, reset: () => mine.clear() };
}

module.exports = { make, roms, MOVES, BASIC, LEAD };
