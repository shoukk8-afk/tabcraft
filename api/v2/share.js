'use strict';

/**
 * /api/v2/share  — read-only share links for a single score.
 *   POST   (auth) {title, viewMode, score}   Create a link. Returns {id}. Links expire after one year.
 *   GET    ?id=                              Public: fetch the shared score.
 *   DELETE (auth) ?id=                       Remove a link (only devices of the library that made it).
 */

const { route, sendJson, readJsonBody, getQuery, HttpError } = require('../_lib/http');
const S = require('../_lib/sync');

function shareId(q) {
  const id = String(q.id || '');
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(id)) throw new HttpError(400, 'INVALID_ID', 'Invalid share id');
  return id;
}

module.exports = route({
  async POST(req, res) {
    const { store, libId } = await S.requireDevice(req);
    await S.rateLimit(store, `share:${libId}`, 60, 3600);
    const body = await readJsonBody(req, 1024 * 1024);
    if (!body.score || typeof body.score !== 'object' || !Array.isArray(body.score.measures)) {
      throw new HttpError(400, 'INVALID_SCORE', 'A score with measures is required');
    }
    const share = {
      title: S.cleanName(body.title, '無題のスコア'),
      viewMode: ['both', 'both_oct', 'tab'].includes(body.viewMode) ? body.viewMode : 'both',
      score: body.score,
      libId,
      createdAt: Date.now(),
    };
    if (Buffer.byteLength(JSON.stringify(share), 'utf8') > S.MAX_DOC_BYTES) throw new HttpError(413, 'TOO_LARGE', 'This score is too large to share');
    const id = S.randomId(8);
    await store.putShare(id, share, S.SHARE_TTL_SEC);
    sendJson(res, 201, { ok: true, id, expiresAt: share.createdAt + S.SHARE_TTL_SEC * 1000 });
  },

  async GET(req, res) {
    const store = S.requireStore();
    const id = shareId(getQuery(req));
    const share = await store.getShare(id);
    if (!share) throw new HttpError(404, 'NOT_FOUND', 'This share link does not exist or has expired');
    sendJson(res, 200, { ok: true, id, title: share.title, viewMode: share.viewMode, createdAt: share.createdAt, score: share.score });
  },

  async DELETE(req, res) {
    const { store, libId } = await S.requireDevice(req);
    const id = shareId(getQuery(req));
    const share = await store.getShare(id);
    if (share && share.libId !== libId) throw new HttpError(403, 'FORBIDDEN', 'This link was created by another library');
    if (share) await store.deleteShare(id);
    sendJson(res, 200, { ok: true });
  },
});
