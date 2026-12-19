'use strict';

/**
 * Small HTTP helpers shared by the API functions.
 * Authentication uses a Bearer token (no cookies), so any origin may call the API:
 * the web app, the desktop app (http://127.0.0.1:49188) and preview deployments.
 */

function applyCors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return true;
  }
  return false;
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function sendError(res, statusCode, error, message) {
  sendJson(res, statusCode, { ok: false, error, message });
}

class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const fail = (status, code) => reject(new HttpError(status, code, code === 'PAYLOAD_TOO_LARGE' ? 'Request is too large' : 'Invalid JSON body'));
    const parseText = text => {
      if (Buffer.byteLength(text, 'utf8') > maxBytes) return fail(413, 'PAYLOAD_TOO_LARGE');
      try {
        resolve(text.trim() ? JSON.parse(text) : {});
      } catch {
        fail(400, 'INVALID_JSON');
      }
    };
    if (req.body !== undefined && req.body !== null) {
      if (Buffer.isBuffer(req.body)) return parseText(req.body.toString('utf8'));
      if (typeof req.body === 'string') return parseText(req.body);
      if (typeof req.body === 'object') return resolve(req.body);
    }
    const chunks = [];
    let total = 0;
    let aborted = false;
    req.on('data', chunk => {
      if (aborted) return;
      total += chunk.length;
      if (total > maxBytes) {
        aborted = true;
        fail(413, 'PAYLOAD_TOO_LARGE');
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!aborted) parseText(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', err => {
      if (!aborted) reject(err);
    });
  });
}

function getQuery(req) {
  if (req.query && typeof req.query === 'object') return req.query;
  const url = new URL(req.url || '/', 'http://localhost');
  return Object.fromEntries(url.searchParams.entries());
}

function getClientIp(req) {
  const fwd = req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip']);
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

/** Wraps a handler: CORS, method dispatch and uniform error responses. */
function route(methods) {
  return async function handler(req, res) {
    if (applyCors(req, res)) return;
    const fn = methods[req.method];
    if (!fn) {
      sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      return;
    }
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof HttpError) {
        sendError(res, err.status, err.code, err.message);
        return;
      }
      console.error(err);
      sendError(res, 500, 'INTERNAL_ERROR', 'Unexpected server error');
    }
  };
}

module.exports = {
  applyCors,
  sendJson,
  sendError,
  HttpError,
  readJsonBody,
  getQuery,
  getClientIp,
  route,
};
