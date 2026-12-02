const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const knex = require('knex');
const { saveInquiry } = require('../lib/inquiries');

const url = process.env.TEST_DATABASE_URL;
test('migration preserves legacy records and concurrent submissions create one row', { skip: !url }, async () => {
  const schema = `inquiry_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 2 } });
  try {
    await admin.schema.createSchema(schema);
    await db.schema.createTable('inquiry', (t) => {
      t.increments('inquiryid');
      t.text('inquiryemail');
      t.text('inquirymessage');
      t.date('inquirydate');
      t.text('inquiryfirstname');
      t.text('inquirylastname');
      t.text('inquiryphone');
    });
    await db('inquiry').insert({ inquiryemail: 'old@example.test', inquirymessage: 'Old message' });
    await db.raw(readFileSync(join(__dirname, '../db/migrations/014_inquiry_inbox.sql'), 'utf8'));
    const form = {
      interest: 'partner', orgType: 'University or school', organization: 'Example', name: 'Ada Example',
      email: 'ada@example.test', phone: '123', message: 'I can help', sourcePage: '/get-involved',
      newsletter: true, consent: true,
    };
    const results = await Promise.all([
      db.transaction((trx) => saveInquiry(trx, form)),
      db.transaction((trx) => saveInquiry(trx, form)),
    ]);
    assert.deepEqual(results.sort(), ['duplicate', 'saved']);
    const rows = await db('inquiry').orderBy('inquiryid');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].inquiryemail, 'old@example.test');
    assert.equal(rows[0].inquirymessage, 'Old message');
    assert.equal(rows[0].inquiryfingerprint, null);
    const { sourcePage, ...answers } = form;
    assert.deepEqual(rows[1].inquiryform, answers);
    assert.equal(rows[1].inquirysourcepage, sourcePage);
  } finally {
    await db.destroy();
    await admin.raw('DROP SCHEMA IF EXISTS ?? CASCADE', [schema]);
    await admin.destroy();
  }
});
