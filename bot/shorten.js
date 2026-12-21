// SPDX-License-Identifier: AGPL-3.0-or-later
// Укорачиватель v2: жадно, пачками в параллель. Для окна позиций (с конца плана) все пробы:
// убрать выстрел или ожидание; выстрел заменить ожиданием (выстрел - это ещё и время, от которого зависят
// человечки); выстрел в падении - простым шагом; ожидание укоротить; убрать отрезок до 12 действий.
// Каждая проба - проигрыш с нуля в рабочем (уровень должен пройти); из пачки берём лучшую.
'use strict';
const { make } = require('./core.js'), { pool } = require('./pool.js'), P = require('./plan.js');
const isW = a => Array.isArray(a) && a[0] === 'w';

function tries(cur, i) {
  const out = [], a = cur[i], cut = (k, ins = []) => cur.slice(0, i).concat(ins, cur.slice(i + k));
  if (P.isShot(a) || a === 'wait' || isW(a)) out.push(cut(1));
  if (Array.isArray(a) && a[0] === 'fs') out.push(cut(1, [a[1]]));
  if (a === 'lat' || a === 'rus' || a === 'wait') for (const n of [5, 10, 20, 30, 45, 60, 80]) out.push(cut(1, [['w', n]]));
  if (isW(a)) for (const n of [a[1] >> 1, a[1] - 5, a[1] - 2, a[1] - 1]) if (n > 0) out.push(cut(1, [['w', n]]));
  for (let len = 2; len <= 12 && i + len <= cur.length; len++) out.push(cut(len));
  return out;
}

// params - для ядра; acts - действия; o: nw, win, passes, quiet. Возвращает { acts, recs }
async function shorten(params, acts, o = {}) {
  const core = make(params), say = s => { if (!o.quiet) console.log(s); };
  let cur = acts.slice(), recs = core.exec(cur);
  if (!recs) throw new Error('план не проходит уровень');
  let bestT = P.ticks(recs);
  const pl = pool(params, o.nw || 12), WIN = o.win || 12, t0 = Date.now();
  try {
    for (let pass = 1, changed = true; changed && pass <= (o.passes || 6); pass++) {
      changed = false;
      for (let i = cur.length - 1; i >= 0;) {
        const lo = Math.max(0, i - WIN + 1), batch = [];
        for (let k = i; k >= lo; k--) batch.push(...tries(cur, k));
        const res = await Promise.all(batch.map(a => pl.call({ op: 'exec', acts: a })));
        let bi = -1; res.forEach((t, j) => { if (t !== null && t < bestT && (bi < 0 || t < res[bi])) bi = j; });
        if (bi >= 0) {
          cur = batch[bi]; bestT = res[bi]; changed = true; i = Math.min(i, cur.length - 1);
          say(`  проход ${pass}: действий ${cur.length}, ${(bestT / 100).toFixed(1)} с, выстрелов ${cur.filter(P.isShot).length} [${((Date.now() - t0) / 1000).toFixed(0)} с]`);
        } else i = lo - 1;
      }
    }
  } finally { pl.close(); }
  recs = core.exec(cur);
  return { acts: cur, recs, core };
}
module.exports = { shorten, tries };
