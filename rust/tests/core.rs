// Ядро, план, поиск, укорачиватель, клад за кладом (были test/bot/core.test.js).
use bkcore::bot::{Act, Core, Params, Rec, RIGHT};
use bkcore::klad::{self, a, Roms};
use bkcore::plan::{from_records, guide_acts, guide_lead, guide_track, params_of, to_arr, to_obj};
use bkcore::search::{search, shorten, Opts};
use bkcore::stages::{cell_key, stages};
use bkcore::bot::ticks;
use serde_json::Value;
use std::sync::Arc;

const ROOT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/..");
fn roms() -> Arc<Roms> { Arc::new(Roms::load(&format!("{ROOT}/roms"))) }
fn read(f: &str) -> Value { serde_json::from_str(&std::fs::read_to_string(format!("{ROOT}/data/plans/{f}.json")).unwrap()).unwrap() }
fn fixture(f: &str) -> Vec<Rec> { to_obj(&serde_json::from_str(&std::fs::read_to_string(format!("{ROOT}/rust/tests/data/{f}.json")).unwrap()).unwrap()) }
fn p(game: &str, level: u32, walk: bool, all: bool, lead: u32) -> Params { Params { game: game.into(), level, walk, all, lead } }
fn core_for(r: &Arc<Roms>, rec: &Value) -> (Core, Vec<Rec>) {
    let recs = to_obj(&rec["plan"]);
    let mut pp = params_of(rec, None); pp.lead = recs[0].wait;
    (Core::new(r.clone(), pp), recs)
}
fn quiet() -> Opts { Opts { quiet: true, ..Default::default() } }
/// Ядро на месте записанного фрагмента: старт и записи после паузы.
fn core_at(r: &Arc<Roms>, pp: Params, recs: &[Rec]) -> Core {
    let mut core = Core::new(r.clone(), Params { lead: recs[0].wait, ..pp });
    let s = core.start.clone(); core.load(&s);
    for m in &recs[1..] { core.run(Act::Rec(m.key, m.hold, m.wait)); }
    core
}

#[test]
fn records_to_actions_and_back_cycle_for_cycle_in_every_set() {
    let r = roms();
    for f in ["klad1-sleep-03", "klad1-walk-17", "klad1-all-05", "klad1-allwalk-05", "klad1b-sleep-02", "klad2-sleep-01", "klad3-sleep-07"] {
        let rec = read(f);
        let (mut core, recs) = core_for(&r, &rec);
        let acts = from_records(&mut core, &recs).unwrap_or_else(|| panic!("{f}: действия не подобрать"));
        assert_eq!(to_arr(&core.exec(&acts).unwrap()), rec["plan"], "{f}: записи разошлись");
        assert!(core.verify(&recs), "{f}: не проходит");
    }
}

#[test]
fn passed_on_last_level_and_cut_plan_is_not() {
    let r = roms();
    let (mut core, recs) = core_for(&r, &read("klad1-walk-20"));
    assert!(core.verify(&recs), "план 20-го проходит");
    assert!(!core.verify(&recs[..recs.len() - 15]), "без конца - не проходит");
    let s = core.start.clone(); core.load(&s);
    assert!(!core.passed(), "на старте - не пройден");
}

#[test]
fn all_chests_leaving_a_chest_is_not_passed() {
    let r = roms();
    let (walk, recs) = core_for(&r, &read("klad1-walk-02"));
    let all = Core::new(r.clone(), p("klad1", 2, true, true, recs[0].wait));
    assert!(walk.verify(&recs), "до выхода - проходит");
    assert!(all.left() > 0 && !all.verify(&recs), "с кладами на карте - не «все клады»");
}

#[test]
fn bfws_pool_finds_a_level_and_the_plan_passes() {
    let r = roms();
    let mut f = search(&r, &p("klad1", 2, true, false, bkcore::bot::LEAD), &Opts { nw: Some(3), maxn: Some(50000), ..quiet() });
    assert!(f.ok, "не нашёл: {}", f.why);
    assert!(f.core.verify(&f.recs));
    assert_eq!(to_arr(&f.core.exec(&f.acts).unwrap()), to_arr(&f.recs), "действия дают те же записи");
}

