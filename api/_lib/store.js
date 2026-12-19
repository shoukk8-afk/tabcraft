'use strict';

/**
 * Persistence for sync libraries.
 *
 * Production: Upstash Redis over its REST API (Vercel Marketplace). Configure either
 *   KV_REST_API_URL + KV_REST_API_TOKEN  or  UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN.
 * Local development / tests: an in-memory store mirrored to a JSON file
 *   (.data/tabcraft-v2.json, or TABCRAFT_DB_PATH).
 *
 * On Vercel without Redis the API refuses to store anything (503), because a function's
 * filesystem is temporary and synced scores would silently disappear.
 *
 * Data model (per library):
 *   lib            { id, createdAt }
 *   devices        devId -> { id, name, platform, tokenHash, createdAt, lastSeenAt }
 *   docs           docId -> JSON of { id, kind, updatedAt, deleted, data }
 *   ts             docId -> updatedAt (last-writer-wins comparison without parsing docs)
 *   changes        sorted set docId -> seq (change cursor for incremental pulls)
 *   seq            counter
 * Global:
 *   tok:<sha256(token)>  { libId, devId }
 *   pair:<code>          libId (expires)
 *   share:<id>           { score, title, viewMode, libId, createdAt } (expires)
 */

const fs = require('node:fs');
const path = require('node:path');

const REDIS_URL = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '');
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const P = 'tc2:';

// Atomic last-writer-wins write. Returns the new change seq, or 0 if the stored copy is as new or newer.
const PUT_DOC_LUA = `
local cur = tonumber(redis.call('HGET', KEYS[2], ARGV[1]) or '-1')
if cur >= tonumber(ARGV[2]) then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[3])
redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
local s = redis.call('INCR', KEYS[3])
redis.call('ZADD', KEYS[4], s, ARGV[1])
return s`;

/* ------------------------------------------------------------------ */
/* Redis (Upstash REST)                                                */
/* ------------------------------------------------------------------ */
class RedisStore {
  constructor(url, token) {
    this.url = url;
    this.token = token;
    this.kind = 'redis';
    this.persistent = true;
  }

  async call(path, body) {
    const res = await fetch(this.url + path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`REDIS_HTTP_${res.status}`);
    return res.json();
  }

  async cmd(...args) {
    const data = await this.call('', args);
    if (data && data.error) throw new Error(`REDIS_${data.error}`);
    return data ? data.result : null;
  }

  async pipeline(commands) {
    if (!commands.length) return [];
    const data = await this.call('/pipeline', commands);
    return data.map(r => {
      if (r && r.error) throw new Error(`REDIS_${r.error}`);
      return r ? r.result : null;
    });
  }

  async getJson(key) {
    const raw = await this.cmd('GET', P + key);
    return raw ? JSON.parse(raw) : null;
  }

  async createLibrary(lib, device) {
    await this.pipeline([
      ['SET', `${P}lib:${lib.id}`, JSON.stringify(lib), 'NX'],
      ['HSET', `${P}lib:${lib.id}:devs`, device.id, JSON.stringify(device)],
      ['SET', `${P}tok:${device.tokenHash}`, JSON.stringify({ libId: lib.id, devId: device.id })],
    ]);
  }

  async getLibrary(libId) {
    return this.getJson(`lib:${libId}`);
  }

  async addDevice(libId, device) {
    await this.pipeline([
      ['HSET', `${P}lib:${libId}:devs`, device.id, JSON.stringify(device)],
      ['SET', `${P}tok:${device.tokenHash}`, JSON.stringify({ libId, devId: device.id })],
    ]);
  }

  async getSession(tokenHash) {
    return this.getJson(`tok:${tokenHash}`);
  }

  async getDevice(libId, devId) {
    const raw = await this.cmd('HGET', `${P}lib:${libId}:devs`, devId);
    return raw ? JSON.parse(raw) : null;
  }

