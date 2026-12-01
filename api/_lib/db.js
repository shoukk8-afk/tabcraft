'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const USE_KV = Boolean(KV_URL && KV_TOKEN);

const KEY_PREFIX = 'tabcraft:v1:';
const EMPTY_STORE = () => ({
  items: {},
  deleted: {},
  activeScore: null,
  activeUpdatedAt: 0,
});

// In-memory fallback cache for the current process/instance
const memoryDb = {
  meta: {},
  users: {},
  scores: {},
};

let resolvedFilePath = null;

function getDbFilePath() {
  if (resolvedFilePath) return resolvedFilePath;
  if (process.env.TABCRAFT_DB_PATH) {
    resolvedFilePath = path.resolve(process.env.TABCRAFT_DB_PATH);
    return resolvedFilePath;
  }
  const localCandidate = path.join(process.cwd(), '.data', 'tabcraft-db.json');
  try {
    fs.mkdirSync(path.dirname(localCandidate), { recursive: true });
    fs.accessSync(path.dirname(localCandidate), fs.constants.W_OK);
    resolvedFilePath = localCandidate;
    return resolvedFilePath;
  } catch {
    resolvedFilePath = path.join('/tmp', 'tabcraft-db.json');
    return resolvedFilePath;
  }
}

function readFileDb() {
  const filePath = getDbFilePath();
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        memoryDb.meta = parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : {};
        memoryDb.users = parsed.users && typeof parsed.users === 'object' ? parsed.users : {};
        memoryDb.scores = parsed.scores && typeof parsed.scores === 'object' ? parsed.scores : {};
      }
    }
  } catch {
    // Keep memoryDb as-is on read/parse error
  }
  return memoryDb;
}

function writeFileDb() {
  const filePath = getDbFilePath();
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(memoryDb), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      fs.writeFileSync(filePath, JSON.stringify(memoryDb), 'utf8');
    } catch {
      // Ignore if filesystem is completely read-only; memoryDb still holds state for warm instance
    }
  }
}

