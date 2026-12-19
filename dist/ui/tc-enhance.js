/*
 * TabCraft UI Enhancements
 * 既存アプリ (dist/app.bundle.min.js) には手を加えず、その上に機能を追加するスクリプト。
 *  - 外観設定: テーマ (ダーク / ライト / クラシック)、表示密度 (標準 / コンパクト)
 *  - コマンドパレット (Ctrl+K / ⌘K): 画面上のすべてのボタン・設定を名前で検索して実行
 *  - フォーカスモード: 編集機能はそのままに周辺UIを畳んで楽譜を広く表示
 * 既存のボタンは .click() で呼び出すだけなので、既存機能の動作は変わりません。
 */
(function () {
  'use strict';

  var THEME_KEY = 'tabcraft_ui_theme_v1';
  var DENSITY_KEY = 'tabcraft_ui_density_v1';
  var RECENT_KEY = 'tabcraft_ui_cmd_recent_v1';
  var THEMES = ['dark', 'light', 'classic'];
  var THEME_LABEL = { dark: 'ダーク', light: 'ライト', classic: 'クラシック' };
  var THEME_COLOR = { dark: '#16171c', light: '#ffffff', classic: '#0f172a' };
  var root = document.documentElement;
  var isMac = /Mac|iPhone|iPad/.test(navigator.platform || '');
  var MOD = isMac ? '⌘' : 'Ctrl';

  function store(key, val) {
    try {
      if (val === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, val);
    } catch (e) {
      return null;
    }
    return val;
  }

  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      t.classList.remove('show');
    }, 1800);
  }

  /* ------------------------------------------------------------------ */
  /* Appearance: theme + density                                         */
  /* ------------------------------------------------------------------ */
  function getTheme() {
    var t = store(THEME_KEY);
    return THEMES.indexOf(t) >= 0 ? t : 'dark';
  }
  function applyTheme(t, announce) {
    if (THEMES.indexOf(t) < 0) t = 'dark';
    store(THEME_KEY, t);
    root.setAttribute('data-tc-theme', t);
    root.classList.toggle('tc-ui', t !== 'classic');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLOR[t]);
    syncPopover();
    if (announce) toast('🎨 テーマ: ' + THEME_LABEL[t]);
  }
  function getDensity() {
    return store(DENSITY_KEY) === 'compact' ? 'compact' : 'normal';
  }
  function applyDensity(d, announce) {
    d = d === 'compact' ? 'compact' : 'normal';
    store(DENSITY_KEY, d);
    root.classList.toggle('tc-compact', d === 'compact');
    syncPopover();
    if (announce) toast(d === 'compact' ? '表示密度: コンパクト' : '表示密度: 標準');
  }
  function setFocus(on) {
    root.classList.toggle('tc-focus', !!on);
    syncPopover();
    updateHeaderHeight();
    if (on) toast('🎯 フォーカスモード（右上のボタンか Esc で解除）');
  }
  function isFocus() {
    return root.classList.contains('tc-focus');
  }

  applyTheme(getTheme(), false);
  applyDensity(getDensity(), false);

  /* ------------------------------------------------------------------ */
  /* Header height → CSS variable (ドロワーの位置合わせ用)                 */
  /* ------------------------------------------------------------------ */
  function updateHeaderHeight() {
    var tb = document.querySelector('.topbar');
    if (tb) root.style.setProperty('--tc-header-h', tb.offsetHeight + 'px');
  }

  /* ------------------------------------------------------------------ */
  /* Appearance popover                                                  */
  /* ------------------------------------------------------------------ */
  var pop = null;
  var appearanceBtn = null;

  function segButtons(name, items) {
    return (
      '<div class="tc-seg" role="group" data-seg="' +
      name +
      '">' +
      items
        .map(function (it) {
          return '<button type="button" data-val="' + it[0] + '" aria-pressed="false">' + it[1] + '</button>';
        })
        .join('') +
      '</div>'
    );
  }

  function buildPopover() {
    pop = document.createElement('div');
    pop.className = 'tc-pop';
    pop.hidden = true;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '外観の設定');
    pop.innerHTML =
      '<div class="tc-pop-title">テーマ</div>' +
      segButtons('theme', [
        ['dark', '🌙 ダーク'],
        ['light', '☀️ ライト'],
        ['classic', 'クラシック']
      ]) +
      '<div class="tc-pop-title">表示密度</div>' +
      segButtons('density', [
        ['normal', '標準'],
        ['compact', 'コンパクト']
      ]) +
      '<div class="tc-pop-title">フォーカスモード</div>' +
      segButtons('focus', [
        ['off', 'OFF'],
        ['on', '楽譜に集中']
      ]) +
      '<p class="tc-pop-note"><kbd>' +
      MOD +
      '</kbd> + <kbd>K</kbd> でコマンドパレットを開くと、すべての機能を名前で検索して実行できます。「クラシック」は従来のデザインです。</p>';
    document.body.appendChild(pop);
    pop.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-val]');
      if (!b) return;
      var seg = b.parentNode.getAttribute('data-seg');
      var v = b.getAttribute('data-val');
      if (seg === 'theme') applyTheme(v, true);
      else if (seg === 'density') applyDensity(v, true);
      else if (seg === 'focus') setFocus(v === 'on');
    });
    document.addEventListener(
      'pointerdown',
      function (e) {
        if (pop.hidden) return;
        if (pop.contains(e.target) || (appearanceBtn && appearanceBtn.contains(e.target))) return;
        pop.hidden = true;
      },
      true
    );
    syncPopover();
  }

  function syncPopover() {
    if (!pop) return;
    var state = { theme: getTheme(), density: getDensity(), focus: isFocus() ? 'on' : 'off' };
    pop.querySelectorAll('.tc-seg').forEach(function (seg) {
      var cur = state[seg.getAttribute('data-seg')];
      seg.querySelectorAll('button').forEach(function (b) {
        b.setAttribute('aria-pressed', String(b.getAttribute('data-val') === cur));
      });
    });
  }

  function togglePopover() {
    if (!pop) buildPopover();
    if (!pop.hidden) {
      pop.hidden = true;
      return;
    }
    var r = appearanceBtn.getBoundingClientRect();
    pop.hidden = false;
    var w = pop.offsetWidth;
    pop.style.top = Math.round(r.bottom + 8) + 'px';
    pop.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w))) + 'px';
    syncPopover();
  }

  /* ------------------------------------------------------------------ */
  /* Command palette                                                     */
  /* ------------------------------------------------------------------ */
  var cmdk = null;
  var cmdInput = null;
  var cmdList = null;
  var results = [];
  var selIdx = 0;

  function norm(s) {
    s = String(s || '');
    try {
      s = s.normalize('NFKC');
    } catch (e) {}
    s = s.toLowerCase();
    // カタカナ → ひらがな（「るーぷ」でも「ループ」にヒット）
    return s.replace(/[\u30a1-\u30f6]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0x60);
    });
  }

  function cleanText(el) {
    var clone = el.cloneNode(true);
    clone.querySelectorAll('kbd, .lib-badge, select, input').forEach(function (k) {
      k.remove();
    });
    return clone.textContent.replace(/\s+/g, ' ').trim();
  }

  function kbdOf(el) {
    var k = el.querySelector('kbd');
    if (k) return k.textContent.trim();
    var t = el.getAttribute('title') || '';
    var m = t.match(/\(((?:Ctrl|Shift|Alt|⌘)\+[^)]+|[A-Z/.]|Space|Shift\+Space|Del)\)\s*$/);
    return m ? m[1] : '';
  }

  var RAIL_NAMES = null;
  function railNames() {
    if (RAIL_NAMES) return RAIL_NAMES;
    RAIL_NAMES = [];
    document.querySelectorAll('.tool-rail .rail-label').forEach(function (l) {
      RAIL_NAMES.push(l.textContent.trim());
    });
    return RAIL_NAMES;
  }

  function groupOf(el) {
    if (el.closest('.transport-dock')) return '再生';
    if (el.closest('.duration-topbar')) return '入力';
    if (el.closest('#file-tools') || el.closest('.top-left')) return 'ファイル・保存';
    if (el.closest('#display-tools')) return '表示・設定';
    if (el.closest('.tool-rail')) return 'ツールパネル';
    if (el.closest('.practice-score-bar')) return 'セクション・練習';
    var cat = el.closest('[id^="tool-category-"]');
    if (cat) {
      var title = el.closest('.pal-section');
      var t = title && title.querySelector('.pal-title');
      if (t) return cleanText(t).replace(/[()]/g, '').trim();
      var i = parseInt(cat.id.replace('tool-category-', ''), 10);
      return railNames()[i] || 'ツール';
    }
    if (el.closest('#library-backdrop')) return '楽譜一覧';
    return 'その他';
  }

  function isUsable(el) {
    if (el.disabled) return false;
    if (el.closest('.tc-cmdk-backdrop, .tc-pop')) return false;
    // 閉じているモーダルの中のボタンは文脈がないため除外
    var modal = el.closest('.modal-backdrop');
    if (modal && modal.classList.contains('hidden')) return false;
    if (el.closest('.tuplet-popover.hidden')) return false;
    if (el.classList.contains('drawer-close')) return false;
    if (el.classList.contains('tc-skip')) return false;
    return true;
  }

  function buildIndex() {
    var items = [];
    var seen = new Set();
    // 1) 追加機能のコマンド
    THEMES.forEach(function (t) {
      items.push({
        key: 'tc-theme-' + t,
        label: 'テーマを「' + THEME_LABEL[t] + '」に切り替え',
        sub: t === 'classic' ? '従来のデザインに戻します' : '外観のテーマを変更',
        group: '外観',
        state: getTheme() === t ? '使用中' : '',
        run: function () {
          applyTheme(t, true);
        }
      });
    });
    items.push({
      key: 'tc-density',
      label: getDensity() === 'compact' ? '表示密度を「標準」に戻す' : '表示密度を「コンパクト」にする',
      sub: 'ボタンを小さくして表示領域を広げます',
      group: '外観',
      run: function () {
        applyDensity(getDensity() === 'compact' ? 'normal' : 'compact', true);
      }
    });
    items.push({
      key: 'tc-focus',
      label: isFocus() ? 'フォーカスモードを終了' : 'フォーカスモード（楽譜に集中）',
      sub: '編集機能はそのままに、周りのパネルを畳んで楽譜を広く表示',
      group: '外観',
      run: function () {
        setFocus(!isFocus());
      }
    });

    // 2) 画面上のボタン
    document.querySelectorAll('button').forEach(function (el) {
      if (!isUsable(el)) return;
      var label = cleanText(el);
      if (!label) label = el.getAttribute('title') || '';
      if (!label) return;
      var title = el.getAttribute('title') || '';
      var group = groupOf(el);
      if (el.classList.contains('rail-button')) label = label + ' パネルを開く / 閉じる';
      if (el.classList.contains('qchord-btn')) label = 'コード ' + label + ' を入力';
      if (el.classList.contains('sec-preset-btn')) label = 'セクション「' + label + '」を付ける';
      if (el.hasAttribute('data-dur')) label = '音価: ' + label;
      var key = (el.id ? '#' + el.id : group + '|' + label);
      if (seen.has(key)) return;
      seen.add(key);
      items.push({
        key: key,
        label: label,
        sub: title && title !== label ? title : '',
        group: group,
        kbd: kbdOf(el),
        state: el.classList.contains('active') ? 'ON' : '',
        el: el,
        run: function () {
          el.click();
        }
      });
    });

    // 3) セレクトの各選択肢 (チューニング・カポ・表示形式・サンプル曲・ピッチ)
    var SELECTS = {
      'select-tuning': 'チューニング',
      'select-capo': 'カポ',
      'select-view': '譜面の表示形式',
      'select-sample': 'サンプル曲を開く',
      'select-pitch-shift': 'ピッチ'
    };
    Object.keys(SELECTS).forEach(function (id) {
      var sel = document.getElementById(id);
      if (!sel || sel.disabled) return;
      Array.prototype.forEach.call(sel.options, function (opt) {
        if (!opt.value && id === 'select-sample') return;
        var text = opt.textContent.trim();
        items.push({
          key: id + '=' + opt.value,
          label: SELECTS[id] + ': ' + text,
          sub: '',
          extra: opt.value,
          group: id === 'select-sample' ? 'ファイル・保存' : '表示・設定',
          state: sel.value === opt.value && id !== 'select-sample' ? '選択中' : '',
          run: function () {
            sel.value = opt.value;
            sel.dispatchEvent(new Event('input', { bubbles: true }));
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          }
        });
      });
    });
    return items;
  }

  function score(item, q) {
    if (!q) return 1;
    var hay = norm(item.label);
    var sub = norm(item.sub + ' ' + item.group + ' ' + (item.kbd || '') + ' ' + (item.extra || ''));
    var parts = q.split(/\s+/).filter(Boolean);
    var total = 0;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      var idx = hay.indexOf(p);
      if (idx === 0) total += 100;
      else if (idx > 0) total += 70 - Math.min(idx, 40) * 0.5;
      else if (sub.indexOf(p) >= 0) total += 25;
      else if (subseq(hay, p)) total += 12;
      else return 0;
    }
    return total;
  }
  function subseq(h, p) {
    var j = 0;
    for (var i = 0; i < h.length && j < p.length; i++) if (h[i] === p[j]) j++;
    return j === p.length;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function highlight(label, q) {
    var safe = escapeHtml(label);
    if (!q) return safe;
    var n = norm(label);
    var first = q.split(/\s+/).filter(Boolean)[0];
    var idx = first ? n.indexOf(first) : -1;
    // NFKC で長さが変わらない場合のみハイライト
    if (idx < 0 || n.length !== label.length) return safe;
    return (
      escapeHtml(label.slice(0, idx)) +
      '<mark>' +
      escapeHtml(label.slice(idx, idx + first.length)) +
      '</mark>' +
      escapeHtml(label.slice(idx + first.length))
    );
  }

  function recent() {
    try {
      return JSON.parse(store(RECENT_KEY) || '[]');
    } catch (e) {
      return [];
    }
  }
  function pushRecent(key) {
    var r = recent().filter(function (k) {
      return k !== key;
    });
    r.unshift(key);
    store(RECENT_KEY, JSON.stringify(r.slice(0, 6)));
  }

  function render() {
    var q = norm(cmdInput.value.trim());
    var all = buildIndex();
    var list;
    if (!q) {
      var rec = recent();
      var recItems = rec
        .map(function (k) {
          return all.find(function (it) {
            return it.key === k;
          });
        })
        .filter(Boolean)
        .map(function (it) {
          return Object.assign({}, it, { group: '最近使ったコマンド' });
        });
      list = recItems.concat(all);
    } else {
      list = all
        .map(function (it) {
          return { it: it, s: score(it, q) };
        })
        .filter(function (x) {
          return x.s > 0;
        })
        .sort(function (a, b) {
          return b.s - a.s;
        })
        .slice(0, 60)
        .map(function (x) {
          return x.it;
        });
    }
    results = list;
    selIdx = 0;
    if (!list.length) {
      cmdList.innerHTML = '<div class="tc-cmdk-empty">「' + escapeHtml(cmdInput.value) + '」に一致する機能が見つかりません</div>';
      return;
    }
    var html = '';
    var lastGroup = null;
    list.forEach(function (it, i) {
      if (!q && it.group !== lastGroup) {
        html += '<div class="tc-cmdk-group">' + escapeHtml(it.group) + '</div>';
        lastGroup = it.group;
      }
      html +=
        '<button type="button" class="tc-cmdk-item" role="option" data-i="' +
        i +
        '" aria-selected="' +
        (i === 0) +
        '"><span class="tc-cmdk-label">' +
        highlight(it.label, q) +
        (it.sub || q ? '<span class="tc-cmdk-sub">' + escapeHtml(q ? it.group + (it.sub ? ' · ' + it.sub : '') : it.sub) + '</span>' : '') +
        '</span>' +
        (it.state ? '<span class="tc-cmdk-state">' + escapeHtml(it.state) + '</span>' : '') +
        (it.kbd ? '<span class="tc-cmdk-kbd">' + escapeHtml(it.kbd) + '</span>' : '') +
        '</button>';
    });
    cmdList.innerHTML = html;
  }

  function setSel(i) {
    if (!results.length) return;
    selIdx = (i + results.length) % results.length;
    cmdList.querySelectorAll('.tc-cmdk-item').forEach(function (b) {
      var on = Number(b.getAttribute('data-i')) === selIdx;
      b.setAttribute('aria-selected', String(on));
      if (on) b.scrollIntoView({ block: 'nearest' });
    });
  }

  function runAt(i) {
    var it = results[i];
    if (!it) return;
    closeCmdk();
    pushRecent(it.key);
    // パレットを閉じてから実行（フォーカス・キーボード状態を戻すため）
    setTimeout(function () {
      try {
        it.run();
      } catch (e) {
        toast('⚠ 実行できませんでした');
      }
    }, 0);
  }

  function buildCmdk() {
    cmdk = document.createElement('div');
    cmdk.className = 'tc-cmdk-backdrop';
    cmdk.hidden = true;
    cmdk.innerHTML =
      '<div class="tc-cmdk" role="dialog" aria-label="コマンドパレット">' +
      '<div class="tc-cmdk-input-row"><span class="tc-cmdk-icon">🔍</span>' +
      '<input class="tc-cmdk-input" type="text" placeholder="機能を検索…（例: ループ, 保存, 3連符, Drop D, ライト）" autocomplete="off" spellcheck="false" />' +
      '<span class="tc-cmdk-esc">Esc</span></div>' +
      '<div class="tc-cmdk-list" role="listbox"></div>' +
      '<div class="tc-cmdk-foot"><span>↑↓ 選択</span><span>Enter 実行</span><span>Esc 閉じる</span><span style="margin-left:auto">' +
      MOD +
      '+K でいつでも開く</span></div>' +
      '</div>';
    document.body.appendChild(cmdk);
    cmdInput = cmdk.querySelector('.tc-cmdk-input');
    cmdList = cmdk.querySelector('.tc-cmdk-list');
    cmdInput.addEventListener('input', render);
    cmdk.addEventListener('mousedown', function (e) {
      if (e.target === cmdk) closeCmdk();
    });
    cmdList.addEventListener('click', function (e) {
      var b = e.target.closest('.tc-cmdk-item');
      if (b) runAt(Number(b.getAttribute('data-i')));
    });
    cmdList.addEventListener('mousemove', function (e) {
      var b = e.target.closest('.tc-cmdk-item');
      if (b && Number(b.getAttribute('data-i')) !== selIdx) setSel(Number(b.getAttribute('data-i')));
    });
  }

  var lastFocus = null;
  function openCmdk() {
    if (!cmdk) buildCmdk();
    if (pop) pop.hidden = true;
    lastFocus = document.activeElement;
    cmdk.hidden = false;
    cmdInput.value = '';
    render();
    cmdInput.focus();
  }
  function closeCmdk() {
    if (!cmdk || cmdk.hidden) return;
    cmdk.hidden = true;
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) {
      try {
        lastFocus.focus({ preventScroll: true });
      } catch (e) {}
    } else if (document.activeElement) {
      document.activeElement.blur();
    }
  }
  function cmdkOpen() {
    return cmdk && !cmdk.hidden;
  }

  // キャプチャ段階で処理し、パレット表示中のキー入力が譜面エディタのショートカットに漏れないようにする
  window.addEventListener(
    'keydown',
    function (e) {
      var k = (e.key || '').toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && k === 'k') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (cmdkOpen()) closeCmdk();
        else openCmdk();
        return;
      }
      if (cmdkOpen()) {
        e.stopImmediatePropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          closeCmdk();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSel(selIdx + 1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSel(selIdx - 1);
        } else if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          runAt(selIdx);
        }
        return;
      }
      if (pop && !pop.hidden && e.key === 'Escape') {
        pop.hidden = true;
        e.stopImmediatePropagation();
        return;
      }
      if (isFocus() && e.key === 'Escape') {
        var anyModal = document.querySelector('.modal-backdrop:not(.hidden), .chrome-drawer:not([hidden]), .tuplet-popover:not(.hidden)');
        if (!anyModal) setFocus(false);
      }
    },
    true
  );
  ['keyup', 'keypress'].forEach(function (type) {
    window.addEventListener(
      type,
      function (e) {
        if (cmdkOpen()) e.stopImmediatePropagation();
      },
      true
    );
  });

  /* ------------------------------------------------------------------ */
  /* Mount header buttons                                                */
  /* ------------------------------------------------------------------ */
  function mount() {
    var right = document.querySelector('.topbar .top-right');
    if (!right || right.querySelector('.tc-tool-btn')) return !!right;

    var cmdBtn = document.createElement('button');
    cmdBtn.type = 'button';
    cmdBtn.className = 'btn tc-tool-btn tc-skip';
    cmdBtn.title = 'コマンドパレット：すべての機能を名前で検索して実行 (' + MOD + '+K)';
    cmdBtn.innerHTML = '🔍<span class="tc-label">機能を検索</span><span class="tc-kbd-hint">' + MOD + '+K</span>';
    cmdBtn.setAttribute('aria-label', '機能を検索');
    cmdBtn.addEventListener('click', openCmdk);

    appearanceBtn = document.createElement('button');
    appearanceBtn.type = 'button';
    appearanceBtn.className = 'btn tc-icon-btn tc-skip';
    appearanceBtn.title = '外観（テーマ・表示密度・フォーカスモード）';
    appearanceBtn.setAttribute('aria-label', '外観の設定');
    appearanceBtn.textContent = '🎨';
    appearanceBtn.addEventListener('click', togglePopover);

    right.insertBefore(appearanceBtn, right.firstChild);
    right.insertBefore(cmdBtn, right.firstChild);

    var exit = document.createElement('button');
    exit.type = 'button';
    exit.className = 'tc-focus-exit';
    exit.innerHTML = '✕ フォーカスモードを終了';
    exit.addEventListener('click', function () {
      setFocus(false);
    });
    document.body.appendChild(exit);

    var tb = document.querySelector('.topbar');
    if (tb && 'ResizeObserver' in window) new ResizeObserver(updateHeaderHeight).observe(tb);
    updateHeaderHeight();
    return true;
  }

  function init() {
    if (mount()) return;
    var tries = 0;
    var mo = new MutationObserver(function () {
      if (mount() || ++tries > 200) mo.disconnect();
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  window.addEventListener('resize', updateHeaderHeight);
})();
