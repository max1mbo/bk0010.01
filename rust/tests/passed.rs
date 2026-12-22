// «Пройден» на последнем уровне: в klad2/klad3 герой на выходе - ещё не победа, пока на карте есть клады.
use bkcore::{bot::{replay, Core}, klad::Roms, plan::{acts_from_json, params_of, to_obj}};
use std::sync::Arc;

fn core_of(rec: &serde_json::Value) -> Core {
    let root = concat!(env!("CARGO_MANIFEST_DIR"), "/..");
    let mut p = params_of(rec, None);
    p.lead = to_obj(&rec["plan"])[0].wait;
    Core::new(Arc::new(Roms::load(&format!("{root}/roms"))), p)
}
fn read(f: &str) -> serde_json::Value { serde_json::from_str(&std::fs::read_to_string(f).unwrap()).unwrap() }

#[test]
fn exit_with_chests_left_is_not_passed() {
    let rec = read(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/data/klad2-20-chests-left.json"));
    let mut core = core_of(&rec);
    let recs = to_obj(&rec["plan"]);
    let mut b = core.fresh();
    for m in &recs { replay(&mut b, m); }
    assert!(core.left_of(&b) > 0, "в плане остаются клады");
    assert!(!core.passed_of(&b), "герой на выходе с кладами на карте - не пройден");
    assert!(core.exec(&acts_from_json(&rec["acts"]).unwrap()).is_none(), "exec не принимает такой план");
    assert!(!core.verify(&recs));
}

#[test]
fn real_klad2_plan_still_passes() {
    let rec = read(concat!(env!("CARGO_MANIFEST_DIR"), "/../data/plans/klad2-15.json"));
    let mut core = core_of(&rec);
    let recs = to_obj(&rec["plan"]);
    assert!(core.verify(&recs));
    let acts = rec.get("acts").and_then(acts_from_json).unwrap();
    assert!(core.exec(&acts).is_some());
}
