/*!
 * TabCraft — score library (v3 UI)
 *
 * Replaces the look of the old "制作した楽譜一覧" window. It lives inside the app's own
 * #library-backdrop, so it opens and closes exactly when the app opens and closes that window.
 * The old window stays in the page, hidden, and every action here presses the matching hidden
 * button there: opening a score, saving, exporting, folder dialogs and so on keep the app's own
 * behaviour (unsaved-changes check, file names, messages). Nothing the old window could do is lost.
 */
(function () {
  'use strict';

  var S = window.TabCraftSync;
  if (!S) return;

  var LS_VIEW = 'tabcraft_lib_view_v1';
  var LS_SORT = 'tabcraft_lib_sort_v1';
  var LS_INFO = 'tabcraft_lib_info_seen_v1';

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function lsGet(k, fb) { try { var v = localStorage.getItem(k); return v == null ? fb : v; } catch (e) { return fb; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function el(html) { var d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(ts) {
    if (!ts) return '-';
    var d = new Date(ts), now = new Date();
    var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (d.toDateString() === now.toDateString()) return '今日 ' + hm;
    var y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return '昨日 ' + hm;
    var md = (d.getMonth() + 1) + '/' + d.getDate();
    return (d.getFullYear() === now.getFullYear() ? md : d.getFullYear() + '/' + md) + ' ' + hm;
  }
  function fmtAgo(ts) {
    if (!ts) return 'まだ同期していません';
    var s = Math.round((Date.now() - ts) / 1000);
    if (s < 60) return 'たった今';
    if (s < 3600) return Math.floor(s / 60) + '分前';
    if (s < 86400) return Math.floor(s / 3600) + '時間前';
    return fmtDate(ts);
  }
  // Show the top of the score (title + first systems) filling the thumbnail.
  function thumb(svg) {
    return String(svg).replace(/<svg\b([^>]*)>/, function (m, attrs) {
      attrs = attrs.replace(/\s(width|height|preserveAspectRatio)="[^"]*"/g, '');
      return '<svg' + attrs + ' preserveAspectRatio="xMidYMin slice" aria-hidden="true">';
    });
  }
  function toast(msg) { try { if (S.ns && S.ns.toast) S.ns.toast(msg); } catch (e) {} }

  // ───────────────────────── styles ─────────────────────────
  var css = [
    '#library-backdrop.tcl-on > .library-card{display:none !important}',
    '#library-backdrop.tcl-on{align-items:stretch;justify-content:center;padding:18px;backdrop-filter:blur(3px)}',
    '.tcl{--a:var(--tc-accent,#3b82f6);--l:var(--tc-line,#2a3245);--t2:var(--tc-text-2,#9aa6ba);--t3:var(--tc-text-3,#6b778c);--s1:var(--tc-surface,#171c28);--s2:var(--tc-surface-2,#1d2331);--s3:var(--tc-surface-3,#252c3d);--sk:var(--tc-sunken,#121826);',
    '  width:min(1320px,100%);max-height:100%;display:flex;flex-direction:column;background:var(--s1);color:var(--tc-text,#e6eaf2);border:1px solid var(--l);border-radius:var(--tc-radius-xl,16px);box-shadow:var(--tc-shadow-l,0 24px 60px rgba(0,0,0,.45));overflow:hidden;font-family:var(--tc-font,inherit);font-size:13.5px;position:relative}',
    '.tcl *{box-sizing:border-box}',
    '.tcl button{font:inherit;color:inherit;cursor:pointer}',
    '.tcl-b{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 13px;border-radius:9px;border:1px solid var(--l);background:var(--s2);font-weight:700;white-space:nowrap;transition:background .12s,border-color .12s}',
    '.tcl-b:hover{background:var(--s3);border-color:var(--tc-line-strong,#3a4459)}',
    '.tcl-b:focus-visible,.tcl-ic:focus-visible,.tcl-f:focus-visible{outline:2px solid var(--a);outline-offset:1px}',
    '.tcl-b.pri{background:var(--a);border-color:var(--a);color:var(--tc-accent-ink,#fff)}',
    '.tcl-b.pri:hover{background:var(--tc-accent-strong,#2563eb)}',
    '.tcl-b.ok{background:var(--tc-ok-soft,rgba(16,185,129,.14));border-color:var(--tc-ok-line,rgba(16,185,129,.4));color:var(--tc-ok-text,#6ee7b7)}',
    '.tcl-b.dng{color:var(--tc-danger,#f87171)}',
    '.tcl-b.dng:hover{background:var(--tc-danger-soft,rgba(239,68,68,.14));border-color:var(--tc-danger,#f87171)}',
    '.tcl-b.dng.fill{background:var(--tc-danger,#ef4444);border-color:var(--tc-danger,#ef4444);color:#fff}',
    '.tcl-b.sm{height:30px;padding:0 10px;font-size:12.5px}',
    '.tcl-ic{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:8px;border:1px solid transparent;background:transparent;color:var(--t2);flex:none}',
    '.tcl-ic:hover{background:var(--s3);color:var(--tc-text,#e6eaf2)}',
    '.tcl-ic.dng:hover{background:var(--tc-danger-soft,rgba(239,68,68,.14));color:var(--tc-danger,#f87171)}',
    /* header */
    '.tcl-head{display:flex;align-items:center;gap:14px;padding:16px 20px 12px;border-bottom:1px solid var(--l)}',
    '.tcl-head h2{margin:0;font-size:19px;font-weight:800;letter-spacing:.01em}',
    '.tcl-sub{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;margin-top:5px;color:var(--t2);font-size:12.5px}',
    '.tcl-sub b{color:var(--tc-text,#e6eaf2);font-weight:700}',
    '.tcl-pill{display:inline-flex;align-items:center;gap:6px;padding:2px 10px 2px 8px;border-radius:99px;border:1px solid var(--l);background:var(--sk);font-weight:700;color:var(--t2);cursor:pointer}',
    '.tcl-pill:hover{border-color:var(--a);color:var(--tc-text,#e6eaf2)}',
    '.tcl-dot{width:8px;height:8px;border-radius:50%;background:var(--t3);flex:none}',
    '.tcl-dot.idle{background:#10b981}.tcl-dot.syncing{background:#3b82f6;animation:tcl-pulse 1s infinite}.tcl-dot.offline{background:#f59e0b}.tcl-dot.error,.tcl-dot.revoked{background:#ef4444}',
    '@keyframes tcl-pulse{50%{opacity:.35}}',
    '.tcl-grow{flex:1;min-width:0}',
    /* toolbar */
    '.tcl-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px 20px;border-bottom:1px solid var(--l);background:var(--s1)}',
    '.tcl-sep{width:1px;height:24px;background:var(--l);margin:0 4px}',
    '.tcl-search{position:relative;flex:1 1 220px;min-width:160px;max-width:380px}',
    '.tcl-search input{width:100%;height:34px;border-radius:9px;border:1px solid var(--l);background:var(--sk);color:inherit;padding:0 30px 0 32px;font:inherit}',
    '.tcl-search input:focus{outline:none;border-color:var(--a);box-shadow:0 0 0 3px var(--tc-accent-soft,rgba(59,130,246,.2))}',
    '.tcl-search .ico{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--t3);pointer-events:none}',
    '.tcl-search .clr{position:absolute;right:4px;top:50%;transform:translateY(-50%);width:26px;height:26px}',
    '.tcl-sel{height:34px;border-radius:9px;border:1px solid var(--l);background:var(--s2);color:inherit;padding:0 8px;font:inherit;font-weight:700}',
    '.tcl-seg{display:inline-flex;border:1px solid var(--l);border-radius:9px;overflow:hidden;flex:none}',
    '.tcl-seg button{height:32px;width:36px;border:0;background:var(--s2);color:var(--t2)}',
    '.tcl-seg button.on{background:var(--tc-accent-soft,rgba(59,130,246,.18));color:var(--tc-accent-text,#93c5fd)}',
    /* info panel */
    '.tcl-info{margin:12px 20px 0;padding:14px 16px;border-radius:12px;border:1px solid var(--tc-info-line,rgba(59,130,246,.35));background:var(--tc-info-soft,rgba(59,130,246,.08))}',
    '.tcl-info-head{display:flex;align-items:center;gap:8px;font-weight:800;margin-bottom:10px}',
    '.tcl-info-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px}',
    '.tcl-info-item{display:flex;gap:10px;padding:10px 12px;border-radius:10px;background:var(--s1);border:1px solid var(--l);line-height:1.55;font-size:12.5px;color:var(--t2)}',
    '.tcl-info-item .n{font-size:20px;line-height:1.2;flex:none}',
    '.tcl-info-item b{display:block;color:var(--tc-text,#e6eaf2);font-size:13px;margin-bottom:2px}',
    /* body */
    '.tcl-body{flex:1;min-height:0;display:flex}',
    '.tcl-side{width:236px;flex:none;border-right:1px solid var(--l);padding:14px 10px;overflow:auto;display:flex;flex-direction:column;gap:2px;background:var(--s1)}',
    '.tcl-side-h{display:flex;align-items:center;justify-content:space-between;padding:0 6px 8px;font-size:11.5px;font-weight:800;color:var(--t3);letter-spacing:.06em}',
    '.tcl-f{display:flex;align-items:center;gap:8px;min-height:38px;padding:4px 6px 4px 10px;border-radius:9px;border:1px solid transparent;background:transparent;text-align:left;width:100%;color:var(--t2);font-weight:700}',
    '.tcl-f:hover{background:var(--s2);color:var(--tc-text,#e6eaf2)}',
    '.tcl-f.on{background:var(--tc-accent-soft,rgba(59,130,246,.16));color:var(--tc-text,#e6eaf2);border-color:var(--tc-accent-line,rgba(59,130,246,.35))}',
    '.tcl-f.drop{border-color:var(--a);border-style:dashed;background:var(--tc-accent-soft,rgba(59,130,246,.16))}',
    '.tcl-f .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.tcl-f .ct{font-size:11.5px;min-width:24px;padding:1px 7px;border-radius:99px;background:var(--sk);text-align:center;color:var(--t2)}',
    '.tcl-f .fd{width:10px;height:10px;border-radius:3px;flex:none}',
    '.tcl-f .acts{display:flex;gap:0;opacity:0;transition:opacity .12s}',
    '.tcl-f:hover .acts,.tcl-f:focus-within .acts,.tcl-f.on .acts{opacity:1}',
    '.tcl-f .acts .tcl-ic{width:26px;height:26px;font-size:12px}',
    '@media (hover:none){.tcl-f .acts{opacity:1}}',
    '.tcl-side-add{margin:8px 4px 0;justify-content:flex-start}',
    '.tcl-side-foot{margin-top:auto;padding:12px 8px 2px;font-size:11.5px;color:var(--t3);line-height:1.6}',
    '.tcl-main{flex:1;min-width:0;display:flex;flex-direction:column}',
    '.tcl-mh{display:flex;align-items:center;gap:10px;padding:14px 20px 4px}',
    '.tcl-mh h3{margin:0;font-size:15px;font-weight:800;display:flex;align-items:center;gap:8px;min-width:0}',
    '.tcl-mh .ct{color:var(--t2);font-weight:700;font-size:12.5px}',
    '.tcl-list{flex:1;overflow:auto;padding:10px 20px 24px;display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:14px;align-content:start;grid-auto-rows:max-content}',
    /* card */
    '.tcl-card{display:flex;flex-direction:column;border:1px solid var(--l);border-radius:13px;background:var(--s2);overflow:hidden;transition:border-color .12s,box-shadow .12s,transform .12s;min-width:0}',
    '.tcl-card:hover{border-color:var(--tc-line-strong,#3a4459);box-shadow:var(--tc-shadow,0 8px 22px rgba(0,0,0,.25))}',
    '.tcl-card.cur{border-color:var(--tc-ok-line,rgba(16,185,129,.55));box-shadow:0 0 0 1px var(--tc-ok-line,rgba(16,185,129,.45)) inset}',
    '.tcl-card.dragging{opacity:.45}',
    '.tcl-th{flex:none;position:relative;height:118px;background:#fff;border:0;padding:0;display:block;width:100%;overflow:hidden;border-bottom:1px solid var(--l)}',
    '.tcl-th svg{width:100% !important;height:100% !important;display:block}',
    '.tcl-th .ph{display:flex;align-items:center;justify-content:center;height:100%;color:#94a3b8;font-size:28px}',
    '.tcl-th .tag{position:absolute;left:8px;top:8px;padding:2px 9px;border-radius:99px;font-size:11px;font-weight:800;background:#10b981;color:#fff;box-shadow:0 2px 6px rgba(0,0,0,.2)}',
    '.tcl-th .hov{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.55);color:#fff;font-weight:800;opacity:0;transition:opacity .12s}',
    '.tcl-th:hover .hov,.tcl-th:focus-visible .hov{opacity:1}',
    '.tcl-cb{padding:11px 12px 12px;display:flex;flex-direction:column;gap:7px;flex:1 0 auto}',
    '.tcl-ti{font-weight:800;font-size:14.5px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}',
    '.tcl-meta{display:flex;flex-wrap:wrap;gap:4px 10px;color:var(--t2);font-size:12px;align-items:center}',
    '.tcl-chip{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:1px 8px;border-radius:99px;background:var(--sk);border:1px solid var(--l);font-weight:700;color:var(--t2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.tcl-chip .fd{width:8px;height:8px;border-radius:2px;flex:none}',
    '.tcl-warn{color:#f59e0b;font-weight:700}',
    '.tcl-acts{display:flex;align-items:center;gap:6px;margin-top:auto;padding-top:4px;flex-wrap:wrap}',
    '.tcl-acts .tcl-b.pri{flex:1 1 auto}',
    /* list view */
    '.tcl.list .tcl-list{grid-template-columns:1fr;gap:8px}',
    '.tcl.list .tcl-card{flex-direction:row;align-items:stretch}',
    '.tcl.list .tcl-th{width:150px;height:auto;min-height:78px;flex:none;border-bottom:0;border-right:1px solid var(--l)}',
    '.tcl.list .tcl-cb{flex-direction:row;align-items:center;gap:14px;padding:10px 12px}',
    '.tcl.list .tcl-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:5px}',
    '.tcl.list .tcl-ti{-webkit-line-clamp:1}',
    '.tcl.list .tcl-acts{margin-top:0;padding-top:0;flex-wrap:nowrap}',
    '.tcl.list .tcl-acts .tcl-b.pri{flex:none}',
    '.tcl-txt{display:flex;flex-direction:column;gap:7px}',
    '.tcl-empty{grid-column:1/-1;text-align:center;padding:56px 20px;color:var(--t2);line-height:1.8}',
    '.tcl-empty .big{font-size:40px;margin-bottom:6px}',
    /* popover menu */
    '.tcl-menu{position:fixed;z-index:10040;min-width:236px;max-width:300px;max-height:70vh;overflow:auto;padding:6px;border-radius:12px;border:1px solid var(--tc-line-strong,#3a4459);background:var(--tc-surface,#171c28);color:var(--tc-text,#e6eaf2);box-shadow:var(--tc-shadow-l,0 18px 48px rgba(0,0,0,.5));font-size:13px}',
    '.tcl-menu .mi{display:flex;align-items:center;gap:10px;width:100%;padding:8px 10px;border:0;border-radius:8px;background:transparent;text-align:left;font:inherit;color:inherit;cursor:pointer}',
    '.tcl-menu .mi:hover,.tcl-menu .mi:focus-visible{background:var(--tc-surface-3,#252c3d);outline:none}',
    '.tcl-menu .mi .ic{width:18px;text-align:center;flex:none}',
    '.tcl-menu .mi .hint{margin-left:auto;color:var(--tc-text-3,#6b778c);font-size:11.5px}',
    '.tcl-menu .mi.dng{color:var(--tc-danger,#f87171)}',
    '.tcl-menu .mi.dng:hover{background:var(--tc-danger-soft,rgba(239,68,68,.14))}',
    '.tcl-menu .mh{padding:8px 10px 4px;font-size:11px;font-weight:800;color:var(--tc-text-3,#6b778c);letter-spacing:.06em}',
    '.tcl-menu hr{border:0;border-top:1px solid var(--tc-line,#2a3245);margin:5px 4px}',
    '.tcl-menu .fd{width:10px;height:10px;border-radius:3px;display:inline-block}',
    /* confirm + toast */
    '.tcl-cover{position:absolute;inset:0;z-index:5;background:rgba(5,8,15,.55);display:flex;align-items:center;justify-content:center;padding:16px}',
    '.tcl-confirm{width:min(420px,100%);background:var(--s1);border:1px solid var(--tc-line-strong,#3a4459);border-radius:14px;padding:18px;box-shadow:var(--tc-shadow-l,0 18px 48px rgba(0,0,0,.5))}',
    '.tcl-confirm h4{margin:0 0 8px;font-size:16px}',
    '.tcl-confirm p{margin:0 0 16px;color:var(--t2);line-height:1.65}',
    '.tcl-confirm .row{display:flex;justify-content:flex-end;gap:8px}',
    '.tcl-undo{position:absolute;left:50%;bottom:18px;transform:translateX(-50%);z-index:6;display:flex;align-items:center;gap:12px;padding:9px 10px 9px 16px;border-radius:12px;background:var(--tc-text,#e6eaf2);color:var(--tc-surface,#171c28);font-weight:700;box-shadow:0 10px 30px rgba(0,0,0,.35);max-width:calc(100% - 32px)}',
    '.tcl-undo button{border:0;border-radius:8px;padding:6px 12px;background:var(--tc-surface,#171c28);color:var(--tc-text,#e6eaf2);font-weight:800}',
    /* responsive */
    '@media (max-width:900px){.tcl-side{width:200px}.tcl-bar .tcl-lbl{display:none}}',
    '@media (max-width:760px){',
    '  #library-backdrop.tcl-on{padding:0}',
    '  .tcl{border-radius:0;border:0;max-height:none;height:100%;overflow:auto}',
    '  .tcl-head{position:sticky;top:0;z-index:3;background:var(--s1)}',
    '  .tcl-body,.tcl-main{flex:none;min-height:auto}',
    '  .tcl-list{overflow:visible}',
    '  .tcl-info-grid{grid-template-columns:1fr}.tcl-info-item{padding:8px 10px}',
    '  .tcl-head{padding:12px 14px 10px}.tcl-head h2{font-size:17px}',
    '  .tcl-bar{padding:10px 14px;gap:6px}.tcl-sep{display:none}.tcl-search{order:10;flex-basis:100%;max-width:none}',
    '  .tcl-body{flex-direction:column}',
    '  .tcl-side{width:auto;flex-direction:row;overflow-x:auto;overflow-y:hidden;border-right:0;border-bottom:1px solid var(--l);padding:8px 10px;gap:6px}',
    '  .tcl-side-h,.tcl-side-foot{display:none}',
    '  .tcl-f{width:auto;flex:none;min-height:34px;border:1px solid var(--l);border-radius:99px;padding:3px 6px 3px 12px}',
    '  .tcl-f .acts{opacity:1}',
    '  .tcl-side-add{margin:0;flex:none;border-radius:99px}',
    '  .tcl-info{margin:10px 14px 0}',
    '  .tcl-mh{padding:12px 14px 2px}',
    '  .tcl-list{padding:8px 14px 90px;grid-template-columns:1fr 1fr;gap:10px}',
    '  .tcl-th{height:92px}',
    '  .tcl.list .tcl-th{width:96px}',
    '  .tcl.list .tcl-cb{flex-wrap:wrap}.tcl.list .tcl-acts{flex-wrap:wrap}',
    '}',
    '@media (max-width:480px){.tcl-list{grid-template-columns:1fr}.tcl-bar .tcl-b .tcl-lbl,.tcl-head .tcl-lbl{display:none}}',
    'html:not(.tc-ui) .tcl{--tc-surface:#1e293b;--tc-surface-2:#243047;--tc-surface-3:#2d3a55;--tc-sunken:#0f172a;--tc-line:#334155}',
  ].join('\n');
  var style = document.createElement('style');
  style.id = 'tc-library-style';
  style.textContent = css;
  document.head.appendChild(style);

  // ───────────────────────── state ─────────────────────────
  var root = null;           // .tcl element
  var folderSel = '__all__'; // '__all__' | '__unfiled__' | folder id
  var query = '';
  var sortBy = lsGet(LS_SORT, 'updated');
  var view = lsGet(LS_VIEW, 'grid');
  var items = [], folders = [];
  var menu = null;
  var renderTimer = null;

  // ───────────────────────── bridge to the old (hidden) window ─────────────────────────
  function press(id) { var b = $(id); if (b) { b.click(); return true; } return false; }
  function oldItem(id) {
    var g = $('library-grid');
    return g ? g.querySelector('.lib-item[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]') : null;
  }
  // The old grid only lists the folder chosen there; make it list everything before using it.
  function showAllInOld() {
    var s = $('lib-search');
    if (s && s.value) s.value = '';
    var all = document.querySelector('#lib-folder-list .lib-folder-item[data-folder-id="__all__"]');
    if (all && !all.classList.contains('active')) all.click();
  }
  function withOldItem(id) {
    return new Promise(function (resolve) {
      var it = oldItem(id);
      if (it) return resolve(it);
      showAllInOld();
      var tries = 0;
      (function poll() {
        var x = oldItem(id);
        if (x || ++tries > 40) return resolve(x);
        setTimeout(poll, 40);
      })();
    });
  }
  async function scoreAction(id, act) {
    var it = await withOldItem(id);
    var b = it && it.querySelector('[data-act="' + act + '"]:not(select)');
    if (b) b.click(); else toast('⚠ この楽譜が見つかりませんでした。「更新」を押してから、もう一度お試しください');
  }
  async function moveTo(id, folderId) {
    var it = await withOldItem(id);
    var sel = it && it.querySelector('select[data-act="move-folder"]');
    if (sel) {
      sel.value = folderId || '';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    try {
      await S.cloud.moveScoreToFolder(id, folderId || null);
      var st = S.ns && S.ns.state;
      if (st && st.score && st.score.cloudId === id) st.score.folderId = folderId || null;
      schedule();
    } catch (e) { toast('⚠ ' + (e && e.message || 'フォルダ移動に失敗しました')); }
  }
  function folderAction(fid, act) {
    var b = document.querySelector('#lib-folder-list .lib-folder-item[data-folder-id="' + (window.CSS && CSS.escape ? CSS.escape(fid) : fid) + '"] [data-folder-act="' + act + '"]');
    if (b) b.click();
  }

  // ───────────────────────── mount ─────────────────────────
  function mount() {
    var back = $('library-backdrop');
    if (!back || !S.cloud) return false;
    if (root) return true;
    back.classList.add('tcl-on');
    root = el('<section class="tcl" role="dialog" aria-modal="true" aria-labelledby="tcl-title"></section>');
    root.innerHTML =
      '<header class="tcl-head">' +
        '<div class="tcl-grow">' +
          '<h2 id="tcl-title">📚 楽譜ライブラリ</h2>' +
          '<div class="tcl-sub" id="tcl-sub"></div>' +
        '</div>' +
        '<button type="button" class="tcl-b sm" id="tcl-info-btn" aria-expanded="false" title="楽譜の保存のしくみ">ℹ<span class="tcl-lbl">保存のしくみ</span></button>' +
        '<button type="button" class="tcl-b sm" id="tcl-close" title="閉じる (Esc)">✕<span class="tcl-lbl">閉じる</span></button>' +
      '</header>' +
      '<div class="tcl-bar">' +
        '<button type="button" class="tcl-b ok" id="tcl-new" title="曲名・拍子・テンポ・チューニングを決めて新しい楽譜を作ります">✨<span class="tcl-lbl">新規作成</span></button>' +
        '<button type="button" class="tcl-b pri" id="tcl-save" title="いま開いている楽譜をこの端末に上書き保存します (Ctrl+S)">💾<span class="tcl-lbl">上書き保存</span></button>' +
        '<button type="button" class="tcl-b" id="tcl-saveas" title="いま開いている楽譜を、別の楽譜として新しく保存します">＋<span class="tcl-lbl">別名で保存</span></button>' +
        '<span class="tcl-sep"></span>' +
        '<label class="tcl-search"><span class="ico">🔍</span><input type="search" id="tcl-q" placeholder="曲名・作曲者・フォルダで検索" aria-label="楽譜を検索" /><button type="button" class="tcl-ic clr" id="tcl-q-clr" aria-label="検索をクリア" hidden>✕</button></label>' +
        '<select class="tcl-sel" id="tcl-sort" aria-label="並び順" title="並び順">' +
          '<option value="updated">新しく保存した順</option><option value="created">作った順（新しい順）</option><option value="title">曲名順</option><option value="tempo">テンポ順</option>' +
        '</select>' +
        '<span class="tcl-seg" role="group" aria-label="表示方法"><button type="button" data-view="grid" title="カード表示" aria-label="カード表示">▦</button><button type="button" data-view="list" title="リスト表示" aria-label="リスト表示">☰</button></span>' +
        '<span class="tcl-grow"></span>' +
        '<button type="button" class="tcl-b" id="tcl-refresh" title="一覧を最新の状態にします（同期中ならほかの端末の変更も取り込みます）">🔄<span class="tcl-lbl">更新</span></button>' +
        '<button type="button" class="tcl-b" id="tcl-export" aria-haspopup="menu" title="いま開いている楽譜をファイルに書き出す・リンクで共有する">📤<span class="tcl-lbl">今の楽譜を書き出す</span> ▾</button>' +
      '</div>' +
      '<div id="tcl-info-wrap"></div>' +
      '<div class="tcl-body">' +
        '<nav class="tcl-side" id="tcl-side" aria-label="フォルダ"></nav>' +
        '<div class="tcl-main">' +
          '<div class="tcl-mh"><h3 id="tcl-mh-title"></h3><span class="ct" id="tcl-mh-count"></span><span class="tcl-grow"></span><span id="tcl-mh-acts" style="display:flex;gap:6px"></span></div>' +
          '<div class="tcl-list" id="tcl-list" role="list"></div>' +
        '</div>' +
      '</div>';
    back.appendChild(root);
    root.classList.toggle('list', view === 'list');
    $('tcl-sort').value = sortBy;
    if (!$('tcl-sort').value) { sortBy = 'updated'; $('tcl-sort').value = 'updated'; }

    $('tcl-close').addEventListener('click', function () { press('library-close'); });
    back.addEventListener('mousedown', function (e) { if (e.target === back) press('library-close'); });
    $('tcl-new').addEventListener('click', function () { press('lib-create-new'); });
    $('tcl-save').addEventListener('click', function () { press('lib-save-current'); });
    $('tcl-saveas').addEventListener('click', function () { press('lib-save-as-new'); });
    $('tcl-refresh').addEventListener('click', function () {
      press('lib-sync-now');
      if (S.isLinked()) S.syncNow();
      schedule();
    });
    $('tcl-export').addEventListener('click', function (e) { openExportMenu(e.currentTarget); });
    $('tcl-info-btn').addEventListener('click', function () { toggleInfo(); });
    var q = $('tcl-q');
    q.addEventListener('input', function () { query = q.value; $('tcl-q-clr').hidden = !query; renderList(); });
    $('tcl-q-clr').addEventListener('click', function () { q.value = ''; query = ''; $('tcl-q-clr').hidden = true; renderList(); q.focus(); });
    $('tcl-sort').addEventListener('change', function (e) { sortBy = e.target.value; lsSet(LS_SORT, sortBy); renderList(); });
    root.querySelectorAll('.tcl-seg button').forEach(function (b) {
      b.addEventListener('click', function () { view = b.getAttribute('data-view'); lsSet(LS_VIEW, view); root.classList.toggle('list', view === 'list'); paintSeg(); });
    });
    paintSeg();

    // First time after this update: explain how saving works now.
    if (!lsGet(LS_INFO, '')) { toggleInfo(true); lsSet(LS_INFO, '1'); }

    // Re-render whenever the app re-renders its own (hidden) list: that happens on open and after every action.
    var grid = $('library-grid');
    if (grid) new MutationObserver(schedule).observe(grid, { childList: true });
    var flist = $('lib-folder-list');
    if (flist) new MutationObserver(schedule).observe(flist, { childList: true });
    // Opening / closing follows the app's window.
    new MutationObserver(function () {
      if (back.classList.contains('hidden')) { closeMenu(); closeCover(); }
      else { schedule(); setTimeout(function () { if (window.matchMedia('(min-width: 761px)').matches) q.focus({ preventScroll: true }); }, 60); }
    }).observe(back, { attributes: true, attributeFilter: ['class'] });
    S.on('changed', schedule);
    S.on('status', function () { if (isOpen()) renderSub(); });
    return true;
  }
  function isOpen() { var b = $('library-backdrop'); return !!(b && root && !b.classList.contains('hidden')); }
  function paintSeg() {
    root.querySelectorAll('.tcl-seg button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-view') === view); b.setAttribute('aria-pressed', b.classList.contains('on')); });
  }

  // ───────────────────────── info panel ─────────────────────────
  function toggleInfo(force) {
    var wrap = $('tcl-info-wrap'), btn = $('tcl-info-btn');
    var show = force != null ? force : !wrap.firstChild;
    btn.setAttribute('aria-expanded', show ? 'true' : 'false');
    if (!show) { wrap.innerHTML = ''; return; }
    var stats = S.localStats();
    wrap.innerHTML =
      '<div class="tcl-info">' +
        '<div class="tcl-info-head">ℹ 楽譜の保存のしくみ（新しくなりました）<span class="tcl-grow"></span><button type="button" class="tcl-ic" id="tcl-info-x" aria-label="閉じる">✕</button></div>' +
        '<div class="tcl-info-grid">' +
          '<div class="tcl-info-item"><span class="n">💾</span><div><b>この端末に保存</b>「保存」した楽譜は、この端末の中のデータベースに入ります（いま <span class="tcl-n-scores">' + stats.scores + '</span> 曲）。インターネットがなくても開けます。デスクトップ版はアプリの中に保存します。</div></div>' +
          '<div class="tcl-info-item"><span class="n">☁</span><div><b>ほかの端末と同期（任意）</b>「☁ 同期」でスマホや別のPCとつなぐと、保存するたびに自動で同じ一覧になります。アカウントやパスワードは不要で、コードかQRコードでつなぐだけです。</div></div>' +
          '<div class="tcl-info-item"><span class="n">🔗</span><div><b>1曲だけ渡す</b>カードの「🔗 共有」でリンクを作れます。リンクを開いた人の一覧にその楽譜が取り込まれます。同期していなくても使えます。</div></div>' +
          '<div class="tcl-info-item"><span class="n">📤</span><div><b>ファイルに書き出す</b>HTML・PNG・SVG・PDF で Googleドライブや PC に保存できます。HTML と SVG はあとで読み込んで再編集もできます。</div></div>' +
        '</div>' +
      '</div>';
    $('tcl-info-x').addEventListener('click', function () { toggleInfo(false); });
  }

  // ───────────────────────── render ─────────────────────────
  function schedule() {
    if (renderTimer) return;
    renderTimer = setTimeout(function () { renderTimer = null; if (isOpen()) refresh(); }, 40);
  }
  async function refresh() {
    try { items = await S.cloud.listScores(); } catch (e) { items = []; }
    folders = S.cloud.listFolders ? S.cloud.listFolders() : [];
    if (folderSel !== '__all__' && folderSel !== '__unfiled__' && !folders.some(function (f) { return f.id === folderSel; })) folderSel = '__all__';
    renderSub();
    renderSide();
    renderList();
    var oldCount = $('lib-count');
    if (oldCount) oldCount.textContent = String(items.length);
  }
  function syncText(st) {
    if (!st.linked) return st.state === 'revoked' ? 'ほかの端末から外されました' : '同期: オフ（この端末だけ）';
    return { idle: '同期済み・' + fmtAgo(st.lastSyncAt), syncing: '同期中…', offline: 'オフライン（つながったら自動で送ります）', error: '同期エラー（自動で再試行します）' }[st.state] || '同期';
  }
  function renderSub() {
    var sub = $('tcl-sub');
    if (!sub) return;
    var st = S.status(), prof = S.cloud.getDeviceProfile(), stats = S.localStats();
    var pending = st.linked && st.pending ? ' <span class="tcl-warn">未送信 ' + st.pending + '</span>' : '';
    sub.innerHTML =
      '<span>💾 この端末に <b>' + stats.scores + ' 曲</b>・フォルダ ' + stats.folders + '</span>' +
      '<button type="button" class="tcl-pill" id="tcl-dev" title="この端末の名前を変える・ほかの端末とつなぐ">💻 ' + esc(prof.deviceName) + '</button>' +
      '<button type="button" class="tcl-pill" id="tcl-sync" title="ほかの端末との同期を設定・確認"><span class="tcl-dot ' + (st.linked || st.state === 'revoked' ? esc(st.state) : '') + '"></span>' + esc(syncText(st)) + '</button>' + pending;
    root.querySelectorAll('.tcl-n-scores').forEach(function (x) { x.textContent = stats.scores; });
    $('tcl-dev').addEventListener('click', function () { press('lib-account-btn'); });
    $('tcl-sync').addEventListener('click', function () { press('lib-account-btn'); });
  }
  function countFor(fid) {
    var ids = {};
    folders.forEach(function (f) { ids[f.id] = true; });
    var n = 0;
    items.forEach(function (it) {
      var has = it.folderId && ids[it.folderId];
      if (fid === '__all__' || (fid === '__unfiled__' && !has) || (has && it.folderId === fid)) n++;
    });
    return n;
  }
  function renderSide() {
    var side = $('tcl-side');
    var h = '<div class="tcl-side-h"><span>フォルダ</span></div>';
    h += fItem('__all__', '📚', 'すべての楽譜', null);
    h += fItem('__unfiled__', '📄', '未分類', null);
    folders.forEach(function (f) { h += fItem(f.id, '', f.name, f.color); });
    h += '<button type="button" class="tcl-b sm tcl-side-add" id="tcl-addf" title="新しいフォルダを作る">＋ 新しいフォルダ</button>';
    h += '<div class="tcl-side-foot">楽譜のカードをフォルダへドラッグしても移動できます。</div>';
    side.innerHTML = h;
    side.querySelectorAll('.tcl-f').forEach(function (b) {
      var fid = b.getAttribute('data-f');
      b.addEventListener('click', function (e) {
        var a = e.target.closest('[data-fa]');
        if (a) { e.stopPropagation(); folderAction(fid, a.getAttribute('data-fa')); return; }
        folderSel = fid; renderSide(); renderList();
      });
      b.addEventListener('dragover', function (e) { e.preventDefault(); b.classList.add('drop'); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; });
      b.addEventListener('dragleave', function () { b.classList.remove('drop'); });
      b.addEventListener('drop', function (e) {
        e.preventDefault(); b.classList.remove('drop');
        var id = e.dataTransfer && e.dataTransfer.getData('text/plain');
        if (id && fid !== '__all__') moveTo(id, fid === '__unfiled__' ? null : fid);
      });
    });
    $('tcl-addf').addEventListener('click', function () { press('lib-create-folder'); });
  }
  function fItem(fid, icon, name, color) {
    var custom = fid !== '__all__' && fid !== '__unfiled__';
    return '<div class="tcl-f' + (folderSel === fid ? ' on' : '') + '" data-f="' + esc(fid) + '" role="button" tabindex="0" title="' + esc(name) + '">' +
      (custom ? '<span class="fd" style="background:' + esc(color || '#3b82f6') + '"></span>' : '<span>' + icon + '</span>') +
      '<span class="nm">' + esc(name) + '</span>' +
      (custom ? '<span class="acts"><button type="button" class="tcl-ic" data-fa="rename" title="名前・色を変える" aria-label="フォルダ「' + esc(name) + '」の名前を変える">✏</button><button type="button" class="tcl-ic dng" data-fa="delete" title="フォルダを削除（中の楽譜は未分類に移ります）" aria-label="フォルダ「' + esc(name) + '」を削除">🗑</button></span>' : '') +
      '<span class="ct">' + countFor(fid) + '</span></div>';
  }
  function visibleItems() {
    var ids = {};
    folders.forEach(function (f) { ids[f.id] = f; });
    var q = query.trim().toLowerCase();
    var out = items.filter(function (it) {
      var f = it.folderId && ids[it.folderId];
      if (folderSel === '__unfiled__' && f) return false;
      if (folderSel !== '__all__' && folderSel !== '__unfiled__' && it.folderId !== folderSel) return false;
      if (!q) return true;
      return (it.title || '').toLowerCase().indexOf(q) >= 0 || (it.composer || '').toLowerCase().indexOf(q) >= 0 || (f ? f.name.toLowerCase().indexOf(q) >= 0 : false);
    });
    var cmp = {
      updated: function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); },
      created: function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); },
      title: function (a, b) { return String(a.title || '').localeCompare(String(b.title || ''), 'ja'); },
      tempo: function (a, b) { return (b.tempo || 0) - (a.tempo || 0); },
    }[sortBy] || function () { return 0; };
    return out.sort(cmp);
  }
  function renderList() {
    var list = $('tcl-list');
    if (!list) return;
    var f = folders.find(function (x) { return x.id === folderSel; });
    var title = f ? '<span class="tcl-chip" style="font-size:14px;padding:2px 10px"><span class="fd" style="background:' + esc(f.color || '#3b82f6') + '"></span>' + esc(f.name) + '</span>'
      : (folderSel === '__unfiled__' ? '📄 未分類' : '📚 すべての楽譜');
    $('tcl-mh-title').innerHTML = title;
    var vis = visibleItems();
    $('tcl-mh-count').textContent = vis.length + ' 曲' + (query.trim() ? '（検索中）' : '');
    var acts = $('tcl-mh-acts');
    acts.innerHTML = f ? '<button type="button" class="tcl-b sm" data-fa="rename">✏ 名前・色</button><button type="button" class="tcl-b sm dng" data-fa="delete">🗑 フォルダ削除</button>' : '';
    acts.querySelectorAll('[data-fa]').forEach(function (b) { b.addEventListener('click', function () { folderAction(f.id, b.getAttribute('data-fa')); }); });

    if (!vis.length) {
      var msg = query.trim() ? ['🔍', '「' + esc(query.trim()) + '」に一致する楽譜はありません。']
        : folderSel === '__unfiled__' ? ['🗂', '未分類の楽譜はありません。すべてフォルダに整理されています。']
        : f ? ['📁', 'このフォルダはまだ空です。<br>楽譜のカードをここへドラッグするか、カードの「⋯」→「フォルダへ移動」で入れられます。']
        : ['🎸', 'まだ保存した楽譜がありません。<br>「✨ 新規作成」で作るか、いま開いている楽譜を「💾 上書き保存」してください。'];
      list.innerHTML = '<div class="tcl-empty"><div class="big">' + msg[0] + '</div>' + msg[1] + '</div>';
      return;
    }
    var st = S.ns && S.ns.state;
    var curId = st && st.score && st.score.cloudId;
    var linked = S.isLinked();
    var fmap = {};
    folders.forEach(function (x) { fmap[x.id] = x; });
    list.innerHTML = vis.map(function (it) {
      var fo = it.folderId && fmap[it.folderId];
      var ds = linked && S.docState ? S.docState('score', it.id) : null;
      var flag = ds && ds.error ? '<span class="tcl-warn" title="サーバーに保存できませんでした（大きすぎる可能性があります）">⚠ 同期できません</span>'
        : ds && ds.dirty ? '<span class="tcl-warn" title="まだほかの端末に送っていません">⏳ 未送信</span>' : '';
      var isCur = it.id === curId;
      var measures = it.measureCount || (it.score && it.score.measures ? it.score.measures.length : 0);
      return '<article class="tcl-card' + (isCur ? ' cur' : '') + '" role="listitem" data-id="' + esc(it.id) + '" draggable="true">' +
        '<button type="button" class="tcl-th" data-a="open" title="開いて編集する（ドラッグでフォルダへ移動）" aria-label="「' + esc(it.title) + '」を開く">' +
          (it.thumbSvg ? thumb(it.thumbSvg) : '<span class="ph">🎼</span>') +
          (isCur ? '<span class="tag">編集中</span>' : '') +
          '<span class="hov">✏ 開く</span>' +
        '</button>' +
        '<div class="tcl-cb"><div class="tcl-txt">' +
          '<div class="tcl-ti" title="' + esc(it.title) + '">' + esc(it.title || '無題のスコア') + '</div>' +
          '<div class="tcl-meta">' +
            (fo ? '<span class="tcl-chip"><span class="fd" style="background:' + esc(fo.color || '#3b82f6') + '"></span>' + esc(fo.name) + '</span>' : '<span class="tcl-chip">📄 未分類</span>') +
            '<span>♩=' + esc(it.tempo || 100) + '</span><span>' + measures + ' 小節</span>' +
            (it.composer ? '<span>👤 ' + esc(it.composer) + '</span>' : '') +
          '</div>' +
          '<div class="tcl-meta"><span title="最後に保存した日時">🕒 ' + esc(fmtDate(it.updatedAt)) + '</span>' +
            (it.deviceName ? '<span title="最後に保存した端末">💻 ' + esc(it.deviceName) + '</span>' : '') + flag + '</div>' +
        '</div>' +
        '<div class="tcl-acts">' +
          '<button type="button" class="tcl-b pri sm" data-a="open">✏ 開く</button>' +
          '<button type="button" class="tcl-b sm" data-a="view" title="制作したときの楽譜デザインのまま閲覧モードで開く">👁 閲覧</button>' +
          '<button type="button" class="tcl-b sm" data-a="online-share" title="リンクやQRコードで、スマホや別のPCに渡す">🔗 共有</button>' +
          '<button type="button" class="tcl-ic" data-a="more" aria-haspopup="menu" title="その他（フォルダ移動・書き出し・複製）" aria-label="その他の操作">⋯</button>' +
          '<button type="button" class="tcl-ic dng" data-a="del" title="この楽譜を削除" aria-label="「' + esc(it.title) + '」を削除">🗑</button>' +
        '</div></div>' +
      '</article>';
    }).join('');

    list.querySelectorAll('.tcl-card').forEach(function (card) {
      var id = card.getAttribute('data-id');
      card.addEventListener('click', function (e) {
        var b = e.target.closest('[data-a]');
        if (!b) return;
        var a = b.getAttribute('data-a');
        if (a === 'more') return openCardMenu(b, id);
        if (a === 'del') return confirmDelete(id);
        scoreAction(id, a);
      });
      card.addEventListener('dragstart', function (e) {
        card.classList.add('dragging');
        if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); }
      });
      card.addEventListener('dragend', function () {
        card.classList.remove('dragging');
        root.querySelectorAll('.tcl-f.drop').forEach(function (x) { x.classList.remove('drop'); });
      });
    });
  }

  // ───────────────────────── menus ─────────────────────────
  function closeMenu() {
    if (!menu) return;
    var m = menu; menu = null;
    m.el.remove();
    document.removeEventListener('mousedown', m.outside, true);
    window.removeEventListener('resize', closeMenu);
    if (m.anchor && document.contains(m.anchor)) m.anchor.focus({ preventScroll: true });
  }
  function openMenu(anchor, html, onPick) {
    if (menu && menu.anchor === anchor) return closeMenu();
    closeMenu();
    var m = el('<div class="tcl-menu" role="menu">' + html + '</div>');
    document.body.appendChild(m);
    var r = anchor.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
    var left = Math.min(Math.max(8, r.right - mw), window.innerWidth - mw - 8);
    var top = r.bottom + 6;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
    m.style.left = left + 'px'; m.style.top = top + 'px';
    var outside = function (e) { if (!m.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) closeMenu(); };
    document.addEventListener('mousedown', outside, true);
    window.addEventListener('resize', closeMenu);
    m.addEventListener('click', function (e) {
      var b = e.target.closest('[data-m]');
      if (!b) return;
      var v = b.getAttribute('data-m');
      closeMenu();
      onPick(v);
    });
    m.addEventListener('keydown', function (e) {
      var all = Array.prototype.slice.call(m.querySelectorAll('.mi'));
      var i = all.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); (all[i + 1] || all[0]).focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); (all[i - 1] || all[all.length - 1]).focus(); }
    });
    menu = { el: m, anchor: anchor, outside: outside };
    var first = m.querySelector('.mi');
    if (first) first.focus({ preventScroll: true });
  }
  function mi(v, icon, label, extra) {
    return '<button type="button" class="mi' + (extra && extra.cls ? ' ' + extra.cls : '') + '" role="menuitem" data-m="' + esc(v) + '"><span class="ic">' + icon + '</span><span>' + label + '</span>' + (extra && extra.hint ? '<span class="hint">' + extra.hint + '</span>' : '') + '</button>';
  }
  function openCardMenu(anchor, id) {
    var it = items.find(function (x) { return x.id === id; });
    if (!it) return;
    var cur = it.folderId && folders.some(function (f) { return f.id === it.folderId; }) ? it.folderId : '';
    var h = '<div class="mh">フォルダへ移動</div>';
    h += mi('mv:', '📄', '未分類', { hint: cur === '' ? '✓ ここ' : '' });
    folders.forEach(function (f) {
      h += mi('mv:' + f.id, '<span class="fd" style="background:' + esc(f.color || '#3b82f6') + '"></span>', esc(f.name), { hint: cur === f.id ? '✓ ここ' : '' });
    });
    h += mi('newf', '＋', '新しいフォルダを作る');
    h += '<hr><div class="mh">この楽譜を書き出す</div>';
    h += mi('exp-pdf', '🖨', 'PDF で保存');
    h += mi('exp-html', '📄', 'HTML 楽譜で保存', { hint: '再編集可' });
    h += mi('exp-png', '🖼', 'PNG 画像で保存');
    h += '<hr>';
    h += mi('online-share', '🔗', 'リンク・QRコードで共有');
    h += mi('dup', '⧉', '複製する');
    h += mi('del', '🗑', '削除する', { cls: 'dng' });
    openMenu(anchor, h, function (v) {
      if (v.indexOf('mv:') === 0) {
        var to = v.slice(3);
        if (to !== cur) moveTo(id, to || null);
        return;
      }
      if (v === 'newf') return press('lib-create-folder');
      if (v === 'del') return confirmDelete(id);
      scoreAction(id, v);
    });
  }
  function openExportMenu(anchor) {
    var h = '<div class="mh">いま開いている楽譜</div>';
    h += mi('lib-exp-html', '📄', 'HTML 楽譜 (.html)', { hint: '再編集可' });
    h += mi('lib-exp-png', '🖼', 'PNG 画像 (.png)');
    h += mi('lib-exp-svg', '📐', 'SVG 楽譜 (.svg)', { hint: '再編集可' });
    h += mi('lib-exp-pdf', '🖨', 'PDF で保存・印刷');
    h += '<hr>';
    h += mi('lib-online-sync', '🔗', 'リンク・QRコードで共有');
    openMenu(anchor, h, function (v) { press(v); });
  }

  // ───────────────────────── delete with confirmation + undo ─────────────────────────
  var cover = null, undoBox = null, undoTimer = null;
  function closeCover() { if (cover) { cover.remove(); cover = null; } }
  function confirmDelete(id) {
    var it = items.find(function (x) { return x.id === id; });
    if (!it) return;
    closeCover();
    cover = el('<div class="tcl-cover" role="presentation"><div class="tcl-confirm" role="alertdialog" aria-modal="true" aria-labelledby="tcl-cf-t">' +
      '<h4 id="tcl-cf-t">🗑 楽譜を削除しますか？</h4>' +
      '<p>「<b>' + esc(it.title || '無題のスコア') + '</b>」を一覧から削除します。' +
      (S.isLinked() ? '同期しているほかの端末からも削除されます。' : '') + '<br>削除した直後なら「元に戻す」で戻せます。</p>' +
      '<div class="row"><button type="button" class="tcl-b" data-c="no">キャンセル</button><button type="button" class="tcl-b dng fill" data-c="yes">削除する</button></div>' +
      '</div></div>');
    root.appendChild(cover);
    cover.addEventListener('mousedown', function (e) { if (e.target === cover) closeCover(); });
    cover.querySelector('[data-c="no"]').addEventListener('click', closeCover);
    cover.querySelector('[data-c="yes"]').addEventListener('click', function () { closeCover(); doDelete(it); });
    cover.querySelector('[data-c="no"]').focus();
  }
  async function doDelete(it) {
    var full = await S.cloud.getScore(it.id);
    await scoreAction(it.id, 'del');
    if (!full) return;
    showUndo('「' + (full.title || '無題のスコア') + '」を削除しました', async function () {
      var sc = S.ns.clone(full.score);
      sc.cloudId = full.id;
      sc.folderId = full.folderId || null;
      await S.cloud.saveScore(sc, full.viewMode || 'both', false);
      showAllInOld();
      press('lib-sync-now');
      schedule();
      toast('↩ 「' + (full.title || '無題のスコア') + '」を元に戻しました');
    });
  }
  function showUndo(text, fn) {
    if (undoBox) undoBox.remove();
    clearTimeout(undoTimer);
    undoBox = el('<div class="tcl-undo" role="status"><span></span><button type="button">↩ 元に戻す</button></div>');
    undoBox.firstChild.textContent = text;
    undoBox.querySelector('button').addEventListener('click', function () {
      undoBox.remove(); undoBox = null; clearTimeout(undoTimer);
      fn().catch(function (e) { toast('⚠ ' + (e && e.message || '元に戻せませんでした')); });
    });
    root.appendChild(undoBox);
    undoTimer = setTimeout(function () { if (undoBox) { undoBox.remove(); undoBox = null; } }, 8000);
  }

  // ───────────────────────── keyboard ─────────────────────────
  window.addEventListener('keydown', function (e) {
    if (!isOpen()) return;
    // Another dialog above the library (folder name, unsaved-changes check, sync) handles its own keys.
    var mb = $('modal-backdrop');
    if ((mb && !mb.classList.contains('hidden')) || document.querySelector('.tcs-back')) return;
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (menu) return closeMenu();
      if (cover) return closeCover();
      if (query) { var q = $('tcl-q'); q.value = ''; query = ''; $('tcl-q-clr').hidden = true; return renderList(); }
      press('library-close');
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.classList && e.target.classList.contains('tcl-f')) {
      e.preventDefault(); e.target.click();
    }
    if (e.key === '/' && document.activeElement && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
      e.preventDefault(); $('tcl-q').focus();
    }
  }, true);
  // While a menu is open, scrolling the list would leave it floating in the wrong place.
  document.addEventListener('scroll', function (e) { if (menu && !menu.el.contains(e.target)) closeMenu(); }, true);

  // Header button label: the window is now called 楽譜ライブラリ.
  function relabelHeader() {
    var b = $('btn-library');
    if (!b) return;
    var badge = b.querySelector('.lib-badge');
    if (b.firstChild && b.firstChild.nodeType === 3 && b.firstChild.textContent.indexOf('楽譜ライブラリ') < 0) {
      b.firstChild.textContent = '📚 楽譜ライブラリ ';
    }
    b.title = '保存した楽譜の一覧（楽譜ライブラリ）を開く・新しい楽譜を作る';
    if (!badge) return;
  }

  function start() {
    if (!mount()) return setTimeout(start, 200);
    relabelHeader();
    var back = $('library-backdrop');
    if (back && !back.classList.contains('hidden')) schedule();
  }
  S.ready.then(function () {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  });

  window.TabCraftLibraryUI = { refresh: schedule, open: function () { press('btn-library'); } };
})();
