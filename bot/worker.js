// SPDX-License-Identifier: AGPL-3.0-or-later
// Рабочий пула: ядро уровня по параметрам из командной строки; раскрывает узлы и проигрывает списки действий.
'use strict';
const core = require('./core.js').make(JSON.parse(process.argv[2]));
const P = require('./plan.js');
let epoch = 0;   // новый подпоиск - свои повторы с нуля
process.on('message', ({ id, op, s, acts, ep }) => {
  let out;
  if (ep !== undefined && ep !== epoch) { epoch = ep; core.reset(); }
  if (op === 'expand') out = core.expand(s);
  else if (op === 'exec') { const r = core.exec(acts); out = r && P.ticks(r); }
  process.send({ id, out });
});
process.on('disconnect', () => process.exit(0));
