// File storage for field photos.
// On AWS, photos go to the stack's private S3 bucket (S3_BUCKET). The bucket
// blocks all public access: staff will see photos through short-lived signed
// links, and only consented photos ever reach the public site.
// Without S3_BUCKET (local development) files go to .local-uploads/, which git ignores.
const fs = require('fs/promises');
const path = require('path');

let s3 = null;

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
  const file = path.join(__dirname, '..', '.local-uploads', key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body);
  return key;
}

async function getFile(key) {
  if (process.env.S3_BUCKET) {
    const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
    if (!s3) s3 = new S3Client({ region: process.env.AWS_REGION });
    const object = await s3.send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }));
    return Buffer.from(await object.Body.transformToByteArray());
  }
  return fs.readFile(path.join(__dirname, '..', '.local-uploads', key));
}

async function deleteFile(key) {
  if (process.env.S3_BUCKET) {
    const { S3Client, DeleteObjectCommand } = require('@aws-sdk/client-s3');
    if (!s3) s3 = new S3Client({ region: process.env.AWS_REGION });
    await s3.send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }));
  } else {
    await fs.unlink(path.join(__dirname, '..', '.local-uploads', key));
  }
}

module.exports = { putFile, getFile, deleteFile };
