// SPDX-License-Identifier: AGPL-3.0-or-later
// node build.js - собирает сайт в dist/: выбор игры, klad/ и tetris/
const fs = require('fs'), r = f => fs.readFileSync(`${__dirname}/${f}`);
const b64 = files => JSON.stringify(Object.fromEntries(Object.entries(files).map(([k, f]) => [k, r('roms/' + f).toString('base64')])));
const inline = (page, parts) => Object.entries(parts).reduce((h, [k, v]) => h.replace(k, () => v), r(page).toString());
const out = (f, html) => { fs.mkdirSync(`${__dirname}/dist/${f}`.replace(/\/[^/]*$/, ''), { recursive: true }); fs.writeFileSync(`${__dirname}/dist/${f}`, html); console.log(f, html.length, 'байт'); };
out('klad/index.html', inline('src/page.html', {
  '/*TOUCH*/': r('src/touch.js'), '/*BK*/': r('src/bk.js'), '/*AUDIO*/': r('src/bkaudio.js'), '/*KLAD*/': r('src/klad.js'), '/*KLADAI*/': r('src/klad-ai.js'), '/*HD*/': r('src/hd.js'),
  '/*ROMS*/{}': b64({ monitor: 'monitor.rom', klad1: 'klad1.bin', klad1b: 'klad1b.bin', klad2: 'klad2.bin', klad3: 'klad3.bin' }) }));
out('tetris/index.html', inline('src/tetris.html', {
  '/*TOUCH*/': r('src/touch.js'), '/*BK*/': r('src/bk.js'), '/*AUDIO*/': r('src/bkaudio.js'), '/*TETRIS*/': r('src/tetris.js'), '/*VIEW*/': r('src/tetris-view.js'),
  '/*ROMS*/{}': b64({ monitor: 'monitor.rom', tetris: 'tetris.bin' }) }));
out('tower/index.html', inline('src/tower.html', {
  '/*TOUCH*/': r('src/touch.js'), '/*AUDIO*/': r('src/bkaudio.js'), '/*TOWER*/': r('src/tower.js'), '/*VIEW*/': r('src/tower-view.js'),
  '/*ROMS*/{}': b64({ monitor: 'monitor.rom' }) }));
out('index.html', r('src/index.html').toString());
