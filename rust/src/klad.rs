// SPDX-License-Identifier: AGPL-3.0-or-later
// Знания об устройстве «Клада» Баранова (src/klad.js): адреса, старт уровня, человечки спят.
// И модель для оценки из src/klad-bot.js: биты клеток, ходы, падение, путь с выстрелами (dig).
use crate::{key, Bk, CPU_HZ};
use std::collections::HashMap;

pub mod a {
    pub const MAP: usize = 0o14550;
    pub const HERO: usize = 0o14422;
    pub const E1: usize = 0o14432;
    pub const E2: usize = 0o14442;
    pub const LIVES: usize = 0o17436;
    pub const REC: usize = 0o17430;
    pub const REC0: usize = 0o10404;
    pub const AI1: usize = 0o7462;
    pub const AI2: usize = 0o6552;
}
pub mod t {
    pub const EMPTY: u16 = 0;
    pub const EXIT: u16 = 1;
    pub const CHEST: u16 = 4;
    pub const LIFE: u16 = 5;
    pub const KEY: u16 = 6;
    pub const BRIDGE: u16 = 7;
    pub const LADDER: u16 = 8;
    pub const TRAP: u16 = 9;
    pub const DOOR: u16 = 10;
    pub const WALL: u16 = 11;
    pub const BRICK: u16 = 12;
    pub const WATER: u16 = 13;
    pub const DEEP: u16 = 14;
}
pub const N: usize = 704;
pub const COLS: usize = 32;
pub const FAR: i32 = 1_000_000_000;
pub const CHUNK: u64 = 30000;
pub const RIGHT: u16 = 0o100000;
pub const LEFT: u16 = 0o40000;
pub const UP: u16 = 0o20000;
pub const DOWN: u16 = 0o10000;
pub const FLOOR: u16 = 0o4000;
pub const THROUGH: u16 = 0o2000;
pub const FALLING: u16 = 8;
pub const HERO_STATE: usize = 0o14420;

pub fn levels(game: &str) -> u32 { match game { "klad1" | "klad1b" | "klad2" | "klad3" => 20, _ => 0 } }

#[inline] pub fn w(b: &Bk, a: usize) -> u16 { b.mem[a] as u16 | (b.mem[a + 1] as u16) << 8 }
#[inline] pub fn ww(b: &mut Bk, a: usize, v: u16) { b.mem[a] = v as u8; b.mem[a + 1] = (v >> 8) as u8; }
const fn cell_ptr(r: usize, c: usize) -> u16 { (a::MAP + (r * 32 + c) * 2) as u16 }

pub struct Roms { pub monitor: Vec<u8>, pub games: HashMap<String, Vec<u8>> }
impl Roms {
    pub fn load(dir: &str) -> Roms {
        let r = |f: &str| std::fs::read(format!("{dir}/{f}")).unwrap_or_else(|e| panic!("{dir}/{f}: {e}"));
        let games = ["klad1", "klad1b", "klad2", "klad3"].iter().map(|g| (g.to_string(), r(&format!("{g}.bin")))).collect();
        Roms { monitor: r("monitor.rom"), games }
    }
}

