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
  if (!loginId) {
    sendJson(res, 400, {
      ok: false,
      error: 'INVALID_INPUT',
      message: 'Login ID must be 3-64 characters using letters, numbers, _, ., -, or @',
    });
    return;
  }

  const password = auth.validatePassword(body && body.password);
  if (!password) {
    sendJson(res, 400, {
      ok: false,
      error: 'INVALID_INPUT',
      message: 'Password must be between 6 and 128 characters',
    });
    return;
  }

  const passwordHash = auth.hashPassword(password);
  const created = await db.createUser(loginId, passwordHash);
  if (!created.ok) {
    sendJson(res, 409, {
      ok: false,
      error: 'USER_EXISTS',
      message: 'An account with this Login ID already exists',
    });
    return;
  }

  const secret = await db.getAuthSecret();
  const token = auth.signToken({ sub: created.user.loginId }, secret);

  sendJson(res, 201, {
    ok: true,
    token,
    user: {
      loginId: created.user.loginId,
      createdAt: created.user.createdAt,
    },
  });
};
