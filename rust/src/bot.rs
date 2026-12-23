// SPDX-License-Identifier: AGPL-3.0-or-later
// Ядро v2 (bot/core.js): уровень «Клада» на эмуляторе - снимок, ключ состояния, смысловые действия, раскрытие узла.
// Действие - данные, а не такты (см. bot/core.js); исполнение даёт записи плана [клавиша, держать, ждать].
// Снимок - только младшие 16 КБ памяти и регистры с полями машины.
use crate::klad::{self, a, t, Roms, CHUNK, FAR, FLOOR, N, THROUGH};
use crate::Bk;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::sync::Arc;

pub const LOW: usize = 0o40000;
pub const LEAD: u32 = 300;

/// Клавиши в порядке P.KEYS: 0 - нет, 1 right, 2 left, 3 up, 4 down, 5 lat, 6 rus.
pub const KEYS: [&str; 7] = ["", "right", "left", "up", "down", "lat", "rus"];
pub const RIGHT: u8 = 1;
pub const LEFT: u8 = 2;
pub const UP: u8 = 3;
pub const DOWN: u8 = 4;
pub const LAT: u8 = 5;
pub const RUS: u8 = 6;
pub fn key_code(k: u8) -> u8 {
    [0, crate::key::RIGHT, crate::key::LEFT, crate::key::UP, crate::key::DOWN, crate::key::LAT, crate::key::RUS][k as usize]
}
pub fn key_of(name: &str) -> u8 { KEYS.iter().position(|&k| k == name).unwrap_or(0) as u8 }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Act {
    Key(u8),                 // шаг (right left up down) или огонь (lat rus): до смены клетки / пока кирпич не прогорит
    Wait,                    // постоять 0,25 с
    W(u32),                  // постоять ровно n тактов страницы
    Fs(u8, u8, u8),          // шаг в пустоту, огонь в ряду падения
    Rec(u8, u32, u32),       // запись чужого плана как есть
}
pub const BASIC: [Act; 7] = [Act::Key(LEFT), Act::Key(RIGHT), Act::Key(UP), Act::Key(DOWN), Act::Wait, Act::Key(LAT), Act::Key(RUS)];
impl Act {
    pub fn is_shot(&self) -> bool { matches!(self, Act::Key(LAT) | Act::Key(RUS) | Act::Fs(..)) }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rec { pub key: u8, pub hold: u32, pub wait: u32 }
pub fn ticks(recs: &[Rec]) -> u64 { recs.iter().map(|m| (m.hold + m.wait) as u64).sum() }
/// Выстрелов в записях плана (клавиши lat/rus).
pub fn shots(recs: &[Rec]) -> usize { recs.iter().filter(|m| m.key == LAT || m.key == RUS).count() }

#[derive(Clone)]
pub struct Snap { pub low: Box<[u8]>, pub r: [u16; 8], pub f: [u64; Bk::FIELDS] }

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Info { pub hero: i32, pub foes: [i32; 2], pub holes: Vec<u16>, pub left: usize, pub sig: String, pub gone: u8 }

#[derive(Clone)]
pub struct Node { pub s: Snap, pub act: Option<Act>, pub mv: Vec<Rec>, pub key: u128, pub h: i64, pub info: Info }
pub enum Child { Node(Node), Done(Act, Vec<Rec>), Dead, Dup }

#[derive(Clone, Debug)]
pub struct Params { pub game: String, pub level: u32, pub walk: bool, pub all: bool, pub lead: u32 }

pub struct Core {
    pub b: Bk,
    pub p: Params,
    roms: Arc<Roms>,
    last: u32,
    pub need_all: bool,
    items: Vec<u16>,
    br: Vec<usize>,
    exits: Vec<usize>,
    pub lives0: u16,
    died: bool,
    lives_tick: u16,
    drowned: u8,
    pub start: Snap,
    mine: HashSet<u128>,
    out_memo: HashMap<(usize, bool, Vec<u16>), bool>,
    /// без оценки (h = 0): полный перебор, которому направление не нужно
    pub blind: bool,
}

fn h64<T: Hash>(x: &T, salt: u64) -> u64 { let mut h = std::collections::hash_map::DefaultHasher::new(); salt.hash(&mut h); x.hash(&mut h); h.finish() }

impl Core {
    pub fn new(roms: Arc<Roms>, p: Params) -> Core {
        let need_all = p.all || p.game == "klad2" || p.game == "klad3";
        let items = if p.all { vec![t::CHEST, t::LIFE] } else { vec![t::CHEST] };
        let mut b = klad::start_all(&roms, &p.game, p.level, 1, !p.walk, p.all);
        for _ in 0..p.lead { b.run(CHUNK); }
        let lives0 = klad::lives(&b);
        let br = klad::of(&b, t::BRICK);
        let exits = klad::of(&b, t::EXIT);
        let last = klad::levels(&p.game);
        let start = snap_of(&b);
        Core { b, p, roms, last, need_all, items, br, exits, lives0, died: false, lives_tick: lives0, drowned: 0, start,
            mine: HashSet::new(), out_memo: HashMap::new(), blind: false }
    }
    pub fn fresh(&self) -> Bk { klad::start_all(&self.roms, &self.p.game, self.p.level, 1, !self.p.walk, self.p.all) }
    pub fn reset(&mut self) { self.mine.clear(); }

