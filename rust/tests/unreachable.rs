// «Все клады»: недостижимые клады (Klad.UNREACHABLE) убраны с карты - на klad1 16 три клада над мостами взять нельзя:
// ряд 14 сквозной, а к лестнице (14,14) подхода нет.
use bkcore::{bot::Core, klad::{self, t, Roms}, plan::{from_records, params_of, to_obj}};
use std::sync::Arc;

fn roms() -> Roms { Roms::load(concat!(env!("CARGO_MANIFEST_DIR"), "/../roms")) }
fn chests_row14(all: bool) -> Vec<usize> {
    let b = klad::start_all(&roms(), "klad1", 16, 1, true, all);
    klad::of(&b, t::CHEST).into_iter().filter(|i| i >> 5 == 14).map(|i| i & 31).collect()
}

#[test]
fn unreachable_chests_are_dropped_only_in_all_mode() {
    assert_eq!(chests_row14(false), vec![10, 11, 12, 13, 25]);
    assert_eq!(chests_row14(true), vec![10, 25]);
}

#[test]
fn other_levels_are_untouched() {
    let n = |all| klad::count(&klad::start_all(&roms(), "klad1", 15, 1, true, all), t::CHEST);
    assert_eq!(n(true), n(false));
}

// Найденный план «все клады» на klad1 16 проходит уровень.
#[test]
fn all_chests_plan_passes_level_16() {
    let rec: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/data/klad1-all-16-win.json")).unwrap()).unwrap();
    let mut p = params_of(&rec, None);
    p.lead = to_obj(&rec["plan"])[0].wait;
    let mut core = Core::new(Arc::new(roms()), p);
    assert!(from_records(&mut core, &to_obj(&rec["plan"])).is_some(), "план не проходит уровень");
    assert_eq!(core.left(), 0);
}
