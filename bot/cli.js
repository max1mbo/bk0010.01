#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Бот v2 для «Клада». Набор - игра и вариант: klad1 (человечки спят), klad1-walk (ходят), klad1-all (все клады),
// klad1-allwalk (все клады, человечки ходят); так же klad1b, klad2, klad3.
//   node bot/cli.js solve набор уровень [--nw 12] [--max 2000000] [--sec 1800] [--mode bfws|astar] [--guide auto|файл] [--shorten] [--save]
//       --guide: продолжать от состояний готового плана этого уровня (auto - лучший из data/plans другого варианта)
//       --stages [--sub 30000]: клад за кладом - отрезки до следующего клада, архив подцелей с откатом (bot/stages.js)
//       ищет; журнал и лучший план - в runs/v2-<набор>-<NN>.{log,best.json}, найденный - runs/v2-<набор>-<NN>.json
//   node bot/cli.js shorten файл.json [--nw 12] [--save]   - укоротить план (из runs/ или data/plans)
//   node bot/cli.js save файл.json                         - в data/plans, если проходит и короче того, что там есть
//   node bot/cli.js convert [набор]                        - дописать действия (acts) в планы data/plans
'use strict';
const fs = require('fs'), path = require('path');
const K = require('../src/klad.js'), C = require('./core.js'), P = require('./plan.js');
const { search } = require('./search.js'), { shorten } = require('./shorten.js'), { stages } = require('./stages.js');
const ROOT = path.join(__dirname, '..'), RUNS = path.join(ROOT, 'runs'), PLANS = path.join(ROOT, 'data', 'plans');

const parseSet = set => { const [game, mod = 'sleep'] = set.split('-'); if (!K.GAMES[game] || !['sleep', 'walk', 'all', 'allwalk'].includes(mod)) throw new Error('набор ' + set); return { game, walk: mod === 'walk' || mod === 'allwalk', all: mod === 'all' || mod === 'allwalk', mod }; };
const setOf = rec => `${rec.game}-${rec.all ? (rec.enemies === 'walk' ? 'allwalk' : 'all') : rec.enemies === 'walk' ? 'walk' : 'sleep'}`;
const nn = n => String(n).padStart(2, '0');
const planFile = (set, n) => path.join(PLANS, `${set}-${nn(n)}.json`);
function opts(argv) { const o = {}; for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) { const k = argv[i].slice(2), v = argv[i + 1]; if (v === undefined || v.startsWith('--')) o[k] = true; else { o[k] = isNaN(+v) ? v : +v; i++; } } return o; }
// план из файла: ядро с тем же ожиданием старта и действия (из acts или подбором по записям)
function load(file) {
  const rec = JSON.parse(fs.readFileSync(file, 'utf8')), recs = P.toObj(rec.plan), s = parseSet(setOf(rec));
  const params = { game: rec.game, level: rec.level, walk: s.walk, all: s.all, lead: recs[0].wait };
  const core = C.make(params), acts = rec.acts || P.fromRecords(core, recs);
  if (!acts) throw new Error(`${file}: план не из действий ядра`);
  return { rec, params, core, acts, recs, set: setOf(rec) };
}
// в data/plans: проходит с нуля и короче того, что там (или там нет пройденного)
function save(set, n, core, acts, recs, extra) {
  const f = planFile(set, n), old = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
  if (!core.verify(recs)) return console.log(`${set} ${n}: не проходит с нуля - не записан`);
  if (old && old.ok && old.plan && P.ticks(P.toObj(old.plan)) <= P.ticks(recs)) return console.log(`${set} ${n}: в data/plans не длиннее (${(P.ticks(P.toObj(old.plan)) / 100).toFixed(1)} с) - не записан`);
  P.save(f, core, acts, recs, extra); console.log(`записан ${path.relative(ROOT, f)}: ${(P.ticks(recs) / 100).toFixed(1)} с`);
}

