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
