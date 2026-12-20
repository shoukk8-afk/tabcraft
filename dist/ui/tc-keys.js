/* TabCraft — editing keys and auto-advance fixes.
 *
 * Adds on top of the app (dist/app.bundle.min.js), without changing it:
 *   - Measure shortcuts: I = add a measure after the current one, Shift+I = before,
 *     D = duplicate the current measure, A = turn 自動送り on/off.
 *   - 自動送り is remembered across reloads and new scores.
 *   - With 自動送り on, entering a note on the last beat of the score adds a new measure
 *     and moves into it, instead of staying on the same beat (the next note would overwrite it).
 *   - Fret 1 or 2 waits briefly for a second digit (for 10–24). Any other key or a click
 *     during that wait now finishes the wait first, so the cursor no longer jumps a beat
 *     on its own a moment later.
 *   - Off-screen score pages skip rendering, so adding measures and entering notes stay quick
 *     in long scores. Each page keeps its real height while skipped, so deleting, duplicating or
 *     pasting measures no longer makes the score jump.
 * Every action goes through the app's own buttons and keys, so undo and saving work as before.
 */
(function () {
  'use strict';
  var AUTO_KEY = 'tabcraft_auto_adv_v1';
  function $(id) { return document.getElementById(id); }
  function ns() { return window.TabCraftSync && window.TabCraftSync.ns; }
  function st() { var n = ns(); return n && n.state; }

  // ── Long scores: let the browser skip pages that are off screen ──
  var css = document.createElement('style');
  css.id = 'tc-keys-style';
  css.textContent =
    '#score-pages > .score-page{content-visibility:auto;contain-intrinsic-size:auto 1400px}' +
    '@media print{#score-pages > .score-page{content-visibility:visible}}';
  (document.head || document.documentElement).appendChild(css);

  // The app rebuilds every page after each edit (deleting, duplicating, pasting...). A new page
  // that is off screen has never been drawn, so it took the 1400px placeholder height while a real
  // page is taller (about 1520px). Every page above the screen then shrank and the score jumped up.
  // Give each page its real height (page width × the SVG's height/width) as its placeholder.
  function sizePages() {
    var host = $('score-pages');
    if (!host) return;
    var pages = host.children;
    for (var i = 0; i < pages.length; i++) {
      var pg = pages[i];
      if (!pg.classList || !pg.classList.contains('score-page')) continue;
      var svg = pg.querySelector('svg');
      var vb = svg && svg.viewBox && svg.viewBox.baseVal;
      var w = pg.getBoundingClientRect().width;
      if (!vb || !vb.width || !vb.height || !w) continue;
      var size = 'auto ' + w.toFixed(2) + 'px ' + (w * vb.height / vb.width).toFixed(2) + 'px';
      if (pg.style.containIntrinsicSize !== size) pg.style.containIntrinsicSize = size;
    }
  }
  function watchPages() {
    var host = $('score-pages');
    if (!host || host.__tcSized) return;
    host.__tcSized = true;
    // Runs right after the app replaces the pages, before the browser draws them.
    new MutationObserver(sizePages).observe(host, { childList: true });
    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(sizePages, 100);
    });
    sizePages();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchPages);
  else watchPages();

  function editingAllowed(e) {
    var t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return false;
    var open = function (id) { var b = $(id); return b && !b.classList.contains('hidden') && !b.hidden; };
    if (open('modal-backdrop') || open('library-backdrop') || open('practice-backdrop')) return false;
    var r = st();
    if (!r || !r.score || (r.view && r.view.viewOnly)) return false;
    return true;
  }
  function press(id) { var b = $(id); if (b && !b.disabled) { b.click(); return true; } return false; }
  function arrowRight() {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true }));
  }

  // ── 自動送り: remember the setting ──
  function saveAuto() { var r = st(); if (r) try { localStorage.setItem(AUTO_KEY, r.autoAdv ? '1' : '0'); } catch (e) {} }
  function restoreAuto() {
    var r = st(), want;
    try { want = localStorage.getItem(AUTO_KEY); } catch (e) {}
    if (!r || want == null) return;
    if (!!r.autoAdv !== (want === '1')) {
      r.autoAdv = want === '1';
      var b = $('btn-auto-adv');
      if (b) b.classList.toggle('active', r.autoAdv);
    }
  }

  // ── Pending second digit (after 1 or 2): finish it before anything else happens ──
  function flushDigit() {
    var r = st();
    if (!r || !r.digitTimer) return;
    clearTimeout(r.digitTimer);
    r.digitTimer = null;
    r.digitBuf = '';
    if (!r.autoAdv) return;
    var mi = r.cur.mi, tick = r.cur.tick;
    arrowRight();
    try { if (r.cur.mi === mi && r.cur.tick === tick && atScoreEnd(r)) press('bar-add-after'); } catch (e) {}
  }

  // ── Last beat of the score: add a measure so the next note has somewhere to go ──
  function atScoreEnd(r) {
    var n = ns();
    var ms = r.score.measures, mi = r.cur.mi;
    if (mi !== ms.length - 1) return false;
    var m = ms[mi], starts = n.starts(m), last = m.beats.length - 1;
    if (last < 0 || r.cur.tick !== starts[last]) return false;
    var b = m.beats[last];
    if (!b || b.rest) return false;
    return starts[last] + n._$1(b) >= n.cap(m);
  }
  var endCheck = null;
  function scheduleEndCheck(key) {
    var r = st();
    if (!r || !r.autoAdv) return;
    var before = { mi: r.cur.mi, tick: r.cur.tick };
    // 1 and 2 wait for a possible second digit before moving on.
    var wait = key === '1' || key === '2' ? 470 : 0;
    clearTimeout(endCheck);
    endCheck = setTimeout(function () {
      var r2 = st();
      if (!r2 || !r2.autoAdv || r2.digitTimer) return;
      if (r2.cur.mi !== before.mi || r2.cur.tick !== before.tick) return; // it moved: nothing to do
      try { if (atScoreEnd(r2)) press('bar-add-after'); } catch (e) {}
    }, wait);
  }

  // ── Keys ──
  window.addEventListener('keydown', function (e) {
    if (e.isComposing || e.defaultPrevented) return;
    if (!editingAllowed(e)) return;
    var r = st();
    var k = e.key;
    var isDigit = k >= '0' && k <= '9' && k.length === 1 && !e.altKey && !e.ctrlKey && !e.metaKey;
    if (r && r.digitTimer && !isDigit && ['Shift', 'Control', 'Alt', 'Meta'].indexOf(k) < 0) flushDigit();
    if (isDigit) {
      // A second digit after 1/2 that cannot make a fret (e.g. 1 then 9 → 19 is fine, 2 then 9 → 29 is not)
      // is handled by the app; we only watch for the end of the score.
      scheduleEndCheck(r && r.digitTimer ? '' : k);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var lower = k.length === 1 ? k.toLowerCase() : k;
    if (lower === 'i') {
      e.preventDefault();
      e.stopImmediatePropagation();
      press(e.shiftKey ? 'bar-add-before' : 'bar-add-after');
    } else if (lower === 'd' && !e.shiftKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      press('bar-dup');
    } else if (lower === 'a' && !e.shiftKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      press('btn-auto-adv');
    }
  }, true);

  // A click on the score while a digit is pending also finishes it first.
  window.addEventListener('pointerdown', function (e) {
    var r = st();
    if (r && r.digitTimer && e.target && e.target.closest && e.target.closest('#score-pages')) flushDigit();
  }, true);

  // ── Wire up once the app is ready ──
  function addKbd(id, text) {
    var b = $(id);
    if (!b || b.querySelector('kbd')) return;
    var kb = document.createElement('kbd');
    kb.textContent = text;
    b.appendChild(document.createTextNode(' '));
    b.appendChild(kb);
    if (b.title && b.title.indexOf('(' + text + ')') < 0) b.title += ' (' + text + ')';
  }
  function start() {
    var tries = 0;
    (function wait() {
      if (!st() || !st().score) { if (++tries < 60) setTimeout(wait, 100); return; }
      restoreAuto();
      var b = $('btn-auto-adv');
      if (b) b.addEventListener('click', function () { setTimeout(saveAuto, 0); });
      addKbd('bar-add-after', 'I');
      addKbd('bar-add-before', 'Shift+I');
      addKbd('bar-dup', 'D');
      addKbd('btn-auto-adv', 'A');
    })();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
