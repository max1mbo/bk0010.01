// SPDX-License-Identifier: AGPL-3.0-or-later
// Бот для «Клада»: ищет прохождение уровня перебором ходов на копиях эмулятора.
// Ход - «держать стрелку, пока герой не перейдёт в соседнюю клетку» или «выстрел влево/вправо».
// Что из хода вышло (прожёг кирпич, упал, утонул, взял ключ), говорит сам эмулятор; порядок
// перебора задаёт оценка - расстояние до цели по битам проходимости клеток. Эмулятор детерминирован,
// поэтому найденный план повторяется в точности.
(function (root) {
'use strict';
const node = typeof module !== 'undefined';
const BK = node ? require('./bk.js') : root.BK, K = node ? require('./klad.js') : root.Klad;
const { A, T } = K;
// Биты в старшем байте клетки, по коду героя: куда можно идти и есть ли опора.
const RIGHT = 0o100000, LEFT = 0o40000, UP = 0o20000, DOWN = 0o10000, FLOOR = 0o4000, THROUGH = 0o2000;
const FALLING = 8, N = 704, FAR = 1e9;
const TRAP = 9;                            // люк «Клада-3»: держит, после прохода вниз - дыра 15
const CHUNK = 30000;                      // такт главного цикла страницы
const GO = [['right', RIGHT], ['left', LEFT], ['up', UP], ['down', DOWN]];
const W = 3;                              // вес оценки в A*: жаднее, чем точный кратчайший план, зато укладывается в узлы
const WAIT = 25;                          // ход «ждать», в тактах по 30000 (0,25 с)
const WAITCOST = 4, SHOTCOST = 8;         // цена ожидания и выстрела, не приблизившего к цели
// Модели оценки по очереди: осторожная (в прожжённый кирпич только сбоку), потом смелая (можно и провалиться).
const MODELS = [false, true];

const w = (bk, a) => bk.mem[a] | bk.mem[a + 1] << 8;
const heroAt = bk => (w(bk, A.HERO) - A.MAP) >> 1;
// Падает, как решает сама игра: нет опоры, или уже падал (состояние 8) и клетка сквозная.
// Состояние 8 остаётся и после приземления, до первого нажатия, поэтому по нему одному судить нельзя.
const falling = bk => { const c = w(bk, A.MAP + 2 * heroAt(bk)); return !(c & FLOOR) || w(bk, 0o14420) === FALLING && !!(c & THROUGH); };
const cells = bk => { const c = new Uint16Array(N); for (let i = 0; i < N; i++) c[i] = w(bk, A.MAP + 2 * i); return c; };
const deadly = t => t === T.water || t === T.deep;
const GROW = t => t >= 21 && t <= 23;       // прожжённый кирпич зарастает: сбоку в него входят, сверху он держит

// Куда герой может попасть из клетки i за один шаг: только бит направления своей клетки.
// Без опоры (0o4000) падает и летит, пока клетки сквозные (0o2000), даже сквозь мостики.
// floor = true: стоит, даже если у клетки нет бита пола (под ней зарастающий кирпич)
function moves(cell, i, floor = false) {
  const c = cell[i], out = [];
  const go = j => { if (j >= 0 && j < N && !deadly(cell[j] & 255)) out.push(j); };
  if (!(c & FLOOR) && !floor) { const j = land(cell, i); if (j >= 0) out.push(j); return out; }
  if (c & RIGHT && (i & 31) < 31) go(i + 1);
  if (c & LEFT && (i & 31) > 0) go(i - 1);
  if (c & UP) go(i - 32);
  if (c & DOWN) go(i + 32);
  return out;
}
function land(cell, i) {
  let j = i + 32;
  while (j < N && cell[j] & THROUGH && !deadly(cell[j] & 255)) j += 32;
  return j < N && !deadly(cell[j] & 255) ? j : -1;
}
function bfs(cell, from) {
  const dist = new Int32Array(N).fill(FAR), q = [from]; dist[from] = 0;
  for (let k = 0; k < q.length; k++) for (const j of moves(cell, q[k])) if (dist[j] === FAR) { dist[j] = dist[q[k]] + 1; q.push(j); }
  return dist;
}

// Расстояние для оценки: точные ходы по битам клеток плюс послабления. Кирпич, до которого долетает пуля
// из какой-нибудь достижимой клетки, считается прожжённым: в него можно войти сбоку (цена DIG), а клетка
// над ним теряет опору, и в него можно провалиться. Открытая дверь проходима. Время, за которое
// кирпич зарастёт, не учитывается: это только порядок перебора, не точная модель.
const DIG = 3;                            // выстрел: как три шага (около 0,4 с)
const OPEN = 80;                          // столько прожжённый кирпич стоит открытым, в тех же единицах (около 9 с)
// Расстояния в упрощённой модели. Кирпичи, до которых долетает пуля из достижимых клеток, можно прожечь.
// Стрелок для каждого кирпича свой, и герой ходит к нему как бы заранее; чтобы этот обман не был слишком
// грубым, на пути к цели каждая пара «стрелок - кирпич» проверяется: от стрелка до кирпича надо успеть,
// пока он не зарос, а войти в кирпич можно не раньше, чем дойти до стрелка, отстреляться и дойти до кирпича.
// Не успеть - этот стрелок кирпичу не годится, ищется другой.
// info (необязательно) - сюда кладётся план модели: путь (pred), выбранные стрелки (pick), прожжённые кирпичи;
// info.ban - запрещённые пары «кирпич - стрелок» (кирпич * N + стрелок): проверка показала, что так не успеть.
function dig(cell, from, doors, down = true, goals = null, info = null) {
  const type = j => cell[j] & 255;
  const burnt = new Uint16Array(N), at = new Int32Array(N), ready = new Int32Array(N), shooter = new Int32Array(N);
  const pick = new Map();                // кирпич -> выбранный стрелок { s, k, ready }; ready = -1: стрелка нет
  let dist, pred;
  for (let pass = 0; pass < 8; pass++) {
    burnt.fill(0); at.fill(0); ready.fill(0); shooter.fill(-1);
    for (let round = 0; round < 64; round++) {      // по раунду на кирпич: стену прожигают вплотную, кирпич за кирпичом
      pred = new Int32Array(N).fill(-1);
      dist = reach(cell, from, doors, burnt, at, ready, down, pred);
      let more = false;                   // куда долетят пули из достижимых клеток
      for (let i = 0; i < N; i++) {
        if (dist[i] >= FAR || !(cell[i] & FLOOR)) continue;
        // пуля прожигает ряд по одному кирпичу: k-й по счёту стоит k выстрелов
        for (const dx of [1, -1]) for (let c = (i & 31) + dx, k = 0; c >= 0 && c < 32; c += dx) {
          const j = (i & ~31) + c, t = type(j);
          if (t === T.wall) break;
          if (t !== T.brick) continue;
          k++;
          const p = pick.get(j);
          if (p && p.s !== i) continue;   // кирпичу уже выбран стрелок по дороге (или его нет)
          const fresh = !burnt[j];
          // лучший стрелок - кому меньше всего стрелять (соседняя клетка в стене), при равенстве - кто раньше
          if (fresh || DIG * k < burnt[j] || DIG * k === burnt[j] && dist[i] < at[j]) {
            burnt[j] = DIG * k; at[j] = dist[i]; shooter[j] = i; ready[j] = p ? p.ready : 0; more = true;
          }
          if (fresh) break;
        }
      }
      if (!more) break;
    }
    if (info) Object.assign(info, { dist, pred, pick, shooter, burnt, at });
    if (!goals) return dist;
    // путь к ближайшей цели и прожжённые кирпичи на нём
    let g = -1;
    for (const x of goals) if (dist[x] < FAR && (g < 0 || dist[x] < dist[g])) g = x;
    if (g < 0) return dist;
    let changed = false;
    const zero = new Int32Array(N), onPath = new Uint8Array(N), path = [];
    // путь от цели назад; при падении (через несколько рядов) - и клетки, сквозь которые летел
    for (let j = g, n = 0; j >= 0 && n < N; j = pred[j], n++) {
      onPath[j] = 1; path.push(j);
      if (j === from) break;
      const p = pred[j];
      if (p >= 0 && (p & 31) === (j & 31)) for (let x = j - 32; x > p; x -= 32) { onPath[x] = 1; path.push(x); }
    }
    for (let q = 0; q < path.length; q++) {
      // пролетаемый кирпич меряем до следующей клетки пути: встать в нём нельзя, расстояние до него бесконечно
      const j = path[q], after = q > 0 ? path[q - 1] : j;
      if (j === from) continue;
      if (type(j) !== T.brick || shooter[j] < 0 || pick.has(j)) continue;
      // все, кто в этом ряду достаёт пулей до кирпича: от стрелка до кирпича дорога вместе с выстрелами,
      // без выстрелов она должна уложиться в OPEN; берём того, с кем у кирпича окажешься раньше
      let best = { s: -1, k: 0, ready: -1 };
      for (const dx of [1, -1]) for (let c = (j & 31) - dx, k = 1; c >= 0 && c < 32; c -= dx) {
        const s = (j & ~31) + c, t = type(s);
        if (t === T.wall) break;
        // стрелять можно и из прожжённого кирпича (стену прожигают вплотную), но только из того, что сам на пути:
        // иначе его никто не прожжёт; для дальних он - лишний выстрел
        if (dist[s] < FAR && cell[s] & FLOOR && (t !== T.brick || burnt[s] && onPath[s]) && !(info && info.ban && info.ban.has(j * N + s))) {
          const r = reach(cell, s, doors, burnt, zero, zero, down), go = r[j] < FAR ? r[j] : r[after];
          if (go < FAR && go - DIG * k <= OPEN && (best.ready < 0 || dist[s] + go < best.ready)) best = { s, k, ready: dist[s] + go };
        }
        if (t === T.brick) k++;
      }
      pick.set(j, best);
      changed = true;
    }
    if (!changed) return dist;
  }
  return dist;
}
function reach(cell, from, doors, burnt, at, ready, down, pred = null) {
  const dist = new Int32Array(N).fill(FAR), buckets = [[from]]; dist[from] = 0;
  const type = j => cell[j] & 255;
  // войти в прожжённый кирпич стоит его выстрелов (стрелять - это ходы героя, заранее бесплатно не бывает)
  // и ожидания, пока герой не дойдёт до стрелка (ready - когда он, отстрелявшись, может быть у кирпича)
  const soft = (j, d) => burnt[j] ? Math.max(burnt[j] + Math.max(0, at[j] - d), ready[j] - d)
    : type(j) > T.deep || doors && type(j) === T.door ? 1 : 0;
  // down = false: в прожжённый кирпич только сбоку, сверху он по-прежнему пол (осторожная модель)
  // люк (9) держит, как пол: на нём стоят, а прошедший сквозь него вниз люк становится дырой (15)
  const solid = j => j >= N || type(j) === T.wall || type(j) === T.ladder || type(j) === T.bridge || type(j) === TRAP || type(j) === T.brick && !(down && burnt[j]);
  const under = j => down && j < N && burnt[j];
  let cur = -1;                         // откуда пришли (для пути к цели)
  const fly = new Int32Array(N).fill(FAR);   // ключ, выход и клад, подобранные на лету при падении
  const edge = (j, d) => { if (j >= 0 && j < N && !deadly(type(j)) && d < dist[j]) { dist[j] = d; if (pred) pred[j] = cur; (buckets[d] ||= []).push(j); } };
  // Падение: сквозь сквозные (0o2000) и прожжённые клетки; в прожжённой останавливается, если под ней твёрдо.
  // Где упал бы на прожжённый кирпич - может и встать, и провалиться дальше: кирпич жечь не обязательно.
  const fall = (i, d) => {
    // ключ, выход и клад падающий подбирает на лету, но засчитываются они, только если он приземлился, а не утонул
    const got = [];
    const land = (j, t) => { for (const [x, tx] of got) if (tx < fly[x]) { fly[x] = tx; if (pred && tx < dist[x]) pred[x] = i; } edge(j, t); };
    for (let j = i + 32, c = 1; j < N; j += 32) {
      if (deadly(type(j))) return;
      if (GROW(type(j)) && c > 1) land(j - 32, d + c - 1);   // встал на зарастающий («Клад-2» 16, (5,16) над (6,16))
      // падающий пролетает мосты, в том числе под прожжённым кирпичом
      const sj = type(j) === T.brick && !down ? 0 : soft(j, d + c);
      if (sj) { c += sj; if ((solid(j + 32) || cell[j] & FLOOR) && type(j + 32) !== T.bridge) return land(j, d + c); if (under(j + 32)) land(j, d + c); continue; }
      if (type(j) === T.key || type(j) === T.exit || type(j) === T.chest) got.push([j, d + c]);
      if (cell[j] & THROUGH) continue;
      land(j, d + c);
      if (!(under(j + 32) && type(j) !== T.ladder)) return;
    }
  };
  for (let d = 0; d < buckets.length; d++) for (const i of buckets[d] || []) {
    if (dist[i] !== d) continue;
    cur = i;
    // из прожжённой клетки вбок: не в стену, не в целый кирпич и не в закрытую дверь
    const side = j => { const sj = soft(j, d), t = type(j); if (sj) edge(j, d + sj); else if (t !== T.wall && t !== T.brick && t !== T.door) edge(j, d + 1); };
    if (burnt[i] || soft(i, d)) {         // прожжённая клетка или открытая дверь
      const over = under(i + 32);                   // под ней кирпич, который можно и не жечь
      // опора - твёрдое снизу или бит пола самой клетки (игра ставит его и над открытой дверью)
      if (!solid(i + 32) && !(cell[i] & FLOOR) && !over) { fall(i, d); continue; }
      if ((i & 31) < 31) side(i + 1);
      if ((i & 31) > 0) side(i - 1);
      if (over) fall(i, d);
      // под дырой лестница: по ней вниз («Клад-2» 7, (17,3) -> (18,3))
      if (i + 32 < N && type(i + 32) === T.ladder) edge(i + 32, d + 1);
      continue;
    }
    // без пола - падение, и сквозь прожжённые кирпичи тоже (как из моста над сожжённой перекладиной)
    const grow = i + 32 < N && GROW(type(i + 32));
    if (!(cell[i] & FLOOR)) { fall(i, d); if (!grow) continue; }
    for (const j of moves(cell, i, grow)) edge(j, d + 1);
    if (under(i + 32)) fall(i, d);   // провалиться в прожжённое, и с лестницы тоже (вниз по ней в дыру)
    if ((i & 31) < 31) { const sj = soft(i + 1, d); if (sj) edge(i + 1, d + sj); }
    if ((i & 31) > 0) { const sj = soft(i - 1, d); if (sj) edge(i - 1, d + sj); }
  }
  for (let j = 0; j < N; j++) if (fly[j] < dist[j]) dist[j] = fly[j];
  return dist;
}

// Прожжённый кирпич зарастёт: для взгляда вперёд (тупик ли, какие цели достижимы) клетки, где на старте
// был кирпич, а сейчас дыра или стадия зарастания, считаются снова кирпичом; клетка над ним - с полом.
// Без этого герой, спрыгнувший за кладом в свою дыру, в модели заперт навсегда, хотя по заросшему
// кирпичу выходит (так в «Кладе-3» 2: клад (12,7) и выход через (11,7)).
function regrow(cell, start, hero) {
  const out = cell.slice();
  for (let i = 0; i < N; i++) {
    const t = out[i] & 255;
    if (i === hero || (start[i] & 255) !== T.brick || !(t === T.empty || t > T.deep)) continue;
    out[i] = out[i] & ~255 | T.brick;
    if (i >= 32 && i - 32 !== hero) out[i - 32] = (out[i - 32] | FLOOR) & ~THROUGH;
  }
  return out;
}

// Оценка: сколько ещё ходов. Если есть ключ - путь до выхода либо прямо, либо через ключ, где двери
// уже открыты. В «Кладе-2» и «Кладе-3» выход откроется, только когда собраны все клады.
function estimate(bk, all, down = true) {
  const cell = cells(bk), here = heroAt(bk);
  const of = t => { const out = []; for (let i = 0; i < N; i++) if ((cell[i] & 255) === t) out.push(i); return out; };
  const chests = all ? of(T.chest) : [], goals = chests.length ? chests : of(T.exit), keys = of(T.key);
  const near = (dist, list) => list.reduce((m, i) => Math.min(m, dist[i]), FAR);
  const d0 = dig(cell, here, !keys.length, down, keys.concat(goals));
  let d = near(d0, goals);
  for (const k of keys) if (d0[k] < FAR) d = Math.min(d, d0[k] + near(dig(cell, k, true, down, goals), goals));
  if (d >= FAR) d = 500;
  const next = keys.length ? keys : goals;
  return chests.length * 40 + d + danger(bk, cell, next, near(d0, next));
}
// Человечки «Клада» жадные (код игры с адреса 7462, второй - 6552): падает - вниз; иначе шаг по горизонтали
// к герою, если в его клетке есть бит хода, а впереди не люк (CMPB #11 - восьмеричное) и не второй человечек; нельзя - так же по вертикали;
// нельзя - стоит. Часы - обороты цикла игры (вызовы этого кода), а не такты: клетку человечек проходит
// за 4 подшага по 9 вызовов (36), после поворота или с места - за 3 (27); фаза подшага (0, 10, 20, 30) - в слове
// за клеткой (E1 + 2, E2 + 2), счётчик вызовов - 0o17362 и байт 0o17366. Герой - за 20 вызовов, после поворота за 15.
// Оборот цикла идёт быстрее, когда герой стоит, поэтому в тактах шаг человечка - от 17 до 29, в среднем FOE.
const FOE = 24;
const foes = bk => [[A.E1, 0o14430], [A.E2, 0o14440]].map(([a, s]) => {
  const at = (w(bk, a) - A.MAP) >> 1;
  return { at: at >= 0 && at < N ? at : -1, falling: w(bk, s) === FALLING };
});
function foeStep(cell, e, hero, other, fall = false) {
  const c = cell[e];
  if (fall || !(c & FLOOR)) return e + 32;
  const ec = e & 31, hc = hero & 31;
  if (ec < hc && c & RIGHT && (cell[e + 1] & 255) !== TRAP && e + 1 !== other) return e + 1;
  if (ec > hc && c & LEFT && (cell[e - 1] & 255) !== TRAP && e - 1 !== other) return e - 1;
  const er = e >> 5, hr = hero >> 5;
  if (er > hr && c & UP && e - 32 !== other) return e - 32;
  if (er < hr && c & DOWN && e + 32 !== other) return e + 32;
  return e;
}
// Человечек ближе к цели, чем герой, - он на дороге: надо, чтобы оказался за спиной. Утонувший появляется
// у выхода, так что и топить его невыгодно - это тоже «ближе к цели». Штраф - на сколько клеток он ближе.
const DANGER = 30;
function danger(bk, cell, targets, mine) {
  if (mine >= FAR || !targets.length) return 0;
  let p = 0;
  for (const a of [A.E1, A.E2]) {
    const e = (w(bk, a) - A.MAP) >> 1;
    if (e < 0 || e >= N) continue;            // спят: человечков на карте нет
    const de = bfs(cell, e), his = targets.reduce((m, i) => Math.min(m, de[i]), FAR);
    if (his < mine) p += Math.min(DANGER, mine - his);
  }
  return p;
}
// После ключа дальше дороги нет (ни к кладу, ни к выходу) - ключ взят не так.
function stuck(bk, all, down) {
  const cell = cells(bk), goals = [];
  for (let i = 0; i < N; i++) { const t = cell[i] & 255; if (all ? t === T.chest : t === T.exit) goals.push(i); }
  if (all && !goals.length) for (let i = 0; i < N; i++) if ((cell[i] & 255) === T.exit) goals.push(i);
  const d = dig(cell, heroAt(bk), true, down, goals);
  return goals.every(i => d[i] >= FAR);
}
// Состояние: герой, оба человечка и вся карта (клады, ключ, двери, прожжённые кирпичи). Стадии горения и
// зарастания кирпича (19..23) не различаются: «открыт» - и всё; из таких состояний остаётся первое, самое раннее.
const stateKey = bk => {
  let s = heroAt(bk) + ':' + w(bk, 0o14432) + ':' + w(bk, 0o14442) + ':';
  for (let i = 0; i < N; i++) { const t = bk.mem[A.MAP + 2 * i]; s += String.fromCharCode((t > T.deep ? 99 : t) + 48); }
  return s;
};

// Сыграть один ход. Возвращает запись хода { key, hold, wait } или null, если ничего не вышло.
function act(bk, name, speed, all) {
  const before = heroAt(bk), c = w(bk, A.MAP + 2 * before);
  const step = () => bk.run(CHUNK);
  if (name === 'wait') {                  // постоять: кирпич отрастёт, человечек пройдёт
    let wait = 0;
    for (; wait < WAIT || falling(bk) && wait < 300; wait++) step();
    return { key: null, hold: 0, wait: wait + leave(bk, all) };
  }
  if (name === 'rus' || name === 'lat') {
    // Пуля летит вдоль ряда до первого кирпича; кирпич сгорает в несколько стадий (12 -> 19 -> 20 -> пусто),
    // поэтому держим огонь, пока на его месте не станет пусто.
    const dx = name === 'lat' ? 1 : -1, row = before & ~31;
    let j = -1;
    for (let x = (before & 31) + dx; x >= 0 && x < 32; x += dx) { const t = bk.mem[A.MAP + 2 * (row + x)]; if (t === T.wall) break; if (t === T.brick) { j = row + x; break; } }
    if (j < 0) return null;
    // пуля летит клетку за ~7 тактов: огонь держат 17 + 7·d (по планам), с запасом; раньше было 150 -
    // и кирпичи дальше 19 клеток не прожигались никогда, хотя пуля долетает
    const far = Math.abs((j & 31) - (before & 31)), limit = 60 + 8 * far;
    let hold = 0, wait = 0;
    bk.key(BK.KEY[name]); bk.keyDown = true;
    while (hold < limit && bk.mem[A.MAP + 2 * j] !== T.empty) { step(); hold++; }
    bk.keyDown = false;
    if (bk.mem[A.MAP + 2 * j] !== T.empty) return null;
    for (; wait < 4; wait++) step();
    return { key: name, hold, wait };
  }
  const bit = GO.find(g => g[0] === name)[1];
  if (!(c & bit) || !(c & FLOOR)) return null;
  let hold = 0, wait = 0;
  bk.key(BK.KEY[name]); bk.keyDown = true;
  while (hold < 100 && heroAt(bk) === before) { step(); hold++; }
  bk.keyDown = false;
  if (heroAt(bk) === before) return null;
  while (falling(bk) && wait < 300) { step(); wait++; }
  return { key: name, hold, wait: wait + leave(bk, all) };
}
// Встал на выход: уровень сменится сам секунды через полторы, если выход уже открыт.
function leave(bk, all) {
  const at = heroAt(bk), level = K.level(bk);
  if (bk.mem[A.MAP + 2 * at] !== T.exit || all && K.find(bk, T.chest).length) return 0;
  let wait = 0;
  while (K.level(bk) === level && wait < 400) { bk.run(CHUNK); wait++; }
  return wait;
}
// Какие ходы вообще стоит пробовать из снимка: по битам клетки героя и кирпичам рядом.
function candidates(snap) {
  const m = snap.mem, at = ((m[A.HERO] | m[A.HERO + 1] << 8) - A.MAP) >> 1, c = m[A.MAP + 2 * at] | m[A.MAP + 2 * at + 1] << 8;
  const out = GO.filter(([, bit]) => c & bit && c & FLOOR).map(([name]) => name);
  // Пуля летит вдоль своего ряда до стены: стрелять есть смысл, если по пути есть кирпич.
  const hits = dx => { for (let c = (at & 31) + dx; c >= 0 && c < 32; c += dx) { const t = m[A.MAP + 2 * ((at & ~31) + c)]; if (t === T.brick) return true; if (t === T.wall) return false; } return false; };
  if (hits(1)) out.push('lat');
  if (hits(-1)) out.push('rus');
  out.push('wait');
  return out;
}
function replay(bk, plan) {
  for (const m of plan) {
    if (m.key) { bk.key(BK.KEY[m.key]); bk.keyDown = true; }
    for (let i = 0; i < m.hold; i++) bk.run(CHUNK);
    bk.keyDown = false;
    for (let i = 0; i < m.wait; i++) bk.run(CHUNK);
  }
}

// Двоичная куча по f.
function heap() {
  const a = [];
  return {
    get size() { return a.length; },
    push(x) { a.push(x); let i = a.length - 1; while (i) { const p = i - 1 >> 1; if (a[p].f <= a[i].f) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } },
    pop() {
      const top = a[0], last = a.pop();
      if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l].f < a[m].f) m = l; if (r < a.length && a[r].f < a[m].f) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
      return top;
    },
  };
}

