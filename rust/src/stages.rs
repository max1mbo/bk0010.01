// SPDX-License-Identifier: AGPL-3.0-or-later
// «Клад за кладом» (bot/stages.js): подцели с архивом и откатом, как SIW + Go-Explore; старты с паузой;
// подсказка (чужой план) с починкой: где её действие губит героя, короткий поиск возвращает на маршрут дальше.
use crate::bot::{ticks, Act, Child, Core, Node, Params, Rec, Snap};
use crate::klad::Roms;
use crate::search::{chain, rc, Heap, Novelty, Opts, Out, Pool, Say, TNode};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;

fn area(i: i32) -> String { if i < 0 { "x".into() } else { format!("{}{}", i >> 8, (i & 31) >> 3) } }
fn cell_key(sig: &str, foes: &[i32; 2]) -> String { format!("{sig}|{}{}", area(foes[0]), area(foes[1])) }

#[derive(Clone)]
struct Entry { s: Snap, acts: Vec<Act>, recs: Vec<Rec>, g: usize, left: usize, sig: String, hero: i32, foes: [i32; 2], gone: u8, j: i64 }
fn entry(c: &Node, acts: Vec<Act>, recs: Vec<Rec>) -> Entry {
    Entry { s: c.s.clone(), g: acts.len(), acts, recs, left: c.info.left, sig: c.info.sig.clone(), hero: c.info.hero, foes: c.info.foes, gone: c.info.gone, j: -1 }
}
struct ACell { left: usize, picks: usize, list: Vec<Entry> }
struct SubRes { done: Option<(Vec<Act>, Vec<Rec>)>, hits: Vec<Entry>, n: usize, freed: Option<Entry> }

pub struct StRes { pub ok: bool, pub n: usize, pub sec: f64, pub acts: Vec<Act>, pub recs: Vec<Rec>, pub why: String,
    pub stages: usize, pub cells: usize, pub guide_at: usize, pub repairs: usize, pub core: Core }

