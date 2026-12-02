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

module.exports = { save, saveMany };