// Человечки спят в углу рамки и не мешают.
fn sleep_enemies(b: &mut Bk) {
    for n in 0..20 {
        let rec = a::REC0 + n * 20;
        ww(b, rec + 12, cell_ptr(0, 0)); ww(b, rec + 14, 0);
        ww(b, rec + 16, cell_ptr(0, 0)); ww(b, rec + 18, 0);
    }
    ww(b, a::AI1, 0o207); ww(b, a::AI2, 0o207);
}
// Пройти заставку и правила, чтобы игра началась сразу с нужного уровня (K.start, без учёбы).
pub fn start(roms: &Roms, game: &str, level: u32, speed: u8, sleep: bool) -> Bk {
    let mut b = Bk::boot(&roms.monitor, &roms.games[game]);
    let sec10 = |b: &mut Bk, tenths: u64| b.run(CPU_HZ * tenths / 10);
    let press = |b: &mut Bk, code: u8| { b.key(code); b.key_down = true; b.run(CPU_HZ / 10); b.key_down = false; };
    sec10(&mut b, 30); press(&mut b, key::ENTER); sec10(&mut b, 15);
    if sleep { sleep_enemies(&mut b); }
    press(&mut b, 48 + speed); sec10(&mut b, 10);
    if sleep || level != 1 { jump(&mut b, level); }
    b
}
fn jump(b: &mut Bk, level: u32) {
    ww(b, a::REC, (a::REC0 as i64 + (level as i64 - 2) * 20) as u16);
    let want = (a::REC0 + (level as usize - 1) * 20) as u16;
    b.key_down = true;
    let mut i = 0;
    while i < 50 && w(b, a::REC) != want { b.key(3); b.run(CPU_HZ / 10); i += 1; }
    b.key_down = false;
}
/// Номер уровня - (REC - REC0) / 20 + 1; сравнения - без деления, как точные числа в JS.
pub fn level_gt(b: &Bk, l: u32) -> bool { w(b, a::REC) as i64 - a::REC0 as i64 > 20 * (l as i64 - 1) }
pub fn lives(b: &Bk) -> u16 { w(b, a::LIVES) }
pub fn type_at(b: &Bk, i: usize) -> u16 { b.mem[a::MAP + 2 * i] as u16 }
pub fn count(b: &Bk, t: u16) -> usize { (0..N).filter(|&i| type_at(b, i) == t).count() }
pub fn of(b: &Bk, t: u16) -> Vec<usize> { (0..N).filter(|&i| type_at(b, i) == t).collect() }
/// Клетка героя; вне карты (-5: поднялся с выхода за верх, уровень ещё не сменился) - как есть, i32.
pub fn hero_at(b: &Bk) -> i32 { (w(b, a::HERO) as i32 - a::MAP as i32) >> 1 }
/// Слово клетки i по адресу (и вне карты - память перед ней, как bk.mem в JS).
pub fn word_at(b: &Bk, i: i32) -> u16 { w(b, (a::MAP as i32 + 2 * i) as usize) }
pub fn type_i(b: &Bk, i: i32) -> u16 { b.mem[(a::MAP as i32 + 2 * i) as usize] as u16 }
/// Клетка из массива cells; вне его - 0 (в JS undefined & x == 0).
#[inline] pub fn cell(c: &[u16; N], i: i32) -> u16 { if i >= 0 && (i as usize) < N { c[i as usize] } else { 0 } }
pub fn cells(b: &Bk) -> [u16; N] { let mut c = [0u16; N]; for (i, x) in c.iter_mut().enumerate() { *x = w(b, a::MAP + 2 * i); } c }
/// Падает, как решает сама игра: нет опоры, или уже падал (состояние 8) и клетка сквозная.
pub fn falling(b: &Bk) -> bool {
    let c = word_at(b, hero_at(b));
    c & FLOOR == 0 || w(b, HERO_STATE) == FALLING && c & THROUGH != 0
}
/// Пройден ли уровень: номер вырос; на последнем - герой на выходе.
pub fn passed(b: &Bk, level: u32, last: u32) -> bool {
    level_gt(b, level) || level == last && b.mem[w(b, a::HERO) as usize] as u16 == t::EXIT
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Foe { pub at: i32, pub falling: bool, pub phase: u16, pub delay: i32 }
const E1_DELAY: usize = 0o17360;
const E2_DELAY: usize = 0o17376;
pub fn foes(b: &Bk) -> [Foe; 2] {
    let one = |j: usize| {
        let (cell, state, phase) = if j == 0 { (a::E1, 0o14430, 0o14434) } else { (a::E2, 0o14440, 0o14444) };
        let at = (w(b, cell) as i32 - a::MAP as i32) >> 1;
        let d = w(b, if j == 0 { E1_DELAY } else { E2_DELAY }) as i32;
        let delay = if j == 1 { if d < 0o400 { 0o400 - d } else { 0 } } else if d <= 0o400 { 0o401 - d } else { 0 };
        Foe { at: if at >= 0 && (at as usize) < N { at } else { -1 }, falling: w(b, state) == FALLING, phase: w(b, phase), delay }
    };
    [one(0), one(1)]
}
pub fn spawn(b: &Bk) -> [i32; 2] {
    let r = w(b, a::REC) as usize;
    let f = |o: usize| { let i = (w(b, (r + o) & 0xffff) as i32 - a::MAP as i32) >> 1; if i >= 0 && (i as usize) < N { i } else { -1 } };
    [f(0o14), f(0o20)]
}

// ---- модель: ходы по битам клеток ----
#[inline] fn deadly(t: u16) -> bool { t == t::WATER || t == t::DEEP }
#[inline] fn growing(t: u16) -> bool { (21..=23).contains(&t) }

/// Куда герой может попасть из клетки i за один шаг; floor - стоит и без бита пола.
pub fn moves(cell: &[u16; N], i: usize, floor: bool, out: &mut Vec<usize>) { moves_i(cell, i as i32, floor, out) }
pub fn moves_i(c0: &[u16; N], i: i32, floor: bool, out: &mut Vec<usize>) {
    out.clear();
    let c = cell(c0, i);
    let mut go = |j: i32| { if j >= 0 && (j as usize) < N && !deadly(c0[j as usize] & 255) { out.push(j as usize); } };
    if c & FLOOR == 0 && !floor { let j = land_i(c0, i); if j >= 0 { out.push(j as usize); } return; }
    if c & RIGHT != 0 && (i & 31) < 31 { go(i + 1); }
    if c & LEFT != 0 && (i & 31) > 0 { go(i - 1); }
    if c & UP != 0 { go(i - 32); }
    if c & DOWN != 0 { go(i + 32); }
}
pub fn land(c: &[u16; N], i: usize) -> isize { land_i(c, i as i32) as isize }
pub fn land_i(c: &[u16; N], i: i32) -> i32 {
    let mut j = i + 32;
    while (j as i64) < N as i64 && cell(c, j) & THROUGH != 0 && !deadly(cell(c, j) & 255) { j += 32; }
    if (j as i64) < N as i64 && !deadly(cell(c, j) & 255) { j } else { -1 }
}
/// BFS по ходам; из клетки вне карты (JS: dist[from] = undefined, +1 = NaN, в Int32Array - 0) соседи получают 0.
pub fn bfs(cell: &[u16; N], from: i32) -> Vec<i32> {
    let mut dist = vec![FAR; N];
    let mut q: Vec<usize> = Vec::new();
    let mut m = Vec::with_capacity(4);
    if from >= 0 && (from as usize) < N { dist[from as usize] = 0; q.push(from as usize); } else {
        moves_i(cell, from, false, &mut m);
        for &j in &m { if dist[j] == FAR { dist[j] = 0; q.push(j); } }
    }
    let mut k = 0;
    while k < q.len() {
        let i = q[k];
        moves(cell, i, false, &mut m);
        for &j in &m { if dist[j] == FAR { dist[j] = dist[i] + 1; q.push(j); } }
        k += 1;
    }
    dist
}

// Расстояния в упрощённой модели с выстрелами (Bot.dig, Bot.reach): порт строка в строку.
const DIG: i32 = 3;
const OPEN: i32 = 80;

struct Reach<'a> {
    cell: &'a [u16; N], doors: bool, burnt: &'a [u16], at: &'a [i32], ready: &'a [i32], down: bool,
    dist: Vec<i32>, pred: Option<&'a mut [i32]>, buckets: Vec<Vec<u16>>, fly: Vec<i32>, cur: i32,
}
impl Reach<'_> {
    #[inline] fn ty(&self, j: usize) -> u16 { if j < N { self.cell[j] & 255 } else { 0 } }
    #[inline] fn soft(&self, j: usize, d: i32) -> i32 {
        if self.burnt[j] != 0 { (self.burnt[j] as i32 + 0.max(self.at[j] - d)).max(self.ready[j] - d) }
        else if self.ty(j) > t::DEEP || self.doors && self.ty(j) == t::DOOR { 1 } else { 0 }
    }
    #[inline] fn solid(&self, j: usize) -> bool {
        if j >= N { return true; }
        let t = self.ty(j);
        t == t::WALL || t == t::LADDER || t == t::BRIDGE || t == t::TRAP || t == t::BRICK && !(self.down && self.burnt[j] != 0)
    }
    #[inline] fn under(&self, j: usize) -> bool { self.down && j < N && self.burnt[j] != 0 }
    #[inline] fn edge(&mut self, j: isize, d: i32) {
        if j >= 0 && (j as usize) < N {
            let j = j as usize;
            if !deadly(self.ty(j)) && d < self.dist[j] {
                self.dist[j] = d;
                if let Some(p) = self.pred.as_deref_mut() { p[j] = self.cur; }
                let d = d as usize;
                if self.buckets.len() <= d { self.buckets.resize_with(d + 1, Vec::new); }
                self.buckets[d].push(j as u16);
            }
        }
    }
    fn land_got(&mut self, i: usize, got: &[(usize, i32)], j: usize, t: i32) {
        for &(x, tx) in got {
            if tx < self.fly[x] {
                self.fly[x] = tx;
                if tx < self.dist[x] { if let Some(p) = self.pred.as_deref_mut() { p[x] = i as i32; } }
            }
        }
        self.edge(j as isize, t);
    }
    fn fall(&mut self, i: usize, d: i32) {
        let mut got: Vec<(usize, i32)> = Vec::new();
        let mut j = i + 32;
        let mut c = 1;
        while j < N {
            let tj = self.ty(j);
            if deadly(tj) { return; }
            if growing(tj) && c > 1 { self.land_got(i, &got, j - 32, d + c - 1); }
            let sj = if tj == t::BRICK && !self.down { 0 } else { self.soft(j, d + c) };
            if sj != 0 {
                c += sj;
                if (self.solid(j + 32) || self.cell[j] & FLOOR != 0) && self.ty(j + 32) != t::BRIDGE { self.land_got(i, &got, j, d + c); return; }
                if self.under(j + 32) { self.land_got(i, &got, j, d + c); }
                j += 32;
                continue;
            }
            if tj == t::KEY || tj == t::EXIT || tj == t::CHEST { got.push((j, d + c)); }
            if self.cell[j] & THROUGH != 0 { j += 32; continue; }
            self.land_got(i, &got, j, d + c);
            if !(self.under(j + 32) && tj != t::LADDER) { return; }
            j += 32;
        }
    }
    fn side(&mut self, j: usize, d: i32) {
        let sj = self.soft(j, d);
        let t = self.ty(j);
        if sj != 0 { self.edge(j as isize, d + sj); } else if t != t::WALL && t != t::BRICK && t != t::DOOR { self.edge(j as isize, d + 1); }
    }
    fn run(&mut self, from: usize) {
        self.dist[from] = 0;
        self.buckets.push(vec![from as u16]);
        let mut m = Vec::with_capacity(4);
        let mut d = 0usize;
        while d < self.buckets.len() {
            let list = std::mem::take(&mut self.buckets[d]);
            let di = d as i32;
            for &i in &list {
                let i = i as usize;
                if self.dist[i] != di { continue; }
                self.cur = i as i32;
                if self.burnt[i] != 0 || self.soft(i, di) != 0 {
                    let over = self.under(i + 32);
                    if !self.solid(i + 32) && self.cell[i] & FLOOR == 0 && !over { self.fall(i, di); continue; }
                    if (i & 31) < 31 { self.side(i + 1, di); }
                    if (i & 31) > 0 { self.side(i - 1, di); }
                    if over { self.fall(i, di); }
                    if i + 32 < N && self.ty(i + 32) == t::LADDER { self.edge(i as isize + 32, di + 1); }
                    continue;
                }
                let grow = i + 32 < N && growing(self.ty(i + 32));
                if self.cell[i] & FLOOR == 0 { self.fall(i, di); if !grow { continue; } }
                moves(self.cell, i, grow, &mut m);
                for k in 0..m.len() { let j = m[k]; self.edge(j as isize, di + 1); }
                if self.under(i + 32) { self.fall(i, di); }
                if (i & 31) < 31 { let sj = self.soft(i + 1, di); if sj != 0 { self.edge(i as isize + 1, di + sj); } }
                if (i & 31) > 0 { let sj = self.soft(i - 1, di); if sj != 0 { self.edge(i as isize - 1, di + sj); } }
            }
            d += 1;
        }
        for j in 0..N { if self.fly[j] < self.dist[j] { self.dist[j] = self.fly[j]; } }
    }
}
#[allow(clippy::too_many_arguments)]
fn reach(cell: &[u16; N], from: usize, doors: bool, burnt: &[u16], at: &[i32], ready: &[i32], down: bool, pred: Option<&mut [i32]>) -> Vec<i32> {
    let mut r = Reach { cell, doors, burnt, at, ready, down, dist: vec![FAR; N], pred, buckets: Vec::with_capacity(64), fly: vec![FAR; N], cur: -1 };
    r.run(from);
    r.dist
}

