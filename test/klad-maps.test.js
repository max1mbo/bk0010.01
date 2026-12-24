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

// Набор (docs/editor.md, раздел 4): упаковка карты, загрузка как игры.
const unpackRows = rows => rows.flatMap(row => [...row].map(ch => ({ ' ': 0, E: 1, $: 4, H: 8, '#': 11, '%': 12, D: 10, K: 6 })[ch] ?? 0));
test('карта: упаковка и распаковка - туда и обратно, как в памяти игры', () => {
  const b = K.start(roms, 'klad1', { level: 1, speed: 1, fix: false });
  const raw = Buffer.from(b.mem.slice(K.A.MAPS + 6 * 352, K.A.MAPS + 7 * 352)).toString('hex');
  const cells = K.unpackMap(raw);
  assert.equal(cells.length, 704);
  assert.equal(K.packMap(cells), raw);
  assert.throws(() => K.unpackMap(raw.slice(2)), /704/);
});

const levelOf = (marks, cols, hero, foes, doors = []) => ({ map: K.packMap(unpackRows(hall(marks, cols))), hero, foes, doors });
const SET = { id: 'test_set', title: 'Проба', author: 'тест', engine: 'klad1', levels: [
  levelOf({ '0,3': 'E', '5,10': '$' }, { 3: [1, 20, 'H'] }, [20, 2], [[1, 20]]),
  levelOf({ '0,3': 'E' }, { 3: [1, 20, 'H'] }, [20, 7], []),
] };
test('набор запускается как игра: зал за залом, старт и человечки по записи', () => {
  K.addSet(SET);
  assert.equal(K.GAMES['test_set'].levels, 2);
  const b = K.start(roms, 'test_set', { level: 1, speed: 1 }); sec(b, 0.5);
  assert.deepEqual(K.hero(b), [20, 2]);
  assert.equal(typeAt(b, 5, 10), K.T.chest);
  assert.deepEqual(cellOf(w(b, K.A.E1)), [1, 20]); assert.equal(w(b, K.A.E2), 0);
  assert.equal(typeAt(b, 1, 20), 2, 'метка старта человечка 1');
  go(b, 'right', 20, 3); go(b, 'up', 1, 3); leave(b);
  sec(b, 1); assert.deepEqual(K.hero(b), [20, 7]);
  assert.equal(w(b, K.A.E1), 0); assert.equal(w(b, K.A.E2), 0);
});
test('поправки исходного «Клада» к своему набору на том же движке не применяются', () => {
  const chests = Object.fromEntries([10, 11, 12, 13].map(c => [`14,${c}`, '$']));
  const levels = Array.from({ length: 16 }, (_, i) => i === 15 ? levelOf({ ...chests, '0,3': 'E' }, { 3: [1, 20, 'H'] }, [20, 2], []) : SET.levels[1]);
  K.addSet({ ...SET, id: 'test_16', levels });
  const b = K.start(roms, 'test_16', { level: 16, speed: 1, sleep: true, all: true });
  assert.deepEqual([10, 11, 12, 13].map(c => typeAt(b, 14, c)), [4, 4, 4, 4]);
});
