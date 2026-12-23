// SPDX-License-Identifier: AGPL-3.0-or-later
// Поиск v2 (bot/search.js, bot/pool.js, bot/shorten.js): пул потоков вместо процессов - у каждого своё ядро,
// снимок уходит в поток без сериализации. Ведущий держит кучу и виденные ключи; порядок BFWS - новизна w среди
// узлов с той же оценкой h, потом h, потом шаги; mode astar - f = шаги + W*h.
use crate::bot::{ticks, Act, Child, Core, Node, Params, Rec, Snap};
use crate::klad::Roms;
use crate::plan;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::hash::{Hash, Hasher};
use std::io::Write;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Instant;

pub fn rc(i: i32) -> String { format!("({},{})", i >> 5, i & 31) }

// ---- журнал ----
pub struct Say { log: Option<File>, quiet: bool }
impl Say {
    pub fn new(log: Option<&str>, quiet: bool) -> Say { Say { log: log.map(|f| File::create(f).unwrap()), quiet } }
    pub fn say(&mut self, s: &str) {
        if let Some(f) = &mut self.log { let _ = writeln!(f, "{s}"); }
        if !self.quiet { println!("{s}"); }
    }
}

// ---- пул ----
enum Job { Expand { id: usize, s: Snap, ep: Option<u64> }, Exec { id: usize, acts: Vec<Act> } }
pub enum Out { Expand(usize, Vec<Child>), Exec(usize, Option<u64>) }
pub struct Pool { tx: Option<mpsc::Sender<Job>>, rx: mpsc::Receiver<Out>, pub size: usize, pub busy: usize, hs: Vec<std::thread::JoinHandle<()>> }
impl Pool {
    pub fn new(roms: &Arc<Roms>, params: &Params, n: usize) -> Pool {
        let (tx, jobs) = mpsc::channel::<Job>();
        let (otx, rx) = mpsc::channel::<Out>();
        let jobs = Arc::new(Mutex::new(jobs));
        let hs = (0..n).map(|_| {
            let (jobs, otx, roms, params) = (jobs.clone(), otx.clone(), roms.clone(), params.clone());
            std::thread::spawn(move || {
                let mut core = Core::new(roms, params);
                let mut epoch = 0u64;
                loop {
                    let job = jobs.lock().unwrap().recv();
                    let Ok(job) = job else { return; };
                    let out = match job {
                        Job::Expand { id, s, ep } => {
                            if let Some(ep) = ep { if ep != epoch { epoch = ep; core.reset(); } }
                            Out::Expand(id, core.expand(&s))
                        }
                        Job::Exec { id, acts } => Out::Exec(id, core.exec(&acts).map(|r| ticks(&r))),
                    };
                    if otx.send(out).is_err() { return; }
                }
            })
        }).collect();
        Pool { tx: Some(tx), rx, size: n, busy: 0, hs }
    }
    pub fn expand(&mut self, id: usize, s: Snap, ep: Option<u64>) { self.busy += 1; self.tx.as_ref().unwrap().send(Job::Expand { id, s, ep }).unwrap(); }
    pub fn exec(&mut self, id: usize, acts: Vec<Act>) { self.busy += 1; self.tx.as_ref().unwrap().send(Job::Exec { id, acts }).unwrap(); }
    pub fn recv(&mut self) -> Out { let o = self.rx.recv().unwrap(); self.busy -= 1; o }
    /// Дождаться всех отданных (ответы выбросить): перед новым подпоиском.
    pub fn drain(&mut self) { while self.busy > 0 { self.recv(); } }
}
impl Drop for Pool {
    fn drop(&mut self) { self.tx = None; while self.busy > 0 { let _ = self.rx.recv(); self.busy -= 1; } for h in self.hs.drain(..) { let _ = h.join(); } }
}

