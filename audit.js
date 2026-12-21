// SPDX-License-Identifier: AGPL-3.0-or-later
// Детектор странностей в планах бота: то, что человек замечает глазами, глядя «Смотреть».
//   node audit.js [набор...]       - klad1, klad1-all, klad2, ...; без аргументов - все наборы sleep и all
//   node audit.js klad1-all:3      - один уровень, подробно
//   --check                        - петли и пустые выстрелы проверить на эмуляторе: убрать и повторить с нуля
// План проигрывается по одному чанку (30000 тактов), как в просмотре; у каждой странности - секунда от старта,
// чтобы найти её паузой. Странности:
//   петля     - герой вернулся в ту же клетку, ничего не взяв, не выстрелив и не прождав, - потеряно время
//   далеко    - выстрел не вплотную: пуля летит ~7 чанков на клетку
//   расчистка - кирпич жгли только ради линии огня: следующая пуля летит сквозь него дальше
//   впустую   - прожжённая клетка заросла, а герой в ней так и не побывал
//   смерть    - потеряна жизнь
//   стоит     - ожидание дольше секунды
//   порядок   - клады взяты в порядке, заметно длиннее лучшего обхода по модели
//   модель    - герой встал туда, куда модель не пускает (дыра в модели)
//   остался   - «все клады»: к выходу на уровне остался клад
'use strict';
const fs = require('fs');
const BK = require('./src/bk.js'), K = require('./src/klad.js'), Bot = require('./src/klad-bot.js');
const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'], CHUNK = 30000, N = 704, FAR = 1e9, FLOOR = 0o4000;
const DIR = `${__dirname}/data/plans`, ROMS = { monitor: fs.readFileSync(`${__dirname}/roms/monitor.rom`) };
for (const g of ['klad1', 'klad1b', 'klad2', 'klad3']) ROMS[g] = fs.readFileSync(`${__dirname}/roms/${g}.bin`);
const f = j => `(${j >> 5},${j & 31})`, sec = t => (t / 100).toFixed(1) + 'с';
const isItem = t => t === K.T.chest || t === K.T.life;

