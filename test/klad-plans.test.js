// SPDX-License-Identifier: AGPL-3.0-or-later
// Планы для кнопки «Смотреть» (node plans.js pack): каждый проходит свой уровень с того же старта, такт в такт.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const K = require('../src/klad.js'), Bot = require('../src/klad-bot.js');
const rom = f => fs.readFileSync(`${__dirname}/../roms/${f}`);
const roms = { monitor: rom('monitor.rom'), klad1: rom('klad1.bin'), klad1b: rom('klad1b.bin'), klad2: rom('klad2.bin'), klad3: rom('klad3.bin') };
const PLANS = JSON.parse(fs.readFileSync(`${__dirname}/../src/klad-plans.json`, 'utf8'));
const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];

for (const [set, plans] of Object.entries(PLANS)) for (const [n, plan] of Object.entries(plans)) test(`план ${set} ${n} проходит уровень`, () => {
  const [game, walk] = set.split('-'), level = +n, b = K.start(roms, game, { level, speed: 1, sleep: !walk });
  Bot.replay(b, plan.map(([k, hold, wait]) => ({ key: MOVES[k], hold, wait })));
  const [r, c] = K.hero(b), onExit = b.mem[K.A.MAP + (r * 32 + c) * 2] === K.T.exit;
  assert.ok(K.level(b) === level + 1 || onExit, `${set} ${n} не пройден`);
});
