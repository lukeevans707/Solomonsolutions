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

test('production without a bucket refuses all local storage operations', async (t) => {
  const previousBucket = process.env.S3_BUCKET;
  const previousEnv = process.env.NODE_ENV;
  delete process.env.S3_BUCKET;
  process.env.NODE_ENV = 'production';
  t.after(() => {
    if (previousBucket === undefined) delete process.env.S3_BUCKET; else process.env.S3_BUCKET = previousBucket;
    if (previousEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousEnv;
  });
  const key = `storage-test-${randomUUID()}/photo.png`;
  for (const operation of [
    () => storage.putFile(key, Buffer.from('image'), 'image/png'),
    () => storage.putFileIfAbsent(key, Buffer.from('image'), 'image/png'),
    () => storage.getFile(key),
    () => storage.deleteFile(key),
  ]) await assert.rejects(operation(), { code: 'S3_BUCKET_REQUIRED' });
  await assert.rejects(fs.access(path.join(__dirname, '..', '.local-uploads', key)), { code: 'ENOENT' });
});

test('S3 photo operations preserve bytes and propagate failures without local fallback', async (t) => {
  const previous = process.env.S3_BUCKET;
  process.env.S3_BUCKET = 'test-bucket';
  t.after(() => { if (previous === undefined) delete process.env.S3_BUCKET; else process.env.S3_BUCKET = previous; });
  const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
  const calls = [];
  let failure;
  const body = Buffer.from('photo');
  t.mock.method(S3Client.prototype, 'send', async (command) => {
    calls.push(command);
    if (failure) throw failure;
    return { Body: { transformToByteArray: async () => body } };
  });
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
    const key = `storage-test-${randomUUID()}/photo`;
    assert.equal(await storage.putFile(key, body, type), key);
    assert.ok(calls.at(-1) instanceof PutObjectCommand);
    assert.deepEqual(calls.at(-1).input, { Bucket: 'test-bucket', Key: key, Body: body, ContentType: type });
    assert.deepEqual(await storage.getFile(key), body);
    assert.ok(calls.at(-1) instanceof GetObjectCommand);
    assert.deepEqual(calls.at(-1).input, { Bucket: 'test-bucket', Key: key });
    await storage.deleteFile(key);
    assert.ok(calls.at(-1) instanceof DeleteObjectCommand);
    assert.deepEqual(calls.at(-1).input, { Bucket: 'test-bucket', Key: key });
    failure = new Error('S3 unavailable');
    await assert.rejects(storage.putFile(key, body, type), /S3 unavailable/);
    await assert.rejects(fs.access(path.join(__dirname, '..', '.local-uploads', key)), { code: 'ENOENT' });
    failure = null;
  }
});