    // ---- машина ----
    pub fn snap(&self) -> Snap { snap_of(&self.b) }
    pub fn load(&mut self, s: &Snap) {
        self.b.mem[..LOW].copy_from_slice(&s.low);
        self.b.r = s.r;
        self.b.set_fields(&s.f);
    }
    /// Такт страницы: жизни сторожатся каждый такт (жизнь за клад и гибель в одном действии), утонувшие - тоже.
    fn tick(&mut self) {
        self.b.run(CHUNK);
        let l = klad::lives(&self.b);
        if l < self.lives_tick { self.died = true; }
        self.lives_tick = l;
        self.drowned |= self.gone_now();
    }
    fn press(&mut self, k: u8) { self.b.key(key_code(k)); self.b.key_down = true; }
    fn ty(&self, i: usize) -> u16 { klad::type_at(&self.b, i) }
    /// Клетки предметов, которые ещё нужно взять.
    pub fn items_of(&self, b: &Bk) -> Vec<usize> { self.items.iter().flat_map(|&tt| klad::of(b, tt)).collect() }
    pub fn left_of(&self, b: &Bk) -> usize { self.items_of(b).len() }
    pub fn left(&self) -> usize { self.left_of(&self.b) }
    /// Пройден: уровень сменился; на последнем - герой на выходе, а в klad2/klad3 ещё и кладов на карте нет
    /// (иначе игра не засчитывает - ночью 2026-12-22 поиск принял такой финиш на klad2 20).
    pub fn passed_of(&self, b: &Bk) -> bool {
        klad::passed(b, self.p.level, self.last) && (klad::level_gt(b, self.p.level) || !self.need_all || klad::count(b, t::CHEST) == 0)
    }
    pub fn passed(&self) -> bool { self.passed_of(&self.b) }