#[test]
fn shorten_removes_an_inserted_wait() {
    let r = roms();
    let rec = read("klad1-sleep-03");
    let recs = to_obj(&rec["plan"]);
    let pp = p("klad1", 3, false, false, recs[0].wait);
    let mut core = Core::new(r.clone(), pp.clone());
    let acts = from_records(&mut core, &recs).unwrap();
    let bad: Vec<Act> = acts[..5].iter().copied().chain([Act::W(40)]).chain(acts[5..].iter().copied()).collect();
    let (t0, tb) = (ticks(&core.exec(&acts).unwrap()), ticks(&core.exec(&bad).unwrap()));
    assert!(tb > t0, "вставка удлинила план");
    let (_, recs2, core2) = shorten(&r, &pp, &bad, &Opts { nw: Some(3), ..quiet() }).expect("укоротил");
    assert!(core2.verify(&recs2), "укороченный проходит");
    assert!(ticks(&recs2) <= t0, "не длиннее исходного: {} > {t0}", ticks(&recs2));
}

#[test]
fn guide_search_continues_from_another_plan() {
    let r = roms();
    let rec = read("klad1-walk-10");
    let acts = guide_acts(&r, &rec).unwrap();
    let pp = p("klad1", 10, true, false, guide_lead(&rec, true).unwrap());
    let full = search(&r, &pp, &Opts { nw: Some(2), maxn: Some(1000), guide: Some(acts.clone()), ..quiet() });
    assert!(full.ok, "полная подсказка проходит");
    assert!(full.n < 50, "раскрыто {}", full.n);
    let mut half = search(&r, &pp, &Opts { nw: Some(3), maxn: Some(50000), guide: Some(acts[..acts.len() / 2].to_vec()), ..quiet() });
    assert!(half.ok, "с половиной подсказки не нашёл: {}", half.why);
    assert_eq!(to_arr(&half.core.exec(&half.acts).unwrap()), to_arr(&half.recs));
}

#[test]
fn all_chests_pit_after_a_chest_is_worse_than_greedy_but_not_a_dead_end() {
    // клад-1, 16: герой (12,9) над колодцем; клад (14,10) в шаге, но падение кончается в яме у запертой двери
    let r = roms();
    let mut core = core_at(&r, p("klad1", 16, true, true, 0), &fixture("klad1-allwalk-16-pit"));
    // из 6 кладов 3 (14,11..13) недоступны и в «все клады» убраны со старта (klad.js UNREACHABLE)
    assert_eq!(core.left(), 3);
    let h = core.est();
    assert!(h > 3 * 40 + 2 + 50 && h < 3 * 40 + 500, "оценка {h}: яма хуже жадных {}, но не тупик", 3 * 40 + 2);
}

#[test]
fn stages_archive_passes_all_chests_with_walking_foes() {
    let r = roms();
    let mut s = stages(&r, &p("klad1", 5, true, true, bkcore::bot::LEAD), &Opts { nw: Some(3), sec: Some(120.0), sub: Some(5000), ..quiet() });
    assert!(s.ok, "не прошёл: {}", s.why);
    assert!(s.core.verify(&s.recs));
    assert_eq!(to_arr(&s.core.exec(&s.acts).unwrap()), to_arr(&s.recs), "действия дают те же записи");
    assert!(s.stages >= 2, "подцелей {}", s.stages);
}

#[test]
fn all_chests_key_on_the_map_is_not_a_dead_end() {
    let r = roms();
    for n in [5, 14] {   // 5: выход за дверью, ключ на карте; 14: путь к ключу модель не находит
        let mut core = Core::new(r.clone(), p("klad1", n, true, true, bkcore::bot::LEAD));
        let root = core.root();
        assert!(root.h < root.info.left as i64 * 40 + 500, "клад-1 {n}: оценка {} при {} кладах - тупик", root.h, root.info.left);
    }
}

#[test]
fn guide_from_another_mode_moves_by_actions_not_ticks() {
    let r = roms();
    let rec = read("klad1-sleep-16");
    let acts = guide_acts(&r, &rec).unwrap();
    assert!(acts.len() > 100, "план переведён в действия");
    let path = |mut core: Core| {
        let s = core.start.clone(); core.load(&s);
        let mut v: Vec<i32> = vec![];
        for &x in &acts { if core.run(x).is_none() || core.dead() { break; } let h = klad::hero_at(&core.b); if v.last() != Some(&h) { v.push(h); } }
        v
    };
    let sleep = path(Core::new(r.clone(), p("klad1", 16, false, false, to_obj(&rec["plan"])[0].wait)));
    let walk = path(Core::new(r.clone(), p("klad1", 16, true, true, bkcore::bot::LEAD)));
    assert_eq!(walk[..12], sleep[..12], "начало пути то же");
}

