// File storage for field photos.
// On AWS, photos go to the stack's private S3 bucket (S3_BUCKET). The bucket
// blocks all public access: staff will see photos through short-lived signed
// links, and only consented photos ever reach the public site.
// Without S3_BUCKET (local development) files go to .local-uploads/, which git ignores.
const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');

// The S3 client is created on first use, so local development never loads the AWS SDK.
let s3 = null;

// Local disk isn't shared between load-balanced instances, so production refuses to fall back to it.
function requireLocalStorage() {
  if (process.env.NODE_ENV === 'production') {
    const err = new Error('S3_BUCKET must be configured for photo storage in production.');
    err.code = 'S3_BUCKET_REQUIRED';
    throw err;
  }
}

async function putFile(key, body, contentType) {
  if (process.env.S3_BUCKET) {
    const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
    if (!s3) s3 = new S3Client({ region: process.env.AWS_REGION });
    await s3.send(new PutObjectCommand({
      Bucket: process.env.S3_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
    }));
    return key;
  }
  requireLocalStorage();
  const file = path.join(__dirname, '..', '.local-uploads', key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body);
  return key;
}

// Writes only if the key doesn't exist yet; returns false when it already did, and never overwrites.
// S3: IfNoneMatch '*' makes S3 answer 412 when the object exists.
// Local: write a temp file, then hard-link it to the final name. link() fails with EEXIST if the name is taken,
// so two writers can't both win and nobody can read a half-written file.
async function putFileIfAbsent(key, body, contentType) {
  if (process.env.S3_BUCKET) {
    const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
    if (!s3) s3 = new S3Client({ region: process.env.AWS_REGION });
    try {
      await s3.send(new PutObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
        IfNoneMatch: '*',
      }));
      return true;
    } catch (err) {
      if (err.$metadata && err.$metadata.httpStatusCode === 412) return false;
      throw err;
    }
  }
  requireLocalStorage();
  const file = path.join(__dirname, '..', '.local-uploads', key);
  const directory = path.dirname(file);
  await fs.mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `.${randomUUID()}.tmp`);
  const handle = await fs.open(temporary, 'wx');
  try {
    try { await handle.writeFile(body); } finally { await handle.close(); }
    try {
      await fs.link(temporary, file);
      return true;
    } catch (err) {
      if (err.code === 'EEXIST') return false;
      throw err;
    }
  } finally {
    await fs.unlink(temporary).catch((err) => { if (err.code !== 'ENOENT') throw err; });
  }
}

// Returns the whole file as a Buffer.
async function getFile(key) {
  if (process.env.S3_BUCKET) {
    const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
    if (!s3) s3 = new S3Client({ region: process.env.AWS_REGION });
    const object = await s3.send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }));
    return Buffer.from(await object.Body.transformToByteArray());
  }
  requireLocalStorage();
  return fs.readFile(path.join(__dirname, '..', '.local-uploads', key));
}

async function deleteFile(key) {
  if (process.env.S3_BUCKET) {
    const { S3Client, DeleteObjectCommand } = require('@aws-sdk/client-s3');
    if (!s3) s3 = new S3Client({ region: process.env.AWS_REGION });
    await s3.send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }));
  } else {
    requireLocalStorage();
    await fs.unlink(path.join(__dirname, '..', '.local-uploads', key));
  }
}

module.exports = { putFile, putFileIfAbsent, getFile, deleteFile };
