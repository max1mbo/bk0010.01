// SPDX-License-Identifier: AGPL-3.0-or-later
// node test/shot.js игра каталог "сек:клавиша[:держать]" ... - сценарий без браузера, PNG каждые N секунд
const fs = require('fs'), zlib = require('zlib'), path = require('path');
const BK = require('../src/bk.js'), R = path.join(__dirname, '../roms/');
function png(file, buf) {
  const raw = Buffer.alloc(256 * 769);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) raw.writeUIntBE(buf[y * 256 + x], y * 769 + 1 + x * 3, 3);
  const ch = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(8); o.writeUInt32BE(d.length); o.writeUInt32BE(zlib.crc32(b), 4); return Buffer.concat([o.subarray(0, 4), b, o.subarray(4)]); };
  const h = Buffer.alloc(13); h.writeUInt32BE(256); h.writeUInt32BE(256, 4); h[8] = 8; h[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), ch('IHDR', h), ch('IDAT', zlib.deflateSync(raw)), ch('IEND', Buffer.alloc(0))]));
}
module.exports = { png, R, PAL: [0, 0x0000ff, 0x00ff00, 0xff0000] };
if (require.main === module) {
  const [game, dir, every, total, ...ev] = process.argv.slice(2);
  const bk = BK.boot(fs.readFileSync(R + 'monitor.rom'), fs.readFileSync(R + game + '.bin'));
  const evs = ev.map(e => { const [t, k, h] = e.split(':'); return { t: +t, k: BK.KEY[k] ?? k.charCodeAt(0), h: +(h || 0.1) }; });
  const buf = new Uint32Array(65536);
  for (let f = 0; f <= total * 50; f++) {
    const t = f / 50; let down = false;
    for (const e of evs) { if (f === Math.round(e.t * 50)) bk.key(e.k); if (t >= e.t && t < e.t + e.h) down = true; }
    bk.keyDown = down;
    if (f % Math.round(every * 50) === 0) { bk.render(buf, module.exports.PAL); png(`${dir}/${game}-${String(t).padStart(5, '0')}.png`, buf); }
    bk.run(BK.CPU_HZ / 50);
  }
  console.log('PC', bk.r[7].toString(8), 'SP', bk.r[6].toString(8));
}