  async listDevices(libId) {
    const flat = (await this.cmd('HGETALL', `${P}lib:${libId}:devs`)) || [];
    const out = [];
    for (let i = 0; i + 1 < flat.length; i += 2) out.push(JSON.parse(flat[i + 1]));
    return out;
  }

  async saveDevice(libId, device) {
    await this.cmd('HSET', `${P}lib:${libId}:devs`, device.id, JSON.stringify(device));
  }

  async removeDevice(libId, device) {
    await this.pipeline([
      ['HDEL', `${P}lib:${libId}:devs`, device.id],
      ['DEL', `${P}tok:${device.tokenHash}`],
    ]);
  }

  async deleteLibrary(libId) {
    const k = `${P}lib:${libId}`;
    await this.cmd('DEL', k, `${k}:devs`, `${k}:docs`, `${k}:ts`, `${k}:chg`, `${k}:seq`);
  }

  async putDocs(libId, docs) {
    const k = `${P}lib:${libId}`;
    return this.pipeline(
      docs.map(d => ['EVAL', PUT_DOC_LUA, '4', `${k}:docs`, `${k}:ts`, `${k}:seq`, `${k}:chg`, d.id, String(d.updatedAt), JSON.stringify(d)])
    );
  }

  async getDocs(libId, ids) {
    if (!ids.length) return [];
    const raw = await this.cmd('HMGET', `${P}lib:${libId}:docs`, ...ids);
    return raw.map(r => (r ? JSON.parse(r) : null));
  }

  async getChanges(libId, cursor, limit) {
    const flat = (await this.cmd('ZRANGEBYSCORE', `${P}lib:${libId}:chg`, `(${cursor}`, '+inf', 'WITHSCORES', 'LIMIT', '0', String(limit))) || [];
    const out = [];
    for (let i = 0; i + 1 < flat.length; i += 2) out.push({ id: flat[i], seq: Number(flat[i + 1]) });
    return out;
  }

  async getSeq(libId) {
    return Number(await this.cmd('GET', `${P}lib:${libId}:seq`)) || 0;
  }

  async setPairCode(code, libId, ttlSec) {
    const r = await this.cmd('SET', `${P}pair:${code}`, libId, 'EX', String(ttlSec), 'NX');
    return r === 'OK';
  }

  async takePairCode(code) {
    return this.cmd('GETDEL', `${P}pair:${code}`);
  }

  async putShare(id, share, ttlSec) {
    await this.cmd('SET', `${P}share:${id}`, JSON.stringify(share), 'EX', String(ttlSec));
  }

  async getShare(id) {
    return this.getJson(`share:${id}`);
  }

  async deleteShare(id) {
    await this.cmd('DEL', `${P}share:${id}`);
  }

  async hit(key, windowSec) {
    const [count] = await this.pipeline([
      ['INCR', `${P}rl:${key}`],
      ['EXPIRE', `${P}rl:${key}`, String(windowSec), 'NX'],
    ]);
    return Number(count) || 0;
  }
}

