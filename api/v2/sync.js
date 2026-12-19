'use strict';

/**
 * /api/v2/sync
 *   POST (auth) { cursor, push: [doc] }
 *     -> { results: [{id, status: "applied"|"stale"|"rejected", seq?, doc?}],
 *          changes: [doc+seq], cursor, more }
 *
 * A doc is a score ("s:<id>") or a folder ("f:<id>"): { id, updatedAt, deleted?, data? }.
 * Writes are last-writer-wins on updatedAt and atomic per doc. "stale" means the server already
 * holds a copy at least as new; that copy is returned so the device can adopt it.
 * Changes are pulled incrementally after `cursor`; repeat while `more` is true.
 */

const { route, sendJson, readJsonBody, HttpError } = require('../_lib/http');
const S = require('../_lib/sync');

const MAX_PUSH = 200;
const PULL_LIMIT = 200;

module.exports = route({
  async POST(req, res) {
    const { store, libId } = await S.requireDevice(req);
    const body = await readJsonBody(req, 4 * 1024 * 1024);
    const cursor = Math.max(0, Math.floor(Number(body.cursor) || 0));
    const push = Array.isArray(body.push) ? body.push : [];
    if (push.length > MAX_PUSH) throw new HttpError(413, 'TOO_MANY_DOCS', `Push at most ${MAX_PUSH} documents per request`);

    const results = [];
    const valid = [];
    for (const raw of push) {
      const doc = S.validateDoc(raw);
      if (!doc) results.push({ id: raw && raw.id, status: 'rejected', reason: 'INVALID_DOC' });
      else if (doc.tooLarge) results.push({ id: doc.id, status: 'rejected', reason: 'TOO_LARGE' });
      else valid.push(doc);
    }

    const seqs = await store.putDocs(libId, valid);
    const stale = [];
    const appliedSeq = {};
    valid.forEach((doc, i) => {
      const seq = Number(seqs[i]) || 0;
      if (seq > 0) {
        appliedSeq[doc.id] = seq;
        results.push({ id: doc.id, status: 'applied', seq, updatedAt: doc.updatedAt });
      } else {
        stale.push(doc.id);
      }
    });
    if (stale.length) {
      const current = await store.getDocs(libId, stale);
      stale.forEach((id, i) => results.push({ id, status: 'stale', doc: current[i] }));
    }

    const refs = await store.getChanges(libId, cursor, PULL_LIMIT);
    const more = refs.length === PULL_LIMIT;
    const nextCursor = refs.length ? refs[refs.length - 1].seq : cursor;
    // Skip what this device just wrote itself: it already has it.
    const wanted = refs.filter(r => appliedSeq[r.id] !== r.seq);
    const docs = await store.getDocs(libId, wanted.map(r => r.id));
    const changes = [];
    wanted.forEach((r, i) => {
      if (docs[i]) changes.push(Object.assign({}, docs[i], { seq: r.seq }));
    });

    sendJson(res, 200, { ok: true, results, changes, cursor: nextCursor, more });
  },
});
