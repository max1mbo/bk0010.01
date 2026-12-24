// SPDX-License-Identifier: AGPL-3.0-or-later
// node build.js - собирает сайт в dist/: выбор игры, klad/ (и klad/edit/ - редактор лабиринтов), tetris/, tower/ и maze/ (Клад и Тетрис - на ядре wasm, Лабиринт - на JS: DVK наследует BK)
const fs = require('fs'), r = f => fs.readFileSync(`${__dirname}/${f}`);
const b64 = files => JSON.stringify(Object.fromEntries(Object.entries(files).map(([k, f]) => [k, r('roms/' + f).toString('base64')])));
const inline = (page, parts) => Object.entries(parts).reduce((h, [k, v]) => h.replace(k, () => v), r(page).toString());
// Ядро БК: wasm из rust/ (cargo build --release --lib --target wasm32-unknown-unknown в rust/), запасное - src/bk.js.
// ?js в адресе страницы - ядро JS (для сравнения); без WebAssembly или при ошибке - тоже JS.
const WASM = 'rust/target/wasm32-unknown-unknown/release/bkcore.wasm';
if (!fs.existsSync(`${__dirname}/${WASM}`)) throw new Error(`нет ${WASM}: cd rust && cargo build --release --lib --target wasm32-unknown-unknown`);
const bkw = () => `${r('src/bk.js')}\n${r('src/bk-wasm.js')}\n(function (root) {
  if (/[?&]js(&|$)/.test(location.search) || typeof WebAssembly === 'undefined') { console.log('БК: ядро JS'); return; }
  try {
    const b = Uint8Array.from(atob('${r(WASM).toString('base64')}'), c => c.charCodeAt(0));
    root.BK = root.BKW.init(b); console.log('БК: ядро wasm');
  } catch (e) { console.warn('БК: wasm не поднялся, ядро JS', e); }
})(this);`;
// Предзагруженные наборы залов (docs/editor.md): data/mazes/*.json - как их скачивает редактор.
const MAZES = () => JSON.stringify(fs.readdirSync(`${__dirname}/data/mazes`).filter(f => f.endsWith('.json')).sort().map(f => JSON.parse(r(`data/mazes/${f}`))));
const out = (f, html) => { fs.mkdirSync(`${__dirname}/dist/${f}`.replace(/\/[^/]*$/, ''), { recursive: true }); fs.writeFileSync(`${__dirname}/dist/${f}`, html); console.log(f, html.length, 'байт'); };
out('klad/index.html', inline('src/page.html', {
  '/*I18N*/': r('src/i18n.js'), '/*TOUCH*/': r('src/touch.js'), '/*BK*/': bkw(), '/*AUDIO*/': r('src/bkaudio.js'), '/*KLAD*/': r('src/klad.js'), '/*KLADAI*/': r('src/klad-ai.js'), '/*HD*/': r('src/hd.js'), '/*PLANS*/{}': r('src/klad-plans.json').toString().trim(), '/*MAZES*/[]': MAZES(),
  '/*ROMS*/{}': b64({ monitor: 'monitor.rom', klad1: 'klad1.bin', klad1b: 'klad1b.bin', klad2: 'klad2.bin', klad3: 'klad3.bin' }) }));
out('klad/edit/index.html', inline('src/edit.html', {
  '/*I18N*/': r('src/i18n.js'), '/*BK*/': bkw(), '/*KLAD*/': r('src/klad.js'), '/*HD*/': r('src/hd.js'), '/*MAZES*/[]': MAZES(),
  '/*ROMS*/{}': b64({ monitor: 'monitor.rom', klad1: 'klad1.bin', klad1b: 'klad1b.bin' }) }));
out('tetris/index.html', inline('src/tetris.html', {
  '/*I18N*/': r('src/i18n.js'), '/*TOUCH*/': r('src/touch.js'), '/*BK*/': bkw(), '/*AUDIO*/': r('src/bkaudio.js'), '/*TETRIS*/': r('src/tetris.js'), '/*VIEW*/': r('src/tetris-view.js'),
  '/*ROMS*/{}': b64({ monitor: 'monitor.rom', tetris: 'tetris.bin' }) }));
out('tower/index.html', inline('src/tower.html', {
  '/*I18N*/': r('src/i18n.js'), '/*TOUCH*/': r('src/touch.js'), '/*AUDIO*/': r('src/bkaudio.js'), '/*TOWER*/': r('src/tower.js'), '/*VIEW*/': r('src/tower-view.js'),
  '/*ROMS*/{}': b64({ monitor: 'monitor.rom' }) }));
out('maze/index.html', inline('src/maze.html', {
  '/*I18N*/': r('src/i18n.js'), '/*TOUCH*/': r('src/touch.js'), '/*BK*/': r('src/bk.js'), '/*AUDIO*/': r('src/bkaudio.js'), '/*RT11*/': r('src/rt11.js'), '/*MAZE*/': r('src/maze.js'), '/*VIEW*/': r('src/maze-view.js'),
  '/*ROMS*/{}': b64({ monitor: 'monitor.rom', sp13: 'sp13.sav' }) }));
out('index.html', inline('src/index.html', { '/*I18N*/': r('src/i18n.js') }));
