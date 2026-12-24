// SPDX-License-Identifier: AGPL-3.0-or-later
// План бота: действия ядра, записи [клавиша, держать, ждать], файлы data/plans.
use crate::bot::{key_of, Act, Core, Params, Rec, KEYS, LAT, RUS, LEFT, RIGHT, DOWN};
use serde_json::{json, Value};

pub fn act_to_json(a: &Act) -> Value {
    match *a {
        Act::Key(k) => json!(KEYS[k as usize]),
        Act::Wait => json!("wait"),
        Act::W(n) => json!(["w", n]),
        Act::Fs(m, f, r) => json!(["fs", KEYS[m as usize], KEYS[f as usize], r]),
        Act::Rec(k, h, w) => json!(["rec", if k == 0 { Value::Null } else { json!(KEYS[k as usize]) }, h, w]),
    }
}
pub fn act_from_json(v: &Value) -> Option<Act> {
    if let Some(s) = v.as_str() { return if s == "wait" { Some(Act::Wait) } else { let k = key_of(s); (k != 0).then_some(Act::Key(k)) }; }
    let a = v.as_array()?;
    let n = |i: usize| a.get(i).and_then(|x| x.as_u64()).map(|x| x as u32);
    match a.first()?.as_str()? {
        "w" => Some(Act::W(n(1)?)),
        "fs" => Some(Act::Fs(key_of(a[1].as_str()?), key_of(a[2].as_str()?), n(3)? as u8)),
        "rec" => Some(Act::Rec(a[1].as_str().map_or(0, key_of), n(2)?, n(3)?)),
        _ => None,
    }
}
pub fn acts_to_json(acts: &[Act]) -> Value { Value::Array(acts.iter().map(act_to_json).collect()) }
pub fn acts_from_json(v: &Value) -> Option<Vec<Act>> { v.as_array()?.iter().map(act_from_json).collect() }
pub fn to_arr(recs: &[Rec]) -> Value { Value::Array(recs.iter().map(|m| json!([m.key, m.hold, m.wait])).collect()) }
pub fn to_obj(v: &Value) -> Vec<Rec> {
    v.as_array().unwrap().iter().map(|m| {
        let x = |i: usize| m[i].as_u64().unwrap() as u32;
        Rec { key: x(0) as u8, hold: x(1), wait: x(2) }
    }).collect()
}

/// Записи -> действия: каждую запись (или пару «шаг + огонь в падении») подбираем действием, которое даёт ровно её.
pub fn from_records(core: &mut Core, recs: &[Rec]) -> Option<Vec<Act>> {
    let st = core.start.clone();
    core.load(&st);
    let mut acts = Vec::new();
    let mut i = 1;
    while i < recs.len() {
        let m = recs[i];
        let nx = recs.get(i + 1);
        let s = core.snap();
        let mut cands = Vec::new();
        if m.key == 0 { cands.push(Act::Wait); cands.push(Act::W(m.wait)); } else {
            if matches!(m.key, LEFT | RIGHT | DOWN) && nx.is_some_and(|n| n.key == LAT || n.key == RUS) {
                for r in 0..22 { cands.push(Act::Fs(m.key, nx.unwrap().key, r)); }
            }
            cands.push(Act::Key(m.key));
        }
        let mut found = None;
        for c in cands {
            core.load(&s);
            let Some(out) = core.run(c) else { continue; };
            if out.iter().enumerate().all(|(j, x)| recs.get(i + j) == Some(x)) { found = Some((c, out.len())); break; }
        }
        let (c, n) = found?;
        acts.push(c);
        i += n;
    }
    Some(acts)
}

pub fn params_of(rec: &Value, all: Option<bool>) -> Params {
    let recs = to_obj(&rec["plan"]);
    Params {
        game: rec["game"].as_str().unwrap().to_string(),
        level: rec["level"].as_u64().unwrap() as u32,
        walk: rec["enemies"].as_str() == Some("walk"),
        all: all.unwrap_or(rec["all"].as_bool().unwrap_or(false)),
        lead: recs[0].wait,
    }
}
/// Запись плана в файл: прежние поля и acts - действия.
pub fn save(file: &str, core: &Core, acts: &[Act], recs: &[Rec], extra: &[(&str, Value)]) -> Value {
    let mut rec = serde_json::Map::new();
    rec.insert("game".into(), json!(core.p.game));
    rec.insert("level".into(), json!(core.p.level));
    rec.insert("speed".into(), json!(1));
    rec.insert("enemies".into(), json!(if core.p.walk { "walk" } else { "sleep" }));
    if core.p.all { rec.insert("all".into(), json!(true)); }
    rec.insert("ok".into(), json!(core.verify(recs)));
    for (k, v) in extra { rec.insert(k.to_string(), v.clone()); }
    rec.insert("acts".into(), acts_to_json(acts));
    rec.insert("plan".into(), to_arr(recs));
    let v = Value::Object(rec);
    std::fs::write(file, v.to_string() + "\n").unwrap();
    v
}

// ---- подсказка: чужой план как действия этого ядра ----
/// План -> действия: acts из файла или подбор по записям в его режиме.
pub fn guide_acts(roms: &std::sync::Arc<crate::klad::Roms>, rec: &Value) -> Option<Vec<Act>> {
    if let Some(a) = rec.get("acts").and_then(acts_from_json) { return Some(a); }
    let mut core = Core::new(roms.clone(), params_of(rec, None));
    from_records(&mut core, &to_obj(&rec["plan"]))
}
/// Пауза перед планом - если режим человечков тот же (иначе старт другой).
pub fn guide_lead(rec: &Value, walk: bool) -> Option<u32> { ((rec["enemies"].as_str() == Some("walk")) == walk).then(|| to_obj(&rec["plan"])[0].wait) }
/// Маршрут подсказки: после каждого действия - клетка героя и что осталось.
pub fn guide_track(roms: &std::sync::Arc<crate::klad::Roms>, rec: &Value, all: bool) -> (Vec<Act>, Vec<(i32, String)>) {
    let acts = guide_acts(roms, rec).unwrap();
    let mut core = Core::new(roms.clone(), params_of(rec, Some(all)));
    let s = core.start.clone();
    core.load(&s);
    let track = acts.iter().map(|&a| { core.run(a); let c = core.node(); (c.info.hero, c.info.sig) }).collect();
    (acts, track)
}
