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

test('поиск с подсказкой: продолжает от состояний чужого плана', async () => {
  const rec = read('klad1-walk-10'), acts = P.guideActs(rec), params = { game: 'klad1', level: 10, walk: true, lead: P.guideLead(rec, true) };
  // полная подсказка - уровень пройден, почти без раскрытий
  const full = await search(params, { nw: 2, maxn: 1000, quiet: true, guide: acts });
  assert.ok(full.ok, 'полная подсказка проходит');
  assert.ok(full.n < 50, `раскрыто ${full.n}`);
  // подсказка оборвана на середине - поиск доходит сам; план проходит с нуля и исполняется из действий
  const half = await search(params, { nw: 3, maxn: 50000, quiet: true, guide: acts.slice(0, acts.length >> 1) });
  assert.ok(half.ok, `с половиной подсказки не нашёл: лучший h=${half.best}`);
  assert.deepStrictEqual(P.toArr(half.core.exec(half.acts)), P.toArr(half.recs));
});

test('«все клады»: клад, после которого яма без выхода, хуже жадного (клад-1, 16)', () => {
  // состояние, где застревал поиск: герой (12,9) над колодцем (сюда спрыгнул через прожжённый ряд 8, обратно
  // не подняться); клад (14,10) - в шаге, но падение кончается в яме (18,9)-(18,10) у запертой двери, а ключ (3,8)
  // не взят. Жадная оценка звала в яму: h = 6*40 + 2. Верно - тупик
  const recs = P.toObj(require('./fixtures/klad1-allwalk-16-pit.json'));
  const core = C.make({ game: 'klad1', level: 16, walk: true, all: true, lead: recs[0].wait });
  core.b.load(core.start);
  for (const m of recs.slice(1)) core.run(['rec', m.key, m.hold, m.wait]);
  assert.equal(core.left(), 6);
  const h = core.est();
  // модель не находит выхода ни после одного клада: штраф, но не «тупик» - модель может не знать трюка
  assert.ok(h > 6 * 40 + 2 + 50 && h < 6 * 40 + 500, `оценка ${h}: яма должна быть хуже жадных 242, но не тупиком`);
});

test('клад за кладом: архив подцелей проходит уровень «все клады, ходят», план проходит с нуля', async () => {
  const { stages } = require('../../bot/stages.js');
  const r = await stages({ game: 'klad1', level: 5, walk: true, all: true }, { nw: 3, sec: 120, sub: 5000, quiet: true });
  assert.ok(r.ok, `не прошёл: ${r.why}`);
  assert.ok(r.core.verify(r.recs));
  assert.deepStrictEqual(P.toArr(r.core.exec(r.acts)), P.toArr(r.recs), 'действия дают те же записи');
  assert.ok(r.stages >= 2, `подцелей ${r.stages}`);
});

test('«все клады»: выход за дверью, ключ на карте - клад засчитывается через ключ, не тупик (клад-1, 5)', () => {
  const core = C.make({ game: 'klad1', level: 5, walk: true, all: true });
  const r = core.root();
  assert.ok(r.h < r.left * 40 + 500, `оценка ${r.h} при ${r.left} кладах - принята за тупик`);
});

test('подсказка из плана другого режима переносится действиями, а не тактами (клад-1, 16: спят -> ходят)', () => {
  const rec = read('klad1-sleep-16'), acts = P.guideActs(rec);
  assert.ok(acts && acts.length > 100, 'план переведён в действия');
  const path = (core, steps) => {
    core.b.load(core.start); const p = [];
    for (const a of steps) { if (!core.run(a) || core.dead()) break; const h = require('../../bot/rules.js').heroAt(core.b); if (p[p.length - 1] !== h) p.push(h); }
    return p;
  };
  const sleep = path(C.make({ game: 'klad1', level: 16, lead: P.toObj(rec.plan)[0].wait }), acts);
  const walk = path(C.make({ game: 'klad1', level: 16, walk: true, all: true }), acts);
  assert.deepStrictEqual(walk.slice(0, 12), sleep.slice(0, 12), 'начало пути то же');
});

test('ячейка архива: что осталось + область каждого человечка; старты с разной паузой - разные ячейки', async () => {
  const { stages, cellKey } = require('../../bot/stages.js');
  const at = (r, c) => r * 32 + c, e = foes => ({ sig: '1,2,k', foes });
  assert.notEqual(cellKey(e([at(2, 3), at(18, 28)])), cellKey(e([at(18, 3), at(18, 28)])), 'человечек в другой области - другая ячейка');
  assert.equal(cellKey(e([at(2, 3), at(18, 28)])), cellKey(e([at(3, 4), at(17, 27)])), 'в той же области - та же');
  assert.notEqual(cellKey(e([at(2, 3), -1])), cellKey(e([at(2, 3), at(2, 4)])), 'человечка нет - своя метка');
  // клад-1, 3: пока герой стоит, человечки идут к нему (на 10-м стоят - их держит положение героя)
  const r = await stages({ game: 'klad1', level: 3, walk: true }, { nw: 2, sec: 1, sub: 1, starts: [0, 100, 200, 300], quiet: true });
  assert.ok(r.cells >= 2, `ячеек со стартов ${r.cells}`);
});

