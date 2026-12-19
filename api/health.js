'use strict';

const { route, sendJson } = require('./_lib/http');
const { storageInfo } = require('./_lib/store');

module.exports = route({
  async GET(req, res) {
    const info = storageInfo();
    sendJson(res, 200, { ok: true, api: 2, storage: info.storage, persistent: info.persistent });
  },
});
