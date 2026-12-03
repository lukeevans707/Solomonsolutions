const test = require('node:test');
const assert = require('node:assert/strict');
const outreach = require('../lib/outreach');

const env = { SES_FROM_EMAIL: 'SRCA <srca@example.org>', APP_BASE_URL: 'https://example.org/', SESSION_SECRET: 'test-secret' };

// A stand-in for knex that records the update it was asked to make and
// returns `rows` for update().returning(...) and plain reads.
function fakeDb(tables) {
  const db = (table) => {
    const chain = new Proxy({}, {
      get(_, prop) {
        if (prop === 'then') return (resolve) => resolve(tables[table] || []);
        if (prop === 'returning') return () => Promise.resolve(tables[`${table}:update`] || []);
        return () => chain;
      },
    });
    return chain;
  };
  db.fn = { now: () => 'now()' };
  return db;
}

test('confirmation is off until SES_FROM_EMAIL is set', async () => {
  const sent = [];
  const ok = await outreach.confirmInquiry(fakeDb({ 'inquiry:update': [{ inquiryemail: 'ada@example.org', inquiryfirstname: 'Ada' }] }), 1, { send: async (m) => sent.push(m), env: {} });
  assert.equal(ok, false);
  assert.equal(sent.length, 0);
});

test('the visitor is emailed at the address they gave, by first name', async () => {
  const sent = [];
  const db = fakeDb({ 'inquiry:update': [{ inquiryemail: ' ada@example.org ', inquiryfirstname: 'Ada' }] });
  const ok = await outreach.confirmInquiry(db, 1, { send: async (m) => sent.push(m), env });
  assert.equal(ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'ada@example.org');
  assert.equal(sent[0].from, env.SES_FROM_EMAIL);
  assert.match(sent[0].text, /^Dear Ada,/);
  assert.match(sent[0].text, /5 business days/);
  assert.ok(sent[0].text.includes('https://example.org/stories'));
});

test('an inquiry already confirmed (claimed by another server) is not emailed again', async () => {
  const sent = [];
  const ok = await outreach.confirmInquiry(fakeDb({ 'inquiry:update': [] }), 1, { send: async (m) => sent.push(m), env });
  assert.equal(ok, false);
  assert.equal(sent.length, 0);
});

test('a failed confirmation is logged without the address and never thrown', async () => {
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const db = fakeDb({ 'inquiry:update': [{ inquiryemail: 'ada@example.org', inquiryfirstname: null }] });
    const ok = await outreach.confirmInquiry(db, 1, { send: async () => { throw new Error('not verified'); }, env });
    assert.equal(ok, false);
    assert.ok(errors.some((e) => e.includes('not verified')));
    assert.ok(!errors.some((e) => e.includes('ada@example.org')));
  } finally {
    console.error = original;
  }
});

test('the five business day reminder goes only to the SRCA admin inbox', async () => {
  const sent = [];
  const db = fakeDb({ 'inquiry:update': [{ inquiryid: 9 }, { inquiryid: 4 }], staffaccount: [{ loginemail: 'a@srca.org' }, { loginemail: 'b@srca.org' }] });
  const ids = await outreach.followUpOverdue(db, { send: async (m) => sent.push(m), env });
  assert.deepEqual(ids, [4, 9]);
  assert.deepEqual(sent.map((m) => m.to), ['srcaadmin@gmail.com']);
  assert.match(sent[0].subject, /2 inquiries have waited 5 business days/);
  assert.ok(sent[0].text.includes('https://example.org/admin/inquiries/4'));
  assert.ok(sent[0].text.includes('https://example.org/admin/inquiries/9'));
});

test('no overdue inquiries means no reminder', async () => {
  const sent = [];
  const ids = await outreach.followUpOverdue(fakeDb({ 'inquiry:update': [] }), { send: async (m) => sent.push(m), env });
  assert.deepEqual(ids, []);
  assert.equal(sent.length, 0);
});

test('unsubscribe links only work for the address they were made for', () => {
  const t = outreach.unsubscribeToken('Ada@Example.org', env);
  assert.ok(outreach.validUnsubscribe('ada@example.org', t, env));
  assert.ok(!outreach.validUnsubscribe('bob@example.org', t, env));
  assert.ok(!outreach.validUnsubscribe('ada@example.org', t.slice(0, 31) + (t[31] === 'a' ? 'b' : 'a'), env));
  assert.ok(!outreach.validUnsubscribe('ada@example.org', t, { SESSION_SECRET: 'other' }));
  const url = new URL(outreach.unsubscribeUrl('Ada@Example.org', env));
  assert.equal(url.origin + url.pathname, 'https://example.org/newsletter/unsubscribe');
  assert.equal(url.searchParams.get('e'), 'ada@example.org');
});

test('the newsletter is due from Monday 9 AM Utah time, and weeks start on Monday', () => {
  // 7 Dec 2026 is a Monday; Utah is UTC-7 in December.
  assert.equal(outreach.newsletterDue(new Date('2026-12-07T15:59:00Z')), false);
  assert.equal(outreach.newsletterDue(new Date('2026-12-07T16:00:00Z')), true);
  assert.equal(outreach.newsletterDue(new Date('2026-12-08T16:00:00Z')), false);
  assert.equal(outreach.issueWeek(new Date('2026-12-07T16:00:00Z')), '2026-12-07');
  assert.equal(outreach.issueWeek(new Date('2026-12-03T20:00:00Z')), '2026-11-30');
  // Sunday evening in Utah is still the previous week, though it's Monday in UTC.
  assert.equal(outreach.issueWeek(new Date('2026-12-07T03:00:00Z')), '2026-11-30');
});

test('each newsletter carries the latest stories and the reader\'s own unsubscribe link', () => {
  const { subject, text } = outreach.buildNewsletter({
    stories: [{ storyid: 3, title: 'New classroom', summary: 'Desks arrived.' }],
    week: '2026-12-07', base: 'https://example.org', unsubscribe: 'https://example.org/newsletter/unsubscribe?e=a&t=b',
  });
  assert.match(subject, /week of 2026-12-07/);
  assert.ok(text.includes('New classroom'));
  assert.ok(text.includes('https://example.org/stories/3'));
  assert.ok(text.trim().endsWith('Unsubscribe: https://example.org/newsletter/unsubscribe?e=a&t=b'));
});

test('the scheduled newsletter does nothing before Monday 9 AM or when email is off', async () => {
  const db = () => { throw new Error('should not touch the database'); };
  assert.deepEqual(await outreach.sendNewsletter(db, { env: {} }), { status: 'off' });
  assert.deepEqual(await outreach.sendNewsletter(db, { env, now: new Date('2026-12-03T20:00:00Z') }), { status: 'not-due' });
});
