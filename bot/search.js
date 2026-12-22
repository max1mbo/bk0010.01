// SPDX-License-Identifier: AGPL-3.0-or-later
// Поиск v2 пулом рабочих. Ведущий держит кучу и виденные ключи, рабочие раскрывают узлы (core.expand).
// Порядок BFWS (по умолчанию): первый ключ - новизна w среди узлов с той же оценкой h (1 - новый одиночный
// признак, 2 - новая только пара, 3 - ничего), потом h, потом шаги. Признаки: клетка героя, каждого человечка,
// набор прожжённых кирпичей; пары герой+человечек, человечки, герой+прожжённые. Так поиск сам пробует увести
// человечков в новое место, а не топчется у цели (плато оценки). mode 'astar' - прежнее f = шаги + W*h.
'use strict';
const fs = require('fs');
const { make } = require('./core.js'), { pool } = require('./pool.js'), P = require('./plan.js');
const rc = i => `(${i >> 5},${i & 31})`;

function heap() {
  const H = [];
  return {
    get size() { return H.length; },
    push(x) { H.push(x); let i = H.length - 1; while (i) { const p = i - 1 >> 1; if (H[p].f <= H[i].f) break; [H[p], H[i]] = [H[i], H[p]]; i = p; } },
    pop() { const t = H[0], l = H.pop(); if (H.length) { H[0] = l; let i = 0; for (;;) { const a = 2 * i + 1, c = a + 1; let m = i; if (a < H.length && H[a].f < H[m].f) m = a; if (c < H.length && H[c].f < H[m].f) m = c; if (m === i) break; [H[m], H[i]] = [H[i], H[m]]; i = m; } } return t; },
    trim(n) { H.sort((p, q) => p.f - q.f); H.length = n; },
  };
}

// params - для ядра ({ game, level, walk, all, lead }); o: mode, nw, maxn, sec (лимит времени), openmax, W, log (файл), every,
// best (файл), quiet, guide - действия чужого плана того же уровня (P.guideActs): их исполняем,
// пока герой жив, и все промежуточные состояния кладём в очередь - поиск продолжает от них (трюк из плана со спящими
// человечками, например тоннель к ключу, не приходится открывать заново)
async function search(params, o = {}) {
  const mode = o.mode || 'bfws', W = o.W ?? 1, MAXN = o.maxn || 2e6, OPENMAX = o.openmax || 40000, EVERY = o.every || 20000;
  const LOG = o.log ? fs.openSync(o.log, 'w') : null;
  const say = s => { if (LOG) fs.writeSync(LOG, s + '\n'); if (!o.quiet) console.log(s); };
  const core = make(params), NOV = new Map();
  function novelty(c) {
    let part = NOV.get(c.h); if (!part) NOV.set(c.h, part = { a: new Set(), p: new Set() });
    const at = ['h' + c.hero, 'a' + c.foes[0], 'b' + c.foes[1], 'x' + c.holes];
    const pr = [`ha${c.hero}:${c.foes[0]}`, `hb${c.hero}:${c.foes[1]}`, `ab${c.foes[0]}:${c.foes[1]}`, `hx${c.hero}:${c.holes}`];
    let w = 3; for (const x of pr) if (!part.p.has(x)) { part.p.add(x); w = 2; }
    for (const x of at) if (!part.a.has(x)) { part.a.add(x); w = 1; }
    return w;
  }
  const prio = (g, c) => mode === 'bfws' ? novelty(c) * 1e8 + c.h * 1e4 + g : g + W * c.h;
  const r0 = core.root(), root = { s: r0.s, up: null, act: null, mv: [{ key: null, hold: 0, wait: core.lead }], g: 0, h: r0.h };
  root.f = prio(0, r0);
  const H = heap(), seen = new Set([r0.key]); H.push(root);
  let guided = null;
  if (o.guide) {
    core.b.load(core.start);
    let x = root, k = 0;
    for (const act of o.guide) {
      const left0 = core.all ? core.left() : 0, mv = core.run(act);
      if (!mv) break;
      if (core.passed(core.b)) { if (!(core.all && left0)) guided = { up: x, act, mv }; break; }
      if (core.dead()) break;
      const c = core.node();
      const y = { s: c.s, up: x, act, mv, g: x.g + 1, h: c.h }; y.f = prio(y.g, c); x = y; k++;
      if (!seen.has(c.key)) { seen.add(c.key); H.push(y); }
    }
    say(`подсказка: ${k} из ${o.guide.length} действий до ${guided ? 'выхода' : 'гибели или конца'}, лучший h=${x.h}`);
  }
  const chain = x => { const acts = [], recs = []; for (; x; x = x.up) { if (x.act) acts.unshift(x.act); recs.unshift(...x.mv); } return { acts, recs }; };
  const pl = pool(params, o.nw || 12), t0 = Date.now(), why = { dead: 0, dup: 0 };
  let n = 0, best = root, found = guided;
  const late = () => o.sec && Date.now() - t0 > o.sec * 1000;
  const status = () => `[${((Date.now() - t0) / 1000).toFixed(0)}с] раскрыто ${n}, очередь ${H.size}, состояний ${seen.size}, лучший h=${best.h} g=${best.g}; гибелей ${why.dead}, повторов ${why.dup}`;
  await new Promise(done => {
    const feed = () => {
      while (!found && H.size && n < MAXN && !late() && pl.busy < pl.size) {
        const x = H.pop(), s = x.s; x.s = null; n++;
        if (n % EVERY === 0) say(status());
        pl.call({ op: 'expand', s }).then(out => take(x, out), e => { say('ошибка: ' + e.message); found = { error: e }; done(); });
      }
      if (found || (!pl.busy && (!H.size || n >= MAXN || late()))) done();
    };
    const take = (x, out) => {
      for (const c of out) {
        if (found) break;
        if (c.done) { found = { up: x, act: c.act, mv: c.mv }; break; }
        if (c.dead) { why.dead++; continue; }
        if (c.dup || seen.has(c.key)) { why.dup++; continue; }
        seen.add(c.key);
        const y = { s: c.s, up: x, act: c.act, mv: c.mv, g: x.g + 1, h: c.h }; y.f = prio(y.g, c); H.push(y);
        if (y.h < best.h) {
          best = y; say(`ЛУЧШИЙ h=${y.h} g=${y.g} герой ${rc(c.hero)} человечки ${c.foes.map(rc).join(' ')}${c.left ? ` кладов ${c.left}` : ''}`);
          if (o.best) fs.writeFileSync(o.best, JSON.stringify(P.toArr(chain(y).recs)));
        }
      }
      if (H.size > OPENMAX) H.trim(OPENMAX >> 1);
      feed();
    };
    feed();
  });
  pl.close();
  const sec = ((Date.now() - t0) / 1000).toFixed(0);
  if (!found || found.error) { say(`не нашёл: ${status()}`); return { ok: false, n, best: best.h, sec }; }
  const c = chain(found.up); c.acts.push(found.act); c.recs.push(...found.mv);
  const ok = core.verify(c.recs);
  say(`ПРОЙДЕН: раскрыто ${n}, действий ${c.acts.length}, ${(P.ticks(c.recs) / 100).toFixed(1)} с игры, ${sec} с; повтор с нуля: ${ok}`);
  return { ok, n, sec, acts: c.acts, recs: c.recs, core };
}
module.exports = { search, heap };
