// SPDX-License-Identifier: AGPL-3.0-or-later
//! Полный перебор подзадачи на эмуляторе, без модели и оценки: достижимо ли вообще - и как.
//! Обход в ширину по действиям ядра (Core::expand: шаги, ожидание, выстрелы, выстрелы в падении), одинаковые
//! состояния склеиваются по Core::key (герой, человечки, карта); --timing добавляет в ключ фазу героя.
//!   reach набор уровень --goal "r,c r,c" [--from план.json N] [--rows a-b] [--cols c-d] [--timing] [--nw 12] [--max 5000000] [--sec 1800]
//! --from: старт - N записей плана (после его вступления); --rows/--cols - не выпускать героя из области.
//! Цель - взят любой из кладов (ключей) в клетках --goal, или герой в любой из клеток --cells, или пройден уровень.
//! --free: собранные клады в ключе не различать. Путь пишется в runs/reach-<набор>-NN.json.
use bkcore::bot::{replay, Act, Child, Core, Params, Rec, Snap};
use bkcore::klad::{self, Roms};
use bkcore::plan::to_obj;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Instant;

struct T { up: u32, act: Act, mv: Vec<Rec>, t: u64 }

fn arg<'a>(a: &'a [String], k: &str) -> Option<&'a str> { a.iter().position(|x| x == k).and_then(|i| a.get(i + 1)).map(|s| s.as_str()) }
fn range(s: &str) -> (i32, i32) { let (a, b) = s.split_once('-').unwrap(); (a.parse().unwrap(), b.parse().unwrap()) }

fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a.len() < 3 { eprintln!("reach набор уровень --goal \"r,c ...\" [--from план.json N] [--rows a-b] [--cols c-d] [--timing] [--nw 12] [--max N] [--sec S]"); std::process::exit(2); }
    let root = std::env::var("BK_ROOT").unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/..").into());
    klad::load_sets(&root);
    let roms = Arc::new(Roms::load(&format!("{root}/roms")));
    let (set, level) = (a[1].clone(), a[2].parse::<u32>().unwrap());
    let (game, m) = set.split_once('-').unwrap_or((&set, "sleep"));
    let (walk, all) = (m == "walk" || m == "allwalk", m == "all" || m == "allwalk");
    let goals: Vec<i32> = arg(&a, "--goal").unwrap_or("").split_whitespace()
        .map(|p| { let (r, c) = p.split_once(',').unwrap(); r.parse::<i32>().unwrap() * 32 + c.parse::<i32>().unwrap() }).collect();
    let rows = arg(&a, "--rows").map(range).unwrap_or((0, 21));
    let cols = arg(&a, "--cols").map(range).unwrap_or((0, 31));
    let timing = a.iter().any(|x| x == "--timing");
    // --free: собранные клады не различать (на ходы героя они не влияют) - пространство без множителя 2^кладов
    let free = a.iter().any(|x| x == "--free");
    // --coarse 1: ключ - клетка героя и взятые ключи; 2: ещё и какие кирпичи прострелены (без стадии зарастания).
    // Грубая склейка теряет полноту, но не правдивость: найденный путь - настоящие действия на эмуляторе.
    // --foe "r1-r2,c1-c2": цель - оба человечка в этой области (выманить и сбросить)
    let foe_box: Option<((i32, i32), (i32, i32))> = arg(&a, "--foe").map(|v| { let (r, c) = v.split_once(',').unwrap(); (range(r), range(c)) });
    // --foe-id 0|1: цель --foe только для этого человечка (иначе - для обоих)
    let foe_id: Option<usize> = arg(&a, "--foe-id").and_then(|v| v.parse().ok());
    // --hero-rows a-b: цель --foe засчитывается, только если герой в этих рядах (сбросил и остался наверху)
    let hero_rows = arg(&a, "--hero-rows").map(range).unwrap_or((0, 21));
    // --beam-h: в луче - оценка модели бота (h узла: путь через ключ к выходу или кладам)
    let beam_h = a.iter().any(|x| x == "--beam-h");
    // --need-path: цель --foe засчитывается, только если модель видит путь дальше (h < 500)
    let need_path = a.iter().any(|x| x == "--need-path");
    // --immure: цель --foe - человечек в области и замурован (klad::pocket <= 2: дыра, через которую вошёл, заросла)
    let immure = a.iter().any(|x| x == "--immure");
    // --foe-stay: человечки (замурованные) не должны покидать свои клетки на старте - иначе ветка отброшена
    let foe_stay = a.iter().any(|x| x == "--foe-stay");
    let clock = a.iter().any(|x| x == "--clock");
    let lead_h = a.iter().any(|x| x == "--lead");
    // --foe-not "r1-r2,c1-c2": человечек сюда попадать не должен (такие состояния отбрасываем)
    let foe_not: Option<((i32, i32), (i32, i32))> = arg(&a, "--foe-not").map(|v| { let (r, c) = v.split_once(',').unwrap(); (range(r), range(c)) });
    let beam: usize = arg(&a, "--beam").and_then(|v| v.parse().ok()).unwrap_or(0);
    // близость к цели --foe: сумма расстояний (по рядам с весом 2) нужных человечков до области
    // --cells: цель - герой в любой из клеток
    let cells: Vec<i32> = arg(&a, "--cells").unwrap_or("").split_whitespace()
        .map(|p| { let (r, c) = p.split_once(',').unwrap(); r.parse::<i32>().unwrap() * 32 + c.parse::<i32>().unwrap() }).collect();
    let far = |inf: &bkcore::bot::Info| -> i32 {
        let Some(((r1, r2), (c1, c2))) = foe_box else {
            // цель --cells: расстояние героя до ближайшей клетки
            return cells.iter().map(|&g| 2 * ((g >> 5) - (inf.hero >> 5)).abs() + ((g & 31) - (inf.hero & 31)).abs()).min().unwrap_or(0);
        };
        let d = |f: i32| { let (r, c) = (f >> 5, f & 31); 2 * (r1 - r).max(r - r2).max(0) + 2 * (c1 - c).max(c - c2).max(0) };
        // --lead: герой ведёт - его расстояние до области тоже в счёт (вполовину)
        (if lead_h { d(inf.hero) / 2 } else { 0 }) + inf.foes.iter().enumerate().filter(|(j, _)| foe_id.is_none_or(|k| k == *j)).map(|(_, &f)| {
            if f < 0 { return 100; }
            let (r, c) = (f >> 5, f & 31);
            2 * (r1 - r).max(r - r2).max(0) + 2 * (c1 - c).max(c - c2).max(0)
        }).sum::<i32>()
    };
    let coarse: u8 = arg(&a, "--coarse").and_then(|v| v.parse().ok()).unwrap_or(0);
    let nw: usize = arg(&a, "--nw").and_then(|v| v.parse().ok()).unwrap_or(12);
    let max: usize = arg(&a, "--max").and_then(|v| v.parse().ok()).unwrap_or(5_000_000);
    let sec: f64 = arg(&a, "--sec").and_then(|v| v.parse().ok()).unwrap_or(1800.0);

    // старт: вступление плана и его первые N записей, иначе - старт уровня
    let from = arg(&a, "--from").map(|f| {
        let rec: Value = serde_json::from_str(&std::fs::read_to_string(f).unwrap()).unwrap();
        let n: usize = a[a.iter().position(|x| x == "--from").unwrap() + 2].parse().unwrap();
        (to_obj(&rec["plan"]), n)
    });
    let lead = from.as_ref().map_or(bkcore::bot::LEAD, |(r, _)| r[0].wait);
    let params = Params { game: game.into(), level, walk, all, lead };
    let mut cores: Vec<Core> = (0..nw).map(|_| { let mut c = Core::new(roms.clone(), params.clone()); c.blind = !beam_h && !need_path; c }).collect();
    let mut prefix: Vec<Rec> = vec![Rec { key: 0, hold: 0, wait: lead }];
    let s0 = cores[0].start.clone();
    cores[0].load(&s0);
    if let Some((recs, n)) = &from { for m in &recs[1..=*n] { replay(&mut cores[0].b, m); prefix.push(*m); } }
    let root_snap = cores[0].snap();
    let rc = |i: i32| format!("({},{})", i >> 5, i & 31);
    let hero0 = klad::hero_at(&cores[0].b);
    let foes0 = cores[0].info().foes;
    println!("{set} {level}: старт - герой {}, кладов {}, цель {} {}, область ряды {}-{} столбцы {}-{}{}", rc(hero0), cores[0].left(),
        goals.iter().map(|&g| rc(g)).collect::<Vec<_>>().join(" "), cells.iter().map(|&g| format!("герой{}", rc(g))).collect::<Vec<_>>().join(" "), rows.0, rows.1, cols.0, cols.1, if timing { ", с фазой героя" } else { "" });

    // ключ состояния; с --timing - ещё фаза и экранный адрес героя (слова 14420-14426)
    let key_of = |n: &bkcore::bot::Node| -> u128 {
        use std::hash::{Hash, Hasher};
        let base = if coarse > 0 {
            let (mut h1, mut h2) = (std::collections::hash_map::DefaultHasher::new(), std::collections::hash_map::DefaultHasher::new());
            1u8.hash(&mut h1); 2u8.hash(&mut h2);
            for h in [&mut h1, &mut h2] {
                n.info.hero.hash(h);
                n.info.sig.split_once(",k").map_or("", |x| x.1).hash(h);   // взятые ключи
                if coarse >= 2 { for i in 0..klad::N { let t = n.s.low[klad::a::MAP + 2 * i] as u16; (t == klad::t::BRICK).hash(h); } }
            }
            (h1.finish() as u128) << 64 | h2.finish() as u128
        } else if free {
            let (mut h1, mut h2) = (std::collections::hash_map::DefaultHasher::new(), std::collections::hash_map::DefaultHasher::new());
            1u8.hash(&mut h1); 2u8.hash(&mut h2);
            for h in [&mut h1, &mut h2] {
                n.info.hero.hash(h); n.info.foes.hash(h);
                for i in 0..klad::N { let t = n.s.low[klad::a::MAP + 2 * i] as u16; (if t == klad::t::CHEST || t == klad::t::LIFE { 0 } else { t }).hash(h); }
            }
            (h1.finish() as u128) << 64 | h2.finish() as u128
        } else { n.key };
        if !timing { return base; }
        let mut h = std::collections::hash_map::DefaultHasher::new();
        base.hash(&mut h);
        for ad in [0o14420usize, 0o14424, 0o14426] { n.s.low[ad].hash(&mut h); n.s.low[ad + 1].hash(&mut h); }
        base ^ (h.finish() as u128) << 64
    };
    let taken = |sig: &str| -> Option<i32> {
        let left: HashSet<i32> = sig.split(',').filter_map(|x| x.parse().ok()).collect();
        goals.iter().copied().find(|g| !left.contains(g))
    };
    let inside = |h: i32| { let (r, c) = (h >> 5, h & 31); r >= rows.0 && r <= rows.1 && c >= cols.0 && c <= cols.1 };

    let t0 = Instant::now();
    let mut seen: HashSet<u128> = HashSet::new();
    let mut cellset: HashSet<i32> = HashSet::new();   // клетки, где герой уже побывал
    let mut cell_at = 0usize;                         // глубина последней новой клетки
    let mut tree: Vec<T> = vec![T { up: u32::MAX, act: Act::Wait, mv: vec![], t: 0 }];
    let mut layer: Vec<(u32, Snap)> = vec![(0, root_snap)];
    let mut found: Option<(u32, String)> = None;
    let (mut n, mut depth, mut dead, mut out) = (0usize, 0usize, 0usize, 0usize);
    while !layer.is_empty() && found.is_none() && n < max && t0.elapsed().as_secs_f64() < sec {
        depth += 1;
        for c in cores.iter_mut() { c.reset(); }
        // слой делим между потоками, у каждого своё ядро
        let chunk = layer.len().div_ceil(nw);
        let kids: Vec<Vec<(u32, Child)>> = std::thread::scope(|sc| {
            let hs: Vec<_> = cores.iter_mut().zip(layer.chunks(chunk)).map(|(core, part)| sc.spawn(move || {
                let mut v = Vec::new();
                for (id, s) in part { for ch in core.expand(s) { v.push((*id, ch)); } }
                v
            })).collect();
            hs.into_iter().map(|h| h.join().unwrap()).collect()
        });
        n += layer.len();
        let mut next: Vec<(u32, Snap)> = Vec::new();
        let mut score: Vec<i32> = Vec::new();
        let mut where_: Vec<String> = Vec::new();
        for (up, ch) in kids.into_iter().flatten() {
            match ch {
                Child::Done(act, mv) => { tree.push(T { up, act, mv, t: 0 }); found = Some((tree.len() as u32 - 1, "уровень пройден".into())); break; }
                Child::Dead => dead += 1,
                Child::Dup => {}
                Child::Node(nd) => {
                    if !inside(nd.info.hero) { out += 1; continue; }
                    if foe_stay && nd.info.foes != foes0 { out += 1; continue; }
                    if let Some(((r1, r2), (c1, c2))) = foe_not {
                        if nd.info.foes.iter().any(|&f| f >= 0 && (r1..=r2).contains(&(f >> 5)) && (c1..=c2).contains(&(f & 31))) { out += 1; continue; }
                    }
                    let t = tree[up as usize].t + bkcore::bot::ticks(&nd.mv);
                    // --clock: время в ключе (с точностью 25 тактов) - различает ожидания, пока трава зарастает
                    let kk = if clock { key_of(&nd) ^ (t / 25) as u128 * 0x9e37_79b9_7f4a_7c15 } else { key_of(&nd) };
                    if !seen.insert(kk) { continue; }
                    if cellset.insert(nd.info.hero) { cell_at = depth; }
                    tree.push(T { up, act: nd.act.unwrap(), mv: nd.mv.clone(), t });
                    let id = tree.len() as u32 - 1;
                    if let Some(g) = taken(&nd.info.sig) { found = Some((id, format!("взят {}", rc(g)))); break; }
                    if let Some(((r1, r2), (c1, c2))) = foe_box {
                        let ty: Vec<u16> = if immure { (0..klad::N).map(|i| nd.s.low[klad::a::MAP + 2 * i] as u16).collect() } else { vec![] };
                        let inb = |f: i32| f >= 0 && (r1..=r2).contains(&(f >> 5)) && (c1..=c2).contains(&(f & 31)) && (!immure || klad::immured(&ty, f));
                        let hr = nd.info.hero >> 5;
                        if hr >= hero_rows.0 && hr <= hero_rows.1 && (!need_path || nd.h < 500) && nd.info.foes.iter().enumerate().all(|(j, &f)| foe_id.is_some_and(|k| k != j) || inb(f)) {
                            found = Some((id, format!("человечки {}в {} {}", if immure { "замурованы " } else { "" }, rc(nd.info.foes[0]), rc(nd.info.foes[1])))); break;
                        }
                    }
                    if cells.contains(&nd.info.hero) { found = Some((id, format!("герой в {}", rc(nd.info.hero)))); break; }
                    score.push(if beam_h { nd.h as i32 } else { far(&nd.info) });
                    where_.push(format!("герой {} человечки {} {}", rc(nd.info.hero), rc(nd.info.foes[0]), rc(nd.info.foes[1])));
                    next.push((id, nd.s));
                }
            }
        }
        let bi = (0..score.len()).min_by_key(|&i| score[i]);
        let best_far = bi.map_or(String::new(), |i| format!("{} ({})", score[i], where_[i]));
        println!("  глубина {depth}: слой {}, всего раскрыто {n}, состояний {}, гибелей {dead}, вне области {out}, клеток {} (новая на глубине {cell_at}), до цели {best_far} [{:.0} с]", next.len(), seen.len(), cellset.len(), t0.elapsed().as_secs_f64());
        // --beam W: в слое остаются W лучших (ближе к цели --foe); неполно, зато глубоко
        if beam > 0 && next.len() > beam {
            let mut ix: Vec<usize> = (0..next.len()).collect();
            ix.sort_by_key(|&i| score[i]);
            let mut keep = vec![false; next.len()];
            for &i in &ix[..beam] { keep[i] = true; }
            let mut k = 0;
            next.retain(|_| { k += 1; keep[k - 1] });
        }
        layer = next;
    }
    if std::env::var("BK_CELLS").is_ok() {
        let mut v: Vec<i32> = cellset.iter().copied().collect(); v.sort();
        println!("клетки героя: {}", v.iter().map(|&c| rc(c)).collect::<Vec<_>>().join(" "));
    }
    let Some((id, what)) = found else {
        println!("не достижимо: {} - раскрыто {n}, состояний {}, глубина {depth} [{:.0} с]",
            if layer.is_empty() { "перебор исчерпан" } else { "остановлен по пределу" }, seen.len(), t0.elapsed().as_secs_f64());
        return;
    };
    // путь от корня
    let mut path = vec![];
    let mut x = id;
    while x != 0 { path.push(x); x = tree[x as usize].up; }
    path.reverse();
    let mut recs = prefix.clone();
    for &p in &path { recs.extend(tree[p as usize].mv.iter().copied()); }
    println!("{what}: глубина {}, действия {:?} [{:.0} с]", path.len(), path.iter().map(|&p| tree[p as usize].act).collect::<Vec<_>>(), t0.elapsed().as_secs_f64());
    let f = format!("{root}/runs/reach-{set}-{level:02}.json");
    let v = json!({ "game": game, "level": level, "speed": 1, "enemies": if walk { "walk" } else { "sleep" }, "all": all, "ok": false,
        "note": format!("reach: {what}"), "plan": recs.iter().map(|m| json!([m.key, m.hold, m.wait])).collect::<Vec<_>>() });
    std::fs::create_dir_all(format!("{root}/runs")).unwrap();
    std::fs::write(&f, v.to_string() + "\n").unwrap();
    println!("путь с начала уровня: {f}");
}
