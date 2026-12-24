// SPDX-License-Identifier: AGPL-3.0-or-later
//! Редактор лабиринтов (docs/editor.md): зал, правила, проверка моделью бота, набор в JSON.
use crate::klad::{self, a, t, Roms, N};
use crate::Bk;
use serde_json::{json, Value};

pub type Rc = (usize, usize);

/// Зал: 704 клетки (типы 0-14, как ниблы упакованной карты), герой, 0-2 человечка, 0-2 двери.
#[derive(Clone, Debug, PartialEq)]
pub struct Level { pub cells: Vec<u8>, pub hero: Rc, pub foes: Vec<Rc>, pub doors: Vec<Rc> }

/// Замечание проверки: error - играть и класть в репозиторий нельзя; иначе - предупреждение.
#[derive(Clone, Debug)]
pub struct Issue { pub code: &'static str, pub error: bool, pub cells: Vec<usize>, pub text: String }
fn issue(code: &'static str, error: bool, cells: Vec<usize>, text: impl Into<String>) -> Issue { Issue { code, error, cells, text: text.into() } }

const fn ix((r, c): Rc) -> usize { r * 32 + c }
fn in_map(v: &Value) -> Option<Rc> {
    let (r, c) = (v.get(0)?.as_u64()? as usize, v.get(1)?.as_u64()? as usize);
    (r < 22 && c < 32 && v.as_array()?.len() == 2).then_some((r, c))
}

impl Level {
    /// Из текста (как LESSONS в src/klad.js): P - герой, M и N - человечки, D - дверь, O - открытая дверь.
    pub fn from_rows(rows: &[String]) -> Result<Level, String> {
        if rows.len() != 22 { return Err(format!("рядов {}", rows.len())); }
        let (mut cells, mut hero, mut foes, mut doors) = (vec![0u8; N], None, [None, None], vec![]);
        for (r, row) in rows.iter().enumerate() {
            let ch: Vec<char> = row.chars().collect();
            if ch.len() != 32 { return Err(format!("ряд {r}: длина {}", ch.len())); }
            for (c, &x) in ch.iter().enumerate() {
                cells[r * 32 + c] = match x { 'E' => 1, '$' => 4, 'L' => 5, 'K' => 6, '-' => 7, 'H' => 8, 'O' => 9, 'D' => 10, '#' => 11, '%' => 12, '~' => 13, 'w' => 14, _ => 0 };
                match x { 'P' => hero = Some((r, c)), 'M' => foes[0] = Some((r, c)), 'N' => foes[1] = Some((r, c)), 'D' | 'O' => doors.push((r, c)), _ => {} }
            }
        }
        Ok(Level { cells, hero: hero.ok_or("нет героя")?, foes: foes.into_iter().flatten().collect(), doors })
    }
    /// Упакованная карта в hex (352 байта, чётная клетка - младший нибл).
    pub fn pack(&self) -> String { (0..352).map(|i| format!("{:02x}", self.cells[2 * i] | self.cells[2 * i + 1] << 4)).collect() }
    pub fn to_json(&self) -> Value {
        let rc = |&(r, c): &Rc| json!([r, c]);
        json!({ "map": self.pack(), "hero": rc(&self.hero), "foes": self.foes.iter().map(rc).collect::<Vec<_>>(), "doors": self.doors.iter().map(rc).collect::<Vec<_>>() })
    }
    /// Из JSON набора - строго: чужие данные (docs/editor.md, раздел 4).
    pub fn from_json(v: &Value) -> Result<Level, String> {
        let hex = v["map"].as_str().ok_or("map")?;
        if hex.len() != 704 || !hex.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) { return Err("map: 704 шестнадцатеричных знака".into()); }
        let mut cells = vec![0u8; N];
        for i in 0..352 { let x = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap(); cells[2 * i] = x & 15; cells[2 * i + 1] = x >> 4; }
        if cells.iter().any(|&t| t > 14) { return Err("map: тип 15".into()); }
        let list = |k: &str| -> Result<Vec<Rc>, String> {
            match &v[k] { Value::Null => Ok(vec![]), Value::Array(a) if a.len() <= 2 => a.iter().map(|x| in_map(x).ok_or(format!("{k}: клетка"))).collect(), _ => Err(format!("{k}: не больше двух")) }
        };
        Ok(Level { cells, hero: in_map(&v["hero"]).ok_or("hero")?, foes: list("foes")?, doors: list("doors")? })
    }
}

fn w(b: &Bk, at: usize) -> usize { b.mem[at] as usize | (b.mem[at + 1] as usize) << 8 }
fn ww(b: &mut Bk, at: usize, v: usize) { b.mem[at] = v as u8; b.mem[at + 1] = (v >> 8) as u8; }
fn cell_of(p: usize) -> Option<Rc> { (p > a::MAP && p < a::MAP + 2 * N).then(|| { let i = (p - a::MAP) / 2; (i / 32, i % 32) }) }

/// Зал n (с 1) из загруженной игры - чтобы открыть исходный уровень в редакторе.
pub fn from_game(b: &Bk, n: u32) -> Level {
    let (map, rec) = (a::MAPS + (n as usize - 1) * 352, a::REC0 + (n as usize - 1) * 20);
    let mut cells = vec![0u8; N];
    for i in 0..352 { let x = b.mem[map + i]; cells[2 * i] = x & 15; cells[2 * i + 1] = x >> 4; }
    let some = |k: usize| cell_of(w(b, rec + k));
    Level { cells, hero: cell_of(w(b, rec + 8)).unwrap_or((0, 0)), foes: [12, 16].into_iter().filter_map(some).collect(), doors: [4, 6].into_iter().filter_map(some).collect() }
}

/// Записать зал в слот n (с 1): карта (с метками 2 и 3 на старте человечков) и запись уровня.
pub fn install(b: &mut Bk, n: u32, lv: &Level) {
    let (map, rec) = (a::MAPS + (n as usize - 1) * 352, a::REC0 + (n as usize - 1) * 20);
    let mut cells = lv.cells.clone();
    for (j, &f) in lv.foes.iter().enumerate() { if cells[ix(f)] == 0 { cells[ix(f)] = 2 + j as u8; } }
    for i in 0..352 { b.mem[map + i] = cells[2 * i] | cells[2 * i + 1] << 4; }
    let ptr = |rc: Rc| a::MAP + 2 * ix(rc);
    let scr = |(r, c): Rc| r * 512 + c * 2;
    let door = |k: usize| lv.doors.get(k).map_or(a::MAP, |&d| ptr(d));
    let foe = |k: usize| lv.foes.get(k).map_or((0, 0), |&f| (ptr(f), scr(f)));
    let words = [0, map, door(0), door(1), ptr(lv.hero), scr(lv.hero), foe(0).0, foe(0).1, foe(1).0, foe(1).1];
    for (k, v) in words.into_iter().enumerate() { ww(b, rec + 2 * k, v); }
}

/// Правила раздела 2 - без эмулятора.
pub fn rules(lv: &Level) -> Vec<Issue> {
    let mut out = vec![];
    let of = |f: &dyn Fn(u8) -> bool| (0..N).filter(|&i| f(lv.cells[i])).collect::<Vec<_>>();
    let free = |i: usize| lv.cells[i] == 0 || lv.cells[i] == 2 || lv.cells[i] == 3;
    if lv.cells[ix(lv.hero)] != 0 { out.push(issue("hero", true, vec![ix(lv.hero)], "герой должен стоять на пустой клетке")); }
    if lv.foes.len() > 2 { out.push(issue("foes", true, lv.foes.iter().map(|&f| ix(f)).collect(), "человечков не больше двух")); }
    for &f in &lv.foes { if !free(ix(f)) || f == lv.hero { out.push(issue("foes", true, vec![ix(f)], "человечек должен стоять на пустой клетке")); } }
    if lv.foes.len() == 2 && lv.foes[0] == lv.foes[1] { out.push(issue("foes", true, vec![ix(lv.foes[0])], "два человечка на одной клетке")); }
    // двери записи - на клетке 10 или 9; каждая закрытая (10) - в записи, иначе ключ её не откроет; лишние 9 - открытый проход
    let rec: Vec<usize> = lv.doors.iter().map(|&d| ix(d)).collect();
    let bad: Vec<usize> = rec.iter().copied().filter(|&i| lv.cells[i] != t::DOOR as u8 && lv.cells[i] != t::TRAP as u8).collect();
    if !bad.is_empty() { out.push(issue("doors", true, bad, "в записи зала дверь, а на карте её нет")); }
    let lost: Vec<usize> = of(&|t| t == t::DOOR as u8).into_iter().filter(|i| !rec.contains(i)).collect();
    if !lost.is_empty() { out.push(issue("doors", true, lost, "дверь не в записи зала - ключ её не откроет (не больше двух дверей)")); }
    let keys = of(&|t| t == t::KEY as u8);
    let closed = of(&|t| t == t::DOOR as u8);
    if !closed.is_empty() && keys.is_empty() { out.push(issue("door-no-key", true, closed, "есть дверь, но нет ключа")); }
    if keys.len() > 1 { out.push(issue("keys-extra", false, keys, "ключ нужен один, лишние просто берутся")); }
    let exits = of(&|t| t == t::EXIT as u8);
    if exits.is_empty() || exits.len() > 2 { out.push(issue("exits", true, exits, "выходов должно быть 1 или 2")); }
    out
}

/// Снимок для проверок: «Клад» загружен, человечки спят (модели они не нужны).
pub fn base(roms: &Roms) -> Bk { klad::start(roms, "klad1", 1, 1, true) }

/// Правила и модель: зал разворачивает сама игра (слот 2 снимка), достижимость - klad::dig, как у бота.
pub fn check(base: &Bk, lv: &Level) -> Vec<Issue> {
    let mut out = rules(lv);
    if out.iter().any(|i| i.error) { return out; }
    let mut b = base.clone();
    install(&mut b, 2, lv);
    klad::jump(&mut b, 2);
    for _ in 0..crate::bot::LEAD { b.run(klad::CHUNK); }   // клетки раскладываются по ходу вступления
    let cell = klad::cells(&b);
    let ty = |i: usize| cell[i] & 255;
    let of = |f: &dyn Fn(u16) -> bool| (0..N).filter(|&i| f(ty(i))).collect::<Vec<_>>();
    let (keys, exits, closed) = (of(&|t| t == t::KEY), of(&|t| t == t::EXIT), of(&|t| t == t::DOOR));
    let open0 = closed.is_empty() || keys.is_empty();
    let hero = klad::hero_at(&b);
    let chests = of(&|t| t == t::CHEST || t == t::LIFE);
    let targets: Vec<usize> = chests.iter().chain(&keys).chain(&exits).copied().collect();
    let d0 = klad::dig(&cell, hero, open0, true, Some(&targets));
    let got_key: Vec<usize> = keys.iter().copied().filter(|&k| d0[k] < klad::FAR).collect();
    let mut dk = vec![klad::FAR; N];
    for &k in &got_key { for (x, d) in dk.iter_mut().zip(klad::dig(&cell, k as i32, true, true, Some(&targets))) { *x = (*x).min(d); } }
    let reach = |i: usize| d0[i] < klad::FAR || dk[i] < klad::FAR;
    if !exits.iter().any(|&e| reach(e)) { out.push(issue("no-exit-path", false, exits.clone(), "модель не видит пути к выходу")); }
    if !closed.is_empty() && !keys.is_empty() && got_key.is_empty() { out.push(issue("key-unreachable", false, keys.clone(), "модель не видит пути к ключу")); }
    let open = open0 || !got_key.is_empty();
    for &c in &chests {
        if !reach(c) { out.push(issue("chest-unreachable", false, vec![c], "модель не видит пути к кладу")); }
        else if !exits.iter().any(|&e| klad::dig(&cell, c as i32, open, true, Some(&exits))[e] < klad::FAR) {
            out.push(issue("chest-dead-end", false, vec![c], "модель не видит пути к выходу после этого клада"));
        }
    }
    out
}

/// Проверка в JSON для страницы редактора: [{ code, error, cells, text }].
pub fn check_json(base: &Bk, level: &str) -> String {
    let v: Value = match serde_json::from_str(level) { Ok(v) => v, Err(e) => return json!([{ "code": "json", "error": true, "cells": [], "text": e.to_string() }]).to_string() };
    match Level::from_json(&v) {
        Err(e) => json!([{ "code": "format", "error": true, "cells": [], "text": e }]).to_string(),
        Ok(lv) => Value::Array(check(base, &lv).into_iter().map(|i| json!({ "code": i.code, "error": i.error, "cells": i.cells, "text": i.text })).collect()).to_string(),
    }
}
