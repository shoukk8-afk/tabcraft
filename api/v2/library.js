'use strict';

/**
 * /api/v2/library
 *   POST    {deviceName, platform}       Create a new sync library with this device as its first member.
 *   GET     (auth)                       Library info and the list of member devices.
 *   PATCH   (auth) {deviceId?, name}     Rename a device (defaults to the calling device).
 *   DELETE  (auth) ?deviceId=            Remove a device (defaults to the calling device = leave).
 *                                        When the last device leaves, all library data is deleted.
 */

const { route, sendJson, readJsonBody, getQuery, HttpError } = require('../_lib/http');
const S = require('../_lib/sync');

async function info(store, libId, device) {
  const devices = await store.listDevices(libId);
  return {
    ok: true,
    libraryId: libId,
    deviceId: device.id,
    devices: devices.sort((a, b) => a.createdAt - b.createdAt).map(d => S.publicDevice(d, device.id)),
  };
}

module.exports = route({
  async POST(req, res) {
    const store = S.requireStore();
    await S.rateLimit(store, S.ipKey(req, 'lib-create'), 10, 3600);
    const body = await readJsonBody(req, 64 * 1024);
    const token = S.randomId(32);
    const lib = { id: 'lib_' + S.randomId(16), createdAt: Date.now() };
    const device = S.newDevice(body, token);
    await store.createLibrary(lib, device);
    sendJson(res, 201, Object.assign(await info(store, lib.id, device), { token }));
  },

  async GET(req, res) {
    const { store, libId, device } = await S.requireDevice(req);
    sendJson(res, 200, await info(store, libId, device));
  },

  async PATCH(req, res) {
    const { store, libId, device } = await S.requireDevice(req);
    const body = await readJsonBody(req, 64 * 1024);
    const targetId = body.deviceId ? String(body.deviceId) : device.id;
    const target = targetId === device.id ? device : await store.getDevice(libId, targetId);
    if (!target) throw new HttpError(404, 'NOT_FOUND', 'Device not found');
    target.name = S.cleanName(body.name, target.name);
    await store.saveDevice(libId, target);
    sendJson(res, 200, await info(store, libId, device));
  },

  async DELETE(req, res) {
    const { store, libId, device } = await S.requireDevice(req);
    const q = getQuery(req);
    const targetId = q.deviceId ? String(q.deviceId) : device.id;
    const target = targetId === device.id ? device : await store.getDevice(libId, targetId);
    if (!target) throw new HttpError(404, 'NOT_FOUND', 'Device not found');
    await store.removeDevice(libId, target);
    const remaining = await store.listDevices(libId);
    if (!remaining.length) await store.deleteLibrary(libId);
    if (target.id === device.id) {
      sendJson(res, 200, { ok: true, left: true, libraryDeleted: !remaining.length });
      return;
    }
    sendJson(res, 200, await info(store, libId, device));
  },
});