struct St<'a> {
    core: Core, pl: Pool, out: Say, t0: Instant, o: &'a Opts,
    archive: Vec<ACell>, index: HashMap<String, usize>, min_left: usize, ep: u64, n_total: usize,
}
impl St<'_> {
    fn late(&self) -> bool { self.o.sec.is_some_and(|s| self.t0.elapsed().as_secs_f64() > s) }
    // тупик - только на шкале оценки «все клады»
    fn trap(&self, h: i64, left: usize) -> bool { self.core.p.all && h >= left as i64 * 40 + 500 }
    fn add(&mut self, e: Entry) {
        let k = cell_key(&e.sig, &e.foes);
        let i = match self.index.get(&k) {
            Some(&i) => i,
            None => {
                self.archive.push(ACell { left: e.left, picks: 0, list: vec![] });
                self.index.insert(k, self.archive.len() - 1);
                if e.left < self.min_left {
                    self.min_left = e.left;
                    // какие клады ещё на карте (из sig: клетки кладов до «k») - когда их немного
                    let items: Vec<String> = e.sig.split(',').take_while(|x| *x != "k").filter_map(|x| x.parse::<i32>().ok()).map(rc).collect();
                    let which = if !items.is_empty() && items.len() <= 8 { format!(", где: {}", items.join(" ")) } else { String::new() };
                    let m = format!("ячейка: осталось {}{which}, путь {} записей, герой {}, человечки {}, ячеек {} [{:.0}с]", e.left, e.recs.len(), rc(e.hero),
                        e.foes.map(rc).join(" "), self.archive.len(), self.t0.elapsed().as_secs_f64());
                    self.out.say(&m);
                    // путь до лучшей ячейки - в файл (BK_BEST): откуда продолжить перебор reach --from
                    if let Ok(f) = std::env::var("BK_BEST") {
                        let p = &self.core.p;
                        let v = serde_json::json!({ "game": p.game, "level": p.level, "speed": 1, "enemies": if p.walk { "walk" } else { "sleep" }, "all": p.all,
                            "ok": false, "note": m, "plan": crate::plan::to_arr(&e.recs) });
                        let _ = std::fs::write(&f, v.to_string() + "\n");
                    }
                }
                self.archive.len() - 1
            }
        };
        let cell = &mut self.archive[i];
        if let Some(same) = cell.list.iter().position(|x| x.hero == e.hero) {
            if cell.list[same].g <= e.g { return; }
            cell.list.remove(same);
        }
        cell.list.push(e);
        cell.list.sort_by_key(|x| x.g);
        cell.list.truncate(3);
    }
    /// Отрезок: BFWS из e до «осталось меньше» (или ключ, или утонул человечек); goal - починка: вернуться на маршрут.
    fn sub(&mut self, e: &Entry, goal: Option<&HashMap<String, usize>>, budget: usize) -> SubRes {
        self.ep += 1;
        let hits_need = if goal.is_some() { 1 } else { self.o.hits.unwrap_or(4) };
        let mut nov = Novelty::default();
        let mut seen = std::collections::HashSet::new();
        let mut heap = Heap::default();
        let mut hits: Vec<Entry> = vec![];
        let mut t = vec![TNode { up: None, act: None, mv: vec![], g: 0, h: 0, s: Some(e.s.clone()) }];
        heap.push(0.0, 0);
        let ch = |t: &[TNode], y: usize| { let (a, r) = chain(t, Some(y)); (e.acts.iter().copied().chain(a).collect::<Vec<_>>(), e.recs.iter().copied().chain(r).collect::<Vec<_>>()) };
        let (mut n, mut fin, mut freed): (usize, Option<(usize, Act, Vec<Rec>)>, Option<Entry>) = (0, None, None);
        loop {
            while fin.is_none() && hits.len() < hits_need && !heap.is_empty() && n < budget && !self.late() && self.pl.busy < self.pl.size {
                let x = heap.pop();
                let s = t[x].s.take().unwrap();
                n += 1;
                self.pl.expand(x, s, Some(self.ep));
            }
            if self.pl.busy == 0 && (fin.is_some() || hits.len() >= hits_need || heap.is_empty() || n >= budget || self.late()) { break; }
            let Out::Expand(x, kids) = self.pl.recv() else { unreachable!() };
            for c in kids {
                if fin.is_some() { break; }
                let c = match c { Child::Done(a, m) => { fin = Some((x, a, m)); break; } Child::Node(c) => c, _ => continue };
                if !seen.insert(c.key) { continue; }
                let g = t[x].g + 1;
                t.push(TNode { up: Some(x), act: c.act, mv: c.mv.clone(), g, h: c.h, s: None });
                let y = t.len() - 1;
                let trap = self.trap(c.h, c.info.left);
                if let Some(goal) = goal {
                    if trap { continue; }
                    if freed.is_none() && c.info.gone & !e.gone != 0 { let (a, r) = ch(&t, y); freed = Some(entry(&c, a, r)); }
                    let j = goal.get(&format!("{}|{}", c.info.hero, c.info.sig)).map_or(-1, |&j| j as i64);
                    if j >= 0 && (hits.is_empty() || j > hits[0].j) { let (a, r) = ch(&t, y); let mut en = entry(&c, a, r); en.j = j; if hits.is_empty() { hits.push(en); } else { hits[0] = en; } }
                    let f = nov.w(&c) as f64 * 1e8 + c.h as f64 * 1e4 + g as f64;
                    t[y].s = Some(c.s); heap.push(f, y);
                    continue;
                }
                if c.info.left < e.left { if !trap { let (a, r) = ch(&t, y); hits.push(entry(&c, a, r)); } continue; }
                if c.info.sig != e.sig && !trap { let (a, r) = ch(&t, y); hits.push(entry(&c, a, r)); continue; }
                if trap { continue; }
                if c.info.gone & !e.gone != 0 { let (a, r) = ch(&t, y); hits.push(entry(&c, a, r)); continue; }
                let f = nov.w(&c) as f64 * 1e8 + c.h as f64 * 1e4 + g as f64;
                t[y].s = Some(c.s); heap.push(f, y);
            }
        }
        self.n_total += n;
        if let Some((x, a, m)) = fin {
            let (mut acts, mut recs) = ch(&t, x);
            acts.push(a); recs.extend(m);
            return SubRes { done: Some((acts, recs)), hits: vec![], n, freed: None };
        }
        SubRes { done: None, hits, n, freed }
    }
}

