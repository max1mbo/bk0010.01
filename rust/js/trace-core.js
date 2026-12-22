// SPDX-License-Identifier: AGPL-3.0-or-later
// Запись для сверки Rust-ядра бота с bot/core.js: по маршруту каждого плана data/plans - в каждом состоянии
// core.expand (потомки: действие, записи, оценка, сведения) и node() после действия маршрута.
// node rust/js/trace-core.js <файл.jsonl> [имя-плана ...]
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '../..');
const C = require(`${ROOT}/bot/core.js`), P = require(`${ROOT}/bot/plan.js`);
const PLANS = path.join(ROOT, 'data/plans');
const [out, ...only] = process.argv.slice(2);
const fd = fs.openSync(out, 'w');
const inf = c => ({ hero: c.hero, foes: c.foes, holes: c.holes ? c.holes.split(',').filter(Boolean).map(Number) : [], left: c.left, sig: c.sig, gone: c.gone, h: c.h });
let n = 0;
for (const f of fs.readdirSync(PLANS).filter(f => f.endsWith('.json')).sort()) {
  const name = f.slice(0, -5);
  if (only.length && !only.includes(name)) continue;
  const rec = JSON.parse(fs.readFileSync(path.join(PLANS, f), 'utf8'));
  if (!rec.ok || !rec.plan) continue;
  const recs = P.toObj(rec.plan);
  const params = { game: rec.game, level: rec.level, walk: rec.enemies === 'walk', all: !!rec.all, lead: recs[0].wait };
  const core = C.make(params), acts = rec.acts || P.fromRecords(core, recs);
  if (!acts) { console.log(name, 'не из действий'); continue; }
  const states = [];
  let s = core.root();
  const root = inf(s);
  for (let i = 0; i < acts.length; i++) {
    const kids = core.expand(s.s).map(c => c.done ? { t: 'done', act: c.act, mv: P.toArr(c.mv) } : c.dead ? { t: 'dead' } : c.dup ? { t: 'dup' }
      : { t: 'node', act: c.act, mv: P.toArr(c.mv), ...inf(c) });
    core.b.load(s.s);
    const mv = core.run(acts[i]);
    if (!mv) { states.push({ kids, stop: 'null' }); break; }
    if (core.passed(core.b) || core.dead()) { states.push({ kids, mv: P.toArr(mv), stop: core.dead() ? 'dead' : 'passed' }); break; }
    s = core.node();
    states.push({ kids, mv: P.toArr(mv), next: inf(s) });
  }
  fs.writeSync(fd, JSON.stringify({ name, params, acts, root, states }) + '\n');
  n++;
  console.log(name, acts.length);
}
console.log('планов', n);
