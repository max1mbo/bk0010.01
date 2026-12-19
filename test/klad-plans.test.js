// SPDX-License-Identifier: AGPL-3.0-or-later
// Планы для кнопки «Смотреть» (node plans.js): каждый проходит свой уровень с того же старта, такт в такт.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const K = require('../src/klad.js'), Bot = require('../src/klad-bot.js');
const roms = { monitor: fs.readFileSync(`${__dirname}/../roms/monitor.rom`), klad1: fs.readFileSync(`${__dirname}/../roms/klad1.bin`) };
const PLANS = JSON.parse(fs.readFileSync(`${__dirname}/../src/klad-plans.json`, 'utf8'));
const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];

for (const [n, plan] of Object.entries(PLANS.klad1)) test(`план «Клада» ${n} проходит уровень`, () => {
  const level = +n, b = K.start(roms, 'klad1', { level, speed: 1, sleep: true });
  Bot.replay(b, plan.map(([k, hold, wait]) => ({ key: MOVES[k], hold, wait })));
  const [r, c] = K.hero(b), onExit = b.mem[K.A.MAP + (r * 32 + c) * 2] === K.T.exit;
  assert.ok(K.level(b) === level + 1 || onExit, `уровень ${n} не пройден`);
});