#[derive(Clone, Copy)]
struct Pick { s: i32, ready: i32 }

pub fn dig(cell: &[u16; N], from: i32, doors: bool, down: bool, goals: Option<&[usize]>) -> Vec<i32> {
    // из клетки вне карты в JS не достижимо ничего (dist[from] = 0 не пишется)
    if from < 0 || from as usize >= N { return vec![FAR; N]; }
    let from = from as usize;
    let ty = |j: usize| cell[j] & 255;
    let mut burnt = vec![0u16; N];
    let mut at = vec![0i32; N];
    let mut ready = vec![0i32; N];
    let mut shooter = vec![-1i32; N];
    let zero = vec![0i32; N];
    let mut pick: HashMap<usize, Pick> = HashMap::new();
    let mut dist = Vec::new();
    let mut pred = vec![-1i32; N];
    for _pass in 0..8 {
        burnt.fill(0); at.fill(0); ready.fill(0); shooter.fill(-1);
        for _round in 0..64 {
            pred.fill(-1);
            dist = reach(cell, from, doors, &burnt, &at, &ready, down, Some(&mut pred));
            let mut more = false;
            for i in 0..N {
                if dist[i] >= FAR || cell[i] & FLOOR == 0 { continue; }
                for dx in [1i32, -1] {
                    let mut c = (i & 31) as i32 + dx;
                    let mut k = 0;
                    while (0..32).contains(&c) {
                        let j = (i & !31) + c as usize;
                        let t = ty(j);
                        if t == t::WALL { break; }
                        if t != t::BRICK { c += dx; continue; }
                        k += 1;
                        let p = pick.get(&j).copied();
                        if let Some(p) = p { if p.s != i as i32 { c += dx; continue; } }
                        let fresh = burnt[j] == 0;
                        let dk = DIG * k;
                        if fresh || dk < burnt[j] as i32 || dk == burnt[j] as i32 && dist[i] < at[j] {
                            burnt[j] = dk as u16; at[j] = dist[i]; shooter[j] = i as i32;
                            ready[j] = p.map_or(0, |p| p.ready); more = true;
                        }
                        if fresh { break; }
                        c += dx;
                    }
                }
            }
            if !more { break; }
        }
        let Some(goals) = goals else { return dist; };
        let mut g: i32 = -1;
        for &x in goals { if dist[x] < FAR && (g < 0 || dist[x] < dist[g as usize]) { g = x as i32; } }
        if g < 0 { return dist; }
        let mut changed = false;
        let mut on_path = vec![false; N];
        let mut path: Vec<usize> = Vec::new();
        let (mut j, mut n) = (g, 0usize);
        while j >= 0 && n < N {
            let ju = j as usize;
            on_path[ju] = true; path.push(ju);
            if ju == from { break; }
            let p = pred[ju];
            if p >= 0 && (p & 31) == (j & 31) { let mut x = j - 32; while x > p { on_path[x as usize] = true; path.push(x as usize); x -= 32; } }
            j = pred[ju]; n += 1;
        }
        for q in 0..path.len() {
            let j = path[q];
            let after = if q > 0 { path[q - 1] } else { j };
            if j == from { continue; }
            if ty(j) != t::BRICK || shooter[j] < 0 || pick.contains_key(&j) { continue; }
            let mut best = Pick { s: -1, ready: -1 };
            for dx in [1i32, -1] {
                let mut c = (j & 31) as i32 - dx;
                let mut k = 1;
                while (0..32).contains(&c) {
                    let s = (j & !31) + c as usize;
                    let t = ty(s);
                    if t == t::WALL { break; }
                    if dist[s] < FAR && cell[s] & FLOOR != 0 && (t != t::BRICK || burnt[s] != 0 && on_path[s]) {
                        let r = reach(cell, s, doors, &burnt, &zero, &zero, down, None);
                        let go = if r[j] < FAR { r[j] } else { r[after] };
                        if go < FAR && go - DIG * k <= OPEN && (best.ready < 0 || dist[s] + go < best.ready) { best = Pick { s: s as i32, ready: dist[s] + go }; }
                    }
                    if t == t::BRICK { k += 1; }
                    c -= dx;
                }
            }
            pick.insert(j, best);
            changed = true;
        }
        if !changed { return dist; }
    }
    dist
}

