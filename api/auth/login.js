'use strict';

const { applyCors, sendJson, readJsonBody } = require('../_lib/http');
const db = require('../_lib/db');
const auth = require('../_lib/auth');

module.exports = async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { ok: false, error: 'INVALID_INPUT', message: 'Invalid JSON request body' });
    return;
  }

  const loginId = auth.normalizeLoginId(body && body.loginId);
  const password = auth.validatePassword(body && body.password);
  if (!loginId || !password) {
    sendJson(res, 400, {
      ok: false,
      error: 'INVALID_INPUT',
      message: 'Valid Login ID and password are required',
    });
    return;
  }

  const user = await db.getUser(loginId);
  if (!user || !auth.verifyPassword(password, user.passwordHash)) {
    sendJson(res, 401, {
      ok: false,
      error: 'INVALID_CREDENTIALS',
      message: 'Invalid Login ID or password',
    });
    return;
  }

  const secret = await db.getAuthSecret();
  const token = auth.signToken({ sub: user.loginId }, secret);

  sendJson(res, 200, {
    ok: true,
    token,
    user: {
      loginId: user.loginId,
      createdAt: user.createdAt,
    },
  });
};
