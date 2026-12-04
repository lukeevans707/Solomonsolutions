// Imports images that were uploaded straight to the bucket (for example the
// "People Pictures/" folder) into the Photo library on Site Editor > Photos.
//
// Converting iPhone photos takes a lot of memory, too much for the small app
// server (it can take the website down while it runs). So the import has two
// steps; run them as often as you like, nothing is ever imported twice:
//
//   1. On a laptop, signed in to AWS (README "Importing photos"):
//        S3_BUCKET=<bucket> AWS_REGION=ap-southeast-2 node scripts/import-photos.js --convert
//      reads each original from S3, converts and shrinks it, and saves the JPEG
//      as library/<new id>.jpg with a small note in photo-imports/ saying where
//      it came from. No database needed; the website is not touched.
//   2. On the app server through CloudShell:
//        node scripts/import-photos.js --register --eb-env <file>
//      adds a Photo library record for each converted photo. Only database
//      rows: it takes seconds. Photos already in the library are skipped.
//
// Other options:
//   --dry-run          list what would happen, change nothing (either step)
//   --prefix "Other/"  a different folder (default "People Pictures/")
//   --delete-source    with --register: delete each original once it is in the library
//   (no step option)   the old one-step import on this machine: convert and register
//
// For each image (JPEG, PNG, WebP or HEIC; other files such as PDFs are left alone):
//   * HEIC photos from iPhones are converted to JPEG, because browsers can't show HEIC;
//   * every image is turned upright, resized to at most 2000 px and saved as a
//     JPEG under the 3 MB limit the library serves;
//   * its record is approved with the consent SRCA confirmed for these photos on
//     2026-12-03, and a description taken from its file name (staff can change
//     it on Site Editor > Photos).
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
const CONVERT = arg('--convert') !== -1;
const REGISTER = arg('--register') !== -1;
const DELETE_SOURCE = arg('--delete-source') !== -1;
const NOTES = 'photo-imports/';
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

/** The note saved with each converted photo, named after its original so a re-run finds it. */
const noteKey = (source) => `${NOTES}${crypto.createHash('sha256').update(source).digest('hex').slice(0, 32)}.json`;

/** Originals already imported, by any earlier run (the audit log names each one). */
async function importedSources(db) {
  const rows = await db('auditlog').where({ auditaction: 'photo.imported', auditoutcome: 'success' }).select('auditmessage');
  return new Set(rows.map((r) => String(r.auditmessage || '').replace(/^Imported from /, '')));
}

async function addRecord(db, { id, objectKey, source, alt }) {
  await db.transaction(async (trx) => {
    // SRCA confirmed consent for these photos on 2026-12-03 (as migration 033 did for the library).
    await trx('photo_library').insert({ id, object_key: objectKey, alt_text: alt || 'Photo from Solomon Rise & Care', ...CONSENT });
    await trx('auditlog').insert({ auditaction: 'photo.imported', auditoutcome: 'success', targettype: 'photo', targetid: id, auditmessage: `Imported from ${source}`.slice(0, 500) });
  });
}

async function openDb() {
  const dbp = getDb();
  if (!dbp) throw new Error('No database configured.');
  return dbp;
}

/** Step 1: convert each original not converted yet; no database. */
async function convert(images) {
  const notes = new Set((await listFiles(NOTES)).map((f) => f.key));
  const todo = images.filter((f) => !notes.has(noteKey(f.key)));
  console.log(`${images.length - todo.length} already converted, ${todo.length} to convert.`);
  if (DRY_RUN) { todo.forEach((f) => console.log(`  would convert  ${f.key}`)); return 0; }
  let failed = 0;
  for (const [i, f] of todo.entries()) {
    const id = crypto.randomUUID();
    const objectKey = `library/${id}.jpg`;
    try {
      const jpeg = await toJpeg(await storage.getFile(f.key), f.key);
      await storage.putFile(objectKey, jpeg, 'image/jpeg');
      const note = { id, objectKey, source: f.key, alt: describe(f.key), convertedAt: new Date().toISOString() };
      await storage.putFile(noteKey(f.key), Buffer.from(JSON.stringify(note)), 'application/json');
      console.log(`  [${i + 1}/${todo.length}] converted  ${path.basename(f.key)}  (${Math.round(jpeg.length / 1024)} KB)`);
    } catch (err) {
      failed += 1;
      console.log(`  [${i + 1}/${todo.length}] FAILED     ${path.basename(f.key)}: ${err.message}`);
    }
  }
  console.log(`Converted ${todo.length - failed}, ${failed} failed. Next: run --register on the server (README "Importing photos").`);
  return failed;
}

