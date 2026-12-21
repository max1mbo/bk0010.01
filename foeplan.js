// SPDX-License-Identifier: AGPL-3.0-or-later
// Путь героя во времени мимо жадных человечков (модель Bot.foeStep). make(b) - функции для машины b.
// В b должны быть b.foeT (такт последнего шага каждого человечка) и b.foeAt - их ведёт обёртка b.run.
const Bot = require('./src/klad-bot.js');
const N = 704, FAR = 1e9, FLOOR = 0o4000;
const name = d => d === 1 ? 'right' : d === -1 ? 'left' : d === -32 ? 'up' : 'down';

function heap() {
  const a = [];
  return {
    get size() { return a.length; },
    push(x) { a.push(x); let i = a.length - 1; while (i) { const p = i - 1 >> 1; if (a[p].f <= a[i].f) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } },
    pop() {
      const top = a[0], last = a.pop();
      if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l].f < a[m].f) m = l; if (r < a.length && a[r].f < a[m].f) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
      return top;
    },
  };
}

module.exports = function make(b, o = {}) {
  let MARGIN0; const HC = o.HC ?? 20, HT = o.HT ?? 15, WT = o.WT ?? 9, CM = o.CMARGIN ?? 6, FS = 36, FT = 27, FF = 20, SAFEN = o.SAFEN ?? 3000, HW = o.HW ?? 9;
  MARGIN0 = o.MARGIN ?? 9;
  const st = { why: '', nodes: 0 };
  // обратные кратчайшие расстояния до клетки to по ходам героя
  function rdist(cell, to) {
    const back = Array.from({ length: N }, () => []);
    for (let i = 0; i < N; i++) for (const j of Bot.moves(cell, i)) back[j].push(i);
    const d = new Int32Array(N).fill(FAR), q = [to]; d[to] = 0;
    for (let k = 0; k < q.length; k++) for (const i of back[q[k]]) if (d[i] === FAR) { d[i] = d[q[k]] + 1; q.push(i); }
    return d;
  }
  // настоящее положение, время - в вызовах ИИ человечков (оборотах цикла игры): человечек проходит клетку
  // за 4 подшага по 9 вызовов (FS = 36), на повороте за 3 (FT = 27); подшаг - фаза 0, 10, 20, 30 в его записи.
  // Герой - за 20 (HC), на повороте за 15 (HT). Падение - FF на клетку.
  const W = a => b.mem[a] | b.mem[a + 1] << 8;
  // Утонувший (ступил в воду) сразу появляется в своей точке из записи уровня (+14 первый, +20 второй) и стоит,
  // пока счётчик задержки не дойдёт до 256 (у первого - 0o17360, до 257 вызовов; у второго - 0o17376, до 256).
  const REC = W(0o17430), spawn = [0o14, 0o20].map(o => (W(REC + o) - 0o14550) >> 1), WATER = 13, DROWN = 0o400;
  function now() {
    const F = Bot.foes(b), ph = [W(0o14434), W(0o14444)], cn = [W(0o17362), b.mem[0o17366]], fc = [W(0o17364), b.mem[0o17370]];
    const dl = [W(0o17360) <= 0o400 ? 0o401 - W(0o17360) : 0, W(0o17376) < 0o400 ? 0o400 - W(0o17376) : 0];
    const cell = Bot.cells(b), h = Bot.heroAt(b), at = F.map(e => e.at), d = [b.foeDir?.[0] || 0, b.foeDir?.[1] || 0];
    const sd = [false, false], nx = [Infinity, Infinity], fl = F.map(e => e.falling);
    F.forEach((e, j) => {
      if (e.at < 0) return;
      const delay = dl[j];
      if ((cell[e.at] & 255) === WATER) { at[j] = spawn[j]; fl[j] = !(cell[at[j]] & FLOOR); nx[j] = DROWN + FT; return; }   // клетка стала водой под ним
      if (e.falling) { nx[j] = delay + Math.max(1, ((40 - ph[j]) / 10 - 1) * 5 + (5 - Math.min(fc[j], 4))); return; }   // подшаг падения - 5 вызовов
      const go = Bot.foeStep(cell, e.at, h, at[1 - j], false) - e.at;
      if (!go) { sd[j] = true; return; }                    // стоит: часы не идут, решит, когда герой сменит клетку
      nx[j] = delay + Math.max(1, ((40 - ph[j]) / 10 - 1) * 9 + (9 - Math.min(cn[j], 8)) - (ph[j] === 0 && go !== d[j] ? 9 : 0));
    });
    return { h, hd: b.heroDir || 0, e: at, d, nx, fl, sd, g: 0, up: null, act: null };
  }
  // ход героя из s в nh за dt вызовов; человечки шагают по своим часам. null - пойман.
  // Шаг человечка: в момент nx клетка меняется туда, куда велит правило сейчас; тут же решает следующий шаг:
  // в ту же сторону - FS, поворот - FT, на месте - стоит. Стоящий трогается, когда герой придёт в новую клетку (FT/FS).
  function sim(cell, s, nh, dt, MARGIN = MARGIN0) {
    const e = s.e.slice(), nx = s.nx.slice(), fl = s.fl.slice(), d = s.d.slice(), sd = s.sd.slice();
    for (;;) {
      let j = -1; for (let k = 0; k < 2; k++) if (e[k] >= 0 && !sd[k] && nx[k] <= dt && (j < 0 || nx[k] < nx[j])) j = k;
      if (j < 0) break;
      const t = nx[j], to = Bot.foeStep(cell, e[j], s.h, e[1 - j], fl[j]);
      if (to === e[j]) { sd[j] = true; nx[j] = Infinity; continue; }
      d[j] = to - e[j]; e[j] = to;
      if ((cell[to] & 255) === WATER) {                      // утонул: в точку появления, стоит DROWN вызовов
        e[j] = spawn[j]; if (e[j] === s.h) return null;
        fl[j] = !(cell[e[j]] & FLOOR); nx[j] = t + DROWN + (fl[j] ? FF : FT); continue;
      }
      if (e[j] === s.h) return null;
      fl[j] = !(cell[e[j]] & FLOOR);
      if (fl[j]) { nx[j] = t + FF; continue; }
      const go = Bot.foeStep(cell, e[j], s.h, e[1 - j], false) - e[j];
      if (!go) { sd[j] = true; nx[j] = Infinity; } else nx[j] = t + (go === d[j] ? FS : FT);
    }
    for (let k = 0; k < 2; k++) { if (!sd[k]) nx[k] -= dt; if (e[k] === nh) return null; }
    // герой в новой клетке: стоящие решают заново
    for (let k = 0; k < 2; k++) if (e[k] >= 0 && sd[k]) {
      const go = Bot.foeStep(cell, e[k], nh, e[1 - k], false) - e[k];
      if (go) { sd[k] = false; nx[k] = go === d[k] ? FS : FT; }
    }
    // и в ближайшие MARGIN вызовов после прихода никто не шагнёт в клетку героя
    for (let k = 0; k < 2; k++) if (e[k] >= 0 && !sd[k] && nx[k] < MARGIN && Bot.foeStep(cell, e[k], nh, e[1 - k], fl[k]) === nh) return null;
    return { e, nx, fl, d, sd };
  }
  function steps(cell, h, hd = 0) {
    const out = [];
    for (const j of Bot.moves(cell, h)) {
      const floor = cell[h] & FLOOR, rows = (j >> 5) - (h >> 5) - (floor ? 1 : 0);
      const dt = (floor ? (j - h === hd ? HC : HT) : 0) + FF * Math.max(0, rows);
      if (dt > 0) out.push({ j, act: floor ? name(j - h) : 'fall', dt, hd: floor ? j - h : hd });
    }
    out.push({ j: h, act: 'wait', dt: WT, hd: 0 });
    return out;
  }
  // A* по (герой, человечки, их часы) до клетки to; ходы - вправо/влево/вверх/вниз (HC тактов) и «постоять» (WT)
  function safePlan(cell, to, rd) {
    const open = heap(), seen = new Set(), key = s => s.h + ',' + s.e[0] + ',' + s.e[1] + ',' + (s.nx[0] >> 2) + ',' + (s.nx[1] >> 2);
    const s0 = now(); s0.f = HW * rd[s0.h]; open.push(s0);
    let n = 0;
    while (open.size && n < SAFEN) {
      const s = open.pop();
      if (s.h === to) { st.nodes = n; const acts = []; for (let x = s; x.up; x = x.up) acts.unshift(x.act); return acts; }
      const k = key(s); if (seen.has(k)) continue; seen.add(k); n++;
      for (const m of steps(cell, s.h, s.hd)) {
        if (rd[m.j] >= FAR) continue;
        const r = sim(cell, s, m.j, m.dt); if (!r) continue;
        const c = { h: m.j, hd: m.hd, ...r, g: s.g + m.dt, up: s, act: m.act };
        c.f = c.g + HW * rd[m.j]; open.push(c);
      }
    }
    st.nodes = n; st.why = n >= SAFEN ? 'бюджет' : 'отрезан';
    return null;
  }
  // проверить остаток пути по модели от настоящего положения: номер первого опасного хода или -1
  function check(cell, acts, upto = acts.length) {
    let s = now();
    for (let i = 0; i < Math.min(upto, acts.length); i++) {
      const a = acts[i];
      const m = steps(cell, s.h, s.hd).find(x => x.act === a);
      if (!m) return i;
      const r = sim(cell, s, m.j, m.dt, CM); if (!r) return i;
      s = { h: m.j, hd: m.hd, ...r };
    }
    return -1;
  }
  // предсказание одного хода от настоящего положения (для сверки)
  function predict(cell, a) { const s = now(), m = steps(cell, s.h, s.hd).find(x => x.act === a); if (!m) return null; const r = sim(cell, s, m.j, m.dt); return r && { h: m.j, ...r }; }
  return { rdist, safePlan, check, predict, now, sim, st, WT };
};
// обёртка b.run: запоминает (в самой машине, снимки это сохраняют) направление последнего шага героя и человечков
module.exports.track = function (b) {
  b.foeAt = new Int32Array([-1, -1]); b.foeDir = new Int32Array(2); b.foeT = new Float64Array(2); b.heroAt = -1; b.heroDir = 0;
  const run0 = Object.getPrototypeOf(b).run;
  b.run = function (c) {
    run0.call(this, c);
    Bot.foes(this).forEach((e, j) => { if (e.at !== this.foeAt[j]) { const d = e.at - this.foeAt[j]; if (Math.abs(d) === 1 || Math.abs(d) === 32) this.foeDir[j] = d; this.foeAt[j] = e.at; this.foeT[j] = this.cycles / 30000; } });
    const h = Bot.heroAt(this); if (h !== this.heroAt) { const d = h - this.heroAt; this.heroDir = Math.abs(d) === 1 || Math.abs(d) === 32 ? d : 0; this.heroAt = h; }
  };
};
// постоять n вызовов ИИ (целыми тактами по 30000, как пишутся планы); возвращает число тактов
module.exports.waitCalls = function (b, n) {
  let calls = 0, k = 0; const step0 = Object.getPrototypeOf(b).step;
  b.step = function () { if (this.r[7] === 0o7502) calls++; step0.call(this); };
  try { while (calls < n && k < 200) { b.run(30000); k++; } } finally { delete b.step; }
  return k;
};
