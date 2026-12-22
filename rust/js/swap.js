// SPDX-License-Identifier: AGPL-3.0-or-later
// Подмена src/bk.js на wasm-ядро для всех, кроме src/rt11.js (он наследует класс BK из JS):
// NODE_OPTIONS="--require $PWD/rust/js/swap.js" node --test test/
const Module = require('module'), path = require('path');
const BK_JS = path.join(__dirname, '../../src/bk.js');
const BK = require('../../src/bk-wasm.js').node();
const load0 = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent && parent.filename && !parent.filename.endsWith('rt11.js')) {
    let f; try { f = Module._resolveFilename(request, parent, isMain); } catch { f = null; }
    if (f === BK_JS) return BK;
  }
  return load0.apply(this, arguments);
};
