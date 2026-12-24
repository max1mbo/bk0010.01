// SPDX-License-Identifier: AGPL-3.0-or-later
// Знания об устройстве «Клада» Баранова: адреса в памяти, учебные уровни, детские послабления.
(function (root) {
'use strict';
const BK = typeof module !== 'undefined' ? require('./bk.js') : root.BK;
const A = {
  MAP: 0o14550,        // карта 32x22 слов; младший байт - тип клетки
  HERO: 0o14422, HERO_X: 0o14426, E1: 0o14432, E2: 0o14442,
  LIVES: 0o17436, CHESTS: 0o17420,
  REC: 0o17430,        // указатель на запись текущего уровня (20 байт)
  REC0: 0o10404,       // запись уровня 1
  MAPS: 0o22100,       // упакованные карты, 352 байта каждая
  AI1: 0o7462, AI2: 0o6552,
  // В AI1 и AI2 «MOV #HERO,R4»: человечек идёт к клетке, на которую указывает это слово.
  AIM1: 0o7510, AIM2: 0o6610,
  // Сюда хитрые человечки пишут свои цели: это текст правил, после заставки его никто не читает.
  GOAL1: 0o2400, GOAL2: 0o2402,
};
const T = { empty: 0, exit: 1, chest: 4, life: 5, key: 6, bridge: 7, ladder: 8, door: 10, wall: 11, brick: 12, water: 13, deep: 14 };
const CH = { ' ': 0, E: 1, $: 4, L: 5, K: 6, '-': 7, H: 8, O: 9, D: 10, '#': 11, '%': 12, '~': 13, w: 14 };   // O - открытая дверь

// P - герой, M и N - человечки. По 22 строки, 32 столбца.
const LESSONS = [
  { hint: 'Ходи стрелками. Собери клады и лезь по лестнице наверх!', en: 'Move with the arrows. Collect the treasure and climb the ladder to the top!', map: [
    '############################E###',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#   P      $    $    $      H  #',
    '################################'] },
  { hint: 'Осторожно, вода! Иди по мостикам.', en: 'Careful, water! Walk on the bridges.', map: [
    '####E###########################',
    '#   H                          #',
    '#   H                          #',
    '#   H                          #',
    '#   H                          #',
    '#   H                          #',
    '#   H    $      $      $       #',
    '#%%%%%%%%%-----%%%%%-----%%%H%%#',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#    $                      H  #',
    '#%%H%%%%%%%-----%%%-----%%%%%%%#',
    '#  H                           #',
    '#  H                           #',
    '#  H                           #',
    '#  H                           #',
    '#  H                           #',
    '#  H    P    $                 #',
    '#################~~~~~##########'] },
  { hint: 'Кирпичи можно сломать: стреляй ПРОБЕЛОМ!', en: 'Bricks can be broken: shoot with SPACE!', map: [
    '###########################E####',
    '#                          H   #',
    '#                          H   #',
    '#                          H   #',
    '#                          H   #',
    '#                          H   #',
    '#                          H   #',
    '#                          H   #',
    '#                          H   #',
    '#                          H   #',
    '#                          H   #',
    '#  $       $               H   #',
    '####%%######%##H################',
    '#              H               #',
    '#              H               #',
    '#              H               #',
    '#              H               #',
    '#              H         %     #',
    '#              H         %     #',
    '#        %     H         %     #',
    '#  $     %     H    P    %   $ #',
    '################################'] },
  { hint: 'Найди ключ - он откроет синюю дверь!', en: 'Find the key - it opens the blue door!', map: [
    '############################E###',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                           H  #',
    '#                     D     H  #',
    '#  $            $     D     H  #',
    '#%%%%%%%H%%%%%%%%%%%%%%%%%%%%%%#',
    '#       H                      #',
    '#       H                      #',
    '#       H                      #',
    '#       H                      #',
    '#       H                      #',
    '#       H                  K   #',
    '#%%%%%%%%%%-----%%%%%%H%%%%%%%%#',
    '#                     H        #',
    '#                     H        #',
    '#                     H        #',
    '#                     H        #',
    '#                     H        #',
    '#   P       $         H     L  #',
    '################################'] },
];

const GAMES = {
  school: { rom: 'klad1', title: 'Учёба', en: 'Tutorial', levels: LESSONS.length, next: 'klad1' },
  klad1: { rom: 'klad1', title: 'Клад', en: 'Klad', levels: 20, next: 'klad1b' },
  klad1b: { rom: 'klad1b', title: 'Клад: новые лабиринты', en: 'Klad: new mazes', levels: 20, next: 'klad2' },
  klad2: { rom: 'klad2', title: 'Клад-2', en: 'Klad 2', levels: 20, next: 'klad3' },
  klad3: { rom: 'klad3', title: 'Клад-3', en: 'Klad 3', levels: 20, next: null },
};

const w = (bk, a) => bk.mem[a] | bk.mem[a + 1] << 8;
const ww = (bk, a, v) => { bk.mem[a] = v; bk.mem[a + 1] = v >> 8; };
const cellPtr = (r, c) => A.MAP + (r * 32 + c) * 2;
const cellX = (r, c) => r * 512 + c * 2;

// Карта: 704 типа клеток <-> 352 байта в hex (по ниблу на клетку, чётная - младший), как в памяти игры.
function packMap(cells) {
  if (cells.length !== 704 || cells.some(t => !(t >= 0 && t <= 14))) throw new Error('карта: 704 клетки типов 0-14');
  return Array.from({ length: 352 }, (_, i) => (cells[2 * i] | cells[2 * i + 1] << 4).toString(16).padStart(2, '0')).join('');
}
function unpackMap(hex) {
  if (typeof hex !== 'string' || !/^[0-9a-f]{704}$/.test(hex)) throw new Error('карта: 704 шестнадцатеричных знака');
  return Array.from({ length: 704 }, (_, i) => { const x = parseInt(hex.substr((i >> 1) * 2, 2), 16); return i & 1 ? x >> 4 : x & 15; });
}
const inMap = rc => Array.isArray(rc) && rc.length === 2 && Number.isInteger(rc[0]) && Number.isInteger(rc[1]) && rc[0] >= 0 && rc[0] < 22 && rc[1] >= 0 && rc[1] < 32;
// Зал на место уровня n (с нуля): упакованная карта и запись - двери, герой, человечки (нет - адрес 0, как в оригинале).
// markers - метки 2 и 3 на клетках старта человечков, как у оригинальных залов.
function installLevel(bk, n, { cells, hero, foes = [], doors = [] }, markers = true) {
  if (!(n >= 0 && n < 20) || !inMap(hero) || foes.length > 2 || doors.length > 2 || ![...foes, ...doors].every(inMap)) throw new Error('зал ' + (n + 1));
  cells = cells.slice();
  if (markers) foes.forEach(([r, c], j) => { if (cells[r * 32 + c] === 0) cells[r * 32 + c] = 2 + j; });
  const map = A.MAPS + n * 352, rec = A.REC0 + n * 20, hex = packMap(cells);
  for (let i = 0; i < 352; i++) bk.mem[map + i] = parseInt(hex.substr(2 * i, 2), 16);
  const d = i => cellPtr(...(doors[i] || [0, 0])), f = i => foes[i] ? [cellPtr(...foes[i]), cellX(...foes[i])] : [0, 0];
  [0, map, d(0), d(1), cellPtr(...hero), cellX(...hero), ...f(0), ...f(1)].forEach((v, i) => ww(bk, rec + i * 2, v));
}
// Зал из текста (P - герой, M и N - человечки, D - дверь, O - открытая дверь) - учебные уровни и опыты.
function installMap(bk, n, rows) {
  const cells = [], doors = []; let hero; const foes = [];
  rows.forEach((row, r) => {
    if (row.length !== 32) throw new Error(`Карта ${n + 1}, строка ${r}: длина ${row.length}`);
    [...row].forEach((ch, c) => {
      if (ch === 'P') hero = [r, c]; else if (ch === 'M') foes[0] = [r, c]; else if (ch === 'N') foes[1] = [r, c];
      if (ch === 'D' || ch === 'O') doors.push([r, c]);
      cells.push(CH[ch] ?? 0);
    });
  });
  if (cells.length !== 704 || !hero) throw new Error('Карта ' + (n + 1));
  installLevel(bk, n, { cells, hero, foes: foes.filter(Boolean), doors }, false);
}
// Зал n (с 1) из загруженной игры в формате набора - открыть исходный уровень в редакторе.
function readLevel(bk, n) {
  const rec = A.REC0 + (n - 1) * 20, at = k => { const p = w(bk, rec + k), i = (p - A.MAP) >> 1; return p > A.MAP && i < 704 ? [i >> 5, i & 31] : null; };
  const map = Array.from({ length: 352 }, (_, i) => bk.mem[A.MAPS + (n - 1) * 352 + i].toString(16).padStart(2, '0')).join('');
  return { map, hero: at(8), foes: [at(12), at(16)].filter(Boolean), doors: [at(4), at(6)].filter(Boolean) };
}
// Свой набор (docs/editor.md): { id, title, author, engine, levels: [{ map, hero, foes, doors }] } - пункт в выборе игры.
// id - латиница, цифры и _ (дефис разделяет набор и режим в именах планов); встроенные игры не перезаписываются.
function addSet(set) {
  if (!set || typeof set.id !== 'string' || !/^[a-z0-9_]{1,40}$/.test(set.id) || GAMES[set.id] && !GAMES[set.id].set || !GAMES[set.engine] || GAMES[set.engine].set || !Array.isArray(set.levels) || !(set.levels.length >= 1 && set.levels.length <= 20)) throw new Error('набор');
  const levels = set.levels.map(lv => ({ cells: unpackMap(lv.map), hero: lv.hero, foes: lv.foes || [], doors: lv.doors || [] }));
  GAMES[set.id] = { rom: GAMES[set.engine].rom, title: String(set.title || set.id), en: String(set.en || set.title || set.id), levels: levels.length, next: null, set: levels };
  return GAMES[set.id];
}
const installLessons = bk => LESSONS.forEach((les, n) => installMap(bk, n, les.map));

// Человечки спят в углу рамки и не мешают.
function sleepEnemies(bk) {
  for (let n = 0; n < 20; n++) {
    const rec = A.REC0 + n * 20;
    ww(bk, rec + 12, cellPtr(0, 0)); ww(bk, rec + 14, 0);
    ww(bk, rec + 16, cellPtr(0, 0)); ww(bk, rec + 18, 0);
  }
  ww(bk, A.AI1, 0o207); ww(bk, A.AI2, 0o207);       // RTS PC
}

// Монитор БК щёлкает пищалкой на каждое нажатие (ПЗУ 102052-102110), а стрелки жмут без конца - выходит писк.
// Щелчок остаётся, только беззвучный: первая запись в 177716 становится сравнением той же длины.
// Число 320 в команде не трогаем: звуки самого «Клада» берут его отсюда (MOV @#102064,@#177716).
const quietKeys = bk => ww(bk, 0o102062, 0o022737);   // MOV #320,@#177716 -> CMP #320,@#177716

// Клады, которые взять нельзя (на klad1 16 три клада над мостами: ряд 14 сквозной, к лестнице (14,14) подхода нет).
// В режиме «все клады» их убираем с карты, пока уровень ещё упакован, - на экране их нет, собирать нечего.
// Строку читает и Rust (bkcore::klad::unreachable) - одна строка JSON.
const UNREACHABLE = {"klad1": {"16": [[14, 11], [14, 12], [14, 13]]}};
// Поправки карт во всех режимах: «новые лабиринты» 4 - кирпичи (2,18) и (3,17) над лестницами перед выходом
// запирают его, ни с каким таймингом не пройти. Одна строка JSON, Rust читает её же.
const MAPFIX = {"klad1b": {"4": [[2, 18], [3, 17]]}};
// Уровни, заменённые целиком (игра -> уровень -> упакованная карта, 352 байта в hex): «новые лабиринты» 7 сломан
// в оригинале (лестница в воду, клад над водой - зал не дорисован), на его месте 7-й зал исходного «Клада».
// Записи уровней у сборок совпадают - меняется только карта. Одна строка JSON, Rust читает её же.
const LEVELS = {"klad1b": {"7": "bb200000000000b0b1000000000003bbbb000000000000a0b8000000000000bbbb787777777777b7bb777777777787bbbb4844444444444445444444444484bbbb7877777777777777777777777787bbbb4800000000000000000000000084bbbb48bbddbdbbddbdbbddbddbbbbd84bbbb48ebeeeeebeeeeebeeeeebbbbe84bbbb48ebbbebebbbebebbbebebbbbe84bbbb48ebbbebebbbbbebbbbbebbbbe84bbbb48ebbbebebeeeeebbbbbebbbbe84bbbb48ebeeeebbbbebebbbbbebbbbe84bbbb48ebeeeeebbbebebbbebebbbbe84bbbb48ebbbebebeeeeebeeeeebbbbe84bbbb48ebbbebbbeebebbeebeebbbbe84bbbb48bbbbbbbbbbbbbbbbbbbbbbbb84bbbb4844444444444446444444444484bbbb0808080808080808080808080808bbbb8080808080808080808080808080bbbb0808080808080808080808080808bbbb8080808080808080808080808080bbbbccccccccccccccccccccccccccccbb"}};
function putLevels(bk, id) {
  if (GAMES[id].set) return;
  for (const [n, hex] of Object.entries(LEVELS[GAMES[id].rom] || {}))
    for (let i = 0; i < 352; i++) bk.mem[A.MAPS + (n - 1) * 352 + i] = parseInt(hex.substr(2 * i, 2), 16);
}
// Клетки из таблицы (игра -> уровень -> [ряд, столбец]) - пустые в упакованной карте, пока уровень не развёрнут.
function clearCells(bk, id, table) {
  if (GAMES[id].set) return;
  for (const [n, cells] of Object.entries(table[GAMES[id].rom] || {})) for (const [r, c] of cells) {
    const i = r * 32 + c, at = A.MAPS + (n - 1) * 352 + (i >> 1);
    bk.mem[at] &= i & 1 ? 0x0f : 0xf0;
  }
}

// Пройти заставку и правила, чтобы игра началась сразу с нужного уровня; all - режим «все клады».
// maps: { уровень: строки карты как в LESSONS } - свои залы на месте уровней (installMap).
function start(roms, id, { level = 1, speed = 4, sleep = false, all = false, fix = true, maps = {} } = {}) {
  const bk = BK.boot(roms.monitor, roms[GAMES[id].rom]), sec = s => bk.run(BK.CPU_HZ * s);
  const press = (code) => { bk.key(code); bk.keyDown = true; sec(0.1); bk.keyDown = false; };
  sec(3); press(BK.KEY.enter); sec(1.5);
  if (id === 'school') installLessons(bk);
  if (GAMES[id].set) GAMES[id].set.forEach((lv, n) => installLevel(bk, n, lv));
  for (const [n, rows] of Object.entries(maps)) installMap(bk, n - 1, rows);
  if (id === 'school' || sleep) sleepEnemies(bk);
  if (fix) { putLevels(bk, id); clearCells(bk, id, MAPFIX); }
  if (all) clearCells(bk, id, UNREACHABLE);
  press(48 + speed); sec(1);
  if (id === 'school' || sleep || level !== 1) jump(bk, level, sec);
  return bk;
}
// «Прогон залов» из оригинала: клавиша СТОП переводит на следующий уровень.
function jump(bk, level) {
  ww(bk, A.REC, A.REC0 + (level - 2) * 20);
  const want = A.REC0 + (level - 1) * 20;
  bk.keyDown = true;
  for (let i = 0; i < 50 && w(bk, A.REC) !== want; i++) { bk.key(3); bk.run(BK.CPU_HZ / 10); }
  bk.keyDown = false;
}
const level = bk => (w(bk, A.REC) - A.REC0) / 20 + 1;
const lives = bk => w(bk, A.LIVES);
const setLives = (bk, n) => ww(bk, A.LIVES, n);
const hero = bk => { const c = w(bk, A.HERO) - A.MAP >> 1; return [c >> 5, c & 31]; };
// Биты проходимости в старшем байте клетки: 020000 - вверх, 010000 - вниз.
function canClimb(bk, code) {
  const bit = code === BK.KEY.up ? 0o20000 : code === BK.KEY.down ? 0o10000 : 0;
  const [row, col] = hero(bk), here = w(bk, cellPtr(row, col));
  if (!(here & bit)) return false;
  const next = row + (bit === 0o20000 ? -1 : 1);
  return (here & 255) === T.ladder || (next < 22 && (bk.mem[cellPtr(next, col)] === T.ladder));
}
function find(bk, type) {
  const out = [];
  for (let i = 0; i < 704; i++) if (bk.mem[A.MAP + i * 2] === type) out.push([i >> 5, i & 31]);
  return out;
}
const Klad = { A, T, GAMES, LESSONS, UNREACHABLE, MAPFIX, LEVELS, start, jump, level, lives, setLives, hero, find, canClimb, installMap, installLevel, packMap, unpackMap, addSet, readLevel, quietKeys };
if (typeof module !== 'undefined') module.exports = Klad; else root.Klad = Klad;
})(this);