// подсказка для набора: план того же уровня из другого варианта, по порядку близости
const GUIDE = { allwalk: ['all', 'walk', 'sleep'], all: ['allwalk', 'sleep'], walk: ['allwalk', 'sleep'], sleep: ['all', 'walk'] };
function guideFor(game, mod, n, arg) {
  const files = arg !== 'auto' ? [arg] : GUIDE[mod].map(m => planFile(`${game}-${m}`, n));
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    const r = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!r.ok || !r.plan) continue;
    const acts = P.guideActs(r);
    if (acts) return { file: f, acts, rec: r };
  }
  return null;
}

async function main() {
  const [cmd, a1, a2, ...rest] = process.argv.slice(2);
  if (cmd === 'solve') {
    const set = a1, n = +a2, o = opts(rest), s = parseSet(set), params = { game: s.game, level: n, walk: s.walk, all: s.all };
    const guide = o.guide ? guideFor(s.game, s.mod, n, o.guide) : null;
    if (guide) { const lead = P.guideLead(guide.rec, s.walk); if (lead !== null) params.lead = lead; console.log(`подсказка: ${path.relative(ROOT, guide.file)}, действий ${guide.acts.length}, вступление ${params.lead ?? 'по умолчанию'}`); }
    else if (o.guide) console.log('подсказки нет');
    fs.mkdirSync(RUNS, { recursive: true });
    const base = path.join(RUNS, `v2-${set}-${nn(n)}`);
    const so = { mode: o.mode, nw: o.nw, maxn: o.max, sec: o.sec, sub: o.sub, guide: guide && (o.stages ? P.guideTrack(guide.rec, s.all) : guide.acts), log: base + '.log', best: base + '.best.json' };
    let r = await (o.stages ? stages(params, so) : search(params, so));
    if (!r.ok) process.exit(1);
    P.save(base + '.json', r.core, r.acts, r.recs, { method: 'v2-' + (o.stages ? 'stages' : o.mode || 'bfws'), nodes: r.n });
    if (o.shorten) { r = await shorten(params, r.acts, { nw: o.nw }); P.save(base + '.json', r.core, r.acts, r.recs, { method: 'v2-' + (o.stages ? 'stages' : o.mode || 'bfws'), nodes: r.n }); }
    console.log(`план: ${path.relative(ROOT, base)}.json, ${(P.ticks(r.recs) / 100).toFixed(1)} с`);
    if (o.save) save(set, n, r.core, r.acts, r.recs, { method: 'v2-' + (o.stages ? 'stages' : o.mode || 'bfws') });
  } else if (cmd === 'shorten') {
    const L = load(a1), o = opts([a2, ...rest].filter(Boolean));
    const t0 = P.ticks(L.recs), r = await shorten(L.params, L.acts, { nw: o.nw });
    console.log(`${L.set} ${L.rec.level}: ${(t0 / 100).toFixed(1)} -> ${(P.ticks(r.recs) / 100).toFixed(1)} с`);
    const out = a1.replace(/\.json$/, '') + '.short.json'; P.save(out, r.core, r.acts, r.recs, { method: L.rec.method, nodes: L.rec.nodes });
    if (o.save) save(L.set, L.rec.level, r.core, r.acts, r.recs, { method: L.rec.method });
  } else if (cmd === 'save') {
    const L = load(a1); save(L.set, L.rec.level, L.core, L.acts, L.recs, { method: L.rec.method, nodes: L.rec.nodes });
  } else if (cmd === 'convert') {
    for (const f of fs.readdirSync(PLANS).filter(f => f.endsWith('.json') && (!a1 || f.startsWith(a1 + '-'))).sort()) {
      const rec = JSON.parse(fs.readFileSync(path.join(PLANS, f), 'utf8'));
      if (!rec.plan || rec.acts) continue;
      const L = load(path.join(PLANS, f));
      fs.writeFileSync(path.join(PLANS, f), JSON.stringify({ ...rec, acts: L.acts }) + '\n');
      console.log(f, 'действий', L.acts.length);
    }
  } else { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 11).join('\n')); process.exit(cmd ? 1 : 0); }
}
main().catch(e => { console.error(e.stack || e); process.exit(2); });
