// SPDX-License-Identifier: AGPL-3.0-or-later
// Решатель «Клада» для планов «Смотреть»: трёхслойный поиск на эмуляторе.
//   примитивы (Bot.act) -> макродействия (дойти до клетки; дойти до стрелка и выстрелить; провалиться в люк;
//   с ходящими человечками - дойти мимо них, foeplan.js) -> подзадачи «взять цель» (лучший-первый поиск по снимкам
//   после макро) -> этапы (луч по порядку целей, обход кладов, архив, исследование, когда модель целей не видит).
//
//   node solve.js уровень [маршрут-до-старта]
//   окружение: GAME=klad1|klad1b|klad2|klad3, WALK=1 - человечки ходят, ALLCH=1 - «все клады» в «Кладе»,
//     SAVE=1 - записать пройденный план в data/plans (BETTER=1 - и поверх, если быстрее),
//     LOG=путь - подробный журнал по шагам; ширина и бюджеты: BEAM, KT, SUB, W, NOV, ARCH, SAFEN, MARGIN, ...
//   Пример: GAME=klad1 WALK=1 SAVE=1 BEAM=8 KT=6 SUB=800 LOG=runs/k10.log node solve.js 10
// Служебные снимки (лучшее состояние, тупики) пишутся в runs/.
const P = __dirname, fs = require('fs'), RUNS = `${__dirname}/runs`;
fs.mkdirSync(RUNS, { recursive: true });
const K = require(P + '/src/klad.js'), Bot = require(P + '/src/klad-bot.js');
const GAME = process.env.GAME || 'klad1', LEVEL = +(process.argv[2] || 17);
const roms = { monitor: fs.readFileSync(P + '/roms/monitor.rom') }; roms[K.GAMES[GAME].rom] = fs.readFileSync(`${P}/roms/${K.GAMES[GAME].rom}.bin`);
const N = 704, FAR = 1e9, FLOOR = 0o4000, f = j => `(${j >> 5},${j & 31})`;
// ALLCH: в «Кладе» (где выход открыт сразу) собрать все клады - выход до тех пор запретная клетка
const ALLCH = !!process.env.ALLCH, all = GAME === 'klad2' || GAME === 'klad3' || ALLCH;
// в «Кладе» предмет 5 нарисован точно как клад (у нас он звался «жизнью»): для «всех кладов» он тоже клад
const ITEMS = ALLCH ? [4, 5] : [4], isChest = t => ITEMS.includes(t), chestsOf = bk => ITEMS.flatMap(t => K.find(bk, t));
const doneIn = bk => K.level(bk) > LEVEL || bk.mem[K.A.MAP + 2 * Bot.heroAt(bk)] === K.T.exit && !(all && chestsOf(bk).length);
const W = +process.env.W || 3, NEXT0 = process.env.NEXT ?? '0', MAXEXP = +process.env.EXP || 400, EVERY = +process.env.EVERY || 50;
// лог: подробности в файл (LOG=путь), сводка раз в EVERY раскрытий - в stdout
const LOG = process.env.LOG ? fs.openSync(process.env.LOG, 'w') : null, log = s => { if (LOG) fs.writeSync(LOG, s + '\n'); };
const CH = { 0: ' ', 1: 'E', 4: '$', 5: '+', 6: 'k', 7: '=', 8: 'H', 9: 'd', 10: 'D', 11: '#', 12: 'b', 13: '~', 14: 'W' };
const mapText = () => { const at = Bot.heroAt(b), out = []; for (let y = 0; y < 22; y++) { let t = ''; for (let x = 0; x < 32; x++) { const i = y * 32 + x, v = b.mem[K.A.MAP + 2 * i]; t += i === at ? '@' : CH[v] ?? '*'; } out.push(String(y).padStart(2) + ' ' + t); } return out.join('\n'); };
const why = new Map(), why1 = r => why.set(r, (why.get(r) || 0) + 1);

const SLEEP = !process.env.WALK, ENEMIES = SLEEP ? 'sleep' : 'walk';
const b = K.start(roms, GAME, { level: LEVEL, speed: 1, sleep: SLEEP });
// человечек в клетке героя - гибель сразу (жизнь игра спишет позже)
const w16 = a => b.mem[a] | b.mem[a + 1] << 8, caught = () => !SLEEP && (w16(K.A.E1) === w16(K.A.HERO) || w16(K.A.E2) === w16(K.A.HERO));
const bits = () => { let x = 0; for (let i = 0; i < N; i++) if (b.mem[K.A.MAP + 2 * i + 1]) x++; return x; };
const fallingNow = () => { const c = b.mem[K.A.MAP + 2 * Bot.heroAt(b) + 1] << 8; return !(c & FLOOR); };
// падение на старте: и по биту пола, и по состоянию игры (8 - падает, сквозь клетки с полом и мостами тоже)
const fallState = () => (b.mem[0o14420] | b.mem[0o14421] << 8) === 8 && (b.mem[K.A.MAP + 2 * Bot.heroAt(b) + 1] << 8 & 0o2000);
let lead = 0; for (let same = 0, last = -1, lastAt = -1; same < 20 || fallingNow() || fallState(); lead++) { b.run(30000); const v = bits() * 1000 + Bot.heroAt(b); same = v === last ? same + 1 : 0; last = v; }
const pre = [{ key: null, hold: 0, wait: lead }];
const START = Bot.cells(b);                     // стартовая карта: где кирпичи зарастут
for (const nm of (process.argv[3] || '').split(/\s+/).filter(Boolean).flatMap(t => { const [k, c] = t.split('*'); return Array(+c || 1).fill(k); })) {
  const m = Bot.act(b, nm, 1, all); if (!m) throw new Error('маршрут: ' + nm); pre.push(m);
}