// ---- куча по f (как в bot/search.js: тот же порядок при равных f) ----
#[derive(Default)]
pub struct Heap { h: Vec<(f64, usize)> }
impl Heap {
    pub fn len(&self) -> usize { self.h.len() }
    pub fn is_empty(&self) -> bool { self.h.is_empty() }
    pub fn push(&mut self, f: f64, x: usize) {
        let h = &mut self.h;
        h.push((f, x));
        let mut i = h.len() - 1;
        while i > 0 { let p = (i - 1) >> 1; if h[p].0 <= h[i].0 { break; } h.swap(p, i); i = p; }
    }
    pub fn pop(&mut self) -> usize {
        let h = &mut self.h;
        let t = h[0].1;
        let l = h.pop().unwrap();
        if !h.is_empty() {
            h[0] = l;
            let mut i = 0;
            loop {
                let (a, c) = (2 * i + 1, 2 * i + 2);
                let mut m = i;
                if a < h.len() && h[a].0 < h[m].0 { m = a; }
                if c < h.len() && h[c].0 < h[m].0 { m = c; }
                if m == i { break; }
                h.swap(m, i); i = m;
            }
        }
        t
    }
    pub fn trim(&mut self, n: usize) { self.h.sort_by(|p, q| p.0.partial_cmp(&q.0).unwrap()); self.h.truncate(n); }
}

// ---- новизна BFWS: признаки клетка героя, каждого человечка, прожжённые; пары ----
#[derive(Default)]
pub struct Novelty { m: HashMap<i64, (HashSet<u64>, HashSet<u64>)> }
fn hk<T: Hash>(x: T) -> u64 { let mut h = std::collections::hash_map::DefaultHasher::new(); x.hash(&mut h); h.finish() }
impl Novelty {
    pub fn w(&mut self, n: &Node) -> u32 {
        let part = self.m.entry(n.h).or_default();
        let i = &n.info;
        let at = [hk((0u8, i.hero)), hk((1u8, i.foes[0])), hk((2u8, i.foes[1])), hk((3u8, &i.holes))];
        let pr = [hk((4u8, i.hero, i.foes[0])), hk((5u8, i.hero, i.foes[1])), hk((6u8, i.foes[0], i.foes[1])), hk((7u8, i.hero, &i.holes))];
        let mut w = 3;
        for x in pr { if part.1.insert(x) { w = 2; } }
        for x in at { if part.0.insert(x) { w = 1; } }
        w
    }
}

// узел дерева поиска: родитель, действие, записи, шаги; снимок - пока в очереди
pub struct TNode { pub up: Option<usize>, pub act: Option<Act>, pub mv: Vec<Rec>, pub g: u32, pub h: i64, pub s: Option<Snap> }
pub fn chain(t: &[TNode], mut x: Option<usize>) -> (Vec<Act>, Vec<Rec>) {
    let (mut acts, mut parts) = (Vec::new(), Vec::new());
    while let Some(i) = x { if let Some(a) = t[i].act { acts.push(a); } parts.push(&t[i].mv); x = t[i].up; }
    acts.reverse();
    let recs = parts.iter().rev().flat_map(|m| m.iter().copied()).collect();
    (acts, recs)
}

#[derive(Default, Clone)]
pub struct Opts {
    pub mode: Option<String>, pub nw: Option<usize>, pub maxn: Option<usize>, pub sec: Option<f64>, pub openmax: Option<usize>,
    pub w: Option<f64>, pub log: Option<String>, pub every: Option<usize>, pub best: Option<String>, pub quiet: bool,
    pub guide: Option<Vec<Act>>, pub track: Option<Vec<(i32, String)>>, pub sub: Option<usize>, pub hits: Option<usize>,
    pub repair: Option<usize>, pub starts: Option<Vec<u32>>,
}
pub struct Found { pub ok: bool, pub n: usize, pub sec: f64, pub acts: Vec<Act>, pub recs: Vec<Rec>, pub why: String, pub core: Core }