// Найти план до следующего уровня. bk не меняется. game - 'klad1' и т. п.
function solve(bk, { game = 'klad1', speed = 4, maxNodes = 20000, trace = null, guide = null } = {}) {
  const all = game === 'klad2' || game === 'klad3', level = K.level(bk);
  const sim = Object.create(Object.getPrototypeOf(bk));
  Object.assign(sim, bk); sim.mem = bk.mem.slice(); sim.r = bk.r.slice(); sim.onSpeaker = null;
  // Гибель посреди хода: жизней стало меньше хоть на такт (подобрал жизнь и тут же утонул - тоже гибель).
  const run = Object.getPrototypeOf(bk).run;
  // Человечек в клетке героя - тоже гибель: жизнь игра спишет позже, после картинки, а ходить герой уже не может.
  sim.run = function (cycles) {
    run.call(this, cycles);
    const l = K.lives(this), h = w(this, A.HERO);
    if (l < this.livesWas || w(this, A.E1) === h || w(this, A.E2) === h) this.died = true;
    this.livesWas = l;
  };
  // Уровень раскладывается не сразу: ждём, пока биты клеток перестанут меняться и герой встанет.
  const bits = () => { let n = 0; for (let i = 0; i < N; i++) if (sim.mem[A.MAP + 2 * i + 1]) n++; return n; };
  for (let same = 0, last = -1; same < 20 || falling(sim);) { sim.run(CHUNK); const b = bits(); same = b === last ? same + 1 : 0; last = b; }
  const lead = Math.round((sim.cycles - bk.cycles) / CHUNK), start = sim.save();
  // Две модели оценки: осторожная (кирпич обходят только сбоку) и смелая (в прожжённый можно и провалиться).
  // Смелая видит хитрые ходы, но часто обещает путь, которого нет; поэтому сначала осторожная.
  let nodes = 0;
  // По вехам известного маршрута (обычно - план со спящими человечками): короткая задача «пройти мимо человечков».
  if (guide) {
    const r = search(sim, { all, level, speed, lead, down: true, maxNodes, trace, guide });
    return { ok: !!r.plan, plan: r.plan, nodes: r.nodes, guided: true };
  }
  const keyed = K.find(sim, T.key).length > 0;
  for (const down of MODELS) {
    // С ключом - сначала по частям: до ключа (оценка - только дорога к нему), потом от ключа до выхода.
    // Короткие задачи с точной оценкой; не вышло - весь уровень одним поиском.
    if (keyed) {
      sim.load(start);
      const a = search(sim, { all, level, speed, lead, down, maxNodes, trace, goal: 'key' });
      nodes += a.nodes;
      if (a.plan) {
        sim.load(a.snap);
        const b = search(sim, { all, level, speed, plan0: a.plan, down, maxNodes, trace });
        nodes += b.nodes;
        if (b.plan) return { ok: true, plan: b.plan, nodes, down, split: true };
      }
    }
    sim.load(start);
    const r = search(sim, { all, level, speed, lead, down, maxNodes, trace });
    nodes += r.nodes;
    if (r.plan) return { ok: true, plan: r.plan, nodes, down };
  }
  return { ok: false, plan: null, nodes };
}
// Сколько до ближайшего ключа в упрощённой модели (для поиска по частям).
function toKey(bk, down) {
  const cell = cells(bk), keys = K.find(bk, T.key).map(([r, c]) => r * 32 + c);
  const d = dig(cell, heroAt(bk), false, down, keys), best = keys.reduce((m, i) => Math.min(m, d[i]), FAR);
  return best >= FAR ? 500 : best + danger(bk, cell, keys, best);
}
// guide - вехи маршрута [{ cell, move }], по ходу: где герой стоит после хода. Состояние поиска помнит, сколько вех
// пройдено (k); веха засчитывается, если герой в её клетке (а выстрел - если и выстрелил так же), не дальше LOOK вперёд.
// Оценка - сколько вех осталось плюс сколько клеток до следующей.
const LOOK = 12;
function search(sim, { all, level, speed, lead = 0, plan0 = null, down, maxNodes, trace, goal = 'level', guide = null }) {
  const advance = (k, cell, move) => {
    for (let j = k; j < Math.min(guide.length, k + LOOK); j++) {
      const g = guide[j], shot = g.move === 'lat' || g.move === 'rus';
      if (g.cell === cell && (!shot || g.move === move)) return j + 1;
      if (shot) break;                    // выстрел не перескочить: без него кирпич не прожжён, а клетки крюка повторяются
    }
    return k;
  };
  const gest = (s, k) => {
    if (k >= guide.length) return estimate(s, all, down);
    const a = heroAt(s), b = guide[k].cell;
    return guide.length - k + Math.abs((a >> 5) - (b >> 5)) + Math.abs((a & 31) - (b & 31));
  };
  const open = heap(), seen = new Set([stateKey(sim) + (guide ? ':0' : '')]);
  const est = goal === 'key' ? s => toKey(s, down) : s => estimate(s, all, down);
  const plan = plan0 || (lead ? [{ key: null, hold: 0, wait: lead }] : []);
  open.push({ snap: sim.save(), plan, g: 0, h: guide ? gest(sim, 0) : est(sim), f: 0, at: heroAt(sim), from: -1, k: 0 });
  let nodes = 0;
  while (open.size && nodes < maxNodes) {
    const n = open.pop();
    if (trace) trace(n, sim, nodes, down);
    for (const name of candidates(n.snap)) {
      sim.load(n.snap); nodes++; sim.died = false; sim.livesWas = K.lives(sim);
      const m = act(sim, name, speed, all);
      if (!m) continue;
      const plan = [...n.plan, m];
      // уровень пройден: номер вырос, или герой на выходе (после последнего уровня номер не растёт,
      // а игра обнуляет попытки, пересчитывая их в очки, - это не смерть)
      // (в «Кладе-2» и «Кладе-3» на выход можно встать, не собрав клады, - это не конец уровня)
      if (goal === 'level' && (K.level(sim) > level || sim.mem[A.MAP + 2 * heroAt(sim)] === T.exit && !(all && K.find(sim, T.chest).length))) return { plan, nodes };
      if (sim.died) continue;
      if (goal === 'key' && !K.find(sim, T.key).length) { if (stuck(sim, all, down)) continue; return { plan, nodes, snap: sim.save() }; }
      const k = guide ? advance(n.k, heroAt(sim), name) : 0, key = stateKey(sim) + (guide ? ':' + k : '');
      if (seen.has(key)) continue;
      seen.add(key);
      const h = guide ? gest(sim, k) : est(sim);
      // Выстрел, который не приблизил к цели (кирпич не на пути), и ожидание - дорогие ходы:
      // иначе каждый прожжённый кирпич и каждая стадия его зарастания плодят новые состояния.
      const cost = 1 + (name === 'wait' ? (guide ? 1 : WAITCOST) : (name === 'rus' || name === 'lat') && h >= n.h ? SHOTCOST : 0);
      open.push({ snap: sim.save(), plan, g: n.g + cost, h, f: n.g + cost + W * h, at: heroAt(sim), from: n.at, move: name, k });
    }
  }
  return { plan: null, nodes };
}

const KladBot = { solve, replay, act, moves, land, dig, estimate, cells, heroAt, bfs, regrow, foes, foeStep, FOE };
if (node) module.exports = KladBot; else root.KladBot = KladBot;
})(this);
