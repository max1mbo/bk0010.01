// SPDX-License-Identifier: AGPL-3.0-or-later
// Сверка ядра бота с bot/core.js по записи rust/js/trace-core.js: в каждом состоянии маршрута каждого плана -
// потомки expand (действие, записи, оценка, сведения), записи действия маршрута и node() после него.
// cargo run --release --bin coretest -- <файл.jsonl> [<roms>]
use bkcore::bot::{Child, Core, Info, Params};
use bkcore::klad::Roms;
use bkcore::plan::{act_to_json, acts_from_json, to_arr};
use serde_json::{json, Value};
use std::io::BufRead;
use std::sync::Arc;
use std::time::Instant;

fn inf(i: &Info, h: i64) -> Value {
    json!({ "hero": i.hero, "foes": i.foes, "holes": i.holes, "left": i.left, "sig": i.sig, "gone": i.gone, "h": h })
}
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let roms = Arc::new(Roms::load(args.get(2).map_or(concat!(env!("CARGO_MANIFEST_DIR"), "/../roms"), |s| s)));
    let f = std::io::BufReader::new(std::fs::File::open(&args[1]).unwrap());
    let (mut plans, mut bad, mut states, mut kids) = (0, 0, 0, 0);
    let t0 = Instant::now();
    for line in f.lines() {
        let v: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let name = v["name"].as_str().unwrap().to_string();
        let p = &v["params"];
        let params = Params { game: p["game"].as_str().unwrap().into(), level: p["level"].as_u64().unwrap() as u32,
            walk: p["walk"].as_bool().unwrap(), all: p["all"].as_bool().unwrap(), lead: p["lead"].as_u64().unwrap() as u32 };
        let acts = acts_from_json(&v["acts"]).unwrap();
        let mut core = Core::new(roms.clone(), params);
        plans += 1;
        eprintln!("{name}");
        // как в записи: без acts в файле действия подбирались на том же ядре (и оставили в нём след)
        let pf = format!("{}/../data/plans/{name}.json", env!("CARGO_MANIFEST_DIR"));
        let prec: Value = serde_json::from_str(&std::fs::read_to_string(&pf).unwrap()).unwrap();
        if prec.get("acts").is_none() {
            let got = bkcore::plan::from_records(&mut core, &bkcore::plan::to_obj(&prec["plan"]));
            if got.as_deref() != Some(&acts[..]) { println!("{name}: from_records не совпал"); bad += 1; continue; }
        }
        let mut s = core.root();
        let fail = |what: String| { println!("{name}: {what}"); true };
        let mut broke = inf(&s.info, s.h) != v["root"] && fail(format!("корень: {} != {}", inf(&s.info, s.h), v["root"]));
        for (i, st) in v["states"].as_array().unwrap().iter().enumerate() {
            if broke { break; }
            states += 1;
            let got: Vec<Value> = core.expand(&s.s).iter().map(|c| match c {
                Child::Done(a, m) => json!({ "t": "done", "act": act_to_json(a), "mv": to_arr(m) }),
                Child::Dead => json!({ "t": "dead" }),
                Child::Dup => json!({ "t": "dup" }),
                Child::Node(n) => {
                    let mut o = json!({ "t": "node", "act": act_to_json(n.act.as_ref().unwrap()), "mv": to_arr(&n.mv) });
                    for (k, x) in inf(&n.info, n.h).as_object().unwrap() { o[k] = x.clone(); }
                    o
                }
            }).collect();
            kids += got.len();
            let want = st["kids"].as_array().unwrap();
            if got.len() != want.len() || got.iter().zip(want).any(|(a, b)| a != b) {
                let k = got.iter().zip(want).position(|(a, b)| a != b).unwrap_or(got.len().min(want.len()));
                broke = fail(format!("состояние {i}, потомок {k}: {} != {}", got.get(k).unwrap_or(&Value::Null), want.get(k).unwrap_or(&Value::Null)));
                break;
            }
            core.load(&s.s);
            let mv = core.run(acts[i]);
            let Some(mv) = mv else { if st["stop"] != "null" { broke = fail(format!("состояние {i}: действие не вышло")); } break; };
            if to_arr(&mv) != st["mv"] { broke = fail(format!("состояние {i}: записи {} != {}", to_arr(&mv), st["mv"])); break; }
            if core.passed() || core.dead() { break; }
            s = core.node();
            if inf(&s.info, s.h) != st["next"] { broke = fail(format!("состояние {i}: после действия {} != {}", inf(&s.info, s.h), st["next"])); }
        }
        if broke { bad += 1; }
    }
    println!("планов {plans}, состояний {states}, потомков {kids}; расхождений {bad}; {:.1} с", t0.elapsed().as_secs_f64());
    std::process::exit(if bad > 0 { 1 } else { 0 });
}
