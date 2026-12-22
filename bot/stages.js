// SPDX-License-Identifier: AGPL-3.0-or-later
// «Клад за кладом»: подцели с архивом и откатом. Длинный уровень (300-500 действий) режется на отрезки
// «собрать ещё один клад» (или ключ); каждый отрезок - короткий BFWS с новизной с нуля, как SIW (Lipovetzky,
// Geffner 2012: serialized IW - цель за целью). Достигнутые подцели ложатся в архив по ячейкам - что осталось
// собрать (core sig), - и следующий отрезок начинается с выбранного из архива состояния, как в Go-Explore
// (Ecoffet и др. 2019/2021: помнить достигнутое, вернуться, исследовать оттуда). Выбор: меньше кладов осталось,
// реже уже выбирали - так делается откат: из ячейки, откуда подцель не находится, поиск уходит к другим.
// Состояние, откуда не выбраться (оценка «тупик»: ни один клад не ведёт к выходу), в архив не попадает.
// Подсказка (чужой план того же уровня) сразу даёт архиву свои состояния - трюк из неё не ищем заново. С маршрутом
// (P.guideTrack) она чинится: где её действие губит героя, короткий поиск возвращает героя на маршрут дальше по ходу
// (та же клетка, то же собрано), и подсказка идёт оттуда - plan repair: порядок и трюки берём из чужого плана,
// человечков обходим сами.
'use strict';
const fs = require('fs');
const { make } = require('./core.js'), { pool } = require('./pool.js'), { heap } = require('./search.js'), P = require('./plan.js');
const rc = i => `(${i >> 5},${i & 31})`;
// Ячейка архива: что осталось собрать + грубая область каждого человечка (ряды по 8, столбцы по 8: 3 x 4 области).
// Куда убежали человечки, решает будущее не меньше собранного: «увёл налево» и «увёл направо» - разные ячейки.
const area = i => i < 0 ? 'x' : `${i >> 8}${(i & 31) >> 3}`;
const cellKey = e => `${e.sig}|${e.foes.map(area).join('')}`;

