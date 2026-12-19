'use strict';

/**
 * /api/v2/pair
 *   POST (auth) {action:"create"}                          Issue a one-time pairing code (valid 10 minutes).
 *   POST {action:"join", code, deviceName, platform}       Join the library behind a code. Returns this device's token.
 */

const { route, sendJson, readJsonBody, HttpError } = require('../_lib/http');
const S = require('../_lib/sync');

module.exports = route({
  async POST(req, res) {
    const body = await readJsonBody(req, 64 * 1024);

    if (body.action === 'create') {
      const { store, libId } = await S.requireDevice(req);
      await S.rateLimit(store, `pair-create:${libId}`, 30, 600);
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = S.randomPairCode();
        if (await store.setPairCode(code, libId, S.PAIR_TTL_SEC)) {
          sendJson(res, 200, { ok: true, code, expiresAt: Date.now() + S.PAIR_TTL_SEC * 1000 });
          return;
        }
      }
      throw new HttpError(503, 'TRY_AGAIN', 'Could not issue a pairing code, please retry');
    }

    if (body.action === 'join') {
      const store = S.requireStore();
      await S.rateLimit(store, S.ipKey(req, 'pair-join'), 20, 600);
      const code = S.normalizePairCode(body.code);
      if (!code) throw new HttpError(400, 'INVALID_CODE', 'The pairing code is not valid');
      const libId = await store.takePairCode(code);
      if (!libId || !(await store.getLibrary(libId))) {
        throw new HttpError(404, 'CODE_EXPIRED', 'This pairing code is wrong, already used or expired');
      }
      const existing = await store.listDevices(libId);
      if (existing.length >= S.MAX_DEVICES) throw new HttpError(409, 'TOO_MANY_DEVICES', 'This library already has the maximum number of devices');
      const token = S.randomId(32);
      const device = S.newDevice(body, token);
      await store.addDevice(libId, device);
      const devices = [...existing, device].sort((a, b) => a.createdAt - b.createdAt).map(d => S.publicDevice(d, device.id));
      sendJson(res, 201, { ok: true, libraryId: libId, deviceId: device.id, token, devices });
      return;
    }

    throw new HttpError(400, 'INVALID_ACTION', 'action must be "create" or "join"');
  },
});
