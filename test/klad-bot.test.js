// SPDX-License-Identifier: AGPL-3.0-or-later
// Бот проходит уровни перебором ходов на копиях эмулятора; найденный план повторяется с нуля.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const BK = require('../src/bk.js'), K = require('../src/klad.js'), Bot = require('../src/klad-bot.js');
const roms = { monitor: fs.readFileSync(`${__dirname}/../roms/monitor.rom`) };
for (const f of ['klad1', 'klad1b', 'klad2', 'klad3']) roms[f] = fs.readFileSync(`${__dirname}/../roms/${f}.bin`);

test('снимок и откат возвращают машину в точности', () => {
  const b = K.start(roms, 'klad1', { level: 3, speed: 2 }), s = b.save();
  b.key(BK.KEY.right); b.keyDown = true; b.run(BK.CPU_HZ); const after = b.save();
  b.load(s); assert.deepEqual(b.save(), s);
  b.key(BK.KEY.right); b.keyDown = true; b.run(BK.CPU_HZ);
  assert.deepEqual(b.save(), after, 'тот же ход - то же состояние');
});

const pass = (game, level, speed = 1) => {
  const r = Bot.solve(K.start(roms, game, { level, speed, sleep: true }), { game, speed });
  assert.ok(r.ok, `${game} ${level}: план не найден за ${r.nodes} ходов`);
  const b = K.start(roms, game, { level, speed, sleep: true });
  Bot.replay(b, r.plan);
  // после последнего уровня номер не растёт: тогда пройден - значит, герой стоит на выходе
  const at = (b.mem[K.A.HERO] | b.mem[K.A.HERO + 1] << 8) - K.A.MAP >> 1, onExit = b.mem[K.A.MAP + 2 * at] === K.T.exit;
  assert.ok(K.level(b) === level + 1 || onExit, `${game} ${level}: план не повторился`);
};
for (let n = 1; n <= 4; n++) test(`бот проходит урок ${n}`, () => pass('school', n));
// стену в ряду 20 прожигают вплотную, кирпич за кирпичом: семь раз «выстрел и шаг»
test('бот проходит клад 9: длинная стена вплотную', () => pass('klad1', 9));
// последний уровень: номер не растёт, а попытки уходят в очки - это не смерть
test('бот проходит клад 20: последний уровень', () => pass('klad1', 20));

// «Клад-2» 7: ряд кирпичей над лестницей прожигают и спускаются из дыры по лестнице вниз,
// (17,3) -> (18,3); модель пускала из прожжённой клетки только вбок, и вся левая часть была недостижима
test('модель: из прожжённого кирпича вниз на лестницу', () => {
  const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
  const rec = JSON.parse(fs.readFileSync(`${__dirname}/../data/plans/klad2-sleep-07.json`, 'utf8'));
  const b = K.start(roms, 'klad2', { level: 7, speed: 1, sleep: true });
  Bot.replay(b, rec.plan.slice(0, 12).map(([k, hold, wait]) => ({ key: MOVES[k], hold, wait })));
  const cell = Bot.cells(b), at = (r, c) => r * 32 + c, d = Bot.dig(cell, Bot.heroAt(b), true, true);
  assert.deepEqual([Bot.heroAt(b) >> 5, Bot.heroAt(b) & 31], [15, 6]);
  assert.ok(d[at(18, 3)] < 1e6, `лестница под прожжённым (17,3): ${d[at(18, 3)]}`);
  assert.ok(d[at(19, 6)] < 1e6, `клад (19,6): ${d[at(19, 6)]}`);
});

// «Клад-2» 16: герой падает за кладом (5,16) и встаёт на зарастающий кирпич (6,16), стадия 23,
// потом уходит вправо на лестницу (5,17); модель роняла его сквозь зарастающий кирпич
test('модель: зарастающий кирпич держит упавшего', () => {
  const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
  const rec = JSON.parse(fs.readFileSync(`${__dirname}/../data/plans/klad2-sleep-16.json`, 'utf8'));
  const b = K.start(roms, 'klad2', { level: 16, speed: 1, sleep: true });
  Bot.replay(b, rec.plan.slice(0, 335).map(([k, hold, wait]) => ({ key: MOVES[k], hold, wait })));
  const cell = Bot.cells(b), at = (r, c) => r * 32 + c, d = Bot.dig(cell, Bot.heroAt(b), true, true);
  assert.equal(cell[at(6, 16)] & 255, 23, 'под кладом - зарастающий кирпич');
  assert.ok(d[at(5, 17)] < 1e6, `лестница (5,17): ${d[at(5, 17)]}`);
});

