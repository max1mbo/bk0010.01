// Набор из редактора (data/mazes/*.json) - игра на движке klad1: бот решает его, как обычную.
use bkcore::klad::{self, Roms};
use bkcore::maze;
use serde_json::json;

fn roms() -> Roms { Roms::load(concat!(env!("CARGO_MANIFEST_DIR"), "/../roms")) }

#[test]
fn set_plays_like_a_game() {
    let r = roms();
    let g = klad::start(&r, "klad1", 1, 1, false);
    let (l7, l3) = (maze::from_game(&g, 7), maze::from_game(&g, 3));
    klad::add_set(&json!({ "id": "t_two", "title": "проба", "engine": "klad1", "levels": [l7.to_json(), l3.to_json()] })).unwrap();
    assert_eq!(klad::levels("t_two"), 2);
    let map = |b: &bkcore::Bk| (0..klad::N).map(|i| klad::type_at(b, i)).collect::<Vec<_>>();
    assert_eq!(map(&klad::start(&r, "t_two", 1, 1, true)), map(&klad::start(&r, "klad1", 7, 1, true)));
    assert_eq!(map(&klad::start(&r, "t_two", 2, 1, true)), map(&klad::start(&r, "klad1", 3, 1, true)));
    // поправки исходного «Клада» к набору не применяются
    assert!(klad::add_set(&json!({ "id": "klad1", "engine": "klad1", "levels": [l7.to_json()] })).is_err());
    assert!(klad::add_set(&json!({ "id": "bad-id", "engine": "klad1", "levels": [l7.to_json()] })).is_err());
    assert!(klad::add_set(&json!({ "id": "t_bad", "engine": "klad1", "levels": [{ "map": "00" }] })).is_err());
}
