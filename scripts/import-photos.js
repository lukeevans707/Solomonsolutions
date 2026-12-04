// One-time import: puts images that were uploaded straight to the bucket (for
// example the "People Pictures/" folder) into the Photo library on Site Editor >
// Photos.
//
//   node scripts/import-photos.js --dry-run            list what would be imported
//   node scripts/import-photos.js                      import, then delete the originals
//   node scripts/import-photos.js --keep-source        import and keep the originals
//   node scripts/import-photos.js --prefix "Other/"    a different folder (default "People Pictures/")
// On AWS it runs on the app server through CloudShell (README "Importing photos"):
// pass --eb-env <file> to load the Beanstalk environment, like db/migrate.js.
//
// For each image (JPEG, PNG, WebP or HEIC; other files such as PDFs are left alone):
//   * HEIC photos from iPhones are converted to JPEG, because browsers can't show HEIC;
//   * every image is turned upright, resized to at most 2000 px and saved as a
//     JPEG under the 3 MB limit the library serves;
//   * it is stored as library/<new id>.jpg and gets a photo_library record,
//     approved with the consent SRCA confirmed for these photos on 2026-12-03,
//     and a description taken from its file name (staff can change it on
//     Site Editor > Photos).
// The original is deleted only after its library copy and record are saved, so
// running the script again picks up only what is left.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const arg = (name) => process.argv.indexOf(name);
const ebEnv = arg('--eb-env');
if (ebEnv !== -1) {
  const props = JSON.parse(fs.readFileSync(process.argv[ebEnv + 1], 'utf8'));
  Object.entries(props).forEach(([k, v]) => { if (process.env[k] === undefined) process.env[k] = String(v); });
}
const { getDb } = require('../lib/db');
const storage = require('../lib/storage');

const DRY_RUN = arg('--dry-run') !== -1;
const KEEP = arg('--keep-source') !== -1;
const PREFIX = arg('--prefix') !== -1 ? process.argv[arg('--prefix') + 1] : 'People Pictures/';
const IMAGE = /\.(jpe?g|png|webp|heic|heif)$/i;
const MAX_BYTES = 3 * 1024 * 1024; // routes/photos.js serves nothing larger
const MAX_SIDE = 2000;
const CONSENT = { status: 'approved', consent_name: 'Confirmed by SRCA', consent_date: '2026-12-03', includes_child: true, guardian_name: 'Confirmed by SRCA', guardian_consent_date: '2026-12-03' };

/** Every file under the prefix: [{ key, size }]. */
async function listFiles(prefix) {
  if (process.env.S3_BUCKET) {
    const { S3Client, ListObjectsV2Command } = require('@aws-sdk/client-s3');
    const s3 = new S3Client({ region: process.env.AWS_REGION });
    const out = [];
    let token;
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: process.env.S3_BUCKET, Prefix: prefix, ContinuationToken: token }));
      (page.Contents || []).forEach((o) => { if (!o.Key.endsWith('/')) out.push({ key: o.Key, size: o.Size }); });
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return out;
  }
  const root = path.join(__dirname, '..', '.local-uploads');
  const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap((d) => {
    const full = path.join(dir, d.name);
    return d.isDirectory() ? walk(full) : [{ key: path.relative(root, full).split(path.sep).join('/'), size: fs.statSync(full).size }];
  });
  return walk(path.join(root, prefix));
}

/** "Water Tank - 1.JPG" → "Water tank"; camera names (IMG_1234, att.…) → '' (staff write one). */
function describe(key) {
  const name = path.basename(key).replace(/\.[^.]+$/, '');
  if (/^(img|dsc|pxl|att)[._-]/i.test(name) || /^[\w-]{20,}$/.test(name)) return '';
  const words = name.replace(/\s*-\s*\d+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return words ? (words.charAt(0).toUpperCase() + words.slice(1).toLowerCase()).slice(0, 250) : '';
}

/** Any supported image → an upright JPEG no larger than MAX_BYTES. */
async function toJpeg(buffer, key) {
  const sharp = require('sharp');
  let input = buffer;
  if (/\.hei[cf]$/i.test(key)) {
    const convert = require('heic-convert');
    input = Buffer.from(await convert({ buffer, format: 'JPEG', quality: 0.92 }));
  }
  for (const [side, quality] of [[MAX_SIDE, 82], [MAX_SIDE, 70], [1600, 70], [1200, 65]]) {
    const out = await sharp(input).rotate().resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true }).jpeg({ quality, mozjpeg: true }).toBuffer();
    if (out.length <= MAX_BYTES) return out;
  }
  throw new Error('could not get the image under 3 MB');
}

async function main() {
  if (!PREFIX || PREFIX.startsWith('library/') || PREFIX.startsWith('field-entries/') || PREFIX.startsWith('businesses/')) {
    console.error('Choose a folder that is not one the app manages (library/, field-entries/, businesses/).');
    process.exitCode = 1;
    return;
  }
  const files = await listFiles(PREFIX);
  const images = files.filter((f) => IMAGE.test(f.key));
  const skipped = files.filter((f) => !IMAGE.test(f.key));
  console.log(`${PREFIX}: ${images.length} image(s) to import, ${skipped.length} other file(s) left alone${skipped.length ? `: ${skipped.map((f) => path.basename(f.key)).join(', ')}` : ''}.`);
  if (DRY_RUN) {
    images.forEach((f) => console.log(`  would import  ${f.key}  → "${describe(f.key) || '(description needed)'}"`));
    return;
  }

  const dbp = getDb();
  if (!dbp) { console.error('No database configured.'); process.exitCode = 1; return; }
  const db = await dbp;
  const results = [];
  try {
    for (const f of images) {
      const id = crypto.randomUUID();
      const key = `library/${id}.jpg`;
      try {
        const jpeg = await toJpeg(await storage.getFile(f.key), f.key);
        await storage.putFile(key, jpeg, 'image/jpeg');
        try {
          await db.transaction(async (trx) => {
            // SRCA confirmed consent for these photos on 2026-12-03 (as migration 033 did for the library).
            await trx('photo_library').insert({ id, object_key: key, alt_text: describe(f.key) || 'Photo from Solomon Rise & Care', ...CONSENT });
            await trx('auditlog').insert({ auditaction: 'photo.imported', auditoutcome: 'success', targettype: 'photo', targetid: id, auditmessage: `Imported from ${f.key}`.slice(0, 500) });
          });
        } catch (err) {
          await storage.deleteFile(key).catch(() => {});
          throw err;
        }
        if (!KEEP) await storage.deleteFile(f.key);
        results.push({ file: path.basename(f.key), result: 'imported', kb: Math.round(jpeg.length / 1024) });
      } catch (err) {
        results.push({ file: path.basename(f.key), result: `failed: ${err.message}`, kb: '' });
      }
    }
  } finally {
    await db.destroy();
  }
  console.table(results);
  const failed = results.filter((r) => r.result !== 'imported').length;
  console.log(`${results.length - failed} imported${KEEP ? '' : ' (originals deleted)'}, ${failed} failed. They are ready to use on Site Editor > Photos.`);
  if (failed) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err) => { console.error('Import failed:', err.message); process.exitCode = 1; });
}

module.exports = { describe, toJpeg };
