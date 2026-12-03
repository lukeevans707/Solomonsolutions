const test = require('node:test');
const assert = require('node:assert/strict');
const notify = require('../lib/notify');

// A stand-in for knex: every query method returns the same chain, and awaiting
// it gives the rows for the table that was asked about.
function fakeDb({ inquiry, staff }) {
  return (table) => {
    const rows = table === 'staffaccount' ? staff : inquiry ? [inquiry] : [];
    const chain = new Proxy({}, {
      get(_, prop) {
        if (prop === 'then') return (resolve) => resolve(rows);
        if (prop === 'first') return () => Promise.resolve(rows[0]);
        return () => chain;
      },
    });
    return chain;
  };
}

const inquiry = { inquiryid: 7, inquiryinterest: 'donate', inquiryfirstname: 'Ada', inquirymessage: 'Secret text', inquiryemail: 'ada@example.org' };
const staff = [{ loginemail: 'a@srca.org' }, { loginemail: 'A@srca.org ' }, { loginemail: 'b@srca.org' }, { loginemail: '' }];

test('nothing is sent until SES_FROM_EMAIL is set', async () => {
  const sent = [];
  const n = await notify.notifyNewInquiry(fakeDb({ inquiry, staff }), 7, { send: async (m) => sent.push(m), env: {} });
  assert.equal(n, 0);
  assert.equal(sent.length, 0);
});

test('each distinct staff address gets one email, with no visitor details', async () => {
  const sent = [];
  const env = { SES_FROM_EMAIL: 'noreply@srca.org', APP_BASE_URL: 'https://example.org/' };
  const n = await notify.notifyNewInquiry(fakeDb({ inquiry, staff }), 7, { send: async (m) => sent.push(m), env });
  assert.equal(n, 2);
  assert.deepEqual(sent.map((m) => m.to), ['a@srca.org', 'b@srca.org']);
  const { subject, text } = sent[0];
  assert.match(subject, /Donate/);
  assert.ok(text.includes('https://example.org/admin/inquiries/7'));
  for (const secret of ['Ada', 'Secret text', 'ada@example.org']) {
    assert.ok(!subject.includes(secret) && !text.includes(secret), `${secret} must not be emailed`);
  }
});

test('a failing send is logged, counted out, and never thrown', async () => {
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const env = { SES_FROM_EMAIL: 'noreply@srca.org' };
    const send = async ({ to }) => { if (to === 'a@srca.org') throw new Error('SES said no'); };
    const n = await notify.notifyNewInquiry(fakeDb({ inquiry, staff }), 7, { send, env });
    assert.equal(n, 1);
    assert.ok(errors.some((e) => e.includes('SES said no')));
    assert.ok(!errors.some((e) => e.includes('@srca.org')), 'addresses stay out of logs');
  } finally {
    console.error = original;
  }
});

test('an inquiry that no longer exists sends nothing', async () => {
  const n = await notify.notifyNewInquiry(fakeDb({ inquiry: null, staff }), 99, { send: async () => { throw new Error('should not send'); }, env: { SES_FROM_EMAIL: 'x@y.org' } });
  assert.equal(n, 0);
});

test('only admins and editors are notified', () => {
  assert.deepEqual(notify.NOTIFY_ROLES, ['admin', 'editor']);
});
