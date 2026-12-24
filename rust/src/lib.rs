// SPDX-License-Identifier: AGPL-3.0-or-later
// Электроника БК-0010: К1801ВМ1 (PDP-11), экран, клавиатура, таймер, пищалка.
// Перенос src/bk.js такт в такт: тот же порядок прибавки тактов и записи флагов,
// исключение шины (throw BUS) - Err(Bus), который ловит step() и делает ловушку 4.
#![allow(clippy::needless_return)]

pub mod ffi;
pub mod klad;
pub mod maze;
pub mod bot;
pub mod plan;
pub mod search;
pub mod stages;

pub const CPU_HZ: u64 = 3_000_000;
// Приблизительные добавки к времени команды за режим адресации, в тактах.
const T_SRC: [u64; 8] = [0, 12, 12, 20, 12, 20, 20, 28];
const T_DST: [u64; 8] = [0, 16, 16, 24, 16, 24, 24, 32];

#[derive(Clone, Copy, Debug)]
pub struct Bus;
type R<T> = Result<T, Bus>;

pub mod key {
    pub const LEFT: u8 = 0o10;
    pub const RIGHT: u8 = 0o31;
    pub const UP: u8 = 0o32;
    pub const DOWN: u8 = 0o33;
    pub const RUS: u8 = 0o16;
    pub const LAT: u8 = 0o17;
    pub const ENTER: u8 = 0o12;
}

#[derive(Clone)]
pub struct Bk {
    pub mem: Box<[u8; 65536]>,
    pub rom_end: u32,
    pub r: [u16; 8],
    pub n: u16,
    pub z: u16,
    pub v: u16,
    pub c: u16,
    pub pri: u16,
    pub tbit: u16,
    pub cycles: u64,
    pub key_mask: u16,
    pub key_ready: u16,
    pub key_code: u16,
    pub key_down: bool,
    pub irq_key: bool,
    pub scroll: u16,
    pub speaker: u16,
    pub sys_write: u16,
    pub t_limit: u16,
    pub t_count: u16,
    pub t_csr: u16,
    pub t_base: u64,
    pub waiting: bool,
    /// Переключения пищалки (такт, уровень); None - не записывать.
    pub spk: Option<Vec<(u64, u8)>>,
}

#[inline(always)]
fn sx8(x: u16) -> u16 {
    x as u8 as i8 as i16 as u16
}

impl Bk {
    pub fn new(rom: &[u8]) -> Bk {
        let mut mem: Box<[u8; 65536]> = vec![0u8; 65536].into_boxed_slice().try_into().unwrap();
        mem[0o100000..0o100000 + rom.len()].copy_from_slice(rom);
        let mut b = Bk {
            mem,
            rom_end: 0o100000 + rom.len() as u32,
            r: [0; 8],
            n: 0, z: 0, v: 0, c: 0, pri: 0, tbit: 0,
            cycles: 0,
            key_mask: 0, key_ready: 0, key_code: 0, key_down: false, irq_key: false,
            scroll: 0, speaker: 0, sys_write: 0,
            t_limit: 0, t_count: 0, t_csr: 0, t_base: 0,
            waiting: false,
            spk: None,
        };
        b.reset();
        b
    }

    pub fn reset(&mut self) {
        self.mem[..0o100000].fill(0);
        self.n = 0; self.z = 0; self.v = 0; self.c = 0;
        self.pri = 0; self.tbit = 0;
        self.cycles = 0;
        self.key_mask = 0; self.key_ready = 0; self.key_code = 0; self.key_down = false;
        self.irq_key = false;
        self.scroll = 0o1330; self.speaker = 0; self.sys_write = 0;
        self.t_limit = 0; self.t_count = 0; self.t_csr = 0; self.t_base = 0;
        self.waiting = false;
        self.r[7] = 0o100000; self.r[6] = 0o1000;
    }

