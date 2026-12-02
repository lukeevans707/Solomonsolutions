const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const knex = require('knex');
const crm = require('../lib/crm');

const url = process.env.TEST_DATABASE_URL;
test('beneficiary search filters the full dataset before server pagination', { skip: !url }, async () => {
  const schema = `beneficiary_search_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  try {
    await admin.schema.createSchema(schema);
    await db.schema.createTable('beneficiary', (t) => {
      t.increments('beneficiaryid');
      t.text('beneficiaryfirstname');
      t.text('beneficiarylastname');
      t.text('beneficiaryaddress');
      t.text('beneficiaryphone');
      t.text('beneficiarymessenger');
      t.date('beneficiarybirthdate');
    });
    await db.schema.createTable('fieldentry', (t) => {
      t.increments('fieldentryid');
      t.integer('event_id');
      t.date('fieldentrydate');
    });
    await db.schema.createTable('field_event', (t) => {
      t.increments('event_id');
      t.integer('head_entry_id');
    });
    await db.schema.createTable('fieldentrybeneficiary', (t) => {
      t.integer('fieldentryid');
      t.integer('beneficiaryid');
    });
    const rows = [];
    for (let i = 0; i < 30; i += 1) {
      rows.push({ beneficiaryfirstname: 'Earlier', beneficiarylastname: String(i).padStart(2, '0'), beneficiaryaddress: 'Auki' });
      rows.push({ beneficiaryfirstname: 'Target', beneficiarylastname: `Z${String(i).padStart(2, '0')}`, beneficiaryaddress: 'Auki' });
    }
    rows.push({ beneficiaryfirstname: 'Target', beneficiarylastname: 'Other', beneficiaryaddress: 'Honiara' });
    await db('beneficiary').insert(rows);

    const first = await crm.listContacts(db, crm.parseContactFilters({}));
    assert.equal(first.contacts.some((contact) => contact.firstName === 'Target'), false);
    const filters = { q: 'Target', village: 'Auki', seen: 'no', sort: 'name_desc' };
    const matches = await crm.listContacts(db, crm.parseContactFilters(filters));
    assert.equal(matches.pager.total, 30);
    assert.equal(matches.pager.pages, 2);
    assert.equal(matches.contacts.length, 25);
    assert.equal(matches.contacts[0].lastName, 'Z29');
    const next = await crm.listContacts(db, crm.parseContactFilters({ ...filters, page: '2' }));
    assert.equal(next.contacts.length, 5);
    assert.equal(next.contacts[0].lastName, 'Z04');
    assert.ok(next.contacts.every((contact) => contact.firstName === 'Target' && contact.address === 'Auki'));
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});
