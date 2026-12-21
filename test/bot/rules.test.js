// SPDX-License-Identifier: AGPL-3.0-or-later
// Правила v2 против настоящей игры: каждое правило - на сохранённых планах (шаг за шагом) или точечной пробой.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const BK = require('../../src/bk.js'), K = require('../../src/klad.js'), R = require('../../bot/rules.js');
const roms = { monitor: fs.readFileSync(`${__dirname}/../../roms/monitor.rom`), klad1: fs.readFileSync(`${__dirname}/../../roms/klad1.bin`) };
const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
const plan = n => JSON.parse(fs.readFileSync(`${__dirname}/../../data/plans/klad1-walk-${String(n).padStart(2, '0')}.json`, 'utf8')).plan;
const walk = n => K.start(roms, 'klad1', { level: n, speed: 1, sleep: false });
// проиграть план, на каждом такте страницы позвать f(b, до) - до: клетки, герой, человечки перед тактом
function replay(n, f, perRecord) {
  const b = walk(n);
  for (const [k, hold, wait] of plan(n)) {
    const before = { cell: R.cells(b), hero: R.heroAt(b), foes: R.foes(b), level: K.level(b) };
    if (k) { b.key(BK.KEY[MOVES[k]]); b.keyDown = true; }
    for (let i = 0; i < hold + wait; i++) {
      if (i === hold) b.keyDown = false;
      const was = { cell: R.cells(b), hero: R.heroAt(b), foes: R.foes(b), level: K.level(b) };
      b.run(R.CHUNK);
      if (K.level(b) !== was.level) return b;
      if (f) f(b, was);
    }
    b.keyDown = false;
    if (perRecord) perRecord(b, before, MOVES[k]);
  }
  return b;
}

test('правило шага человечка: каждый шаг совпадает с игрой', () => {
  for (const n of [3, 7, 13, 19]) {
    let steps = 0;
    replay(n, (b, was) => R.foes(b).forEach((e, j) => {
      const a = was.foes[j].at, d = Math.abs(e.at - a);
      if (a < 0 || d !== 1 && d !== 32) return;            // стоит, утонул и появился
      steps++;
      assert.equal(e.at, R.foeStep(was.cell, a, was.hero, was.foes[1 - j].at, was.foes[j].falling), `клад ${n}: человечек ${j + 1} из ${a}`);
    }));
    assert.ok(steps > 50, `клад ${n}: шагов ${steps}`);
  }
});

test('ходы героя: куда он попал за ход - сосед по битам клетки или место приземления', () => {
  let n0 = 0;
  for (const n of [1, 3, 5, 7, 9, 13]) replay(n, null, (b, before, key) => {
    if (!['left', 'right', 'up', 'down'].includes(key) || K.lives(b) < 5) return;
    const to = R.heroAt(b); if (to === before.hero) return;
    const ok = R.moves(before.cell, before.hero).flatMap(j => [j, before.cell[j] & R.BIT.FLOOR ? j : R.land(before.cell, j)]);
    n0++;
    assert.ok(ok.includes(to), `клад ${n}: ${key} из ${before.hero} в ${to}, по битам ${ok}`);
  });
  assert.ok(n0 > 300, `ходов ${n0}`);
});

test('утонувший появляется в своей точке из записи уровня', () => {
  let seen = 0;
  for (const n of [2, 6, 8, 9, 12, 13, 15]) {
    let sp = null;
    replay(n, (b, was) => {
      sp ||= R.spawn(b);
      R.foes(b).forEach((e, j) => { if (was.foes[j].at >= 0 && Math.abs(e.at - was.foes[j].at) > 32) { seen++; assert.equal(e.at, sp[j], `клад ${n}: человечек ${j + 1}`); } });
    });
  }
  assert.ok(seen >= 15, `утоплений ${seen}`);
});

test('время шага человечка: смена клетки по фазе и счётчику подшага предсказана в пределах вызова', () => {
  let ok = 0, all = 0;
  for (const n of [10, 13]) {
    const b = walk(n), step0 = Object.getPrototypeOf(b).step;
    let calls = 0, at = -1, changed = -1;
    b.step = function () { if (this.r[7] === R.MEM.LOOP) { calls++; const a = R.foes(this)[0].at; if (a !== at) { at = a; changed = calls; } } step0.call(this); };
    for (const [k, hold, wait] of plan(n)) {
      if (k) { b.key(BK.KEY[MOVES[k]]); b.keyDown = true; }
      for (let i = 0; i < hold + wait; i++) {
        if (i === hold) b.keyDown = false;
        const f = R.foes(b)[0], c0 = changed;
        // прогноз - только у идущего: фаза уже сдвинулась с 0 (иначе он мог и стоять)
        const p = f.at >= 0 && !f.falling && !f.delay && f.phase > 0 ? calls + R.foeCallsLeft(f.phase, R.w(b, R.MEM.E1_SUB)) : null;
        b.run(R.CHUNK);
        if (changed !== c0 && p !== null) { all++; if (Math.abs(changed - p) <= 1) ok++; }
      }
      b.keyDown = false;
    }
    delete b.step;
  }
  assert.ok(all > 30 && ok / all > 0.9, `точно ${ok} из ${all}`);
});

