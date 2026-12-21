// SPDX-License-Identifier: AGPL-3.0-or-later
// Планы бота для кнопки «Смотреть». Скорость 1.
//   node plans.js solve игра [от] [до] [walk] - бот ищет прохождения и пишет data/plans/<игра>-<sleep|walk>-NN.json:
//       найден - план, проверенный повтором с того же старта; нет - путь к лучшему состоянию (best).
//       Уже пройденные уровни пропускает: план повторяется такт в такт, искать заново незачем.
//   node plans.js shorten игра [от] [до] [walk|all] - спрямляет найденные планы (петли, лишние ожидания и выстрелы).
//   node plans.js pack - собирает проверенные планы в src/klad-plans.json, его встраивает build.js.
// План - [[ход, держать, ждать], ...]; ход: 0 - ничего, дальше по MOVES; держать и ждать - в тактах по 30000.
'use strict';
const fs = require('fs');
const K = require('./src/klad.js'), Bot = require('./src/klad-bot.js');
const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
const DIR = `${__dirname}/data/plans`, OUT = `${__dirname}/src/klad-plans.json`, speed = 1;
const encode = p => p.map(m => [MOVES.indexOf(m.key), m.hold, m.wait]);
const file = (game, enemies, n) => `${DIR}/${game}-${enemies}-${String(n).padStart(2, '0')}.json`;
const roms = game => ({ monitor: fs.readFileSync(`${__dirname}/roms/monitor.rom`), [K.GAMES[game].rom]: fs.readFileSync(`${__dirname}/roms/${K.GAMES[game].rom}.bin`) });

// Прошёл ли план уровень: номер вырос, или герой на выходе (после последнего уровня номер не растёт).
function passes(r, game, n, sleep, plan) {
  const b = K.start(r, game, { level: n, speed, sleep });
  Bot.replay(b, plan);
  const [row, col] = K.hero(b);
  const all = game === 'klad2' || game === 'klad3';
  return K.level(b) > n || b.mem[K.A.MAP + 2 * (row * 32 + col)] === K.T.exit && (!all || !K.find(b, K.T.chest).length);
}

function solve(game, from, to, enemies) {
  const r = roms(game), sleep = enemies === 'sleep';
  fs.mkdirSync(DIR, { recursive: true });
  for (let n = from; n <= to; n++) {
    const f = file(game, enemies, n);
    if (fs.existsSync(f) && JSON.parse(fs.readFileSync(f, 'utf8')).ok) { console.log(`${game} ${enemies} ${n}: уже есть`); continue; }
    const t = Date.now(); let best = null;
    const res = Bot.solve(K.start(r, game, { level: n, speed, sleep }), { game, speed, maxNodes: +process.env.MAX || 15000,
      trace: nd => { if (!best || nd.h < best.h) best = { h: nd.h, plan: nd.plan }; } });
    const ok = res.ok && passes(r, game, n, sleep, res.plan);
    const rec = { game, level: n, speed, enemies, ok, nodes: res.nodes, ms: Date.now() - t,
      plan: res.ok ? encode(res.plan) : null, best: res.ok ? null : best && { h: best.h, plan: encode(best.plan) } };
    // пока искали, план мог найтись другим путём (например, починкой) - не затирать
    if (ok || !(fs.existsSync(f) && JSON.parse(fs.readFileSync(f, 'utf8')).ok)) fs.writeFileSync(f, JSON.stringify(rec) + '\n');
    console.log(`${game} ${enemies} ${n}: ${ok ? 'пройден' : res.ok ? 'ПОВТОР НЕ ДОШЁЛ' : 'нет'}, ходов ${res.plan?.length ?? '-'}, узлов ${res.nodes}, ${(rec.ms / 1000).toFixed(0)} с`);
  }
}

