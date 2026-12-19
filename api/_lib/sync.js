'use strict';

/**
 * Shared logic for the sync API: device tokens, validation, rate limits.
 *
 * There are no accounts or passwords. A "library" is a set of scores and folders shared by
 * the devices that joined it. The first device creates the library; other devices join with a
 * short one-time pairing code (or its QR code) shown on a device that is already in it.
 * Each device holds its own random token; the server keeps only the token's SHA-256 hash,
 * so any device can be signed out remotely by deleting its record.
 */

const crypto = require('node:crypto');
const { HttpError, getClientIp } = require('./http');
const { getStore } = require('./store');

const PAIR_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O, 1/I/L
const PAIR_LEN = 8;
const PAIR_TTL_SEC = 10 * 60;
const SHARE_TTL_SEC = 365 * 24 * 60 * 60;
const MAX_DOC_BYTES = 900 * 1024; // Upstash free tier rejects requests over 1 MB
const MAX_DEVICES = 20;
const DOC_ID_RE = /^(s|f):[A-Za-z0-9_-]{1,80}$/;
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

function requireStore() {
  const store = getStore();
  if (!store) {
    throw new HttpError(503, 'STORAGE_NOT_CONFIGURED', 'Sync storage is not configured on this server (connect Upstash Redis in Vercel).');
  }
  return store;
}

function randomId(bytes = 16) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function randomPairCode() {
  const bytes = crypto.randomBytes(PAIR_LEN);
  let s = '';
  for (let i = 0; i < PAIR_LEN; i++) s += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
  return s;
}

function normalizePairCode(raw) {
  const s = String(raw || '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (s.length !== PAIR_LEN) return null;
  for (const ch of s) if (!PAIR_ALPHABET.includes(ch)) return null;
  return s;
}

function cleanName(raw, fallback) {
  const s = String(raw == null ? '' : raw)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 40);
  return s || fallback;
}

function cleanPlatform(raw) {
  const s = String(raw || '').trim();
  return ['windows', 'mac', 'linux', 'iphone', 'ipad', 'android', 'desktop-app', 'other'].includes(s) ? s : 'other';
}

function newDevice(body, token) {
  const now = Date.now();
  return {
    id: 'dev_' + randomId(9),
    name: cleanName(body && body.deviceName, '名前のない端末'),
    platform: cleanPlatform(body && body.platform),
    tokenHash: hashToken(token),
    createdAt: now,
    lastSeenAt: now,
  };
}

function publicDevice(d, currentId) {
  return {
    id: d.id,
    name: d.name,
    platform: d.platform,
    createdAt: d.createdAt,
    lastSeenAt: d.lastSeenAt,
    current: d.id === currentId,
  };
}

/** Resolves the Bearer token to { store, libId, device }. Updates lastSeenAt at most every 5 minutes. */
async function requireDevice(req) {
  const store = requireStore();
  const header = String((req.headers && req.headers.authorization) || '');
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,128})$/i.exec(header.trim());
  if (!m) throw new HttpError(401, 'UNAUTHORIZED', 'Device token is required');
  const session = await store.getSession(hashToken(m[1]));
  if (!session) throw new HttpError(401, 'DEVICE_REVOKED', 'This device is no longer part of the sync library');
  const device = await store.getDevice(session.libId, session.devId);
  if (!device) throw new HttpError(401, 'DEVICE_REVOKED', 'This device is no longer part of the sync library');
  if (Date.now() - (device.lastSeenAt || 0) > 5 * 60 * 1000) {
    device.lastSeenAt = Date.now();
    await store.saveDevice(session.libId, device);
  }
  return { store, libId: session.libId, device };
}

async function rateLimit(store, key, max, windowSec) {
  const n = await store.hit(key, windowSec);
  if (n > max) throw new HttpError(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment and try again.');
}

function ipKey(req, name) {
  return `${name}:${hashToken(getClientIp(req)).slice(0, 16)}`;
}

/**
 * Validates one pushed document. Clamps updatedAt to the server clock (+1 min) so a device with a
 * clock far in the future cannot make its copy impossible to overwrite.
 */
function validateDoc(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '');
  if (!DOC_ID_RE.test(id)) return null;
  const kind = id.startsWith('s:') ? 'score' : 'folder';
  let updatedAt = Math.floor(Number(raw.updatedAt));
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return null;
  updatedAt = Math.min(updatedAt, Date.now() + 60 * 1000);
  const doc = { id, kind, updatedAt };
  if (raw.deleted) {
    doc.deleted = true;
  } else {
    if (!raw.data || typeof raw.data !== 'object' || Array.isArray(raw.data)) return null;
    doc.data = raw.data;
  }
  if (Buffer.byteLength(JSON.stringify(doc), 'utf8') > MAX_DOC_BYTES) return { tooLarge: true, id };
  return doc;
}

module.exports = {
  PAIR_TTL_SEC,
  SHARE_TTL_SEC,
  MAX_DOC_BYTES,
  MAX_DEVICES,
  ID_RE,
  requireStore,
  requireDevice,
  randomId,
  randomPairCode,
  normalizePairCode,
  newDevice,
  publicDevice,
  cleanName,
  rateLimit,
  ipKey,
  validateDoc,
};
