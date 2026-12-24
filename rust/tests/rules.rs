// Правила бота против настоящей игры (были test/bot/rules.test.js и test/klad-bot.test.js):
// ходы героя по битам клеток, точка появления утонувшего, выстрел в падении, «пройден», снимок, модель dig.
use bkcore::bot::{key_code, replay, Core, Params, Rec, DOWN, LAT, LEFT, RIGHT, UP};
use bkcore::klad::{self, a, t, Roms, CHUNK, FAR, FLOOR, N};
use bkcore::plan::to_obj;
use bkcore::Bk;
use std::sync::Arc;

const ROOT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/..");
fn roms() -> Arc<Roms> { Arc::new(Roms::load(&format!("{ROOT}/roms"))) }
fn plan(f: &str) -> Vec<Rec> {
    let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{ROOT}/data/plans/{f}.json")).unwrap()).unwrap();
    to_obj(&v["plan"])
}
const fn at(r: i32, c: i32) -> i32 { r * 32 + c }
fn walk(r: &Roms, n: u32) -> Bk { klad::start(r, "klad1", n, 1, false) }
fn rec_ptr(b: &Bk) -> u16 { klad::w(b, a::REC) }

/// Проиграть план по тактам страницы: tick(b, клетки до, герой до, человечки до); per(b, клетки, герой, клавиша) - после записи.
fn run_plan(b: &mut Bk, recs: &[Rec], mut tick: impl FnMut(&Bk, &[u16; N], i32, [i32; 2]), mut per: impl FnMut(&Bk, &[u16; N], i32, u8)) {
    for m in recs {
        let (c0, h0) = (klad::cells(b), klad::hero_at(b));
        if m.key != 0 { b.key(key_code(m.key)); b.key_down = true; }
        for i in 0..m.hold + m.wait {
            if i == m.hold { b.key_down = false; }
            let (c, h, f, l) = (klad::cells(b), klad::hero_at(b), klad::foes(b).map(|e| e.at), rec_ptr(b));
            b.run(CHUNK);
            if rec_ptr(b) != l { return; }
            tick(b, &c, h, f);
        }
        b.key_down = false;
        per(b, &c0, h0, m.key);
    }
}

#[test]
fn hero_moves_follow_cell_bits_or_land() {
    let r = roms();
    let mut n0 = 0;
    for n in [1, 3, 5, 7, 9, 13] {
        let mut b = walk(&r, n);
        run_plan(&mut b, &plan(&format!("klad1-walk-{n:02}")), |_, _, _, _| {}, |b, c, h, key| {
            if ![LEFT, RIGHT, UP, DOWN].contains(&key) || klad::lives(b) < 5 { return; }
            let to = klad::hero_at(b);
            if to == h { return; }
            let mut out = vec![];
            klad::moves(c, h as usize, false, &mut out);
            let ok: Vec<i32> = out.iter().flat_map(|&j| [j as i32, if c[j] & FLOOR != 0 { j as i32 } else { klad::land(c, j) as i32 }]).collect();
            n0 += 1;
            assert!(ok.contains(&to), "клад {n}: {key} из {h} в {to}, по битам {ok:?}");
        });
    }
    assert!(n0 > 300, "ходов {n0}");
}

#[test]
fn drowned_foe_respawns_at_its_record_point() {
    let r = roms();
    let mut seen = 0;
    for n in [2, 6, 8, 9, 12, 13, 15] {
        let mut b = walk(&r, n);
        let mut sp: Option<[i32; 2]> = None;
        run_plan(&mut b, &plan(&format!("klad1-walk-{n:02}")), |b, _, _, was| {
            let s = *sp.get_or_insert_with(|| klad::spawn(b));
            for (j, e) in klad::foes(b).iter().enumerate() {
                if was[j] >= 0 && (e.at - was[j]).abs() > 32 { seen += 1; assert_eq!(e.at, s[j], "клад {n}: человечек {}", j + 1); }
            }
        }, |_, _, _, _| {});
    }
    assert!(seen >= 15, "утоплений {seen}");
}

/// Дойти до клетки по кратчайшему пути модели, шаг за шагом.
fn goto(b: &mut Bk, to: i32) -> bool {
    for _ in 0..400 {
        let (c, h) = (klad::cells(b), klad::hero_at(b));
        if h == to { return true; }
        let mut out = vec![];
        klad::moves(&c, h as usize, false, &mut out);
        let Some(&j) = out.iter().filter(|&&j| klad::bfs(&c, j as i32)[to as usize] < FAR).min_by_key(|&&j| klad::bfs(&c, j as i32)[to as usize]) else { return false };
        let d = j as i32 - h;
        let k = if d == 1 { RIGHT } else if d == -1 { LEFT } else if d < 0 { UP } else { DOWN };
        b.key(key_code(k)); b.key_down = true;
        for _ in 0..100 { if klad::hero_at(b) != h { break; } b.run(CHUNK); }
        b.key_down = false;
        for _ in 0..300 { if klad::cells(b)[klad::hero_at(b) as usize] & FLOOR != 0 { break; } b.run(CHUNK); }
    }
    klad::hero_at(b) == to
}

