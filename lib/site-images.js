const { S3Client, ListObjectsV2Command, GetObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');

// Only explicitly identified image positions can become public.
const slots = Object.freeze({
  'home.hero': true,
  'education.image': true,
  'education.example': true,
  'basic-needs.before': true,
  'basic-needs.after': true,
  'basic-needs.example': true,
  'job-creation.image': true,
  'job-creation.example': true,
});
const allowed = /\.(?:jpe?g|png|webp)$/i;
let client;
function s3() {
  if (!process.env.S3_BUCKET) throw new Error('S3 storage is not configured');
  if (!client) client = new S3Client({ region: process.env.AWS_REGION });
  return client;
}
function isImageKey(key) {
  return typeof key === 'string' && key.length > 0 && key.length <= 1024 && allowed.test(key);
}
async function list() {
  const results = [];
  let token;
  do {
    const page = await s3().send(new ListObjectsV2Command({ Bucket: process.env.S3_BUCKET, ContinuationToken: token }));
    for (const item of page.Contents || []) if (isImageKey(item.Key) && item.ETag) results.push({ key: item.Key, etag: item.ETag });
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return results;
}
async function head(key) {
  if (!isImageKey(key)) throw new Error('Invalid image key');
  const object = await s3().send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }));
  // Large originals make the public site unusable on the slow connections SRCA serves.
  if (object.ContentLength > 500 * 1024) throw new Error('Photo exceeds the 500 KB limit');
  if (object.ContentType && !['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'].includes(object.ContentType.toLowerCase())) throw new Error('Unsupported image type');
  return object;
}
async function get(key, expectedEtag) {
  const object = await head(key);
  // Approval belongs to the exact file reviewed, not a later replacement at the same key.
  if (expectedEtag && object.ETag !== expectedEtag) throw new Error('Approved photo has changed');
  return s3().send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key, IfMatch: expectedEtag || object.ETag }));
}
function mime(key) {
  return /\.png$/i.test(key) ? 'image/png' : /\.webp$/i.test(key) ? 'image/webp' : 'image/jpeg';
}
module.exports = { slots, list, head, get, isImageKey, mime };
