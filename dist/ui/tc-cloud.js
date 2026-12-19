/*!
 * TabCraft storage & sync layer (v3)
 *
 * - Scores and folders live in this device's IndexedDB ("TabCraftLibrary_v3"); the app works fully offline.
 * - Optional sync: devices join a shared "library" on TabCraft's own server (/api/v2) using a one-time
 *   pairing code or QR code. No accounts, no passwords, no third-party services.
 * - Every score / folder is a document with an updatedAt timestamp; the newest write wins.
 *
 * Loaded before app.bundle.min.js. The bundle calls window.__TC_CLOUD_INIT__(ns) when it creates
 * its Cloud object; the functions defined here replace the old storage functions there.
 */
(function () {
  'use strict';

  var DB_NAME = 'TabCraftLibrary_v3';
  var LS_PROFILE = 'tabcraft_device_profile_v1';
  var LS_SYNC = 'tabcraft_sync_v3';
  var LS_FALLBACK = 'tabcraft_library_v3_fallback';
  var LS_MIGRATED = 'tabcraft_library_v3_migrated';
  var REMOTE_API = 'https://tabcraft-one.vercel.app';
  var PUSH_BATCH_BYTES = 800 * 1024;
  var PUSH_BATCH_DOCS = 150;
  var DEMO_TITLES = ['TabCraft デモ — ギター奏法ショーケース', '陽だまりのアルペジオ (Fingerstyle)'];

  // ───────────────────────── helpers ─────────────────────────
  function now() { return Date.now(); }
  function lsGet(k, fb) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch (e) { return fb; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function rand(n) {
    var a = new Uint8Array(n || 8);
    try { crypto.getRandomValues(a); } catch (e) { for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); }
    return a;
  }
  function newScoreId() { return 'sc_' + now().toString(36) + '_' + Math.random().toString(36).slice(2, 7); }
  function newFolderId() { return 'fld_' + now().toString(36) + '_' + Math.random().toString(36).slice(2, 6); }
  function cleanColor(c, fb) {
    var s = String(c || '').trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s : (fb || '#3b82f6');
  }
  function isDesktopApp() {
    try {
      if (new URLSearchParams(location.search || '').get('desktop') === '1') return true;
      if ((location.hostname === '127.0.0.1' || location.hostname === 'localhost') && location.port === '49188') return true;
    } catch (e) {}
    return false;
  }
  function apiBase() {
    try {
      if (window.TABCRAFT_API_BASE) return String(window.TABCRAFT_API_BASE).replace(/\/$/, '');
      var o = localStorage.getItem('tabcraft_api_base');
      if (o) return o.replace(/\/$/, '');
    } catch (e) {}
    if (location.protocol === 'file:' || isDesktopApp()) return REMOTE_API;
    return location.origin;
  }
  function appBaseUrl() {
    // Links handed to other devices must open the web app, not this device's local desktop server.
    if (location.protocol === 'file:' || isDesktopApp()) return REMOTE_API + '/';
    return location.origin + location.pathname;
  }
  function detectPlatform() {
    var ua = navigator.userAgent || '';
    if (isDesktopApp()) return 'desktop-app';
    if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'ipad';
    if (/iPhone|iPod/i.test(ua)) return 'iphone';
    if (/Android/i.test(ua)) return 'android';
    if (/Windows/i.test(ua)) return 'windows';
    if (/Macintosh|Mac OS X/i.test(ua)) return 'mac';
    if (/Linux/i.test(ua)) return 'linux';
    return 'other';
  }

  // ───────────────────────── events ─────────────────────────
  var listeners = {};
  function on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); return function () { off(ev, fn); }; }
  function off(ev, fn) { listeners[ev] = (listeners[ev] || []).filter(function (f) { return f !== fn; }); }
  function emit(ev, data) { (listeners[ev] || []).slice().forEach(function (f) { try { f(data); } catch (e) { console.error(e); } }); }

  // ───────────────────────── local database ─────────────────────────
  // record: { id: 's:<scoreId>' | 'f:<folderId>', updatedAt, deleted, data, dirty, thumb }
  var docs = new Map();
  var db = null;
  var useFallback = false;
  var writeQueue = new Map();
  var writeTimer = null;

  function openDb() {
    return new Promise(function (resolve) {
      if (!window.indexedDB) return resolve(null);
      var req;
      try { req = indexedDB.open(DB_NAME, 1); } catch (e) { return resolve(null); }
      req.onupgradeneeded = function () {
        var d = req.result;
        if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs', { keyPath: 'id' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { resolve(null); };
      req.onblocked = function () { resolve(null); };
    });
  }
  function idbAll(d, store) {
    return new Promise(function (resolve) {
      try {
        var r = d.transaction(store, 'readonly').objectStore(store).getAll();
        r.onsuccess = function () { resolve(r.result || []); };
        r.onerror = function () { resolve([]); };
      } catch (e) { resolve([]); }
    });
  }
  function persist(rec) {
    writeQueue.set(rec.id, rec);
    if (!writeTimer) writeTimer = setTimeout(flushWrites, 30);
  }
  function flushWrites() {
    writeTimer = null;
    var batch = Array.from(writeQueue.values());
    writeQueue.clear();
    if (!batch.length) return Promise.resolve();
    if (useFallback || !db) {
      var all = {};
      docs.forEach(function (r, id) { all[id] = r; });
      if (!lsSet(LS_FALLBACK, all)) emit('storage-error', { message: 'この端末の保存容量が不足しています' });
      return Promise.resolve();
    }
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction('docs', 'readwrite');
        var st = tx.objectStore('docs');
        batch.forEach(function (r) { st.put(r); });
        tx.oncomplete = function () { resolve(); };
        tx.onerror = tx.onabort = function () {
          emit('storage-error', { message: (tx.error && tx.error.message) || '保存に失敗しました' });
          resolve();
        };
      } catch (e) { resolve(); }
    });
  }
  window.addEventListener('pagehide', function () { if (writeTimer) { clearTimeout(writeTimer); flushWrites(); } });

  function putLocal(id, updatedAt, data, opts) {
    opts = opts || {};
    var rec = { id: id, updatedAt: updatedAt, deleted: !data, data: data || null, dirty: opts.dirty !== false, thumb: opts.thumb || null };
    docs.set(id, rec);
    persist(rec);
    return rec;
  }

  // ───────────────────────── migration from the old storage ─────────────────────────
  function legacyIdbScores() {
    return new Promise(function (resolve) {
      if (!window.indexedDB) return resolve([]);
      var req;
      try { req = indexedDB.open('TabCraftDeviceDB_v2', 1); } catch (e) { return resolve([]); }
      req.onupgradeneeded = function () {
        var d = req.result;
        if (!d.objectStoreNames.contains('scores')) d.createObjectStore('scores', { keyPath: 'id' });
      };
      req.onsuccess = function () {
        var d = req.result;
        idbAll(d, 'scores').then(function (rows) { try { d.close(); } catch (e) {} resolve(rows); });
      };
      req.onerror = function () { resolve([]); };
    });
  }
  function legacyDesktopStore() {
    if (!isDesktopApp()) return Promise.resolve(null);
    return fetch('/api/legacy-store', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }
  function scoreItemToData(it) {
    var sc = it.score || {};
    var folderId = it.folderId !== undefined ? (it.folderId || null) : (sc.folderId || null);
    return {
      title: it.title || sc.title || '無題のスコア',
      composer: it.composer || sc.composer || '',
      tempo: it.tempo || sc.tempo || 100,
      measureCount: sc.measures ? sc.measures.length : (it.measureCount || 0),
      viewMode: it.viewMode || 'both',
      folderId: folderId,
      deviceId: it.deviceId || '',
      deviceName: it.deviceName || '',
      createdAt: it.createdAt || it.updatedAt || now(),
      score: sc,
    };
  }
  async function migrateLegacy() {
    if (lsGet(LS_MIGRATED, false)) return;
    var sources = [lsGet('tabcraft_device_scores_v2', {}), {}];
    (await legacyIdbScores()).forEach(function (r) { if (r && r.id) sources[1][r.id] = r; });
    var desk = await legacyDesktopStore();
    var deleted = Object.assign({}, lsGet('tabcraft_device_deleted_v2', {}));
    var folders = [lsGet('tabcraft_device_folders_v1', {})];
    var deletedFolders = Object.assign({}, lsGet('tabcraft_device_deleted_folders_v1', {}));
    if (desk && typeof desk === 'object') {
      sources.push(desk.items || {});
      folders.push(desk.folders || {});
      Object.keys(desk.deleted || {}).forEach(function (k) { deleted[k] = Math.max(deleted[k] || 0, desk.deleted[k] || 0); });
      Object.keys(desk.deletedFolders || {}).forEach(function (k) { deletedFolders[k] = Math.max(deletedFolders[k] || 0, desk.deletedFolders[k] || 0); });
    }
    var shared = window.__TABCRAFT_SHARED_CLOUD__;
    if (shared && typeof shared === 'object') {
      sources.push(shared.items || {});
      folders.push(shared.folders || {});
    }
    var count = 0;
    folders.forEach(function (src) {
      Object.keys(src || {}).forEach(function (k) {
        var f = src[k];
        if (!f || !f.id || !f.name) return;
        var ts = Number(f.updatedAt) || now();
        if ((deletedFolders[f.id] || 0) >= ts) return;
        var id = 'f:' + f.id, cur = docs.get(id);
        if (cur && cur.updatedAt >= ts) return;
        putLocal(id, ts, { name: String(f.name).slice(0, 50), color: cleanColor(f.color), createdAt: Number(f.createdAt) || ts });
      });
    });
    sources.forEach(function (src) {
      Object.keys(src || {}).forEach(function (k) {
        var it = src[k];
        if (!it || !it.id || !it.score) return;
        var ts = Number(it.updatedAt) || now();
        if ((deleted[it.id] || 0) >= ts) return;
        var id = 's:' + it.id, cur = docs.get(id);
        if (cur && cur.updatedAt >= ts) return;
        putLocal(id, ts, scoreItemToData(it), { thumb: it.thumbSvg || null });
        count++;
      });
    });
    await flushWrites();
    lsSet(LS_MIGRATED, { at: now(), scores: count });
    // The old score copy in localStorage is the largest item there; the data now lives in IndexedDB.
    if (!useFallback && db) lsDel('tabcraft_device_scores_v2');
  }

  var ready = (async function init() {
    db = await openDb();
    if (db) {
      (await idbAll(db, 'docs')).forEach(function (r) { if (r && r.id) docs.set(r.id, r); });
    } else {
      useFallback = true;
      var fb = lsGet(LS_FALLBACK, {});
      Object.keys(fb).forEach(function (k) { docs.set(k, fb[k]); });
    }
    try { await migrateLegacy(); } catch (e) { console.warn('TabCraft: migration failed', e); }
  })();

  // ───────────────────────── device profile ─────────────────────────
  function legacyDeviceId() {
    var b = rand(4), h = '';
    for (var i = 0; i < 8; i++) { if (i === 4) h += '-'; h += '0123456789ABCDEF'[(i % 2 ? b[i >> 1] & 15 : b[i >> 1] >> 4)]; }
    return 'DEV-' + h;
  }

  // ───────────────────────── sync state ─────────────────────────
  // { libraryId, deviceId, token, cursor, lastSyncAt, linkedAt }
  var sync = lsGet(LS_SYNC, null);
  var status = { state: sync ? 'idle' : 'local', lastSyncAt: sync ? sync.lastSyncAt || 0 : 0, error: null, pending: 0, rejected: 0 };
  function saveSync() { if (sync) lsSet(LS_SYNC, sync); else lsDel(LS_SYNC); }
  function refreshCounts() {
    status.linked = !!sync;
    status.pending = 0;
    docs.forEach(function (r) { if (r.dirty) status.pending++; });
  }
  function setStatus(patch) {
    Object.assign(status, patch);
    refreshCounts();
    emit('status', Object.assign({}, status));
  }

  function ApiError(httpStatus, code, message) {
    var e = new Error(message || code || ('HTTP ' + httpStatus));
    e.status = httpStatus; e.code = code || '';
    return e;
  }
  async function api(method, path, body, auth) {
    var headers = { 'Content-Type': 'application/json' };
    if (auth !== false && sync && sync.token) headers.Authorization = 'Bearer ' + sync.token;
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 20000) : null;
    var res;
    try {
      res = await fetch(apiBase() + path, {
        method: method, headers: headers, cache: 'no-store',
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined,
      });
    } catch (e) {
      throw ApiError(0, 'NETWORK', 'サーバーに接続できません（インターネット接続を確認してください）');
    } finally { if (timer) clearTimeout(timer); }
    var json = null;
    try { json = await res.json(); } catch (e) {}
    if (!res.ok) {
      var code = json && json.error, msg = json && json.message;
      if (res.status === 404 && !json) { code = 'NO_SERVER'; msg = 'このページには同期サーバーがありません'; }
      throw ApiError(res.status, code, msg);
    }
    return json || {};
  }
  function handleAuthLoss(err) {
    if (err && err.status === 401 && sync) {
      sync = null; saveSync();
      setStatus({ state: 'revoked', error: 'この端末は同期ライブラリから外されました。楽譜はこの端末に残っています。' });
      emit('unlinked', { reason: 'revoked' });
      return true;
    }
    return false;
  }

  function serialize(rec) {
    var d = { id: rec.id, updatedAt: rec.updatedAt };
    if (rec.deleted) d.deleted = true; else d.data = rec.data;
    return d;
  }
  // Apply a document from the server. Returns true when the local copy changed.
  function applyRemote(doc) {
    if (!doc || !doc.id) return false;
    var cur = docs.get(doc.id);
    if (cur && cur.updatedAt > doc.updatedAt) return false;
    if (cur && cur.updatedAt === doc.updatedAt && !cur.dirty) return false;
    var rec = { id: doc.id, updatedAt: doc.updatedAt, deleted: !!doc.deleted, data: doc.deleted ? null : (doc.data || null), dirty: false, thumb: null };
    docs.set(doc.id, rec);
    persist(rec);
    return true;
  }

  var syncing = null;
  var followUp = null;
  var syncTimer = null;
  var retryDelay = 0;
  function scheduleSync(delay) {
    if (!sync) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(function () { syncTimer = null; syncNow(); }, delay == null ? 1500 : delay);
  }
  function syncNow() {
    if (!sync) return Promise.resolve({ ok: false, reason: 'not-linked' });
    // A request made while a sync is running gets one more run afterwards, so it also picks up
    // what changed on the server (or locally) after the running one started.
    if (syncing) {
      if (!followUp) followUp = syncing.then(function () { followUp = null; return syncNow(); });
      return followUp;
    }
    syncing = (async function () {
      await ready;
      setStatus({ state: 'syncing', error: null });
      var changedLocal = 0, rounds = 0, rejected = 0;
      try {
        while (sync && rounds++ < 50) {
          var dirty = [];
          docs.forEach(function (r) { if (r.dirty) dirty.push(r); });
          dirty.sort(function (a, b) { return a.updatedAt - b.updatedAt; });
          var batch = [], size = 0;
          for (var i = 0; i < dirty.length && batch.length < PUSH_BATCH_DOCS; i++) {
            var s = serialize(dirty[i]), len = JSON.stringify(s).length;
            if (batch.length && size + len > PUSH_BATCH_BYTES) break;
            batch.push(s); size += len;
          }
          var res = await api('POST', '/api/v2/sync', { cursor: sync.cursor || 0, push: batch });
          (res.results || []).forEach(function (r) {
            var cur = docs.get(r.id), sent = batch.find(function (b) { return b.id === r.id; });
            if (!cur || !sent) return;
            var unchanged = cur.updatedAt === sent.updatedAt;
            if (r.status === 'applied') {
              if (unchanged) { cur.dirty = false; if (r.updatedAt && r.updatedAt !== cur.updatedAt) cur.updatedAt = r.updatedAt; persist(cur); }
            } else if (r.status === 'stale') {
              if (unchanged) { cur.dirty = false; persist(cur); if (r.doc && applyRemote(r.doc)) changedLocal++; }
            } else if (r.status === 'rejected') {
              if (unchanged) { cur.dirty = false; cur.syncError = r.reason || 'rejected'; persist(cur); rejected++; }
            }
          });
          (res.changes || []).forEach(function (c) { if (applyRemote(c)) changedLocal++; });
          if (typeof res.cursor === 'number') sync.cursor = res.cursor;
          saveSync();
          var stillDirty = false;
          docs.forEach(function (r) { if (r.dirty) stillDirty = true; });
          if (!res.more && (!stillDirty || !batch.length)) break;
        }
        if (sync) { sync.lastSyncAt = now(); saveSync(); }
        lastAutoSync = now();
        retryDelay = 0;
        setStatus({ state: sync ? 'idle' : 'local', lastSyncAt: sync ? sync.lastSyncAt : 0, error: null, rejected: rejected });
        if (changedLocal) notifyApp();
        return { ok: true, changed: changedLocal };
      } catch (err) {
        if (handleAuthLoss(err)) return { ok: false, reason: 'revoked' };
        var offline = err.status === 0;
        setStatus({ state: offline ? 'offline' : 'error', error: err.message });
        retryDelay = Math.min(retryDelay ? retryDelay * 2 : 5000, 5 * 60 * 1000);
        scheduleSync(retryDelay);
        if (changedLocal) notifyApp();
        return { ok: false, reason: err.code || 'error', message: err.message };
      } finally {
        await flushWrites();
        syncing = null;
      }
    })();
    return syncing;
  }
  // Let the app pick up remote changes (it re-reads storage on window focus).
  var notifyTimer = null;
  function notifyApp() {
    emit('changed', {});
    if (notifyTimer) return;
    notifyTimer = setTimeout(function () {
      notifyTimer = null;
      suppressFocusSync = true;
      try { window.dispatchEvent(new Event('focus')); } finally { suppressFocusSync = false; }
    }, 50);
  }
  var suppressFocusSync = false;
  var lastAutoSync = 0;
  function autoSync() {
    if (!sync || suppressFocusSync) return;
    if (now() - lastAutoSync < 8000) return;
    lastAutoSync = now();
    scheduleSync(300);
  }
  window.addEventListener('focus', autoSync);
  window.addEventListener('online', function () { retryDelay = 0; scheduleSync(500); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') autoSync(); });
  setInterval(function () { if (sync && document.visibilityState === 'visible') scheduleSync(0); }, 60000);
  if (sync) ready.then(function () { scheduleSync(800); });

  function markAllDirty() { docs.forEach(function (r) { if (!r.dirty) { r.dirty = true; persist(r); } }); }
  function linkWith(res) {
    sync = { libraryId: res.libraryId, deviceId: res.deviceId, token: res.token, cursor: 0, lastSyncAt: 0, linkedAt: now() };
    saveSync();
    markAllDirty();
    setStatus({ state: 'idle', error: null });
    emit('linked', {});
  }

  // ───────────────────────── public sync API (used by the sync UI) ─────────────────────────
  var Sync = {
    on: on,
    ready: ready,
    status: function () { refreshCounts(); return Object.assign({}, status); },
    isLinked: function () { return !!sync; },
    info: function () { return sync ? { libraryId: sync.libraryId, deviceId: sync.deviceId, linkedAt: sync.linkedAt, lastSyncAt: sync.lastSyncAt } : null; },
    apiBase: apiBase,
    appBaseUrl: appBaseUrl,
    platform: detectPlatform,
    syncNow: syncNow,
    createLibrary: async function (deviceName) {
      await ready;
      var res = await api('POST', '/api/v2/library', { deviceName: deviceName || profile().deviceName, platform: detectPlatform() }, false);
      linkWith(res);
      await syncNow();
      return res;
    },
    joinWithCode: async function (code, deviceName) {
      await ready;
      var res = await api('POST', '/api/v2/pair', { action: 'join', code: code, deviceName: deviceName || profile().deviceName, platform: detectPlatform() }, false);
      linkWith(res);
      await syncNow();
      return res;
    },
    createPairCode: async function () {
      try { return await api('POST', '/api/v2/pair', { action: 'create' }); }
      catch (e) { handleAuthLoss(e); throw e; }
    },
    pairUrl: function (code) { return appBaseUrl() + '#pair=' + encodeURIComponent(code); },
    listDevices: async function () {
      try { return await api('GET', '/api/v2/library'); }
      catch (e) { handleAuthLoss(e); throw e; }
    },
    renameDevice: async function (deviceId, name) {
      var res = await api('PATCH', '/api/v2/library', { deviceId: deviceId, name: name });
      if (!deviceId || deviceId === (sync && sync.deviceId)) setProfileName(name);
      return res;
    },
    removeDevice: async function (deviceId) {
      return api('DELETE', '/api/v2/library?deviceId=' + encodeURIComponent(deviceId));
    },
    leave: async function () {
      var res = null;
      try { res = await api('DELETE', '/api/v2/library'); } catch (e) { if (!(e.status === 401)) throw e; }
      sync = null; saveSync();
      setStatus({ state: 'local', error: null });
      emit('unlinked', { reason: 'left' });
      return res;
    },
    createShare: async function (score, viewMode) {
      var body = { title: (score && score.title) || '', viewMode: viewMode || 'both', score: score };
      var res = await api('POST', '/api/v2/share', body);
      return { id: res.id, expiresAt: res.expiresAt, url: appBaseUrl() + '#share=' + encodeURIComponent(res.id) };
    },
    fetchShare: function (id) { return api('GET', '/api/v2/share?id=' + encodeURIComponent(id), undefined, false); },
    serverHealth: function () { return api('GET', '/api/health', undefined, false); },
    // Sync state of one score/folder: { dirty: not yet sent to the server, error: refused by it }.
    docState: function (kind, id) {
      var r = docs.get((kind === 'folder' ? 'f:' : 's:') + id);
      return r ? { dirty: !!r.dirty, error: r.syncError || '' } : null;
    },
    localStats: function () {
      var s = 0, f = 0, bytes = 0;
      docs.forEach(function (r) { if (r.deleted) return; if (r.id[0] === 's') s++; else f++; });
      return { scores: s, folders: f, backend: useFallback ? 'localStorage' : 'IndexedDB', migrated: lsGet(LS_MIGRATED, null) };
    },
  };
  window.TabCraftSync = Sync;

  // ───────────────────────── device profile (local) ─────────────────────────
  var defaultNameFn = null;
  function profile() {
    var p = lsGet(LS_PROFILE, null);
    var changed = false;
    if (!p || typeof p !== 'object') { p = {}; changed = true; }
    if (!p.deviceId) { p.deviceId = legacyDeviceId(); changed = true; }
    if (!p.deviceName || !String(p.deviceName).trim()) { p.deviceName = defaultNameFn ? defaultNameFn() : 'マイ端末'; changed = true; }
    if (!p.registeredAt) { p.registeredAt = now(); changed = true; }
    p.registered = true;
    if (changed) { p.updatedAt = now(); lsSet(LS_PROFILE, p); }
    return { deviceId: p.deviceId, deviceName: String(p.deviceName).slice(0, 40), registered: true, registeredAt: p.registeredAt, updatedAt: p.updatedAt || 0 };
  }
  function setProfileName(name) {
    var p = profile();
    p.deviceName = String(name).trim().slice(0, 40);
    p.updatedAt = now();
    lsSet(LS_PROFILE, p);
    emit('profile', p);
    return p;
  }

  // ───────────────────────── Cloud object for the app bundle ─────────────────────────
  window.__TC_CLOUD_INIT__ = function (ns) {
    var cloud = {};
    var lastPull = null;

    function clone(o) { return ns.clone ? ns.clone(o) : JSON.parse(JSON.stringify(o)); }
    function thumbFor(rec) {
      if (rec.thumb) return rec.thumb;
      try { rec.thumb = cloud._$14(rec.data.score, rec.data.viewMode || 'both'); persist(rec); } catch (e) { rec.thumb = ''; }
      return rec.thumb;
    }
    function folderMap() {
      var m = {};
      docs.forEach(function (r) { if (r.id[0] === 'f' && !r.deleted && r.data) m[r.id.slice(2)] = r; });
      return m;
    }
    function itemFrom(rec, folders) {
      var d = rec.data, id = rec.id.slice(2);
      var folderId = d.folderId && folders[d.folderId] ? d.folderId : null;
      var score = d.score || {};
      if (score.cloudId !== id) score.cloudId = id;
      return {
        id: id, title: d.title, composer: d.composer, tempo: d.tempo, measureCount: d.measureCount,
        viewMode: d.viewMode || 'both', folderId: folderId, deviceId: d.deviceId, deviceName: d.deviceName,
        updatedAt: rec.updatedAt, createdAt: d.createdAt || rec.updatedAt, thumbSvg: thumbFor(rec), score: score,
      };
    }
    function dedupeDemos() {
      var seen = {};
      var list = [];
      docs.forEach(function (r) { if (r.id[0] === 's' && !r.deleted && r.data) list.push(r); });
      list.sort(function (a, b) { return b.updatedAt - a.updatedAt; });
      list.forEach(function (r) {
        var d = r.data;
        if (DEMO_TITLES.indexOf(d.title) < 0 || !d.score || d.score.composer !== 'TabCraft Studio') return;
        if (seen[d.title]) putLocal(r.id, now(), null);
        else seen[d.title] = true;
      });
    }
    function items() {
      var folders = folderMap(), out = [];
      docs.forEach(function (r) { if (r.id[0] === 's' && !r.deleted && r.data) out.push(itemFrom(r, folders)); });
      out.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
      return out;
    }
    function listFolders() {
      var out = [];
      docs.forEach(function (r) {
        if (r.id[0] !== 'f' || r.deleted || !r.data) return;
        out.push({ id: r.id.slice(2), name: r.data.name, color: r.data.color || '#3b82f6', createdAt: r.data.createdAt || 0, updatedAt: r.updatedAt });
      });
      return out.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
    }
    function changed() { scheduleSync(); setStatus({}); }

    var impl = {
      isLoggedIn: function () { return false; },
      getAuthUser: function () { return null; },
      getDeviceProfile: profile,
      isDeviceRegistered: function () { return true; },
      registerDevice: async function (name) {
        var n = String(name == null ? '' : name).trim();
        if (n) await impl.updateDeviceName(n);
        return profile();
      },
      updateDeviceName: async function (name) {
        var n = String(name == null ? '' : name).trim();
        if (!n) throw new Error('端末名を入力してください');
        setProfileName(n);
        if (sync) { try { await api('PATCH', '/api/v2/library', { name: n.slice(0, 40) }); } catch (e) { handleAuthLoss(e); } }
        return profile();
      },
      unregisterDevice: async function () {
        if (sync) { try { await Sync.leave(); } catch (e) {} }
        return profile();
      },

      // syncWithSharedServer: returns local state at once; network sync runs in the background.
      _$12: async function (opts) {
        opts = opts || {};
        await ready;
        dedupeDemos();
        if (opts.forcePush && sync) {
          await Promise.race([syncNow(), new Promise(function (r) { setTimeout(r, 8000); })]);
        } else if (sync) {
          autoSync();
        }
        var active = null, activeTs = 0;
        var cur = opts.activeScore && opts.activeScore.cloudId ? docs.get('s:' + opts.activeScore.cloudId) : null;
        if (cur && !cur.deleted && cur.data && cur.updatedAt > (opts.activeUpdatedAt || 0)) {
          active = clone(cur.data.score);
          active.cloudId = opts.activeScore.cloudId;
          active.folderId = cur.data.folderId || null;
          activeTs = cur.updatedAt;
        }
        cloud._$1a = !!sync && status.state !== 'offline' && status.state !== 'error';
        return { items: items(), folders: listFolders(), deviceProfile: profile(), activeScore: active, activeUpdatedAt: activeTs, online: cloud._$1a };
      },

      FOLDER_COLORS: ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4'],
      listFolders: listFolders,
      getFolderById: function (id) { return (id && listFolders().find(function (f) { return f.id === id; })) || null; },
      createFolder: async function (name, color) {
        await ready;
        var n = String(name == null ? '' : name).trim();
        if (!n) throw new Error('フォルダ名を入力してください');
        var ts = now(), id = newFolderId();
        putLocal('f:' + id, ts, { name: n.slice(0, 50), color: cleanColor(color), createdAt: ts });
        changed();
        return { id: id, name: n.slice(0, 50), color: cleanColor(color), createdAt: ts, updatedAt: ts };
      },
      renameFolder: async function (id, name, color) {
        await ready;
        var rec = docs.get('f:' + id);
        if (!rec || rec.deleted) throw new Error('指定されたフォルダが見つかりません');
        var n = String(name == null ? '' : name).trim();
        if (!n) throw new Error('フォルダ名を入力してください');
        var c = color != null && String(color).trim() !== '' ? cleanColor(color, rec.data.color) : rec.data.color;
        var ts = Math.max(now(), rec.updatedAt + 1);
        putLocal(rec.id, ts, { name: n.slice(0, 50), color: c, createdAt: rec.data.createdAt || ts });
        changed();
        return { id: id, name: n.slice(0, 50), color: c, createdAt: rec.data.createdAt || ts, updatedAt: ts };
      },
      deleteFolder: async function (id) {
        await ready;
        if (!id) return;
        var ts = now();
        var rec = docs.get('f:' + id);
        putLocal('f:' + id, rec ? Math.max(ts, rec.updatedAt + 1) : ts, null);
        docs.forEach(function (r) {
          if (r.id[0] === 's' && !r.deleted && r.data && r.data.folderId === id) {
            var d = Object.assign({}, r.data, { folderId: null });
            if (d.score) { d.score = Object.assign({}, d.score, { folderId: null }); }
            putLocal(r.id, Math.max(ts, r.updatedAt + 1), d, { thumb: r.thumb });
          }
        });
        changed();
      },
      moveScoreToFolder: async function (scoreId, folderId) {
        await ready;
        var fid = folderId && String(folderId).trim() ? String(folderId).trim() : null;
        if (fid && !impl.getFolderById(fid)) throw new Error('移動先のフォルダが見つかりません');
        var rec = docs.get('s:' + scoreId);
        if (!rec || rec.deleted) throw new Error('対象の楽譜が見つかりません');
        var d = Object.assign({}, rec.data, { folderId: fid });
        if (d.score) d.score = Object.assign({}, d.score, { folderId: fid });
        var nr = putLocal(rec.id, Math.max(now(), rec.updatedAt + 1), d, { thumb: rec.thumb });
        changed();
        return itemFrom(nr, folderMap());
      },

      saveScore: async function (e, viewMode, asNew, opts) {
        await ready;
        if (!e.cloudId || asNew) {
          if (e.title === DEMO_TITLES[0] && e.composer === 'TabCraft Studio' && !asNew) e.cloudId = 'sc_demo_showcase';
          else if (e.title === DEMO_TITLES[1] && e.composer === 'TabCraft Studio' && !asNew) e.cloudId = 'sc_demo_acoustic';
          else e.cloudId = newScoreId();
        }
        var id = 's:' + e.cloudId;
        var prev = !asNew ? docs.get(id) : null;
        var folderId = null;
        if (e.folderId !== undefined) folderId = e.folderId || null;
        else if (prev && prev.data && prev.data.folderId) folderId = prev.data.folderId;
        e.folderId = folderId;
        var prof = profile();
        var ts = now();
        if (prev && prev.updatedAt >= ts) ts = prev.updatedAt + 1;
        e.updatedAt = ts;
        var createdAt = e.createdAt || (prev && prev.data && prev.data.createdAt) || ts;
        e.createdAt = createdAt;
        var score = clone(e);
        score.folderId = folderId;
        var data = {
          title: e.title || '無題のスコア', composer: e.composer || '', tempo: e.tempo || 100,
          measureCount: e.measures ? e.measures.length : 0, viewMode: viewMode || 'both', folderId: folderId,
          deviceId: prof.deviceId, deviceName: prof.deviceName, createdAt: createdAt, score: score,
        };
        var thumb = '';
        try { thumb = cloud._$14(e, viewMode); } catch (err) {}
        var rec = putLocal(id, ts, data, { thumb: thumb });
        if (cloud._$11) cloud._$11(ts);
        if (ns.state) ns.state.lastEditTs = ts;
        changed();
        return itemFrom(rec, folderMap());
      },
      listScores: async function () { await ready; dedupeDemos(); return items(); },
      getScore: async function (id) {
        await ready;
        var rec = docs.get('s:' + id);
        return rec && !rec.deleted && rec.data ? itemFrom(rec, folderMap()) : null;
      },
      deleteScore: async function (id) {
        await ready;
        var rec = docs.get('s:' + id);
        putLocal('s:' + id, rec ? Math.max(now(), rec.updatedAt + 1) : now(), null);
        changed();
      },

      // ── sharing between devices ──
      getOnlineRoomConfig: function () {
        return { roomId: '', autoSync: !!sync, lastSyncedAt: (sync && sync.lastSyncAt) || 0, lastCloudKey: '' };
      },
      setOnlineRoomConfig: function () { return impl.getOnlineRoomConfig(); },
      uploadCloudBlob: async function () { return null; },
      downloadCloudBlob: async function () { return null; },
      pushToOnlineRoom: async function () {
        throw new Error('合言葉による同期は終了しました。「☁ 同期」から端末をつないでください（自動で同期されます）');
      },
      pullFromOnlineRoom: function (input) {
        // The same link can arrive twice in a row (page start + hashchange); import it once.
        var key = String(input || '').trim();
        if (lastPull && lastPull.key === key && now() - lastPull.at < 15000) return lastPull.promise;
        lastPull = { key: key, at: now(), promise: impl._pull(key) };
        lastPull.promise.catch(function () { lastPull = null; });
        return lastPull.promise;
      },
      _pull: async function (input) {
        await ready;
        var s = String(input || '').trim();
        if (!s) throw new Error('共有URLまたは復元コードを入力してください');
        var payload = null;
        var shareMatch = s.match(/[#?&]share=([A-Za-z0-9_-]{6,40})/);
        if (shareMatch || /^[A-Za-z0-9_-]{11}$/.test(s)) {
          var sh = await Sync.fetchShare(shareMatch ? shareMatch[1] : s);
          payload = { type: 'tabcraft_single', viewMode: sh.viewMode, score: sh.score };
        } else if (/^(z|u)\./.test(s) || /[#?&](online|s)=/.test(s)) {
          payload = await cloud.decompressObjFromCode(s);
        } else if (/^\s*\{/.test(s)) {
          payload = JSON.parse(s);
        } else {
          throw new Error('合言葉による同期は終了しました。新しい「☁ 同期」で端末をつなぐか、共有URLを使ってください');
        }
        if (!payload) throw new Error('データの復元に失敗しました');
        if (payload.type === 'tabcraft_single' && payload.score) {
          var sc = ns._$q(clone(payload.score));
          // A shared copy must never overwrite a newer version that already exists here.
          var existing = sc.cloudId ? docs.get('s:' + sc.cloudId) : null;
          var asNew = !!(existing && !existing.deleted);
          if (asNew) { delete sc.cloudId; }
          sc.folderId = existing && existing.data ? existing.data.folderId : null;
          var item = await impl.saveScore(sc, payload.viewMode || 'both', asNew);
          return { ok: true, count: 1, activeScore: sc, viewMode: payload.viewMode || 'both', items: [item] };
        }
        if (Array.isArray(payload.items) && payload.items.length) {
          (payload.folders || []).forEach(function (f) {
            if (!f || !f.id || !f.name) return;
            var ts = Number(f.updatedAt) || now(), cur = docs.get('f:' + f.id);
            if (cur && cur.updatedAt >= ts) return;
            putLocal('f:' + f.id, ts, { name: String(f.name).slice(0, 50), color: cleanColor(f.color), createdAt: Number(f.createdAt) || ts });
          });
          var count = 0, active = null, mode = 'both';
          payload.items.forEach(function (it) {
            if (!it || !it.score) return;
            var scid = it.id || newScoreId(), ts = Number(it.updatedAt) || now();
            var cur = docs.get('s:' + scid);
            var sc2 = ns._$q(clone(it.score));
            sc2.cloudId = scid;
            if (!cur || cur.deleted || cur.updatedAt < ts) {
              putLocal('s:' + scid, ts, scoreItemToData(Object.assign({}, it, { id: scid, score: sc2 })));
            }
            count++;
            if ((payload.activeId && scid === payload.activeId) || !active) { active = sc2; mode = it.viewMode || 'both'; }
          });
          changed();
          return { ok: true, count: count, activeScore: active, viewMode: mode, items: items(), folders: listFolders() };
        }
        throw new Error('有効な楽譜データが含まれていませんでした');
      },
    };
    impl.syncWithSharedServer = impl._$12;

    Object.keys(impl).forEach(function (k) {
      Object.defineProperty(cloud, k, {
        enumerable: true, configurable: true,
        get: function () { return impl[k]; },
        set: function () { /* the legacy module's version is replaced */ },
      });
    });
    var lastOnline = false;
    Object.defineProperty(cloud, '_$1a', { enumerable: true, configurable: true, get: function () { return lastOnline; }, set: function (v) { lastOnline = !!v; } });

    // Late binding: default device name comes from the legacy module (defined after this runs).
    defaultNameFn = function () { try { return cloud.getDefaultDeviceName(); } catch (e) { return 'マイ端末'; } };
    Sync.cloud = cloud;
    Sync.ns = ns;
    return cloud;
  };

  // ───────────────────────── desktop app heartbeat ─────────────────────────
  // The desktop launcher keeps its local web server alive while the window pings it.
  if (isDesktopApp() && location.protocol.indexOf('http') === 0) {
    var beat = function () { fetch('/api/desktop/heartbeat', { method: 'POST', cache: 'no-store', keepalive: true }).catch(function () {}); };
    beat();
    setInterval(beat, 15000);
    window.addEventListener('pagehide', function () {
      try { navigator.sendBeacon && navigator.sendBeacon('/api/desktop/closing'); } catch (e) {}
    });
  }
})();
