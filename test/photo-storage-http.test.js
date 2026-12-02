const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const database = require('../lib/db');
const audit = require('../lib/audit');
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');

test('photo uploads report storage failures and clean up after database failure', async (t) => {
  const previousBucket = process.env.S3_BUCKET;
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  delete process.env.S3_BUCKET;
  t.after(() => {
    if (previousBucket === undefined) delete process.env.S3_BUCKET; else process.env.S3_BUCKET = previousBucket;
    if (previousEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousEnv;
  });
  let transactionFailure = false;
  let transactions = 0;
  t.mock.method(database, 'getDb', () => ({
    transaction: async (callback) => {
      transactions++;
      if (transactionFailure) throw new Error('database unavailable');
      await callback(() => ({ insert: async () => {} }));
    },
  }));
  t.mock.method(audit, 'record', async () => {});
  const calls = [];
  let s3Failure = false;
  t.mock.method(S3Client.prototype, 'send', async (command) => {
    calls.push(command);
    if (s3Failure) throw new Error('S3 unavailable');
    return {};
  });
  const routes = require('../routes/photos');
  const app = express();
  app.use((req, res, next) => {
    req.session = { user: { role: 'editor' }, photoToken: 'a'.repeat(64) };
    next();
  });
  app.use('/admin/photos', routes.admin);
  const server = app.listen(0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function upload() {
    const form = new FormData();
    form.set('csrfToken', 'a'.repeat(64));
    form.set('image', new Blob([Buffer.from('89504e470d0a1a0a00000000', 'hex')], { type: 'image/png' }), 'photo.png');
    return fetch(`${base}/admin/photos/upload`, { method: 'POST', headers: { origin: base }, body: form, redirect: 'manual' });
  }
  let response = await upload();
  assert.equal(response.status, 503);
  assert.match(await response.text(), /storage is not configured/i);
  assert.equal(transactions, 0);
  process.env.S3_BUCKET = 'test-bucket';
  s3Failure = true;
  response = await upload();
  assert.equal(response.status, 503);
  assert.equal(transactions, 0);
  assert.ok(calls.at(-1) instanceof PutObjectCommand);
  s3Failure = false;
  transactionFailure = true;
  response = await upload();
  assert.equal(response.status, 503);
  assert.ok(calls.at(-2) instanceof PutObjectCommand);
  assert.ok(calls.at(-1) instanceof DeleteObjectCommand);
  assert.equal(calls.at(-1).input.Key, calls.at(-2).input.Key);
  assert.equal(calls.at(-1).input.Bucket, 'test-bucket');
});
