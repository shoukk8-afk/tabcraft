'use strict';

const crypto = require('node:crypto');
const db = require('./db');
const { sendJson } = require('./http');

const LOGIN_ID_REGEX = /^[a-zA-Z0-9_.\-@]{3,64}$/;
const PBKDF2_ITERATIONS = 100000;
const TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

function normalizeLoginId(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!LOGIN_ID_REGEX.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

function validatePassword(raw) {
  if (typeof raw !== 'string') return null;
  if (raw.length < 6 || raw.length > 128) return null;
  return raw;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 32, 'sha256').toString('hex');
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${salt}$${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = parseInt(parts[1], 10);
  const salt = parts[2];
  const expectedHex = parts[3];
  if (!iterations || !salt || !expectedHex) return false;

  const actual = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function signToken(payload, secret, ttlSeconds = TOKEN_TTL_SECONDS) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: now,
      exp: now + ttlSeconds,
    })
  );
  const data = `${header}.${body}`;
  const sig = base64UrlEncode(crypto.createHmac('sha256', secret).update(data).digest());
  return `${data}.${sig}`;
}

function verifyToken(token, secret) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const data = `${header}.${body}`;
  const expectedSig = base64UrlEncode(crypto.createHmac('sha256', secret).update(data).digest());

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(body));
    const now = Math.floor(Date.now() / 1000);
    if (!payload || typeof payload.sub !== 'string') return null;
    if (typeof payload.exp === 'number' && payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}

async function requireAuth(req, res) {
  const authHeader = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  const match = /^Bearer\s+(.+)$/i.exec(String(authHeader).trim());
  if (!match) {
    sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED', message: 'Authentication token is required' });
    return null;
  }
  const secret = await db.getAuthSecret();
  const payload = verifyToken(match[1], secret);
  if (!payload) {
    sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED', message: 'Invalid or expired authentication token' });
    return null;
  }
  const user = await db.getUser(payload.sub);
  if (!user) {
    sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED', message: 'User account not found' });
    return null;
  }
  return user;
}

module.exports = {
  normalizeLoginId,
  validatePassword,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  requireAuth,
};
