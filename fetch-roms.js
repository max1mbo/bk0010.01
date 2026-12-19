// SPDX-License-Identifier: AGPL-3.0-or-later
// node fetch-roms.js - скачать образы игр, ПЗУ БК-0010 и SP13 для ДВК в roms/ и проверить их суммы.
// Эти программы принадлежат их авторам и в репозиторий не входят.
const fs = require('fs'), zlib = require('zlib'), crypto = require('crypto'), path = require('path');
const CAT = 'https://raw.githubusercontent.com/kalininskiy/bk-catalog/4504ce81b3b554a7255104a14121c04b92cf5c19/bk_games_files/';
const PORT = 'https://raw.githubusercontent.com/prcoder-1/bk0010-klad2-sdl2/09407a825317ab4633fbe8db391ff07799c20a6a/';
const DVK = 'https://hobot.pdp-11.ru/ukdwk_archive/dwkwebcomplekt/DWKGAMES/';
const ROMS = {
  'klad1.bin': { zip: CAT + 'klad5602.zip', name: 'KLAD.BIN', sha: 'a386d2aca17627e6951d42d8e18b41b4cf20c16f6e254de7a9dc0647e0e1efc2' },   // Клад, Баранов Д.Г., 1987
  'klad1b.bin': { zip: CAT + 'klad11e86.zip', name: 'Klad.bin', sha: 'ce2db164039e9530df0203bd0c82b04e1204108c23722d2bb946f221cc7a9e6d' },  // Клад, новые лабиринты
  'klad2.bin': { zip: CAT + 'klad21209.zip', name: 'KLAD2.BIN', sha: '3f8f860f6941ecd3ba5d0b068aae02f7dab1817da9368e32fc398aae572e89b3' },  // Клад-2, 1988
  'klad3.bin': { zip: CAT + 'klad332f8.zip', name: 'Klad3.bin', sha: '98a7861a41f3792df86aa50bd91696793f6498816dad073d5331b43cf68827a5' },  // Клад-3, 1988
  'tetris.bin': { zip: CAT + 'tetris3_9_4_87749f.zip', name: 'TETRIS3.bin', sha: '27e8d84cc43e4dbcb30279f05682f9ea6b72af659dde094e3bacc30e2ef5b2bc' }, // TETRIS 9.4.87, ИФТТ, Рига
  'sp13.sav': { raw: DVK + 'SP13.SAV', sha: '9355ca276038b2a509d61aba727aff4408a61ef355dd0a14162da918c2a53a84' },                             // SP13, пакман для ДВК и RT-11 (авторы неизвестны)
  'monitor.rom': { carray: PORT + 'src/klad2_mon_rom.c', sha: 'c93f3e7d3342f747f6c55a3b5ebb8c1840d3d118e80dc5d274f645dc2b393688' },          // ПЗУ Монитора БК-0010 (017)
};
// Достать один файл из zip-архива (без сторонних библиотек).
function unzip(buf, want) {
  let e = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = buf.readUInt32LE(e + 16);
  for (let n = buf.readUInt16LE(e + 10); n--;) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('latin1', p + 46, p + 46 + nl); p += 46 + nl + el + cl;
    if (name !== want) continue;
    const data = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), raw = buf.subarray(data, data + size);
    return method === 0 ? raw : zlib.inflateRawSync(raw);
  }
  throw new Error(`в архиве нет ${want}`);
}
(async () => {
  const dir = path.join(__dirname, 'roms'); fs.mkdirSync(dir, { recursive: true });
  for (const [file, r] of Object.entries(ROMS)) {
    const res = await fetch(r.zip || r.carray || r.raw); if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    const body = Buffer.from(await res.arrayBuffer());
    let data;
    if (r.zip) data = unzip(body, r.name);
    else if (r.raw) data = body;
    else { const t = body.toString(); data = Buffer.from([...t.slice(t.indexOf('{') + 1, t.lastIndexOf('}')).matchAll(/0x([0-9a-f]{2})/gi)].map(m => parseInt(m[1], 16))); }
    const sha = crypto.createHash('sha256').update(data).digest('hex');
    if (sha !== r.sha) throw new Error(`${file}: сумма не совпала (${sha})`);
    fs.writeFileSync(path.join(dir, file), data); console.log('ok', file, data.length);
  }
})().catch(e => { console.error(e.message); process.exit(1); });
