// SPDX-License-Identifier: AGPL-3.0-or-later
// Экранные кнопки для планшета. Они нажимают те же клавиши, что и клавиатура, поэтому игры о них не знают.
(function (root) {
'use strict';
const on = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
const keyOf = c => c.startsWith('Key') ? c.slice(3).toLowerCase() : c.startsWith('Digit') ? c.slice(5) : c === 'Space' ? ' ' : c;
const send = (type, code) => dispatchEvent(new KeyboardEvent(type, { code, key: keyOf(code), bubbles: true, cancelable: true }));
const CSS = `
html.touch * { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; }
html.touch, html.touch body { touch-action: manipulation; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; overscroll-behavior: none; }
#touch { position: fixed; inset: 0; pointer-events: none; z-index: 20; font-family: system-ui, sans-serif; }
#touch[hidden] { display: none; }
html.touch #where { visibility: hidden; }
#touch .pad, #touch .side { position: absolute; bottom: calc(84px + env(safe-area-inset-bottom)); pointer-events: auto; touch-action: none; }
#touch .pad { left: calc(18px + env(safe-area-inset-left)); width: 196px; height: 196px; border-radius: 50%; background: radial-gradient(circle, rgba(255,255,255,.10) 0 30%, rgba(255,255,255,.05) 31% 100%); border: 3px solid rgba(255,255,255,.28); }
#touch .pad i { position: absolute; width: 0; height: 0; border: 20px solid transparent; opacity: .75; }
#touch .pad i.u { left: 78px; top: 10px; border-bottom: 28px solid #fff; border-top: 0; }
#touch .pad i.d { left: 78px; bottom: 10px; border-top: 28px solid #fff; border-bottom: 0; }
#touch .pad i.l { top: 78px; left: 10px; border-right: 28px solid #fff; border-left: 0; }
#touch .pad i.r { top: 78px; right: 10px; border-left: 28px solid #fff; border-right: 0; }
#touch .pad i.lit { opacity: 1; filter: drop-shadow(0 0 8px #ffd830); }
#touch .side { right: calc(18px + env(safe-area-inset-right)); display: flex; flex-direction: column; align-items: flex-end; gap: 14px; }
#touch .row { display: flex; gap: 14px; align-items: flex-end; }
#touch button { pointer-events: auto; touch-action: none; border-radius: 50%; width: 96px; height: 96px; border: 3px solid rgba(255,255,255,.4); background: rgba(255,255,255,.12); color: #fff; font: 700 17px/1.1 system-ui, sans-serif; padding: 0; text-shadow: 0 1px 3px #000; }
#touch button.big { width: 118px; height: 118px; font-size: 19px; background: rgba(0,224,0,.3); border-color: rgba(120,255,120,.7); }
#touch button.key { width: auto; min-width: 54px; height: 46px; border-radius: 10px; padding: 0 12px; font-size: 16px; }
#touch button.on { background: rgba(255,216,48,.55); border-color: #ffd830; }
@media (orientation: landscape) {
  html.touch #app { padding: 0 236px; }
  html.touch #stage { width: min(100vw - 472px, (100dvh - 64px) * var(--ar)) !important; }
}
@media (orientation: portrait) {
  html.touch #app { padding-bottom: calc(250px + env(safe-area-inset-bottom)); }
  html.touch #stage { width: min(100vw, (100dvh - 314px) * var(--ar)) !important; }
  #touch .pad, #touch .side { bottom: calc(24px + env(safe-area-inset-bottom)); }
}`;
let box, pad, side, layouts = {}, current = null;
const DIRS = { u: 'ArrowUp', d: 'ArrowDown', l: 'ArrowLeft', r: 'ArrowRight' };
function makePad(ways) {
  pad.innerHTML = '<i class="u"></i><i class="d"></i><i class="l"></i><i class="r"></i>';
  let held = new Set(), id = null;
  const set = next => {
    for (const k of held) if (!next.has(k)) send('keyup', DIRS[k]);
    for (const k of next) if (!held.has(k)) send('keydown', DIRS[k]);
    held = next; pad.querySelectorAll('i').forEach(i => i.classList.toggle('lit', held.has(i.className.replace(' lit', ''))));
  };
  const at = e => {
    const b = pad.getBoundingClientRect(), x = e.clientX - b.left - b.width / 2, y = e.clientY - b.top - b.height / 2;
    if (Math.hypot(x, y) < b.width * 0.13) return new Set();
    const a = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360, n = new Set();
    if (ways === 8) { const s = Math.round(a / 45) % 8; [['r'], ['r', 'd'], ['d'], ['d', 'l'], ['l'], ['l', 'u'], ['u'], ['u', 'r']][s].forEach(k => n.add(k)); }
    else n.add(['r', 'd', 'l', 'u'][Math.round(a / 90) % 4]);
    return n;
  };
  pad.onpointerdown = e => { e.preventDefault(); id = e.pointerId; pad.setPointerCapture(id); set(at(e)); };
  pad.onpointermove = e => { if (e.pointerId === id) set(at(e)); };
  pad.onpointerup = pad.onpointercancel = e => { if (e.pointerId === id) { id = null; set(new Set()); } };
  return () => set(new Set());
}
function makeButton(b) {
  const el = document.createElement('button'); el.type = 'button'; el.textContent = root.I18n?.lang === 'en' && b.en || b.label; el.className = b.cls || '';
  let id = null;
  el.onpointerdown = e => { e.preventDefault(); id = e.pointerId; el.setPointerCapture(id); el.classList.add('on'); send('keydown', b.code); };
  el.onpointerup = el.onpointercancel = e => { if (e.pointerId === id) { id = null; el.classList.remove('on'); send('keyup', b.code); } };
  el.oncontextmenu = e => e.preventDefault();
  return el;
}
let release = () => {};
// layouts: { имя: { pad: 4 | 8, buttons: [[{label, en, code, cls}]], keys: [{label, en, code}] } }; en - надпись по-английски
function setup(opts) {
  layouts = opts.layouts; if (!on) return;
  document.documentElement.classList.add('touch'); document.documentElement.style.setProperty('--ar', opts.ar || 4 / 3);
  const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
  box = document.createElement('div'); box.id = 'touch'; box.hidden = true;
  box.innerHTML = '<div class="pad"></div><div class="side"></div>'; document.body.append(box);
  pad = box.querySelector('.pad'); side = box.querySelector('.side');
  // Safari на iPad увеличивает страницу от двух пальцев и двойного касания, не глядя на touch-action:
  // на кнопках отменяем касания целиком (события pointer при этом приходят), в остальных местах - второй тап подряд.
  const stop = e => e.cancelable && e.preventDefault(), opt = { passive: false };
  for (const ev of ['touchstart', 'touchmove', 'touchend']) box.addEventListener(ev, stop, opt);
  document.addEventListener('touchstart', e => { if (e.touches.length > 1) stop(e); }, opt);
  document.addEventListener('touchmove', e => { if (e.touches.length > 1 || e.scale !== undefined && e.scale !== 1) stop(e); }, opt);
  let lastEnd = 0;
  document.addEventListener('touchend', e => {
    const now = Date.now();
    if (now - lastEnd < 400 && !box.contains(e.target)) { stop(e); const b = e.target.closest && e.target.closest('button, a'); if (b) b.click(); }
    lastEnd = now;
  }, opt);
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, stop, opt);
  document.addEventListener('dblclick', stop, opt);
}
function use(name) {
  if (!on || name === current) return; current = name; release();
  const L = layouts[name]; box.hidden = !L; if (!L) return;
  release = makePad(L.pad || 4); side.innerHTML = '';
  if (L.keys) { const r = document.createElement('div'); r.className = 'row'; L.keys.forEach(k => r.append(makeButton({ ...k, cls: 'key' }))); side.append(r); }
  for (const rowDef of L.buttons || []) { const r = document.createElement('div'); r.className = 'row'; rowDef.forEach(b => r.append(makeButton(b))); side.append(r); }
}
// язык сменился - пересобрать кнопки с новыми надписями
function refresh() { if (!on || current === undefined) return; const c = current; current = undefined; use(c); }
root.Touch = { on, setup, use, refresh };
})(this);
