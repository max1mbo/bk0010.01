// SPDX-License-Identifier: AGPL-3.0-or-later
// Скорость src/bk.js на тех же записях, что сверяет bkdiff: снимок, журнал вызовов, без хэша.
// node rust/js/bench.js <каталог записи>
const fs = require('fs'), path = require('path');
const BK = require(path.join(__dirname, '../../src/bk.js'));
const FIELDS = ['n', 'z', 'v', 'c', 'pri', 'tbit', 'cycles', 'keyMask', 'keyReady', 'keyCode', 'keyDown', 'irqKey',
  'scroll', 'speaker', 'sysWrite', 'tLimit', 'tCount', 'tCsr', 'tBase', 'waiting', 'romEnd'];
const BOOL = new Set(['keyDown', 'irqKey', 'waiting']);
function load(buf) {
  const b = new BK(new Uint8Array(0)), dv = new DataView(buf.buffer, buf.byteOffset);
  b.mem.set(buf.subarray(0, 65536));
  for (let i = 0; i < 8; i++) b.r[i] = dv.getUint16(65536 + 2 * i, true);
  FIELDS.forEach((f, i) => { const x = dv.getUint32(65552 + 8 * i, true) + dv.getUint32(65556 + 8 * i, true) * 2 ** 32; b[f] = BOOL.has(f) ? !!x : x; });
  return b;
}
const dir = process.argv[2];
let cycles = 0, ms = 0, plans = 0;
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.ops')).sort()) {
  const name = f.slice(0, -4), b = load(fs.readFileSync(`${dir}/${name}.state`)), ops = fs.readFileSync(`${dir}/${f}`);
  const c0 = b.cycles, t = performance.now();
  for (let i = 0; i < ops.length;) {
    const op = ops[i];
    if (op === 1) { b.run(ops.readUInt32LE(i + 1)); i += 9; }
    else if (op === 2) { b.key(ops[i + 1]); i += 2; }
    else { b.keyDown = !!ops[i + 1]; i += 2; }
  }
  ms += performance.now() - t; cycles += b.cycles - c0; plans++;
}
console.log(`js: планов ${plans}, тактов ${(cycles / 1e6).toFixed(0)} млн, ${(ms / 1000).toFixed(2)} с, ${(cycles / ms / 1e3).toFixed(1)} МГц`);