    // ---- действия (Bot.act, Bot.replay, fallShot) ----
    fn leave(&mut self) -> u32 {
        let at = klad::hero_at(&self.b);
        if klad::type_i(&self.b, at) != t::EXIT || self.need_all && klad::count(&self.b, t::CHEST) > 0 { return 0; }
        let rec0 = klad::w(&self.b, a::REC);
        let mut wait = 0;
        while klad::w(&self.b, a::REC) == rec0 && wait < 400 { self.tick(); wait += 1; }
        wait
    }
    fn act(&mut self, a: Act) -> Option<Rec> {
        let before = klad::hero_at(&self.b);
        let c = klad::word_at(&self.b, before);
        match a {
            Act::Wait => {
                let mut wait = 0;
                while wait < 25 || klad::falling(&self.b) && wait < 300 { self.tick(); wait += 1; }
                Some(Rec { key: 0, hold: 0, wait: wait + self.leave() })
            }
            Act::Key(k) if k == LAT || k == RUS => {
                let dx: i32 = if k == LAT { 1 } else { -1 };
                let row = before & !31;
                let mut j: Option<i32> = None;
                let mut x = (before & 31) + dx;
                while (0..32).contains(&x) {
                    let tt = klad::type_i(&self.b, row + x);
                    if tt == t::WALL { break; }
                    if tt == t::BRICK { j = Some(row + x); break; }
                    x += dx;
                }
                let j = j?;
                let far = ((j & 31) - (before & 31)).unsigned_abs();
                let limit = 60 + 8 * far;
                let (mut hold, mut wait) = (0, 0);
                self.press(k);
                while hold < limit && klad::type_i(&self.b, j) != t::EMPTY { self.tick(); hold += 1; }
                self.b.key_down = false;
                if klad::type_i(&self.b, j) != t::EMPTY { return None; }
                while wait < 4 { self.tick(); wait += 1; }
                Some(Rec { key: k, hold, wait })
            }
            Act::Key(k) => {
                let bit = match k { RIGHT => klad::RIGHT, LEFT => klad::LEFT, UP => klad::UP, _ => klad::DOWN };
                if c & bit == 0 || c & FLOOR == 0 { return None; }
                let (mut hold, mut wait) = (0, 0);
                self.press(k);
                while hold < 100 && klad::hero_at(&self.b) == before { self.tick(); hold += 1; }
                self.b.key_down = false;
                if klad::hero_at(&self.b) == before { return None; }
                while klad::falling(&self.b) && wait < 300 { self.tick(); wait += 1; }
                Some(Rec { key: k, hold, wait: wait + self.leave() })
            }
            _ => unreachable!(),
        }
    }
    fn replay1(&mut self, m: Rec) {
        if m.key != 0 { self.press(m.key); }
        for _ in 0..m.hold { self.tick(); }
        self.b.key_down = false;
        for _ in 0..m.wait { self.tick(); }
    }
    pub fn falling_now(&self) -> bool {
        let c = klad::cell(&klad::cells(&self.b), klad::hero_at(&self.b));
        c & FLOOR == 0 || klad::w(&self.b, klad::HERO_STATE) == klad::FALLING && c & THROUGH != 0
    }
    fn brick_in(&self, row: usize, col: usize, dx: i32) -> i32 {
        let mut x = col as i32 + dx;
        while (0..klad::COLS as i32).contains(&x) {
            let tt = self.ty(row * 32 + x as usize);
            if tt == t::WALL { return -1; }
            if tt == t::BRICK { return (row * 32 + x as usize) as i32; }
            x += dx;
        }
        -1
    }
    fn fall_shot(&mut self, mv: u8, fire: u8, row: u8) -> Option<Vec<Rec>> {
        let row = row as i32;
        let before = klad::hero_at(&self.b);
        let (mut h1, mut w1, mut h2, mut w2) = (0, 0, 0, 0);
        self.press(mv);
        while h1 < 100 && klad::hero_at(&self.b) == before { self.tick(); h1 += 1; }
        self.b.key_down = false;
        if klad::hero_at(&self.b) == before { return None; }
        while klad::hero_at(&self.b) >> 5 < row && self.falling_now() && w1 < 300 { self.tick(); w1 += 1; }
        if klad::hero_at(&self.b) >> 5 != row { return None; }
        let j = self.brick_in(row as usize, (klad::hero_at(&self.b) & 31) as usize, if fire == LAT { 1 } else { -1 });
        if j < 0 { return None; }
        let j = j as usize;
        let limit = 60 + 8 * ((j as i32 & 31) - (klad::hero_at(&self.b) & 31)).unsigned_abs();
        self.press(fire);
        while h2 < limit && self.b.mem[a::MAP + 2 * j] != 0 { self.tick(); h2 += 1; }
        self.b.key_down = false;
        if self.b.mem[a::MAP + 2 * j] != 0 { return None; }
        while self.falling_now() && w2 < 300 { self.tick(); w2 += 1; }
        Some(vec![Rec { key: mv, hold: h1, wait: w1 }, Rec { key: fire, hold: h2, wait: w2 }])
    }
    /// Ряды пролёта после шага в пустоту, где в падении есть по чему стрелять.
    pub fn fall_shots(&self) -> Vec<Act> {
        let c = klad::cells(&self.b);
        let h = klad::hero_at(&self.b);
        let mut out = Vec::new();
        let mut m = Vec::new();
        klad::moves_i(&c, h, false, &mut m);
        for (mv, d) in [(LEFT, -1i32), (RIGHT, 1), (DOWN, 32)] {
            let to = h + d;
            if to < 0 || !m.contains(&(to as usize)) || c[to as usize] & FLOOR != 0 { continue; }
            let to = to as usize;
            let l = klad::land(&c, to);
            if l < 0 { continue; }
            for r in to >> 5..=(l as usize) >> 5 {
                for f in [LAT, RUS] { if self.brick_in(r, to & 31, if f == LAT { 1 } else { -1 }) >= 0 { out.push(Act::Fs(mv, f, r as u8)); } }
            }
        }
        out
    }
    /// Исполнить действие от текущего состояния: записи плана или None (не вышло).
    pub fn run(&mut self, a: Act) -> Option<Vec<Rec>> {
        self.died = false; self.lives_tick = klad::lives(&self.b); self.drowned = 0;
        match a {
            Act::Key(_) | Act::Wait => self.act(a).map(|m| vec![m]),
            Act::W(n) => { for _ in 0..n { self.tick(); } Some(vec![Rec { key: 0, hold: 0, wait: n }]) }
            Act::Fs(mv, f, r) => self.fall_shot(mv, f, r),
            Act::Rec(k, hold, wait) => { let m = Rec { key: k, hold, wait }; self.replay1(m); Some(vec![m]) }
        }
    }

