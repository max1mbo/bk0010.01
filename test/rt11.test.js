// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test'), assert = require('node:assert'), fs = require('fs');
const BK = require('../src/bk.js'), DVK = require('../src/rt11.js');
const sav = fs.readFileSync(`${__dirname}/../roms/sp13.sav`);
const sec = (m, s) => m.run(s * BK.CPU_HZ);
const pac = m => { for (let y = 0; y < 24; y++) { const x = m.screen[y].join('').search(/<O>|>O</); if (x >= 0) return { x, y }; } return null; };

test('терминал: VT52-команды и КОИ-7', () => {
  const m = new DVK(new Uint8Array(1024));
  for (const c of '\x1bY%(AB\x0ezdrawstwuj\x0f!') m.out(c.charCodeAt(0));
  assert.equal(m.screen[5].join('').trimEnd(), ' '.repeat(8) + 'ABЗДРАВСТВУЙ!');
  for (const c of '\x1bH\x1bJ') m.out(c.charCodeAt(0));
  assert.equal(m.text().trim(), '');
});

test('SP13: доска почёта, «Д» - игра, «4» - влево', () => {
  const m = new DVK(sav);
  sec(m, 4);
  assert.match(m.text(), /ДОСКА ПОЧЕТА/); assert.match(m.text(), /НАЧНЕМ \?/);
  m.key('D'.charCodeAt(0)); sec(m, 4);
  const p0 = pac(m); assert.ok(p0, 'пакман на экране\n' + m.text());
  for (let i = 0; i < 2; i++) { m.key('4'.charCodeAt(0)); sec(m, 0.125); }
  const p1 = pac(m); assert.ok(p1 && p1.y === p0.y && p1.x < p0.x, `ушёл влево: ${JSON.stringify(p0)} -> ${JSON.stringify(p1)}`);
  assert.deepEqual([...m.unknown], []);
});
