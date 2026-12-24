// SPDX-License-Identifier: AGPL-3.0-or-later
// Бот v2 для «Клада» на Rust (как bot/cli.js). Набор - игра и вариант: klad1 (человечки спят), klad1-walk (ходят),
// klad1-all (все клады), klad1-allwalk (все клады, человечки ходят); так же klad1b, klad2, klad3.
//   kladbot solve набор уровень [--nw 12] [--max 2000000] [--sec 1800] [--mode bfws|astar] [--guide auto|файл] [--stages [--sub 30000]] [--shorten] [--save]
//   kladbot shorten файл.json [--nw 12] [--save]   - укоротить план
//   kladbot save файл.json                         - в data/plans, если проходит и короче того, что там есть
//   kladbot convert [набор]                        - дописать действия (acts) в планы data/plans
// Корень проекта - BK_ROOT или каталог над rust/; журналы - runs/v2-<набор>-<NN>.log, планы - .json.
use bkcore::bot::{shots, ticks, Act, Core, Params, Rec, LEAD};
use bkcore::klad::{self, Roms};
use bkcore::plan::{self, acts_from_json, from_records, params_of, to_obj};
use bkcore::search::{search, shorten, Opts};
use bkcore::stages::stages;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;

struct Ctx { root: String, roms: Arc<Roms> }
impl Ctx {
    fn plans(&self) -> String { format!("{}/data/plans", self.root) }
    fn plan_file(&self, set: &str, n: u32) -> String { format!("{}/{set}-{n:02}.json", self.plans()) }
    fn rel<'a>(&self, f: &'a str) -> &'a str { f.strip_prefix(&format!("{}/", self.root)).unwrap_or(f) }
}
struct Set { game: String, walk: bool, all: bool, m: String }
fn parse_set(set: &str) -> Set {
    let (game, m) = set.split_once('-').unwrap_or((set, "sleep"));
    if klad::levels(game) == 0 || !["sleep", "walk", "all", "allwalk"].contains(&m) { panic!("набор {set}"); }
    Set { game: game.into(), walk: m == "walk" || m == "allwalk", all: m == "all" || m == "allwalk", m: m.into() }
}
fn set_of(rec: &Value) -> String {
    let walk = rec["enemies"].as_str() == Some("walk");
    let m = if rec["all"].as_bool().unwrap_or(false) { if walk { "allwalk" } else { "all" } } else if walk { "walk" } else { "sleep" };
    format!("{}-{m}", rec["game"].as_str().unwrap())
}
fn read(f: &str) -> Value { serde_json::from_str(&std::fs::read_to_string(f).unwrap_or_else(|e| panic!("{f}: {e}"))).unwrap() }
#[derive(Default)]
struct O { m: std::collections::HashMap<String, String> }
impl O {
    fn parse(a: &[String]) -> O {
        let mut m = std::collections::HashMap::new();
        let mut i = 0;
        while i < a.len() {
            if let Some(k) = a[i].strip_prefix("--") {
                match a.get(i + 1) { Some(v) if !v.starts_with("--") => { m.insert(k.into(), v.clone()); i += 1; } _ => { m.insert(k.into(), "true".into()); } }
            }
            i += 1;
        }
        O { m }
    }
    fn has(&self, k: &str) -> bool { self.m.contains_key(k) }
    fn get(&self, k: &str) -> Option<&str> { self.m.get(k).map(|s| s.as_str()) }
    fn num<T: std::str::FromStr>(&self, k: &str) -> Option<T> { self.get(k).and_then(|v| v.parse().ok()) }
}