fn near(d: &[i32], l: &[usize]) -> i64 { l.iter().fold(FAR as i64, |m, &i| m.min(d[i] as i64)) }

/// Оценка Bot.estimate: путь до выхода прямо или через ключ; «все клады» - 40 за клад; штраф человечкам на дороге.
pub fn estimate(b: &Bk, all: bool, down: bool) -> i64 {
    let cell = cells(b);
    let here = hero_at(b);
    let of = |t: u16| (0..N).filter(|&i| cell[i] & 255 == t).collect::<Vec<_>>();
    let chests = if all { of(t::CHEST) } else { vec![] };
    let goals = if !chests.is_empty() { chests.clone() } else { of(t::EXIT) };
    let keys = of(t::KEY);
    let kg: Vec<usize> = keys.iter().chain(goals.iter()).copied().collect();
    let d0 = dig(&cell, here, keys.is_empty(), down, Some(&kg));
    let mut d = near(&d0, &goals);
    for &k in &keys { if d0[k] < FAR { d = d.min(d0[k] as i64 + near(&dig(&cell, k as i32, true, down, Some(&goals)), &goals)); } }
    if d >= FAR as i64 { d = 500; }
    let next = if !keys.is_empty() { &keys } else { &goals };
    chests.len() as i64 * 40 + d + danger(b, &cell, next, near(&d0, next))
}
fn danger(b: &Bk, cell: &[u16; N], targets: &[usize], mine: i64) -> i64 {
    if mine >= FAR as i64 || targets.is_empty() { return 0; }
    let mut p = 0;
    for ad in [a::E1, a::E2] {
        let e = (w(b, ad) as i32 - a::MAP as i32) >> 1;
        if e < 0 || e as usize >= N { continue; }
        let de = bfs(cell, e);
        let his = near(&de, targets);
        if his < mine { p += 30.min(mine - his); }
    }
    p
}
