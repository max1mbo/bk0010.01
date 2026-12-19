// SPDX-License-Identifier: AGPL-3.0-or-later
// Электроника БК-0010: К1801ВМ1 (PDP-11), экран, клавиатура, таймер, пищалка.
(function (root) {
'use strict';
const CPU_HZ = 3000000;
// Приблизительные добавки к времени команды за режим адресации, в тактах.
const T_SRC = [0, 12, 12, 20, 12, 20, 20, 28];
const T_DST = [0, 16, 16, 24, 16, 24, 24, 32];
class BusError extends Error {}
const BUS = new BusError('bus');

class BK {
  constructor(rom) {
    this.mem = new Uint8Array(65536);
    this.mem.set(rom, 0o100000);
    this.romEnd = 0o100000 + rom.length;
    this.r = new Uint16Array(8);
    this.onSpeaker = null;          // (cycles, level)
    this.reset();
  }
  reset() {
    this.mem.fill(0, 0, 0o100000);
    this.n = this.z = this.v = this.c = 0;
    this.pri = 0; this.tbit = 0;
    this.cycles = 0;
    this.keyMask = 0; this.keyReady = 0; this.keyCode = 0; this.keyDown = false;
    this.irqKey = false;
    this.scroll = 0o1330; this.speaker = 0; this.sysWrite = 0;
    this.tLimit = 0; this.tCount = 0; this.tCsr = 0; this.tBase = 0;
    this.waiting = false;
    this.r[7] = 0o100000; this.r[6] = 0o1000;
  }
  loadBin(bytes) {
    const addr = bytes[0] | bytes[1] << 8, len = bytes[2] | bytes[3] << 8;
    this.mem.set(bytes.subarray(4, 4 + len), addr);
    return addr;
  }
  // ---- клавиатура ----
  key(code) {
    this.keyCode = code & 0o177; this.keyReady = 1;
    if (!this.keyMask) this.irqKey = true;
  }
  // ---- таймер ----
  timerSync() {
    if (!(this.tCsr & 0o20)) { this.tBase = this.cycles; return; }
    const div = 128 * (this.tCsr & 0o40 ? 16 : 1) * (this.tCsr & 0o100 ? 4 : 1);
    let k = Math.floor((this.cycles - this.tBase) / div);
    if (k <= 0) return;
    this.tBase += k * div;
    if (this.tCsr & 2) { this.tCount = (this.tCount - k) & 0xffff; return; }
    const cur = this.tCount || 65536;
    if (k < cur) { this.tCount = cur - k; return; }
    if (this.tCsr & 4) this.tCsr |= 0o200;
    if (this.tCsr & 8) { this.tCsr &= ~0o20; this.tCount = this.tLimit; return; }
    this.tCount = (this.tLimit || 65536) - (k - cur) % (this.tLimit || 65536);
    this.tCount &= 0xffff;
  }
  // ---- шина ----
  ioRead(a) {
    switch (a) {
      case 0o177660: return this.keyMask << 6 | this.keyReady << 7;
      case 0o177662: this.keyReady = 0; return this.keyCode;
      case 0o177664: return this.scroll;
      case 0o177706: return this.tLimit;
      case 0o177710: this.timerSync(); return this.tCount;
      case 0o177712: this.timerSync(); return this.tCsr | 0o177400;
      case 0o177714: return 0;
      case 0o177716: {
        const v = 0o100000 | 0o200 | (this.keyDown ? 0 : 0o100) | this.sysWrite;
        this.sysWrite = 0; return v;
      }
      case 0o177700: case 0o177702: case 0o177704: return 0;
    }
    throw BUS;
  }
  ioWrite(a, v) {
    switch (a) {
      case 0o177660: this.keyMask = v >> 6 & 1; return;
      case 0o177662: return;
      case 0o177664: this.scroll = v & 0o1377; return;
      case 0o177706: this.tLimit = v; return;
      case 0o177710: return;
      case 0o177712:
        this.timerSync(); this.tCsr = v & 0o377; this.tCount = this.tLimit;
        this.tBase = this.cycles; return;
      case 0o177714: return;
      case 0o177716: {
        this.sysWrite = 4;
        const s = v >> 6 & 1;
        if (s !== this.speaker) { this.speaker = s; if (this.onSpeaker) this.onSpeaker(this.cycles, s); }
        return;
      }
      case 0o177700: case 0o177702: case 0o177704: return;
    }
    throw BUS;
  }
  rw(a) {
    a &= 0xfffe;
    if (a < this.romEnd) return this.mem[a] | this.mem[a + 1] << 8;
    return this.ioRead(a);
  }
  rb(a) {
    if (a < this.romEnd) return this.mem[a];
    const w = this.ioRead(a & 0xfffe);
    return a & 1 ? w >> 8 : w & 255;
  }
  ww(a, v) {
    a &= 0xfffe;
    if (a < 0o100000) { this.mem[a] = v; this.mem[a + 1] = v >> 8; return; }
    if (a < this.romEnd) throw BUS;
    this.ioWrite(a, v);
  }
  wb(a, v) {
    if (a < 0o100000) { this.mem[a] = v; return; }
    if (a < this.romEnd) throw BUS;
    this.ioWrite(a & 0xfffe, a & 1 ? (v & 255) << 8 : v & 255);
  }
  // ---- процессор ----
  get psw() { return this.pri << 7 | this.tbit << 4 | this.n << 3 | this.z << 2 | this.v << 1 | this.c; }
  set psw(w) {
    this.pri = w >> 7 & 1; this.tbit = w >> 4 & 1;
    this.n = w >> 3 & 1; this.z = w >> 2 & 1; this.v = w >> 1 & 1; this.c = w & 1;
  }
  push(v) { this.r[6] -= 2; this.ww(this.r[6], v); }
  pop() { const v = this.rw(this.r[6]); this.r[6] += 2; return v; }
  trap(vec) {
    const p = this.psw, pc = this.r[7];
    this.push(p); this.push(pc);
    this.r[7] = this.rw(vec); this.psw = this.rw(vec + 2);
    this.cycles += 68;
  }
  ea(spec, byte) {                    // адрес операнда для режимов 1..7
    const m = spec >> 3 & 7, n = spec & 7, r = this.r;
    let a;
    switch (m) {
      case 1: return r[n];
      case 2: a = r[n]; r[n] += byte && n < 6 ? 1 : 2; return a;
      case 3: a = r[n]; r[n] += 2; return this.rw(a);
      case 4: r[n] -= byte && n < 6 ? 1 : 2; return r[n];
      case 5: r[n] -= 2; return this.rw(r[n]);
      case 6: a = this.rw(r[7]); r[7] += 2; return a + r[n] & 0xffff;
      case 7: a = this.rw(r[7]); r[7] += 2; return this.rw(a + r[n] & 0xffff);
    }
  }
  br(op) { const o = op & 255; this.r[7] += (o > 127 ? o - 256 : o) * 2; }

  step() {
    if (this.irqKey && !this.pri) {
      this.irqKey = false; this.waiting = false; this.trap(0o60); return;
    }
    if (this.waiting) { this.cycles += 16; return; }
    const tb = this.tbit;
    try { this.exec(); } catch (e) {
      if (!(e instanceof BusError)) throw e;
      this.trap(4); return;
    }
    if (tb && this.tbit) this.trap(0o14);
  }

  exec() {
    const r = this.r, op = this.rw(r[7]);
    r[7] += 2; this.cycles += 12;
    const top = op >> 12 & 7, byte = op >> 15;
    if (top >= 1 && top <= 6) return this.two(op, top, byte);
    if (top === 7) {
      if (byte) return this.trap(0o10);
      const n = op >> 6 & 7;
      if ((op & 0o177000) === 0o074000) {           // XOR
        let v; const d = op & 63; this.cycles += T_DST[d >> 3];
        if (d < 8) { v = r[d] ^= r[n]; } else { const a = this.ea(d, 0); v = this.rw(a) ^ r[n]; this.ww(a, v); }
        this.n = v >> 15; this.z = +(v === 0); this.v = 0; return;
      }
      if ((op & 0o177000) === 0o077000) {           // SOB
        this.cycles += 8; r[n]--; if (r[n]) r[7] -= (op & 63) * 2; return;
      }
      return this.trap(0o10);
    }
    const hi = op >> 8;                              // ветвления
    const N = this.n, Z = this.z, V = this.v, C = this.c;
    let take = -1;
    switch (hi) {
      case 0x01: take = 1; break;
      case 0x02: take = +!Z; break;
      case 0x03: take = Z; break;
      case 0x04: take = +(N === V); break;
      case 0x05: take = +(N !== V); break;
      case 0x06: take = +(!Z && N === V); break;
      case 0x07: take = +(Z || N !== V); break;
      case 0x80: take = +!N; break;
      case 0x81: take = N; break;
      case 0x82: take = +(!C && !Z); break;
      case 0x83: take = +(C || Z); break;
      case 0x84: take = +!V; break;
      case 0x85: take = V; break;
      case 0x86: take = +!C; break;
      case 0x87: take = C; break;
      case 0x88: return this.trap(0o30);
      case 0x89: return this.trap(0o34);
    }
    if (take >= 0) { this.cycles += 4; if (take) this.br(op); return; }
    const d = op & 63;
    if ((op & 0o177000) === 0o004000) {              // JSR
      if (d < 8) return this.trap(4);
      const a = this.ea(d, 0), n = op >> 6 & 7;
      this.push(r[n]); r[n] = r[7]; r[7] = a; this.cycles += 20 + T_SRC[d >> 3]; return;
    }
    if (hi === 0) {
      const g = op >> 6;
      if (g === 1) { if (d < 8) return this.trap(4); r[7] = this.ea(d, 0); this.cycles += T_SRC[d >> 3]; return; }
      if (g === 3) {                                  // SWAB
        this.cycles += T_DST[d >> 3];
        const a = d < 8 ? -1 : this.ea(d, 0), x = a < 0 ? r[d] : this.rw(a);
        const v = (x << 8 | x >> 8) & 0xffff;
        if (a < 0) r[d] = v; else this.ww(a, v);
        this.n = v >> 7 & 1; this.z = +((v & 255) === 0); this.v = this.c = 0; return;
      }
      if (g === 2) {
        if (op < 0o210) { const n = op & 7; r[7] = r[n]; r[n] = this.pop(); this.cycles += 20; return; }
        if (op >= 0o240) {
          const s = op >> 4 & 1;
          if (op & 8) this.n = s; if (op & 4) this.z = s; if (op & 2) this.v = s; if (op & 1) this.c = s;
          return;
        }
        return this.trap(0o10);
      }
      switch (op) {
        case 0: return this.trap(4);                  // HALT
        case 1: this.waiting = true; return;          // WAIT
        case 2: case 6: r[7] = this.pop(); this.psw = this.pop(); this.cycles += 28; return; // RTI/RTT
        case 3: return this.trap(0o14);
        case 4: return this.trap(0o20);
        case 5: this.cycles += 100; return;           // RESET
      }
      return this.trap(0o10);
    }
    return this.one(op, byte, d);
  }

  two(op, top, byte) {
    const r = this.r, s = op >> 6 & 63, d = op & 63;
    this.cycles += T_SRC[s >> 3] + T_DST[d >> 3];
    if (top === 6) {                                  // ADD / SUB
      const x = s < 8 ? r[s] : this.rw(this.ea(s, 0));
      const a = d < 8 ? -1 : this.ea(d, 0), y = a < 0 ? r[d] : this.rw(a);
      let v;
      if (byte) {
        v = y - x & 0xffff; this.c = +(y < x); this.v = ((y ^ x) & (y ^ v)) >> 15 & 1;
      } else {
        v = y + x & 0xffff; this.c = +(y + x > 0xffff); this.v = (~(y ^ x) & (y ^ v)) >> 15 & 1;
      }
      if (a < 0) r[d] = v; else this.ww(a, v);
      this.n = v >> 15; this.z = +(v === 0); return;
    }
    const sh = byte ? 7 : 15, mask = byte ? 0xff : 0xffff;
    const x = s < 8 ? r[s] & mask : byte ? this.rb(this.ea(s, 1)) : this.rw(this.ea(s, 0));
    const a = d < 8 ? -1 : this.ea(d, byte);
    let v;
    if (top === 1) {                                  // MOV
      if (a < 0) r[d] = byte ? x << 24 >> 24 : x;
      else if (byte) this.wb(a, x); else this.ww(a, x);
      v = x;
      this.v = 0;
    } else {
      const y = a < 0 ? r[d] & mask : byte ? this.rb(a) : this.rw(a);
      if (top === 2) {                                // CMP
        v = x - y & mask; this.c = +(x < y); this.v = ((x ^ y) & (x ^ v)) >> sh & 1;
      } else {
        this.v = 0;
        if (top === 3) v = x & y;                     // BIT
        else {
          v = top === 4 ? y & ~x & mask : y | x;      // BIC / BIS
          if (a < 0) r[d] = byte ? r[d] & 0xff00 | v : v;
          else if (byte) this.wb(a, v); else this.ww(a, v);
        }
      }
    }
    this.n = v >> sh & 1; this.z = +(v === 0);
  }

  one(op, byte, d) {
    const r = this.r, f = op >> 6 & 0o777;
    const sh = byte ? 7 : 15, mask = byte ? 0xff : 0xffff, top = 1 << sh;
    if (f === 0o64) {
      if (byte) {                                     // MTPS
        const x = d < 8 ? r[d] & 255 : this.rb(this.ea(d, 1));
        this.psw = x & 0o357 | this.tbit << 4; return;
      }
      r[6] = r[7] + d * 2; r[7] = r[5]; r[5] = this.pop(); return; // MARK
    }
    if (f === 0o67) {
      if (byte) {                                     // MFPS
        const p = this.psw;
        if (d < 8) r[d] = p << 24 >> 24; else this.wb(this.ea(d, 1), p);
        this.n = p >> 7 & 1; this.z = +(p === 0); this.v = 0; return;
      }
      const v = this.n ? 0xffff : 0;                  // SXT
      if (d < 8) r[d] = v; else this.ww(this.ea(d, 0), v);
      this.z = +!this.n; this.v = 0; return;
    }
    if (f < 0o50 || f > 0o63) return this.trap(0o10);
    this.cycles += T_DST[d >> 3];
    const a = d < 8 ? -1 : this.ea(d, byte);
    const x = f === 0o50 ? 0 : a < 0 ? r[d] & mask : byte ? this.rb(a) : this.rw(a);
    let v, c = this.c, o = 0;
    switch (f) {
      case 0o50: v = 0; c = 0; break;                                   // CLR
      case 0o51: v = ~x & mask; c = 1; break;                           // COM
      case 0o52: v = x + 1 & mask; o = +(v === top); break;             // INC
      case 0o53: v = x - 1 & mask; o = +(x === top); break;             // DEC
      case 0o54: v = -x & mask; c = +(v !== 0); o = +(v === top); break; // NEG
      case 0o55: v = x + c & mask; o = +(c && v === top); c = +(c && v === 0); break; // ADC
      case 0o56: v = x - c & mask; o = +(c && x === top); c = +(c && x === 0); break; // SBC
      case 0o57: v = x; c = 0; break;                                   // TST
      case 0o60: v = x >> 1 | c << sh; c = x & 1; break;                // ROR
      case 0o61: v = (x << 1 | c) & mask; c = x >> sh & 1; break;       // ROL
      case 0o62: v = x >> 1 | x & top; c = x & 1; break;                // ASR
      case 0o63: v = x << 1 & mask; c = x >> sh & 1; break;             // ASL
    }
    this.n = v >> sh & 1; this.z = +(v === 0); this.c = c;
    this.v = f >= 0o60 ? this.n ^ c : o;
    if (f === 0o57) return;
    if (a < 0) r[d] = byte ? r[d] & 0xff00 | v : v;
    else if (byte) this.wb(a, v); else this.ww(a, v);
  }

  run(cycles) { const end = this.cycles + cycles; while (this.cycles < end) this.step(); }

  // Снимок и откат всего состояния машины: бот перебирает ходы на копиях.
  save() {
    const s = {};
    for (const [k, v] of Object.entries(this)) if (k !== 'onSpeaker') s[k] = ArrayBuffer.isView(v) ? v.slice() : v;
    return s;
  }
  load(s) { for (const [k, v] of Object.entries(s)) if (ArrayBuffer.isView(v)) this[k].set(v); else this[k] = v; }

  // Цветной экран 256x256 в буфер Uint32 (ABGR).
  render(out, pal) {
    const off = (this.scroll & 255) - 0o330, rows = this.scroll & 0o1000 ? 256 : 64;
    for (let y = 0; y < 256; y++) {
      let a = 0o40000 + ((y + off) & 255) * 64, p = y * 256;
      for (let i = 0; i < 64; i++) {
        const b = y < rows ? this.mem[a++] : 0;
        out[p++] = pal[b & 3]; out[p++] = pal[b >> 2 & 3];
        out[p++] = pal[b >> 4 & 3]; out[p++] = pal[b >> 6];
      }
    }
  }
}
BK.CPU_HZ = CPU_HZ;
BK.KEY = { left: 0o10, right: 0o31, up: 0o32, down: 0o33, rus: 0o16, lat: 0o17, enter: 0o12 };
// Включить машину: дать Монитору проинициализироваться, затем загрузить и запустить игру.
BK.boot = function (rom, game) {
  const bk = new BK(rom);
  bk.run(CPU_HZ * 2);
  bk.waiting = false; bk.irqKey = false; bk.keyReady = 0; bk.pri = 0;
  bk.loadBin(game);
  bk.r[6] = 0o1000; bk.r[7] = 0o1000;
  return bk;
};
if (typeof module !== 'undefined') module.exports = BK; else root.BK = BK;
})(this);
