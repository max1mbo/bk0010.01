// SPDX-License-Identifier: AGPL-3.0-or-later
// Электроника БК-0010 на ядре из rust/ (wasm) с интерфейсом src/bk.js: mem и r - окна в память wasm,
// поля машины - свойства экземпляра (for..in в снимках бота видит их, как у BK), step можно подменить.
// BKW.init(bytes) -> класс BK; в node BKW.node() грузит rust/target/.../bkcore.wasm.
(function (root) {
'use strict';
const CPU_HZ = 3000000;
const FIELDS = ['n', 'z', 'v', 'c', 'pri', 'tbit', 'cycles', 'keyMask', 'keyReady', 'keyCode', 'keyDown', 'irqKey',
  'scroll', 'speaker', 'sysWrite', 'tLimit', 'tCount', 'tCsr', 'tBase', 'waiting', 'romEnd'];
const BOOL = new Set(['keyDown', 'irqKey', 'waiting']);
const BUS = new Error('bus');
const KEY = { left: 0o10, right: 0o31, up: 0o32, down: 0o33, rus: 0o16, lat: 0o17, enter: 0o12 };

function init(bytes) {
  const W = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports;
  let gen = 0, buf = W.memory.buffer;
  // Память wasm растёт при новых машинах - старые окна отцепляются, их надо пересоздать.
  const grew = () => { if (W.memory.buffer !== buf) { buf = W.memory.buffer; gen++; } };
  const copyIn = bytes => { const p = W.bk_alloc(bytes.length || 1); grew(); new Uint8Array(buf, p, bytes.length).set(bytes); return p; };
  const scratch = { out: 0, pal: 0 };
  const free = typeof FinalizationRegistry !== 'undefined' ? new FinalizationRegistry(h => W.bk_free(h)) : null;
  const hidden = (o, k, v) => Object.defineProperty(o, k, { value: v, writable: true, enumerable: false });

  class BK {
    constructor(rom, h) {
      if (!h) { const p = copyIn(rom); h = W.bk_new(p, rom.length); W.bk_dealloc(p, rom.length || 1); grew(); }
      hidden(this, '_h', h); hidden(this, '_gen', -1); hidden(this, '_mem', null); hidden(this, '_r', null);
      hidden(this, '_spk', null);
      if (free) free.register(this, h);
      for (let i = 0; i < FIELDS.length; i++) {
        const f = FIELDS[i], b = BOOL.has(f);
        Object.defineProperty(this, f, {
          get: b ? () => W.bk_get(h, i) !== 0 : () => W.bk_get(h, i),
          set: v => W.bk_set(h, i, +v), enumerable: true,
        });
      }
      Object.defineProperty(this, 'mem', { get: () => (this._gen !== gen && this._views(), this._mem), enumerable: true });
      Object.defineProperty(this, 'r', { get: () => (this._gen !== gen && this._views(), this._r), enumerable: true });
      Object.defineProperty(this, 'onSpeaker', {
        get: () => this._spk, set: f => { this._spk = f; W.bk_spk_on(h, f ? 1 : 0); grew(); }, enumerable: false,
      });
    }
    _views() {
      grew();
      this._mem = new Uint8Array(buf, W.bk_mem(this._h), 65536);
      this._r = new Uint16Array(buf, W.bk_regs(this._h), 8);
      this._gen = gen;
    }
    reset() { throw new Error('bk-wasm: reset не перенесён'); }
    loadBin(bytes) {
      const addr = bytes[0] | bytes[1] << 8, len = bytes[2] | bytes[3] << 8;
      this.mem.set(bytes.subarray(4, 4 + len), addr);
      return addr;
    }
    key(code) { W.bk_key(this._h, code); }
    step() { W.bk_step(this._h); }
    run(cycles) {
      // Подменённый step (счётчик вызовов в bot/rules.js) - идём по шагу из JS.
      // Пищалка тогда слышна сразу после своего шага, как в BK.
      if (Object.prototype.hasOwnProperty.call(this, 'step')) {
        const end = this.cycles + cycles;
        while (this.cycles < end) { this.step(); if (this._spk) this._drain(); }
      } else { W.bk_run(this._h, cycles); if (this._spk) this._drain(); }
    }
    _drain() {
      grew();
      const n = W.bk_spk_len(this._h);
      if (!n) return;
      for (let i = 0; i < n; i++) { const x = W.bk_spk_at(this._h, i); if (x >= 0) this._spk(x, 1); else this._spk(-x - 1, 0); }
      W.bk_spk_clear(this._h);
    }
    rw(a) { const v = W.bk_rw(this._h, a); if (v < 0) throw BUS; return v; }
    rb(a) { const v = W.bk_rb(this._h, a); if (v < 0) throw BUS; return v; }
    ww(a, v) { if (W.bk_ww(this._h, a, v) < 0) throw BUS; }
    wb(a, v) { if (W.bk_wb(this._h, a, v) < 0) throw BUS; }
    // Снимок и откат, как у BK: копии окон и значения полей.
    save() {
      const s = {};
      for (const k in this) { const v = this[k]; s[k] = ArrayBuffer.isView(v) ? v.slice() : v; }
      return s;
    }
    load(s) { for (const k in s) { const v = s[k]; if (ArrayBuffer.isView(v)) this[k].set(v); else this[k] = v; } }
    clone() { const c = new BK(null, W.bk_clone(this._h)); grew(); return c; }
    hash() { return W.bk_hash(this._h) >>> 0; }
    render(out, pal) {
      if (!scratch.out) { scratch.out = W.bk_alloc(65536 * 4); scratch.pal = W.bk_alloc(16); grew(); }
      new Uint32Array(buf, scratch.pal, 4).set(pal);
      W.bk_render(this._h, scratch.out, scratch.pal);
      out.set(new Uint32Array(buf, scratch.out, 65536));
    }
  }
  BK.CPU_HZ = CPU_HZ;
  BK.KEY = KEY;
  BK.wasm = true;
  BK.boot = function (rom, game) {
    const p = copyIn(rom), q = copyIn(game), h = W.bk_boot(p, rom.length, q, game.length);
    W.bk_dealloc(p, rom.length || 1); W.bk_dealloc(q, game.length || 1); grew();
    return new BK(null, h);
  };
  // Редактор лабиринтов: снимок «Клада» (rom - монитор, game - klad1.bin) и проверка зала (объект из набора).
  BK.maze = {
    base(rom, game) { const p = copyIn(rom), q = copyIn(game), h = W.mz_base(p, rom.length, q, game.length); W.bk_dealloc(p, rom.length || 1); W.bk_dealloc(q, game.length || 1); grew(); return h; },
    check(base, level) {
      const bytes = new TextEncoder().encode(JSON.stringify(level)), p = copyIn(bytes);
      const n = W.mz_check(base, p, bytes.length); W.bk_dealloc(p, bytes.length || 1); grew();
      return JSON.parse(new TextDecoder().decode(new Uint8Array(buf, W.mz_out(), n)));
    },
  };
  return BK;
}

const BKW = { init, FIELDS };
if (typeof module !== 'undefined') {
  BKW.node = (file = require('path').join(__dirname, '../rust/target/wasm32-unknown-unknown/release/bkcore.wasm')) =>
    init(require('fs').readFileSync(file));
  module.exports = BKW;
} else root.BKW = BKW;
})(this);