pub fn search(roms: &Arc<Roms>, params: &Params, o: &Opts) -> Found {
    let bfws = o.mode.as_deref().unwrap_or("bfws") == "bfws";
    let (wgt, maxn, openmax, every) = (o.w.unwrap_or(1.0), o.maxn.unwrap_or(2_000_000), o.openmax.unwrap_or(40000), o.every.unwrap_or(20000));
    let mut out = Say::new(o.log.as_deref(), o.quiet);
    let mut core = Core::new(roms.clone(), params.clone());
    let mut nov = Novelty::default();
    let mut prio = |g: u32, c: &Node| if bfws { nov.w(c) as f64 * 1e8 + c.h as f64 * 1e4 + g as f64 } else { g as f64 + wgt * c.h as f64 };
    let r0 = core.root();
    let mut t = vec![TNode { up: None, act: None, mv: vec![Rec { key: 0, hold: 0, wait: core.p.lead }], g: 0, h: r0.h, s: Some(r0.s.clone()) }];
    let mut heap = Heap::default();
    heap.push(prio(0, &r0), 0);
    let mut seen: HashSet<u128> = HashSet::from([r0.key]);
    let mut found: Option<(usize, Act, Vec<Rec>)> = None;
    if let Some(guide) = &o.guide {
        let st = core.start.clone();
        core.load(&st);
        let (mut x, mut k) = (0usize, 0usize);
        for &act in guide {
            let left0 = if core.p.all { core.left() } else { 0 };
            let Some(mv) = core.run(act) else { break; };
            if core.passed() { if !(core.p.all && left0 > 0) { found = Some((x, act, mv)); } break; }
            if core.dead() { break; }
            let c = core.node();
            let g = t[x].g + 1;
            let f = prio(g, &c);
            t.push(TNode { up: Some(x), act: Some(act), mv, g, h: c.h, s: Some(c.s.clone()) });
            x = t.len() - 1; k += 1;
            if seen.insert(c.key) { heap.push(f, x); }
        }
        out.say(&format!("подсказка: {k} из {} действий до {}, лучший h={}", guide.len(), if found.is_some() { "выхода" } else { "гибели или конца" }, t[x].h));
    }
    let mut pl = Pool::new(roms, params, o.nw.unwrap_or(12));
    let t0 = Instant::now();
    let late = || o.sec.is_some_and(|s| t0.elapsed().as_secs_f64() > s);
    let (mut n, mut best, mut dead, mut dup) = (0usize, 0usize, 0usize, 0usize);
    let status = |n: usize, h: usize, seen: usize, best: &TNode, dead: usize, dup: usize|
        format!("[{:.0}с] раскрыто {n}, очередь {h}, состояний {seen}, лучший h={} g={}; гибелей {dead}, повторов {dup}", t0.elapsed().as_secs_f64(), best.h, best.g);
    loop {
        while found.is_none() && !heap.is_empty() && n < maxn && !late() && pl.busy < pl.size {
            let x = heap.pop();
            let s = t[x].s.take().unwrap();
            n += 1;
            if n % every == 0 { out.say(&status(n, heap.len(), seen.len(), &t[best], dead, dup)); }
            pl.expand(x, s, None);
        }
        if found.is_some() || pl.busy == 0 && (heap.is_empty() || n >= maxn || late()) { break; }
        let Out::Expand(x, kids) = pl.recv() else { unreachable!() };
        for c in kids {
            if found.is_some() { break; }
            match c {
                Child::Done(a, m) => { found = Some((x, a, m)); break; }
                Child::Dead => { dead += 1; continue; }
                Child::Dup => { dup += 1; continue; }
                Child::Node(c) => {
                    if !seen.insert(c.key) { dup += 1; continue; }
                    let g = t[x].g + 1;
                    let f = prio(g, &c);
                    t.push(TNode { up: Some(x), act: c.act, mv: c.mv.clone(), g, h: c.h, s: Some(c.s) });
                    let y = t.len() - 1;
                    heap.push(f, y);
                    if c.h < t[best].h {
                        best = y;
                        let i = &c.info;
                        out.say(&format!("ЛУЧШИЙ h={} g={g} герой {} человечки {}{}", c.h, rc(i.hero), i.foes.map(rc).join(" "), if i.left > 0 { format!(" кладов {}", i.left) } else { String::new() }));
                        if let Some(b) = &o.best { std::fs::write(b, plan::to_arr(&chain(&t, Some(y)).1).to_string()).unwrap(); }
                    }
                }
            }
        }
        if heap.len() > openmax { heap.trim(openmax >> 1); }
    }
    drop(pl);
    let sec = t0.elapsed().as_secs_f64();
    let Some((x, act, mv)) = found else {
        out.say(&format!("не нашёл: {}", status(n, heap.len(), seen.len(), &t[best], dead, dup)));
        return Found { ok: false, n, sec, acts: vec![], recs: vec![], why: format!("h={}", t[best].h), core };
    };
    let (mut acts, mut recs) = chain(&t, Some(x));
    acts.push(act); recs.extend(mv);
    let ok = core.verify(&recs);
    out.say(&format!("ПРОЙДЕН: раскрыто {n}, действий {}, {:.1} с игры, {sec:.0} с; повтор с нуля: {ok}", acts.len(), ticks(&recs) as f64 / 100.0));
    Found { ok, n, sec, acts, recs, why: String::new(), core }
}

