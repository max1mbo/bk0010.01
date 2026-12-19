// SPDX-License-Identifier: AGPL-3.0-or-later
// Планы бота для кнопки «Смотреть». Скорость 1.
//   node plans.js solve игра [от] [до] [walk] - бот ищет прохождения и пишет data/plans/<игра>-<sleep|walk>-NN.json:
//       найден - план, проверенный повтором с того же старта; нет - путь к лучшему состоянию (best).
//       Уже пройденные уровни пропускает: план повторяется такт в такт, искать заново незачем.
//   node plans.js pack - собирает проверенные планы в src/klad-plans.json, его встраивает build.js.
// План - [[ход, держать, ждать], ...]; ход: 0 - ничего, дальше по MOVES; держать и ждать - в тактах по 30000.
'use strict';
const fs = require('fs');
const K = require('./src/klad.js'), Bot = require('./src/klad-bot.js');
const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
const DIR = `${__dirname}/data/plans`, OUT = `${__dirname}/src/klad-plans.json`, speed = 1;
const encode = p => p.map(m => [MOVES.indexOf(m.key), m.hold, m.wait]);
const file = (game, enemies, n) => `${DIR}/${game}-${enemies}-${String(n).padStart(2, '0')}.json`;
const roms = game => ({ monitor: fs.readFileSync(`${__dirname}/roms/monitor.rom`), [K.GAMES[game].rom]: fs.readFileSync(`${__dirname}/roms/${K.GAMES[game].rom}.bin`) });

// Прошёл ли план уровень: номер вырос, или герой на выходе (после последнего уровня номер не растёт).
function passes(r, game, n, sleep, plan) {
  const b = K.start(r, game, { level: n, speed, sleep });
  Bot.replay(b, plan);
  const [row, col] = K.hero(b);
  return K.level(b) > n || b.mem[K.A.MAP + 2 * (row * 32 + col)] === K.T.exit;
}

function solve(game, from, to, enemies) {
  const r = roms(game), sleep = enemies === 'sleep';
  fs.mkdirSync(DIR, { recursive: true });
  for (let n = from; n <= to; n++) {
    const f = file(game, enemies, n);
    if (fs.existsSync(f) && JSON.parse(fs.readFileSync(f, 'utf8')).ok) { console.log(`${game} ${enemies} ${n}: уже есть`); continue; }
    const t = Date.now(); let best = null;
    const res = Bot.solve(K.start(r, game, { level: n, speed, sleep }), { game, speed, maxNodes: +process.env.MAX || 15000,
      trace: nd => { if (!best || nd.h < best.h) best = { h: nd.h, plan: nd.plan }; } });
    const ok = res.ok && passes(r, game, n, sleep, res.plan);
    const rec = { game, level: n, speed, enemies, ok, nodes: res.nodes, ms: Date.now() - t,
      plan: res.ok ? encode(res.plan) : null, best: res.ok ? null : best && { h: best.h, plan: encode(best.plan) } };
    // пока искали, план мог найтись другим путём (например, починкой) - не затирать
    if (ok || !(fs.existsSync(f) && JSON.parse(fs.readFileSync(f, 'utf8')).ok)) fs.writeFileSync(f, JSON.stringify(rec) + '\n');
    console.log(`${game} ${enemies} ${n}: ${ok ? 'пройден' : res.ok ? 'ПОВТОР НЕ ДОШЁЛ' : 'нет'}, ходов ${res.plan?.length ?? '-'}, узлов ${res.nodes}, ${(rec.ms / 1000).toFixed(0)} с`);
  }
}

// { "klad1": { "3": план }, "klad1-walk": {...}, ... }
function pack() {
  const out = {};
  for (const f of fs.readdirSync(DIR).filter(f => f.endsWith('.json')).sort()) {
    const rec = JSON.parse(fs.readFileSync(`${DIR}/${f}`, 'utf8'));
    if (rec.ok && rec.speed === speed) (out[rec.game + (rec.enemies === 'walk' ? '-walk' : '')] ||= {})[rec.level] = rec.plan;
  }
  fs.writeFileSync(OUT, JSON.stringify(out) + '\n');
  for (const [k, v] of Object.entries(out)) console.log(k, Object.keys(v).length, 'уровней');
}

const [cmd, game, from, to, walk] = process.argv.slice(2);
if (cmd === 'solve' && K.GAMES[game]) solve(game, +from || 1, +to || K.GAMES[game].levels, walk === 'walk' ? 'walk' : 'sleep');
else if (cmd === 'pack') pack();
else console.log('node plans.js solve игра [от] [до] [walk] | node plans.js pack');