#[test]
fn shot_while_falling_hangs_and_burns_the_brick_in_that_row() {
    let r = roms();
    let mut b = walk(&r, 20);
    for _ in 0..300 { b.run(CHUNK); }
    assert!(goto(&mut b, at(2, 8)));
    b.key(key_code(RIGHT)); b.key_down = true;
    for _ in 0..100 { if klad::hero_at(&b) != at(2, 8) { break; } b.run(CHUNK); }
    b.key_down = false;
    for _ in 0..200 { if klad::hero_at(&b) >> 5 >= 8 { break; } b.run(CHUNK); }
    assert_eq!(klad::hero_at(&b), at(8, 9), "падает по столбцу 9");
    b.key(key_code(LAT)); b.key_down = true;
    for _ in 0..100 {
        if klad::type_i(&b, at(8, 10)) == 0 { break; }
        b.run(CHUNK);
        assert_eq!(klad::hero_at(&b), at(8, 9), "висит, пока стреляет");
    }
    b.key_down = false;
    assert_eq!(klad::type_i(&b, at(8, 10)), 0, "кирпич (8,10) прогорел");
    for _ in 0..200 { if klad::cells(&b)[klad::hero_at(&b) as usize] & FLOOR != 0 { break; } b.run(CHUNK); }
    assert_eq!(klad::hero_at(&b), at(12, 9), "долетел вниз");
}

#[test]
fn passed_on_last_level_means_hero_on_exit() {
    let r = roms();
    let mut b = walk(&r, 20);
    for _ in 0..300 { b.run(CHUNK); }
    assert!(!klad::passed(&b, 20, 20), "на старте последнего уровня - нет");
    let exit = klad::of(&b, t::EXIT)[0];
    klad::ww(&mut b, a::HERO, (a::MAP + 2 * exit) as u16);
    assert!(klad::passed(&b, 20, 20), "герой на выходе последнего уровня - да");
    assert!(!klad::passed(&b, 20, 21), "не последний: нужен следующий номер");
}

#[test]
fn snapshot_and_load_restore_the_machine_exactly() {
    let r = roms();
    let mut core = Core::new(r, Params { game: "klad1".into(), level: 3, walk: true, all: false, lead: 0 });
    let s = core.snap();
    core.b.key(key_code(RIGHT)); core.b.key_down = true;
    for _ in 0..100 { core.b.run(CHUNK); }
    let after = core.snap();
    core.load(&s);
    assert!(core.snap().low == s.low && core.snap().r == s.r && core.snap().f == s.f, "откат - то же состояние");
    core.b.key(key_code(RIGHT)); core.b.key_down = true;
    for _ in 0..100 { core.b.run(CHUNK); }
    assert!(core.snap().low == after.low && core.snap().r == after.r, "тот же ход - то же состояние");
}

/// Состояние по ходу плана klad2.
fn klad2_at(level: u32, upto: usize) -> Bk {
    let r = roms();
    let mut b = klad::start(&r, "klad2", level, 1, true);
    for m in &plan(&format!("klad2-sleep-{level:02}"))[..upto] { replay(&mut b, m); }
    b
}

#[test]
fn dig_goes_down_from_a_burnt_brick_onto_a_ladder() {
    // «Клад-2» 7: ряд кирпичей над лестницей прожигают и спускаются по лестнице (17,3) -> (18,3)
    let b = klad2_at(7, 12);
    let (c, h) = (klad::cells(&b), klad::hero_at(&b));
    assert_eq!(h, at(15, 6));
    let d = klad::dig(&c, h, true, true, None);
    assert!(d[at(18, 3) as usize] < FAR, "лестница под прожжённым (17,3): {}", d[at(18, 3) as usize]);
    assert!(d[at(19, 6) as usize] < FAR, "клад (19,6): {}", d[at(19, 6) as usize]);
}

#[test]
fn dig_regrowing_brick_holds_the_fallen_hero() {
    // «Клад-2» 16: герой упал за кладом (5,16) на зарастающий кирпич (6,16), потом уходит на лестницу (5,17)
    let b = klad2_at(16, 335);
    let (c, h) = (klad::cells(&b), klad::hero_at(&b));
    assert_eq!(c[at(6, 16) as usize] & 255, 23, "под кладом - зарастающий кирпич");
    let d = klad::dig(&c, h, true, true, None);
    assert!(d[at(5, 17) as usize] < FAR, "лестница (5,17): {}", d[at(5, 17) as usize]);
}
