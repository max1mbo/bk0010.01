// SPDX-License-Identifier: AGPL-3.0-or-later
// Язык страниц: русский или английский. Перевод стоит рядом с текстом:
//   в коде      L('Играть', 'Play')
//   в разметке  <button data-en="Play">Играть</button>, подсказки - data-en-title, aria-label - data-en-aria
// Выбор общий для всех игр (localStorage 'lang'); ссылка с ?lang=en открывается сразу по-английски,
// без выбора язык берётся из браузера. Переключатель EN | RU встаёт в #bar или в правый верхний угол
// и ставит ?lang= в адрес.
(function (root) {
  'use strict';
  let lang = 'ru';
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q === 'en' || q === 'ru') localStorage.setItem('lang', q);
    lang = localStorage.getItem('lang') || ((navigator.languages || [navigator.language || '']).some(l => /^(ru|uk|be|kk)\b/i.test(l)) ? 'ru' : 'en');
  } catch { /* без localStorage - по-русски */ }
  const hooks = [];
  const L = (ru, en) => lang === 'en' && en !== undefined ? en : ru;

  function apply(where = document) {
    document.documentElement.lang = lang;
    for (const el of where.querySelectorAll('[data-en]')) { if (el.dataset.ru === undefined) el.dataset.ru = el.innerHTML; el.innerHTML = L(el.dataset.ru, el.dataset.en); }
    for (const el of where.querySelectorAll('[data-en-title]')) { if (el.dataset.ruTitle === undefined) el.dataset.ruTitle = el.title; el.title = L(el.dataset.ruTitle, el.dataset.enTitle); }
    for (const el of where.querySelectorAll('[data-en-aria]')) { if (el.dataset.ruAria === undefined) el.dataset.ruAria = el.getAttribute('aria-label'); el.setAttribute('aria-label', L(el.dataset.ruAria, el.dataset.enAria)); }
    for (const b of document.querySelectorAll('.lang button')) b.setAttribute('aria-pressed', b.dataset.lang === lang);
  }
  function set(l) {
    if (l === lang) return; lang = l;
    try { localStorage.setItem('lang', l); } catch { /* пусть хоть до перезагрузки */ }
    // адрес - вслед за языком: ссылку можно сразу копировать, перезагрузка не вернёт прежний язык
    try { const u = new URL(location.href); u.searchParams.set('lang', l); history.replaceState(history.state, '', u); } catch { /* file:// и т. п. */ }
    apply(); root.Touch?.refresh?.(); for (const f of hooks) f(lang);
  }
  function switcher() {
    const box = document.createElement('span'); box.className = 'lang'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Language / Язык');
    for (const l of ['en', 'ru']) {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.lang = l; b.textContent = l.toUpperCase();
      b.onclick = e => { set(l); e.currentTarget.blur(); }; box.append(b);
    }
    const st = document.createElement('style');
    st.textContent = '.lang { display: inline-flex; flex: none; } .lang button { padding-left: 9px; padding-right: 9px; }'
      + ' .lang button:first-child { border-radius: 6px 0 0 6px; } .lang button:last-child { border-radius: 0 6px 6px 0; margin-left: -2px; }'
      + ' .lang.corner { position: fixed; top: 12px; right: 14px; z-index: 5; }'
      + ' .lang.corner button { font: 15px "PT Mono", Menlo, Consolas, monospace; color: #e8f0e0; background: rgba(4,18,24,.7); border: 2px solid rgba(140,240,210,.35); padding: 5px 10px; cursor: pointer; }'
      + ' .lang.corner button[aria-pressed=true] { background: #8df0c0; border-color: #8df0c0; color: #001810; }';
    document.head.append(st);
    const bar = document.getElementById('bar');
    if (bar) bar.append(box); else { box.classList.add('corner'); document.body.append(box); }
  }
  root.I18n = { get lang() { return lang; }, L, apply, set, onchange: f => hooks.push(f) };
  root.L = L;
  if (typeof document !== 'undefined') {
    const go = () => { switcher(); apply(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
  }
})(typeof window !== 'undefined' ? window : globalThis);
