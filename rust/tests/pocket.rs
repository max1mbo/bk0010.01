// «Замурован»: из клетки человечка по карте не уйти - заливка (влево, вправо, вниз; вверх только с лестницы) мала.
// На klad1 16 сад (ряды 16-18, столбцы 16-25) - шахматка: каждая лестница окружена кирпичами и стеной.
use bkcore::klad::{self, Roms};

fn types16() -> Vec<u16> {
    let b = klad::start(&Roms::load(concat!(env!("CARGO_MANIFEST_DIR"), "/../roms")), "klad1", 16, 1, true);
    (0..klad::N).map(|i| klad::type_at(&b, i)).collect()
}

#[test]
fn garden_ladders_are_pockets() {
    let ty = types16();
    for (r, c) in [(18, 17), (18, 23), (17, 16), (17, 24)] { assert_eq!(klad::pocket(&ty, r * 32 + c, 10), 1, "({r},{c})"); }
}

#[test]
fn open_cells_are_not() {
    let ty = types16();
    assert!(klad::pocket(&ty, 20 * 32 + 3, 10) > 10);
    let mut ty = ty;
    ty[18 * 32 + 16] = 21;   // прожжённый кирпич рядом - выход есть
    assert!(klad::pocket(&ty, 18 * 32 + 17, 10) > 2);
}

// Человечек в кирпиче (зарастает на нём) - не замурован: погибнет и появится снова.
#[test]
fn inside_brick_is_not_immured() {
    let ty = types16();
    assert!(!klad::immured(&ty, 18 * 32 + 24));
    assert!(klad::immured(&ty, 18 * 32 + 19));
    assert!(!klad::immured(&ty, 20 * 32 + 3));
}
