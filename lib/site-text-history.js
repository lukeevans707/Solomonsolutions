const { defaults } = require('./site-text');

// The lock keeps the previous value and its revision correct during concurrent edits.
async function save(db, key, text, email) {
  return db.transaction(async (trx) => {
    await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [key]);
    const current = await trx('sitetext').where({ textkey: key }).first();
    const previous = current ? current.textvalue : defaults[key];
    if (previous === text) return false;
    await trx('sitetext').insert({ textkey: key, textvalue: text, updatedat: trx.fn.now() }).onConflict('textkey').merge();
    await trx('sitetextrevision').insert({ textkey: key, previousvalue: previous, textvalue: text, actoremail: email || null });
    return true;
  });
}

module.exports = { save };
