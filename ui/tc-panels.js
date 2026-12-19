/*!
 * TabCraft — panels, drawers and dialogs (v3 UI)
 *
 * Gives the things that open on demand a clearer shape:
 *  - left tool panels (選択 / 小節 / 奏法): buttons sorted into labelled groups, a one-line
 *    explanation under each panel title;
 *  - 「ファイル・出力」「表示・設定」: dropdown panels under their buttons with labelled sections
 *    instead of a long strip of unlabelled controls;
 *  - the app's dialog box: a ✕ button, scrolling body with the buttons always visible;
 *  - 集中練習リスト: a proper list (no meaningless 適用 / キャンセル) where 🗑 asks once more.
 * Only existing elements are moved or relabelled: their ids and click handlers stay the same,
 * so every feature keeps working. Anything not listed in a group is kept in 「その他」.
 */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // ───────────────────────── styles ─────────────────────────
  var css = [
    /* tool panels */
    'html.tc-ui .tool-panel .tcp-desc{margin:-2px 0 12px;font-size:12px;line-height:1.6;color:var(--tc-text-2,#9aa6ba)}',
    'html.tc-ui .tool-panel .tcp-groups{display:flex;flex-direction:column;gap:12px}',
    'html.tc-ui .tool-panel .tcp-group{padding:10px 10px 11px;border:1px solid var(--tc-line,#2a3245);border-radius:12px;background:var(--tc-surface-2,#1d2331)}',
    'html.tc-ui .tool-panel .tcp-gt{display:flex;align-items:center;gap:6px;margin:0 2px 8px;font-size:11.5px;font-weight:800;letter-spacing:.04em;color:var(--tc-text-2,#9aa6ba)}',
    'html.tc-ui .tool-panel .tcp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:6px}',
    'html.tc-ui .tool-panel .tcp-grid > .btn{display:flex;align-items:center;justify-content:space-between;gap:6px;min-height:34px;margin:0;padding:0 10px;text-align:left;white-space:nowrap;overflow:hidden}',
    'html.tc-ui .tool-panel .tcp-grid > .btn kbd{margin-left:auto;flex:none}',
    'html.tc-ui .tool-panel .tcp-grid > .btn.danger{color:var(--tc-danger,#f87171)}',
    'html.tc-ui .tool-panel .tcp-grid.wide{grid-template-columns:1fr}',
    'html.tc-ui .tool-panel .tcp-grid.wide > .btn{justify-content:flex-start}',
    /* drawers as dropdown panels */
    'html.tc-ui .chrome-drawer.tcp-dd{left:auto;right:auto;width:min(440px,calc(100vw - 16px));max-height:calc(100vh - var(--tc-header-h,52px) - 24px);overflow:auto;display:flex;flex-direction:column;gap:12px;padding:14px}',
    'html.tc-ui .chrome-drawer.tcp-dd[hidden]{display:none}',
    'html.tc-ui .chrome-drawer.tcp-dd .tcp-dd-head{display:flex;align-items:center;gap:10px}',
    'html.tc-ui .chrome-drawer.tcp-dd .tcp-dd-head h3{margin:0;font-size:15px;font-weight:800;flex:1}',
    'html.tc-ui .chrome-drawer.tcp-dd .drawer-close{position:static;margin:0}',
    'html.tc-ui .chrome-drawer.tcp-dd .tcp-sec{display:flex;flex-direction:column;gap:8px;padding:11px 12px 12px;border:1px solid var(--tc-line,#2a3245);border-radius:12px;background:var(--tc-surface-2,#1d2331)}',
    'html.tc-ui .chrome-drawer.tcp-dd .tcp-sec-t{font-size:11.5px;font-weight:800;letter-spacing:.04em;color:var(--tc-text-2,#9aa6ba)}',
    'html.tc-ui .chrome-drawer.tcp-dd .tcp-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}',
    'html.tc-ui .chrome-drawer.tcp-dd .tcp-row > .btn{width:100%;justify-content:flex-start;margin:0}',
    'html.tc-ui .chrome-drawer.tcp-dd .tcp-field{display:grid;grid-template-columns:104px minmax(0,1fr);align-items:center;gap:8px;font-size:12.5px;color:var(--tc-text-2,#9aa6ba);font-weight:700}',
    'html.tc-ui .chrome-drawer.tcp-dd .tcp-field select{width:100%;margin:0}',
    'html.tc-ui .chrome-drawer.tcp-dd .tcp-zoom{display:flex;align-items:center;gap:6px}',
    'html.tc-ui .chrome-drawer.tcp-dd .tcp-zoom .btn{width:40px;justify-content:center;margin:0}',
    'html.tc-ui .chrome-drawer.tcp-dd .tcp-zoom .tcp-zv{min-width:58px;text-align:center;font-weight:800;font-family:var(--tc-mono,ui-monospace,monospace);color:var(--tc-text,#e6eaf2)}',
    'html.tc-ui .chrome-drawer.tcp-dd .tcp-hint{font-size:11.5px;line-height:1.55;color:var(--tc-text-3,#6b778c)}',
    'html.tc-ui .chrome-drawer.tcp-dd .top-group{display:none}',
    '@media (max-width:560px){html.tc-ui #modal-backdrop.tcp-prac #modal-body > div:first-child{flex-direction:column !important;align-items:stretch !important}html.tc-ui .chrome-drawer.tcp-dd{left:8px !important;right:8px !important;width:auto}html.tc-ui .chrome-drawer.tcp-dd .tcp-row{grid-template-columns:1fr}}',
    /* dialog box */
    'html.tc-ui #modal-backdrop .modal-card{position:relative;display:flex;flex-direction:column;max-height:calc(100vh - 32px);width:min(600px,calc(100vw - 24px))}',
    'html.tc-ui #modal-backdrop #modal-title{padding-right:40px}',
    'html.tc-ui #modal-backdrop #modal-body{overflow:auto;min-height:0;flex:1 1 auto;padding-right:2px}',
    'html.tc-ui #modal-backdrop .modal-actions{flex:none}',
    '#modal-backdrop .tcp-x{position:absolute;top:12px;right:12px;width:30px;height:30px;padding:0;display:inline-flex;align-items:center;justify-content:center;border-radius:8px}',
    'html.tc-ui #modal-backdrop.tcp-wide .modal-card{width:min(760px,calc(100vw - 24px))}',
    /* practice list */
    'html.tc-ui #modal-backdrop.tcp-prac .prac-list-grid{display:flex;flex-direction:column;gap:8px}',
    'html.tc-ui #modal-backdrop.tcp-prac .prac-list-item{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:11px 12px;border:1px solid var(--tc-line,#2a3245);border-radius:12px;background:var(--tc-surface-2,#1d2331)}',
    'html.tc-ui #modal-backdrop.tcp-prac .prac-list-item > div:first-child{flex:1 1 220px;min-width:0}',
    'html.tc-ui #modal-backdrop.tcp-prac .prac-list-item > div:first-child > div{flex-wrap:wrap}',
    'html.tc-ui #modal-backdrop.tcp-prac .prac-list-item strong{color:var(--tc-text,#e6eaf2) !important;font-size:14px !important}',
    'html.tc-ui #modal-backdrop.tcp-prac .prac-list-item > div:last-child{flex-wrap:wrap}',
    'html.tc-ui #modal-backdrop.tcp-prac .btn.tcp-armed{background:var(--tc-danger,#ef4444) !important;border-color:var(--tc-danger,#ef4444) !important;color:#fff !important}',
    'html.tc-ui #modal-backdrop.tcp-prac #prac-list-container > div:not(.prac-list-grid){background:var(--tc-sunken,#121826) !important;border-color:var(--tc-line,#2a3245) !important;border-radius:12px !important;line-height:1.8}',
    '#modal-backdrop.tcp-prac #modal-cancel{display:none}',
  ].join('\n');
  var style = el('style');
  style.id = 'tc-panels-style';
  style.textContent = css;
  document.head.appendChild(style);

  // ───────────────────────── helpers ─────────────────────────
  // Move the listed elements (by id) into labelled groups; anything else that was there is kept in 「その他」.
  function regroup(container, groups, makeGroup) {
    var moved = {};
    var out = [];
    groups.forEach(function (g) {
      var items = g.ids.map(function (id) { return $(id); }).filter(Boolean);
      if (!items.length) return;
      items.forEach(function (x) { moved[x.id] = true; });
      out.push({ title: g.title, items: items, wide: g.wide });
    });
    var rest = [];
    container.querySelectorAll('button, select, label, input').forEach(function (x) {
      if (x.id && moved[x.id]) return;
      if (x.closest('.tcp-groups')) return;
      if (x.tagName === 'INPUT' && (x.type === 'file' || x.closest('label'))) return;
      if (x.closest('button,label') && x.closest('button,label') !== x) return;
      if (x.classList.contains('drawer-close')) return;
      rest.push(x);
    });
    if (rest.length) out.push({ title: 'その他', items: rest });
    return out.map(makeGroup);
  }

  // ───────────────────────── left tool panels ─────────────────────────
  var PANEL_GROUPS = {
    'tool-category-0': [
      { title: '範囲', ids: ['bar-sel-measure', 'btn-range-pitch'] },
      { title: '🎯 集中練習', ids: ['btn-practice-add', 'btn-practice-list'] },
      { title: 'コピー・貼り付け', ids: ['bar-copy', 'bar-cut', 'bar-paste'] },
      { title: '削除', ids: ['btn-del-note', 'btn-del-beat'] },
    ],
    'tool-category-1': [
      { title: '小節の追加・編集', ids: ['bar-add-before', 'bar-add-after', 'bar-dup', 'bar-clear', 'bar-del'] },
      { title: '拍子・繰り返し・記号', ids: ['btn-timesig', 'bar-rep-start', 'bar-rep-end', 'btn-section', 'bar-reset-width'] },
    ],
    'tool-category-3': [
      { title: '左手 — レガート・スライド', ids: ['tech-hp', 'tech-slide-legato', 'tech-slide-shift', 'tech-slide-in', 'tech-slide-out', 'tech-tap'] },
      { title: '左手 — ベンド・ビブラート', ids: ['tech-bend', 'tech-vib', 'tech-wvib'] },
      { title: '右手 — ミュート・ハーモニクス', ids: ['tech-pm', 'tech-lr', 'tech-dead', 'tech-ghost', 'tech-harm-n', 'tech-harm-a'] },
      { title: 'ピッキング・アルペジオ', ids: ['tech-stroke-down', 'tech-stroke-up', 'tech-arp-up', 'tech-arp-down'] },
      { title: 'アクセント・音の長さ', ids: ['tech-accent', 'tech-haccent', 'tech-stacc', 'tech-trem'] },
    ],
  };
  var PANEL_DESC = {
    '選択': '範囲を選んで、まとめてコピー・削除・ピッチシフトしたり、練習したい箇所として保管します。',
    '小節': '小節の追加・複製・削除と、拍子・繰り返し記号・セクション名の設定です。',
    'セクション': '小節に Intro・サビ などの見出しを付けると、上のチップや検索ですぐ移動できます。',
    '奏法': '選んでいる音に奏法を付けます。もう一度押すと外れます。右のキーはショートカットです。',
    '和音': 'コードをワンクリックで入力します。「連続入力」にすると次の拍へ自動で進みます。',
  };
  function setupToolPanels() {
    Object.keys(PANEL_GROUPS).forEach(function (cid) {
      var cat = $(cid);
      if (!cat || cat.querySelector('.tcp-groups')) return;
      var wrap = el('div', 'tcp-groups');
      regroup(cat, PANEL_GROUPS[cid], function (g) {
        var box = el('div', 'tcp-group');
        box.appendChild(el('div', 'tcp-gt', g.title));
        var grid = el('div', 'tcp-grid' + (g.wide ? ' wide' : ''));
        g.items.forEach(function (x) { grid.appendChild(x); });
        box.appendChild(grid);
        return box;
      }).forEach(function (b) { wrap.appendChild(b); });
      // The old sections are empty now (only titles and separators were left).
      cat.querySelectorAll('.pal-section').forEach(function (s) { if (!s.querySelector('button,select,input')) s.remove(); });
      cat.insertBefore(wrap, cat.firstChild);
    });
    // One-line explanation under the panel title.
    var head = document.querySelector('#editor-tools .tool-panel-heading');
    if (!head) return;
    var desc = el('p', 'tcp-desc');
    head.insertAdjacentElement('afterend', desc);
    var strong = head.querySelector('strong');
    var paint = function () {
      var t = strong ? strong.textContent : '';
      var key = Object.keys(PANEL_DESC).find(function (k) { return t.indexOf(k) === 0; });
      desc.textContent = key ? PANEL_DESC[key] : '';
      desc.hidden = !key;
    };
    if (strong) new MutationObserver(paint).observe(strong, { childList: true, characterData: true, subtree: true });
    paint();
  }

  // ───────────────────────── 「ファイル・出力」「表示・設定」 ─────────────────────────
  function field(label, control) {
    var f = el('label', 'tcp-field');
    f.appendChild(el('span', null, label));
    f.appendChild(control);
    return f;
  }
  function section(title, nodes) {
    var s = el('div', 'tcp-sec');
    s.appendChild(el('div', 'tcp-sec-t', title));
    nodes.forEach(function (n) { if (n) s.appendChild(n); });
    return s;
  }
  function row(ids) {
    var r = el('div', 'tcp-row');
    ids.forEach(function (id) { var b = typeof id === 'string' ? $(id) : id; if (b) r.appendChild(b); });
    return r.children.length ? r : null;
  }
  function setupFileDrawer(d) {
    var sample = $('select-sample');
    var online = $('btn-online-sync');
    if (online) { online.textContent = '🔗 リンク・QRで共有'; online.title = 'いま開いている楽譜をリンクや QR コードでスマホや別の PC に渡します'; }
    var printB = $('btn-print');
    if (printB && printB.textContent.trim() === '印刷・PDF') printB.textContent = '🖨 印刷・PDF';
    var meta = $('btn-score-meta');
    if (meta && meta.textContent.trim() === '曲情報・調号') meta.textContent = 'ℹ 曲情報・調号';
    var openB = $('btn-open');
    if (openB && openB.textContent.trim() === '開く') openB.textContent = '📂 ファイルを開く';
    var parts = [
      section('📄 新しく作る・開く', [
        row(['btn-new', 'btn-open']),
        sample ? field('サンプル曲', sample) : null,
        el('div', 'tcp-hint', '「開く」で、書き出した HTML・SVG・JSON の楽譜を読み込んで再編集できます。'),
      ]),
      section('🎼 この楽譜', [row(['btn-score-meta', 'btn-print'])]),
      section('📤 書き出し・共有', [
        row(['btn-export-visual', 'btn-online-sync']),
        el('div', 'tcp-hint', '保存した楽譜の一覧は「📚 楽譜ライブラリ」、ほかの端末とつなぐのは「☁ 同期」です。'),
      ]),
    ];
    finishDrawer(d, '📁 ファイル・出力', parts);
  }
  function setupDisplayDrawer(d) {
    var tuning = $('select-tuning'), capo = $('select-capo'), view = $('select-view');
    var zoom = el('div', 'tcp-zoom');
    var zo = $('btn-zoom-out'), zi = $('btn-zoom-in');
    var zv = el('span', 'tcp-zv', '100%');
    if (zo) { zo.title = zo.title || '縮小'; zoom.appendChild(zo); }
    zoom.appendChild(zv);
    if (zi) { zi.title = zi.title || '拡大'; zoom.appendChild(zi); }
    var paintZoom = function () {
      var st = window.TabCraftSync && window.TabCraftSync.ns && window.TabCraftSync.ns.state;
      var z = st && st.view && st.view.zoom;
      zv.textContent = z ? Math.round(z * 100) + '%' : '—';
    };
    [zo, zi].forEach(function (b) { if (b) b.addEventListener('click', function () { setTimeout(paintZoom, 30); }); });
    d.addEventListener('tcp-open', paintZoom);
    var fb = $('btn-fretboard');
    if (fb && fb.textContent.trim() === '指板') fb.textContent = '🎸 指板を表示';
    var help = $('btn-help');
    var parts = [
      section('🎸 ギター', [tuning ? field('チューニング', tuning) : null, capo ? field('カポ', capo) : null]),
      section('🎼 楽譜の表示', [
        view ? field('表示する譜表', view) : null,
        row(['btn-toggle-std', 'btn-view-mode', fb]),
        zoom.children.length ? field('大きさ', zoom) : null,
      ]),
      section('❔ その他', [row([help, 'btn-install-app'])]),
    ];
    finishDrawer(d, '⚙ 表示・設定', parts);
  }
  function finishDrawer(d, title, parts) {
    if (d.classList.contains('tcp-dd')) return;
    var head = el('div', 'tcp-dd-head');
    head.appendChild(el('h3', null, title));
    var close = d.querySelector('.drawer-close');
    if (close) head.appendChild(close);
    var keepers = el('div', 'tcp-dd-body');
    keepers.style.display = 'contents';
    parts.forEach(function (p) { if (p && p.querySelector('button,select,input')) keepers.appendChild(p); });
    // Anything still left in the old strip goes to その他 so no control disappears.
    var left = [];
    d.querySelectorAll('.top-group > *').forEach(function (x) {
      if (x.tagName === 'INPUT' && x.type === 'file') return;
      left.push(x);
    });
    if (left.length) keepers.appendChild(section('その他', [row(left)]));
    d.insertBefore(keepers, d.firstChild);
    d.insertBefore(head, d.firstChild);
    d.classList.add('tcp-dd');
    // Place the panel under its button whenever it opens.
    var toggle = document.querySelector('.chrome-toggle[aria-controls="' + d.id + '"]');
    var place = function () {
      if (d.hidden || !toggle) return;
      var r = toggle.getBoundingClientRect();
      var w = d.offsetWidth || 440;
      var left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
      if (r.right > window.innerWidth / 2) left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
      d.style.left = left + 'px';
      d.style.right = 'auto';
      d.dispatchEvent(new Event('tcp-open'));
    };
    new MutationObserver(place).observe(d, { attributes: true, attributeFilter: ['hidden'] });
    window.addEventListener('resize', place);
  }
  function setupDrawers() {
    var f = $('file-tools'), d = $('display-tools');
    if (f) setupFileDrawer(f);
    if (d) setupDisplayDrawer(d);
  }

  // ───────────────────────── the app's dialog box ─────────────────────────
  var lastTitle = '';
  function setupModal() {
    var back = $('modal-backdrop');
    if (!back) return;
    var card = back.querySelector('.modal-card');
    var title = $('modal-title'), ok = $('modal-ok'), cancel = $('modal-cancel');
    if (!card || !title || !ok || !cancel) return;
    var x = el('button', 'btn tcp-x', '✕');
    x.type = 'button';
    x.title = '閉じる (Esc)';
    x.setAttribute('aria-label', '閉じる');
    x.addEventListener('click', function () { cancel.click(); });
    card.appendChild(x);
    var shape = function () {
      if (back.classList.contains('hidden')) return;
      var t = title.textContent || '';
      // The app reuses one dialog for everything: start each one from the default buttons.
      var isPrac = t.indexOf('集中練習リスト') >= 0;
      back.classList.toggle('tcp-prac', isPrac);
      back.classList.toggle('tcp-wide', isPrac || t.indexOf('ピッチシフト') >= 0 || t.indexOf('コードネーム') >= 0 || t.indexOf('メモ') >= 0);
      ok.textContent = isPrac ? '閉じる' : '適用';
      cancel.textContent = 'キャンセル';
      if (isPrac && t !== lastTitle) setTimeout(function () { var a = $('prac-list-add-new'); if (a) a.focus(); }, 40);
      lastTitle = t;
    };
    new MutationObserver(shape).observe(back, { attributes: true, attributeFilter: ['class'] });
    new MutationObserver(shape).observe(title, { childList: true, characterData: true, subtree: true });
    back.addEventListener('transitionend', shape);
    shape();

    // 集中練習リスト: 🗑 deletes right away in the app; ask once more first (press again within 4 s).
    back.addEventListener('click', function (e) {
      var del = e.target.closest && e.target.closest('[data-list-del]');
      if (!del || !back.classList.contains('tcp-prac')) return;
      if (del.classList.contains('tcp-armed')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      del.classList.add('tcp-armed');
      var old = del.textContent;
      del.textContent = '🗑 削除する？';
      del.title = 'もう一度押すと削除します';
      setTimeout(function () {
        if (!document.contains(del)) return;
        del.classList.remove('tcp-armed');
        del.textContent = old;
        del.title = '削除';
      }, 4000);
    }, true);
  }

  // ───────────────────────── start ─────────────────────────
  function start() {
    try { setupToolPanels(); } catch (e) { console.warn('TabCraft panels:', e); }
    try { setupModal(); } catch (e) { console.warn('TabCraft dialog:', e); }
    // The drawers are built by the app while it starts.
    var tries = 0;
    (function wait() {
      // The drawers appear first and their buttons are moved in a moment later.
      var f = $('file-tools'), d = $('display-tools');
      var filled = f && d && f.contains($('btn-new')) && f.contains($('btn-print')) && d.contains($('btn-zoom-in'));
      if (filled && document.querySelector('.chrome-toggle[aria-controls]')) {
        try { setupDrawers(); } catch (e) { console.warn('TabCraft drawers:', e); }
        return;
      }
      if (++tries < 80) setTimeout(wait, 100);
      else if ($('file-tools') && $('display-tools')) { try { setupDrawers(); } catch (e) { console.warn('TabCraft drawers:', e); } }
    })();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
