// Модель выстрелов (klad::dig): подбор стрелков не должен отрезать путь, найденный без подбора.
use bkcore::{bot::{replay, Core}, klad::{self, t, Roms, FAR, N}, plan::{params_of, to_obj}};
use std::sync::Arc;

/// Состояние по ходу плана: клетки, герой.
fn state(plan: &str, upto: usize) -> ([u16; N], i32) {
    let root = concat!(env!("CARGO_MANIFEST_DIR"), "/..");
    let rec: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{root}/data/plans/{plan}.json")).unwrap()).unwrap();
    let recs = to_obj(&rec["plan"]);
    let mut p = params_of(&rec, None);
    p.lead = recs[0].wait;
    let core = Core::new(Arc::new(Roms::load(&format!("{root}/roms"))), p);
    let mut b = core.fresh();
    for m in &recs[..=upto] { replay(&mut b, m); }
    (klad::cells(&b), klad::hero_at(&b))
}

#[test]
fn shooter_reached_only_through_its_brick_is_not_picked() {
    // klad1-all-17, запись 111: кирпич (16,10) достался стрелку (16,9), до которого иначе как через этот кирпич не дойти -
    // на следующем проходе клад стал недостижим (прежняя версия - 108 шагов)
    let (cell, hero) = state("klad1-all-17", 111);
    let goals: Vec<usize> = (0..N).filter(|&j| cell[j] & 255 == t::CHEST).collect();
    let free = klad::dig(&cell, hero, true, true, None);
    let picked = klad::dig(&cell, hero, true, true, Some(&goals));
    let near = |d: &[i32]| goals.iter().map(|&g| d[g]).min().unwrap();
    assert!(near(&free) < FAR);
    assert!(near(&picked) < FAR, "клад недостижим после подбора стрелков");
    assert!(near(&picked) <= 108);
}
