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
module.exports = { KEYS, toArr, toObj, ticks, isShot, fromRecords, save };