    // ---- оценка ----
    fn race(&self, h: i64) -> i64 {
        if !self.p.walk || self.exits.is_empty() { return 0; }
        let c = klad::cells(&self.b);
        let dh0 = klad::bfs(&c, klad::hero_at(&self.b));
        let dh = self.exits.iter().map(|&x| dh0[x] as i64).min().unwrap();
        let hc = (if dh < FAR as i64 { dh } else { h }) * 20;
        let mut p = 0;
        for e in klad::foes(&self.b) {
            if e.at < 0 { continue; }
            let d = klad::bfs(&c, e.at);
            let de = self.exits.iter().map(|&x| d[x] as i64).min().unwrap();
            if de < FAR as i64 && de * 36 < hc { p += 30.min((hc - de * 36 + 35).div_euclid(36)); }
        }
        p
    }
    fn holes(&self) -> Vec<u16> { self.br.iter().filter(|&&i| self.ty(i) != t::BRICK).map(|&i| i as u16).collect() }
    fn out(&mut self, cell: &[u16; N], g: usize, open: bool) -> bool {
        let l = if cell[g] & FLOOR != 0 && cell[g] & THROUGH == 0 { g as isize } else { klad::land(cell, g) };
        if l < 0 { return false; }
        let k = (l as usize, open, self.holes());
        if let Some(&v) = self.out_memo.get(&k) { return v; }
        let e = klad::dig(cell, l as i32, open, true, Some(&self.exits));
        let v = self.exits.iter().any(|&x| e[x] < FAR);
        if self.out_memo.len() > 50000 { self.out_memo.clear(); }
        self.out_memo.insert(k, v);
        v
    }
    fn all_est(&mut self) -> i64 {
        const UNSURE: i64 = 100;
        let far = FAR as i64;
        let cell = klad::cells(&self.b);
        let here = klad::hero_at(&self.b);
        let items: Vec<usize> = self.items_of(&self.b);
        let keys = klad::of(&self.b, t::KEY);
        let goals = if !items.is_empty() { items.clone() } else { self.exits.clone() };
        let near = |d: &[i32], l: &[usize]| l.iter().fold(far, |m, &i| m.min(d[i] as i64));
        let kg: Vec<usize> = keys.iter().chain(goals.iter()).copied().collect();
        let d0 = klad::dig(&cell, here, keys.is_empty(), true, Some(&kg));
        let via_key: Vec<(i64, Vec<i32>)> = keys.iter().filter(|&&k| d0[k] < FAR).map(|&k| (d0[k] as i64, klad::dig(&cell, k as i32, true, true, Some(&goals)))).collect();
        if items.is_empty() {
            let mut d = near(&d0, &self.exits);
            for (dk, dd) in &via_key { d = d.min(dk + near(dd, &self.exits)); }
            return if d >= far { 500 } else { d };
        }
        let (mut direct, mut key) = (Vec::new(), Vec::new());
        for &g in &items {
            if d0[g] < FAR { direct.push((d0[g] as i64, g)); }
            for (dk, dd) in &via_key { if dd[g] < FAR { key.push((dk + dd[g] as i64, g)); } }
        }
        let mut best = far;
        direct.sort_by_key(|p| p.0);
        key.sort_by_key(|p| p.0);
        for (list, open) in [(&direct, keys.is_empty()), (&key, true)] {
            for &(d, g) in list.iter().take(3) { if d < best && self.out(&cell, g, open) { best = d; break; } }
        }
        if best < far { return items.len() as i64 * 40 + best; }
        items.len() as i64 * 40 + if !direct.is_empty() { direct[0].0 + UNSURE } else { 500 }
    }
    pub fn est(&mut self) -> i64 {
        let h = if self.p.all { self.all_est() } else { klad::estimate(&self.b, self.need_all, true) };
        if self.need_all && self.left() > 0 { h } else { h + self.race(h) }
    }
    /// Что осталось собрать: клетки кладов, «k», клетки ключей (ячейка архива подцелей).
    fn sig(&self) -> String {
        let mut v: Vec<String> = self.items_of(&self.b).into_iter().map(|i| i.to_string()).collect();
        v.push("k".into());
        v.extend(klad::of(&self.b, t::KEY).into_iter().map(|i| i.to_string()));
        v.join(",")
    }
    fn gone_now(&self) -> u8 {
        let sp = klad::spawn(&self.b);
        klad::foes(&self.b).iter().enumerate().fold(0, |m, (j, e)| m | if e.at == sp[j] && e.delay > 0 { 1 << j } else { 0 })
    }
    pub fn info(&self) -> Info {
        let f = klad::foes(&self.b);
        Info { hero: klad::hero_at(&self.b), foes: [f[0].at, f[1].at], holes: self.holes(),
            left: if self.need_all { self.left() } else { 0 }, sig: self.sig(), gone: self.gone_now() | self.drowned }
    }
    pub fn key(&self) -> u128 {
        let f = klad::foes(&self.b);
        let mut v = Vec::with_capacity(N + 12);
        v.extend_from_slice(&(klad::hero_at(&self.b) as i32).to_le_bytes());
        v.extend_from_slice(&f[0].at.to_le_bytes());
        v.extend_from_slice(&f[1].at.to_le_bytes());
        for i in 0..N { v.push(self.b.mem[a::MAP + 2 * i]); }
        (h64(&v, 2) as u128) << 64 | h64(&v, 3) as u128
    }
    pub fn dead(&self) -> bool {
        let h = klad::hero_at(&self.b) as i32;
        self.died || klad::foes(&self.b).iter().any(|e| e.at == h)
    }

