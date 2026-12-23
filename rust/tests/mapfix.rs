// Поправки карт (Klad.MAPFIX в src/klad.js): «новые лабиринты» 4 - кирпичи (2,18) и (3,17) над лестницами
// перед выходом убраны во всех режимах.
use bkcore::klad::{self, t, Roms};

fn roms() -> Roms { Roms::load(concat!(env!("CARGO_MANIFEST_DIR"), "/../roms")) }

#[test]
fn klad1b_4_exit_lock_removed() {
    for sleep in [true, false] {
        let b = klad::start(&roms(), "klad1b", 4, 1, sleep);
        assert_eq!(klad::type_at(&b, 2 * 32 + 18), t::EMPTY);
        assert_eq!(klad::type_at(&b, 3 * 32 + 17), t::EMPTY);
        assert_eq!(klad::type_at(&b, 3 * 32 + 15), t::BRICK);   // соседний кирпич на месте
    }
}

// «Новые лабиринты» 7 сломан в оригинале: на его месте 7-й зал исходного «Клада» (Klad.LEVELS).
#[test]
fn klad1b_7_is_original_7() {
    let map = |g: &str, sleep| { let b = klad::start(&roms(), g, 7, 1, sleep); (0..klad::N).map(|i| klad::type_at(&b, i)).collect::<Vec<_>>() };
    for sleep in [true, false] { assert_eq!(map("klad1b", sleep), map("klad1", sleep)); }
}
