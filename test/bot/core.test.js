// SPDX-License-Identifier: AGPL-3.0-or-later
// Ядро, план, поиск и укорачиватель v2.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const C = require('../../bot/core.js'), P = require('../../bot/plan.js');
const { search } = require('../../bot/search.js'), { shorten } = require('../../bot/shorten.js');
const DIR = `${__dirname}/../../data/plans`;
const read = f => JSON.parse(fs.readFileSync(`${DIR}/${f}.json`, 'utf8'));
const coreFor = (rec, lead) => C.make({ game: rec.game, level: rec.level, walk: rec.enemies === 'walk', all: !!rec.all, lead });

test('план из записей в действия и обратно - такт в такт, во всех наборах', () => {
  for (const f of ['klad1-sleep-03', 'klad1-walk-17', 'klad1-all-05', 'klad1-allwalk-05', 'klad1b-sleep-02', 'klad2-sleep-01', 'klad3-sleep-07']) {
    const rec = read(f), recs = P.toObj(rec.plan), core = coreFor(rec, recs[0].wait);
    const acts = P.fromRecords(core, recs);
    assert.ok(acts, `${f}: действия не подобрать`);
    assert.deepStrictEqual(P.toArr(core.exec(acts)), rec.plan, `${f}: записи разошлись`);
    assert.ok(core.verify(recs), `${f}: не проходит`);
  }
});

test('пройден: на последнем уровне - стоит на выходе; оборванный план - нет', () => {
  const rec = read('klad1-walk-20'), recs = P.toObj(rec.plan), core = coreFor(rec, recs[0].wait);
  assert.ok(core.verify(recs), 'план 20-го проходит');
  assert.ok(!core.verify(recs.slice(0, -15)), 'без конца - не проходит');
  core.b.load(core.start); assert.ok(!core.passed(core.b), 'на старте - не пройден');
});

test('«все клады»: выйти, оставив клад, - не пройден', () => {
  const rec = read('klad1-walk-02'), recs = P.toObj(rec.plan);
  const walk = coreFor(rec, recs[0].wait), all = C.make({ game: 'klad1', level: 2, walk: true, all: true, lead: recs[0].wait });
  assert.ok(walk.verify(recs), 'до выхода - проходит');
  assert.ok(all.left() > 0 && !all.verify(recs), 'с кладами на карте - не «все клады»');
});

test('поиск BFWS пулом находит уровень, план проходит с нуля', async () => {
  const r = await search({ game: 'klad1', level: 2, walk: true }, { nw: 3, maxn: 50000, quiet: true });
  assert.ok(r.ok, `не нашёл: лучший h=${r.best}`);
  assert.ok(r.core.verify(r.recs));
  assert.deepStrictEqual(P.toArr(r.core.exec(r.acts)), P.toArr(r.recs), 'действия дают те же записи');
});

test('укорачиватель убирает вставленное ожидание', async () => {
  const rec = read('klad1-sleep-03'), recs = P.toObj(rec.plan), params = { game: 'klad1', level: 3, lead: recs[0].wait };
  const core = C.make(params), acts = P.fromRecords(core, recs);
  const bad = acts.slice(0, 5).concat([['w', 40]], acts.slice(5));
  const t0 = P.ticks(core.exec(acts)), tb = P.ticks(core.exec(bad));
  assert.ok(tb > t0, 'вставка удлинила план');
  const r = await shorten(params, bad, { nw: 3, passes: 1, quiet: true });
  assert.ok(r.core.verify(r.recs), 'укороченный проходит');
  assert.ok(P.ticks(r.recs) <= t0, `не длиннее исходного: ${P.ticks(r.recs)} > ${t0}`);
});
