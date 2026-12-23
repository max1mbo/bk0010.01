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
