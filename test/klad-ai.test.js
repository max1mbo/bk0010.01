// SPDX-License-Identifier: AGPL-3.0-or-later
// Хитрые человечки: обходят стены по лестницам, а оригинальные упираются и стоят.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const BK = require('../src/bk.js'), K = require('../src/klad.js'), AI = require('../src/klad-ai.js');
const roms = { monitor: fs.readFileSync(`${__dirname}/../roms/monitor.rom`) };
for (const f of ['klad1', 'klad1b', 'klad2', 'klad3']) roms[f] = fs.readFileSync(`${__dirname}/../roms/${f}.bin`);
const STEP = 30000;                       // как в главном цикле страницы
const enemy = (b, a = K.A.E1) => { const c = b.rw(a) - K.A.MAP >> 1; return [c >> 5, c & 31]; };

// Пустой зал в рамке; правки - [строка, столбец, текст].
function hall(...edits) {
  const rows = Array.from({ length: 22 }, (_, r) => r === 0 || r === 21 ? '#'.repeat(32) : '#' + ' '.repeat(30) + '#');
  rows[0] = '#'.repeat(30) + 'E#';
  for (const [r, c, s] of edits) rows[r] = rows[r].slice(0, c) + s + rows[r].slice(c + s.length);
  return rows;
}
const col = (c, r0, r1, ch) => Array.from({ length: r1 - r0 + 1 }, (_, i) => [r0 + i, c, ch]);
// Стена посередине до 14-й строки, через неё - мостик с лестницами по краям.
const WALL = hall(...col(15, 14, 20, '#'), [14, 8, '###############'], ...col(10, 14, 20, 'H'), ...col(20, 14, 20, 'H'),
  [20, 4, 'P'], [20, 26, 'M']);

function play(map, { smart, seconds, seed = 1 }) {
  const b = K.start(roms, 'klad1', { speed: 2 });
  K.installMap(b, 1, map); K.jump(b, 2);
  const ai = smart ? AI.attach(b, { speed: 2, rng: AI.rng(seed) }) : null;
  const lives = K.lives(b), seen = [];
  for (let t = 0; t < seconds * BK.CPU_HZ && K.lives(b) === lives; t += STEP) {
    b.run(STEP); if (ai) ai.step(); seen.push(enemy(b));
  }
  return { caught: K.lives(b) < lives, seen };
}

test('оригинальный человечек упирается в стену и стоит', () => {
  const { caught, seen } = play(WALL, { smart: false, seconds: 30 });
  assert.equal(caught, false);
  assert.ok(seen.every(([, c]) => c > 15), 'за стену не прошёл');
  assert.deepEqual(seen.at(-1), [20, 16], 'стоит вплотную к стене');
});

test('хитрый человечек обходит стену по лестницам и ловит героя', () => {
  const { caught, seen } = play(WALL, { smart: true, seconds: 40 });
  assert.ok(seen.some(([r]) => r === 13), 'поднимался на мостик');
  assert.equal(caught, true);
});

// Герой наверху, человечек внизу под ним; лестница далеко в стороне.
const ABOVE = hall([12, 1, '##############################'], ...col(28, 12, 20, 'H'), [11, 6, 'P'], [20, 6, 'M']);
test('хитрый человечек не ждёт под героем, а идёт к лестнице', () => {
  assert.equal(play(ABOVE, { smart: false, seconds: 20 }).caught, false);
  assert.equal(play(ABOVE, { smart: true, seconds: 40 }).caught, true);
});

for (const id of ['klad1', 'klad1b', 'klad2', 'klad3']) test(`${id}: хитрые человечки ходят на всех уровнях`, () => {
  for (const n of [1, 5, 12, 20]) {
    const b = K.start(roms, id, { level: n, speed: 2 }), ai = AI.attach(b, { speed: 2, rng: AI.rng(n) });
    const start = b.rw(K.A.E1), cells = new Set();
    for (let t = 0; t < 6 * BK.CPU_HZ; t += STEP) { b.run(STEP); ai.step(); cells.add(b.rw(K.A.E1)); }
    assert.ok(cells.size > 1 || start === K.A.MAP, `${id} ${n}: человечек стоит на месте`);
    assert.equal(b.rw(K.A.AIM1), K.A.GOAL1);
  }
});