    // ---- узлы ----
    pub fn node(&mut self) -> Node {
        let h = self.est();
        Node { s: self.snap(), act: None, mv: vec![], key: self.key(), h, info: self.info() }
    }
    pub fn root(&mut self) -> Node { let s = self.start.clone(); self.load(&s); self.node() }
    /// Раскрыть узел: потомки по действиям BASIC и выстрелам в падении.
    pub fn expand(&mut self, s: &Snap) -> Vec<Child> {
        self.load(s);
        let left0 = if self.need_all { self.left() } else { 0 };
        let mut acts: Vec<Act> = BASIC.to_vec();
        acts.extend(self.fall_shots());
        let mut out = Vec::new();
        for a in acts {
            self.load(s);
            let Some(m) = self.run(a) else { continue; };
            if self.passed() {
                if self.p.all && left0 > 0 { out.push(Child::Dead); continue; }
                out.push(Child::Done(a, m));
                break;
            }
            if self.dead() { out.push(Child::Dead); continue; }
            let k = self.key();
            if !self.mine.insert(k) { out.push(Child::Dup); continue; }
            let h = if self.blind { 0 } else { self.est() };
            out.push(Child::Node(Node { s: self.snap(), act: Some(a), mv: m, key: k, h, info: self.info() }));
        }
        out
    }
    /// Исполнить действия с нуля: записи плана (с ожиданием старта) или None.
    pub fn exec(&mut self, acts: &[Act]) -> Option<Vec<Rec>> {
        let s = self.start.clone();
        self.load(&s);
        let mut out = vec![Rec { key: 0, hold: 0, wait: self.p.lead }];
        for &a in acts {
            let n0 = if self.p.all { self.left() } else { 0 };
            let m = self.run(a)?;
            out.extend(m);
            if self.dead() { return None; }
            if self.passed() { return if self.p.all && n0 > 0 { None } else { Some(out) }; }
        }
        None
    }
    /// Проверка записей плана с нуля на свежей машине: пройден и (для «все клады») без кладов на карте.
    pub fn verify(&self, recs: &[Rec]) -> bool {
        let mut r = self.fresh();
        for m in recs {
            let n = if self.need_all { self.left_of(&r) } else { 0 };
            replay(&mut r, m);
            if self.passed_of(&r) { return !self.need_all || n == 0; }
        }
        false
    }
}
pub fn snap_of(b: &Bk) -> Snap { Snap { low: b.mem[..LOW].to_vec().into_boxed_slice(), r: b.r, f: b.fields() } }
pub fn replay(b: &mut Bk, m: &Rec) {
    if m.key != 0 { b.key(key_code(m.key)); b.key_down = true; }
    for _ in 0..m.hold { b.run(CHUNK); }
    b.key_down = false;
    for _ in 0..m.wait { b.run(CHUNK); }
}
