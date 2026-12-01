'use strict';

const { applyCors, sendJson } = require('../_lib/http');
const auth = require('../_lib/auth');

module.exports = async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'GET') {
    sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' });
    return;
  }

  const user = await auth.requireAuth(req, res);
  if (!user) return;

  sendJson(res, 200, {
    ok: true,
    user: {
      loginId: user.loginId,
      createdAt: user.createdAt,
    },
  });
};
