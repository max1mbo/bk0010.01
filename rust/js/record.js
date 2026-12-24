// SPDX-License-Identifier: AGPL-3.0-or-later
// Запись для сверки Rust-ядра с src/bk.js: для каждого плана из src/klad-plans.json -
// снимок машины после K.start и журнал вызовов key / keyDown / run с хэшем после каждого run.
// node rust/js/record.js <каталог> [набор-уровень ...]
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '../..');
const BK = require(`${ROOT}/src/bk.js`), K = require(`${ROOT}/src/klad.js`);
const rom = f => fs.readFileSync(`${ROOT}/roms/${f}`);
const roms = { monitor: rom('monitor.rom'), klad1: rom('klad1.bin'), klad1b: rom('klad1b.bin'), klad2: rom('klad2.bin'), klad3: rom('klad3.bin') };
const PLANS = JSON.parse(fs.readFileSync(`${ROOT}/src/klad-plans.json`, 'utf8'));
const MOVES = [null, 'right', 'left', 'up', 'down', 'lat', 'rus'];
const FIELDS = ['n', 'z', 'v', 'c', 'pri', 'tbit', 'cycles', 'keyMask', 'keyReady', 'keyCode', 'keyDown', 'irqKey',
  'scroll', 'speaker', 'sysWrite', 'tLimit', 'tCount', 'tCsr', 'tBase', 'waiting', 'romEnd'];

const u64 = (dv, o, x) => { x = +x; dv.setUint32(o, x % 2 ** 32, true); dv.setUint32(o + 4, Math.floor(x / 2 ** 32), true); };
function dump(b) {
  const buf = new Uint8Array(65536 + 16 + 8 * FIELDS.length), dv = new DataView(buf.buffer);
  buf.set(b.mem);
  for (let i = 0; i < 8; i++) dv.setUint16(65536 + 2 * i, b.r[i], true);
  FIELDS.forEach((f, i) => u64(dv, 65552 + 8 * i, b[f]));
  return buf;
}
function hash(b) {
  let h = 0x811c9dc5;
  const eat = x => { h ^= x; h = Math.imul(h, 16777619) >>> 0; };
  for (let i = 0; i < 0o100000; i++) eat(b.mem[i]);
  for (let i = 0; i < 8; i++) { eat(b.r[i] & 255); eat(b.r[i] >> 8); }
  const t = new DataView(new ArrayBuffer(8));
  for (const f of FIELDS) { u64(t, 0, b[f]); for (let i = 0; i < 8; i++) eat(t.getUint8(i)); }
  return h >>> 0;
}
// Журнал: 1 run(u32 тактов, u32 хэш), 2 key(u8), 3 keyDown(u8).
function recorder(b) {
  const out = [];
  const run = b.run.bind(b), key = b.key.bind(b);
  let down = b.keyDown;
  b.run = n => { run(n); out.push(1, n, hash(b)); };
  b.key = c => { key(c); out.push(2, c); };
  Object.defineProperty(b, 'keyDown', { get: () => down, set: v => { down = v; out.push(3, v ? 1 : 0); }, configurable: true });
  return () => {
    const bytes = [];
    for (let i = 0; i < out.length;) {
      const t = out[i++]; bytes.push(t);
      if (t === 1) { const n = out[i++], h = out[i++]; for (const x of [n, h]) for (let k = 0; k < 4; k++) bytes.push(x >>> 8 * k & 255); }
      else bytes.push(out[i++]);
    }
    return Uint8Array.from(bytes);
  };
}
// keyDown - обычное поле: снимок и hash читают его через b[f], а записи ловит recorder.

const dir = process.argv[2], only = process.argv.slice(3);
fs.mkdirSync(dir, { recursive: true });
// Загрузка: монитор + игра, состояние после BK.boot - Rust повторяет boot сам.
for (const g of ['klad1', 'klad1b', 'klad2', 'klad3']) fs.writeFileSync(`${dir}/boot-${g}.bin`, dump(BK.boot(roms.monitor, roms[g])));
let n = 0;
for (const [set, plans] of Object.entries(PLANS)) for (const [lv, plan] of Object.entries(plans)) {
  const name = `${set}-${lv}`;
  if (only.length && !only.includes(name)) continue;
  const [game, mod] = set.split('-'), level = +lv;
  const b = K.start(roms, game, { level, speed: 1, sleep: mod !== 'walk' && mod !== 'allwalk' });
  fs.writeFileSync(`${dir}/${name}.state`, dump(b));
  const fin = recorder(b);
  for (const [k, hold, wait] of plan) {
    if (k) { b.key(BK.KEY[MOVES[k]]); b.keyDown = true; }
    for (let i = 0; i < hold; i++) b.run(30000);
    b.keyDown = false;
    for (let i = 0; i < wait; i++) b.run(30000);
  }
  fs.writeFileSync(`${dir}/${name}.ops`, fin());
  n++;
}
console.log(`записано планов: ${n}`);
