// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка зала в wasm (BK.maze, rust/src/maze.rs) - как её позовёт страница редактора.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const K = require('../src/klad.js'), BKW = require('../src/bk-wasm.js');
const rom = f => fs.readFileSync(`${__dirname}/../roms/${f}`);
const roms = { monitor: rom('monitor.rom'), klad1: rom('klad1.bin') };

test('зал из игры: в формате набора и обратно в игру - тот же зал', () => {
  const b = K.start(roms, 'klad1', { level: 1, speed: 1, fix: false });
  const lv = K.readLevel(b, 7);
  assert.deepEqual([lv.hero, lv.foes, lv.doors], [[20, 2], [[0, 3], [0, 28]], [[1, 15]]]);
  K.addSet({ id: 'one', title: 'один', engine: 'klad1', levels: [lv] });
  const map = x => Array.from({ length: 704 }, (_, i) => x.mem[K.A.MAP + i * 2]);
  assert.deepEqual(map(K.start(roms, 'one', { level: 1, speed: 1 })), map(K.start(roms, 'klad1', { level: 7, speed: 1 })));
});

test('wasm: «Клад» 16 - три недостижимых клада, и быстро', () => {
  const BK = BKW.node(), base = BK.maze.base(roms.monitor, roms.klad1);
  const b = K.start(roms, 'klad1', { level: 1, speed: 1, fix: false });
  const lv = K.readLevel(b, 16);
  const t0 = process.hrtime.bigint();
  const r = BK.maze.check(base, lv);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const bad = r.filter(i => i.code === 'chest-unreachable').flatMap(i => i.cells).sort((a, b) => a - b);
  assert.deepEqual(bad, [14 * 32 + 11, 14 * 32 + 12, 14 * 32 + 13]);
  assert.ok(r.every(i => !i.error));
  const again = []; for (let i = 0; i < 5; i++) { const t = process.hrtime.bigint(); BK.maze.check(base, lv); again.push(Number(process.hrtime.bigint() - t) / 1e6); }
  console.log(`проверка зала в wasm: первая ${ms.toFixed(1)} мс, дальше ${again.map(x => x.toFixed(1)).join(' ')} мс`);
  assert.ok(Math.min(...again) < 50);
  assert.deepEqual(BK.maze.check(base, { map: 'zz' }).map(i => i.code), ['format']);
});
