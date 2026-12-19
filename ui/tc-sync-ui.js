/*!
 * TabCraft sync & device UI
 * - "☁ 同期" dialog: start syncing, add a device with a one-time code / QR, device list (rename, remove), leave.
 * - Share sheet: short link (server) or offline link (score packed into the URL), both with a locally generated QR.
 * Replaces the old device-registration and passphrase ("合言葉") dialogs. Requires ui/tc-cloud.js.
 */
(function () {
  'use strict';
  var S = window.TabCraftSync;
  if (!S) return;

  // ───────────────────────── utilities ─────────────────────────
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function el(html) { var t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }
  function fmtTime(ts) {
    if (!ts) return '—';
    var d = Date.now() - ts;
    if (d < 45000) return 'たった今';
    if (d < 3600000) return Math.round(d / 60000) + '分前';
    if (d < 86400000) return Math.round(d / 3600000) + '時間前';
    var dt = new Date(ts);
    return (dt.getMonth() + 1) + '/' + dt.getDate() + ' ' + String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
  }
  function fmtCode(c) { c = String(c || ''); return c.length === 8 ? c.slice(0, 4) + '-' + c.slice(4) : c; }
  var PLATFORM_ICON = { windows: '🖥', mac: '💻', linux: '🐧', iphone: '📱', ipad: '📲', android: '📱', 'desktop-app': '🎸', other: '🔹' };
  var PLATFORM_LABEL = { windows: 'Windows', mac: 'Mac', linux: 'Linux', iphone: 'iPhone', ipad: 'iPad', android: 'Android', 'desktop-app': 'デスクトップアプリ', other: 'その他' };

  function friendlyError(e) {
    if (!e) return 'エラーが発生しました';
    switch (e.code) {
      case 'STORAGE_NOT_CONFIGURED': return '同期サーバーの保存先がまだ設定されていません。管理者が Vercel で Upstash Redis を接続すると使えるようになります。';
      case 'NO_SERVER': return 'このページには同期サーバーがありません。';
      case 'INVALID_CODE': return 'コードが正しくないか、すでに使われています。もう一方の端末で新しいコードを表示してください。';
      case 'CODE_EXPIRED': return 'コードの有効期限（10分）が切れました。新しいコードを表示してください。';
      case 'TOO_MANY_DEVICES': return '同期できる端末数の上限に達しています。使っていない端末を外してください。';
      case 'RATE_LIMITED': return '短時間に操作が多すぎます。少し待ってからもう一度お試しください。';
      case 'DEVICE_REVOKED': return 'この端末は同期から外されています。';
      case 'NOT_FOUND': return '共有リンクが見つかりません（削除されたか期限切れです）。';
    }
    return e.message || 'エラーが発生しました';
  }

  function makeQrSvg(text, px) {
    if (!window.TcQR || !text) return '';
    for (var ecc of ['M', 'L']) {
      try {
        var q = window.TcQR(0, ecc);
        q.addData(text);
        q.make();
        var n = q.getModuleCount(), m = 4, size = n + m * 2, d = '';
        for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c)) d += 'M' + (c + m) + ' ' + (r + m) + 'h1v1h-1z';
        return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '" width="' + (px || 168) + '" height="' + (px || 168) +
          '" shape-rendering="crispEdges" role="img" aria-label="QRコード"><rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#0f172a"/></svg>';
      } catch (e) { /* too long for this level, try the next */ }
    }
    return '';
  }

  async function copyText(text, btn) {
    var ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
      var ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch (e2) {} ta.remove();
    }
    if (btn) { var t = btn.textContent; btn.textContent = ok ? '✓ コピーしました' : 'コピーできませんでした'; setTimeout(function () { btn.textContent = t; }, 1600); }
    return ok;
  }

  // ───────────────────────── styles ─────────────────────────
  var css = [
    '.tcs-back{position:fixed;inset:0;z-index:10050;background:var(--tc-backdrop,rgba(5,8,15,.62));display:flex;align-items:flex-start;justify-content:center;padding:6vh 14px 14px;overflow:auto;backdrop-filter:blur(3px)}',
    '.tcs-dlg{width:min(620px,100%);background:var(--tc-surface,#171c28);color:var(--tc-text,#e8edf5);border:1px solid var(--tc-line,#2a3245);border-radius:var(--tc-radius-xl,16px);box-shadow:var(--tc-shadow-l,0 24px 60px rgba(0,0,0,.5));font-family:var(--tc-font,"Segoe UI","Hiragino Kaku Gothic ProN","Meiryo",sans-serif);font-size:13.5px;line-height:1.55}',
    '.tcs-head{display:flex;align-items:center;gap:10px;padding:16px 18px 12px;border-bottom:1px solid var(--tc-line,#2a3245)}',
    '.tcs-head h2{margin:0;font-size:16px;font-weight:800;flex:1}',
    '.tcs-x{background:none;border:0;color:var(--tc-text-2,#9aa6ba);font-size:20px;cursor:pointer;border-radius:8px;width:32px;height:32px}',
    '.tcs-x:hover{background:var(--tc-surface-2,#20273a);color:var(--tc-text,#fff)}',
    '.tcs-body{padding:14px 18px 18px;display:flex;flex-direction:column;gap:12px}',
    '.tcs-card{background:var(--tc-surface-2,#1e2535);border:1px solid var(--tc-line,#2a3245);border-radius:var(--tc-radius-l,12px);padding:13px 14px}',
    '.tcs-card h3{margin:0 0 6px;font-size:13.5px;font-weight:800;display:flex;align-items:center;gap:8px}',
    '.tcs-muted{color:var(--tc-text-2,#9aa6ba);font-size:12.5px}',
    '.tcs-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
    '.tcs-in{flex:1;min-width:140px;height:36px;padding:0 11px;border-radius:9px;border:1px solid var(--tc-line-strong,#3a4459);background:var(--tc-sunken,#0f1420);color:var(--tc-text,#e8edf5);font:inherit}',
    '.tcs-in:focus{outline:2px solid var(--tc-accent,#3b82f6);outline-offset:0;border-color:transparent}',
    '.tcs-in.code{font-family:var(--tc-mono,ui-monospace,Consolas,monospace);font-size:18px;letter-spacing:.18em;text-transform:uppercase;text-align:center;max-width:220px}',
    '.tcs-btn{height:36px;padding:0 14px;border-radius:9px;border:1px solid var(--tc-line-strong,#3a4459);background:var(--tc-surface-3,#262f43);color:var(--tc-text,#e8edf5);font:inherit;font-weight:700;cursor:pointer;white-space:nowrap}',
    '.tcs-btn:hover{border-color:var(--tc-accent,#3b82f6)}',
    '.tcs-btn:disabled{opacity:.55;cursor:default}',
    '.tcs-btn.pri{background:var(--tc-accent,#3b82f6);border-color:transparent;color:var(--tc-accent-ink,#fff)}',
    '.tcs-btn.pri:hover{background:var(--tc-accent-strong,#2563eb)}',
    '.tcs-btn.dan{color:var(--tc-danger,#f87171)}',
    '.tcs-btn.dan:hover{border-color:var(--tc-danger,#f87171)}',
    '.tcs-btn.sm{height:28px;padding:0 10px;font-size:12px;border-radius:7px}',
    '.tcs-msg{display:none;padding:9px 12px;border-radius:9px;font-size:12.5px}',
    '.tcs-msg.err{display:block;background:var(--tc-danger-soft,rgba(248,113,113,.12));color:var(--tc-danger,#fca5a5);border:1px solid rgba(248,113,113,.35)}',
    '.tcs-msg.ok{display:block;background:var(--tc-ok-soft,rgba(16,185,129,.12));color:var(--tc-ok-text,#6ee7b7);border:1px solid var(--tc-ok-line,rgba(16,185,129,.35))}',
    '.tcs-status{display:flex;align-items:center;gap:10px}',
    '.tcs-dot{width:10px;height:10px;border-radius:50%;flex:none;background:#64748b}',
    '.tcs-dot.idle{background:#10b981;box-shadow:0 0 0 3px rgba(16,185,129,.18)}',
    '.tcs-dot.syncing{background:#3b82f6;animation:tcs-pulse 1s infinite}',
    '.tcs-dot.offline{background:#f59e0b}',
    '.tcs-dot.error,.tcs-dot.revoked{background:#ef4444}',
    '@keyframes tcs-pulse{50%{opacity:.35}}',
    '.tcs-pair{display:flex;gap:16px;align-items:center;flex-wrap:wrap}',
    '.tcs-code{font-family:var(--tc-mono,ui-monospace,Consolas,monospace);font-size:30px;font-weight:800;letter-spacing:.12em;color:var(--tc-accent-text,#93c5fd)}',
    '.tcs-qr{background:#fff;border-radius:10px;padding:6px;line-height:0;flex:none}',
    '.tcs-devs{display:flex;flex-direction:column;gap:6px;margin-top:4px}',
    '.tcs-dev{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:9px;background:var(--tc-sunken,#121826);border:1px solid var(--tc-line,#2a3245)}',
    '.tcs-dev .ic{font-size:18px;width:24px;text-align:center}',
    '.tcs-dev .nm{font-weight:700}',
    '.tcs-dev .meta{font-size:11.5px;color:var(--tc-text-2,#9aa6ba)}',
    '.tcs-badge{font-size:10.5px;font-weight:800;padding:1px 7px;border-radius:99px;background:var(--tc-accent-soft,rgba(59,130,246,.18));color:var(--tc-accent-text,#93c5fd)}',
    '.tcs-grow{flex:1;min-width:0}',
    '.tcs-or{display:flex;align-items:center;gap:10px;color:var(--tc-text-2,#9aa6ba);font-size:11.5px}',
    '.tcs-or:before,.tcs-or:after{content:"";flex:1;height:1px;background:var(--tc-line,#2a3245)}',
    '.tcs-url{font-family:var(--tc-mono,ui-monospace,Consolas,monospace);font-size:11.5px}',
    '.tcs-foot{font-size:11.5px;color:var(--tc-text-2,#8a96aa);line-height:1.6}',
    '.tcs-tabs{display:flex;gap:6px;margin-bottom:2px}',
    '#btn-account,.tcs-sync-btn{position:relative}',
    '.tcs-sync-btn .tcs-lbl{margin-left:5px}',
    '.tcs-sync-btn{font-size:14px}',
    '@media (max-width:1320px){.tcs-sync-btn .tcs-lbl{display:none}.tcs-sync-btn{width:30px;padding:0 !important}}',
    '.tcs-st-idle::after,.tcs-st-syncing::after,.tcs-st-offline::after,.tcs-st-error::after,.tcs-st-revoked::after{content:"";position:absolute;top:2px;right:2px;width:8px;height:8px;border-radius:50%;border:2px solid var(--tc-surface,#171c28)}',
    '.tcs-st-idle::after{background:#10b981}',
    '.tcs-st-syncing::after{background:#3b82f6;animation:tcs-pulse 1s infinite}',
    '.tcs-st-offline::after{background:#f59e0b}',
    '.tcs-st-error::after,.tcs-st-revoked::after{background:#ef4444}',
    '@media (max-width:560px){.tcs-back{padding:0}.tcs-dlg{border-radius:0;min-height:100%}.tcs-code{font-size:26px}}',
  ].join('\n');
  var style = document.createElement('style');
  style.id = 'tc-sync-style';
  style.textContent = css;
  document.head.appendChild(style);

  // ───────────────────────── dialog shell ─────────────────────────
  var current = null;
  function openDialog(title, bodyEl, onClose) {
    closeDialog();
    var back = el('<div class="tcs-back" role="presentation"><div class="tcs-dlg" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' +
      '<div class="tcs-head"><h2>' + esc(title) + '</h2><button type="button" class="tcs-x" aria-label="閉じる">✕</button></div></div></div>');
    var dlg = back.firstElementChild;
    dlg.appendChild(bodyEl);
    back.addEventListener('mousedown', function (e) { if (e.target === back) closeDialog(); });
    dlg.querySelector('.tcs-x').addEventListener('click', closeDialog);
    document.body.appendChild(back);
    current = { back: back, onClose: onClose };
    var first = dlg.querySelector('input,button.pri');
    if (first) setTimeout(function () { first.focus(); }, 30);
    return dlg;
  }
  function closeDialog() {
    if (!current) return;
    var c = current; current = null;
    c.back.remove();
    if (c.onClose) try { c.onClose(); } catch (e) {}
  }
  // Esc closes the dialog; while it is open the editor's shortcuts must not fire.
  window.addEventListener('keydown', function (e) {
    if (!current) return;
    if (e.key === 'Escape') { e.preventDefault(); closeDialog(); }
    e.stopImmediatePropagation();
  }, true);
  function showMsg(box, kind, text) { box.className = 'tcs-msg ' + kind; box.textContent = text; }
  function hideMsg(box) { box.className = 'tcs-msg'; box.textContent = ''; }
  async function busy(btn, label, fn) {
    var t = btn.textContent; btn.disabled = true; btn.textContent = label;
    try { return await fn(); } finally { btn.disabled = false; btn.textContent = t; }
  }

  // ───────────────────────── sync & devices dialog ─────────────────────────
  var pairState = null; // { code, expiresAt, timer }
  function openSync(opts) {
    opts = opts || {};
    var body = el('<div class="tcs-body"></div>');
    openDialog('☁ 端末と同期', body, function () { if (pairState && pairState.timer) clearInterval(pairState.timer); pairState = null; offStatus(); });
    var offStatus = S.on('status', function () { if (current) refreshStatus(); });
    render();

    function render() {
      body.innerHTML = '';
      var cloud = S.cloud, prof = cloud.getDeviceProfile(), stats = S.localStats();
      body.appendChild(el('<div class="tcs-msg" id="tcs-msg"></div>'));
      if (opts.notice) { showMsg($('tcs-msg'), opts.notice.kind, opts.notice.text); opts.notice = null; }

      // this device
      var me = el('<div class="tcs-card"><h3>💻 この端末</h3>' +
        '<form class="tcs-row" id="tcs-name-form"><input class="tcs-in" id="tcs-name" maxlength="40" value="' + esc(prof.deviceName) + '" aria-label="端末名" />' +
        '<button class="tcs-btn" type="submit">名前を保存</button></form>' +
        '<div class="tcs-muted" style="margin-top:7px">楽譜 ' + stats.scores + ' 曲・フォルダ ' + stats.folders + ' 個をこの端末の中（' + esc(stats.backend) + '）に保存しています。ネットにつながっていなくても使えます。</div></div>');
      body.appendChild(me);
      me.querySelector('form').addEventListener('submit', async function (e) {
        e.preventDefault();
        var v = $('tcs-name').value.trim();
        if (!v) return showMsg($('tcs-msg'), 'err', '端末名を入力してください');
        try { await cloud.updateDeviceName(v); showMsg($('tcs-msg'), 'ok', '端末名を「' + v + '」にしました'); refreshAppHeader(); if (S.isLinked()) loadDevices(); }
        catch (err) { showMsg($('tcs-msg'), 'err', friendlyError(err)); }
      });

      if (!S.isLinked()) renderUnlinked(); else renderLinked();

      body.appendChild(el('<div class="tcs-foot">同期は TabCraft 自身のサーバーだけを使います（アカウント・パスワード不要）。端末ごとに秘密の鍵が発行され、外した端末は二度と同期できません。</div>'));
    }

    function renderUnlinked() {
      var st = S.status();
      if (st.state === 'revoked' && st.error) showMsg($('tcs-msg'), 'err', st.error);
      var start = el('<div class="tcs-card"><h3>✨ この端末で同期を始める</h3>' +
        '<div class="tcs-muted" style="margin-bottom:9px">この端末の楽譜を同期ライブラリにまとめます。あとから表示される「接続コード」を別の端末で入力すると、同じ楽譜が自動で同期されます。</div>' +
        '<button class="tcs-btn pri" id="tcs-start" type="button">☁ 同期を始める</button></div>');
      var join = el('<div class="tcs-card"><h3>🔗 ほかの端末の同期に参加する</h3>' +
        '<div class="tcs-muted" style="margin-bottom:9px">同期中の端末で「端末を追加」を押すと表示される 8 文字のコードを入力するか、その QR コードをこの端末のカメラで読み取ってください。</div>' +
        '<form class="tcs-row" id="tcs-join-form"><input class="tcs-in code" id="tcs-code" maxlength="9" placeholder="XXXX-XXXX" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" aria-label="接続コード" />' +
        '<button class="tcs-btn pri" type="submit">参加する</button></form></div>');
      body.appendChild(start);
      body.appendChild(el('<div class="tcs-or">または</div>'));
      body.appendChild(join);
      if (opts.code) { $('tcs-code').value = fmtCode(opts.code); }
      $('tcs-code').addEventListener('input', function (e) {
        var v = e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 8);
        e.target.value = v.length > 4 ? v.slice(0, 4) + '-' + v.slice(4) : v;
      });
      $('tcs-start').addEventListener('click', function (e) {
        var btn = e.currentTarget;
        busy(btn, '準備中...', async function () {
          hideMsg($('tcs-msg'));
          try {
            await S.createLibrary($('tcs-name').value.trim());
            opts.autoPair = true;
            opts.notice = { kind: 'ok', text: '同期を始めました。下の「接続コード」をほかの端末で入力してください。' };
            render();
          } catch (err) { showMsg($('tcs-msg'), 'err', friendlyError(err)); }
        });
      });
      $('tcs-join-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var code = $('tcs-code').value.replace(/[^0-9A-Za-z]/g, '');
        if (code.length !== 8) return showMsg($('tcs-msg'), 'err', '8 文字のコードを入力してください');
        var btn = e.currentTarget.querySelector('button');
        busy(btn, '接続中...', async function () {
          hideMsg($('tcs-msg'));
          try {
            var res = await S.joinWithCode(code, $('tcs-name').value.trim());
            opts.code = null;
            opts.notice = { kind: 'ok', text: '参加しました（' + res.devices.length + ' 台で同期中）。楽譜はこれから自動で同期されます。' };
            render();
            refreshApp();
          } catch (err) { showMsg($('tcs-msg'), 'err', friendlyError(err)); }
        });
      });
    }

    function renderLinked() {
      var status = el('<div class="tcs-card"><div class="tcs-status"><span class="tcs-dot" id="tcs-dot"></span>' +
        '<div class="tcs-grow"><div style="font-weight:800" id="tcs-st-title"></div><div class="tcs-muted" id="tcs-st-sub"></div></div>' +
        '<button class="tcs-btn" id="tcs-now" type="button">⟳ 今すぐ同期</button></div></div>');
      body.appendChild(status);
      $('tcs-now').addEventListener('click', function (e) {
        busy(e.currentTarget, '同期中...', async function () {
          var r = await S.syncNow();
          if (r && r.ok) { refreshApp(); loadDevices(); }
        });
      });
      refreshStatus();

      var pair = el('<div class="tcs-card"><h3>➕ 端末を追加</h3><div id="tcs-pair">' +
        '<div class="tcs-muted" style="margin-bottom:9px">追加したい端末で TabCraft を開き「☁ 同期」→「ほかの端末の同期に参加する」にコードを入力するか、スマホのカメラで QR コードを読み取ってください。コードは 10 分間・1 回だけ使えます。</div>' +
        '<button class="tcs-btn pri" id="tcs-pair-btn" type="button">接続コードを表示</button></div></div>');
      body.appendChild(pair);
      $('tcs-pair-btn').addEventListener('click', showPairCode);
      if (opts.autoPair) { opts.autoPair = false; showPairCode(); }

      var devs = el('<div class="tcs-card"><h3>📋 同期中の端末</h3><div class="tcs-devs" id="tcs-devs"><div class="tcs-muted">読み込み中...</div></div></div>');
      body.appendChild(devs);
      loadDevices();

      var leave = el('<div class="tcs-card"><h3>🚪 この端末の同期をやめる</h3>' +
        '<div class="tcs-row"><div class="tcs-muted tcs-grow">楽譜はこの端末に残ります。ほかの端末の楽譜も消えません。</div>' +
        '<button class="tcs-btn dan" id="tcs-leave" type="button">同期をやめる</button></div></div>');
      body.appendChild(leave);
      $('tcs-leave').addEventListener('click', function (e) {
        var btn = e.currentTarget;
        if (btn.dataset.confirm !== '1') { btn.dataset.confirm = '1'; btn.textContent = 'もう一度押すと同期をやめます'; return; }
        busy(btn, '処理中...', async function () {
          try { await S.leave(); opts.notice = { kind: 'ok', text: 'この端末の同期をやめました。楽譜はこの端末に残っています。' }; render(); }
          catch (err) { showMsg($('tcs-msg'), 'err', friendlyError(err)); }
        });
      });
    }

    async function showPairCode() {
      var box = $('tcs-pair');
      if (!box) return;
      box.innerHTML = '<div class="tcs-muted">コードを発行しています...</div>';
      try {
        var res = await S.createPairCode();
        if (!$('tcs-pair')) return;
        var url = S.pairUrl(res.code);
        box.innerHTML = '<div class="tcs-pair"><div class="tcs-qr">' + makeQrSvg(url, 150) + '</div>' +
          '<div class="tcs-grow"><div class="tcs-muted">接続コード</div><div class="tcs-code" id="tcs-code-big">' + esc(fmtCode(res.code)) + '</div>' +
          '<div class="tcs-muted" id="tcs-ttl"></div><div class="tcs-row" style="margin-top:8px">' +
          '<button class="tcs-btn sm" id="tcs-copy-pair" type="button">🔗 参加用リンクをコピー</button>' +
          '<button class="tcs-btn sm" id="tcs-new-pair" type="button">新しいコード</button></div></div></div>';
        $('tcs-copy-pair').addEventListener('click', function (e) { copyText(url, e.currentTarget); });
        $('tcs-new-pair').addEventListener('click', showPairCode);
        if (pairState && pairState.timer) clearInterval(pairState.timer);
        pairState = { code: res.code, expiresAt: res.expiresAt, devCount: null };
        var tick = function () {
          var ttl = $('tcs-ttl');
          if (!ttl) { clearInterval(pairState.timer); return; }
          var left = Math.max(0, Math.round((res.expiresAt - Date.now()) / 1000));
          ttl.textContent = left > 0 ? 'あと ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') + ' 有効' : '期限切れです。「新しいコード」を押してください';
          if (left <= 0) { clearInterval(pairState.timer); $('tcs-code-big').style.opacity = '.35'; }
        };
        tick();
        pairState.timer = setInterval(tick, 1000);
        // Watch for the new device so the list updates by itself.
        pairState.poll = setInterval(function () {
          if (!current || !$('tcs-pair')) { clearInterval(pairState && pairState.poll); return; }
          loadDevices(true);
        }, 4000);
      } catch (err) {
        box.innerHTML = '';
        box.appendChild(el('<div class="tcs-msg err">' + esc(friendlyError(err)) + '</div>'));
        if (!S.isLinked()) render();
      }
    }

    var lastDevCount = null;
    async function loadDevices(quiet) {
      var list = $('tcs-devs');
      if (!list) return;
      try {
        var res = await S.listDevices();
        if (!$('tcs-devs')) return;
        if (quiet && lastDevCount !== null && res.devices.length > lastDevCount) {
          showMsg($('tcs-msg'), 'ok', '新しい端末がつながりました 🎉');
          var big = $('tcs-code-big'); if (big) { big.style.opacity = '.35'; big.title = '使用済み'; }
        }
        if (quiet && lastDevCount === res.devices.length) return;
        lastDevCount = res.devices.length;
        list.innerHTML = '';
        res.devices.forEach(function (d) {
          var row = el('<div class="tcs-dev"><span class="ic">' + (PLATFORM_ICON[d.platform] || '🔹') + '</span>' +
            '<div class="tcs-grow"><div><span class="nm">' + esc(d.name) + '</span> ' + (d.current ? '<span class="tcs-badge">この端末</span>' : '') + '</div>' +
            '<div class="meta">' + esc(PLATFORM_LABEL[d.platform] || '') + '・最終アクセス ' + esc(fmtTime(d.lastSeenAt)) + '・追加 ' + esc(fmtTime(d.createdAt)) + '</div></div>' +
            '<button class="tcs-btn sm" data-a="rename" type="button">名前変更</button>' +
            (d.current ? '' : '<button class="tcs-btn sm dan" data-a="remove" type="button">外す</button>') + '</div>');
          row.querySelector('[data-a=rename]').addEventListener('click', async function () {
            var n = window.prompt('新しい端末名', d.name);
            if (!n || !n.trim()) return;
            try { await S.renameDevice(d.id, n.trim()); if (d.current) { var f = $('tcs-name'); if (f) f.value = n.trim(); refreshAppHeader(); } lastDevCount = null; loadDevices(); }
            catch (err) { showMsg($('tcs-msg'), 'err', friendlyError(err)); }
          });
          var rm = row.querySelector('[data-a=remove]');
          if (rm) rm.addEventListener('click', async function (e) {
            var btn = e.currentTarget;
            if (btn.dataset.confirm !== '1') { btn.dataset.confirm = '1'; btn.textContent = '本当に外す'; return; }
            try { await S.removeDevice(d.id); showMsg($('tcs-msg'), 'ok', '「' + d.name + '」を同期から外しました。その端末の楽譜はその端末に残ります。'); lastDevCount = null; loadDevices(); }
            catch (err) { showMsg($('tcs-msg'), 'err', friendlyError(err)); }
          });
          list.appendChild(row);
        });
      } catch (err) {
        if (!S.isLinked()) { render(); return; }
        list.innerHTML = '<div class="tcs-muted">端末一覧を取得できません: ' + esc(friendlyError(err)) + '</div>';
      }
    }

    function refreshStatus() {
      var dot = $('tcs-dot');
      if (!S.isLinked()) { if (dot) render(); return; }
      if (!dot) return;
      var st = S.status();
      dot.className = 'tcs-dot ' + st.state;
      var titles = { idle: '同期済み', syncing: '同期中...', offline: 'オフライン（つながったら自動で同期します）', error: '同期でエラーが発生しました', local: '同期していません' };
      $('tcs-st-title').textContent = titles[st.state] || st.state;
      var sub = '最終同期 ' + fmtTime(st.lastSyncAt);
      if (st.pending) sub += '・未送信 ' + st.pending + ' 件';
      if (st.rejected) sub += '・大きすぎて送れなかった楽譜 ' + st.rejected + ' 件';
      if (st.error && st.state !== 'idle') sub += '・' + st.error;
      $('tcs-st-sub').textContent = sub;
    }
  }

  // ───────────────────────── share sheet ─────────────────────────
  async function openShare(score, viewMode) {
    if (!score) return;
    var title = score.title || '無題のスコア';
    var body = el('<div class="tcs-body"></div>');
    openDialog('🔗 「' + title + '」をほかの端末で開く', body);
    body.innerHTML =
      '<div class="tcs-msg" id="tcs-msg"></div>' +
      (S.isLinked()
        ? '<div class="tcs-card"><h3>☁ 同期中の端末へ</h3><div class="tcs-row"><div class="tcs-muted tcs-grow">保存（Ctrl+S）すると同期中のすべての端末に自動で届きます。</div><button class="tcs-btn" id="tcs-goto-sync" type="button">端末一覧</button></div></div>'
        : '<div class="tcs-card"><h3>☁ 自分の端末どうしで常に同期</h3><div class="tcs-row"><div class="tcs-muted tcs-grow">「同期」を始めると、保存した楽譜がスマホや別の PC に自動で届きます。</div><button class="tcs-btn" id="tcs-goto-sync" type="button">同期の設定</button></div></div>') +
      '<div class="tcs-card"><h3>🔗 共有リンク（短い URL・1 年間有効）</h3><div id="tcs-short">' +
      (S.isLinked()
        ? '<div class="tcs-muted" style="margin-bottom:9px">この楽譜のコピーを同期サーバーに置き、短いリンクと QR コードを作ります。リンクを知っている人は誰でも開けます。</div><button class="tcs-btn pri" id="tcs-mk-short" type="button">共有リンクを作成</button>'
        : '<div class="tcs-muted">短い共有リンクは同期を始めた端末で作れます。下の「データ入りリンク」はいつでも使えます。</div>') +
      '</div></div>' +
      '<div class="tcs-card"><h3>📦 データ入りリンク（サーバー不要）</h3><div class="tcs-muted" style="margin-bottom:9px">楽譜データそのものを圧縮して URL に入れます。LINE やメールで送って開くだけ。</div><div id="tcs-long" class="tcs-muted">作成中...</div></div>' +
      '<div class="tcs-card"><h3>📂 受け取ったリンク・コードを開く</h3><form class="tcs-row" id="tcs-open-form"><input class="tcs-in" id="tcs-open-in" placeholder="共有 URL または復元コードを貼り付け" /><button class="tcs-btn" type="submit">開く</button></form></div>';

    $('tcs-goto-sync').addEventListener('click', function () { openSync(); });
    var mk = $('tcs-mk-short');
    if (mk) mk.addEventListener('click', function (e) {
      busy(e.currentTarget, '作成中...', async function () {
        try {
          var r = await S.createShare(S.ns && S.ns.clone ? S.ns.clone(score) : score, viewMode);
          $('tcs-short').innerHTML = linkBlock(r.url, 'short') + '<div class="tcs-muted" style="margin-top:6px">有効期限: ' + esc(new Date(r.expiresAt).toLocaleDateString()) + '</div>';
          wireLink('short', r.url);
        } catch (err) { showMsg($('tcs-msg'), 'err', friendlyError(err)); }
      });
    });

    try {
      var r = await S.cloud.createShareLinkAndCode(score, viewMode);
      var url = S.appBaseUrl() + '#online=' + encodeURIComponent(r.code);
      if ($('tcs-long')) {
        $('tcs-long').className = '';
        $('tcs-long').innerHTML = linkBlock(url, 'long', url.length > 900 ? 'データが大きいため QR コードは省略しました（URL を送るか、上の短い共有リンクを使ってください）' : '');
        wireLink('long', url);
      }
    } catch (err) { if ($('tcs-long')) $('tcs-long').textContent = 'リンクを作成できませんでした'; }

    $('tcs-open-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var v = $('tcs-open-in').value.trim();
      if (!v) return;
      if (openIncoming(v)) closeDialog();
      else showMsg($('tcs-msg'), 'err', '共有 URL または復元コードを貼り付けてください（旧方式の合言葉は使えなくなりました）');
    });

    function linkBlock(u, key, noQrNote) {
      var qr = noQrNote ? '' : makeQrSvg(u, 132);
      return '<div class="tcs-pair">' + (qr ? '<div class="tcs-qr">' + qr + '</div>' : '') +
        '<div class="tcs-grow"><div class="tcs-row"><input class="tcs-in tcs-url" readonly id="tcs-url-' + key + '" value="' + esc(u) + '" />' +
        '<button class="tcs-btn pri" type="button" id="tcs-copy-' + key + '">コピー</button></div>' +
        (noQrNote ? '<div class="tcs-muted" style="margin-top:6px">' + esc(noQrNote) + '</div>' : '<div class="tcs-muted" style="margin-top:6px">スマホのカメラで QR コードを読み取っても開けます。</div>') +
        (navigator.share ? '<button class="tcs-btn sm" style="margin-top:6px" type="button" id="tcs-native-' + key + '">📤 ほかのアプリで送る</button>' : '') +
        '</div></div>';
    }
    function wireLink(key, u) {
      $('tcs-copy-' + key).addEventListener('click', function (e) { copyText(u, e.currentTarget); });
      $('tcs-url-' + key).addEventListener('focus', function (e) { e.target.select(); });
      var ns = $('tcs-native-' + key);
      if (ns) ns.addEventListener('click', function () { navigator.share({ title: title + ' — TabCraft', url: u }).catch(function () {}); });
    }
  }

  // ───────────────────────── incoming links (#share= / #pair= / pasted codes) ─────────────────────────
  function openIncoming(v) {
    var m = v.match(/[#?&]share=([A-Za-z0-9_-]{6,40})/);
    if (m) { location.hash = '#share=' + m[1]; return true; }
    m = v.match(/[#?&](?:online|s)=([^&\s]+)/);
    if (m) { location.hash = '#online=' + m[1]; return true; }
    if (/^(z|u)\.[A-Za-z0-9_-]+$/.test(v)) { location.hash = '#online=' + encodeURIComponent(v); return true; }
    if (/^[A-Za-z0-9_-]{11}$/.test(v)) { location.hash = '#share=' + v; return true; }
    m = v.match(/[#?&]pair=([0-9A-Za-z-]{8,9})/);
    if (m) { openSync({ code: m[1].replace(/-/g, '') }); return false; }
    return false;
  }

  // The app imports "#online=<code>" links by itself (on start and on hashchange). A "#share=<id>"
  // link is fetched here and handed over to the app in that form.
  var appStarted = false;
  function whenAppStarted(fn) {
    if (appStarted) return fn();
    var tries = 0;
    var t = setInterval(function () {
      // The app fills the library counter once its startup has finished.
      if ((document.getElementById('lib-count') || {}).textContent !== '0' || ++tries > 30) {
        clearInterval(t); appStarted = true; setTimeout(fn, 300);
      }
    }, 200);
  }
  async function handleHash() {
    var h = String(location.hash || '');
    var m = h.match(/[#&]pair=([0-9A-Za-z-]{8,9})/);
    if (m) {
      var code = m[1].replace(/-/g, '').toUpperCase();
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      whenAppStarted(function () {
        if (S.isLinked()) openSync({ notice: { kind: 'err', text: 'この端末はすでに同期中です。別の同期に参加するには、先に「同期をやめる」を押してください。' } });
        else openSync({ code: code });
      });
      return;
    }
    m = h.match(/[#&]share=([A-Za-z0-9_-]{6,40})/);
    if (m) {
      var id = m[1];
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      try {
        var sh = await S.fetchShare(id);
        var code2 = await S.cloud.compressObjToCode({ type: 'tabcraft_single', v: 2, ts: Date.now(), viewMode: sh.viewMode || 'both', score: sh.score });
        whenAppStarted(function () { location.hash = '#online=' + encodeURIComponent(code2); });
      } catch (err) {
        whenAppStarted(function () { openShareError(err); });
      }
    }
  }
  function openShareError(err) {
    var body = el('<div class="tcs-body"><div class="tcs-msg err">' + esc(friendlyError(err)) + '</div></div>');
    openDialog('🔗 共有リンク', body);
  }
  window.addEventListener('hashchange', handleHash);
  handleHash();

  // ───────────────────────── take over the app's old entry points ─────────────────────────
  function refreshApp() { try { window.dispatchEvent(new Event('focus')); } catch (e) {} }
  function refreshAppHeader() {
    var p = S.cloud.getDeviceProfile();
    ['btn-account', 'lib-account-btn'].forEach(function (id) {
      var b = $(id);
      if (b) b.textContent = id === 'btn-account' ? '💻 ' + p.deviceName : '💻 ' + p.deviceName + ' (登録済)';
    });
    updateAccountButton();
  }
  function closeLibrary() {
    var lb = $('library-backdrop');
    if (lb && !lb.classList.contains('hidden')) { var c = $('library-close'); if (c) c.click(); }
  }
  function currentScore() {
    var st = S.ns && S.ns.state;
    return st ? { score: st.score, mode: (st.view && st.view.mode) || 'both' } : null;
  }
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('#btn-account,#lib-account-btn,#btn-online-sync,#lib-online-sync,#device-online-sync-btn,.lib-item [data-act="online-share"]') : null;
    if (!t || !S.cloud) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (t.id === 'btn-account' || t.id === 'lib-account-btn') { closeLibrary(); openSync(); return; }
    if (t.matches('[data-act="online-share"]')) {
      var id = t.closest('.lib-item').getAttribute('data-id');
      S.cloud.getScore(id).then(function (item) { if (item) { closeLibrary(); openShare(S.ns.clone(item.score), item.viewMode || 'both'); } });
      return;
    }
    closeLibrary();
    var cur = currentScore();
    if (cur && cur.score) openShare(S.ns.clone(cur.score), cur.mode);
  }, true);

  // Header: an always-visible "☁ 同期" button (the device button is hidden on narrow screens),
  // plus a status dot on both.
  function mountSyncButton() {
    var right = document.querySelector('.topbar .top-right');
    if (!right) return setTimeout(mountSyncButton, 300);
    if ($('tcs-sync-btn')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'tcs-sync-btn';
    btn.className = 'btn tc-skip tcs-sync-btn';
    btn.innerHTML = '☁<span class="tcs-lbl">同期</span>';
    btn.addEventListener('click', function () { openSync(); });
    right.insertBefore(btn, right.firstChild);
    updateAccountButton();
  }
  function updateAccountButton() {
    var st = S.status();
    var cls = st.linked ? 'tcs-st-' + st.state : (st.state === 'revoked' ? 'tcs-st-revoked' : '');
    var label = st.linked ? '同期: ' + ({ idle: '同期済み', syncing: '同期中', offline: 'オフライン', error: 'エラー' }[st.state] || '') + '（最終同期 ' + fmtTime(st.lastSyncAt) + '）' : 'この端末の名前・ほかの端末との同期（いまは同期していません）';
    [$('btn-account'), $('tcs-sync-btn')].forEach(function (b) {
      if (!b) return;
      ['local', 'idle', 'syncing', 'offline', 'error', 'revoked'].forEach(function (k) { b.classList.remove('tcs-st-' + k); });
      if (cls) b.classList.add(cls);
      b.title = label;
    });
    var sb = $('tcs-sync-btn');
    if (sb) sb.setAttribute('aria-label', label);
  }
  S.on('status', updateAccountButton);
  S.on('unlinked', function (d) {
    if (d && d.reason === 'revoked' && !current) {
      openSync({ notice: { kind: 'err', text: 'この端末はほかの端末から同期を外されました。楽譜はこの端末に残っています。' } });
    }
  });
  // The app rewrites the device button's text and title; put the status back afterwards.
  var mo = new MutationObserver(function () { updateAccountButton(); });
  function watchButton() {
    var b = $('btn-account');
    if (!b) return setTimeout(watchButton, 300);
    mo.observe(b, { childList: true, characterData: true, subtree: true });
    updateAccountButton();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { mountSyncButton(); watchButton(); });
  else { mountSyncButton(); watchButton(); }
  setInterval(updateAccountButton, 30000);

  window.TabCraftSyncUI = { openSync: openSync, openShare: openShare, close: closeDialog };
})();