// BFS по точным ходам текущей карты
// люк (9): сверху держит, а кто шагнёт в него сбоку - проваливается, и люк становится дырой (15).
// Обычный «дойти» сквозь люк не ходит: провал через люк - отдельное макро, решение поиска
const TRAP = 9;
const viaTrap = (cell, i, j) => { if ((j & 31) === (i & 31) || j >> 5 <= i >> 5) return false; const s = i + ((j & 31) > (i & 31) ? 1 : -1); return (cell[s] & 255) === TRAP; };
function bfs(cell, from) {
  const prev = new Int32Array(N).fill(-2), dist = new Int32Array(N).fill(FAR), q = [from]; prev[from] = -1; dist[from] = 0;
  let shut = false; if (ALLCH) for (let i = 0; i < N; i++) if (isChest(cell[i] & 255)) { shut = true; break; }
  for (let k = 0; k < q.length; k++) for (const j of Bot.moves(cell, q[k])) if (prev[j] === -2 && !viaTrap(cell, q[k], j) && !(shut && (cell[j] & 255) === K.T.exit)) { prev[j] = q[k]; dist[j] = dist[q[k]] + 1; q.push(j); }
  return { prev, dist };
}
// Макро «дойти»: кратчайший путь, ход за ходом через act; после каждого хода герой должен быть на пути дальше.
let lastPath = [];
function goto(cell, prev, to, plan) {
  const path = []; for (let j = to; j >= 0; j = prev[j]) path.unshift(j);
  // цель без опоры (клад или ключ на весу): в неё не встать, герой пролетает и подбирает на лету - ждём, где приземлится
  let end = to; lastPath = path;
  if (!(cell[to] & FLOOR)) { const l = Bot.land(cell, to); if (l >= 0) { for (let x = to + 32; x <= l; x += 32) path.push(x); end = l; } }
  for (let q = 0; q + 1 < path.length; q++) {
    const a = path[q], z = path[q + 1];
    if (!(cell[a] & FLOOR)) continue;                 // падение act доводит сам
    if (Bot.heroAt(b) !== a) return `не на пути: ждали ${f(a)}, герой ${f(Bot.heroAt(b))}`;
    const d = z - a, name = d === 1 ? 'right' : d === -1 ? 'left' : d === -32 ? 'up' : d === 32 ? 'down' : null;
    if (!name) return `шаг ${f(a)}->${f(z)} не ход`;
    const lives = K.lives(b), left = chestsOf(b).length, m = Bot.act(b, name, 1, all);
    if (!m) return `${name} из ${f(a)} не вышел`;
    if (ALLCH && left && K.level(b) > LEVEL) return `выход раньше кладов (${left})`;
    if (K.lives(b) < lives || caught()) return `гибель на ${name} из ${f(a)}`;
    plan.push(m);
    if (doneIn(b)) return null;
    const at = Bot.heroAt(b), k = path.indexOf(at, q + 1);
    if (k < 0) return `${name} из ${f(a)}: герой в ${f(at)}, не на пути`;
    q = k - 1;
  }
  return Bot.heroAt(b) === end ? null : `не дошёл: герой ${f(Bot.heroAt(b))}`;
}
// ---- человечки ходят: путь во времени ----
// Человечки жадные и предсказуемые (Bot.foeStep, проверено по игре); шагают раз в ~Bot.FOE тактов. Когда кто шагнул,
// запоминаем в самой машине (b.foeT, b.foeAt - снимок их сохраняет), отсюда - через сколько их следующий шаг.
const MARGIN = +(process.env.MARGIN ?? 9), CMARGIN = +(process.env.CMARGIN ?? 3), SAFEN = +(process.env.SAFEN || 300000);
const FPM = require('./foeplan.js'); if (!SLEEP) FPM.track(b);
const FP = FPM(b, { MARGIN, CMARGIN, SAFEN, HW: +(process.env.HW || 30) }), rdist = FP.rdist, safePlan = FP.safePlan;
// Макро «дойти» с человечками: на каждом шаге - путь во времени от настоящего положения (MPC), делаем первый ход.
function gotoWalk(cell, to, plan) {
  let end = to; lastPath = [to];
  if (!(cell[to] & FLOOR)) { const l = Bot.land(cell, to); if (l >= 0) end = l; }
  const rd = rdist(cell, end);
  let acts = null;
  for (let step = 0, re = 0; step < 400; step++) {
    const at = Bot.heroAt(b); if (at === end) return null;
    if (!lastPath.includes(at)) lastPath.push(at);
    // план во времени; после каждого хода остаток сверяется с моделью от настоящего положения, опасно - пересчёт
    if (!acts || !acts.length || FP.check(Bot.cells(b), acts, 12) >= 0) {
      if (++re > 30) return `мимо человечков не вышло: пересчётов ${re}`;
      acts = safePlan(Bot.cells(b), end, rd);
      // BLIND: модель «отрезан» (карта в ней неизменна) - идти напрямую, пусть рассудит игра
      if (!acts && process.env.BLIND) { const c = Bot.cells(b); return goto(c, bfs(c, at).prev, to, plan); }
      if (!acts) return `нет пути мимо человечков (${FP.st.why}) из ${f(at)}`;
      if (!acts.length) return null;
    }
    const name = acts.shift(), lives = K.lives(b), left = chestsOf(b).length;
    if (name === 'wait' || name === 'fall') {
      const k = name === 'wait' ? FPM.waitCalls(b, FP.WT) : (() => { let k = 0; while (k < 100 && !(Bot.cells(b)[Bot.heroAt(b)] & FLOOR)) { b.run(30000); k++; } return k; })();
      const l = plan[plan.length - 1]; if (l && !l.key && !l.hold) l.wait += k; else plan.push({ key: null, hold: 0, wait: k });
    } else { const m = Bot.act(b, name, 1, all); if (!m) return caught() ? `пойман на ${name} из ${f(at)}` : `${name} из ${f(at)} не вышел`; plan.push(m); }
    if (ALLCH && left && K.level(b) > LEVEL) return `выход раньше кладов (${left})`;
    if (K.lives(b) < lives || caught()) return `пойман на ${name} из ${f(at)}`;
    if (doneIn(b)) return null;
  }
  return `не дошёл: герой ${f(Bot.heroAt(b))}`;
}
// Первый кирпич по ряду от клетки s в сторону dx (до стены)
function target(s, dx) {
  for (let c = (s & 31) + dx; c >= 0 && c < 32; c += dx) { const t = b.mem[K.A.MAP + 2 * ((s & ~31) + c)]; if (t === K.T.wall) return -1; if (t === K.T.brick) return (s & ~31) + c; }
  return -1;
}
// Кирпичи на пути модели (и в пролёте) из текущего состояния
function modelBricks(cell) {
  const here = Bot.heroAt(b), keys = K.find(b, K.T.key).map(([r, c]) => r * 32 + c);
  const goals = []; for (let i = 0; i < N; i++) if (all && chestsOf(b).length ? isChest(cell[i] & 255) : (cell[i] & 255) === K.T.exit) goals.push(i);
  const tgt = GOAL >= 0 ? [GOAL] : keys.length ? keys : goals, info = {};
  const d = Bot.dig(cell, here, !keys.length || GOAL >= 0 && keys.includes(GOAL) === false && !keys.length, true, tgt, info);
  let g = -1; for (const x of tgt) if (d[x] < FAR && (g < 0 || d[x] < d[g])) g = x;
  const out = new Set(), path = [], order = []; if (g < 0) return { out, tgt, path, order, sched: [], picks: [] };
  for (let j = g, n = 0; j >= 0 && n < N; j = info.pred[j], n++) {
    const p = info.pred[j], seg = [j];
    if (p >= 0 && (p & 31) === (j & 31)) for (let x = j - 32; x > p; x -= 32) seg.push(x);
    for (const x of seg) { path.push(x); if ((cell[x] & 255) === K.T.brick) out.add(x); }
    if (j === here) break;
  }
  path.reverse();                                   // от героя к цели, с клетками пролёта
  for (const x of path) if ((cell[x] & 255) === K.T.brick && !order.includes(x)) order.push(x);
  const sched = order.map(x => ({ B: x, p: info.pick.get(x) })).filter(o => o.p && o.p.s >= 0).map(o => ({ B: o.B, s: o.p.s, k: o.p.k, t: info.dist[o.p.s] })).sort((a, c) => a.t - c.t);
  return { out, tgt, path, order, sched, picks: order.map(x => { const p = info.pick.get(x); return f(x) + '<' + (p && p.s >= 0 ? f(p.s) + 'x' + p.k : '?'); }) };
}
let GOAL = -1, ACCEPT = null, exhausted = false;
const NOV = +(process.env.NOV ?? 8);             // почти повтор: дороже уже виденного на NOV (≈ шагов)                                  // цель подзадачи: клетка клада/ключа/выхода, -1 - весь уровень
// EXPLORE (GOAL = -2): модель не видит ни одной цели, хотя клады есть - значит, модель ошиблась;
// ищем на эмуляторе любое состояние, где цель снова видна
const EXPLORE = -2, seesGoal = () => targets().length > 0;
const itemGone = () => GOAL === EXPLORE ? seesGoal() : GOAL >= 0 && ![...ITEMS, K.T.key].includes(b.mem[K.A.MAP + 2 * GOAL]) && b.mem[K.A.MAP + 2 * GOAL] !== K.T.exit;
const ticks = p => p.reduce((t, m) => t + m.hold + m.wait, 0);
// В «Кладе-2/3» оценка бота - клады и дорога до ближайшего; дорогу до выхода добавляем, иначе последний клад
// «ухудшает» оценку (41 у клада -> 196 до выхода) и поиск его не берёт.
const h = () => {
  if (GOAL === EXPLORE) return 0;               // исследование: по ширине, без подсказок модели
  if (GOAL >= 0) {                              // подзадача: расстояние модели до цели
    const cell = Bot.cells(b), keys = K.find(b, K.T.key).length, d = Bot.dig(cell, Bot.heroAt(b), !keys, true);
    return d[GOAL] < FAR ? d[GOAL] : 500;
  }
  const e = Bot.estimate(b, all, true);
  if (!all || !chestsOf(b).length) return e;
  const cell = Bot.cells(b), ex = []; for (let i = 0; i < N; i++) if ((cell[i] & 255) === K.T.exit) ex.push(i);
  const d = Bot.dig(cell, Bot.heroAt(b), !K.find(b, K.T.key).length, true);
  const de = ex.reduce((m, i) => Math.min(m, d[i]), FAR);
  return e + (de < FAR ? de : 100);
};
const key = () => { let s = Bot.heroAt(b) + ':' + (SLEEP ? '' : w16(K.A.E1) + ':' + w16(K.A.E2) + ':') + K.find(b, K.T.key).length + ':' + chestsOf(b).length + ':'; for (let i = 0; i < N; i++) { const t = b.mem[K.A.MAP + 2 * i]; s += t === K.T.brick ? 'b' : t > 14 ? 'x' : '.'; } return s; };

