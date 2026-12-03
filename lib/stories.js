// Stories on the public site: validation, saving, publishing and consent.
//
// Consent rules (from the INTEX brief and SRCA): a story can be published only
// when we record who gave consent and when; if a child is in it, a parent or
// guardian must also consent. A withdrawn story (consentwithdrawnat set) is
// never shown publicly and can't be edited back into use.
const PILLARS = ['Education', 'Basic needs', 'Job creation'];
// The only form fields we read; anything else a browser sends is ignored.
const fields = ['title', 'pillar', 'summary', 'body', 'consentName', 'consentDate', 'child', 'guardianName', 'guardianDate', 'consentConfirmed', 'photoId'];
const photos = require('./photos');

// Trimmed text for each known field (missing or non-text values become '').
function values(body) {
  return Object.fromEntries(fields.map((key) => [key, typeof body[key] === 'string' ? body[key].trim() : '']));
}

// Today's date in Honiara, not on the server's clock (AWS runs on UTC).
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Guadalcanal', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

// A real calendar date (rejects 2026-02-30) between 1900 and today.
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && value >= '1900-01-01' && value <= today();
}

// Returns a list of error messages. Drafts may be incomplete, so most checks only
// apply when publishing (draft = false), but anything a draft DOES contain must
// still be valid.
function validate(post, draft = false) {
  post = values(post);
  const errors = [];
  if ((!draft && !post.title) || post.title.length > 200) errors.push('Enter a title of up to 200 characters.');
  if ((!draft || post.pillar) && !PILLARS.includes(post.pillar)) errors.push('Choose a pillar.');
  if ((!draft && !post.summary) || post.summary.length > 500) errors.push('Enter a summary of up to 500 characters.');
  if ((!draft && !post.body) || post.body.length > 50000) errors.push('Enter a story of up to 50,000 characters.');
  if ((!draft && !post.consentName) || post.consentName.length > 200) errors.push('Enter the name of the person who gave consent.');
  if ((!draft || post.consentDate) && !validDate(post.consentDate)) errors.push('Enter a valid consent date from 1900 through today.');
  if ((!draft || post.child) && !['yes', 'no'].includes(post.child)) errors.push('Choose whether the story includes a child.');
  if ((!draft && post.child === 'yes' && !post.guardianName) || post.guardianName.length > 200) errors.push('Enter the parent or guardian who gave consent.');
  if (((!draft && post.child === 'yes') || post.guardianDate) && !validDate(post.guardianDate)) errors.push('Enter a valid guardian consent date from 1900 through today.');
  if (!draft && post.consentConfirmed !== 'yes') errors.push('Confirm that permission to publish has been given.');
  return errors;
}
// Postgres returns Date objects; <input type=date> needs YYYY-MM-DD.
function dateInput(value) {
  if (!(value instanceof Date)) return value || '';
  return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0')].join('-');
}


// Database row (lowercase column names) -> the shape the templates use.
function map(row) {
  return row && { id: row.storyid, storyid: row.storyid, title: row.title, pillar: row.pillar, summary: row.summary, body: row.body, consentName: row.consentname, consentDate: dateInput(row.consentdate), child: row.includeschild == null ? '' : row.includeschild ? 'yes' : 'no', guardianName: row.guardianname || '', guardianDate: dateInput(row.guardiandate), consentConfirmed: row.consentconfirmed ? 'yes' : '', updatedAt: row.updatedat, status: row.consentwithdrawnat ? 'withdrawn' : row.published ? 'published' : 'draft', photoId: row.photoid || '', photoAlt: '' };
}

// Attaches the story's photo only while that photo still has valid consent
// (lib/photos.js isUsable). On the public site an unusable photo is removed.
async function withPhoto(db, story, publicOnly) {
  if (story && story.photoId) {
    story.photoUsable = await photos.isUsable(db, story.photoId);
    if (story.photoUsable) {
      const photo = await db('photo_library').where('id', story.photoId).first('alt_text');
      story.photoAlt = photo ? photo.alt_text : '';
    } else if (publicOnly) {
      story.photoId = '';
    }
  }
  return story;
}

// publicOnly = true is what the public site uses: published and not withdrawn.
async function list(db, publicOnly = false) {
  const query = db('stories').orderBy('updatedat', 'desc').orderBy('storyid', 'desc');
  if (publicOnly) query.whereNull('consentwithdrawnat').where('published', true);
  return Promise.all((await query).map((row) => withPhoto(db, map(row), publicOnly)));
}

// The id check stops bad input (letters, huge numbers) before it reaches SQL.
async function find(db, id, publicOnly = false) {
  if (!/^\d+$/.test(String(id)) || Number(id) > 2147483647 || Number(id) < 1) return null;
  const query = db('stories').where('storyid', id);
  if (publicOnly) query.whereNull('consentwithdrawnat').where('published', true);
  return withPhoto(db, map((await query.first()) || null), publicOnly);
}

// Insert or update. The where clauses are safety rails: a withdrawn story can't
// be changed, and saving a draft can't silently un-publish a live story.
async function save(db, post, draft = false) {
  const row = { title: post.title, pillar: post.pillar || null, summary: post.summary, body: post.body, consentname: post.consentName, consentdate: post.consentDate || null, includeschild: post.child ? post.child === 'yes' : null, guardianname: post.guardianName || null, guardiandate: post.guardianDate || null, consentconfirmed: post.consentConfirmed === 'yes', published: !draft, photoid: post.photoId || null, updatedat: db.fn.now() };
  if (post.id && (!/^\d+$/.test(String(post.id)) || Number(post.id) > 2147483647 || Number(post.id) < 1)) return null;
  let query = db('stories');
  if (post.id) {
    query = query.where('storyid', post.id).whereNull('consentwithdrawnat');
    if (draft) query = query.where('published', false);
  }
  const result = post.id ? await query.update(row).returning('storyid') : await query.insert(row).returning('storyid');
  return result.length ? result[0].storyid : null;
}

async function publish(db, post) {
  return save(db, post);
}
// Takes a story off the public site; it stays in the database as a draft.
async function unpublish(db, id) {
  if (!/^\d+$/.test(String(id)) || Number(id) > 2147483647 || Number(id) < 1) return false;
  return Boolean(await db('stories').where({ storyid: id, published: true }).whereNull('consentwithdrawnat').update({ published: false, updatedat: db.fn.now() }));
}

// Only unpublished drafts can be deleted; published stories keep their history.
async function deleteDraft(db, id) {
  if (!/^\d+$/.test(String(id)) || Number(id) > 2147483647 || Number(id) < 1) return false;
  return Boolean(await db('stories').where({ storyid: id, published: false }).whereNull('consentwithdrawnat').del());
}


module.exports = { PILLARS, values, validate, today, list, find, save, publish, unpublish, deleteDraft };
