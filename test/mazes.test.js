// SPDX-License-Identifier: AGPL-3.0-or-later
// Тест на входе для предзагруженных наборов (docs/editor.md, раздел 5): каждый зал каждого набора в data/mazes
// без ошибок по правилам и с планом бота, который проходит его с нуля (сам повтор - в klad-plans.test.js).
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const K = require('../src/klad.js'), BKW = require('../src/bk-wasm.js');
const D = `${__dirname}/../data/mazes`, rom = f => fs.readFileSync(`${__dirname}/../roms/${f}`);
const PLANS = JSON.parse(fs.readFileSync(`${__dirname}/../src/klad-plans.json`, 'utf8'));
const files = fs.readdirSync(D).filter(f => f.endsWith('.json')).sort();
let base = null;
for (const f of files) test(`набор ${f}: залы без ошибок, у каждого есть план`, () => {
  const set = JSON.parse(fs.readFileSync(`${D}/${f}`, 'utf8'));
  assert.equal(f, `${set.id}.json`, 'имя файла - id набора');
  K.addSet(set);
  if (!base) { const BK = BKW.node(); base = { BK, h: BK.maze.base(rom('monitor.rom'), rom('klad1.bin')) }; }
  set.levels.forEach((lv, i) => {
    const errs = base.BK.maze.check(base.h, lv).filter(x => x.error);
    assert.deepEqual(errs.map(x => x.text), [], `зал ${i + 1}`);
    assert.ok(PLANS[set.id]?.[i + 1], `зал ${i + 1}: нет плана - rust/target/release/kladbot solve ${set.id} ${i + 1} --save, потом node plans.js pack`);
  });
});