function audit(rec) {
  const { game, level } = rec, allSet = !!rec.all, klad23 = game === 'klad2' || game === 'klad3', all = klad23 || allSet;
  const b = K.start(ROMS, game, { level, speed: 1, sleep: rec.enemies !== 'walk' });
  const plan = rec.plan.map(([k, hold, wait]) => ({ key: MOVES[k], hold, wait }));
  const items = () => { const s = new Set(); for (let i = 0; i < N; i++) { const t = b.mem[K.A.MAP + 2 * i]; if (all ? isItem(t) : false) s.add(i); if (t === K.T.key) s.add(i); } return s; };
  const startCell = Bot.cells(b), start = Bot.heroAt(b);
  const out = [], add = (t, kind, text, cost = 0, fix = null) => out.push({ t, kind, text, cost, fix });
  let cur = 0;                            // номер текущего хода плана
  const done = () => K.level(b) > level || level === K.GAMES[game].levels && b.mem[K.A.MAP + 2 * Bot.heroAt(b)] === K.T.exit && K.lives(b) === 0;
  let t = 0, lives = K.lives(b), have = items(), order = [], shots = [], lastEvent = 0, finished = false;
  const seen = new Map();                 // клетка -> чанк, когда герой последний раз в ней стоял (после события)
  const stand = () => { const c = b.mem[K.A.MAP + 2 * Bot.heroAt(b) + 1] << 8, st = b.mem[0o14420] | b.mem[0o14421] << 8; return st !== 8 && (c & FLOOR); };
  const chunk = () => {
    b.run(CHUNK); t++;
    if (done()) return;                   // карта уже следующего уровня
    const h = Bot.heroAt(b), now = items();
    for (const i of have) if (!now.has(i)) { order.push(i); lastEvent = t; seen.clear(); }
    have = now;
    if (K.lives(b) < lives && !done()) add(t, 'смерть', `потеряна жизнь у ${f(h)}`, 500);
    lives = K.lives(b);
    for (const s of shots) if (!s.used && s.cells.has(h)) s.used = true;
    // петля: та же клетка, стоя, без событий между; меньше полсекунды - это просто разворот
    if (stand()) { const o = seen.get(h); if (o !== undefined && o.t >= lastEvent && t - o.t > 50 && cur > o.mi) add(o.t, 'петля', `${f(h)}: снова здесь через ${sec(t - o.t)}, ничего не взято (ходы ${o.mi + 1}-${cur})`, t - o.t, { del: [o.mi + 1, cur] }); seen.set(h, { t, mi: cur }); }
  };
  for (const [mi, m] of plan.entries()) {
    if (finished) break;
    cur = mi;
    const before = m.key === 'lat' || m.key === 'rus' ? Array.from({ length: N }, (_, i) => b.mem[K.A.MAP + 2 * i]) : null, from = Bot.heroAt(b), t0 = t;
    if (m.key) { b.key(BK.KEY[m.key]); b.keyDown = true; }
    for (let i = 0; i < m.hold && !finished; i++) { chunk(); finished = done(); }
    b.keyDown = false;
    for (let i = 0; i < m.wait && !finished; i++) { chunk(); finished = done(); }
    if (!m.key && m.hold + m.wait > 100) { add(t0, 'стоит', `${f(from)}: ждёт ${sec(m.hold + m.wait)} (ход ${mi})`, 0); lastEvent = t; seen.clear(); }
    if (before) {
      const burnt = []; for (let i = 0; i < N; i++) if (before[i] === K.T.brick && b.mem[K.A.MAP + 2 * i] !== K.T.brick) burnt.push(i);
      const d = burnt.length ? Math.abs((burnt[0] & 31) - (from & 31)) : 0;
      if (d > 1) add(t0, 'далеко', `выстрел из ${f(from)} по ${f(burnt[0])}: ${d} клеток`, 7 * (d - 1));
      const s = { t: t0, from, cells: new Set(burnt), used: false, mi }; if (burnt.length) shots.push(s);
      lastEvent = t; seen.clear();
    }
  }
  // кирпич на линии огня следующего выстрела того же ряда - его жгли, чтобы пуля пролетела дальше
  for (const [k, s] of shots.entries()) if (!s.used) for (const s2 of shots.slice(k + 1)) {
    const tgt = [...s2.cells][0], lo = Math.min(s2.from, tgt), hi = Math.max(s2.from, tgt);
    if (s2.t - s.t < 1000 && (s2.from >> 5) === (tgt >> 5) && [...s.cells].some(c => c > lo && c < hi)) { s.used = 'line'; s.next = s2; break; }
  }
  for (const s of shots) if (s.used === 'line') add(s.t, 'расчистка', `выстрел из ${f(s.from)} по ${[...s.cells].map(f).join(' ')}: только чтобы пуля долетела до ${f([...s.next.cells][0])}`, 20);
  for (const s of shots) if (!s.used) add(s.t, 'впустую', `выстрел из ${f(s.from)}: прожжённая ${[...s.cells].map(f).join(' ')} так и не пригодилась (ход ${s.mi})`, 30, { shot: s.mi });
  if (allSet && finished) { const left = [...have].filter(i => isItem(b.mem[K.A.MAP + 2 * i])); if (left.length) add(t, 'остался', `к выходу не взяты ${left.map(f).join(' ')}`, 9999); }
  // порядок: длина обхода по модели (карта старта, двери открыты) - как взято и как лучше
  if (all && order.length > 2) {
    const nodes = [start, ...order], D = nodes.map(a => Bot.dig(startCell, a, true, true)), dd = (x, y) => Math.min(D[x][nodes[y]], 300);
    const cost = s => { let c = 0, p = 0; for (const x of s) { c += dd(p, x); p = x; } return c; };
    let seq = order.map((_, i) => i + 1), c0 = cost(seq); const real = c0;
    for (let pass = 0, imp = true; imp && pass < 20; pass++) {
      imp = false;
      for (let i = 0; i < seq.length; i++) for (let j = 0; j < seq.length; j++) { if (i === j) continue; const s2 = seq.slice(), [x] = s2.splice(i, 1); s2.splice(j, 0, x); const c = cost(s2); if (c < c0) { seq = s2; c0 = c; imp = true; } }
      for (let i = 0; i < seq.length; i++) for (let j = i + 2; j <= seq.length; j++) { const s2 = seq.slice(0, i).concat(seq.slice(i, j).reverse(), seq.slice(j)); const c = cost(s2); if (c < c0) { seq = s2; c0 = c; imp = true; } }
    }
    if (real > c0 * 1.15 && real - c0 > 15) add(0, 'порядок', `обход по модели ${real} шагов, можно ${c0} (+${Math.round(100 * (real / c0 - 1))}%)`, (real - c0) * 10);
  }
  return { out, ticks: t, finished, plan };
}