// params - для ядра; o: nw, sec (весь лимит), sub (раскрытий на отрезок), hits (сколько подцелей собрать
// за отрезок), guide (действия, P.guideActs, или маршрут { acts, track }, P.guideTrack; repair - раскрытий на
// починку),  starts (паузы на старте в тактах: человечки просыпаются по счётчику,
// и куда побегут - зависит от того, где в этот момент герой), log, quiet
async function stages(params, o = {}) {
  const SUB = o.sub || 30000, HITS = o.hits || 4, LOG = o.log ? fs.openSync(o.log, 'w') : null;
  const say = s => { if (LOG) fs.writeSync(LOG, s + '\n'); if (!o.quiet) console.log(s); };
  const core = make(params), t0 = Date.now(), late = () => o.sec && Date.now() - t0 > o.sec * 1000;
  const TRAP = 500;                                  // оценка тупика: 40 за клад + TRAP
  // тупик - только на шкале оценки «все клады» (40 за клад + путь; 500 - не выйти); в других наборах оценка другая,
  // и 500 там значит «модель не видит пути», а не тупик (клад-1Б 4: h=500 на старте)
  const trap = c => core.all && c.h >= c.left * 40 + TRAP;

  // архив: ячейка (что осталось) -> до 3 состояний с разными клетками героя, короче путь - лучше
  const archive = new Map();
  let minLeft = Infinity;
  let total = 0;
  function add(e) {
    const k = cellKey(e);
    let cell = archive.get(k);
    if (!cell) {
      archive.set(k, cell = { left: e.left, picks: 0, list: [] });
      if (e.left < minLeft) { minLeft = e.left; say(`ячейка: осталось ${e.left}, путь ${e.recs.length} записей, герой ${rc(e.hero)}, человечки ${e.foes.map(rc).join(' ')}, ячеек ${archive.size} [${((Date.now() - t0) / 1000).toFixed(0)}с]`); }
    }
    const same = cell.list.findIndex(x => x.hero === e.hero);
    if (same >= 0) { if (cell.list[same].g <= e.g) return; cell.list.splice(same, 1); }
    cell.list.push(e); cell.list.sort((p, q) => p.g - q.g); cell.list.length = Math.min(cell.list.length, 3);
    total++;
  }
  const r0 = core.root();
  const lead = { key: null, hold: 0, wait: core.lead };
  add({ s: r0.s, acts: [], recs: [lead], g: 0, left: r0.left, sig: r0.sig, hero: r0.hero, foes: r0.foes, gone: r0.gone, h: r0.h });
  // старты с паузой: к моменту, когда человечки двинутся, герой ещё на месте, а они уже в другом
  for (const d of o.starts || [25, 50, 75, 100, 150, 200, 250, 300]) {
    if (!d) continue;
    core.b.load(core.start); const act = ['w', d], mv = core.run(act);
    if (core.dead()) continue;
    const c = core.node();
    add({ s: c.s, acts: [act], recs: [lead, ...mv], g: 1, left: c.left, sig: c.sig, hero: c.hero, foes: c.foes, gone: c.gone, h: c.h });
  }
  const pl = o.pool || pool(params, o.nw || 12);
  let ep = 0, nTotal = 0, nStages = 0, guideAt = 0, repairs = 0;
  let done = null;
  if (o.guide && !o.guide.track) {
    core.b.load(core.start);
    const acts = [], recs = [{ key: null, hold: 0, wait: core.lead }];
    for (const act of o.guide) {
      const left0 = core.all ? core.left() : 0, mv = core.run(act);
      if (!mv) break;
      acts.push(act); recs.push(...mv);
      if (core.passed(core.b)) { if (!(core.all && left0)) done = { acts: acts.slice(), recs: recs.slice() }; break; }
      if (core.dead()) break;
      const c = core.node();
      if (!trap(c)) add({ s: c.s, acts: acts.slice(), recs: recs.slice(), g: acts.length, left: c.left, sig: c.sig, hero: c.hero, foes: c.foes, gone: c.gone, h: c.h });
    }
    say(`подсказка: ${acts.length} из ${o.guide.length} действий, ячеек ${archive.size}`);
  }
  // отрезок: BFWS из e до «осталось меньше, чем в e» (или пройден)
  async function sub(e, goal = null, budget = SUB) {
    ep++;
    const NOV = new Map(), seen = new Set(), H = heap(), hits = [];
    const novelty = c => {
      let part = NOV.get(c.h); if (!part) NOV.set(c.h, part = { a: new Set(), p: new Set() });
      const at = ['h' + c.hero, 'a' + c.foes[0], 'b' + c.foes[1], 'x' + c.holes];
      const pr = [`ha${c.hero}:${c.foes[0]}`, `hb${c.hero}:${c.foes[1]}`, `ab${c.foes[0]}:${c.foes[1]}`, `hx${c.hero}:${c.holes}`];
      let w = 3; for (const x of pr) if (!part.p.has(x)) { part.p.add(x); w = 2; }
      for (const x of at) if (!part.a.has(x)) { part.a.add(x); w = 1; }
      return w;
    };
    const root = { s: e.s, up: null, act: null, mv: [], g: 0, f: 0 };
    H.push(root);
    const chain = x => { const acts = [], recs = []; for (; x; x = x.up) { if (x.act) acts.unshift(x.act); recs.unshift(...x.mv); } return { acts: e.acts.concat(acts), recs: e.recs.concat(recs) }; };
    let n = 0, fin = null, freed = null;
    await new Promise(res => {
      const feed = () => {
        const enough = () => hits.length >= (goal ? 1 : HITS);
        while (!fin && !enough() && H.size && n < budget && !late() && pl.busy < pl.size) {
          const x = H.pop(), s = x.s; x.s = null; n++;
          pl.call({ op: 'expand', s, ep }).then(out => take(x, out), err => { fin = { error: err }; res(); });
        }
        if (!pl.busy && (fin || enough() || !H.size || n >= budget || late())) res();
      };
      const take = (x, out) => {
        for (const c of out) {
          if (fin) break;
          if (c.done) { fin = { up: x, act: c.act, mv: c.mv }; break; }
          if (c.dead || c.dup || seen.has(c.key)) continue;
          seen.add(c.key);
          const y = { s: c.s, up: x, act: c.act, mv: c.mv, g: x.g + 1 };
          if (goal) {                               // починка: вернуться на маршрут подсказки
            if (trap(c)) continue;
            if (!freed && c.gone & ~e.gone) { const ch = chain(y); freed = { s: c.s, ...ch, g: ch.acts.length, left: c.left, sig: c.sig, hero: c.hero, foes: c.foes, gone: c.gone, h: c.h }; }
            const j = goal(c);
            if (j >= 0 && (!hits.length || j > hits[0].j)) { const ch = chain(y); hits[0] = { s: c.s, ...ch, g: ch.acts.length, left: c.left, sig: c.sig, hero: c.hero, foes: c.foes, gone: c.gone, h: c.h, j }; }
            y.f = novelty(c) * 1e8 + c.h * 1e4 + y.g; H.push(y);
            continue;
          }
          if (c.left < e.left) {                    // подцель: клад (или ключ) взят
            if (!trap(c)) { const ch = chain(y); hits.push({ s: c.s, ...ch, g: ch.acts.length, left: c.left, sig: c.sig, hero: c.hero, foes: c.foes, gone: c.gone, h: c.h }); }
            continue;
          }
          if (c.sig !== e.sig && !trap(c)) {        // ключ взят: тоже подцель (кладов столько же)
            const ch = chain(y); hits.push({ s: c.s, ...ch, g: ch.acts.length, left: c.left, sig: c.sig, hero: c.hero, foes: c.foes, gone: c.gone, h: c.h });
            continue;
          }
          if (trap(c)) continue;
          if (c.gone & ~e.gone) {                   // человечек утонул: проход свободен - тоже подцель
            const ch = chain(y); hits.push({ s: c.s, ...ch, g: ch.acts.length, left: c.left, sig: c.sig, hero: c.hero, foes: c.foes, gone: c.gone, h: c.h });
            continue;
          }
          y.f = novelty(c) * 1e8 + c.h * 1e4 + y.g; H.push(y);
        }
        feed();
      };
      feed();
    });
    nTotal += n;
    if (fin && fin.error) throw fin.error;
    if (fin) { const ch = chain(fin.up); ch.acts.push(fin.act); ch.recs.push(...fin.mv); return { done: ch, n }; }
    return { hits, n, freed };
  }

  try {
    if (o.guide && o.guide.track) {
      const G = o.guide, REPAIR = o.repair || 20000, WIN = 80;
      let e = archive.get(cellKey(r0)).list[0];
      const hist = [e];                     // состояние перед действием i подсказки (после починки - с неё)
      for (let i = 0; i < G.acts.length && !done && !late();) {
        core.b.load(e.s);
        const act = G.acts[i], left0 = core.all ? core.left() : 0, mv = core.run(act);
        let c = null;
        if (mv && !core.dead()) {
          if (core.passed(core.b)) { if (!(core.all && left0)) { done = { acts: e.acts.concat([act]), recs: e.recs.concat(mv) }; guideAt = i + 1; break; } }
          else { c = core.node(); if (trap(c)) c = null; }
        }
        if (c) {
          e = { s: c.s, acts: e.acts.concat([act]), recs: e.recs.concat(mv), g: e.g + 1, left: c.left, sig: c.sig, hero: c.hero, foes: c.foes, gone: c.gone, h: c.h };
          add(e); guideAt = ++i; hist[i] = e; continue;
        }
        // действие подсказки губит (или не выходит): ищем клетку маршрута дальше по ходу, с тем же собранным
        const at = new Map();
        for (let j = i; j < Math.min(G.acts.length, i + WIN); j++) at.set(G.track[j].hero + '|' + G.track[j].sig, j);
        // чинить с места гибели бывает поздно (человечек уже рядом): тогда с нескольких шагов назад
        let r = null, back = 0;
        for (back of [0, 4, 12, 30]) {
          const from = hist[Math.max(0, i - back)];
          if (!from) continue;
          const goal = x => at.get(x.hero + '|' + x.sig) ?? -1;
          r = await sub(from, goal, REPAIR);
          nStages++;
          // маршрут перекрыт человечком: утопили его - чиним дальше уже без него
          for (let k = 0; k < 2 && !r.done && !r.hits.length && r.freed && !late(); k++) {
            say(`починка: человечек убран, герой ${rc(r.freed.hero)}`); add(r.freed);
            r = await sub(r.freed, goal, REPAIR); nStages++;
          }
          if (r.done || r.hits.length || late()) break;
        }
        if (r.done) { done = r.done; break; }
        if (!r.hits.length) { say(`починка не нашла маршрута после действия ${i} (герой ${rc(e.hero)}), раскрыто ${r.n}`); break; }
        const i0 = i; repairs++; e = r.hits[0]; add(e); i = e.j + 1; guideAt = i; hist[i] = e;
        say(`починка ${repairs}: с действия ${i0} (откат ${back}) на ${i}, раскрыто ${r.n}, герой ${rc(e.hero)} [${((Date.now() - t0) / 1000).toFixed(0)}с]`);
      }
      say(`подсказка с починкой: до действия ${guideAt} из ${G.acts.length}, починок ${repairs}, ячеек ${archive.size}`);
    }
    while (!done && !late()) {
      // выбор ячейки: меньше осталось, реже выбирали; в ячейке - самое короткое из ещё не исчерпанных
      let best = null;
      for (const cell of archive.values()) {
        const score = cell.left + 4 * cell.picks;
        if (!best || score < best.score) best = { cell, score };
      }
      if (!best) break;
      const cell = best.cell, e = cell.list[cell.picks % cell.list.length];
      cell.picks++;
      const r = await sub(e);
      nStages++;
      if (r.done) { done = r.done; break; }
      for (const h of r.hits) add(h);
      say(`отрезок ${nStages}: из «осталось ${e.left}» (выбрана ${cell.picks} раз) раскрыто ${r.n}, подцелей ${r.hits.length}${r.hits.length ? ', лучшая: осталось ' + Math.min(...r.hits.map(h => h.left)) : ''}`);
    }
  } finally { if (!o.pool) pl.close(); }
  const sec = ((Date.now() - t0) / 1000).toFixed(0);
  if (!done) {
    const left = Math.min(...[...archive.values()].map(c => c.left));
    say(`не нашёл: [${sec}с] отрезков ${nStages}, раскрыто ${nTotal}, ячеек ${archive.size}, меньше всего осталось ${left}`);
    return { ok: false, n: nTotal, best: left, sec, why: `осталось ${left}`, stages: nStages, cells: archive.size, guideAt, repairs };
  }
  const ok = core.verify(done.recs);
  say(`ПРОЙДЕН: отрезков ${nStages}, раскрыто ${nTotal}, действий ${done.acts.length}, ${(P.ticks(done.recs) / 100).toFixed(1)} с игры, ${sec} с; повтор с нуля: ${ok}`);
  return { ok, n: nTotal, sec, acts: done.acts, recs: done.recs, core, stages: nStages, cells: archive.size, guideAt, repairs };
}
module.exports = { stages, cellKey };