/* ------------------------------------------------------------------ */
/* Memory + JSON file (local development and tests)                    */
/* ------------------------------------------------------------------ */
class FileStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.kind = 'file';
    this.persistent = Boolean(filePath);
    this.db = { libs: {}, tokens: {}, pairs: {}, shares: {}, hits: {} };
    if (filePath) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed && parsed.libs) this.db = Object.assign(this.db, parsed);
      } catch {
        /* new file */
      }
    }
  }

  save() {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.db));
      fs.renameSync(tmp, this.filePath);
    } catch {
      /* best effort */
    }
  }

  lib(libId) {
    return this.db.libs[libId] || null;
  }

  async createLibrary(lib, device) {
    this.db.libs[lib.id] = { lib, devices: { [device.id]: device }, docs: {}, changes: {}, seq: 0 };
    this.db.tokens[device.tokenHash] = { libId: lib.id, devId: device.id };
    this.save();
  }

  async getLibrary(libId) {
    const l = this.lib(libId);
    return l ? l.lib : null;
  }

  async addDevice(libId, device) {
    const l = this.lib(libId);
    if (!l) return;
    l.devices[device.id] = device;
    this.db.tokens[device.tokenHash] = { libId, devId: device.id };
    this.save();
  }

  async getSession(tokenHash) {
    return this.db.tokens[tokenHash] || null;
  }

  async getDevice(libId, devId) {
    const l = this.lib(libId);
    return (l && l.devices[devId]) || null;
  }

  async listDevices(libId) {
    const l = this.lib(libId);
    return l ? Object.values(l.devices) : [];
  }

  async saveDevice(libId, device) {
    const l = this.lib(libId);
    if (!l) return;
    l.devices[device.id] = device;
    this.save();
  }

  async removeDevice(libId, device) {
    const l = this.lib(libId);
    if (l) delete l.devices[device.id];
    delete this.db.tokens[device.tokenHash];
    this.save();
  }

  async deleteLibrary(libId) {
    delete this.db.libs[libId];
    this.save();
  }

  async putDocs(libId, docs) {
    const l = this.lib(libId);
    if (!l) return docs.map(() => 0);
    const out = docs.map(d => {
      const cur = l.docs[d.id];
      if (cur && cur.updatedAt >= d.updatedAt) return 0;
      l.docs[d.id] = d;
      l.seq += 1;
      l.changes[d.id] = l.seq;
      return l.seq;
    });
    this.save();
    return out;
  }

  async getDocs(libId, ids) {
    const l = this.lib(libId);
    return ids.map(id => (l && l.docs[id]) || null);
  }

  async getChanges(libId, cursor, limit) {
    const l = this.lib(libId);
    if (!l) return [];
    return Object.entries(l.changes)
      .filter(([, seq]) => seq > cursor)
      .sort((a, b) => a[1] - b[1])
      .slice(0, limit)
      .map(([id, seq]) => ({ id, seq }));
  }

  async getSeq(libId) {
    const l = this.lib(libId);
    return l ? l.seq : 0;
  }

  expired(entry) {
    return !entry || entry.exp < Date.now();
  }

  async setPairCode(code, libId, ttlSec) {
    if (!this.expired(this.db.pairs[code])) return false;
    this.db.pairs[code] = { libId, exp: Date.now() + ttlSec * 1000 };
    this.save();
    return true;
  }

  async takePairCode(code) {
    const e = this.db.pairs[code];
    delete this.db.pairs[code];
    this.save();
    return this.expired(e) ? null : e.libId;
  }

  async putShare(id, share, ttlSec) {
    this.db.shares[id] = { share, exp: Date.now() + ttlSec * 1000 };
    this.save();
  }

  async getShare(id) {
    const e = this.db.shares[id];
    return this.expired(e) ? null : e.share;
  }

  async deleteShare(id) {
    delete this.db.shares[id];
    this.save();
  }

  async hit(key, windowSec) {
    const now = Date.now();
    const e = this.db.hits[key];
    if (!e || e.exp < now) this.db.hits[key] = { n: 0, exp: now + windowSec * 1000 };
    this.db.hits[key].n += 1;
    return this.db.hits[key].n;
  }
}

let instance = null;

function getStore() {
  if (instance) return instance;
  if (REDIS_URL && REDIS_TOKEN) {
    instance = new RedisStore(REDIS_URL, REDIS_TOKEN);
  } else if (process.env.VERCEL) {
    instance = null; // refuse: no durable storage on Vercel without Redis
  } else {
    const file = process.env.TABCRAFT_DB_PATH === ':memory:' ? '' : process.env.TABCRAFT_DB_PATH || path.join(process.cwd(), '.data', 'tabcraft-v2.json');
    instance = new FileStore(file);
  }
  return instance;
}

function storageInfo() {
  const s = getStore();
  if (!s) return { storage: 'none', persistent: false };
  return { storage: s.kind, persistent: s.persistent };
}

module.exports = { getStore, storageInfo, FileStore, RedisStore, PUT_DOC_LUA };