/** Step 2: add a library record for each converted photo; database only. */
async function register() {
  const db = await openDb();
  try {
    const done = await importedSources(db);
    const notes = await listFiles(NOTES);
    const counts = { added: 0, already: 0, failed: 0 };
    for (const n of notes) {
      let note;
      try {
        note = JSON.parse((await storage.getFile(n.key)).toString('utf8'));
        if (!/^[0-9a-f-]{36}$/.test(note.id) || note.objectKey !== `library/${note.id}.jpg` || typeof note.source !== 'string') throw new Error('unreadable note');
      } catch (err) {
        counts.failed += 1;
        console.log(`  skipped ${n.key}: ${err.message}`);
        continue;
      }
      const exists = await db('photo_library').where({ id: note.id }).first('id');
      if (exists || done.has(note.source)) {
        // Already in the library (this note, or an earlier one-step import of the same original).
        counts.already += 1;
        if (DRY_RUN) { console.log(`  already in the library  ${note.source}`); continue; }
        if (!exists) await storage.deleteFile(note.objectKey).catch(() => {}); // the spare converted copy
        await storage.deleteFile(n.key);
        continue;
      }
      if (DRY_RUN) { console.log(`  would add  ${note.source}  → "${note.alt || '(description needed)'}"`); counts.added += 1; continue; }
      try {
        await addRecord(db, note);
        done.add(note.source);
        await storage.deleteFile(n.key);
        if (DELETE_SOURCE) await storage.deleteFile(note.source).catch(() => {});
        counts.added += 1;
        console.log(`  added  ${path.basename(note.source)}`);
      } catch (err) {
        counts.failed += 1;
        console.log(`  FAILED ${path.basename(note.source)}: ${err.message}`);
      }
    }
    const total = await db('photo_library').count({ n: '*' }).first();
    console.log(`${DRY_RUN ? 'Would add' : 'Added'} ${counts.added}, ${counts.already} already in the library, ${counts.failed} failed. The library now has ${total.n} photos.`);
    return counts.failed;
  } finally {
    await db.destroy();
  }
}

/** The old one-step import (convert and register on this machine). Skips originals already imported. */
async function oneStep(images) {
  const db = await openDb();
  try {
    const done = await importedSources(db);
    const todo = images.filter((f) => !done.has(f.key));
    console.log(`${images.length - todo.length} already imported, ${todo.length} to import.`);
    if (DRY_RUN) { todo.forEach((f) => console.log(`  would import  ${f.key}  → "${describe(f.key) || '(description needed)'}"`)); return 0; }
    let failed = 0;
    for (const f of todo) {
      const id = crypto.randomUUID();
      const objectKey = `library/${id}.jpg`;
      try {
        await storage.putFile(objectKey, await toJpeg(await storage.getFile(f.key), f.key), 'image/jpeg');
        try { await addRecord(db, { id, objectKey, source: f.key, alt: describe(f.key) }); } catch (err) { await storage.deleteFile(objectKey).catch(() => {}); throw err; }
        if (DELETE_SOURCE) await storage.deleteFile(f.key);
        console.log(`  imported  ${path.basename(f.key)}`);
      } catch (err) {
        failed += 1;
        console.log(`  FAILED    ${path.basename(f.key)}: ${err.message}`);
      }
    }
    console.log(`${todo.length - failed} imported, ${failed} failed.`);
    return failed;
  } finally {
    await db.destroy();
  }
}

async function main() {
  if (!PREFIX || ['library/', 'field-entries/', 'businesses/', NOTES].some((p) => PREFIX.startsWith(p))) {
    console.error('Choose a folder that is not one the app manages (library/, field-entries/, businesses/, photo-imports/).');
    process.exitCode = 1;
    return;
  }
  if (CONVERT && REGISTER) { console.error('Run --convert and --register as separate steps.'); process.exitCode = 1; return; }
  let failed;
  if (REGISTER) {
    failed = await register();
  } else {
    const files = await listFiles(PREFIX);
    const images = files.filter((f) => IMAGE.test(f.key));
    const skipped = files.filter((f) => !IMAGE.test(f.key));
    console.log(`${PREFIX}: ${images.length} image(s), ${skipped.length} other file(s) left alone${skipped.length ? `: ${skipped.map((f) => path.basename(f.key)).join(', ')}` : ''}.`);
    failed = CONVERT ? await convert(images) : await oneStep(images);
  }
  if (failed) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err) => { console.error('Import failed:', err.message); process.exitCode = 1; });
}

module.exports = { describe, toJpeg, noteKey, convert, register };
