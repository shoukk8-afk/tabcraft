'use strict';

const { applyCors, sendJson, readJsonBody } = require('../_lib/http');
const db = require('../_lib/db');
const auth = require('../_lib/auth');

function extractScoreId(req) {
  if (req.query && req.query.id) {
    return Array.isArray(req.query.id) ? req.query.id[0] : String(req.query.id);
  }
  const pathname = (req.url || '').split('?')[0];
  const parts = pathname.split('/').filter(Boolean);
  const last = parts[parts.length - 1];
  return last && last !== 'scores' ? decodeURIComponent(last) : '';
}

module.exports = async function handler(req, res) {
  if (applyCors(req, res)) return;

  const user = await auth.requireAuth(req, res);
  if (!user) return;

  const scoreId = extractScoreId(req);
  if (!scoreId) {
    sendJson(res, 400, { ok: false, error: 'INVALID_INPUT', message: 'Score id is required' });
    return;
  }

  if (req.method === 'GET') {
    const store = await db.getUserScores(user.loginId);
    const item = store.items[scoreId];
    if (!item) {
      sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: 'Score not found' });
      return;
    }
    sendJson(res, 200, { ok: true, item });
    return;
  }

  if (req.method === 'PUT') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      const status = err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
      sendJson(res, status, { ok: false, error: 'INVALID_INPUT', message: 'Invalid JSON payload' });
      return;
    }
    if (!body || typeof body !== 'object') {
      sendJson(res, 400, { ok: false, error: 'INVALID_INPUT', message: 'Score payload is required' });
      return;
    }
    const saved = await db.upsertUserScore(user.loginId, { ...body, id: scoreId });
    sendJson(res, 200, { ok: true, item: saved });
    return;
  }

  if (req.method === 'DELETE') {
    const result = await db.deleteUserScore(user.loginId, scoreId);
    sendJson(res, 200, { ok: true, id: result.id, deletedAt: result.deletedAt });
    return;
  }

  sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' });
};
