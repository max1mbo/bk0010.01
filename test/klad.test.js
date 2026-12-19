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
