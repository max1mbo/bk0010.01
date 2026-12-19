// SPDX-License-Identifier: AGPL-3.0-or-later
// ДВК с RT-11 в миниатюре: процессор из bk.js, ОЗУ до 0o160000, программные запросы RT-11 (EMT)
// и терминал 15ИЭ-00-013 на 24x80: команды VT52 (ESC Y, H, J, K, A-D) и русские буквы КОИ-7 после SO.
// Программа .SAV грузится как есть с адреса 0; начальный адрес в слове 0o40, стек в 0o42.
// Вывод идёт со скоростью линии (9600 бод), как на настоящем терминале: от этого зависит темп игр.
(function (root) {
'use strict';
const BK = typeof module !== 'undefined' ? require('./bk.js') : root.BK;
const KOI7 = 'ЮАБЦДЕФГХИЙКЛМНОПЯРСТУЖВЬЫЗШЭЩЧ';   // коды 0o140..0o176 после SO; 0o100..0o136 - строчные
const COLS = 80, ROWS = 24, TOP = 0o160000;

class DVK extends BK {
  constructor(sav, { baud = 9600 } = {}) {
    super(new Uint8Array(0));
    this.mem.fill(0); this.mem.set(sav.subarray(0, Math.min(sav.length, TOP)), 0);
    this.charCycles = Math.round(BK.CPU_HZ * 10 / baud);
    this.screen = Array.from({ length: ROWS }, () => Array(COLS).fill(' '));
    this.x = 0; this.y = 0; this.esc = ''; this.so = false; this.input = []; this.txFree = 0; this.exited = false; this.unknown = new Set();
    this.r[7] = this.rw(0o40); this.r[6] = this.rw(0o42) || 0o1000; this.psw = 0;
  }
  key(code) { if (this.input.length < 16) this.input.push(code & 127); }
  // ---- шина: ОЗУ и регистры терминала (DL11 на 177560) ----
  rw(a) { a &= 0xfffe; return a < TOP ? this.mem[a] | this.mem[a + 1] << 8 : this.io(a); }
  rb(a) { if (a < TOP) return this.mem[a]; const w = this.io(a & 0xfffe); return a & 1 ? w >> 8 : w & 255; }
  ww(a, v) { a &= 0xfffe; if (a < TOP) { this.mem[a] = v; this.mem[a + 1] = v >> 8; } else this.iow(a, v); }
  wb(a, v) { if (a < TOP) this.mem[a] = v; else this.iow(a & 0xfffe, v & 255); }
  io(a) {
    switch (a) {
      case 0o177560: return this.input.length ? 0o200 : 0;
      case 0o177562: return this.input.shift() || 0;
      case 0o177564: return this.cycles >= this.txFree ? 0o200 : 0;
      default: this.unknown.add('чтение ' + a.toString(8)); return 0;
    }
  }
  iow(a, v) {
    if (a === 0o177566) { this.txFree = Math.max(this.cycles, this.txFree) + this.charCycles; return this.out(v & 127); }
    if (a === 0o177560 || a === 0o177564 || a === 0o177546) return;
    this.unknown.add('запись ' + a.toString(8));
  }
  // вывод с ожиданием линии: программа стоит, пока символ уходит в терминал
  tty(c) { this.cycles = Math.max(this.cycles, this.txFree); this.txFree = this.cycles + this.charCycles; this.out(c); }
  // ---- терминал ----
  out(c) {
    if (this.esc) {
      this.esc += String.fromCharCode(c);
      if (this.esc[1] === 'Y') {
        if (this.esc.length < 4) return;
        this.y = Math.min(ROWS - 1, Math.max(0, this.esc.charCodeAt(2) - 32)); this.x = Math.min(COLS - 1, Math.max(0, this.esc.charCodeAt(3) - 32));
      } else switch (this.esc[1]) {
        case 'H': this.x = this.y = 0; break;
        case 'J': for (let y = this.y; y < ROWS; y++) this.screen[y].fill(' ', y === this.y ? this.x : 0); break;
        case 'K': this.screen[this.y].fill(' ', this.x); break;
        case 'A': this.y = Math.max(0, this.y - 1); break;
        case 'B': this.y = Math.min(ROWS - 1, this.y + 1); break;
        case 'C': this.x = Math.min(COLS - 1, this.x + 1); break;
        case 'D': this.x = Math.max(0, this.x - 1); break;
      }
      this.esc = ''; return;
    }
    switch (c) {
      case 27: this.esc = '\x1b'; return;
      case 13: this.x = 0; return;
      case 10: if (this.y < ROWS - 1) this.y++; else { this.screen.shift(); this.screen.push(Array(COLS).fill(' ')); } return;
      case 8: if (this.x) this.x--; return;
      case 9: this.x = Math.min(COLS - 1, (this.x + 8) & ~7); return;
      case 14: this.so = true; return;
      case 15: this.so = false; return;
      case 12: for (const row of this.screen) row.fill(' '); this.x = this.y = 0; return;
      case 7: this.bell = (this.bell || 0) + 1; return;
    }
    if (c < 32 || c === 127) return;
    this.screen[this.y][this.x] = this.so && c >= 0o140 ? KOI7[c - 0o140] : this.so && c >= 0o100 ? KOI7[c - 0o100].toLowerCase() : String.fromCharCode(c);
    if (this.x < COLS - 1) this.x++;
  }
  text() { return this.screen.map(r => r.join('').trimEnd()).join('\n'); }
  // ---- программные запросы RT-11 ----
  trap(vec) {
    if (vec !== 0o30) return super.trap(vec);
    const code = this.mem[(this.r[7] - 2) & 0xffff], r = this.r; this.c = 0; this.cycles += 100;
    switch (code) {
      case 0o340:                                            // .TTYIN; без символа ждём, если не взведён бит 0o100 в JSW
        if (this.input.length) { r[0] = this.input.shift(); return; }
        this.c = 1; if (!(this.rw(0o44) & 0o100)) { r[7] -= 2; this.cycles += 1000; }
        return;
      case 0o341: this.tty(r[0] & 127); return;              // .TTYOUT
      case 0o351: {                                          // .PRINT: до 0 (с переводом строки) или 0o200
        let a = r[0], b;
        while ((b = this.mem[a++ & 0xffff]) !== 0 && b !== 0o200) this.tty(b & 127);
        if (b === 0) { this.tty(13); this.tty(10); }
        return;
      }
      case 0o350: this.exited = true; this.waiting = true; return;   // .EXIT
      case 0o354: if (r[0] > TOP - 2) r[0] = TOP - 2; return;         // .SETTOP
      case 0o346: case 0o347: case 0o352: case 0o353: case 0o355: case 0o357: return;
      case 0o374:
        if (r[0] >> 8 === 0o12) { const d = new Date(); r[0] = (d.getMonth() + 1) << 10 | d.getDate() << 5 | (86 - 72); }   // .DATE, год 1986
        return;
      case 0o375: {
        const area = r[0], f = this.mem[area + 1];
        if (f === 0o21) { const t = Math.floor(this.cycles / (BK.CPU_HZ / 50)) + 50 * 3600 * 10, p = this.rw(area + 2); this.ww(p, t / 65536 | 0); this.ww(p + 2, t & 0xffff); return; }   // .GTIM
        if (f === 0o24) { const p = this.rw(area + 2); this.cycles += (this.rw(p) * 65536 + this.rw(p + 2)) * BK.CPU_HZ / 50; return; }   // .TWAIT
        if (f <= 2 || f === 0o10 || f === 0o11) { this.c = 1; this.mem[0o52] = 1; return; }   // файлов нет: .LOOKUP, .ENTER, .READ, .WRITE
        this.unknown.add('EMT 375/' + f.toString(8)); return;
      }
    }
    this.unknown.add('EMT ' + code.toString(8));
  }
}
DVK.COLS = COLS; DVK.ROWS = ROWS;
if (typeof module !== 'undefined') module.exports = DVK; else root.DVK = DVK;
})(this);
