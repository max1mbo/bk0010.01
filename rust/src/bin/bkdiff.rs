// SPDX-License-Identifier: AGPL-3.0-or-later
// Сверка с src/bk.js по записи rust/js/record.js: загрузка игр и все планы, хэш после каждого run.
// cargo run --release --bin bkdiff -- <каталог записи> <каталог roms>
use bkcore::Bk;
use std::{fs, time::Instant};

fn diff(a: &Bk, b: &Bk) -> String {
    let mut s = String::new();
    let (fa, fb) = (a.fields(), b.fields());
    for i in 0..Bk::FIELDS { if fa[i] != fb[i] { s += &format!(" поле{}: {} != {}", i, fa[i], fb[i]); } }
    for i in 0..8 { if a.r[i] != b.r[i] { s += &format!(" r{}: {:o} != {:o}", i, a.r[i], b.r[i]); } }
    let m: Vec<usize> = (0..0o100000).filter(|&i| a.mem[i] != b.mem[i]).collect();
    if !m.is_empty() { s += &format!(" память: {} байт, первый {:o}", m.len(), m[0]); }
    s
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (dir, roms) = (&args[1], &args[2]);
    let monitor = fs::read(format!("{roms}/monitor.rom")).unwrap();
    let mut bad = 0;
    for g in ["klad1", "klad1b", "klad2", "klad3"] {
        let want = Bk::from_dump(&fs::read(format!("{dir}/boot-{g}.bin")).unwrap());
        let got = Bk::boot(&monitor, &fs::read(format!("{roms}/{g}.bin")).unwrap());
        if got.hash() != want.hash() { bad += 1; println!("загрузка {g}: РАСХОЖДЕНИЕ{}", diff(&got, &want)); }
    }
    let mut names: Vec<String> = fs::read_dir(dir).unwrap().filter_map(|e| {
        let n = e.unwrap().file_name().into_string().unwrap();
        n.strip_suffix(".ops").map(String::from)
    }).collect();
    names.sort();
    let (mut cycles, mut secs, mut runs) = (0u64, 0f64, 0usize);
    for name in &names {
        let state = fs::read(format!("{dir}/{name}.state")).unwrap();
        let ops = fs::read(format!("{dir}/{name}.ops")).unwrap();
        let mut b = Bk::from_dump(&state);
        let c0 = b.cycles;
        let t = Instant::now();
        let (mut i, mut k, mut fail) = (0, 0, None);
        while i < ops.len() {
            match ops[i] {
                1 => {
                    let n = u32::from_le_bytes(ops[i + 1..i + 5].try_into().unwrap());
                    let h = u32::from_le_bytes(ops[i + 5..i + 9].try_into().unwrap());
                    i += 9;
                    b.run(n as u64);
                    k += 1;
                    if b.hash() != h { fail = Some(k); break; }
                }
                2 => { b.key(ops[i + 1]); i += 2; }
                _ => { b.key_down = ops[i + 1] != 0; i += 2; }
            }
        }
        secs += t.elapsed().as_secs_f64();
        cycles += b.cycles - c0;
        runs += k;
        match fail {
            Some(k) => { bad += 1; println!("{name}: РАСХОЖДЕНИЕ на run №{k} (такт {})", b.cycles); }
            None => {}
        }
    }
    println!("планов {}, run {}, тактов {:.0} млн; расхождений {bad}", names.len(), runs, cycles as f64 / 1e6);
    println!("скорость с хэшем: {:.1} МГц (БК - 3 МГц)", cycles as f64 / secs / 1e6);
    // Чистая скорость: те же журналы без хэша - сравнимо с rust/js/bench.js.
    let (mut cycles, t) = (0u64, Instant::now());
    for name in &names {
        let mut b = Bk::from_dump(&fs::read(format!("{dir}/{name}.state")).unwrap());
        let ops = fs::read(format!("{dir}/{name}.ops")).unwrap();
        let (c0, mut i) = (b.cycles, 0);
        while i < ops.len() {
            match ops[i] {
                1 => { b.run(u32::from_le_bytes(ops[i + 1..i + 5].try_into().unwrap()) as u64); i += 9; }
                2 => { b.key(ops[i + 1]); i += 2; }
                _ => { b.key_down = ops[i + 1] != 0; i += 2; }
            }
        }
        cycles += b.cycles - c0;
    }
    let s = t.elapsed().as_secs_f64();
    println!("rust: тактов {:.0} млн, {s:.2} с, {:.1} МГц", cycles as f64 / 1e6, cycles as f64 / s / 1e6);
    std::process::exit(if bad > 0 { 1 } else { 0 });
}