    pub fn load_bin(&mut self, bytes: &[u8]) -> u16 {
        let addr = bytes[0] as usize | (bytes[1] as usize) << 8;
        let len = bytes[2] as usize | (bytes[3] as usize) << 8;
        let body = &bytes[4..(4 + len).min(bytes.len())];
        self.mem[addr..addr + body.len()].copy_from_slice(body);
        addr as u16
    }

    // Включить машину: дать Монитору проинициализироваться, затем загрузить и запустить игру.
    pub fn boot(rom: &[u8], game: &[u8]) -> Bk {
        let mut b = Bk::new(rom);
        b.run(CPU_HZ * 2);
        b.waiting = false; b.irq_key = false; b.key_ready = 0; b.pri = 0;
        b.load_bin(game);
        b.r[6] = 0o1000; b.r[7] = 0o1000;
        b
    }

    /// Снимок без выделения памяти: скопировать всё состояние из другой машины.
    pub fn copy_from(&mut self, s: &Bk) {
        self.mem.copy_from_slice(&s.mem[..]);
        self.r = s.r;
        self.set_fields(&s.fields());
    }

    // ---- клавиатура ----
    pub fn key(&mut self, code: u8) {
        self.key_code = code as u16 & 0o177; self.key_ready = 1;
        if self.key_mask == 0 { self.irq_key = true; }
    }

    // ---- таймер ----
    fn timer_sync(&mut self) {
        if self.t_csr & 0o20 == 0 { self.t_base = self.cycles; return; }
        let div = 128 * (if self.t_csr & 0o40 != 0 { 16 } else { 1 }) * (if self.t_csr & 0o100 != 0 { 4 } else { 1 });
        if self.cycles <= self.t_base { return; }
        let k = (self.cycles - self.t_base) / div;
        if k == 0 { return; }
        self.t_base += k * div;
        if self.t_csr & 2 != 0 { self.t_count = ((self.t_count as u64).wrapping_sub(k) & 0xffff) as u16; return; }
        let cur = if self.t_count == 0 { 65536 } else { self.t_count as u64 };
        if k < cur { self.t_count = (cur - k) as u16; return; }
        if self.t_csr & 4 != 0 { self.t_csr |= 0o200; }
        if self.t_csr & 8 != 0 { self.t_csr &= !0o20; self.t_count = self.t_limit; return; }
        let l = if self.t_limit == 0 { 65536 } else { self.t_limit as u64 };
        self.t_count = ((l - (k - cur) % l) & 0xffff) as u16;
    }

