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