// Человечки жадные (код игры с адреса 7462): падает - вниз; иначе шаг по горизонтали к герою, нельзя - по вертикали,
// нельзя - стоит. Сверяем с эмулятором каждый шаг на клетку вдоль готовых планов с ходящими человечками.
test('модель человечка: каждый шаг совпадает с игрой', () => {
  const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
  for (const n of [3, 7, 13, 19]) {   // на 19-м человечек не шагает вбок на люк
    const rec = JSON.parse(fs.readFileSync(`${__dirname}/../data/plans/klad1-walk-${String(n).padStart(2, '0')}.json`, 'utf8'));
    const b = K.start(roms, 'klad1', { level: n, speed: 1, sleep: false });
    let steps = 0;
    for (const [k, hold, wait] of rec.plan) {
      if (k) { b.key(BK.KEY[MOVES[k]]); b.keyDown = true; }
      for (let i = 0; i < hold + wait; i++) {
        if (i === hold) b.keyDown = false;
        const cell = Bot.cells(b), was = Bot.foes(b), lv = K.level(b);
        const want = was.map((e, j) => e.at >= 0 ? Bot.foeStep(cell, e.at, Bot.heroAt(b), was[1 - j].at, e.falling) : e.at);
        b.run(30000);
        if (K.level(b) !== lv) break;
        Bot.foes(b).forEach((e, j) => {
          const d = Math.abs(e.at - was[j].at);
          if (was[j].at < 0 || d !== 1 && d !== 32) return;   // стоит, утонул или возродился у выхода
          steps++;
          assert.equal(e.at, want[j], `клад ${n}: человечек ${j + 1} из ${was[j].at}`);
        });
      }
      b.keyDown = false;
    }
    assert.ok(steps > 50, `клад ${n}: шагов ${steps}`);
  }
});

// Уровень 10 с ходящими человечками: кирпичей нет, лабиринт - цикл с тупиками, мимо человечка не пройти, его уводят.
// Путь во времени по модели человечков (foeplan.js) доводит героя до выхода, и в игре он проходит уровень.
test('мимо человечков: клад 10 с ходящими человечками пройден', () => {
  const FPM = require('../foeplan.js');
  const b = K.start(roms, 'klad1', { level: 10, speed: 1, sleep: false });
  FPM.track(b);
  for (let i = 0; i < 300; i++) b.run(30000);
  const FP = FPM(b, { MARGIN: 9, CMARGIN: 3, SAFEN: 2000000, HW: 30 });
  const exit = K.find(b, K.T.exit).map(([r, c]) => r * 32 + c)[0];
  let acts = null, replans = 0;
  for (let s = 0; s < 600 && K.level(b) === 10; s++) {
    if (!acts || !acts.length || FP.check(Bot.cells(b), acts, 12) >= 0) {
      acts = FP.safePlan(Bot.cells(b), exit, FP.rdist(Bot.cells(b), exit));
      assert.ok(acts, `нет пути мимо человечков из ${Bot.heroAt(b)} (${FP.st.why})`);
      assert.ok(++replans < 20, 'пересчёты по кругу');
    }
    const a = acts.shift();
    if (a === 'wait') FPM.waitCalls(b, FP.WT); else assert.ok(Bot.act(b, a, 1, false), `ход ${a} из ${Bot.heroAt(b)}`);
    assert.ok(!Bot.foes(b).some(e => e.at === Bot.heroAt(b)), `пойман в ${Bot.heroAt(b)}`);
  }
  for (let i = 0; i < 300 && K.level(b) === 10; i++) b.run(30000);
  assert.equal(K.level(b), 11);
});

// Человечек, ступивший в воду, тонет и сразу появляется в своей точке из записи уровня (+14 первый, +20 второй),
// а счётчик задержки обнуляется: 256 вызовов он стоит (код игры с 7306 и 6462). Модель foeplan делает то же.
test('мимо человечков: утонувший появляется в своей точке и стоит', () => {
  const FPM = require('../foeplan.js');
  const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
  let seen = 0;
  for (const n of [8, 15]) {
    const rec = JSON.parse(fs.readFileSync(`${__dirname}/../data/plans/klad1-walk-${String(n).padStart(2, '0')}.json`, 'utf8'));
    const b = K.start(roms, 'klad1', { level: n, speed: 1, sleep: false });
    FPM.track(b);
    const FP = FPM(b), r = b.mem[0o17430] | b.mem[0o17431] << 8;
    const spawn = [0o14, 0o20].map(o => ((b.mem[r + o] | b.mem[r + o + 1] << 8) - 0o14550) >> 1);
    for (const [k, hold, wait] of rec.plan) {
      if (k) { b.key(BK.KEY[MOVES[k]]); b.keyDown = true; }
      for (let i = 0; i < hold + wait; i++) {
        if (i === hold) b.keyDown = false;
        const cell = Bot.cells(b), was = Bot.foes(b), s = FP.now(), lv = K.level(b);
        b.run(30000);
        if (K.level(b) !== lv) break;
        Bot.foes(b).forEach((e, j) => {
          if (was[j].at < 0 || e.at !== spawn[j] || Math.abs(e.at - was[j].at) <= 32) return;
          const m = FP.sim(cell, s, s.h, 4);
          assert.ok(m, `клад ${n}: пойман`);
          assert.equal(m.e[j], spawn[j], `клад ${n}: человечек ${j + 1} не в точке появления`);
          assert.ok(m.nx[j] > 240, `клад ${n}: стоит ${m.nx[j]} вызовов`);
          seen++;
        });
      }
      b.keyDown = false;
    }
  }
  assert.ok(seen >= 5, `утоплений ${seen}`);
});