// Спрямить план: вырезать петли (герой вернулся в ту же клетку) и лишние ожидания и выстрелы.
// Повтор - по именам ходов (act держит клавишу, пока герой не перейдёт в соседнюю клетку): после вырезки
// сдвигаются тайминги кирпичей и человечков, так что каждое сокращение проверяется до конца уровня.
function run(r, game, n, sleep, lead, names, allch = false) {
  const b = K.start(r, game, { level: n, speed, sleep }), plan = [lead], cells = [], maps = [];
  Bot.replay(b, [lead]);
  const at = () => { const [row, col] = K.hero(b); return row * 32 + col; }, start0 = at();
  // в «Кладе-2» и «Кладе-3» на выход можно встать и не собрав клады - тогда уровень не кончается
  // allch - набор «все клады» в «Кладе»: выйти, оставив клад, нельзя (план так короче, но не тот)
  const all = game === 'klad2' || game === 'klad3' || allch;
  const done = () => K.level(b) > n || b.mem[K.A.MAP + 2 * at()] === K.T.exit && (!all || !K.find(b, K.T.chest).length);
  let lives = K.lives(b);
  for (const name of names) {
    maps.push(Bot.cells(b));
    // 'wait:N' - ожидание ровно N тактов (поиск ждёт, например, приземления), а не act('wait')
    if (name.startsWith('wait:')) { const w = +name.slice(5); for (let i = 0; i < w; i++) b.run(30000); if (K.lives(b) < lives) return null; plan.push({ key: null, hold: 0, wait: w }); cells.push(at()); if (done()) return { plan, cells, maps, start0 }; continue; }
    // «все клады»: и предмет 5 - он нарисован точно как клад
    const left = allch ? K.find(b, K.T.chest).length + K.find(b, K.T.life).length : 0, m = Bot.act(b, name, speed, all);
    if (!m || K.lives(b) < lives) return null;
    if (allch && left && K.level(b) > n) return null;
    lives = K.lives(b); plan.push(m); cells.push(at());
    if (done()) return { plan, cells, maps, start0 };
  }
  return null;
}
// Кратчайший путь по карте одного момента (без выстрелов) - как имена ходов; падение act доводит сам.
function shortest(cell, from, to) {
  const prev = new Int32Array(704).fill(-2), q = [from]; prev[from] = -1;
  for (let k = 0; k < q.length && prev[to] === -2; k++) for (const j of Bot.moves(cell, q[k])) if (prev[j] === -2) { prev[j] = q[k]; q.push(j); }
  if (prev[to] === -2) return null;
  const path = []; for (let j = to; j !== from; j = prev[j]) path.unshift([prev[j], j]);
  const names = [];
  for (const [a, b] of path) {
    if (!(cell[a] & 0o4000)) continue;          // без пола - это падение, не ход
    const d = b - a;
    // шаг в клетку без пола - дальше падение, его act ждёт сам: ход «приземлиться» не нужен
    if (d === 1) names.push('right'); else if (d === -1) names.push('left'); else if (d === -32) names.push('up'); else if (d === 32) names.push('down');
  }
  return names;
}
const ticks = p => p.reduce((t, m) => t + m.hold + m.wait, 0);
function shorten(game, from, to, enemies) {
  const r = roms(game), sleep = enemies !== 'walk', allch = enemies === 'all';
  for (let n = from; n <= to; n++) {
    const f = file(game, enemies, n);
    if (!fs.existsSync(f)) continue;
    const rec = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!rec.ok) continue;
    const t0 = Date.now(), plan0 = rec.plan.map(([k, hold, wait]) => ({ key: MOVES[k], hold, wait }));
    const lead = plan0[0];
    // ходы - по именам; ожидания сначала как act('wait'), а если так не повторяется - точной длины
    let exact = false, nm = m => m.key || (exact ? 'wait:' + m.wait : 'wait');
    let names = plan0.slice(1).map(nm), best = run(r, game, n, sleep, lead, names, allch);
    if (!best) { exact = true; names = plan0.slice(1).map(nm); best = run(r, game, n, sleep, lead, names, allch); }
    if (!best) { console.log(`${game} ${enemies} ${n}: по именам ходов не повторяется, пропускаю`); continue; }
    const before = ticks(plan0);
    let tries = 0;
    const attempt = cand => { tries++; const x = run(r, game, n, sleep, lead, cand, allch); if (x && ticks(x.plan) < ticks(best.plan)) { names = x.plan.slice(1).map(nm); best = x; return true; } return false; };
    for (let changed = true; changed;) {
      changed = false;
      // петли, от длинных к коротким: ходы i+1..j, после которых герой там же, где после хода i
      const loops = [];
      // последняя клетка - уже следующий уровень (или выход), её не трогаем
      const last = best.cells.length - 1;
      for (let i = -1; i < last; i++) for (let j = last - 1; j > i; j--) {
        const a = i < 0 ? -1 : best.cells[i];
        if (i >= 0 && a === best.cells[j]) loops.push([i + 1, j + 1]);
      }
      loops.sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]));
      for (const [a, b] of loops) if (attempt(names.slice(0, a).concat(names.slice(b)))) { changed = true; break; }
      if (changed) continue;
      // крюки: кусок a..b-1 из P в Q заменить кратчайшим путём по карте того момента, если он короче
      const hooks = [];
      for (let a = 0; a < names.length; a++) {
        const P = a ? best.cells[a - 1] : best.start0;
        if (P === undefined) continue;
        for (let b = a + 3; b <= last; b++) {
          const w = shortest(best.maps[a], P, best.cells[b - 1]);
          if (w && w.length < b - a) hooks.push({ a, b, w, gain: b - a - w.length });
        }
      }
      hooks.sort((x, y) => y.gain - x.gain);
      for (const h of hooks.slice(0, 40)) if (attempt(names.slice(0, h.a).concat(h.w, names.slice(h.b)))) { changed = true; break; }
      if (changed) continue;
      // выстрел издалека, а потом бег к кирпичу: выстрелить позже, на k шагов ближе (пуля летит клетку
      // за ~7 тактов, как шаг героя, так что огонь вплотную короче на столько же)
      for (let i = 0; i < names.length && !changed; i++) {
        const dir = names[i] === 'lat' ? 'right' : names[i] === 'rus' ? 'left' : null;
        if (!dir) continue;
        let run = 0; while (names[i + 1 + run] === dir) run++;
        for (let k = run; k >= 1 && !changed; k--)
          if (attempt(names.slice(0, i).concat(names.slice(i + 1, i + 1 + k), [names[i]], names.slice(i + 1 + k)))) changed = true;
      }
      if (changed) continue;
      // по одному: ожидание или выстрел
      for (let i = names.length - 1; i >= 0 && !changed; i--)
        if ((['wait', 'lat', 'rus'].includes(names[i]) || names[i].startsWith('wait:')) && attempt(names.slice(0, i).concat(names.slice(i + 1)))) changed = true;
      // точное ожидание - вдвое короче
      for (let i = names.length - 1; i >= 0 && !changed; i--)
        if (names[i].startsWith('wait:') && +names[i].slice(5) > 1 && attempt(names.slice(0, i).concat(['wait:' + (+names[i].slice(5) >> 1)], names.slice(i + 1)))) changed = true;
    }
    const after = ticks(best.plan);
    if (after < before) {
      Object.assign(rec, { plan: encode(best.plan), shortened: { ticks: before, moves: plan0.length } });
      fs.writeFileSync(f, JSON.stringify(rec) + '\n');
    }
    console.log(`${game} ${enemies} ${n}: ${plan0.length} -> ${best.plan.length} ходов, ${(before / 100).toFixed(1)} -> ${(after / 100).toFixed(1)} с игры, проб ${tries}, ${((Date.now() - t0) / 1000).toFixed(0)} с`);
  }
}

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

const [cmd, game, from, to, walk] = process.argv.slice(2);
if (cmd === 'solve' && K.GAMES[game]) solve(game, +from || 1, +to || K.GAMES[game].levels, walk === 'walk' ? 'walk' : 'sleep');
else if (cmd === 'shorten' && K.GAMES[game]) shorten(game, +from || 1, +to || K.GAMES[game].levels, ['walk', 'all'].includes(walk) ? walk : 'sleep');
else if (cmd === 'pack') pack();
else console.log('node plans.js solve|shorten игра [от] [до] [walk] | node plans.js pack');
