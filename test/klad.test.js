// SPDX-License-Identifier: AGPL-3.0-or-later
// node --test test/   - оригинальная игра, учебные уровни и детский режим без браузера
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const BK = require('../src/bk.js'), K = require('../src/klad.js');
const roms = {};
for (const f of ['klad1', 'klad1b', 'klad2', 'klad3']) roms[f] = fs.readFileSync(`${__dirname}/../roms/${f}.bin`);
roms.monitor = fs.readFileSync(`${__dirname}/../roms/monitor.rom`);
const sec = (b, s) => b.run(BK.CPU_HZ * s);
const burn = (b, k) => { b.key(BK.KEY[k]); b.keyDown = true; sec(b, 0.7); b.keyDown = false; };
// Держать клавишу, пока герой не дойдёт до клетки.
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
function leave(b) {           // вверх, пока уровень не сменится
  const n = K.level(b); b.key(BK.KEY.up); b.keyDown = true;
  for (let i = 0; i < 100 && K.level(b) === n; i++) sec(b, 0.3);
  b.keyDown = false; assert.equal(K.level(b), n + 1);
}
const PATHS = [
  b => go(b, 'right', 20, 28),
  b => { go(b, 'left', 20, 3); go(b, 'up', 13, 3); go(b, 'right', 13, 28); go(b, 'up', 6, 28); go(b, 'left', 6, 4); },
  b => { go(b, 'right', 20, 24); burn(b, 'lat'); sec(b, 1); go(b, 'right', 20, 29); go(b, 'left', 20, 26); burn(b, 'rus'); sec(b, 1);
    go(b, 'left', 20, 15); go(b, 'up', 11, 15); go(b, 'right', 11, 27); },
  b => { go(b, 'right', 20, 22); go(b, 'up', 13, 22); go(b, 'right', 13, 28); assert.equal(K.find(b, K.T.door).length, 0, 'дверь открылась');
    go(b, 'left', 13, 8); go(b, 'up', 6, 8); go(b, 'right', 6, 28); },
];
PATHS.forEach((path, i) => test(`урок ${i + 1} проходится до конца`, () => {
  const b = K.start(roms, 'school', { level: i + 1 }); sec(b, 1);
  assert.equal(K.level(b), i + 1);
  path(b); leave(b); assert.equal(K.lives(b) >= 5, true);
}));
for (const id of ['klad1', 'klad1b', 'klad2', 'klad3']) test(`${id}: 20 уровней загружаются, человечки спят`, () => {
  for (const n of [1, 2, 10, 20]) {
    const b = K.start(roms, id, { level: n, sleep: true }); assert.equal(K.level(b), n);
    const e = b.rw(K.A.E1); sec(b, 4); assert.equal(b.rw(K.A.E1), e);
    assert.ok(K.find(b, K.T.exit).length >= 1);
  }
});
test('в обычном режиме человечки ходят, а вода отнимает попытку', () => {
  const b = K.start(roms, 'klad1', { speed: 1 }), e = b.rw(K.A.E1);
  b.key(BK.KEY.right); sec(b, 2); assert.notEqual(b.rw(K.A.E1), e);
  b.key(BK.KEY.right); b.keyDown = true; sec(b, 8); assert.ok(K.lives(b) < 5);
});
test('без щелчка клавиш: стрелки не пищат, а звуки игры остались', () => {
  const beeps = quiet => {
    const b = K.start(roms, 'klad1', { level: 4, speed: 2 }); if (quiet) K.quietKeys(b);
    let pc = 0, rom = 0, game = 0; const step = b.step.bind(b); b.step = function () { pc = this.r[7]; step(); };
    b.onSpeaker = () => { if (pc === 0o102062 || pc === 0o102074) rom++; else if (pc < 0o100000) game++; };   // щелчок Монитора и звуки игры
    const keys = ['right', 'up', 'left', 'down', 'rus', 'lat'], lives = K.lives(b);
    for (let i = 0; i < 22; i++) { b.key(BK.KEY[keys[i % 6]]); b.keyDown = true; sec(b, 0.3); b.keyDown = false; sec(b, 0.1); }
    assert.ok(K.lives(b) < lives, 'герой погиб - играла мелодия');
    return { rom, game };
  };
  const loud = beeps(false), q = beeps(true);
  assert.ok(loud.rom > 0, 'Монитор щёлкает на каждое нажатие');
  assert.equal(q.rom, 0);
  assert.equal(q.game, loud.game, 'звуки игры те же');
});

// «Новые лабиринты» 4: кирпичи (2,18) и (3,17) над лестницами перед выходом запирают его - ни с каким таймингом
// не пройти; Klad.MAPFIX убирает их во всех режимах (и в игре), прочие клетки и уровни не трогает.
test('новые лабиринты 4: запор у выхода убран, остальное как в оригинале', () => {
  const map = b => Array.from({ length: 22 * 32 }, (_, i) => b.mem[K.A.MAP + i * 2]);
  for (const sleep of [true, false]) {
    const b = K.start(roms, 'klad1b', { level: 4, speed: 1, sleep }), m = map(b);
    assert.strictEqual(m[2 * 32 + 18], K.T.empty); assert.strictEqual(m[3 * 32 + 17], K.T.empty);
  }
  // без поправки там кирпичи: сравниваем с картой, развёрнутой из нетронутого ROM
  const raw = K.start(roms, 'klad1b', { level: 4, speed: 1, sleep: true, fix: false }), fixed = K.start(roms, 'klad1b', { level: 4, speed: 1, sleep: true });
  const a = map(raw), f = map(fixed);
  assert.strictEqual(a[2 * 32 + 18], K.T.brick); assert.strictEqual(a[3 * 32 + 17], K.T.brick);
  assert.deepStrictEqual(a.map((t, i) => i === 2 * 32 + 18 || i === 3 * 32 + 17 ? -1 : t), f.map((t, i) => i === 2 * 32 + 18 || i === 3 * 32 + 17 ? -1 : t));
  const l5 = fix => map(K.start(roms, 'klad1b', { level: 5, speed: 1, sleep: true, fix }));
  assert.deepStrictEqual(l5(true), l5(false));
});

// «Новые лабиринты» 7 сломан в оригинале (лестница в воду, клад над водой - зал не дорисован): на его месте
// 7-й зал исходного «Клада» (Klad.LEVELS - упакованная карта целиком), во всех режимах.
test('новые лабиринты 7 = седьмой зал исходного «Клада»', () => {
  const map = b => Array.from({ length: 22 * 32 }, (_, i) => b.mem[K.A.MAP + i * 2]);
  for (const sleep of [true, false]) assert.deepStrictEqual(map(K.start(roms, 'klad1b', { level: 7, speed: 1, sleep })), map(K.start(roms, 'klad1', { level: 7, speed: 1, sleep })));
  const l8 = fix => map(K.start(roms, 'klad1b', { level: 8, speed: 1, sleep: true, fix }));
  assert.deepStrictEqual(l8(true), l8(false));
});
