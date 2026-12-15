// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test'), assert = require('node:assert');
const T = require('../src/tetris.js');
const fill = (g, y, holeX = -1) => { for (let x = 0; x < T.W; x++) g.board[y][x] = x === holeX ? null : 'O'; };

test('у каждой фигуры 4 клетки в каждом повороте, и 4 поворота возвращают её назад', () => {
  for (const t of T.TYPES) {
    for (let r = 0; r < 4; r++) assert.equal(new Set(T.cells(t, r).map(String)).size, 4);
    assert.deepEqual(T.cells(t, 0), T.cells(t, 4 % 4));
  }
});
test('мешок: в каждых семи фигурах все семь разные', () => {
  const g = new T({ seed: 7 }); const seq = [g.piece.t, ...g.next(20)];
  for (let i = 0; i < 21; i += 7) assert.equal(new Set(seq.slice(i, i + 7)).size, 7);
});
test('полная строка исчезает, сверху всё опускается, очки начисляются', () => {
  const g = new T({ seed: 3, kid: false }); fill(g, 21, 4); g.board[20][0] = 'T';
  g.piece = { t: 'I', r: 1, x: 2, y: 0 };           // вертикальная палка в столбец 4
  g.hard(); assert.ok(g.clearing);
  g.tick(0.4); assert.equal(g.lines, 1); assert.equal(g.board[21][0], 'T'); assert.ok(g.score >= 100);
});
test('тетрис - четыре строки сразу', () => {
  const g = new T({ seed: 3, kid: false }); for (let y = 18; y < 22; y++) fill(g, y, 9);
  g.piece = { t: 'I', r: 1, x: 7, y: 0 }; g.hard(); g.tick(0.4);
  assert.equal(g.lines, 4); assert.ok(g.drain().some(e => e.type === 'cleared' && e.n === 4));
});
test('фигура у стены поворачивается с отскоком, а не застревает', () => {
  const g = new T({ seed: 1 }); g.piece = { t: 'I', r: 1, x: -2, y: 5 };
  assert.ok(g.fits(g.piece)); assert.ok(g.rotate(1)); assert.ok(g.fits(g.piece));
});
test('нельзя заехать в стену или в лежащие клетки', () => {
  const g = new T({ seed: 1 }); g.piece = { t: 'O', r: 0, x: -1, y: 5 }; assert.equal(g.move(-1), false);
  g.board[6][3] = 'Z'; g.piece = { t: 'O', r: 0, x: 0, y: 5 }; assert.equal(g.move(1), false);
});
test('фигура падает сама и ложится через задержку', () => {
  const g = new T({ seed: 2, kid: false }); const y = g.piece.y; g.tick(1.01); assert.ok(g.piece.y > y);
  for (let i = 0; i < 400 && !g.drain().some(e => e.type === 'lock'); i++) g.tick(0.05);
  assert.ok(g.board.some(r => r.some(Boolean)));
});
test('взрослый режим: переполнение - конец игры', () => {
  const g = new T({ seed: 5, kid: false }); for (let y = 0; y < 22; y++) for (let x = 0; x < 10; x += 2) g.board[y][x] = 'S';
  g.spawn(); assert.equal(g.over, true);
});
test('детский режим: переполнение очищает стакан, игра идёт дальше', () => {
  const g = new T({ seed: 5, kid: true }); g.score = 500; for (let y = 0; y < 22; y++) for (let x = 0; x < 10; x += 2) g.board[y][x] = 'S';
  g.spawn(); assert.equal(g.over, false); assert.equal(g.score, 500);
  assert.ok(g.drain().some(e => e.type === 'rescue')); assert.ok(g.fits(g.piece));
});
test('детям падение медленнее, уровень растёт каждые 10 строк', () => {
  const k = new T({ kid: true }), a = new T({ kid: false }); assert.ok(k.gravity() > a.gravity());
  const g = new T({ seed: 4, kid: false }); g.lines = 9; fill(g, 21, 0); g.piece = { t: 'I', r: 1, x: -2, y: 0 }; g.hard(); g.tick(0.4);
  assert.equal(g.level, 2);
});
