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
test('archiving hides photos without deleting field, story, site-slot, consent, or audit records', { skip: !url }, async (t) => {
  const schema = `photo_archive_${randomUUID().replaceAll('-', '')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema] });
  let server;
  let deletes = 0;
  try {
    await admin.schema.createSchema(schema);
    await db.raw(readFileSync(join(__dirname, '../db/schema.sql'), 'utf8'));
    for (const file of ['010_stories.sql', '015_site_images.sql', '015_photo_library.sql', '016_story_photo.sql', '021_shared_photo_library.sql', '027_archive_photos.sql']) {
      await db.raw(readFileSync(join(__dirname, '../db/migrations', file), 'utf8'));
    }
    t.mock.method(database, 'getDb', () => db);
    t.mock.method(storage, 'deleteFile', async () => { deletes++; });
    const routes = require('../routes/photos');
    const siteText = require('../routes/site-text');
    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.use((req, res, next) => {
      req.session = { user: { role: req.get('x-test-role') || 'editor', email: 'editor@example.test' }, photoToken: 'a'.repeat(64) };
      res.render = (view, locals) => res.status(res.statusCode).json({ view, rows: locals.rows, errors: locals.errors });
      next();
    });
    app.use(siteText);
    app.use('/admin/photos', routes.admin);
    app.use(routes.media);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const id = randomUUID(), eventId = randomUUID();
    await db('field_event').insert({ event_id: eventId, revision: 1 });
    const [entry] = await db('fieldentry').insert({ event_id: eventId, fieldentryreviewstatus: 'approved', fieldentryphotoconsent: true }).returning('fieldentryid');
    await db('field_event').where({ event_id: eventId }).update({ head_entry_id: entry.fieldentryid });
    const key = `field-entries/${entry.fieldentryid}/${randomUUID()}.jpg`;
    await db('photo').insert({ fieldentryid: entry.fieldentryid, fieldentryphotospath: key });
    await db('photo_library').insert({ id, field_entry_id: entry.fieldentryid, object_key: key, status: 'approved', alt_text: 'Water tank', consent_name: 'Person', consent_date: '2025-01-02', includes_child: false });
    const [story] = await db('stories').insert({ title: 'Story', pillar: 'Basic needs', summary: 'Summary', body: 'Body', consentname: 'Person', consentdate: '2025-01-02', includeschild: false, photoid: id }).returning('storyid');
    await db('siteimage').insert({ imagekey: 'home.hero', photoid: id, objectkey: null });
    const post = (path, role, fields) => fetch(`${base}${path}`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/x-www-form-urlencoded', 'x-test-role': role },
      body: new URLSearchParams({ csrfToken: 'a'.repeat(64), ...fields }),
      redirect: 'manual',
    });
    const list = async (path) => (await (await fetch(`${base}${path}`, { headers: { 'x-test-role': 'editor' } })).json()).rows;

    assert.ok((await list('/admin/photos')).some((photo) => photo.id === id));
    assert.ok((await list('/admin/photos/picker')).some((photo) => photo.id === id));
    let response = await post(`/admin/photos/${id}/archive`, 'editor', {});
    assert.equal(response.status, 400);
    assert.match((await response.json()).errors.join(' '), /public use will stop.*remain stored/i);
    assert.equal((await db('photo_library').where({ id }).first()).status, 'approved');

    response = await post(`/admin/photos/${id}/archive`, 'viewer', { confirmArchive: 'yes' });
    assert.equal(response.status, 403);
    assert.equal((await db('photo_library').where({ id }).first()).status, 'approved');

    response = await post(`/admin/photos/${id}/archive`, 'editor', { confirmArchive: 'yes' });
    assert.equal(response.status, 302);
    assert.equal((await db('photo_library').where({ id }).first()).status, 'archived');
    assert.equal((await list('/admin/photos')).some((photo) => photo.id === id), false);
    assert.equal((await list('/admin/photos/picker')).some((photo) => photo.id === id), false);
    assert.equal((await fetch(`${base}/media/${id}`)).status, 404);
    assert.equal((await fetch(`${base}/site-image/home.hero`)).status, 404);

    response = await post(`/admin/photos/${id}/review`, 'editor', {
      alt_text: 'Water tank', consent_name: 'Person', consent_date: '2025-01-02', includes_child: 'no', confirm: 'yes',
    });
    assert.equal(response.status, 409);
    const archived = await db('photo_library').where({ id }).first();
    assert.equal(archived.status, 'archived');
    assert.equal(archived.consent_name, 'Person');
    assert.equal(archived.field_entry_id, entry.fieldentryid);
    assert.equal((await db('photo').where({ fieldentryid: entry.fieldentryid, fieldentryphotospath: key })).length, 1);
    assert.equal((await db('stories').where({ storyid: story.storyid }).first()).photoid, id);
    assert.equal((await db('siteimage').where({ imagekey: 'home.hero' }).first()).photoid, id);
    assert.equal((await db('photo_library').where({ object_key: key })).length, 1);
    assert.equal((await db('auditlog').where({ auditaction: 'photo.archived', targetid: id })).length, 1);
    assert.equal(deletes, 0);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await db.destroy();
    await admin.schema.dropSchemaIfExists(schema, true);
    await admin.destroy();
  }
});