    // ---- шина ----
    fn io_read(&mut self, a: u16) -> R<u16> {
        match a {
            0o177660 => Ok(self.key_mask << 6 | self.key_ready << 7),
            0o177662 => { self.key_ready = 0; Ok(self.key_code) }
            0o177664 => Ok(self.scroll),
            0o177706 => Ok(self.t_limit),
            0o177710 => { self.timer_sync(); Ok(self.t_count) }
            0o177712 => { self.timer_sync(); Ok(self.t_csr | 0o177400) }
            0o177714 => Ok(0),
            0o177716 => {
                let v = 0o100000 | 0o200 | (if self.key_down { 0 } else { 0o100 }) | self.sys_write;
                self.sys_write = 0;
                Ok(v)
            }
            0o177700 | 0o177702 | 0o177704 => Ok(0),
            _ => Err(Bus),
        }
    }
    fn io_write(&mut self, a: u16, v: u16) -> R<()> {
        match a {
            0o177660 => self.key_mask = v >> 6 & 1,
            0o177662 => {}
            0o177664 => self.scroll = v & 0o1377,
            0o177706 => self.t_limit = v,
            0o177710 => {}
            0o177712 => {
                self.timer_sync(); self.t_csr = v & 0o377; self.t_count = self.t_limit;
                self.t_base = self.cycles;
            }
            0o177714 => {}
            0o177716 => {
                self.sys_write = 4;
                let s = v >> 6 & 1;
                if s != self.speaker {
                    self.speaker = s;
                    if let Some(l) = &mut self.spk { l.push((self.cycles, s as u8)); }
                }
            }
            0o177700 | 0o177702 | 0o177704 => {}
            _ => return Err(Bus),
        }
        Ok(())
    }
    #[inline(always)]
    pub fn rw(&mut self, a: u16) -> R<u16> {
        let a = a & 0xfffe;
        if (a as u32) < self.rom_end {
            return Ok(self.mem[a as usize] as u16 | (self.mem[a as usize + 1] as u16) << 8);
        }
        self.io_read(a)
    }
    #[inline(always)]
    pub fn rb(&mut self, a: u16) -> R<u16> {
        if (a as u32) < self.rom_end { return Ok(self.mem[a as usize] as u16); }
        let w = self.io_read(a & 0xfffe)?;
        Ok(if a & 1 != 0 { w >> 8 } else { w & 255 })
    }
    #[inline(always)]
    pub fn ww(&mut self, a: u16, v: u16) -> R<()> {
        let a = a & 0xfffe;
        if a < 0o100000 {
            self.mem[a as usize] = v as u8; self.mem[a as usize + 1] = (v >> 8) as u8;
            return Ok(());
        }
        if (a as u32) < self.rom_end { return Err(Bus); }
        self.io_write(a, v)
    }
    #[inline(always)]
    pub fn wb(&mut self, a: u16, v: u16) -> R<()> {
        if a < 0o100000 { self.mem[a as usize] = v as u8; return Ok(()); }
        if (a as u32) < self.rom_end { return Err(Bus); }
        self.io_write(a & 0xfffe, if a & 1 != 0 { (v & 255) << 8 } else { v & 255 })
    }

    // ---- процессор ----
    pub fn psw(&self) -> u16 {
        self.pri << 7 | self.tbit << 4 | self.n << 3 | self.z << 2 | self.v << 1 | self.c
    }
    pub fn set_psw(&mut self, w: u16) {
        self.pri = w >> 7 & 1; self.tbit = w >> 4 & 1;
        self.n = w >> 3 & 1; self.z = w >> 2 & 1; self.v = w >> 1 & 1; self.c = w & 1;
    }
    fn push(&mut self, v: u16) -> R<()> {
        self.r[6] = self.r[6].wrapping_sub(2);
        self.ww(self.r[6], v)
    }
    fn pop(&mut self) -> R<u16> {
        let v = self.rw(self.r[6])?;
        self.r[6] = self.r[6].wrapping_add(2);
        Ok(v)
    }
    fn trap(&mut self, vec: u16) -> R<()> {
        let (p, pc) = (self.psw(), self.r[7]);
        self.push(p)?; self.push(pc)?;
        self.r[7] = self.rw(vec)?;
        let w = self.rw(vec + 2)?;
        self.set_psw(w);
        self.cycles += 68;
        Ok(())
    }
    #[inline(always)]
    fn ea(&mut self, spec: u16, byte: bool) -> R<u16> {   // адрес операнда для режимов 1..7
        let m = spec >> 3 & 7;
        let n = (spec & 7) as usize;
        let step = if byte && n < 6 { 1 } else { 2 };
        match m {
            1 => Ok(self.r[n]),
            2 => { let a = self.r[n]; self.r[n] = a.wrapping_add(step); Ok(a) }
            3 => { let a = self.r[n]; self.r[n] = a.wrapping_add(2); self.rw(a) }
            4 => { self.r[n] = self.r[n].wrapping_sub(step); Ok(self.r[n]) }
            5 => { self.r[n] = self.r[n].wrapping_sub(2); self.rw(self.r[n]) }
            6 => {
                let a = self.rw(self.r[7])?; self.r[7] = self.r[7].wrapping_add(2);
                Ok(a.wrapping_add(self.r[n]))
            }
            7 => {
                let a = self.rw(self.r[7])?; self.r[7] = self.r[7].wrapping_add(2);
                self.rw(a.wrapping_add(self.r[n]))
            }
            _ => Ok(0),
        }
    }
    #[inline(always)]
    fn br(&mut self, op: u16) {
        let o = op as u8 as i8 as i16;
        self.r[7] = self.r[7].wrapping_add((o * 2) as u16);
    }

