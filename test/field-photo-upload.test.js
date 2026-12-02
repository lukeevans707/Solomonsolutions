const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const express = require('express');

test('photo retries preserve original bytes and reject changed bytes, including another format', async () => {
  const dbModule = require('../lib/db');
  const storage = require('../lib/storage');
  const events = require('../field/events');
  const audit = require('../lib/audit');
  const files = new Map();
  const records = new Set();
  const originals = [dbModule.getDb, storage.putFileIfAbsent, storage.getFile, events.findEntryByClientId, events.savePhotoRecord, audit.log];
  const db = () => ({ where() { return this; }, whereIn(column, keys) { this.keys = keys; return this; }, async select() {
    return this.keys.filter((candidate) => records.has(candidate)).map((key) => ({ fieldentryphotospath: key }));
  } });
  dbModule.getDb = () => Promise.resolve(db);
  storage.putFileIfAbsent = async (key, body) => {
    if (files.has(key)) return false;
    files.set(key, Buffer.from(body));
    return true;
  };
  storage.getFile = async (key) => files.get(key);
  events.findEntryByClientId = async () => ({ fieldentryid: 1 });
  events.savePhotoRecord = async (ignored, id, key) => { const added = !records.has(key); records.add(key); return added; };
  audit.log = () => {};
  const routerPath = require.resolve('../field/router');
  delete require.cache[routerPath];
  const app = express();
  app.use((req, res, next) => { req.session = { user: { role: 'field', staffId: 1 } }; next(); });
  app.use('/field', require('../field/router'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/field/api/events/${randomUUID()}/photos/${randomUUID()}`;
    const jpeg = Buffer.from([255, 216, 255, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    const changed = Buffer.from(jpeg); changed[11] = 2;
    const webp = Buffer.from('RIFF0000WEBP');
    const put = (body, type) => fetch(url, { method: 'PUT', headers: { 'content-type': type }, body });
    assert.equal((await put(jpeg, 'image/jpeg')).status, 201);
    assert.equal((await put(jpeg, 'image/jpeg')).status, 201);
    assert.equal((await put(changed, 'image/jpeg')).status, 409);
    assert.equal((await put(webp, 'image/webp')).status, 409);
    assert.deepEqual([...files.values()][0], jpeg);
    assert.equal(records.size, 1);
    const legacyId = randomUUID();
    const legacyKey = `field-entries/1/${legacyId}.webp`;
    files.set(legacyKey, webp);
    records.add(legacyKey);
    const legacyUrl = url.replace(/[^/]+$/, legacyId);
    assert.equal((await fetch(legacyUrl, { method: 'PUT', headers: { 'content-type': 'image/webp' }, body: webp })).status, 201);
    assert.equal((await fetch(legacyUrl, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: jpeg })).status, 409);
    assert.equal(files.size, 2);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    [dbModule.getDb, storage.putFileIfAbsent, storage.getFile, events.findEntryByClientId, events.savePhotoRecord, audit.log] = originals;
    delete require.cache[routerPath];
  }
});