// --- точечные пробы на уровне 20: выстрел, зарастание, выстрел в падении ---
function goto(b, to) {
  for (let k = 0; k < 400 && R.heroAt(b) !== to; k++) {
    const c = R.cells(b), h = R.heroAt(b); let best = null;
    for (const j of R.moves(c, h)) { const d = R.bfs(c, j)[to]; if (d < R.FAR && (!best || d < best[1])) best = [j, d]; }
    if (!best) return false;
    const d = best[0] - h, nm = d === 1 ? 'right' : d === -1 ? 'left' : d < 0 ? 'up' : 'down';
    b.key(BK.KEY[nm]); b.keyDown = true; for (let i = 0; i < 100 && R.heroAt(b) === h; i++) b.run(R.CHUNK); b.keyDown = false;
    for (let i = 0; i < 300 && !(R.cells(b)[R.heroAt(b)] & R.BIT.FLOOR); i++) b.run(R.CHUNK);
  }
  return R.heroAt(b) === to;
}
const at = (r, c) => r * 32 + c;

test('прожжённый кирпич: открыт ~630 вызовов, потом три стадии зарастания по ~630', () => {
  const b = walk(20); for (let i = 0; i < 300; i++) b.run(R.CHUNK);
  assert.ok(goto(b, at(3, 24)));
  b.key(BK.KEY.lat); b.keyDown = true; for (let i = 0; i < 100 && R.typeAt(b, at(3, 25)) !== 0; i++) b.run(R.CHUNK); b.keyDown = false;
  assert.equal(R.typeAt(b, at(3, 25)), 0, 'прожёг');
  const stages = [];
  for (const want of [R.TYPE.grow1, R.TYPE.grow2, R.TYPE.grow3, R.TYPE.brick]) stages.push(R.countCalls(b, () => { for (let i = 0; i < 2000 && R.typeAt(b, at(3, 25)) !== want; i++) b.run(R.CHUNK); }));
  for (const [i, c] of stages.entries()) assert.ok(Math.abs(c - (i ? R.TIME.GROW : R.TIME.HOLE)) < 40, `стадия ${i}: ${c} вызовов`);
});

test('выстрел в падении: огонь, пока герой пролетает ряд, - висит и прожигает кирпич в этом ряду', () => {
  const b = walk(20); for (let i = 0; i < 300; i++) b.run(R.CHUNK);
  assert.ok(goto(b, at(2, 8)));
  b.key(BK.KEY.right); b.keyDown = true; for (let i = 0; i < 100 && R.heroAt(b) === at(2, 8); i++) b.run(R.CHUNK); b.keyDown = false;
  for (let i = 0; i < 200 && R.heroAt(b) >> 5 < 8; i++) b.run(R.CHUNK);
  assert.equal(R.heroAt(b), at(8, 9), 'падает по столбцу 9');
  b.key(BK.KEY.lat); b.keyDown = true;
  for (let i = 0; i < 100 && R.typeAt(b, at(8, 10)) !== 0; i++) { b.run(R.CHUNK); assert.equal(R.heroAt(b), at(8, 9), 'висит, пока стреляет'); }
  b.keyDown = false;
  assert.equal(R.typeAt(b, at(8, 10)), 0, 'кирпич (8,10) прогорел');
  for (let i = 0; i < 200 && !(R.cells(b)[R.heroAt(b)] & R.BIT.FLOOR); i++) b.run(R.CHUNK);
  assert.equal(R.heroAt(b), at(12, 9), 'долетел вниз');
});

test('задержка на выходе: уровень сменяется через ~163 такта после того, как герой встал на выход', () => {
  for (const n of [10, 11, 13, 18]) {
    const b = walk(n), p = plan(n), last = p[p.length - 1];
    for (const [k, hold, wait] of p.slice(0, -1)) { if (k) { b.key(BK.KEY[MOVES[k]]); b.keyDown = true; } for (let i = 0; i < hold; i++) b.run(R.CHUNK); b.keyDown = false; for (let i = 0; i < wait; i++) b.run(R.CHUNK); }
    b.key(BK.KEY[MOVES[last[0]]]); b.keyDown = true;
    let t = 0; while (t < 100 && R.typeAt(b, R.heroAt(b)) !== R.TYPE.exit) { b.run(R.CHUNK); t++; }
    b.keyDown = false; assert.equal(R.typeAt(b, R.heroAt(b)), R.TYPE.exit, `клад ${n}: на выходе`);
    let d = 0; const calls = R.countCalls(b, () => { while (d < 400 && K.level(b) === n) { b.run(R.CHUNK); d++; } });
    assert.ok(Math.abs(d - R.TIME.EXIT) <= 8, `клад ${n}: ${d} тактов`);
    assert.ok(calls <= 2, `клад ${n}: пока уровень сменяется, цикл стоит (вызовов ${calls})`);
  }
});

test('пройден: номер уровня вырос, а на последнем - герой стоит на выходе', () => {
  const b = walk(20); for (let i = 0; i < 300; i++) b.run(R.CHUNK);
  assert.equal(R.passed(b, 20, 20), false, 'на старте последнего уровня - нет');
  const exit = K.find(b, K.T.exit).map(([r, c]) => r * 32 + c)[0];
  b.mem[R.OBJ.hero.cell] = (K.A.MAP + 2 * exit) & 255; b.mem[R.OBJ.hero.cell + 1] = (K.A.MAP + 2 * exit) >> 8;
  assert.equal(R.passed(b, 20, 20), true, 'герой на выходе последнего уровня - да');
  assert.equal(R.passed(b, 20, 21), false, 'не последний: нужен следующий номер');
});