    pub fn step(&mut self) {
        if self.irq_key && self.pri == 0 {
            self.irq_key = false; self.waiting = false;
            if self.trap(0o60).is_err() { panic!("bus"); }
            return;
        }
        if self.waiting { self.cycles += 16; return; }
        let tb = self.tbit;
        if self.exec().is_err() {
            if self.trap(4).is_err() { panic!("bus"); }
            return;
        }
        if tb != 0 && self.tbit != 0 && self.trap(0o14).is_err() { panic!("bus"); }
    }

    fn exec(&mut self) -> R<()> {
        let op = self.rw(self.r[7])?;
        self.r[7] = self.r[7].wrapping_add(2); self.cycles += 12;
        let top = op >> 12 & 7;
        let byte = op >> 15 != 0;
        if (1..=6).contains(&top) { return self.two(op, top, byte); }
        if top == 7 {
            if byte { return self.trap(0o10); }
            let n = (op >> 6 & 7) as usize;
            if op & 0o177000 == 0o074000 {           // XOR
                let d = op & 63; self.cycles += T_DST[(d >> 3) as usize];
                let v;
                if d < 8 { self.r[d as usize] ^= self.r[n]; v = self.r[d as usize]; } else {
                    let a = self.ea(d, false)?; v = self.rw(a)? ^ self.r[n]; self.ww(a, v)?;
                }
                self.n = v >> 15; self.z = (v == 0) as u16; self.v = 0; return Ok(());
            }
            if op & 0o177000 == 0o077000 {           // SOB
                self.cycles += 8; self.r[n] = self.r[n].wrapping_sub(1);
                if self.r[n] != 0 { self.r[7] = self.r[7].wrapping_sub((op & 63) * 2); }
                return Ok(());
            }
            return self.trap(0o10);
        }
        let hi = op >> 8;                              // ветвления
        let (nn, z, v, c) = (self.n, self.z, self.v, self.c);
        let take = match hi {
            0x01 => Some(true),
            0x02 => Some(z == 0),
            0x03 => Some(z != 0),
            0x04 => Some(nn == v),
            0x05 => Some(nn != v),
            0x06 => Some(z == 0 && nn == v),
            0x07 => Some(z != 0 || nn != v),
            0x80 => Some(nn == 0),
            0x81 => Some(nn != 0),
            0x82 => Some(c == 0 && z == 0),
            0x83 => Some(c != 0 || z != 0),
            0x84 => Some(v == 0),
            0x85 => Some(v != 0),
            0x86 => Some(c == 0),
            0x87 => Some(c != 0),
            0x88 => return self.trap(0o30),
            0x89 => return self.trap(0o34),
            _ => None,
        };
        if let Some(t) = take { self.cycles += 4; if t { self.br(op); } return Ok(()); }
        let d = op & 63;
        if op & 0o177000 == 0o004000 {              // JSR
            if d < 8 { return self.trap(4); }
            let a = self.ea(d, false)?;
            let n = (op >> 6 & 7) as usize;
            self.push(self.r[n])?; self.r[n] = self.r[7]; self.r[7] = a;
            self.cycles += 20 + T_SRC[(d >> 3) as usize];
            return Ok(());
        }
        if hi == 0 {
            let g = op >> 6;
            if g == 1 {
                if d < 8 { return self.trap(4); }
                self.r[7] = self.ea(d, false)?; self.cycles += T_SRC[(d >> 3) as usize];
                return Ok(());
            }
            if g == 3 {                                  // SWAB
                self.cycles += T_DST[(d >> 3) as usize];
                let v;
                if d < 8 {
                    let x = self.r[d as usize]; v = x.rotate_left(8); self.r[d as usize] = v;
                } else {
                    let a = self.ea(d, false)?; let x = self.rw(a)?; v = x.rotate_left(8); self.ww(a, v)?;
                }
                self.n = v >> 7 & 1; self.z = (v & 255 == 0) as u16; self.v = 0; self.c = 0;
                return Ok(());
            }
            if g == 2 {
                if op < 0o210 {
                    let n = (op & 7) as usize;
                    self.r[7] = self.r[n]; self.r[n] = self.pop()?; self.cycles += 20;
                    return Ok(());
                }
                if op >= 0o240 {
                    let s = op >> 4 & 1;
                    if op & 8 != 0 { self.n = s; }
                    if op & 4 != 0 { self.z = s; }
                    if op & 2 != 0 { self.v = s; }
                    if op & 1 != 0 { self.c = s; }
                    return Ok(());
                }
                return self.trap(0o10);
            }
            match op {
                0 => return self.trap(4),                  // HALT
                1 => { self.waiting = true; return Ok(()); } // WAIT
                2 | 6 => {                                   // RTI/RTT
                    self.r[7] = self.pop()?; let p = self.pop()?; self.set_psw(p); self.cycles += 28;
                    return Ok(());
                }
                3 => return self.trap(0o14),
                4 => return self.trap(0o20),
                5 => { self.cycles += 100; return Ok(()); } // RESET
                _ => return self.trap(0o10),
            }
        }
        self.one(op, byte, d)
    }

