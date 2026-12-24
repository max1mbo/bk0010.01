// SPDX-License-Identifier: AGPL-3.0-or-later
// Планы бота для кнопки «Смотреть».
//   node plans.js pack - собирает проверенные планы data/plans/*.json в src/klad-plans.json, его встраивает build.js.
// Планы ищет и укорачивает бот на Rust: rust/target/release/kladbot solve <набор> N --save (README, «Бот»).
// План - [[ход, держать, ждать], ...]; ход: 0 - ничего, 1 right, 2 left, 3 up, 4 down, 5 lat, 6 rus; держать и ждать - в тактах по 30000.
'use strict';
const fs = require('fs');
const DIR = `${__dirname}/data/plans`, OUT = `${__dirname}/src/klad-plans.json`, speed = 1;

// { "klad1": { "3": план }, "klad1-walk": {...}, "klad1-all": {...} (все клады), "klad1-allwalk" (все клады, человечки ходят), ... }
function pack() {
  const out = {};
  for (const f of fs.readdirSync(DIR).filter(f => f.endsWith('.json')).sort()) {
    const rec = JSON.parse(fs.readFileSync(`${DIR}/${f}`, 'utf8'));
    if (rec.ok && rec.speed === speed) (out[rec.game + (rec.all ? (rec.enemies === 'walk' ? '-allwalk' : '-all') : rec.enemies === 'walk' ? '-walk' : '')] ||= {})[rec.level] = rec.plan;
  }
  // порядок в меню: игра, потом её варианты - человечки ходят, все клады, все клады с ходящими
  const rank = k => k.split('-')[0] + ' ' + ['', 'walk', 'all', 'allwalk'].indexOf(k.split('-')[1] || '');
  const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => rank(a) < rank(b) ? -1 : 1));
  fs.writeFileSync(OUT, JSON.stringify(sorted) + '\n');
  for (const [k, v] of Object.entries(out)) console.log(k, Object.keys(v).length, 'уровней');
}

if (process.argv[2] === 'pack') pack();
else console.log('node plans.js pack');
