// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test'), assert = require('node:assert'), T = require('../src/tower.js');
const DT = 1 / 60;
const until = (g, f, s = 20, inp = {}) => { for (let i = 0; i < s / DT; i++) { if (f()) return true; g.tick(DT, inp); } return f(); };
// Пройти путь решателя в настоящей игре, нажимая клавиши, как человек.
function play(g, path) {
  for (const p of path.slice(1)) {
    const h = g.hero, side = p.d > 0 ? 'right' : 'left';
    const inp = { walk: { [side]: true }, jump: { [side]: true, jump: true }, door: { up: true }, up: { up: true }, down: { down: true } }[p.act];
    g.tick(DT, inp); if (p.act === 'up' || p.act === 'down') until(g, () => h.state !== 'ride', 20, inp);
    assert.ok(until(g, () => h.state === 'stand' || h.state === 'win'), `застряли на ${p.act}`);
    if (h.state === 'win') return;
    assert.deepStrictEqual([h.c, h.r], [p.c, p.r], `после ${p.act}`);
  }
  until(g, () => g.won, 1);
}
test('карты: ширина, двери парами, один старт и выход', () => {
  for (const d of T.TOWERS) {
    const m = T.parse(d);
    assert.ok(m.start, d.name);
    assert.strictEqual(d.rows.join('').split('E').length - 1, 1, d.name);
    for (let r = 0; r < m.H; r++) for (let c = 0; c < T.W; c++) if (m.tile[r][c] === T.DOOR) assert.strictEqual(m.tile[r][(c + 8) % T.W], T.DOOR, `${d.name}: дверь ${c},${r} без пары`);
    for (const L of m.lifts) assert.ok(L.r1 > L.r0, `${d.name}: лифт без шахты`);
  }
});
for (const [i, d] of T.TOWERS.entries()) {
  test(`${d.name}: путь наверх есть, ребёнок проходит её с мячиками и птицами`, () => {
    const g = new T.Tower({ level: i, kid: true }), path = T.solve(g.m, g.m.start, true);
    assert.ok(path, 'пути нет'); play(g, path); assert.ok(g.won);
  });
  test(`${d.name}: взрослый режим без врагов проходится в срок`, () => {
    const g = new T.Tower({ level: i, kid: false, enemies: false }); play(g, T.solve(g.m));
    assert.ok(g.won); assert.strictEqual(g.lives, 3); assert.ok(g.time > 0);
  });
}
test('вода: ребёнка выносит на уступ, взрослый теряет жизнь', () => {
  for (const kid of [true, false]) {
    const g = new T.Tower({ level: 0, kid, enemies: false }), h = g.hero;
    Object.assign(h, { c: 5, x: 5, r: 0, y: 0 }); h.safe = { c: 5, r: 0 };
    g.fall(-0.1); assert.ok(until(g, () => h.state === 'water', 3));
    assert.ok(until(g, () => h.state === 'stand', 3)); assert.deepStrictEqual([h.c, h.r], [5, 0]);
    assert.strictEqual(g.lives, kid ? 3 : 2);
  }
});
test('мячик: ребёнок не падает, взрослого сбивает вниз, снежок его лопает', () => {
  for (const kid of [true, false]) {
    const g = new T.Tower({ level: 1, kid }), h = g.hero, b = g.balls[0];
    Object.assign(h, { c: b.c0, x: b.c0, r: b.r, y: b.r }); b.x = b.c0;
    g.tick(DT); until(g, () => h.state === 'stand' && h.inv === 0, 3);
    assert.strictEqual(h.r < b.r, !kid, kid ? 'ребёнок остаётся' : 'взрослый падает');
  }
  const g = new T.Tower({ level: 1, kid: true }), h = g.hero, b = g.balls[0];
  Object.assign(h, { c: b.c0 - 2, x: b.c0 - 2, r: b.r, y: b.r, face: 1, inv: 9 }); b.x = b.c0;
  g.tick(DT, { shoot: true }); until(g, () => !b.alive, 2); assert.ok(!b.alive); assert.ok(g.drain().some(e => e.type === 'pop'));
});
test('малыш: у ямы стрелка прыгает сама, в воду не шагает', () => {
  const g = new T.Tower({ level: 0, kid: true, enemies: false }), h = g.hero;
  Object.assign(h, { c: 2, x: 2, r: 5, y: 5 }); g.tick(DT, { right: true }); until(g, () => h.state === 'stand', 2);
  assert.deepStrictEqual([h.c, h.r], [4, 5]);
  Object.assign(h, { c: 5, x: 5, r: 0, y: 0 }); for (let i = 0; i < 60; i++) g.tick(DT, { right: true });
  assert.deepStrictEqual([h.state, h.c, h.r], ['stand', 5, 0]); assert.ok(g.drain().some(e => e.type === 'edge'));
});
test('рассыпающийся уступ уходит из-под ног и возвращается', () => {
  const g = new T.Tower({ level: 1, kid: false, enemies: false }), h = g.hero, m = g.m;
  let cc; for (let r = 0; r < m.H && !cc; r++) for (let c = 0; c < T.W; c++) if (m.tile[r][c] === T.CRUMBLE) { cc = { c, r }; break; }
  Object.assign(h, { c: cc.c, x: cc.c, r: cc.r, y: cc.r });
  assert.ok(until(g, () => h.state === 'fall', 2)); assert.ok(g.gone(cc.c, cc.r));
  until(g, () => !g.gone(cc.c, cc.r), 8); assert.ok(!g.gone(cc.c, cc.r));
});
test('лифт сам возвращается вниз', () => {
  const g = new T.Tower({ level: 0, enemies: false }), L = g.lifts[0], h = g.hero;
  Object.assign(h, { c: L.c, x: L.c, r: L.r0, y: L.r0 }); g.tick(DT, { up: true }); until(g, () => h.state === 'stand', 10, { up: true });
  assert.strictEqual(h.r, L.r1); g.tick(DT, { right: true }); until(g, () => L.y === L.r0, 10); assert.strictEqual(L.y, L.r0);
});
