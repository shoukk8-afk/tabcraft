/**
 * API tests for /api/v2/*.  Run: node --test tests/
 * Uses an in-memory file store unless REDIS env vars are set (then it exercises the Redis backend).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
if (!process.env.KV_REST_API_URL && !process.env.UPSTASH_REDIS_REST_URL) process.env.TABCRAFT_DB_PATH = ':memory:';

const handlers = {
  '/api/health': require('../api/health.js'),
  '/api/v2/library': require('../api/v2/library.js'),
  '/api/v2/pair': require('../api/v2/pair.js'),
  '/api/v2/sync': require('../api/v2/sync.js'),
  '/api/v2/share': require('../api/v2/share.js'),
};

let base;
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  req.query = Object.fromEntries(url.searchParams.entries());
  handlers[url.pathname](req, res);
});

test.before(async () => {
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

async function call(method, path, { token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: `Bearer ${token}` } : {}),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const scoreDoc = (id, updatedAt, title) => ({
  id: 's:' + id,
  updatedAt,
  data: { title, score: { title, measures: [{ beats: [] }] } },
});

test('health reports storage', async () => {
  const r = await call('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.api, 2);
});

test('full flow: create, pair, sync, conflict, revoke, leave', async () => {
  // Device A creates a library
  const a = await call('POST', '/api/v2/library', { body: { deviceName: 'PC', platform: 'windows' } });
  assert.equal(a.status, 201);
  assert.ok(a.body.token && a.body.libraryId);
  assert.equal(a.body.devices.length, 1);
  const tA = a.body.token;

  // Unauthenticated access is refused
  assert.equal((await call('GET', '/api/v2/library')).status, 401);
  assert.equal((await call('GET', '/api/v2/library', { token: 'x'.repeat(43) })).status, 401);

  // A pushes a score
  const t0 = Date.now() - 10000;
  let s = await call('POST', '/api/v2/sync', { token: tA, body: { cursor: 0, push: [scoreDoc('one', t0, 'Song 1')] } });
  assert.equal(s.status, 200);
  assert.equal(s.body.results[0].status, 'applied');
  assert.equal(s.body.changes.length, 0, 'own write is not echoed back');
  const cursorA = s.body.cursor;

  // Pairing code
  const p = await call('POST', '/api/v2/pair', { token: tA, body: { action: 'create' } });
  assert.equal(p.status, 200);
  assert.match(p.body.code, /^[2-9A-HJKMNP-Z]{8}$/);

  // Wrong code
  assert.equal((await call('POST', '/api/v2/pair', { body: { action: 'join', code: '22222222' } })).status, 404);

  // B joins (accepts lowercase and hyphen)
  const pretty = p.body.code.slice(0, 4).toLowerCase() + '-' + p.body.code.slice(4);
  const b = await call('POST', '/api/v2/pair', { body: { action: 'join', code: pretty, deviceName: 'iPhone', platform: 'iphone' } });
  assert.equal(b.status, 201, JSON.stringify(b.body));
  assert.equal(b.body.libraryId, a.body.libraryId);
  assert.equal(b.body.devices.length, 2);
  const tB = b.body.token;

  // Code is single use
  assert.equal((await call('POST', '/api/v2/pair', { body: { action: 'join', code: p.body.code } })).status, 404);

  // B pulls everything
  s = await call('POST', '/api/v2/sync', { token: tB, body: { cursor: 0, push: [] } });
  assert.equal(s.body.changes.length, 1);
  assert.equal(s.body.changes[0].data.title, 'Song 1');
  const cursorB = s.body.cursor;

  // B edits (newer), A pushes an older edit -> stale, server copy returned
  s = await call('POST', '/api/v2/sync', { token: tB, body: { cursor: cursorB, push: [scoreDoc('one', t0 + 5000, 'Song 1 (B)')] } });
  assert.equal(s.body.results[0].status, 'applied');
  s = await call('POST', '/api/v2/sync', { token: tA, body: { cursor: cursorA, push: [scoreDoc('one', t0 + 1000, 'Song 1 (A old)')] } });
  const r = s.body.results.find(x => x.id === 's:one');
  assert.equal(r.status, 'stale');
  assert.equal(r.doc.data.title, 'Song 1 (B)');
  assert.equal(s.body.changes[0].data.title, 'Song 1 (B)', 'A also receives the change through the cursor');

  // Deletion tombstone propagates
  s = await call('POST', '/api/v2/sync', { token: tA, body: { cursor: s.body.cursor, push: [{ id: 's:one', updatedAt: t0 + 9000, deleted: true }] } });
  assert.equal(s.body.results[0].status, 'applied');
  s = await call('POST', '/api/v2/sync', { token: tB, body: { cursor: cursorB, push: [] } });
  const del = s.body.changes.find(x => x.id === 's:one');
  assert.equal(del.deleted, true);

  // Invalid docs are rejected individually
  s = await call('POST', '/api/v2/sync', { token: tA, body: { cursor: 0, push: [{ id: 'bad id', updatedAt: 1, data: {} }, { id: 'f:ok', updatedAt: Date.now(), data: { name: 'Folder' } }] } });
  assert.equal(s.body.results.find(x => x.id === 'bad id').status, 'rejected');
  assert.equal(s.body.results.find(x => x.id === 'f:ok').status, 'applied');

  // Rename B from A, then revoke B from A
  let l = await call('PATCH', '/api/v2/library', { token: tA, body: { deviceId: b.body.deviceId, name: 'My iPhone' } });
  assert.equal(l.body.devices.find(d => d.id === b.body.deviceId).name, 'My iPhone');
  l = await call('DELETE', `/api/v2/library?deviceId=${b.body.deviceId}`, { token: tA });
  assert.equal(l.status, 200);
  assert.equal(l.body.devices.length, 1);
  const revoked = await call('POST', '/api/v2/sync', { token: tB, body: { cursor: 0 } });
  assert.equal(revoked.status, 401);
  assert.equal(revoked.body.error, 'DEVICE_REVOKED');

  // Share link
  const sh = await call('POST', '/api/v2/share', { token: tA, body: { title: 'Shared', viewMode: 'tab', score: { title: 'Shared', measures: [] } } });
  assert.equal(sh.status, 201);
  const got = await call('GET', `/api/v2/share?id=${sh.body.id}`);
  assert.equal(got.body.title, 'Shared');
  assert.equal(got.body.viewMode, 'tab');
  assert.equal((await call('DELETE', `/api/v2/share?id=${sh.body.id}`, { token: tA })).status, 200);
  assert.equal((await call('GET', `/api/v2/share?id=${sh.body.id}`)).status, 404);

  // Last device leaves -> library deleted
  l = await call('DELETE', '/api/v2/library', { token: tA });
  assert.equal(l.body.left, true);
  assert.equal(l.body.libraryDeleted, true);
  assert.equal((await call('GET', '/api/v2/library', { token: tA })).status, 401);
});

test('future timestamps are clamped to the server clock', async () => {
  const a = await call('POST', '/api/v2/library', { body: { deviceName: 'A' } });
  const far = Date.now() + 365 * 24 * 3600 * 1000;
  const s = await call('POST', '/api/v2/sync', { token: a.body.token, body: { cursor: 0, push: [scoreDoc('x', far, 'X')] } });
  assert.ok(s.body.results[0].updatedAt <= Date.now() + 61000);
});

test('pagination of changes', async () => {
  const a = await call('POST', '/api/v2/library', { body: { deviceName: 'A' } });
  const now = Date.now();
  const docs = Array.from({ length: 200 }, (_, i) => scoreDoc('p' + i, now - 1000 + i, 'S' + i));
  await call('POST', '/api/v2/sync', { token: a.body.token, body: { cursor: 0, push: docs } });
  await call('POST', '/api/v2/sync', { token: a.body.token, body: { cursor: 0, push: [scoreDoc('p200', now, 'S200')] } });
  // A second device sees all 201 across two pages
  const p = await call('POST', '/api/v2/pair', { token: a.body.token, body: { action: 'create' } });
  const b = await call('POST', '/api/v2/pair', { body: { action: 'join', code: p.body.code, deviceName: 'B' } });
  let s = await call('POST', '/api/v2/sync', { token: b.body.token, body: { cursor: 0 } });
  assert.equal(s.body.more, true);
  let total = s.body.changes.length;
  s = await call('POST', '/api/v2/sync', { token: b.body.token, body: { cursor: s.body.cursor } });
  total += s.body.changes.length;
  assert.equal(s.body.more, false);
  assert.equal(total, 201);
});