// подсказка: план -> действия (acts или подбор по записям в его режиме)
fn guide_acts(cx: &Ctx, rec: &Value) -> Option<Vec<Act>> {
    if let Some(a) = rec.get("acts").and_then(acts_from_json) { return Some(a); }
    let mut core = Core::new(cx.roms.clone(), params_of(rec, None));
    from_records(&mut core, &to_obj(&rec["plan"]))
}
fn guide_lead(rec: &Value, walk: bool) -> Option<u32> { ((rec["enemies"].as_str() == Some("walk")) == walk).then(|| to_obj(&rec["plan"])[0].wait) }
fn guide_track(cx: &Ctx, rec: &Value, all: bool) -> (Vec<Act>, Vec<(i32, String)>) {
    let acts = guide_acts(cx, rec).unwrap();
    let mut core = Core::new(cx.roms.clone(), params_of(rec, Some(all)));
    let s = core.start.clone();
    core.load(&s);
    let track = acts.iter().map(|&a| { core.run(a); let c = core.node(); (c.info.hero, c.info.sig) }).collect();
    (acts, track)
}
fn guide_for(cx: &Ctx, game: &str, m: &str, n: u32, arg: &str) -> Option<(String, Vec<Act>, Value)> {
    let order: &[&str] = match m { "allwalk" => &["all", "walk", "sleep"], "all" => &["allwalk", "sleep"], "walk" => &["allwalk", "sleep"], _ => &["all", "walk"] };
    let files: Vec<String> = if arg != "true" && arg != "auto" { vec![arg.into()] } else { order.iter().map(|x| cx.plan_file(&format!("{game}-{x}"), n)).collect() };
    for f in files {
        if !Path::new(&f).exists() { continue; }
        let r = read(&f);
        if r["ok"] != json!(true) || r.get("plan").is_none() { continue; }
        if let Some(acts) = guide_acts(cx, &r) { return Some((f, acts, r)); }
    }
    None
}
fn load(cx: &Ctx, file: &str) -> (Value, Params, Core, Vec<Act>, Vec<Rec>, String) {
    let rec = read(file);
    let recs = to_obj(&rec["plan"]);
    let set = set_of(&rec);
    let s = parse_set(&set);
    let params = Params { game: s.game, level: rec["level"].as_u64().unwrap() as u32, walk: s.walk, all: s.all, lead: recs[0].wait };
    let mut core = Core::new(cx.roms.clone(), params.clone());
    let acts = rec.get("acts").and_then(acts_from_json).or_else(|| from_records(&mut core, &recs)).unwrap_or_else(|| panic!("{file}: план не из действий ядра"));
    (rec, params, core, acts, recs, set)
}
// в data/plans: проходит с нуля и лучше того, что там (короче; при той же длине - меньше выстрелов)
fn save(cx: &Ctx, set: &str, n: u32, core: &Core, acts: &[Act], recs: &[Rec], extra: &[(&str, Value)]) {
    let f = cx.plan_file(set, n);
    if !core.verify(recs) { println!("{set} {n}: не проходит с нуля - не записан"); return; }
    if Path::new(&f).exists() {
        let old = read(&f);
        if old["ok"] == json!(true) && old.get("plan").is_some() {
            // лучше - короче, а при той же длине - меньше выстрелов
            let o = to_obj(&old["plan"]);
            let (t, s) = (ticks(&o), shots(&o));
            if (t, s) <= (ticks(recs), shots(recs)) { println!("{set} {n}: в data/plans не хуже ({:.1} с, выстрелов {s}) - не записан", t as f64 / 100.0); return; }
        }
    }
    plan::save(&f, core, acts, recs, extra);
    println!("записан {}: {:.1} с", cx.rel(&f), ticks(recs) as f64 / 100.0);
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let root = std::env::var("BK_ROOT").unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/..").into());
    let root = std::fs::canonicalize(&root).unwrap().to_string_lossy().into_owned();
    klad::load_sets(&root);
    let cx = Ctx { roms: Arc::new(Roms::load(&format!("{root}/roms"))), root };
    let cmd = args.first().map(|s| s.as_str()).unwrap_or("");
    match cmd {
        "solve" => {
            let (set, n) = (&args[1], args[2].parse::<u32>().unwrap());
            let o = O::parse(&args[3..]);
            let s = parse_set(set);
            let mut params = Params { game: s.game.clone(), level: n, walk: s.walk, all: s.all, lead: LEAD };
            let guide = o.get("guide").and_then(|g| guide_for(&cx, &s.game, &s.m, n, g));
            if let Some((f, acts, rec)) = &guide {
                if let Some(l) = guide_lead(rec, s.walk) { params.lead = l; }
                println!("подсказка: {}, действий {}, вступление {}", cx.rel(f), acts.len(), params.lead);
            } else if o.has("guide") { println!("подсказки нет"); }
            std::fs::create_dir_all(format!("{}/runs", cx.root)).unwrap();
            let base = format!("{}/runs/v2-{set}-{n:02}", cx.root);
            let stg = o.has("stages");
            let mut so = Opts { mode: o.get("mode").map(String::from), nw: o.num("nw"), maxn: o.num("max"), sec: o.num("sec"), sub: o.num("sub"),
                hits: o.num("hits"), repair: o.num("repair"), log: Some(format!("{base}.log")), best: Some(format!("{base}.best.json")), ..Default::default() };
            if let Some((_, acts, rec)) = &guide {
                if stg { let (a, t) = guide_track(&cx, rec, s.all); so.guide = Some(a); so.track = Some(t); } else { so.guide = Some(acts.clone()); }
            }
            let method = format!("v2-rs-{}", if stg { "stages".to_string() } else { so.mode.clone().unwrap_or("bfws".into()) });
            let (ok, nn, mut acts, mut recs, mut core) = if stg {
                let r = stages(&cx.roms, &params, &so); (r.ok, r.n, r.acts, r.recs, r.core)
            } else {
                let r = search(&cx.roms, &params, &so); (r.ok, r.n, r.acts, r.recs, r.core)
            };
            if !ok { std::process::exit(1); }
            let out = format!("{base}.json");
            plan::save(&out, &core, &acts, &recs, &[("method", json!(method)), ("nodes", json!(nn))]);
            if o.has("shorten") {
                if let Some((a, r, c)) = shorten(&cx.roms, &params, &acts, &so) { acts = a; recs = r; core = c; }
                plan::save(&out, &core, &acts, &recs, &[("method", json!(method)), ("nodes", json!(nn))]);
            }
            println!("план: {}, {:.1} с", cx.rel(&out), ticks(&recs) as f64 / 100.0);
            if o.has("save") { save(&cx, set, n, &core, &acts, &recs, &[("method", json!(method))]); }
        }
        "shorten" => {
            let (rec, params, _, acts, recs, set) = load(&cx, &args[1]);
            let o = O::parse(&args[2..]);
            let so = Opts { nw: o.num("nw"), ..Default::default() };
            let (a, r, c) = shorten(&cx.roms, &params, &acts, &so).expect("план не проходит уровень");
            println!("{set} {}: {:.1} -> {:.1} с", params.level, ticks(&recs) as f64 / 100.0, ticks(&r) as f64 / 100.0);
            let out = args[1].trim_end_matches(".json").to_string() + ".short.json";
            plan::save(&out, &c, &a, &r, &[("method", rec["method"].clone()), ("nodes", rec["nodes"].clone())]);
            if o.has("save") { save(&cx, &set, params.level, &c, &a, &r, &[("method", rec["method"].clone())]); }
        }
        "save" => {
            let (rec, params, core, acts, recs, set) = load(&cx, &args[1]);
            save(&cx, &set, params.level, &core, &acts, &recs, &[("method", rec["method"].clone()), ("nodes", rec["nodes"].clone())]);
        }
        "convert" => {
            let mut fs: Vec<String> = std::fs::read_dir(cx.plans()).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap())
                .filter(|f| f.ends_with(".json") && args.get(1).is_none_or(|p| f.starts_with(&format!("{p}-")))).collect();
            fs.sort();
            for f in fs {
                let path = format!("{}/{f}", cx.plans());
                let mut rec = read(&path);
                if rec.get("plan").is_none() || rec.get("acts").is_some() { continue; }
                let (_, _, _, acts, _, _) = load(&cx, &path);
                rec["acts"] = plan::acts_to_json(&acts);
                std::fs::write(&path, rec.to_string() + "\n").unwrap();
                println!("{f} действий {}", acts.len());
            }
        }
        _ => {
            for l in include_str!("kladbot.rs").lines().skip(1).take(8) { println!("{}", l.trim_start_matches("// ")); }
            std::process::exit(if cmd.is_empty() { 0 } else { 1 });
        }
    }
}