test('«все клады»: путь к ключу модель не находит - это не тупик со старта (клад-1, 14)', () => {
  const core = C.make({ game: 'klad1', level: 14, walk: true, all: true });
  const r = core.root();
  assert.ok(r.h < r.left * 40 + 500, `оценка ${r.h} при ${r.left} кладах - старт принят за тупик`);
});

test('гибель видна и после жизни за клад: жизней меньше, чем до действия, а не чем на старте (клад-1, 16)', () => {
  const R = require('../../bot/rules.js'), K = require('../../src/klad.js');
  const recs = P.toObj(require('./fixtures/klad1-allwalk-16-pit.json'));
  const core = C.make({ game: 'klad1', level: 16, walk: true, all: true, lead: recs[0].wait });
  core.b.load(core.start);
  for (const m of recs.slice(1)) core.run(['rec', m.key, m.hold, m.wait]);
  assert.ok(K.lives(core.b) > core.lives0, `жизней ${K.lives(core.b)} - за клады дали больше стартовых ${core.lives0}`);
  // человечек 1 - в клетку героя: следующий такт его ловит
  const cell = R.w(core.b, R.OBJ.hero.cell);
  core.b.mem[R.OBJ.e1.cell] = cell & 255; core.b.mem[R.OBJ.e1.cell + 1] = cell >> 8;
  core.run(['w', 200]);
  assert.ok(core.dead(), `не видна гибель: жизней ${K.lives(core.b)}, стартовых ${core.lives0}`);
});

test('гибель видна, когда жизнь за клад начислена в том же действии (клад-1, 14: падение в яму)', () => {
  const recs = P.toObj(require('./fixtures/klad1-allwalk-14-drown.json'));
  const core = C.make({ game: 'klad1', level: 14, walk: true, all: true, lead: recs[0].wait });
  core.b.load(core.start);
  for (const m of recs.slice(1)) core.run(['rec', m.key, m.hold, m.wait]);
  assert.ok(!core.dead(), 'до шага вправо герой жив');
  core.run('right');
  assert.ok(core.dead(), 'шаг вправо - падение и гибель, а ядро её не видит');
});

test('подсказка с починкой: где чужой план губит героя, короткий поиск возвращает на его маршрут (клад-1, 14)', async () => {
  const { stages } = require('../../bot/stages.js');
  const rec = read('klad1-all-14');
  const g = P.guideTrack(rec, true);
  assert.equal(g.acts.length, g.track.length, 'маршрут: клетка героя и что осталось - после каждого действия');
  // буквально подсказка гибнет на 12-м действии (человечек на лестнице (14,8))
  const r = await stages({ game: 'klad1', level: 14, walk: true, all: true }, { nw: 4, sec: 90, quiet: true, guide: g, sub: 1 });
  assert.ok(r.guideAt > 30, `по маршруту подсказки дошли до действия ${r.guideAt} из ${g.acts.length}`);
});

test('человечек утонул - стоит в точке появления: узел помечает его «убранным» (клад-1, 14)', () => {
  const R = require('../../bot/rules.js');
  const core = C.make({ game: 'klad1', level: 14, walk: true, all: true });
  core.b.load(core.start);
  core.run(['w', 100]);
  assert.equal(core.node().gone, 0, 'на старте никто не убран');
  const water = 17 * 32 + 6, a = require('../../src/klad.js').A.MAP + 2 * water;     // над водой: падает и тонет
  core.b.mem[R.OBJ.e1.cell] = a & 255; core.b.mem[R.OBJ.e1.cell + 1] = a >> 8;
  core.run(['w', 100]);
  assert.equal(core.node().gone & 1, 1, `человечек 1 в ${R.foes(core.b)[0].at}, точка появления ${R.spawn(core.b)[0]}`);
});

test('клад за кладом вне «все клады»: оценка другого масштаба - тупиков нет, отрезок раскрывает много узлов (клад-1Б, 4)', async () => {
  const { stages } = require('../../bot/stages.js');
  const r = await stages({ game: 'klad1b', level: 4 }, { nw: 2, sec: 4, sub: 300, starts: [], quiet: true });
  assert.ok(r.ok || r.n > r.stages * 10, `раскрыто ${r.n} за ${r.stages} отрезков - потомки отброшены как тупик`);
});
