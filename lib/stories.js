const PILLARS = ['Education', 'Basic needs', 'Job creation'];
const fields = ['title', 'pillar', 'summary', 'body', 'consentName', 'consentDate', 'child', 'guardianName', 'guardianDate', 'consentConfirmed', 'photoId'];
const photos = require('./photos');

function values(body) {
  return Object.fromEntries(fields.map((key) => [key, typeof body[key] === 'string' ? body[key].trim() : '']));
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && value <= new Date().toISOString().slice(0, 10);
}

function validate(post) {
  const errors = [];
  if (!post.title || post.title.length > 200) errors.push('Enter a title of up to 200 characters.');
  if (!PILLARS.includes(post.pillar)) errors.push('Choose a pillar.');
  if (!post.summary || post.summary.length > 500) errors.push('Enter a summary of up to 500 characters.');
  if (!post.body || post.body.length > 50000) errors.push('Enter a story of up to 50,000 characters.');
  if (!post.consentName || post.consentName.length > 200) errors.push('Enter the name of the person who gave consent.');
  if (!validDate(post.consentDate)) errors.push('Enter a valid consent date that is not in the future.');
  if (!['yes', 'no'].includes(post.child)) errors.push('Choose whether the story includes a child.');
  if (post.child === 'yes' && (!post.guardianName || post.guardianName.length > 200)) errors.push('Enter the parent or guardian who gave consent.');
  if (post.child === 'yes' && !validDate(post.guardianDate)) errors.push('Enter a valid guardian consent date that is not in the future.');
  if (post.consentConfirmed !== 'yes') errors.push('Confirm that permission to publish has been given.');
  return errors;
}

function map(row) {
  return row && { id: row.storyid, storyid: row.storyid, title: row.title, pillar: row.pillar, summary: row.summary, body: row.body, consentName: row.consentname, consentDate: row.consentdate, child: row.includeschild ? 'yes' : 'no', guardianName: row.guardianname || '', guardianDate: row.guardiandate || '', consentConfirmed: '', updatedAt: row.updatedat, status: row.consentwithdrawnat ? 'withdrawn' : 'published', photoId: row.photoid || '', photoAlt: '' };
}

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

async function list(db, publicOnly = false) {
  const query = db('stories').orderBy('updatedat', 'desc').orderBy('storyid', 'desc');
  if (publicOnly) query.whereNull('consentwithdrawnat');
  return Promise.all((await query).map((row) => withPhoto(db, map(row), publicOnly)));
}

async function find(db, id, publicOnly = false) {
  if (!/^\d+$/.test(String(id)) || Number(id) > 2147483647 || Number(id) < 1) return null;
  const query = db('stories').where('storyid', id);
  if (publicOnly) query.whereNull('consentwithdrawnat');
  return withPhoto(db, map(await query.first()), publicOnly);
}

async function publish(db, post) {
  const row = { title: post.title, pillar: post.pillar, summary: post.summary, body: post.body, consentname: post.consentName, consentdate: post.consentDate, includeschild: post.child === 'yes', guardianname: post.child === 'yes' ? post.guardianName : null, guardiandate: post.child === 'yes' ? post.guardianDate : null, consentwithdrawnat: null, photoid: post.photoId || null, updatedat: db.fn.now() };
  if (post.id && (!/^\d+$/.test(String(post.id)) || Number(post.id) > 2147483647 || Number(post.id) < 1)) return null;
  const result = post.id ? await db('stories').where('storyid', post.id).update(row).returning('storyid') : await db('stories').insert(row).returning('storyid');
  return result.length ? result[0].storyid : null;
}

module.exports = { PILLARS, values, validate, list, find, publish };
