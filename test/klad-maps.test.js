// SPDX-License-Identifier: AGPL-3.0-or-later
// Опыты для редактора (docs/editor.md, раздел 6): свои залы в движке «Клада» через K.start({ maps }).
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const BK = require('../src/bk.js'), K = require('../src/klad.js');
const roms = { monitor: fs.readFileSync(`${__dirname}/../roms/monitor.rom`), klad1: fs.readFileSync(`${__dirname}/../roms/klad1.bin`) };
const sec = (b, s) => b.run(BK.CPU_HZ * s);
const w = (b, a) => b.mem[a] | b.mem[a + 1] << 8;
const cellOf = p => { const i = (p - K.A.MAP) >> 1; return [i >> 5, i & 31]; };
const typeAt = (b, r, c) => b.mem[K.A.MAP + (r * 32 + c) * 2];

// Пустой зал: стены по краю; marks - { 'r,c': буква } поверх.
function hall(marks, cols = {}) {
  const g = Array.from({ length: 22 }, (_, r) => [...(r === 0 || r === 21 ? '#'.repeat(32) : '#' + ' '.repeat(30) + '#')]);
  for (const [c, [r1, r2, ch]] of Object.entries(cols)) for (let r = r1; r <= r2; r++) g[r][c] = ch;   // столбцы: лестницы
  for (const [rc, ch] of Object.entries(marks)) { const [r, c] = rc.split(',').map(Number); g[r][c] = ch; }
  return g.map(row => row.join(''));
}
function go(b, key, r, c) {
  b.key(BK.KEY[key]); b.keyDown = true;
  for (let i = 0; i < 1500; i++) {
    const h = K.hero(b);
    if (h[0] === r && h[1] === c) { b.keyDown = false; sec(b, 0.6); return; }
    sec(b, 0.02);
  }
  b.keyDown = false;
  assert.fail(`не дошёл до ${r},${c} (${key}), стоит на ${K.hero(b)}`);
}
function leave(b) {
  const n = K.level(b); b.key(BK.KEY.up); b.keyDown = true;
  for (let i = 0; i < 100 && K.level(b) === n; i++) sec(b, 0.3);
  b.keyDown = false; assert.equal(K.level(b), n + 1, 'уровень не сменился');
}

// 1. Два выхода: уходить можно через любой.
for (const col of [3, 10]) test(`два выхода: уход через (0,${col})`, () => {
  const map = hall({ '0,3': 'E', '0,10': 'E', '20,2': 'P' }, { 3: [1, 20, 'H'], 10: [1, 20, 'H'] });
  const b = K.start(roms, 'klad1', { level: 3, speed: 1, sleep: true, maps: { 3: map } });
  assert.equal(K.level(b), 3);
  go(b, 'right', 20, col); go(b, 'up', 1, col); leave(b);
});

// 1. Два ключа и дверь: первый открывает дверь (10 -> 9), второй берётся без последствий.
test('два ключа: первый открывает дверь, второй - просто берётся', () => {
  const map = hall({ '0,29': 'E', '20,2': 'P', '20,6': 'K', '20,9': 'K', '5,29': 'D' }, { 29: [1, 4, 'H'] });
  const b = K.start(roms, 'klad1', { level: 3, speed: 1, sleep: true, maps: { 3: map } });
  assert.equal(typeAt(b, 5, 29), K.T.door);
  go(b, 'right', 20, 6); assert.equal(typeAt(b, 5, 29), 9, 'дверь открыта');
  go(b, 'right', 20, 9); assert.equal(K.find(b, K.T.key).length, 0); assert.equal(typeAt(b, 5, 29), 9);
  go(b, 'right', 20, 12); assert.equal(K.level(b), 3);
});

// 2-3. Запись: герой и человечки стартуют где сказано; человечек с адресом 0 или (0,0) не появляется - и после гибели героя.
test('старт по записи; человечка с адресом 0 и (0,0) нет, в том числе после гибели героя', () => {
  const shelf = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map(c => [`19,${c}`, '%']));   // полка, справа от неё - вода
  const map = hall({ ...shelf, '0,29': 'E', '18,5': 'P', '20,9': '~', '1,4': 'M', '1,20': 'N' }, { 29: [1, 20, 'H'] });
  const b = K.start(roms, 'klad1', { level: 3, speed: 1, maps: { 3: map } });
  sec(b, 0.5);
  assert.deepEqual(K.hero(b), [18, 5]);
  assert.deepEqual([cellOf(w(b, K.A.E1)), cellOf(w(b, K.A.E2))].map(String), ['1,4', '1,20']);
  // второй раз: человечек 1 - адрес 0, человечек 2 - (0,0)
  const b2 = K.start(roms, 'klad1', { level: 2, speed: 1, maps: { 2: map, 3: map } });
  const rec = K.A.REC0 + 2 * 20;
  b2.mem.fill(0, rec + 12, rec + 16);                                  // адрес 0, экран 0
  b2.mem[rec + 16] = K.A.MAP & 255; b2.mem[rec + 17] = K.A.MAP >> 8; b2.mem[rec + 18] = b2.mem[rec + 19] = 0;   // (0,0)
  // уровень 3 ещё не начат - переходим на него, чтобы запись прочиталась
  K.jump(b2, 3); sec(b2, 1);
  assert.equal(K.level(b2), 3);
  const seen = () => [w(b2, K.A.E1), w(b2, K.A.E2)];
  const at0 = seen(); sec(b2, 3);
  assert.deepEqual(seen(), at0, 'человечки не двигаются - их нет');
  const lives = K.lives(b2);
  b2.key(BK.KEY.right); b2.keyDown = true; sec(b2, 0.8); b2.keyDown = false; sec(b2, 6);   // с полки в воду (20,9)
  assert.equal(K.lives(b2), lives - 1, 'герой утонул');
  sec(b2, 3); assert.deepEqual(K.hero(b2), [18, 5], 'уровень начат заново');
  const at1 = seen(); sec(b2, 3);
  assert.deepEqual(seen(), at1, 'и после гибели человечков нет');
  console.log('адреса человечков (0 и (0,0)):', at0.map(x => x.toString(8)), at1.map(x => x.toString(8)));
});

// 4. Набор короче 20: после последнего своего зала игра идёт на следующий слот (там старый уровень) - страница ловит смену.
test('после своего зала игра переходит на следующий уровень', () => {
  const map = hall({ '0,3': 'E', '20,2': 'P' }, { 3: [1, 20, 'H'] });
  const b = K.start(roms, 'klad1', { level: 1, speed: 1, sleep: true, maps: { 1: map } });
  go(b, 'right', 20, 3); go(b, 'up', 1, 3); leave(b);
  assert.equal(K.level(b), 2);
});
