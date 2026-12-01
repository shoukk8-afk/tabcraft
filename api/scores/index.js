'use strict';

const { applyCors, sendJson, readJsonBody } = require('../_lib/http');
const db = require('../_lib/db');
const auth = require('../_lib/auth');

module.exports = async function handler(req, res) {
  if (applyCors(req, res)) return;

  const user = await auth.requireAuth(req, res);
  if (!user) return;

  if (req.method === 'GET') {
    const store = await db.getUserScores(user.loginId);
    sendJson(res, 200, {
      ok: true,
      items: store.items,
      deleted: store.deleted,
      activeScore: store.activeScore,
      activeUpdatedAt: store.activeUpdatedAt,
    });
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
    const merged = await db.mergeUserScores(user.loginId, body);
    sendJson(res, 200, {
      ok: true,
      items: merged.items,
      deleted: merged.deleted,
      activeScore: merged.activeScore,
      activeUpdatedAt: merged.activeUpdatedAt,
    });
    return;
  }

  if (req.method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      const status = err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
      sendJson(res, status, { ok: false, error: 'INVALID_INPUT', message: 'Invalid JSON payload' });
      return;
    }
    if (!body || typeof body !== 'object' || !body.id) {
      sendJson(res, 400, { ok: false, error: 'INVALID_INPUT', message: 'Score item with id is required' });
      return;
    }
    const saved = await db.upsertUserScore(user.loginId, body);
    sendJson(res, 200, { ok: true, item: saved });
    return;
  }

  if (req.method === 'DELETE') {
    const urlObj = new URL(req.url || '/api/scores', 'http://localhost');
    const id = (req.query && req.query.id) || urlObj.searchParams.get('id');
    if (!id) {
      sendJson(res, 400, { ok: false, error: 'INVALID_INPUT', message: 'Score id is required' });
      return;
    }
    const result = await db.deleteUserScore(user.loginId, String(id));
    sendJson(res, 200, { ok: true, id: result.id, deletedAt: result.deletedAt });
    return;
  }

  sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' });
};
