// Permanently deleting a person from People (beneficiaries, inquiries, donors).
// Admins only (permission 'people:delete'); everyone else can only edit, and
// donors also have the softer "Remove donor".
//
// Each delete runs in one transaction: the person's own rows go first, then
// the person. Inquiry replies, CRM notes and extra contacts are normally
// protected by database triggers; `SET LOCAL srca.person_delete` lets this
// transaction (and only it) delete them (migration 035). The audit log keeps
// the record id and what was deleted, never the name or contact details.
//
// What stays:
//   * Field reports stay (they are shared visit records and feed the public
//     figures); the person is only taken off them.
//   * An inquiry converted into a donor keeps that donor, and the reverse.
const crypto = require('crypto');
const audit = require('./audit');

function token(req) {
  if (!req.session.personDeleteToken) req.session.personDeleteToken = crypto.randomBytes(32).toString('hex');
  return req.session.personDeleteToken;
}
function validToken(req, supplied) {
  const expected = req.session && req.session.personDeleteToken;
  if (typeof expected !== 'string' || typeof supplied !== 'string' || !/^[0-9a-f]{64}$/.test(supplied)) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(supplied, 'hex'));
}

async function unlock(trx) {
  await trx.raw("SET LOCAL srca.person_delete = 'on'");
}

/** Counts shown in the confirmation popup, so the admin knows what goes with the person. */
async function donorSummary(db, id) {
  const row = await db('donation').where({ donorid: id })
    .first(db.raw('count(*)::int as gifts'), db.raw('coalesce(sum(donationamount), 0)::float as total'));
  return { gifts: row ? row.gifts : 0, total: row ? row.total : 0 };
}

const KINDS = {
  beneficiary: {
    table: 'beneficiary', key: 'beneficiaryid', target: 'contact',
    async children(trx, id) {
      return { fieldReportLinks: await trx('fieldentrybeneficiary').where({ beneficiaryid: id }).del() };
    },
  },
  inquiry: {
    table: 'inquiry', key: 'inquiryid', target: 'inquiry',
    async children(trx, id) {
      return {
        replies: await trx('inquiryreply').where({ inquiryid: id }).del(),
        notes: await trx('crmnote').where({ inquiryid: id }).del(),
        extraContacts: await trx('crmcontact').where({ inquiryid: id }).del(),
        contactLog: await trx('inquirycontactlog').where({ inquiryid: id }).del(),
      };
    },
  },
  donor: {
    table: 'donor', key: 'donorid', target: 'donor',
    async children(trx, id) {
      await trx('inquiry').where({ inquirydonorid: id }).update({ inquirydonorid: null });
      return {
        giftCorrections: await trx('donation_correction').where({ donorid: id }).del(),
        gifts: await trx('donation').where({ donorid: id }).del(),
        notes: await trx('crmnote').where({ donorid: id }).del(),
        extraContacts: await trx('crmcontact').where({ donorid: id }).del(),
      };
    },
  },
};

/** Deletes one person. Returns false if they no longer exist. */
async function deletePerson(db, req, kind, id) {
  const k = KINDS[kind];
  if (!k) throw new Error(`Unknown person type ${kind}`);
  return db.transaction(async (trx) => {
    const existing = await trx(k.table).where({ [k.key]: id }).forUpdate().first(k.key);
    if (!existing) return false;
    await unlock(trx);
    const removed = await k.children(trx, id);
    await trx(k.table).where({ [k.key]: id }).del();
    const details = Object.entries(removed).filter(([, n]) => n).map(([what, n]) => `${n} ${what}`).join(', ');
    await audit.record(trx, req, {
      action: `${kind}.deleted`, targetType: k.target, targetId: String(id),
      message: `Deleted ${kind} ${id}${details ? ` with ${details}` : ''}`,
    });
    return true;
  });
}

module.exports = { deletePerson, donorSummary, token, validToken, KINDS };