// Проверка на эмуляторе: убрать петлю или выстрел (выстрел - заменить ожиданием той же длины) и повторить с нуля.
// Пройден - находка подтверждена: столько-то секунд можно сэкономить; нет - ложная тревога, ход нужен.
function passes(rec, plan) {
  const b = K.start(ROMS, rec.game, { level: rec.level, speed: 1, sleep: rec.enemies !== 'walk' }), allSet = !!rec.all;
  const left = () => { let n = 0; for (let i = 0; i < N; i++) if (isItem(b.mem[K.A.MAP + 2 * i])) n++; return n; };
  for (const m of plan) {
    const was = left(); Bot.replay(b, [m]);
    if (K.level(b) > rec.level) return !allSet || was === 0;
  }
  const [r, c] = K.hero(b); return rec.level === K.GAMES[rec.game].levels && b.mem[K.A.MAP + 2 * (r * 32 + c)] === K.T.exit && (!allSet || left() === 0);
}
function check(rec, plan, o) {
  const ticks = p => p.reduce((s, m) => s + m.hold + m.wait, 0);
  let p2 = null;
  if (o.fix.del) { const [a, z] = o.fix.del; p2 = plan.slice(0, a).concat(plan.slice(z + 1)); }
  if (o.fix.shot !== undefined) { const i = o.fix.shot; p2 = plan.slice(); p2.splice(i, 1); if (!passes(rec, p2)) { p2 = plan.slice(); p2[i] = { key: null, hold: plan[i].hold, wait: plan[i].wait }; } }
  if (o.fix.del && !passes(rec, p2)) {
    // петля - не ради места, а ради времени (кирпич дорастает, дыра зарастает): заменить ожиданием, короче и короче
    const [a, z] = o.fix.del, span = ticks(plan.slice(a, z + 1));
    for (const w of [span, span >> 1, span >> 2]) {
      const p3 = plan.slice(0, a).concat([{ key: null, hold: 0, wait: w }], plan.slice(z + 1));
      if (w > 0 && passes(rec, p3)) p2 = p3; else break;
    }
    if (p2.length === plan.length - (z - a + 1)) return 'нужно';
    return `ожидание под видом петли: -${sec(ticks(plan) - ticks(p2))}`;
  }
  if (!p2 || !passes(rec, p2)) return 'нужно';
  return `ПОДТВЕРЖДЕНО: -${sec(ticks(plan) - ticks(p2))}`;
}

function load(name) {
  const [set, lv] = name.split(':'), [game, mod] = set.split('-'), enemies = mod === 'walk' ? 'walk' : mod === 'all' ? 'all' : 'sleep';
  return fs.readdirSync(DIR).filter(x => x.startsWith(`${game}-${enemies}-`)).sort()
    .map(x => JSON.parse(fs.readFileSync(`${DIR}/${x}`, 'utf8'))).filter(r => r.ok && r.plan && (!lv || r.level === +lv)).map(r => ({ ...r, set }));
}
const CHECK = process.argv.includes('--check'), args = process.argv.slice(2).filter(a => a !== '--check'), sets = args.length ? args : ['klad1', 'klad1-all', 'klad1b', 'klad2', 'klad3'];
const one = args.length === 1 && args[0].includes(':'), total = {};
for (const rec of sets.flatMap(load)) {
  const { out, ticks, finished, plan } = audit(rec);
  if (CHECK) for (const o of out) if (o.fix) { o.verdict = check(rec, plan, o); (total['проверено ' + o.kind] ||= { n: 0, ok: 0 }).n++; if (!o.verdict.startsWith('нужно')) total['проверено ' + o.kind].ok++; }
  out.sort((a, c) => c.cost - a.cost);
  for (const o of out) (total[o.kind] ||= { n: 0, cost: 0 }), total[o.kind].n++, total[o.kind].cost += o.cost;
  const loss = out.filter(o => o.kind !== 'порядок' && o.kind !== 'остался').reduce((s, o) => s + o.cost, 0);
  console.log(`${rec.set} ${rec.level}: ${sec(ticks)}${finished ? '' : ' НЕ ПРОЙДЕН'}, странностей ${out.length}, потеряно ~${sec(loss)}`);
  for (const o of (one ? out.sort((a, c) => a.t - c.t) : CHECK ? out.filter(o => o.verdict && !o.verdict.startsWith('нужно')) : out.slice(0, 3))) console.log(`   ${sec(o.t).padStart(6)} ${o.kind.padEnd(9)} ${o.text}${o.verdict ? ' -> ' + o.verdict : ''}`);
}
console.log('\nвсего: ' + Object.entries(total).map(([k, v]) => v.ok !== undefined ? `${k}: подтверждено ${v.ok} из ${v.n}` : `${k} ${v.n}${v.cost && k !== 'порядок' && k !== 'остался' ? ` (~${sec(v.cost)})` : ''}`).join(', '));