pub fn stages(roms: &Arc<Roms>, params: &Params, o: &Opts) -> StRes {
    let sub_n = o.sub.unwrap_or(30000);
    let mut st = St { core: Core::new(roms.clone(), params.clone()), pl: Pool::new(roms, params, o.nw.unwrap_or(12)), out: Say::new(o.log.as_deref(), o.quiet),
        t0: Instant::now(), o, archive: vec![], index: HashMap::new(), min_left: usize::MAX, ep: 0, n_total: 0 };
    let r0 = st.core.root();
    let lead = Rec { key: 0, hold: 0, wait: st.core.p.lead };
    let e0 = entry(&r0, vec![], vec![lead]);
    st.add(e0.clone());
    for &d in o.starts.as_deref().unwrap_or(&[25, 50, 75, 100, 150, 200, 250, 300]) {
        if d == 0 { continue; }
        let s0 = st.core.start.clone();
        st.core.load(&s0);
        let act = Act::W(d);
        let mv = st.core.run(act).unwrap();
        if st.core.dead() { continue; }
        let c = st.core.node();
        let mut e = entry(&c, vec![act], [vec![lead], mv].concat());
        e.g = 1;
        st.add(e);
    }
    let (mut n_stages, mut guide_at, mut repairs) = (0usize, 0usize, 0usize);
    let mut done: Option<(Vec<Act>, Vec<Rec>)> = None;
    if let (Some(guide), None) = (&o.guide, &o.track) {
        let s0 = st.core.start.clone();
        st.core.load(&s0);
        let (mut acts, mut recs) = (vec![], vec![lead]);
        for &act in guide {
            let left0 = if st.core.p.all { st.core.left() } else { 0 };
            let Some(mv) = st.core.run(act) else { break; };
            acts.push(act); recs.extend(mv);
            if st.core.passed() { if !(st.core.p.all && left0 > 0) { done = Some((acts.clone(), recs.clone())); } break; }
            if st.core.dead() { break; }
            let c = st.core.node();
            if !st.trap(c.h, c.info.left) { st.add(entry(&c, acts.clone(), recs.clone())); }
        }
        let m = format!("подсказка: {} из {} действий, ячеек {}", acts.len(), guide.len(), st.archive.len());
        st.out.say(&m);
    }
    if let (Some(gacts), Some(track)) = (&o.guide, &o.track) {
        let (repair_n, win) = (o.repair.unwrap_or(20000), 80);
        let mut e = st.archive[st.index[&cell_key(&e0.sig, &e0.foes)]].list[0].clone();
        let mut hist: HashMap<usize, Entry> = HashMap::from([(0, e.clone())]);
        let mut i = 0;
        while i < gacts.len() && done.is_none() && !st.late() {
            st.core.load(&e.s);
            let act = gacts[i];
            let left0 = if st.core.p.all { st.core.left() } else { 0 };
            let mv = st.core.run(act);
            let mut c = None;
            if let Some(mv) = &mv {
                if !st.core.dead() {
                    if st.core.passed() {
                        if !(st.core.p.all && left0 > 0) {
                            done = Some((e.acts.iter().copied().chain([act]).collect(), e.recs.iter().copied().chain(mv.iter().copied()).collect()));
                            guide_at = i + 1;
                            break;
                        }
                    } else { let n = st.core.node(); if !st.trap(n.h, n.info.left) { c = Some(n); } }
                }
            }
            if let Some(c) = c {
                let mut acts = e.acts.clone(); acts.push(act);
                let mut recs = e.recs.clone(); recs.extend(mv.unwrap());
                let mut ne = entry(&c, acts, recs);
                ne.g = e.g + 1;
                e = ne;
                st.add(e.clone());
                i += 1; guide_at = i; hist.insert(i, e.clone());
                continue;
            }
            // действие подсказки губит: ищем клетку маршрута дальше по ходу, с тем же собранным
            let mut at = HashMap::new();
            for (j, tr) in track.iter().enumerate().take(gacts.len().min(i + win)).skip(i) { at.insert(format!("{}|{}", tr.0, tr.1), j); }
            let (mut r, mut back) = (None::<SubRes>, 0);
            for b in [0usize, 4, 12, 30] {
                back = b;
                let Some(from) = hist.get(&i.saturating_sub(b)).cloned() else { continue; };
                let mut rr = st.sub(&from, Some(&at), repair_n);
                n_stages += 1;
                let mut k = 0;
                while k < 2 && rr.done.is_none() && rr.hits.is_empty() && rr.freed.is_some() && !st.late() {
                    let fr = rr.freed.take().unwrap();
                    let m = format!("починка: человечек убран, герой {}", rc(fr.hero));
                    st.out.say(&m);
                    st.add(fr.clone());
                    rr = st.sub(&fr, Some(&at), repair_n); n_stages += 1;
                    k += 1;
                }
                let stop = rr.done.is_some() || !rr.hits.is_empty() || st.late();
                r = Some(rr);
                if stop { break; }
            }
            let r = r.unwrap();
            if r.done.is_some() { done = r.done; break; }
            if r.hits.is_empty() { let m = format!("починка не нашла маршрута после действия {i} (герой {}), раскрыто {}", rc(e.hero), r.n); st.out.say(&m); break; }
            let i0 = i;
            repairs += 1;
            e = r.hits[0].clone();
            st.add(e.clone());
            i = (e.j + 1) as usize; guide_at = i; hist.insert(i, e.clone());
            let m = format!("починка {repairs}: с действия {i0} (откат {back}) на {i}, раскрыто {}, герой {} [{:.0}с]", r.n, rc(e.hero), st.t0.elapsed().as_secs_f64());
            st.out.say(&m);
        }
        let m = format!("подсказка с починкой: до действия {guide_at} из {}, починок {repairs}, ячеек {}", gacts.len(), st.archive.len());
        st.out.say(&m);
    }
    while done.is_none() && !st.late() {
        // выбор ячейки: меньше осталось, реже выбирали
        let mut best: Option<(usize, usize)> = None;
        for (i, cell) in st.archive.iter().enumerate() {
            let score = cell.left + 4 * cell.picks;
            if best.is_none_or(|b| score < b.1) { best = Some((i, score)); }
        }
        let Some((ci, _)) = best else { break; };
        let e = { let cell = &st.archive[ci]; cell.list[cell.picks % cell.list.len()].clone() };
        st.archive[ci].picks += 1;
        let r = st.sub(&e, None, sub_n);
        n_stages += 1;
        if r.done.is_some() { done = r.done; break; }
        let nh = r.hits.len();
        let bl = r.hits.iter().map(|h| h.left).min();
        for h in r.hits { st.add(h); }
        let m = format!("отрезок {n_stages}: из «осталось {}» (выбрана {} раз) раскрыто {}, подцелей {nh}{}", e.left, st.archive[ci].picks, r.n,
            bl.map_or(String::new(), |l| format!(", лучшая: осталось {l}")));
        st.out.say(&m);
    }
    st.pl.drain();
    let sec = st.t0.elapsed().as_secs_f64();
    let cells = st.archive.len();
    let Some((acts, recs)) = done else {
        let left = st.archive.iter().map(|c| c.left).min().unwrap_or(0);
        let m = format!("не нашёл: [{sec:.0}с] отрезков {n_stages}, раскрыто {}, ячеек {cells}, меньше всего осталось {left}", st.n_total);
        st.out.say(&m);
        return StRes { ok: false, n: st.n_total, sec, acts: vec![], recs: vec![], why: format!("осталось {left}"), stages: n_stages, cells, guide_at, repairs, core: st.core };
    };
    let ok = st.core.verify(&recs);
    let m = format!("ПРОЙДЕН: отрезков {n_stages}, раскрыто {}, действий {}, {:.1} с игры, {sec:.0} с; повтор с нуля: {ok}", st.n_total, acts.len(), ticks(&recs) as f64 / 100.0);
    st.out.say(&m);
    StRes { ok, n: st.n_total, sec, acts, recs, why: String::new(), stages: n_stages, cells, guide_at, repairs, core: st.core }
}