    #[inline(always)]
    fn two(&mut self, op: u16, top: u16, byte: bool) -> R<()> {
        let s = op >> 6 & 63;
        let d = op & 63;
        self.cycles += T_SRC[(s >> 3) as usize] + T_DST[(d >> 3) as usize];
        if top == 6 {                                  // ADD / SUB
            let x = if s < 8 { self.r[s as usize] } else { let a = self.ea(s, false)?; self.rw(a)? };
            let (a, y) = if d < 8 { (None, self.r[d as usize]) } else { let a = self.ea(d, false)?; (Some(a), self.rw(a)?) };
            let v;
            if byte {
                v = y.wrapping_sub(x); self.c = (y < x) as u16; self.v = ((y ^ x) & (y ^ v)) >> 15 & 1;
            } else {
                let sum = y as u32 + x as u32;
                v = sum as u16; self.c = (sum > 0xffff) as u16; self.v = (!(y ^ x) & (y ^ v)) >> 15 & 1;
            }
            match a { None => self.r[d as usize] = v, Some(a) => self.ww(a, v)? }
            self.n = v >> 15; self.z = (v == 0) as u16;
            return Ok(());
        }
        let sh = if byte { 7 } else { 15 };
        let mask: u16 = if byte { 0xff } else { 0xffff };
        let x = if s < 8 { self.r[s as usize] & mask }
            else if byte { let a = self.ea(s, true)?; self.rb(a)? }
            else { let a = self.ea(s, false)?; self.rw(a)? };
        let a = if d < 8 { None } else { Some(self.ea(d, byte)?) };
        let v;
        if top == 1 {                                  // MOV
            match a {
                None => self.r[d as usize] = if byte { sx8(x) } else { x },
                Some(a) => if byte { self.wb(a, x)? } else { self.ww(a, x)? },
            }
            v = x;
            self.v = 0;
        } else {
            let y = match a {
                None => self.r[d as usize] & mask,
                Some(a) => if byte { self.rb(a)? } else { self.rw(a)? },
            };
            if top == 2 {                                // CMP
                v = x.wrapping_sub(y) & mask; self.c = (x < y) as u16; self.v = ((x ^ y) & (x ^ v)) >> sh & 1;
            } else {
                self.v = 0;
                if top == 3 { v = x & y; }                 // BIT
                else {
                    v = if top == 4 { y & !x & mask } else { y | x };  // BIC / BIS
                    match a {
                        None => { let rd = &mut self.r[d as usize]; *rd = if byte { *rd & 0xff00 | v } else { v }; }
                        Some(a) => if byte { self.wb(a, v)? } else { self.ww(a, v)? },
                    }
                }
            }
        }
        self.n = v >> sh & 1; self.z = (v == 0) as u16;
        Ok(())
    }