#[test]
fn archive_cell_is_what_is_left_plus_foe_areas() {
    let at = |r: i32, c: i32| r * 32 + c;
    assert_ne!(cell_key("1,2,k", &[at(2, 3), at(18, 28)]), cell_key("1,2,k", &[at(18, 3), at(18, 28)]), "в другой области - другая ячейка");
    assert_eq!(cell_key("1,2,k", &[at(2, 3), at(18, 28)]), cell_key("1,2,k", &[at(3, 4), at(17, 27)]), "в той же области - та же");
    assert_ne!(cell_key("1,2,k", &[at(2, 3), -1]), cell_key("1,2,k", &[at(2, 3), at(2, 4)]), "человечка нет - своя метка");
    let r = roms();
    let s = stages(&r, &p("klad1", 3, true, false, bkcore::bot::LEAD), &Opts { nw: Some(2), sec: Some(1.0), sub: Some(1), starts: Some(vec![0, 100, 200, 300]), ..quiet() });
    assert!(s.cells >= 2, "ячеек со стартов {}", s.cells);
}

#[test]
fn death_is_seen_after_a_life_for_a_chest() {
    let r = roms();
    let mut core = core_at(&r, p("klad1", 16, true, true, 0), &fixture("klad1-allwalk-16-pit"));
    assert!(klad::lives(&core.b) > core.lives0, "за клады дали жизней больше стартовых");
    let cell = klad::w(&core.b, a::HERO);
    klad::ww(&mut core.b, a::E1, cell);           // человечек 1 - в клетку героя
    core.run(Act::W(200));
    assert!(core.dead(), "не видна гибель: жизней {}, стартовых {}", klad::lives(&core.b), core.lives0);
}

#[test]
fn death_is_seen_when_the_life_comes_in_the_same_action() {
    let r = roms();
    let mut core = core_at(&r, p("klad1", 14, true, true, 0), &fixture("klad1-allwalk-14-drown"));
    assert!(!core.dead(), "до шага вправо герой жив");
    core.run(Act::Key(RIGHT));
    assert!(core.dead(), "шаг вправо - падение и гибель");
}

#[test]
fn guide_with_repair_returns_to_the_route() {
    let r = roms();
    let (acts, track) = guide_track(&r, &read("klad1-all-14"), true);
    assert_eq!(acts.len(), track.len(), "маршрут - после каждого действия");
    let n = acts.len();
    let s = stages(&r, &p("klad1", 14, true, true, bkcore::bot::LEAD), &Opts { nw: Some(4), sec: Some(90.0), sub: Some(1), guide: Some(acts), track: Some(track), ..quiet() });
    assert!(s.guide_at > 30, "по маршруту подсказки дошли до действия {} из {n}", s.guide_at);
}

#[test]
fn drowned_foe_is_marked_gone() {
    let r = roms();
    let mut core = Core::new(r.clone(), p("klad1", 14, true, true, bkcore::bot::LEAD));
    let s = core.start.clone(); core.load(&s);
    core.run(Act::W(100));
    assert_eq!(core.node().info.gone, 0, "на старте никто не убран");
    klad::ww(&mut core.b, a::E1, (a::MAP + 2 * (17 * 32 + 6)) as u16);   // над водой: падает и тонет
    core.run(Act::W(100));
    assert_eq!(core.node().info.gone & 1, 1, "человечек 1 в {}, точка появления {}", klad::foes(&core.b)[0].at, klad::spawn(&core.b)[0]);
}

#[test]
fn stages_outside_all_chests_have_no_dead_ends() {
    let r = roms();
    let s = stages(&r, &p("klad1b", 4, false, false, bkcore::bot::LEAD), &Opts { nw: Some(2), sec: Some(4.0), sub: Some(300), starts: Some(vec![]), ..quiet() });
    assert!(s.ok || s.n > s.stages * 10, "раскрыто {} за {} отрезков - потомки отброшены как тупик", s.n, s.stages);
}
