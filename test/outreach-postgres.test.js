// Runs the outreach SQL against a real Postgres (set TEST_DATABASE_URL).
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const knex = require('knex');
const outreach = require('../lib/outreach');

const url = process.env.TEST_DATABASE_URL;
const env = { SES_FROM_EMAIL: 'srca@example.test', APP_BASE_URL: 'https://example.test', SESSION_SECRET: 's' };

test('confirmations, five business day follow-ups and the weekly newsletter each send once', { skip: !url }, async () => {
  const schema = `outreach_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 4 } });
  try {
    await admin.schema.createSchema(schema);
    await db.raw(`
      CREATE TABLE inquiry (
        inquiryid INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, inquiryemail TEXT, inquiryfirstname TEXT,
        inquirydate DATE, inquiryreceivedat TIMESTAMPTZ DEFAULT now(), inquirystatus TEXT NOT NULL DEFAULT 'new',
        inquirynewsletteroptin BOOLEAN NOT NULL DEFAULT FALSE, inquiryisspam BOOLEAN, inquiryaispam TEXT, inquirytriagedat TIMESTAMPTZ);
      CREATE TABLE staffaccount (loginemail TEXT, accessrole TEXT, isactive BOOLEAN, removedat TIMESTAMPTZ);
      CREATE TABLE donor (donorid INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, donoremail TEXT,
        donoremailnewsletteroptin BOOLEAN NOT NULL DEFAULT FALSE, donorremovedat TIMESTAMPTZ);
      CREATE TABLE stories (storyid SERIAL PRIMARY KEY, title TEXT, summary TEXT, pillar TEXT, published BOOLEAN,
        consentwithdrawnat TIMESTAMPTZ, updatedat TIMESTAMPTZ DEFAULT now());`);
    const migration = readFileSync(join(__dirname, '../db/migrations/028_email_outreach.sql'), 'utf8');
    await db.raw(migration);
    await db.raw(migration); // safe to run twice

    await db('staffaccount').insert([
      { loginemail: 'boss@example.test', accessrole: 'admin', isactive: true },
      { loginemail: 'viewer@example.test', accessrole: 'viewer', isactive: true },
    ]);
    const today = db.raw("(now() at time zone 'Pacific/Guadalcanal')::date");
    const overdue = db.raw("(now() at time zone 'Pacific/Guadalcanal')::date - 8");
    const [fresh, old, oldSpam, oldDone] = await db('inquiry').insert([
      { inquiryemail: 'Ada@Example.test', inquiryfirstname: 'Ada', inquirydate: today, inquirynewsletteroptin: true },
      { inquiryemail: 'old@example.test', inquiryreceivedat: db.raw("now() - interval '8 days'") },
      { inquiryemail: 'spam@example.test', inquirydate: overdue, inquiryaispam: 'high' },
      { inquiryemail: 'done@example.test', inquirydate: overdue, inquirystatus: 'contacted' },
    ]).returning('inquiryid');
    await db('donor').insert([
      { donoremail: 'ada@example.test', donoremailnewsletteroptin: true },
      { donoremail: 'donor@example.test', donoremailnewsletteroptin: true },
      { donoremail: 'quiet@example.test', donoremailnewsletteroptin: false },
    ]);
    await db('stories').insert([
      { title: 'Shown', summary: 'S', pillar: 'Education', published: true },
      { title: 'Withdrawn', summary: 'W', pillar: 'Education', published: true, consentwithdrawnat: db.fn.now() },
      { title: 'Draft', summary: 'D', pillar: 'Education', published: false },
    ]);

    // Confirmation: two servers race; only one email goes out.
    const sent = [];
    const send = async (m) => { sent.push(m); };
    const both = await Promise.all([1, 2].map(() => outreach.confirmInquiry(db, fresh.inquiryid, { send, env })));
    assert.deepEqual(both.sort(), [false, true]);
    assert.deepEqual(sent.map((m) => m.to), ['Ada@Example.test']);

    // Follow-up: only the 8-day-old, still-new, non-spam inquiry; once.
    sent.length = 0;
    assert.deepEqual(await outreach.followUpOverdue(db, { send, env }), [old.inquiryid]);
    assert.deepEqual(await outreach.followUpOverdue(db, { send, env }), []);
    assert.deepEqual(sent.map((m) => m.to), ['srcaadmin@gmail.com']);
    assert.ok(!sent[0].text.includes(`/inquiries/${oldSpam.inquiryid}`) && !sent[0].text.includes(`/inquiries/${oldDone.inquiryid}`));

    // Newsletter: one copy per opted-in address, only published stories, once a week.
    assert.deepEqual((await outreach.newsletterRecipients(db)).map((e) => e.toLowerCase()).sort(), ['ada@example.test', 'donor@example.test']);
    sent.length = 0;
    const monday = new Date('2026-12-07T16:30:00Z');
    const first = await outreach.sendNewsletter(db, { now: monday, send, env, gapMs: 0 });
    assert.equal(first.status, 'sent');
    assert.equal(first.sent, 2);
    assert.ok(sent[0].text.includes('Shown') && !sent[0].text.includes('Withdrawn') && !sent[0].text.includes('Draft'));
    assert.equal((await outreach.sendNewsletter(db, { now: monday, send, env, gapMs: 0 })).status, 'already-sent');
    assert.equal((await outreach.sendNewsletter(db, { trigger: 'manual', now: monday, send, env, gapMs: 0 })).status, 'already-sent');
    const issue = await db('newsletterissue').first();
    assert.equal(issue.issuesent, 2);

    // Unsubscribe clears every opt-in for the address, whatever its case.
    assert.equal(await outreach.unsubscribe(db, 'ADA@example.test'), 2);
    assert.deepEqual(await outreach.newsletterRecipients(db), ['donor@example.test']);
  } finally {
    await admin.schema.dropSchemaIfExists(schema, true);
    await db.destroy();
    await admin.destroy();
  }
});
