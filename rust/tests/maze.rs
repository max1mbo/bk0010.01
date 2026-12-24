// Редактор (docs/editor.md, раздел 2): правила зала и проверка моделью бота.
use bkcore::klad::{self, Roms};
use bkcore::maze::{self, Level};

fn roms() -> Roms { Roms::load(concat!(env!("CARGO_MANIFEST_DIR"), "/../roms")) }
fn base() -> bkcore::Bk { maze::base(&roms()) }

// Пустой зал: стены по краю, лестница в столбце 3 до выхода (0,3), герой (20,2); marks - "r,c" -> буква.
fn hall(marks: &[(usize, usize, char)]) -> Level {
    let mut g: Vec<Vec<char>> = (0..22).map(|r| if r == 0 || r == 21 { vec!['#'; 32] } else { let mut v = vec![' '; 32]; v[0] = '#'; v[31] = '#'; v }).collect();
    for r in 1..=20 { g[r][3] = 'H'; }
    g[0][3] = 'E'; g[20][2] = 'P';
    for &(r, c, ch) in marks { g[r][c] = ch; }
    Level::from_rows(&g.iter().map(|r| r.iter().collect::<String>()).collect::<Vec<_>>()).unwrap()
}
fn codes(lv: &Level) -> Vec<String> { maze::rules(lv).into_iter().map(|i| i.code.to_string()).collect() }

#[test]
fn good_hall_has_no_issues() {
    let lv = hall(&[(5, 10, '$'), (1, 20, 'M')]);
    assert!(codes(&lv).is_empty(), "{:?}", codes(&lv));
    let r = maze::check(&base(), &lv);
    assert!(r.iter().all(|i| !i.error), "{:?}", r.iter().map(|i| i.code).collect::<Vec<_>>());
}

#[test]
fn rules_catch_broken_halls() {
    assert!(codes(&hall(&[(19, 2, '%')])).iter().all(|c| c != "hero"));            // кирпич рядом - ничего
    let mut lv = hall(&[]); lv.cells[20 * 32 + 2] = klad::t::BRICK as u8;
    assert!(codes(&lv).contains(&"hero".into()));                                    // герой в кирпиче
    assert!(codes(&hall(&[(5, 20, 'D')])).contains(&"door-no-key".into()));
    let mut lv = hall(&[(5, 20, 'D'), (20, 10, 'K')]); lv.doors.clear();
    assert!(codes(&lv).contains(&"doors".into()));                                   // запись не указывает на дверь
    assert!(codes(&hall(&[(0, 3, '#')])).contains(&"exits".into()));
    assert!(codes(&hall(&[(20, 10, 'K'), (20, 12, 'K')])).contains(&"keys-extra".into()));
    let mut lv = hall(&[(1, 20, 'M'), (1, 22, 'N')]); lv.foes.push((1, 24));
    assert!(codes(&lv).contains(&"foes".into()));
}

#[test]
fn model_finds_unreachable_things() {
    // клад в замурованной коробке, выход замурован
    let lv = hall(&[(9, 9, '#'), (9, 10, '#'), (9, 11, '#'), (10, 9, '#'), (10, 10, '$'), (10, 11, '#'), (11, 9, '#'), (11, 10, '#'), (11, 11, '#')]);
    let r = maze::check(&base(), &lv);
    assert!(r.iter().any(|i| i.code == "chest-unreachable" && i.cells == vec![10 * 32 + 10]));
    let lv = hall(&[(1, 3, '#'), (1, 2, '#'), (1, 4, '#')]);
    assert!(maze::check(&base(), &lv).iter().any(|i| i.code == "no-exit-path"));
}

// Настоящий зал: «Клад» 16 - модель сама находит три недостижимых клада над мостами.
#[test]
fn klad1_16_unreachable_chests_found() {
    let b = klad::start(&roms(), "klad1", 1, 1, false);
    let lv = maze::from_game(&b, 16);
    assert!(codes(&lv).is_empty(), "{:?}", codes(&lv));
    let r = maze::check(&base(), &lv);
    let mut bad: Vec<usize> = r.iter().filter(|i| i.code == "chest-unreachable").flat_map(|i| i.cells.clone()).collect();
    bad.sort();
    assert_eq!(bad, vec![14 * 32 + 11, 14 * 32 + 12, 14 * 32 + 13]);
}

// Зал из игры -> JSON набора -> обратно: то же самое.
#[test]
fn level_json_roundtrip() {
    let b = klad::start(&roms(), "klad1", 1, 1, false);
    let lv = maze::from_game(&b, 7);
    let back = Level::from_json(&lv.to_json()).unwrap();
    assert_eq!(back, lv);
    assert_eq!(lv.hero, (20, 2));
    assert_eq!(lv.foes, vec![(0, 3), (0, 28)]);
    assert_eq!(lv.doors, vec![(1, 15)]);
}

// Все 20 исходных залов «Клада»: ошибок по правилам нет, выход модель видит везде.
#[test]
fn klad1_originals_pass_rules_and_have_exit_path() {
    let g = klad::start(&roms(), "klad1", 1, 1, false);
    let b = base();
    for n in 1..=20 {
        let lv = maze::from_game(&g, n);
        let r = maze::check(&b, &lv);
        assert!(r.iter().all(|i| !i.error), "зал {n}: {:?}", r.iter().map(|i| (i.code, &i.text)).collect::<Vec<_>>());
        assert!(r.iter().all(|i| i.code != "no-exit-path"), "зал {n}");
        let warn: Vec<String> = r.iter().map(|i| format!("{} {:?}", i.code, i.cells.iter().map(|&c| (c / 32, c % 32)).collect::<Vec<_>>())).collect();
        if !warn.is_empty() { println!("зал {n}: {}", warn.join("; ")); }
    }
}
