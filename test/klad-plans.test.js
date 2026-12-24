// SPDX-License-Identifier: AGPL-3.0-or-later
// Планы для кнопки «Смотреть» (node plans.js pack): каждый проходит свой уровень с того же старта, такт в такт.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const K = require('../src/klad.js'), BK = require('../src/bk.js');
const rom = f => fs.readFileSync(`${__dirname}/../roms/${f}`);
const roms = { monitor: rom('monitor.rom'), klad1: rom('klad1.bin'), klad1b: rom('klad1b.bin'), klad2: rom('klad2.bin'), klad3: rom('klad3.bin') };
const PLANS = JSON.parse(fs.readFileSync(`${__dirname}/../src/klad-plans.json`, 'utf8'));
// предзагруженные наборы (data/mazes) - игры на движке klad1
for (const f of fs.readdirSync(`${__dirname}/../data/mazes`).filter(f => f.endsWith('.json'))) K.addSet(JSON.parse(fs.readFileSync(`${__dirname}/../data/mazes/${f}`, 'utf8')));
const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
// повтор плана, как в «Смотреть»: клавиша держится hold тактов, потом wait тактов без неё
function replay(b, plan) {
  for (const m of plan) {
    if (m.key) { b.key(BK.KEY[m.key]); b.keyDown = true; }
    for (let i = 0; i < m.hold; i++) b.run(30000);
    b.keyDown = false;
    for (let i = 0; i < m.wait; i++) b.run(30000);
  }
}

for (const [set, plans] of Object.entries(PLANS)) for (const [n, plan] of Object.entries(plans)) test(`план ${set} ${n} проходит уровень`, () => {
  const [game, mod] = set.split('-'), level = +n, all = mod === 'all' || mod === 'allwalk';
  // как в «Смотреть»: щелчок клавиш заглушён (MOV -> CMP в мониторе), план от этого не сдвигается
  const b = K.start(roms, game, { level, speed: 1, sleep: mod !== 'walk' && mod !== 'allwalk', all }); K.quietKeys(b);
  const moves = plan.map(([k, hold, wait]) => ({ key: MOVES[k], hold, wait }));
  // «все клады»: ход за ходом, сколько кладов было на карте, когда уровень кончился
  let left = -1;
  // предмет 5 нарисован точно как клад - для «всех кладов» он тоже клад
  const chests = () => K.find(b, K.T.chest).length + K.find(b, K.T.life).length;
  if (all) for (const m of moves) { const was = chests(); replay(b, [m]); if (K.level(b) > level) { left = was; break; } left = chests(); }
  else replay(b, moves);
  const [r, c] = K.hero(b), onExit = b.mem[K.A.MAP + (r * 32 + c) * 2] === K.T.exit;
  assert.ok(K.level(b) === level + 1 || onExit, `${set} ${n} не пройден`);
  if (all) assert.strictEqual(left, 0, `${set} ${n}: вышел, оставив клады`);
});
