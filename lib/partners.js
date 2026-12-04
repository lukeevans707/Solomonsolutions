// Partners: organizations shown in the Partners section of the home page.
// Admins add, edit and delete them on People > Partners (routes/partners.js).
// The contact name and email are for staff only; the website shows the name,
// a short description and a link to the partner's website.
const { getDb } = require('./db');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const columns = [
  'partnerid as id', 'partnername as name', 'partnerdescription as description', 'partnerwebsite as website',
  'partnercontactname as contactName', 'partneremail as email', 'partnerupdatedat as updatedAt',
];

/** Checks the form: { values, errors }. A website without http(s):// gets https:// added. */
function validate(body = {}) {
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  let website = text(body.website);
  if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
  const values = {
    name: text(body.name),
    description: text(body.description),
    website: website || null,
    contactName: text(body.contactName) || null,
    email: text(body.email).toLowerCase() || null,
  };
  const errors = [];
  if (!values.name) errors.push('Enter the partner\'s name.');
  else if (values.name.length > 120) errors.push('Keep the name under 120 characters.');
  if (values.description.length > 200) errors.push('Keep the description under 200 characters.');
  if (values.website) {
    let ok = values.website.length <= 300;
    try { const url = new URL(values.website); ok = ok && ['http:', 'https:'].includes(url.protocol) && url.hostname.includes('.'); } catch (_) { ok = false; }
    if (!ok) errors.push('Enter a website address like https://example.org.');
  }
  if (values.contactName && values.contactName.length > 120) errors.push('Keep the contact name under 120 characters.');
  if (values.email && (values.email.length > 254 || !EMAIL.test(values.email))) errors.push('Enter a valid contact email.');
  return { values, errors };
}

const row = (values) => ({
  partnername: values.name,
  partnerdescription: values.description,
  partnerwebsite: values.website,
  partnercontactname: values.contactName,
  partneremail: values.email,
});

function list(db) { return db('partner').select(columns).orderByRaw('lower(partnername)'); }
async function get(db, id) { return (await db('partner').where({ partnerid: id }).first(columns)) || null; }
async function create(db, values) {
  const [created] = await db('partner').insert(row(values)).returning('partnerid');
  return created.partnerid;
}
async function update(db, id, values) {
  return db('partner').where({ partnerid: id }).update({ ...row(values), partnerupdatedat: db.fn.now() });
}
async function remove(db, id) { return db('partner').where({ partnerid: id }).del(); }

/** Partners for the home page: name, description and website only. Never throws. */
async function publicList() {
  const dbp = getDb();
  if (!dbp) return [];
  try {
    const rows = await list(await dbp);
    return rows.map(({ id, name, description, website }) => ({ id, name, description, website }));
  } catch (err) {
    console.error('Partners: could not load the list:', err.message);
    return [];
  }
}

module.exports = { validate, list, get, create, update, remove, publicList };
