// SPDX-License-Identifier: AGPL-3.0-or-later
const test = require('node:test'), assert = require('node:assert'), M = require('../src/maze.js');
const DT = 1 / 60;

test('лабиринты: без тупиков, без площадей 2x2, всё достижимо', () => {
  for (let n = 0; n < 8; n++) {
    const m = M.build(n), { W, H, g } = m, at = (x, y) => y < 0 || y >= H ? M.WALL : g[y * W + (x + W) % W];
    const d = M.distances(m, m.hero.x, m.hero.y);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (at(x, y) === M.WALL) continue;
      assert.ok(d[y * W + x] >= 0, `уровень ${n}: (${x},${y}) недостижима`);
      const ways = M.DIRS.filter(([dx, dy]) => at(x + dx, y + dy) !== M.WALL).length;
      assert.ok(ways >= 2, `уровень ${n}: тупик в (${x},${y})`);
      if (x + 1 < W && y + 1 < H) assert.ok([at(x + 1, y), at(x, y + 1), at(x + 1, y + 1)].includes(M.WALL), `уровень ${n}: площадь 2x2 в (${x},${y})`);
    }
    for (let x = 0; x < W; x++) assert.equal(at(x, y0(m)) === M.WALL, at(W - 1 - x, y0(m)) === M.WALL, 'симметрия');
  }
  function y0(m) { return m.H >> 1; }
});

// Бот: к ближайшей монетке по коридорам, обходя клетки рядом с бодрыми человечками.
function bot(game) {
  const h = game.hero, hx = (Math.round(h.x) + game.W) % game.W, hy = Math.round(h.y);
  const danger = new Set();
  for (const f of game.foes) if (f.state === 'chase') for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) danger.add((Math.round(f.y) + dy) * game.W + (Math.round(f.x) + dx + game.W) % game.W);
  let best = -1, bd = 1e9;
  for (const [d, [dx, dy]] of M.DIRS.entries()) {
    if (!game.open(hx, hy, d)) continue;
    const j = (hy + dy) * game.W + (hx + dx + game.W) % game.W; if (danger.has(j)) continue;
    const dist = M.distances(game, (hx + dx + game.W) % game.W, hy + dy);
    let near = 1e9; for (let i = 0; i < game.g.length; i++) if ((game.g[i] === M.COIN || game.g[i] === M.CHEST) && dist[i] >= 0) near = Math.min(near, dist[i]);
    if (near < bd) { bd = near; best = d; }
  }
  return best;
}

test('детский режим: бот проходит первые уровни, игра не кончается', () => {
  for (let level = 0; level < 3; level++) {
    const g = new M.Maze({ level, kid: true });
    let t = 0;
    for (; t < 600 && !g.won; t += DT) g.tick(DT, { dir: bot(g) });
    assert.ok(g.won, `уровень ${level + 1} не пройден за ${t | 0} с, осталось ${g.left}`);
    assert.equal(g.over, false);
  }
});

test('человечки ловят стоящую героиню, в «посложнее» кончаются жизни', () => {
  const g = new M.Maze({ level: 2, kid: false, lives: 2 });
  let caught = 0;
  for (let t = 0; t < 120 && !g.over; t += DT) { g.tick(DT, {}); for (const e of g.drain()) if (e.type === 'caught') caught++; }
  assert.equal(caught, 2); assert.ok(g.over);
});

test('сундучок усыпляет человечков, спящего можно прогнать домой', () => {
  const g = new M.Maze({ level: 0, kid: true });
  for (const f of g.foes) { f.state = 'chase'; f.wait = 0; }
  const c = { x: 1, y: g.H - 2 };                             // сундучок в левом нижнем углу
  g.hero.x = c.x + 1; g.hero.y = c.y; g.tick(DT, { dir: 2 });
  for (let t = 0; t < 1; t += DT) g.tick(DT, { dir: 2 });
  assert.ok(g.foes.every(f => f.state === 'sleep'), 'все спят');
  const f = g.foes[0]; f.x = g.hero.x; f.y = g.hero.y; g.tick(DT, {});
  assert.equal(f.state, 'home');
  assert.ok(g.drain().some(e => e.type === 'shoo'));
});