// ---- укорачиватель: жадно, пачками в параллель ----
fn tries(cur: &[Act], i: usize) -> Vec<Vec<Act>> {
    let mut out = Vec::new();
    let a = cur[i];
    let cut = |k: usize, ins: &[Act]| { let mut v = cur[..i].to_vec(); v.extend_from_slice(ins); v.extend_from_slice(&cur[i + k..]); v };
    let is_w = matches!(a, Act::W(_));
    if a.is_shot() || a == Act::Wait || is_w { out.push(cut(1, &[])); }
    if let Act::Fs(m, _, _) = a { out.push(cut(1, &[Act::Key(m)])); }
    if matches!(a, Act::Key(crate::bot::LAT) | Act::Key(crate::bot::RUS) | Act::Wait) { for n in [5, 10, 20, 30, 45, 60, 80] { out.push(cut(1, &[Act::W(n)])); } }
    if let Act::W(w) = a { let w = w as i64; for n in [w >> 1, w - 5, w - 2, w - 1] { if n > 0 { out.push(cut(1, &[Act::W(n as u32)])); } } }
    for len in 2..=12 { if i + len <= cur.len() { out.push(cut(len, &[])); } }
    out
}
pub fn shorten(roms: &Arc<Roms>, params: &Params, acts: &[Act], o: &Opts) -> Option<(Vec<Act>, Vec<Rec>, Core)> {
    let mut core = Core::new(roms.clone(), params.clone());
    let mut cur = acts.to_vec();
    let recs = core.exec(&cur)?;
    let mut best = (ticks(&recs), cur.iter().filter(|a| a.is_shot()).count());
    let mut pl = Pool::new(roms, params, o.nw.unwrap_or(12));
    let (win, t0) = (12usize, Instant::now());
    let mut changed = true;
    let mut pass = 1;
    while changed && pass <= 6 {
        changed = false;
        let mut i = cur.len() as i64 - 1;
        while i >= 0 {
            let lo = 0.max(i - win as i64 + 1);
            let mut batch = Vec::new();
            for k in (lo..=i).rev() { batch.extend(tries(&cur, k as usize)); }
            for (id, a) in batch.iter().enumerate() { pl.exec(id, a.clone()); }
            let mut res = vec![None; batch.len()];
            for _ in 0..batch.len() { if let Out::Exec(id, r) = pl.recv() { res[id] = r; } }
            let mut bi: Option<usize> = None;
            // лучше - короче по тактам, а при той же длине - меньше выстрелов (выстрел, после которого всё равно ждать, не нужен)
            let key = |j: usize| res[j].map(|t| (t, batch[j].iter().filter(|a| a.is_shot()).count()));
            for j in 0..res.len() { if let Some(k) = key(j) { if k < best && bi.is_none_or(|b| k < key(b).unwrap()) { bi = Some(j); } } }
            if let Some(b) = bi {
                best = key(b).unwrap(); cur = batch.swap_remove(b); changed = true; i = i.min(cur.len() as i64 - 1);
                if !o.quiet { println!("  проход {pass}: действий {}, {:.1} с, выстрелов {} [{:.0} с]", cur.len(), best.0 as f64 / 100.0, best.1, t0.elapsed().as_secs_f64()); }
            } else { i = lo - 1; }
        }
        pass += 1;
    }
    drop(pl);
    let recs = core.exec(&cur)?;
    Some((cur, recs, core))
}