// куча по f
let exp = 0, runs = 0, best = null; const t0 = Date.now();
function search(root, maxExp) {
const open = [], push = x => { open.push(x); open.sort((a, c) => a.f - c.f); };
b.load(root.snap);
const seen = new Set([key()]), coarse = new Map();
push({ snap: root.snap, plan: root.plan, g: 0, h: h(), f: 0, macros: [] });
let sexp = 0; best = null;
while (open.length && sexp < maxExp) {
  sexp++;
  const n = open.shift(); exp++;
  b.load(n.snap);
  const cell = Bot.cells(b), here = Bot.heroAt(b), { prev, dist } = bfs(cell, here);
  const { out: bricks, tgt, path, order, sched, picks } = modelBricks(cell);
  if (process.env.V) console.log(`раскр ${exp} f=${n.f.toFixed(0)} g=${n.g.toFixed(0)} h=${n.h} герой ${f(here)} | ${n.macros.join(' ')}`);
  const cands = [];
  // цель прямо достижима
  // ближайшие NEAR достижимых целей (кладов в «Кладе-2» бывает 70+, все сразу - слишком широко)
  for (const t of tgt.filter(t => dist[t] < FAR).sort((x, y) => dist[x] - dist[y]).slice(0, +process.env.NEAR || 3)) cands.push({ to: t, shot: null, name: 'к ' + f(t) });
  // исследование: дойти до дальних достижимых клеток (края области, концы лестниц), по одной на ряд
  if (GOAL === EXPLORE) { const rows = new Map(); for (let i = 0; i < N; i++) if (dist[i] < FAR && i !== here && (cell[i] & FLOOR)) { const r = i >> 5, o = rows.get(r); if (!o || dist[i] > dist[o]) rows.set(r, i); }
    for (const t of [...rows.values()].sort((x, y) => dist[y] - dist[x]).slice(0, +process.env.XN || 8)) cands.push({ to: t, shot: null, name: 'исследую ' + f(t) }); }
  // продвинуться: самая дальняя клетка пути модели, куда можно дойти прямо сейчас
  for (let i = path.length - 1; i > 0; i--) if (dist[path[i]] < FAR && path[i] !== here && cell[path[i]] & FLOOR) { if (!tgt.includes(path[i])) cands.push({ to: path[i], shot: null, name: '>' + f(path[i]) }); break; }
  // провалиться через люк: дойти до соседней клетки и шагнуть в него
  for (let t = 0; t < N; t++) if ((cell[t] & 255) === TRAP) for (const dx of [-1, 1]) {
    const s = t - dx; if ((s & 31) !== ((t & 31) - dx & 31) || s < 0 || s >= N || dist[s] >= FAR) continue;
    if (Bot.moves(cell, s).some(j => viaTrap(cell, s, j))) cands.push({ to: s, then: dx > 0 ? 'right' : 'left', name: 'люк ' + f(t) + (dx > 0 ? '>' : '<') });
  }
  // выстрелы: ближайшие по пути целые кирпичи (ALL - любые), стрелок - ближайший достижимый с каждой стороны
  const want = process.env.ALL ? null : new Set(order.slice(0, +NEXT0));
  const bestS = new Map();
  for (let s = 0; s < N; s++) if (dist[s] < FAR && cell[s] & FLOOR) for (const [dx, shot] of [[1, 'lat'], [-1, 'rus']]) {
    const B = target(s, dx); if (B < 0) continue;
    // стрелок: дойти до него плюс полёт пули (клетка за ~7 тактов, как шаг героя) - то есть ближе к кирпичу лучше,
    // а не «стрелять издалека и потом бежать»
    const k = B + ':' + shot, o = bestS.get(k), cost = x => dist[x] + Math.abs((B & 31) - (x & 31));
    if (!o || cost(s) < cost(o.to)) bestS.set(k, { to: s, shot, B });
  }
  // по расписанию модели: её стрелок, выстрел в сторону кирпича (если он не первый в ряду - прожигаем по очереди)
  const SCHED = +(process.env.SCHED ?? 2);
  for (let o of sched.slice(0, SCHED)) if (dist[o.s] < FAR) {
    const shot = (o.B & 31) > (o.s & 31) ? 'lat' : 'rus', dx = shot === 'lat' ? 1 : -1, B0 = target(o.s, dx);
    if (B0 < 0) continue;
    // стрелок модели - но вплотную к кирпичу, если по ряду туда можно дойти и стоять
    let s1 = o.s; for (let x = B0 - dx; x !== o.s; x -= dx) if (dist[x] < FAR && cell[x] & FLOOR && target(x, dx) === B0) { s1 = x; break; }
    o = { ...o, s: s1 };
    const B1 = B0;
    bestS.delete(B1 + ':' + shot);
    cands.push({ to: o.s, shot, B: B1, pen: 0, name: `${f(B1)}<${shot === 'lat' ? '-' : '+'}${f(o.s)}*` });
  }
  // с человечками: остановки на пути модели через STEP клеток - дойти частью, переждать, дальше
  if (!SLEEP) { const STEP = +process.env.STEP || 5; let last = -1;
    for (let i = 1; i < path.length; i++) if (dist[path[i]] < FAR && cell[path[i]] & FLOOR && path[i] !== here && i - last >= STEP && !tgt.includes(path[i])) { cands.push({ to: path[i], shot: null, name: '~' + f(path[i]) }); last = i; } }
  // с человечками: постоять, пусть пройдёт (без цели в клетке)
  if (!SLEEP) cands.push({ to: here, shot: null, wait: true, name: 'ждать' });
  // выстрел не по ближайшим кирпичам пути - со штрафом (OFF шагов): можно, но в последнюю очередь
  // выстрелы не по пути - только OFFMAX ближайших (по точному пути до стрелка): в «Кладе-2» их десятки
  const offMax = +(process.env.OFFMAX ?? 6);
  const shots = [...bestS.values()].map(c => ({ ...c, pen: want && !want.has(c.B) ? +(process.env.OFF || 30) : 0 }));
  const onP = shots.filter(c => !c.pen), offP = shots.filter(c => c.pen).sort((x, y) => dist[x.to] - dist[y.to]).slice(0, offMax);
  for (const c of [...onP, ...offP]) cands.push({ ...c, name: `${f(c.B)}<${c.shot === 'lat' ? '-' : '+'}${f(c.to)}` });
  log(`#${exp} f=${n.f.toFixed(0)} g=${n.g.toFixed(0)} h=${n.h} герой ${f(here)} время ${(n.g * 12 / 100).toFixed(1)}с расписание ${sched.slice(0,4).map(o=>f(o.B)+'<'+f(o.s)+'@'+o.t).join(' ')} кандидатов ${cands.length} | ${n.macros.join(' ')}`);
  const origItem = new Set(); for (let i = 0; i < N; i++) if (isChest(cell[i] & 255) || (cell[i] & 255) === K.T.key) origItem.add(i);
  for (const c of cands) {
    b.load(n.snap); runs++; const lives0 = K.lives(b);
    const plan = n.plan.slice(); lastPath = [];
    let err = null;
    if (c.wait) { const m = Bot.act(b, 'wait', 1, all); if (!m) err = 'ждать не вышло'; else { plan.push(m); if (caught() || K.lives(b) < K.lives(b)) err = 'пойман при ожидании'; } }
    else err = SLEEP ? goto(cell, prev, c.to, plan) : gotoWalk(cell, c.to, plan);
    if (!err && c.then) { const lives = K.lives(b), m = Bot.act(b, c.then, 1, all); if (!m) err = 'шаг в люк не вышел'; else { plan.push(m); if (K.lives(b) < lives || caught()) err = 'гибель в люке'; } }
    if (err) { why1(err.replace(/\(\d+,\d+\)/g, '').replace(/ +/g, ' ').trim()); log(`   ${c.name}: СРЫВ ${err}`); continue; }
    if (doneIn(b)) {
      const full = pre.concat(plan), r = K.start(roms, GAME, { level: LEVEL, speed: 1, sleep: SLEEP }); Bot.replay(r, full);
      const msg = `ПРОЙДЕН: макро ${n.macros.length + 1}, ходов ${full.length}, ${(ticks(full) / 100).toFixed(1)} с игры, раскрыто ${exp}, макро-прогонов ${runs}, ${((Date.now() - t0) / 1000).toFixed(0)} с; повтор с нуля: ${doneIn(r)}`;
      console.log(msg); console.log([...n.macros, c.name].join(' ')); log(msg); log([...n.macros, c.name].join(' '));
      fs.writeFileSync(`${RUNS}/strat-${GAME}-${LEVEL}.json`, JSON.stringify(full));
      // SAVE: записать в data/plans, если повтор с нуля проходит и там ещё нет пройденного плана
      const file = `${P}/data/plans/${GAME}-${ALLCH ? 'all' : ENEMIES}-${String(LEVEL).padStart(2, '0')}.json`;
      if (process.env.SAVE && doneIn(r) && !(ALLCH && leftAtExit(full)) && !(fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).ok)) {
        const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
        fs.writeFileSync(file, JSON.stringify({ game: GAME, level: LEVEL, speed: 1, enemies: ENEMIES, ...(ALLCH ? { all: true } : {}), ok: true, nodes: exp, ms: Date.now() - t0, method: 'strat', plan: full.map(m => [MOVES.indexOf(m.key), m.hold, m.wait]) }) + '\n');
        console.log('записан', file);
      }
      return { done: true, plan };
    }
    if (c.shot) {
      const lives = K.lives(b), m = Bot.act(b, c.shot, 1, all);
      if (!m) { why1('выстрел не прожёг'); log(`   ${c.name}: СРЫВ выстрел не прожёг`); continue; }
      if (K.lives(b) < lives || caught()) { why1('гибель при выстреле'); log(`   ${c.name}: СРЫВ гибель при выстреле`); continue; }
      plan.push(m);
    }
    if (process.env.DUMP && [...n.macros, c.name].join(' ') === process.env.DUMP) { fs.writeFileSync(`${RUNS}/dump.json`, JSON.stringify(pre.concat(plan))); console.log('сохранено состояние', process.env.DUMP); }
    { let wt = 0; const hereC = () => [Bot.heroAt(b), ...(c.wait || c.shot && c.to === here ? [] : lastPath)].some(j => isChest(b.mem[K.A.MAP + 2 * j]) || b.mem[K.A.MAP + 2 * j] === K.T.key) && [Bot.heroAt(b), ...lastPath].some(j => origItem.has(j));
      while (hereC() && wt < 60) { b.run(30000); wt++; }
      if (wt) plan.push({ key: null, hold: 0, wait: wt });
      if (caught()) { why1('пойман после'); log(`   ${c.name}: СРЫВ пойман после, герой ${f(Bot.heroAt(b))}`); continue; }
      if (doneIn(b)) { log(`   ${c.name}: уровень после ожидания`); } }
    // цель подобрана на лету: дождаться приземления, иначе модель от падающего героя ничего не видит
    if (itemGone()) { let wt = 0; while ((b.mem[0o14420] | b.mem[0o14421] << 8) === 8 && wt < 100) { b.run(30000); wt++; } if (wt) plan.push({ key: null, hold: 0, wait: wt }); if (K.lives(b) < lives0 || caught()) { why1('гибель после цели'); continue; } }
    if (itemGone() && ACCEPT && !ACCEPT()) { if (process.env.DUMPREJ && !fs.existsSync(`${RUNS}/rej.json`) && [...unreach()].join() === process.env.DUMPREJ) fs.writeFileSync(`${RUNS}/rej.json`, JSON.stringify(pre.concat(plan))); why1('цель взята в тупик'); log(`   ${c.name}: ЦЕЛЬ ${f(GOAL)} взята, но тупик (${[...unreach()].map(f).join(" ")}) - ищем другой путь`); continue; }
    if (itemGone()) { log(`   ${c.name}: ЦЕЛЬ ${f(GOAL)} взята`); return { done: false, node: { snap: b.save(), plan, macros: [...n.macros, c.name] } }; }
    const k = key() + (SLEEP ? '' : ':' + Math.floor(ticks(plan) / 25)); if (seen.has(k)) { why1('повтор состояния'); log(`   ${c.name}: повтор состояния`); continue; }
    seen.add(k);
    // почти повтор: та же клетка героя и тот же набор целей уже были заметно дешевле (кирпичи - не в счёт)
    if (SLEEP && NOV >= 0) { const ck = Bot.heroAt(b) + ':' + chestsOf(b).map(String).join('|') + ':' + K.find(b, K.T.key).length, gg = ticks(plan) / 12, o = coarse.get(ck);
      if (o !== undefined && gg > o + NOV) { why1('почти повтор'); log(`   ${c.name}: почти повтор`); continue; }
      if (o === undefined || gg < o) coarse.set(ck, gg); }
    const hh = h(), g = ticks(plan) / 12 + (n.pen || 0) + (c.pen || 0);
    if (process.env.DEEP) { const mb = modelBricks(Bot.cells(b)); log(`   ${c.name}: ок, герой ${f(Bot.heroAt(b))} h=${hh} время ${(g * 12 / 100).toFixed(1)}с; стрелки ${mb.picks.join(' ')} путь ${mb.path.map(f).join('')}`); }
    else log(`   ${c.name}: ок, герой ${f(Bot.heroAt(b))} h=${hh} время ${(g * 12 / 100).toFixed(1)}с`);
    const child = { snap: b.save(), plan, g, h: hh, f: g + W * hh, pen: (n.pen || 0) + (c.pen || 0), macros: [...n.macros, c.name] };
    if (!best || hh < best.h) { best = child; log(`   ЛУЧШИЙ h=${hh}\n${mapText()}`); }
    push(child);
  }
  if (exp % EVERY === 0) {
    if (GOAL < 0 && best) console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}с] раскрыто ${exp}, очередь ${open.length}, состояний ${seen.size}, макро ${runs}; лучший h=${best.h} за ${best.macros.length} макро: ${best.macros.slice(-6).join(' ')}`);
    if (GOAL < 0) console.log('   срывы: ' + [...why].sort((a, c) => c[1] - a[1]).slice(0, 5).map(([r, n]) => `${r} ×${n}`).join('; '));
  }
}
exhausted = sexp >= maxExp;            // бюджет кончился (а не варианты): с бюджетом побольше может выйти
return null;
}

// ---- верхний слой: порядок целей (клады, ключи, потом выход), лучевой поиск по этапам ----
const BEAM = +process.env.BEAM || 3, KT = +process.env.KT || 3, SUB = +process.env.SUB || 400;
// с нуля, ход за ходом: сколько кладов было на карте, когда уровень кончился (для ALLCH должно быть 0)
const leftAtExit = full => { const r = K.start(roms, GAME, { level: LEVEL, speed: 1, sleep: SLEEP }); let left = -1;
  for (const m of full) { const n = chestsOf(r).length; Bot.replay(r, [m]); if (K.level(r) > LEVEL) return n; left = chestsOf(r).length; }
  return left; };
const finish = plan => {
  const full = pre.concat(plan), r = K.start(roms, GAME, { level: LEVEL, speed: 1, sleep: SLEEP }); Bot.replay(r, full);
  let ok = doneIn(r);
  if (ok && ALLCH) { const n = leftAtExit(full); if (n) { console.log(`повтор: вышел, оставив кладов ${n}`); ok = false; } }
  console.log(`ПРОЙДЕН: ходов ${full.length}, ${(ticks(full) / 100).toFixed(1)} с игры, раскрыто ${exp}, ${((Date.now() - t0) / 1000).toFixed(0)} с; повтор с нуля: ${ok}`);
  fs.writeFileSync(`${RUNS}/strat-${GAME}-${LEVEL}.json`, JSON.stringify(full));
  const file = `${P}/data/plans/${GAME}-${ALLCH ? 'all' : ENEMIES}-${String(LEVEL).padStart(2, '0')}.json`;
  // SAVE: если там нет пройденного плана; BETTER: и если есть, но наш быстрее
  const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null, oldT = old && old.ok ? old.plan.reduce((t, m) => t + m[1] + m[2], 0) : Infinity;
  if (process.env.SAVE && ok && (!old || !old.ok || process.env.BETTER && ticks(full) < oldT)) {
    const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
    fs.writeFileSync(file, JSON.stringify({ game: GAME, level: LEVEL, speed: 1, enemies: ENEMIES, ...(ALLCH ? { all: true } : {}), ok: true, nodes: exp, ms: Date.now() - t0, method: 'strat2', plan: full.map(m => [MOVES.indexOf(m.key), m.hold, m.wait]) }) + '\n');
    console.log('записан', file);
  }
  return ok;
};
// цели этапа: клады и ключи по расстоянию модели, а когда кладов нет - выход
function targets() {
  const cell = Bot.cells(b), here = Bot.heroAt(b), keys = K.find(b, K.T.key).map(([r, c]) => r * 32 + c);
  const chests = all ? chestsOf(b).map(([r, c]) => r * 32 + c) : [];
  const d = dig2(!keys.length);
  // ключи - первыми: за дверью бывает полуровня, а вернуться за ключом часто уже нельзя
  let list = keys.filter(i => d[i] < FAR).concat(chests.filter(i => d[i] < FAR).sort((x, y) => d[x] - d[y])).slice(0, +process.env.KMAX || 15);
  if (!list.length && chests.length) log(`   цели пусты: снова ${chests.map(i => Bot.dig(cell, here, !keys.length, true)[i]).join(",")} keys=${keys.length} тип cell ${cell.constructor.name}; без regrow ${chests.map(i => f(i) + "=" + Bot.dig(Bot.cells(b), here, true, true)[i]).join(" ")}; отличий ${[...Array(N).keys()].filter(i => cell[i] !== Bot.cells(b)[i]).map(i => f(i) + (START[i] & 255) + ">" + (Bot.cells(b)[i] & 255)).join(" ")}; герой ${f(here)} падает=${(b.mem[0o14420] | b.mem[0o14421] << 8)} клады ${chests.map(i => f(i) + '=' + d[i]).join(' ')} пол героя ${(cell[here] >> 8 & 0o4000 >> 8) ? 1 : 0} тип ${cell[here] & 255}; вокруг ${[-33,-32,-31,-1,0,1,31,32,33].map(o => { const j = here + o, v = cell[j], r = Bot.cells(b)[j]; return f(j) + 't' + (v & 255) + '/' + (r & 255) + ':' + (v >> 10).toString(8); }).join(' ')}`);
  if (!chests.length) { list = keys.filter(i => d[i] < FAR).slice(0, KT); for (let i = 0; i < N; i++) if ((cell[i] & 255) === K.T.exit) list.push(i); }
  // по плану обхода: его первые цели - первыми, дальше ближайшие (на случай, если план ошибся)
  else if (TOUR) { const t = tour(), first = t.order.filter(i => d[i] < FAR).slice(0, +process.env.TFIRST || 2); list = [...new Set(keys.filter(i => d[i] < FAR).concat(first, list))].slice(0, +process.env.KMAX || 15); log(`   обход ${t.cost}: ${t.order.slice(0, 8).map(f).join(' ')}`); }
  return list;
}
// тупик: после этапа какой-то клад или выход стал недостижим и в упрощённой модели
// Дыры от выстрелов: модель с ними открытыми навсегда и модель, где они уже заросли, обе крайние
// (из ямы под свежей дырой выбраться можно, пока она открыта; а по заросшему кирпичу - пройти поверху).
// Берём лучшее из двух: клетка недостижима, только если недостижима в обеих.
function dig2(doors) {
  const here = Bot.heroAt(b), c = Bot.cells(b), a = Bot.dig(c, here, doors, true), r = Bot.dig(Bot.regrow(c, START, here), here, doors, true);
  for (let i = 0; i < N; i++) if (r[i] < a[i]) a[i] = r[i];
  return a;
}
// ---- стратегия: план обхода оставшихся целей (асимметричный коммивояжёр по расстояниям модели) ----
// Узлы: герой, ключи, клады; конец - любой выход. От героя - лучшее из двух моделей дыр (dig2), от целей -
// модель на текущей карте. Обход переплан на каждом этапе: жадный старт, потом перенос и разворот кусков.
// Его длина - оценка «сколько осталось» для луча, а его начало - цели следующего этапа.
const TOUR = process.env.TOUR !== '0', TW = +(process.env.TW || 1.5), BIG = 9999;
function tour() {
  const cell = Bot.cells(b), keys = K.find(b, K.T.key).map(([r, c]) => r * 32 + c);
  const items = keys.concat(all ? chestsOf(b).map(([r, c]) => r * 32 + c) : []);
  const exits = []; for (let i = 0; i < N; i++) if ((cell[i] & 255) === K.T.exit) exits.push(i);
  const nodes = [Bot.heroAt(b), ...items], n = items.length;
  // двери: пока ключ не взят - закрыты (пути от героя к ключам), дальше открыты
  const row = (a, k, doors) => { const d = k ? Bot.dig(cell, a, doors, true) : dig2(doors); return { to: nodes.map(z => d[z] >= FAR ? BIG : d[z]), out: exits.length ? Math.min(...exits.map(e => d[e] >= FAR ? BIG : d[e])) : 0 }; };
  const R = nodes.map((a, k) => row(a, k, true)), Rc = keys.length ? nodes.slice(0, keys.length).map((a, k) => row(a, k, false)) : null;
  const cost = seq => { let c = 0, p = 0; seq.forEach((x, i) => { c += (Rc && i < keys.length ? Rc[p] : R[p]).to[x]; p = x; }); return c + R[p].out; };
  // жадный: к ближайшему (ключи - первыми, как и раньше)
  const left = new Set(Array.from({ length: n }, (_, i) => i + 1)); let seq = [], p = 0;
  for (let k = 1; k <= keys.length; k++) { seq.push(k); left.delete(k); p = k; }
  while (left.size) { let m = -1; for (const x of left) if (m < 0 || R[p].to[x] < R[p].to[m]) m = x; seq.push(m); left.delete(m); p = m; }
  // улучшения: перенос одной цели и разворот куска, пока помогает (ключи не двигаем)
  const kk = keys.length; let c0 = cost(seq);
  for (let pass = 0, imp = true; imp && pass < 30; pass++) {
    imp = false;
    for (let i = kk; i < n; i++) for (let j = kk; j < n; j++) { if (i === j) continue; const s2 = seq.slice(), [x] = s2.splice(i, 1); s2.splice(j, 0, x); const c = cost(s2); if (c < c0) { seq = s2; c0 = c; imp = true; } }
    for (let i = kk; i < n; i++) for (let j = i + 2; j <= n; j++) { const s2 = seq.slice(0, i).concat(seq.slice(i, j).reverse(), seq.slice(j)); const c = cost(s2); if (c < c0) { seq = s2; c0 = c; imp = true; } }
  }
  return { order: seq.map(x => nodes[x]), cost: c0 };
}
function unreach() {
  // двери - как открытые (ключ возьмём), но сами ключи должны оставаться достижимыми: иначе этап,
  // где ключ взят по пути, сравнивался с «до», где выход за закрытой дверью уже числился недостижимым
  // (ключи - при закрытых дверях: дверь открывает он сам)
  const cell = Bot.cells(b), d = dig2(true);
  const keys = K.find(b, K.T.key).map(([r, c]) => r * 32 + c), dk = keys.length ? dig2(false) : d;
  const lost = new Set(keys.filter(i => dk[i] >= FAR));
  const need = all ? chestsOf(b).map(([r, c]) => r * 32 + c) : [];
  for (let i = 0; i < N; i++) if ((cell[i] & 255) === K.T.exit) need.push(i);
  for (const i of need) if (d[i] >= FAR) lost.add(i);
  return lost;
}
// тупик: после этапа стал недостижим (в упрощённой модели) клад или выход, который до этапа был достижим
const dead = before => [...unreach()].some(i => !before.has(i)) || TOUR && before.tour < BIG && all && chestsOf(b).length && tour().cost >= BIG;
let beam = [{ snap: b.save(), plan: [], score: 0, path: [] }], lastBest = null;
const archive = [], archSeen = new Set(), ARCH = process.env.ARCH !== '0';
// Бюджет подпоиска - в два прохода: сначала все цели с малым (SUB1, обычно цель берётся с первого же макро),
// и только если луч не набрался - цели, где кончился бюджет, а не варианты, с полным SUB.
const SUB1 = +(process.env.SUB1 ?? 60);
for (let stage = 0; beam.length && stage < 2000; stage++) {
  const next = [], seenS = new Set(), retry = [];
  const attempt = (st, T, before, budget) => {        // 'ok' | 'dead' | 'fail' | 'exh'
    b.load(st.snap);
    GOAL = T === EXPLORE ? EXPLORE : (Bot.cells(b)[T] & 255) === K.T.exit ? -1 : T;
    ACCEPT = () => !dead(before);
    const r = search(st, GOAL === EXPLORE ? +(process.env.XEXP || 1500) : GOAL < 0 ? +(process.env.EXITEXP || 2000) : budget);
    GOAL = -1; ACCEPT = null;
    if (!r) { log(`этап ${stage}: ${f(T)} не взят${exhausted ? ` (бюджет ${budget})` : ''}`); return exhausted ? 'exh' : 'fail'; }
    if (r.done) { if (finish(r.plan)) process.exit(0); return 'fail'; }
    b.load(r.node.snap);
    if (dead(before) && process.env.DUMPDEAD && chestsOf(b).length <= +process.env.DUMPDEAD) fs.writeFileSync(`${RUNS}/dead-${GAME}-${LEVEL}-${stage}-${f(T)}.json`, JSON.stringify(pre.concat(r.node.plan)));
    if (dead(before)) { log(`этап ${stage}: ${f(T)} - тупик, недостижимы: ${[...unreach()].filter(i => !before.has(i)).map(f).join(" ")}; герой ${f(Bot.heroAt(b))}`); return 'dead'; }
    const k = Bot.heroAt(b) + ':' + chestsOf(b).length + ':' + K.find(b, K.T.key).length;
    log(`этап ${stage}: ${f(T)} принят; герой ${f(Bot.heroAt(b))}`);
    if (!seenS.has(k)) { seenS.add(k); const rest = TOUR && all && chestsOf(b).length ? tour().cost : Bot.estimate(b, all, true); next.push({ sig: Bot.heroAt(b) + ':' + chestsOf(b).map(String).join('|') + ':' + K.find(b, K.T.key).length, snap: r.node.snap, plan: r.node.plan, score: ticks(r.node.plan) / 12 + (TOUR ? TW : W) * rest, rest, path: [...st.path, f(T)] }); }
    return 'ok';
  };
  for (const st of beam) {
    b.load(st.snap);
    const before = unreach(); before.tour = TOUR && all && chestsOf(b).length ? tour().cost : 0;
    let good = 0;
    const TS = targets(); if (!TS.length && chestsOf(b).length && process.env.EXPL !== '0') { TS.push(EXPLORE); log(`этап ${stage}: целей не видно - исследую`); }
    if (!TS.length && chestsOf(b).length) fs.writeFileSync(`${RUNS}/empty-${GAME}-${LEVEL}.json`, JSON.stringify(pre.concat(st.plan))); log(`этап ${stage}: цели ${TS.map(f).join(' ')}; клады ${chestsOf(b).map(x => '(' + x + ')').join('')}`);
    const late = [];
    for (const T of TS) {
      if (good >= KT) break;                    // набрали KT этапов без тупика - дальние цели не пробуем
      const res = attempt(st, T, before, SUB1 < SUB ? SUB1 : SUB);
      if (res === 'ok') good++; else if (res === 'exh' && SUB1 < SUB) late.push(T);
    }
    if (good < KT) retry.push({ st, before, late, need: KT - good });
  }
  // второй проход: полный бюджет для недобранных, если луч не полон
  if (next.length < BEAM) for (const { st, before, late, need } of retry) {
    let good = 0;
    for (const T of late) { if (good >= need || next.length >= BEAM * 2) break; if (attempt(st, T, before, SUB) === 'ok') good++; }
  }
  next.sort((x, y) => x.score - y.score);
  beam = next.slice(0, BEAM);
  // архив (как в Go-Explore): что не вошло в луч - сохраняем; луч опустел - берём лучшие из архива
  for (const x of next.slice(BEAM)) { const sig = x.sig; if (!archSeen.has(sig)) { archSeen.add(sig); archive.push(x); } }
  for (const x of beam) archSeen.add(x.sig);
  if (!beam.length && archive.length && ARCH) { archive.sort((x, y) => x.score - y.score); beam = archive.splice(0, BEAM); console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}с] луч пуст - из архива ${beam.length} (осталось ${archive.length}), лучший остаток ${beam[0].rest}`); log(`этап ${stage}: из архива ${beam.map(x => x.path.slice(-2).join(' ')).join(' | ')}`); }
  if (archive.length > 3000) { archive.sort((x, y) => x.score - y.score); archive.length = 2000; }
  if (beam.length) lastBest = beam[0];
  if (beam.length) { b.load(beam[0].snap); console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}с] этап ${stage}: кладов ${chestsOf(b).length}, лучший остаток ${beam[0].rest}, время ${(ticks(beam[0].plan) / 100).toFixed(1)}с, путь ${beam[0].path.slice(-5).join(' ')}`); log(mapText()); }
}
console.log(`не нашёл: раскрыто ${exp}, ${((Date.now() - t0) / 1000).toFixed(0)} с`);
if (lastBest) { b.load(lastBest.snap); console.log(mapText()); console.log('путь', lastBest.path.join(' ')); fs.writeFileSync(`${RUNS}/best2-${GAME}-${LEVEL}.json`, JSON.stringify(pre.concat(lastBest.plan))); }
