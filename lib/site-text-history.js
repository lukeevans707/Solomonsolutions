const { defaults } = require('./site-text');

// The lock keeps the previous value and its revision correct during concurrent edits.
async function saveMany(db, changes, email) {
  return db.transaction(async (trx) => {
    const changed = [];
    // Lock in a consistent order so concurrent batches cannot deadlock.
    for (const [key, text] of Object.entries(changes).sort(([a], [b]) => a.localeCompare(b))) {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [key]);
      const current = await trx('sitetext').where({ textkey: key }).first();
      const previous = current ? current.textvalue : defaults[key];
      if (previous === text) continue;
      await trx('sitetext').insert({ textkey: key, textvalue: text, updatedat: trx.fn.now() }).onConflict('textkey').merge();
      await trx('sitetextrevision').insert({ textkey: key, previousvalue: previous, textvalue: text, actoremail: email || null });
      changed.push(key);
    }
    return changed;
  });
}

async function save(db, key, text, email) {
  return (await saveMany(db, { [key]: text }, email)).length > 0;
}

// ---------- Versions (Site Editor > Version history) ----------
// A version is one save from the website editor: every revision row written in
// the same transaction (same changedat and editor). Its id is the highest
// revisionid in it, so "the site as of version V" means every change with
// revisionid <= V.

const PAGES = [
  { prefix: 'about.', path: '/', label: 'Home' },
  { prefix: 'home.stories', path: '/stories', label: 'Stories' },
  { prefix: 'impact.', path: '/impact', label: 'Impact' },
  { prefix: 'involved.', path: '/get-involved', label: 'Get involved' },
  { prefix: 'privacy.', path: '/privacy', label: 'Privacy policy' },
];
/** The public page a text key appears on (footer and link text appear on every page; '/' is used). */
function pageFor(key) {
  return PAGES.find((p) => key.startsWith(p.prefix)) || { path: '/', label: 'Home' };
}

/** Saved versions, newest first: [{ id, at, actor, keys }]. */
async function listVersions(db, limit = 100) {
  const rows = await db('sitetextrevision')
    .select(db.raw('max(revisionid)::text as id'), 'changedat as at', 'actoremail as actor', db.raw('array_agg(textkey order by textkey) as keys'))
    .groupBy('changedat', 'actoremail')
    .orderByRaw('max(revisionid) desc')
    .limit(limit);
  return rows.map((r) => ({ ...r, keys: r.keys.filter((k) => Object.hasOwn(defaults, k)) }));
}

/** The changes made in one version: [{ key, previous, value }], or null if there is no such version. */
async function versionChanges(db, id) {
  // Compared in SQL: changedat has microseconds, which a JavaScript Date drops.
  const rows = (await db.raw(`select r.* from sitetextrevision r
    join sitetextrevision v on v.revisionid = ? and r.changedat = v.changedat and r.actoremail is not distinct from v.actoremail
    order by r.revisionid`, [id])).rows;
  if (!rows.length) return null;
  // Not a version id (a row inside a version that ends later): treat as missing.
  if (String(rows[rows.length - 1].revisionid) !== String(id)) return null;
  return rows.filter((r) => Object.hasOwn(defaults, r.textkey)).map((r) => ({ key: r.textkey, previous: r.previousvalue, value: r.textvalue }));
}

/** The current text for every editable key. */
async function currentText(db) {
  const rows = await db('sitetext').select('textkey', 'textvalue');
  const saved = Object.fromEntries(rows.map((r) => [r.textkey, r.textvalue]));
  return Object.fromEntries(Object.keys(defaults).map((k) => [k, saved[k] ?? defaults[k]]));
}

/**
 * Every editable key's text as it was right after version `id`: the last
 * change at or before it; else, if the key changed later, the text before
 * that first later change; else today's text.
 */
async function textAt(db, id) {
  const [upTo, after, current] = await Promise.all([
    db.raw('select distinct on (textkey) textkey, textvalue from sitetextrevision where revisionid <= ? order by textkey, revisionid desc', [id]),
    db.raw('select distinct on (textkey) textkey, previousvalue from sitetextrevision where revisionid > ? order by textkey, revisionid asc', [id]),
    currentText(db),
  ]);
  const before = Object.fromEntries(upTo.rows.map((r) => [r.textkey, r.textvalue]));
  const later = Object.fromEntries(after.rows.map((r) => [r.textkey, r.previousvalue]));
  return Object.fromEntries(Object.keys(defaults).map((k) => [k, before[k] ?? later[k] ?? current[k]]));
}

/** Makes the website text match version `id`. Saved as a new version, so it can be undone too. */
async function restoreVersion(db, id, email) {
  const [target, current] = await Promise.all([textAt(db, id), currentText(db)]);
  const changes = Object.fromEntries(Object.entries(target).filter(([k, v]) => v !== current[k]));
  return Object.keys(changes).length ? saveMany(db, changes, email) : [];
}

module.exports = { save, saveMany, listVersions, versionChanges, textAt, currentText, restoreVersion, pageFor, PAGES };
