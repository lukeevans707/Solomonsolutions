const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const storage = require('../lib/storage');

test('local conditional writes publish one complete file without replacing it', async (t) => {
  const previous = process.env.S3_BUCKET;
  delete process.env.S3_BUCKET;
  const directory = `storage-test-${randomUUID()}`;
  const key = `${directory}/photo.jpg`;
  t.after(async () => {
    if (previous === undefined) delete process.env.S3_BUCKET;
    else process.env.S3_BUCKET = previous;
    await fs.rm(path.join(__dirname, '..', '.local-uploads', directory), { recursive: true, force: true });
  });
  const first = Buffer.alloc(1024 * 1024, 1);
  const second = Buffer.alloc(1024 * 1024, 2);
  const results = await Promise.all([
    storage.putFileIfAbsent(key, first, 'image/jpeg'),
    storage.putFileIfAbsent(key, second, 'image/jpeg'),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(await storage.getFile(key), results[0] ? first : second);
  assert.equal(await storage.putFileIfAbsent(key, Buffer.from('replacement'), 'image/jpeg'), false);
  assert.deepEqual(await storage.getFile(key), results[0] ? first : second);
  assert.deepEqual(await fs.readdir(path.join(__dirname, '..', '.local-uploads', directory)), ['photo.jpg']);
});

test('S3 conditional writes distinguish an existing object from storage errors', async (t) => {
  const previous = process.env.S3_BUCKET;
  process.env.S3_BUCKET = 'test-bucket';
  t.after(() => { if (previous === undefined) delete process.env.S3_BUCKET; else process.env.S3_BUCKET = previous; });
  const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
  let failure;
  const calls = [];
  t.mock.method(S3Client.prototype, 'send', async (command) => {
    calls.push(command);
    if (failure) throw failure;
    return {};
  });
  const body = Buffer.from('photo');
  assert.equal(await storage.putFileIfAbsent('key.jpg', body, 'image/jpeg'), true);
  assert.ok(calls[0] instanceof PutObjectCommand);
  assert.deepEqual(calls[0].input, { Bucket: 'test-bucket', Key: 'key.jpg', Body: body, ContentType: 'image/jpeg', IfNoneMatch: '*' });
  failure = Object.assign(new Error('already exists'), { $metadata: { httpStatusCode: 412 } });
  assert.equal(await storage.putFileIfAbsent('key.jpg', body, 'image/jpeg'), false);
  failure = new Error('storage unavailable');
  await assert.rejects(storage.putFileIfAbsent('key.jpg', body, 'image/jpeg'), /storage unavailable/);
});
