/* TabCraft — cloud.js
 * マイ楽譜クラウド保管庫 (IndexedDB + LocalStorage) ＆
 * 「制作時の楽譜デザインのまま見られる」保存・エクスポート (HTML楽譜 / SVG楽譜 / PNG画像 / Googleドライブ保存対応)
 */
(function () {
  'use strict';
  const GT = (window.GT = window.GT || {});
  const Cloud = (GT.Cloud = {});

  const DB_NAME = 'TabCraftCloudDB';
  const STORE_NAME = 'scores';
  const LS_FALLBACK_KEY = 'tabcraft_cloud_scores_v1';
  const LS_DELETED_KEY = 'tabcraft_cloud_deleted_v1';
  const LS_ACTIVE_TS_KEY = 'tabcraft_active_updated_at_v1';
  const SYNC_API_URL = 'http://127.0.0.1:49188/api/cloud';

  // SVG単体やHTML単体で開いても制作時と100%同じ楽譜デザインになる埋め込みCSS
  const SCORE_EMBED_CSS = `
    .sl { stroke: #334155; stroke-width: 1; }
    .bl { stroke: #0f172a; stroke-width: 1.3; }
    .blk { stroke: #0f172a; stroke-width: 4; }
    .ll { stroke: #334155; stroke-width: 1.1; }
    .stem { stroke: #0f172a; stroke-width: 1.3; }
    .beam, .flag, .nh, .markf, .rest { fill: #0f172a; }
    .nho { fill: none; stroke: #0f172a; stroke-width: 1.7; }
    .rest { font: 16px "Bravura", "Noto Music", "Segoe UI Symbol", serif; text-anchor: middle; }
    .clef { font: 48px "Bravura", "Noto Music", "Segoe UI Symbol", serif; fill: #0f172a; }
    .tabclef { font: 800 14px "Arial Black", Impact, sans-serif; fill: #1e293b; text-anchor: middle; }
    .tsig { font: 800 20px "Times New Roman", Georgia, serif; fill: #0f172a; text-anchor: middle; }
    .tsigt { font: 800 22px "Times New Roman", Georgia, serif; fill: #0f172a; text-anchor: middle; }
    .acc { font: 15px "Segoe UI Symbol", "Apple Symbols", serif; fill: #0f172a; }
    .fbg { fill: #ffffff; }
    .fret { font: 700 12px "Segoe UI", Arial, sans-serif; fill: #0f172a; text-anchor: middle; }
    .arc { fill: none; stroke: #0f172a; stroke-width: 1.35; }
    .lnk { stroke: #0f172a; stroke-width: 1.4; }
    .dash { stroke: #334155; stroke-width: 1.2; stroke-dasharray: 4 3; }
    .vib { fill: none; stroke: #0f172a; stroke-width: 1.3; }
    .mark { fill: none; stroke: #0f172a; stroke-width: 1.5; }
    .lbl { font: italic 700 10.5px Georgia, serif; fill: #1e293b; text-anchor: middle; }
    .lane { font: italic 700 10.5px Georgia, serif; fill: #0f172a; }
    .tup { font: italic 700 12px Georgia, serif; fill: #0f172a; text-anchor: middle; }
    .title { font: 800 26px "Segoe UI", "Hiragino Kaku Gothic ProN", sans-serif; fill: #0f172a; text-anchor: middle; }
    .sub { font: 500 13px "Segoe UI", sans-serif; fill: #475569; text-anchor: middle; }
    .tempo { font: 700 13px "Segoe UI", sans-serif; fill: #0f172a; }
    .info { font: 600 11.5px "Segoe UI", sans-serif; fill: #475569; }
    .mnum { font: italic 600 10.5px Georgia, serif; fill: #64748b; }
    .sectbg { fill: #f1f5f9; stroke: #334155; stroke-width: 1.1; rx: 3; }
    .sect { font: 800 11.5px "Segoe UI", sans-serif; fill: #0f172a; }
    .chord { font: 800 13px "Segoe UI", Arial, sans-serif; fill: #1d4ed8; }
    .btext { font: italic 600 11px "Segoe UI", sans-serif; fill: #475569; }
    .over { fill: rgba(239, 68, 68, 0.08); stroke: #ef4444; stroke-dasharray: 4 3; }
    .overt { font: 700 10px sans-serif; fill: #dc2626; }
  `;
  Cloud.SCORE_EMBED_CSS = SCORE_EMBED_CSS;

  function openDB() {
    return new Promise(resolve => {
      if (!window.indexedDB) {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = e => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  }

  function readFallbackMap() {
    try {
      const raw = localStorage.getItem(LS_FALLBACK_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function writeFallbackMap(map) {
    try {
      localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(map));
    } catch (e) {}
  }

  function readDeletedMap() {
    try {
      const raw = localStorage.getItem(LS_DELETED_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function writeDeletedMap(map) {
    try {
      localStorage.setItem(LS_DELETED_KEY, JSON.stringify(map));
    } catch (e) {}
  }

  Cloud.getActiveUpdatedAt = function () {
    try {
      return parseInt(localStorage.getItem(LS_ACTIVE_TS_KEY), 10) || 0;
    } catch (e) {
      return 0;
    }
  };

  Cloud.setActiveUpdatedAt = function (ts) {
    try {
      localStorage.setItem(LS_ACTIVE_TS_KEY, String(ts || Date.now()));
    } catch (e) {}
  };

  async function readLocalDBItems() {
    const db = await openDB();
    let items = [];
    if (db) {
      items = await new Promise(resolve => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      });
    }
    const fallback = readFallbackMap();
    const deleted = readDeletedMap();
    const map = {};
    Object.values(fallback).forEach(x => {
      if (x && x.id && (!deleted[x.id] || (x.updatedAt || 0) > deleted[x.id])) {
        map[x.id] = x;
      }
    });
    items.forEach(x => {
      if (x && x.id && (!deleted[x.id] || (x.updatedAt || 0) > deleted[x.id])) {
        if (!map[x.id] || (x.updatedAt || 0) >= (map[x.id].updatedAt || 0)) {
          map[x.id] = x;
        }
      }
    });
    return map;
  }

  async function writeLocalDBItems(itemsMap, deletedMap) {
    writeFallbackMap(itemsMap);
    writeDeletedMap(deletedMap);
    const db = await openDB();
    if (db) {
      await new Promise(resolve => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        Object.keys(deletedMap || {}).forEach(delId => {
          if (!itemsMap[delId]) store.delete(delId);
        });
        Object.values(itemsMap).forEach(item => {
          store.put(item);
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  }

  function isLocalEnvironment() {
    try {
      const proto = window.location.protocol;
      const host = window.location.hostname;
      return proto === 'file:' || host === '127.0.0.1' || host === 'localhost' || host === '';
    } catch (e) {
      return false;
    }
  }

  async function fetchSharedServerStore() {
    if (!isLocalEnvironment()) {
      Cloud.lastSyncOnline = false;
      return null;
    }
    try {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 1200) : null;
      const res = await fetch(SYNC_API_URL + '?t=' + Date.now(), {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        headers: { 'X-TabCraft-Client': '1' },
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        Cloud.lastSyncOnline = true;
        return data;
      }
    } catch (e) {}
    Cloud.lastSyncOnline = false;
    return null;
  }

  async function pushSharedServerStore(storeObj) {
    window.__TABCRAFT_SHARED_CLOUD__ = storeObj;
    if (!isLocalEnvironment()) return false;
    try {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 1500) : null;
      const res = await fetch(SYNC_API_URL, {
        method: 'POST',
        mode: 'cors',
        headers: {
          'Content-Type': 'application/json',
          'X-TabCraft-Client': '1',
        },
        body: JSON.stringify(storeObj),
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (res.ok) {
        Cloud.lastSyncOnline = true;
        return true;
      }
    } catch (e) {}
    return false;
  }

  /**
   * ブラウザ版 ⇔ PCアプリ版 の双方向クラウド同期を実行
   * - ローカル(IndexedDB/LocalStorage)、共有同期サーバー(127.0.0.1:49188/api/cloud)、ミラーJS(window.__TABCRAFT_SHARED_CLOUD__)をマージ
   */
  Cloud.syncWithSharedServer = async function (opts) {
    opts = opts || {};
    const localItems = await readLocalDBItems();
    const localDeleted = readDeletedMap();
    const seed = window.__TABCRAFT_SHARED_CLOUD__ || {};
    const remote = await fetchSharedServerStore();

    const mergedDeleted = Object.assign({}, seed.deleted || {}, remote?.deleted || {}, localDeleted);
    // より新しい削除タイムスタンプを優先
    [seed.deleted, remote?.deleted, localDeleted].forEach(dmap => {
      if (!dmap) return;
      Object.keys(dmap).forEach(id => {
        if ((dmap[id] || 0) > (mergedDeleted[id] || 0)) {
          mergedDeleted[id] = dmap[id];
        }
      });
    });

    const rawSources = [seed.items || {}, remote?.items || {}, localItems];
    const mergedItems = {};
    rawSources.forEach(src => {
      Object.values(src).forEach(item => {
        if (!item || !item.id) return;
        const delTs = mergedDeleted[item.id] || 0;
        if (delTs >= (item.updatedAt || 0)) return;
        const ex = mergedItems[item.id];
        if (!ex || (item.updatedAt || 0) > (ex.updatedAt || 0)) {
          mergedItems[item.id] = item;
        }
      });
    });

    // デモスコアがブラウザ側とアプリ側で別IDで初期生成されていた場合の重複を自動統合
    const demoTitles = new Set(['TabCraft デモ — ギター奏法ショーケース', '陽だまりのアルペジオ (Fingerstyle)']);
    const seenDemoByTitle = {};
    Object.values(mergedItems)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .forEach(item => {
        if (demoTitles.has(item.title) && item.score?.composer === 'TabCraft Studio') {
          if (seenDemoByTitle[item.title]) {
            delete mergedItems[item.id];
            mergedDeleted[item.id] = Date.now();
          } else {
            seenDemoByTitle[item.title] = item.id;
          }
        }
      });

    // 現在編集中のアクティブスコアの同期判定
    let activeScore = opts.activeScore || null;
    let activeUpdatedAt = opts.activeUpdatedAt != null ? opts.activeUpdatedAt : Cloud.getActiveUpdatedAt();

    const candidates = [
      { score: seed.activeScore, ts: seed.activeUpdatedAt || 0 },
      { score: remote?.activeScore, ts: remote?.activeUpdatedAt || 0 },
      { score: activeScore, ts: activeUpdatedAt || 0 },
    ];
    let bestActive = { score: activeScore, ts: activeUpdatedAt || 0 };
    candidates.forEach(c => {
      if (c.score && c.ts > bestActive.ts) {
        bestActive = c;
      }
    });

    if (bestActive.ts > 0) {
      Cloud.setActiveUpdatedAt(bestActive.ts);
    }

    await writeLocalDBItems(mergedItems, mergedDeleted);

    const payload = {
      items: mergedItems,
      deleted: mergedDeleted,
      activeScore: bestActive.score,
      activeUpdatedAt: bestActive.ts,
    };

    const changedVsRemote =
      !remote ||
      opts.forcePush ||
      Object.keys(mergedItems).length !== Object.keys(remote.items || {}).length ||
      bestActive.ts > (remote.activeUpdatedAt || 0);

    if (changedVsRemote) {
      await pushSharedServerStore(payload);
    }

    return {
      items: Object.values(mergedItems).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
      activeScore: bestActive.score,
      activeUpdatedAt: bestActive.ts,
      online: !!Cloud.lastSyncOnline,
    };
  };

  /**
   * スコア用のSVG文字列リストを生成（制作時の表示モードそのまま）
   */
  Cloud.buildScoreSvgs = function (score, viewMode) {
    const mode = viewMode || 'both';
    const L = GT.R.layout(score, { mode, isExport: true });
    return GT.R.render(score, L);
  };

  /**
   * 1段目だけのコンパクトなプレビューSVGを生成（制作した楽譜一覧カードのサムネイル用）
   */
  Cloud.buildThumbnailSvg = function (score, viewMode) {
    const mode = viewMode || 'both';
    const L = GT.R.layout(score, { mode, isExport: true });
    const pages = GT.R.render(score, L);
    const firstPage = pages[0] || '';
    const cropY = L.systems[0] ? Math.max(0, L.systems[0].top - 8) : 95;
    const cropH = L.systems[0] ? Math.max(220, L.systems[0].bot - cropY + 14) : 320;
    return firstPage.replace(
      /viewBox="0 0 \d+ \d+"/,
      `viewBox="0 ${cropY} ${GT.R.W} ${cropH}"`
    );
  };

  /**
   * マイ楽譜一覧（クラウド保管庫）に保存（ブラウザ版・PCアプリ版の両方へ即時同期）
   */
  Cloud.saveScore = async function (score, viewMode, forceNew) {
    if (!score.cloudId || forceNew) {
      if (score.title === 'TabCraft デモ — ギター奏法ショーケース' && score.composer === 'TabCraft Studio' && !forceNew) {
        score.cloudId = 'sc_demo_showcase';
      } else if (score.title === '陽だまりのアルペジオ (Fingerstyle)' && score.composer === 'TabCraft Studio' && !forceNew) {
        score.cloudId = 'sc_demo_acoustic';
      } else {
        score.cloudId = 'sc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
      }
    }
    const now = Date.now();
    score.updatedAt = now;
    const item = {
      id: score.cloudId,
      title: score.title || '無題のスコア',
      composer: score.composer || '',
      tempo: score.tempo || 100,
      measureCount: score.measures ? score.measures.length : 0,
      viewMode: viewMode || 'both',
      updatedAt: now,
      createdAt: score.createdAt || now,
      thumbSvg: Cloud.buildThumbnailSvg(score, viewMode),
      score: GT.clone(score),
    };
    score.createdAt = item.createdAt;

    const map = readFallbackMap();
    map[item.id] = item;
    writeFallbackMap(map);

    const delMap = readDeletedMap();
    delete delMap[item.id];
    writeDeletedMap(delMap);

    const db = await openDB();
    if (db) {
      await new Promise(resolve => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }

    Cloud.setActiveUpdatedAt(now);
    if (GT.state) GT.state.lastEditTs = now;
    await Cloud.syncWithSharedServer({ activeScore: GT.clone(score), activeUpdatedAt: now, forcePush: true });
    return item;
  };

  /**
   * 保存済みの全スコア一覧を取得（共有クラウドサーバーとも自動マージ）
   */
  Cloud.listScores = async function () {
    const synced = await Cloud.syncWithSharedServer();
    return synced.items;
  };

  Cloud.getScore = async function (id) {
    const list = await Cloud.listScores();
    return list.find(x => x.id === id) || null;
  };

  Cloud.deleteScore = async function (id) {
    const now = Date.now();
    const map = readFallbackMap();
    delete map[id];
    writeFallbackMap(map);

    const delMap = readDeletedMap();
    delMap[id] = now;
    writeDeletedMap(delMap);

    const db = await openDB();
    if (db) {
      await new Promise(resolve => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
    await Cloud.syncWithSharedServer({ forcePush: true });
  };

  function safeFilename(title, ext) {
    return ((title || 'guitar_score').replace(/[\\/:*?"<>|]/g, '_').trim() || 'guitar_score') + ext;
  }

  async function saveBlobWithPickerOrDownload(blob, filename, description, mime, ext) {
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description, accept: { [mime]: [ext] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return true;
      } catch (err) {
        if (err && err.name === 'AbortError') return false;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return true;
  }

  /**
   * 制作時の楽譜デザインのままブラウザやGoogleドライブで開いて見られる「スタンドアロンHTML楽譜ファイル (.score.html)」を生成・保存
   * （内部にTabCraftデータも埋め込まれているため、TabCraftの「開く」から再編集も可能）
   */
  Cloud.exportVisualHtml = async function (score, viewMode, usePicker) {
    const svgs = Cloud.buildScoreSvgs(score, viewMode);
    const jsonStr = JSON.stringify(score).replace(/<\//g, '<\\/');
    const titleEsc = String(score.title || '無題のスコア').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    const html = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${titleEsc} — TabCraft 楽譜ビューア</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: #1e2430;
      color: #f1f5f9;
      font-family: "Segoe UI", "Hiragino Kaku Gothic ProN", "Meiryo", sans-serif;
    }
    .viewer-bar {
      position: sticky;
      top: 0;
      z-index: 10;
      background: #141821;
      border-bottom: 1px solid #2d3548;
      padding: 10px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .viewer-title { font-weight: 800; font-size: 16px; color: #60a5fa; }
    .viewer-sub { font-size: 12px; color: #94a3b8; margin-left: 10px; }
    .viewer-btns { display: flex; gap: 8px; align-items: center; }
    .vbtn {
      background: #252b3b;
      color: #f1f5f9;
      border: 1px solid #3b445e;
      border-radius: 6px;
      padding: 6px 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .vbtn:hover { background: #3b82f6; border-color: #60a5fa; }
    .pages-wrap {
      padding: 24px 16px 48px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 24px;
    }
    .page-card {
      width: 100%;
      max-width: ${GT.R.W}px;
      background: #ffffff;
      border-radius: 6px;
      box-shadow: 0 12px 36px rgba(0,0,0,0.45);
      overflow: hidden;
      transform-origin: top center;
    }
    .page-card svg { display: block; width: 100%; height: auto; }
    @page { size: A4 portrait; margin: 0mm; }
    @media print {
      html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; }
      .viewer-bar { display: none !important; }
      .pages-wrap { display: block !important; width: 100% !important; padding: 0 !important; margin: 0 !important; }
      .page-card { display: block !important; width: 100% !important; max-width: none !important; box-shadow: none !important; border-radius: 0 !important; padding: 2mm 1.5mm 0 !important; page-break-after: always; break-after: page; }
      .page-card:last-child { page-break-after: auto; break-after: auto; }
      .page-card svg { width: 100% !important; height: auto !important; max-height: 294mm !important; }
    }
  </style>
</head>
<body>
  <header class="viewer-bar">
    <div>
      <span class="viewer-title">🎸 ${titleEsc}</span>
      <span class="viewer-sub">TabCraft 楽譜ファイル（このファイルをTabCraftの「開く」で読み込むと再編集できます）</span>
    </div>
    <div class="viewer-btns">
      <button class="vbtn" onclick="changeZoom(-0.1)">－ 縮小</button>
      <button class="vbtn" onclick="changeZoom(0.1)">＋ 拡大</button>
      <button class="vbtn" onclick="window.print()">🖨 印刷 / PDF保存</button>
    </div>
  </header>
  <main class="pages-wrap" id="pages-wrap">
    ${svgs.map(s => `<div class="page-card">${s}</div>`).join('\n')}
  </main>
  <script id="tabcraft-score-data" type="application/json">${jsonStr}</script>
  <script>
    var z = 1;
    function changeZoom(d) {
      z = Math.max(0.5, Math.min(1.6, Math.round((z + d) * 10) / 10));
      document.querySelectorAll('.page-card').forEach(function(el) {
        el.style.maxWidth = Math.round(${GT.R.W} * z) + 'px';
      });
    }
  </script>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const filename = safeFilename(score.title, '.score.html');
    return await saveBlobWithPickerOrDownload(
      blob,
      filename,
      'TabCraft ビジュアル楽譜ファイル (.score.html)',
      'text/html',
      '.html'
    );
  };

  /**
   * 制作時の楽譜デザインのまま画像・ベクターとして見られる「SVG楽譜ファイル (.svg)」を生成・保存
   * （内部にTabCraftデータも埋め込むため再編集も可能）
   */
  Cloud.exportVisualSvg = async function (score, viewMode) {
    const mode = viewMode || 'both';
    const L = GT.R.layout(score, { mode });
    const pages = GT.R.render(score, L);
    const jsonEsc = JSON.stringify(score).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const firstSvg = pages[0] || '';
    const withMeta = firstSvg.replace('<svg ', `<svg width="${GT.R.W}" height="${GT.R.H}" `).replace('>', `><desc id="tabcraft-score-data">${jsonEsc}</desc>`);

    const blob = new Blob([withMeta], { type: 'image/svg+xml;charset=utf-8' });
    const filename = safeFilename(score.title, '.svg');
    return await saveBlobWithPickerOrDownload(
      blob,
      filename,
      'SVG 楽譜画像ファイル (.svg)',
      'image/svg+xml',
      '.svg'
    );
  };

  /**
   * Googleドライブやスマホ等で画像としてそのまま見られる高解像度PNG楽譜画像 (.png) を生成・保存
   */
  Cloud.exportVisualPng = async function (score, viewMode) {
    const mode = viewMode || 'both';
    const L = GT.R.layout(score, { mode });
    const pages = GT.R.render(score, L);
    const lastSys = L.systems[L.systems.length - 1];
    const totalH = pages.length === 1 && lastSys
      ? Math.min(GT.R.H, Math.max(460, lastSys.bot + 48))
      : GT.R.H;

    const svgStr = (pages[0] || '')
      .replace(/viewBox="0 0 \d+ \d+"/, `viewBox="0 0 ${GT.R.W} ${totalH}" width="${GT.R.W}" height="${totalH}"`);

    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = GT.R.W * scale;
    canvas.height = totalH * scale;
    const ctx = canvas.getContext('2d');
    const img = new Image();
    const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    const pngBlob = await new Promise((resolve, reject) => {
      img.onload = () => {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob(b => resolve(b), 'image/png');
      };
      img.onerror = err => {
        URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });

    const filename = safeFilename(score.title, '.png');
    return await saveBlobWithPickerOrDownload(
      pngBlob,
      filename,
      'PNG 高画質楽譜画像 (.png)',
      'image/png',
      '.png'
    );
  };

  /**
   * 余白を極限までなくしてページ横幅いっぱいに大きく見やすく配置した高解像度A4 PDFファイル (.pdf) を直接生成・保存
   */
  Cloud.exportVisualPdf = async function (score, viewMode) {
    const mode = viewMode || 'both';
    const L = GT.R.layout(score, { mode });
    const pages = GT.R.render(score, L);

    // A4高解像度キャンバス (200+ DPI: 1754 x 2480 px)
    const pageW = 1754;
    const pageH = 2480;
    // SVG側の余白もさらにトリミングして五線譜・TAB譜が用紙の端から端まで大きく広がるようにする
    const cropX = 6;
    const cropY = 12;
    const cropW = GT.R.W - 12; // 1128
    const cropH = GT.R.H - 18; // 1502

    const jpegPages = [];
    for (let i = 0; i < pages.length; i++) {
      const svgStr = pages[i].replace(
        /viewBox="0 0 \d+ \d+"(\s+width="100%")?/,
        `viewBox="${cropX} ${cropY} ${cropW} ${cropH}" width="${cropW}" height="${cropH}"`
      );
      const canvas = document.createElement('canvas');
      canvas.width = pageW;
      canvas.height = pageH;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, pageW, pageH);

      const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);
      const dataUrl = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          // 左右余白をわずか 14px (約0.8%) に抑え、横幅いっぱいに大きく描画
          const padX = 14;
          const padY = 16;
          const availW = pageW - padX * 2;
          const availH = pageH - padY * 2;
          const scale = Math.min(availW / cropW, availH / cropH);
          const drawW = Math.round(cropW * scale);
          const drawH = Math.round(cropH * scale);
          const dx = Math.round((pageW - drawW) / 2);
          const dy = padY;
          ctx.drawImage(img, dx, dy, drawW, drawH);
          URL.revokeObjectURL(url);
          resolve(canvas.toDataURL('image/jpeg', 0.95));
        };
        img.onerror = err => {
          URL.revokeObjectURL(url);
          reject(err);
        };
        img.src = url;
      });

      const base64 = dataUrl.split(',')[1];
      const binStr = atob(base64);
      const bytes = new Uint8Array(binStr.length);
      for (let j = 0; j < binStr.length; j++) bytes[j] = binStr.charCodeAt(j);
      jpegPages.push({ bytes, width: pageW, height: pageH });
    }

    const pdfBytes = buildPdfFromJpegs(jpegPages);
    const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
    const filename = safeFilename(score.title, '.pdf');
    return await saveBlobWithPickerOrDownload(
      pdfBlob,
      filename,
      'PDF 楽譜ファイル (.pdf)',
      'application/pdf',
      '.pdf'
    );
  };

  function buildPdfFromJpegs(pages) {
    const enc = new TextEncoder();
    const chunks = [];
    let offset = 0;
    const offsets = [0]; // 1-indexed object byte offsets

    const pushStr = s => {
      const b = enc.encode(s);
      chunks.push(b);
      offset += b.length;
    };
    const pushBytes = b => {
      chunks.push(b);
      offset += b.length;
    };

    // PDF Header
    pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

    // Object 1: Catalog, Object 2: Pages
    const numPages = pages.length;
    const pageObjIds = [];
    for (let i = 0; i < numPages; i++) {
      pageObjIds.push(3 + i * 3);
    }

    offsets[1] = offset;
    pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    offsets[2] = offset;
    pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map(id => id + ' 0 R').join(' ')}] /Count ${numPages} >>\nendobj\n`);

    const ptW = 595.28;
    const ptH = 841.89;

    for (let i = 0; i < numPages; i++) {
      const p = pages[i];
      const pageId = 3 + i * 3;
      const contentId = pageId + 1;
      const imgId = pageId + 2;

      const contentStream = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im${i} Do\nQ\n`;
      const contentBytes = enc.encode(contentStream);

      offsets[pageId] = offset;
      pushStr(
        `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] /Resources << /XObject << /Im${i} ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
      );

      offsets[contentId] = offset;
      pushStr(`${contentId} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
      pushBytes(contentBytes);
      pushStr('\nendstream\nendobj\n');

      offsets[imgId] = offset;
      pushStr(
        `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`
      );
      pushBytes(p.bytes);
      pushStr('\nendstream\nendobj\n');
    }

    const totalObjs = 2 + numPages * 3;
    const xrefOffset = offset;
    pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
    for (let id = 1; id <= totalObjs; id++) {
      pushStr(String(offsets[id]).padStart(10, '0') + ' 00000 n \n');
    }
    pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    const out = new Uint8Array(offset);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out;
  }

  /**
   * 読み込まれたファイルテキスト (.score.html / .svg / .json) からスコアオブジェクトを復元
   */
  Cloud.parseImportedFile = function (text) {
    const trimmed = text.trim();
    // 1. .score.html の埋め込みJSONを抽出
    const htmlMatch = trimmed.match(/<script[^>]*id=["']tabcraft-score-data["'][^>]*>([\s\S]*?)<\/script>/i);
    if (htmlMatch && htmlMatch[1]) {
      return JSON.parse(htmlMatch[1]);
    }
    // 2. .svg の埋め込みJSONを抽出
    const svgMatch = trimmed.match(/<desc[^>]*id=["']tabcraft-score-data["'][^>]*>([\s\S]*?)<\/desc>/i);
    if (svgMatch && svgMatch[1]) {
      const unescaped = svgMatch[1]
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
      return JSON.parse(unescaped);
    }
    // 3. 通常のJSON
    return JSON.parse(trimmed);
  };
})();