    #[inline(always)]
    fn one(&mut self, op: u16, byte: bool, d: u16) -> R<()> {
        let f = op >> 6 & 0o777;
        let sh: u32 = if byte { 7 } else { 15 };
        let mask: u32 = if byte { 0xff } else { 0xffff };
        let top: u32 = 1 << sh;
        if f == 0o64 {
            if byte {                                    // MTPS
                let x = if d < 8 { self.r[d as usize] & 255 } else { let a = self.ea(d, true)?; self.rb(a)? };
                self.set_psw(x & 0o357 | self.tbit << 4);
                return Ok(());
            }
            self.r[6] = self.r[7].wrapping_add(d * 2); self.r[7] = self.r[5]; self.r[5] = self.pop()?; // MARK
            return Ok(());
        }
        if f == 0o67 {
            if byte {                                    // MFPS
                let p = self.psw();
                if d < 8 { self.r[d as usize] = sx8(p); } else { let a = self.ea(d, true)?; self.wb(a, p)?; }
                self.n = p >> 7 & 1; self.z = (p == 0) as u16; self.v = 0;
                return Ok(());
            }
            let v = if self.n != 0 { 0xffff } else { 0 };   // SXT
            if d < 8 { self.r[d as usize] = v; } else { let a = self.ea(d, false)?; self.ww(a, v)?; }
            self.z = (self.n == 0) as u16; self.v = 0;
            return Ok(());
        }
        if !(0o50..=0o63).contains(&f) { return self.trap(0o10); }
        self.cycles += T_DST[(d >> 3) as usize];
        let a = if d < 8 { None } else { Some(self.ea(d, byte)?) };
        let x: u32 = if f == 0o50 { 0 } else {
            (match a {
                None => self.r[d as usize] & mask as u16,
                Some(a) => if byte { self.rb(a)? } else { self.rw(a)? },
            }) as u32
        };
        let mut c = self.c as u32;
        let mut o = 0u32;
        let v: u32;
        match f {
            0o50 => { v = 0; c = 0; }                                              // CLR
            0o51 => { v = !x & mask; c = 1; }                                      // COM
            0o52 => { v = x + 1 & mask; o = (v == top) as u32; }                   // INC
            0o53 => { v = x.wrapping_sub(1) & mask; o = (x == top) as u32; }       // DEC
            0o54 => { v = x.wrapping_neg() & mask; c = (v != 0) as u32; o = (v == top) as u32; } // NEG
            0o55 => { v = x + c & mask; o = (c != 0 && v == top) as u32; c = (c != 0 && v == 0) as u32; } // ADC
            0o56 => { v = x.wrapping_sub(c) & mask; o = (c != 0 && x == top) as u32; c = (c != 0 && x == 0) as u32; } // SBC
            0o57 => { v = x; c = 0; }                                              // TST
            0o60 => { v = x >> 1 | c << sh; c = x & 1; }                           // ROR
            0o61 => { v = (x << 1 | c) & mask; c = x >> sh & 1; }                  // ROL
            0o62 => { v = x >> 1 | x & top; c = x & 1; }                           // ASR
            _ => { v = x << 1 & mask; c = x >> sh & 1; }                           // ASL
        }
        self.n = (v >> sh & 1) as u16; self.z = (v == 0) as u16; self.c = c as u16;
        self.v = if f >= 0o60 { self.n ^ c as u16 } else { o as u16 };
        if f == 0o57 { return Ok(()); }
        let v = v as u16;
        match a {
            None => { let rd = &mut self.r[d as usize]; *rd = if byte { *rd & 0xff00 | v } else { v }; }
            Some(a) => if byte { self.wb(a, v)? } else { self.ww(a, v)? },
        }
        Ok(())
    }

