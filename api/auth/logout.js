'use strict';

const { applyCors, sendJson } = require('../_lib/http');

module.exports = async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' });
    return;
  }

  sendJson(res, 200, { ok: true });
};
