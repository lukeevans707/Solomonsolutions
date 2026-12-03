// Notes and extra contacts on a donor or an inquiry (migration 025).
// Both are add-only: CRM records are never deleted, and a note is a record of
// what was said. Every add writes its audit event in the same transaction.
// Audit messages say that a note was added, never what it says: notes can name
// people and the audit log is not the place for their content.
const audit = require('./audit');

const SUBJECTS = {
  donors: { table: 'donor', key: 'donorid', target: 'donor' },
  inquiries: { table: 'inquiry', key: 'inquiryid', target: 'inquiry' },
};
const LIMIT = 200;
const inputText = (v) => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
const validPhone = (s) => /^[ ()-]*[0-9](?:[ ()-]*[0-9]){0,12}[ ()-]*(?![\s\S])/.test(s);

function validateNote(body) {
  // Keep line breaks in a note; only trim the ends and cap the length.
  const raw = body && body.note;
  const text = typeof raw === 'string' ? raw.replace(/\r\n/g, '\n').trim() : '';
  const errors = [];
  if (raw !== undefined && typeof raw !== 'string') errors.push('Write the note as text before saving it.');
  if (!text) errors.push('Write the note before saving it.');
  else if (text.length > 2000) errors.push('Notes can be up to 2,000 characters. Shorten it or split it into two notes.');
  return { values: { note: text }, errors };
}

function validateExtraContact(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const v = {
    name: inputText(b.name),
    role: inputText(b.role),
    email: inputText(b.email).toLowerCase(),
    phone: typeof b.phone === 'string' ? b.phone.replace(/^ +| +$/g, '') : '',
  };
  const errors = [];
  if (['name', 'role', 'email', 'phone'].some((field) => b[field] !== undefined && typeof b[field] !== 'string')) errors.push('Please check the contact fields and try again.');
  for (const [field, limit, label] of [
    ['name', 120, 'Name'], ['role', 100, 'Role'], ['email', 200, 'Email'], ['phone', 40, 'Phone'],
  ]) if (v[field].length > limit) errors.push(`${label} must be ${limit} characters or fewer.`);
  if (!v.name) errors.push('Enter the contact\'s name.');
  if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errors.push('Enter a valid email address, or leave it blank.');
  if (v.phone && !validPhone(v.phone)) errors.push('Phone numbers can use up to 13 digits, spaces, hyphens and parentheses.');
  if (!v.email && !v.phone) errors.push('Enter an email address or a phone number, so there is a way to reach them.');
  return { values: v, errors };
}

const spec = (subject) => {
  const s = SUBJECTS[subject];
  if (!s) throw new Error(`Unknown CRM subject: ${subject}`);
  return s;
};

async function list(db, subject, id) {
  const { key } = spec(subject);
  if (!/^\d{1,9}$/.test(String(id))) return { notes: [], contacts: [] };
  const [notes, contacts] = await Promise.all([
    db('crmnote').where({ [key]: Number(id) })
      .select('noteid as id', 'notebody as body', 'noteauthoremail as author', 'notecreatedat as at')
      .orderBy([{ column: 'notecreatedat', order: 'desc' }, { column: 'noteid', order: 'desc' }]).limit(LIMIT),
    db('crmcontact').where({ [key]: Number(id) })
      .select('crmcontactid as id', 'crmcontactname as name', 'crmcontactrole as role', 'crmcontactemail as email', 'crmcontactphone as phone')
      .orderBy('crmcontactid').limit(LIMIT),
  ]);
  return { notes, contacts };
}

/** Returns false when the donor or inquiry doesn't exist. */
async function addNote(db, req, subject, id, v) {
  const { table, key, target } = spec(subject);
  return db.transaction(async (trx) => {
    const parent = await trx(table).where({ [key]: id }).forUpdate().first(key);
    if (!parent) return false;
    const user = req.session && req.session.user;
    const [r] = await trx('crmnote')
      .insert({ [key]: id, notebody: v.note, noteauthoremail: (user && user.email) || null })
      .returning('noteid');
    await audit.record(trx, req, { action: `${target}.note_added`, targetType: target, targetId: id, message: `Note added (note ${r.noteid})` });
    return true;
  });
}

async function addContact(db, req, subject, id, v) {
  const { table, key, target } = spec(subject);
  return db.transaction(async (trx) => {
    const parent = await trx(table).where({ [key]: id }).forUpdate().first(key);
    if (!parent) return false;
    const [r] = await trx('crmcontact')
      .insert({
        [key]: id, crmcontactname: v.name, crmcontactrole: v.role || null,
        crmcontactemail: v.email || null, crmcontactphone: v.phone || null,
      })
      .returning('crmcontactid');
    await audit.record(trx, req, { action: `${target}.contact_added`, targetType: target, targetId: id, message: `Extra contact added (contact ${r.crmcontactid})` });
    return true;
  });
}

module.exports = { SUBJECTS, validateNote, validateExtraContact, list, addNote, addContact };
