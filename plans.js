// SPDX-License-Identifier: AGPL-3.0-or-later
// node plans.js [от] [до] - бот проходит уровни «Клада» (скорость 1, человечки спят) и дописывает планы
// в src/klad-plans.json: { "klad1": { "3": [[ход, держать, ждать], ...] } }. Ход: 0 - ничего, дальше по MOVES.
// Кнопка «Смотреть» проигрывает их на странице такт в такт.
'use strict';
const fs = require('fs');
const K = require('./src/klad.js'), Bot = require('./src/klad-bot.js');
const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
const FILE = process.env.PLANS || `${__dirname}/src/klad-plans.json`, game = 'klad1';
const roms = { monitor: fs.readFileSync(`${__dirname}/roms/monitor.rom`), [game]: fs.readFileSync(`${__dirname}/roms/${game}.bin`) };
const [from, to] = [+(process.argv[2] || 1), +(process.argv[3] || K.GAMES[game].levels)];
for (let n = from; n <= to; n++) {
  const t = Date.now(), r = Bot.solve(K.start(roms, game, { level: n, speed: 1, sleep: true }), { game, speed: 1, maxNodes: 15000 });
  if (!r.ok) { console.log(`${game} ${n}: не прошёл (${r.nodes} узлов)`); continue; }
  const all = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};
  (all[game] ||= {})[n] = r.plan.map(m => [MOVES.indexOf(m.key), m.hold, m.wait]);
  fs.writeFileSync(FILE, JSON.stringify(all) + '\n');
  console.log(`${game} ${n}: ${r.plan.length} ходов, ${r.nodes} узлов, ${((Date.now() - t) / 1000).toFixed(0)} с`);
}
