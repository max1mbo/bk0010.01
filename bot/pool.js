// SPDX-License-Identifier: AGPL-3.0-or-later
// Пул рабочих процессов: у каждого своё ядро того же уровня (bot/worker.js). Процессы, а не потоки:
// потоки V8 в одном процессе мешают друг другу. Потолок этой задачи на 12-ядерном Ryzen 65 Вт - около 6x
// (частота падает под нагрузкой), рабочих больше 12 ставить незачем.
'use strict';
const { fork } = require('child_process'), path = require('path');

function pool(params, n = 12) {
  const ws = Array.from({ length: n }, () => fork(path.join(__dirname, 'worker.js'), [JSON.stringify(params)], { serialization: 'advanced' }));
  const free = ws.slice(), queue = [], waiting = new Map(); let id = 0, dead = null;
  const pump = () => { while (free.length && queue.length) { const w = free.pop(), [msg, res, rej] = queue.shift(), i = id++; waiting.set(i, [res, rej, w]); w.send({ id: i, ...msg }); } };
  for (const w of ws) {
    w.on('message', m => { const [res, , ww] = waiting.get(m.id); waiting.delete(m.id); free.push(ww); res(m.out); pump(); });
    w.on('exit', code => { if (code && !closed) { dead = new Error(`рабочий вышел с кодом ${code}`); for (const [, rej] of waiting.values()) rej(dead); } });
  }
  let closed = false;
  return {
    size: n,
    call: msg => dead ? Promise.reject(dead) : new Promise((res, rej) => { queue.push([msg, res, rej]); pump(); }),
    get busy() { return waiting.size; },
    close() { closed = true; for (const w of ws) w.kill(); },
  };
}
module.exports = { pool };
