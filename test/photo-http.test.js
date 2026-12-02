const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const express = require('express');
const knex = require('knex');
const database = require('../lib/db');
const storage = require('../lib/storage');

const url = process.env.TEST_DATABASE_URL;
test('multipart uploads require consent before public delivery and preserve JPEG, PNG and WebP bytes', { skip: !url }, async (t) => {
  const schema = `photo_http_${randomUUID().replaceAll('-', '')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema] });
  const keys = [];
  let server;
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    await db.raw(readFileSync(join(__dirname, '../db/migrations/015_photo_library.sql'), 'utf8'));
    await db.schema.alterTable('photo_library', (table) => table.text('object_etag'));
    t.mock.method(database, 'getDb', () => db);
    const routes = require('../routes/photos');
    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.use((req, res, next) => {
      req.session = { user: { role: 'editor' }, photoToken: 'a'.repeat(64) };
      res.render = (_view, locals) => res.json(locals);
      next();
    });
    app.use('/admin/photos', routes.admin);
    app.use(routes.media);
    server = app.listen(0);
    const base = `http://127.0.0.1:${server.address().port}`;
    const samples = [
      ['jpg', Buffer.from('ffd8ff000102030405060708', 'hex'), 'image/jpeg'],
      ['png', Buffer.from('89504e470d0a1a0a00000000', 'hex'), 'image/png'],
      ['webp', Buffer.from('524946460000000057454250', 'hex'), 'image/webp'],
    ];
    for (const [ext, bytes, type] of samples) {
      const form = new FormData();
      form.set('csrfToken', 'a'.repeat(64));
      form.set('picker', '0');
      form.set('image', new Blob([bytes], { type }), `photo.${ext}`);
      const uploaded = await fetch(`${base}/admin/photos/upload`, { method: 'POST', headers: { origin: base }, body: form, redirect: 'manual' });
      assert.equal(uploaded.status, 302, await uploaded.text());
      const id = uploaded.headers.get('location').split('/').pop();
      const photo = await db('photo_library').where({ id }).first();
      keys.push(photo.object_key);
      assert.equal(photo.object_key, `library/${id}.${ext}`);
      assert.deepEqual(await storage.getFile(photo.object_key), bytes);
      assert.equal((await fetch(`${base}/media/${id}`)).status, 404);
      const review = new URLSearchParams({ csrfToken: 'a'.repeat(64), alt_text: 'Water tank', consent_name: 'Person', consent_date: '2020-01-01', includes_child: 'no', confirm: 'yes' });
      const approved = await fetch(`${base}/admin/photos/${id}/review`, { method: 'POST', headers: { origin: base }, body: review, redirect: 'manual' });
      assert.equal(approved.status, 302, await approved.text());
      const publicPhoto = await fetch(`${base}/media/${id}`);
      assert.equal(publicPhoto.status, 200);
      assert.match(publicPhoto.headers.get('content-type'), new RegExp(type));
      assert.deepEqual(Buffer.from(await publicPhoto.arrayBuffer()), bytes);
    }
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    for (const key of keys) await storage.deleteFile(key);
    await db.destroy();
    await admin.schema.dropSchemaIfExists(schema, true);
    await admin.destroy();
  }
});
