// SPDX-License-Identifier: AGPL-3.0-or-later
// План v2 - список действий ядра; записи [клавиша, держать, ждать] (их проигрывает «Смотреть») - производное.
// Файл плана в data/plans: прежние поля (game, level, speed, enemies, all, ok, plan) и acts - действия.
'use strict';
const fs = require('fs');
const KEYS = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
const toArr = recs => recs.map(m => [KEYS.indexOf(m.key), m.hold, m.wait]);
const toObj = arr => arr.map(([k, hold, wait]) => ({ key: KEYS[k], hold, wait }));
const ticks = recs => recs.reduce((a, m) => a + m.hold + m.wait, 0);
const isShot = a => a === 'lat' || a === 'rus' || Array.isArray(a) && a[0] === 'fs';

// Записи -> действия: каждую запись (или пару «шаг + огонь в падении») подбираем действием, которое даёт ровно её.
// core должен быть сделан с тем же ожиданием старта, что первая запись. null - не подобрать (план не из этих действий).
function fromRecords(core, recs) {
  const b = core.b; b.load(core.start);
  const acts = [];
  for (let i = 1; i < recs.length;) {
    const m = recs[i], nx = recs[i + 1], s = b.save(), cands = [];
    if (!m.key) cands.push('wait', ['w', m.wait]);
    else {
      if (/left|right|down/.test(m.key) && nx && /lat|rus/.test(nx.key)) for (let r = 0; r < 22; r++) cands.push(['fs', m.key, nx.key, r]);
      cands.push(m.key);
    }
    let found = null;
    for (const c of cands) {
      b.load(s); const out = core.run(c); if (!out) continue;
      const want = recs.slice(i, i + out.length);
      if (out.every((x, j) => want[j] && x.key === want[j].key && x.hold === want[j].hold && x.wait === want[j].wait)) { found = [c, out.length]; break; }
    }
    if (!found) return null;
    acts.push(found[0]); i += found[1];
  }
  return acts;
}
// запись в файл data/plans
function save(file, core, acts, recs, extra = {}) {
  const rec = { game: core.game, level: core.level, speed: 1, enemies: core.walk ? 'walk' : 'sleep', ...(core.all ? { all: true } : {}),
    ok: core.verify(recs), ...extra, acts, plan: toArr(recs) };
  fs.writeFileSync(file, JSON.stringify(rec) + '\n');
  return rec;
}
// Подсказка: план из data/plans (любой режим человечков) -> действия. Такты не переносятся: со ходящими
// человечками цикл игры крутится иначе, и те же такты удержания дают другие шаги; действие «держать, пока
// не сменится клетка» от скорости цикла не зависит. null - план не из действий ядра.
function guideActs(rec) {
  const recs = toObj(rec.plan);
  const core = require('./core.js').make({ game: rec.game, level: rec.level, walk: rec.enemies === 'walk', all: !!rec.all, lead: recs[0].wait });
  return rec.acts || fromRecords(core, recs);
}
// вступление для поиска с подсказкой: тот же режим человечков - как в подсказке (иначе человечки к первому шагу
// окажутся в другом месте), другой режим - null (вступление ядра по умолчанию)
const guideLead = (rec, walk) => (rec.enemies === 'walk') === !!walk ? toObj(rec.plan)[0].wait : null;
// маршрут подсказки для починки: действия и после каждого - клетка героя и что осталось собрать (sig ядра
// режима поиска: all - клады-двойники тоже клады). Проигрывается в режиме человечков самой подсказки
function guideTrack(rec, all) {
  const acts = guideActs(rec), recs = toObj(rec.plan);
  const core = require('./core.js').make({ game: rec.game, level: rec.level, walk: rec.enemies === 'walk', all: !!all, lead: recs[0].wait });
  core.b.load(core.start);
  const track = [];
  for (const a of acts) { core.run(a); const c = core.node(); track.push({ hero: c.hero, sig: c.sig }); }
  return { acts, track };
}
module.exports = { KEYS, toArr, toObj, ticks, isShot, fromRecords, save, guideActs, guideLead, guideTrack };