    pub fn run(&mut self, cycles: u64) {
        let end = self.cycles + cycles;
        while self.cycles < end { self.step(); }
    }

    // Цветной экран 256x256 в буфер u32 (ABGR).
    pub fn render(&self, out: &mut [u32], pal: &[u32; 4]) {
        let off = (self.scroll & 255) as i32 - 0o330;
        let rows = if self.scroll & 0o1000 != 0 { 256 } else { 64 };
        let mut p = 0;
        for y in 0..256i32 {
            let mut a = 0o40000 + (((y + off) & 255) * 64) as usize;
            for _ in 0..64 {
                let b = if y < rows { self.mem[a] } else { 0 };
                a += 1;
                out[p] = pal[(b & 3) as usize]; out[p + 1] = pal[(b >> 2 & 3) as usize];
                out[p + 2] = pal[(b >> 4 & 3) as usize]; out[p + 3] = pal[(b >> 6) as usize];
                p += 4;
            }
        }
    }

    // ---- сверка с bk.js: снимок состояния и его хэш, одинаковые в обоих ----
    pub const FIELDS: usize = 21;
    /// Поля в порядке FIELDS из rust/js/dump.js.
    pub fn fields(&self) -> [u64; Bk::FIELDS] {
        [self.n as u64, self.z as u64, self.v as u64, self.c as u64, self.pri as u64, self.tbit as u64,
         self.cycles, self.key_mask as u64, self.key_ready as u64, self.key_code as u64,
         self.key_down as u64, self.irq_key as u64, self.scroll as u64, self.speaker as u64,
         self.sys_write as u64, self.t_limit as u64, self.t_count as u64, self.t_csr as u64,
         self.t_base, self.waiting as u64, self.rom_end as u64]
    }
    pub fn set_fields(&mut self, f: &[u64]) {
        for (i, &x) in f.iter().enumerate() { self.set_field(i, x); }
    }
    pub fn set_field(&mut self, i: usize, x: u64) {
        match i {
            0 => self.n = x as u16, 1 => self.z = x as u16, 2 => self.v = x as u16, 3 => self.c = x as u16,
            4 => self.pri = x as u16, 5 => self.tbit = x as u16, 6 => self.cycles = x,
            7 => self.key_mask = x as u16, 8 => self.key_ready = x as u16, 9 => self.key_code = x as u16,
            10 => self.key_down = x != 0, 11 => self.irq_key = x != 0, 12 => self.scroll = x as u16,
            13 => self.speaker = x as u16, 14 => self.sys_write = x as u16, 15 => self.t_limit = x as u16,
            16 => self.t_count = x as u16, 17 => self.t_csr = x as u16, 18 => self.t_base = x,
            19 => self.waiting = x != 0, _ => self.rom_end = x as u32,
        }
    }
    /// Снимок: память 64 КБ, 8 регистров u16, FIELDS полей u64 - всё little-endian.
    pub fn from_dump(d: &[u8]) -> Bk {
        let mut b = Bk::new(&[]);
        b.mem.copy_from_slice(&d[..65536]);
        for i in 0..8 { b.r[i] = u16::from_le_bytes([d[65536 + 2 * i], d[65537 + 2 * i]]); }
        let mut f = [0u64; Bk::FIELDS];
        for (i, x) in f.iter_mut().enumerate() {
            let o = 65552 + 8 * i;
            *x = u64::from_le_bytes(d[o..o + 8].try_into().unwrap());
        }
        b.set_fields(&f);
        b
    }
    /// FNV-1a: ОЗУ (0..0o100000), регистры, поля.
    pub fn hash(&self) -> u32 {
        let mut h: u32 = 0x811c9dc5;
        let mut eat = |x: u8| { h ^= x as u32; h = h.wrapping_mul(16777619); };
        for &x in &self.mem[..0o100000] { eat(x); }
        for r in self.r { eat(r as u8); eat((r >> 8) as u8); }
        for f in self.fields() { for x in f.to_le_bytes() { eat(x); } }
        h
    }
}
