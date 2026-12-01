'use strict';

const { applyCors, sendJson } = require('./_lib/http');
const db = require('./_lib/db');

module.exports = async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== 'GET') {
    sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' });
    return;
  }

  const info = db.getStorageInfo();
  sendJson(res, 200, {
    ok: true,
    storage: info.storage,
    persistent: info.persistent,
    version: '1.0',
  });
};