async function kvCommand(args) {
  const base = KV_URL.replace(/\/+$/, '');
  const res = await fetch(base, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${KV_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) {
    throw new Error(`KV_HTTP_${res.status}`);
  }
  const data = await res.json();
  if (data && data.error) {
    throw new Error(`KV_ERR_${data.error}`);
  }
  return data ? data.result : null;
}

async function kvGetJson(key) {
  const raw = await kvCommand(['GET', KEY_PREFIX + key]);
  if (!raw || typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function kvSetJson(key, value) {
  return kvCommand(['SET', KEY_PREFIX + key, JSON.stringify(value)]);
}

function getStorageInfo() {
  if (USE_KV) {
    return { storage: 'kv', persistent: true };
  }
  const filePath = getDbFilePath();
  const isTmp = filePath.startsWith('/tmp') || filePath.includes('\\Temp\\');
  return { storage: 'file', persistent: !isTmp };
}

async function getAuthSecret() {
  const envSecret = process.env.TABCRAFT_AUTH_SECRET || process.env.AUTH_SECRET;
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (USE_KV) {
    let secret = await kvGetJson('meta:authSecret');
    if (typeof secret === 'string' && secret.length >= 32) {
      return secret;
    }
    secret = crypto.randomBytes(32).toString('hex');
    await kvCommand(['SET', KEY_PREFIX + 'meta:authSecret', JSON.stringify(secret), 'NX']);
    const finalSecret = await kvGetJson('meta:authSecret');
    return typeof finalSecret === 'string' ? finalSecret : secret;
  }

  const db = readFileDb();
  if (typeof db.meta.authSecret === 'string' && db.meta.authSecret.length >= 32) {
    return db.meta.authSecret;
  }
  db.meta.authSecret = crypto.randomBytes(32).toString('hex');
  writeFileDb();
  return db.meta.authSecret;
}

async function getUser(loginId) {
  if (USE_KV) {
    return kvGetJson(`user:${loginId}`);
  }
  const db = readFileDb();
  return db.users[loginId] || null;
}

async function createUser(loginId, passwordHash) {
  const user = {
    loginId,
    passwordHash,
    createdAt: Date.now(),
  };

  if (USE_KV) {
    const res = await kvCommand(['SET', `${KEY_PREFIX}user:${loginId}`, JSON.stringify(user), 'NX']);
    if (res !== 'OK') {
      return { ok: false, exists: true };
    }
    return { ok: true, user };
  }

  const db = readFileDb();
  if (db.users[loginId]) {
    return { ok: false, exists: true };
  }
  db.users[loginId] = user;
  writeFileDb();
  return { ok: true, user };
}

function normalizeStore(raw) {
  const base = EMPTY_STORE();
  if (!raw || typeof raw !== 'object') return base;
  if (raw.items && typeof raw.items === 'object' && !Array.isArray(raw.items)) {
    base.items = { ...raw.items };
  }
  if (raw.deleted && typeof raw.deleted === 'object' && !Array.isArray(raw.deleted)) {
    base.deleted = { ...raw.deleted };
  }
  if (raw.activeScore && typeof raw.activeScore === 'object') {
    base.activeScore = raw.activeScore;
  }
  if (typeof raw.activeUpdatedAt === 'number' && Number.isFinite(raw.activeUpdatedAt)) {
    base.activeUpdatedAt = raw.activeUpdatedAt;
  }
  return base;
}

async function getUserScores(loginId) {
  if (USE_KV) {
    const raw = await kvGetJson(`scores:${loginId}`);
    return normalizeStore(raw);
  }
  const db = readFileDb();
  return normalizeStore(db.scores[loginId]);
}

async function saveUserScores(loginId, store) {
  const normalized = normalizeStore(store);
  if (USE_KV) {
    await kvSetJson(`scores:${loginId}`, normalized);
    return normalized;
  }
  const db = readFileDb();
  db.scores[loginId] = normalized;
  writeFileDb();
  return normalized;
}

function mergeStores(existing, incoming) {
  const a = normalizeStore(existing);
  const b = normalizeStore(incoming);

  const mergedDeleted = { ...a.deleted };
  for (const [id, ts] of Object.entries(b.deleted)) {
    const numTs = Number(ts) || 0;
    if (numTs > (Number(mergedDeleted[id]) || 0)) {
      mergedDeleted[id] = numTs;
    }
  }

  const mergedItems = {};
  const applyItem = item => {
    if (!item || typeof item !== 'object' || !item.id) return;
    const id = String(item.id);
    const updatedAt = Number(item.updatedAt) || 0;
    const delTs = Number(mergedDeleted[id]) || 0;
    if (delTs >= updatedAt && delTs > 0) return;

    const prev = mergedItems[id];
    if (!prev || updatedAt >= (Number(prev.updatedAt) || 0)) {
      mergedItems[id] = item;
    }
  };

  Object.values(a.items).forEach(applyItem);
  Object.values(b.items).forEach(applyItem);

  let activeScore = a.activeScore;
  let activeUpdatedAt = a.activeUpdatedAt || 0;
  if ((b.activeUpdatedAt || 0) >= activeUpdatedAt && b.activeScore !== undefined) {
    activeScore = b.activeScore;
    activeUpdatedAt = b.activeUpdatedAt || 0;
  }

  return {
    items: mergedItems,
    deleted: mergedDeleted,
    activeScore,
    activeUpdatedAt,
  };
}

async function mergeUserScores(loginId, incoming) {
  const current = await getUserScores(loginId);
  const merged = mergeStores(current, incoming);
  return saveUserScores(loginId, merged);
}

async function upsertUserScore(loginId, item) {
  const current = await getUserScores(loginId);
  const id = String(item.id);
  const updatedAt = Number(item.updatedAt) || Date.now();
  const nextItem = { ...item, id, updatedAt };

  current.items[id] = nextItem;
  if (current.deleted[id] && updatedAt >= current.deleted[id]) {
    delete current.deleted[id];
  }
  await saveUserScores(loginId, current);
  return nextItem;
}

async function deleteUserScore(loginId, id, deletedAt = Date.now()) {
  const current = await getUserScores(loginId);
  const key = String(id);
  delete current.items[key];
  current.deleted[key] = Math.max(Number(current.deleted[key]) || 0, deletedAt);
  if (current.activeScore && String(current.activeScore.id) === key) {
    current.activeScore = null;
    current.activeUpdatedAt = deletedAt;
  }
  await saveUserScores(loginId, current);
  return { id: key, deletedAt: current.deleted[key] };
}

module.exports = {
  getStorageInfo,
  getAuthSecret,
  getUser,
  createUser,
  getUserScores,
  saveUserScores,
  mergeUserScores,
  upsertUserScore,
  deleteUserScore,
};
