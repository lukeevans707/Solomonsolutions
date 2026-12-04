const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const inquiries = require('../lib/inquiries');

function memoryDb() {
  const rows = new Map();
  function db(table) {
    assert.equal(table, 'inquiry');
    let grouped = false;
    let counted = false;
    let selected = false;
    const query = {
      insert(row) {
        return { onConflict(column) {
          assert.equal(column, 'inquiryfingerprint');
          return { ignore() { return { async returning() {
            if (rows.has(row.inquiryfingerprint)) return [];
            rows.set(row.inquiryfingerprint, { ...row, inquiryid: rows.size + 1, inquirystatus: 'new' });
            return [{ inquiryid: rows.size }];
          } }; } };
        } };
      },
      where(key) {
        if (typeof key === 'string') return query;
        return { whereRaw(sql, [form]) {
          assert.equal(sql, 'inquiryform = ?::jsonb');
          return { async first() {
            const row = rows.get(key.inquiryfingerprint);
            return row && row.inquiryform === form ? { inquiryid: row.inquiryid } : undefined;
          } };
        } };
      },
      whereNull() { return query; },
      groupBy() { grouped = true; return query; },
      select() { selected = true; return query; },
      count() { counted = true; return query; },
      async first() {
        if (counted) return { n: rows.size };
        if (selected) return { overdue: 0, oldest: rows.size ? 0 : null, week: rows.size };
      },
      orderByRaw() { return query; },
      limit() { return query; },
      async offset() { return [...rows.values()].map((row) => ({ ...row, agedays: 0 })); },
      then(resolve, reject) {
        // The CRM board awaits its query directly (lib/inquiries.js board()).
        return Promise.resolve(grouped ? [{ inquirystatus: 'new', n: rows.size }] : [...rows.values()].map((row) => ({ ...row, agedays: 0, rank: 1 }))).then(resolve, reject);
      },
    };
    return query;
  }
  db.raw = (sql) => sql;
  db.fn = { now: () => 'now' };
  db.rows = rows;
  db.transaction = async (work) => {
    const before = new Map(rows);
    try { return await work(db); } catch (err) {
      rows.clear();
      before.forEach((v, k) => rows.set(k, v));
      throw err;
    }
  };
  return db;
}

const form = {
  interest: 'other', orgType: 'University or school', organization: 'School',
  name: 'Ada  Example', email: 'ada@example.org', phone: '+677 12345', country: 'Solomon Islands', message: 'I can help.',
  sourcePage: '/get-involved', newsletter: true, consent: true,
};

test('duplicate matching uses every answer and excludes source metadata', async () => {
  const db = memoryDb();
  assert.equal(await inquiries.saveInquiry(db, form), 'saved');
  assert.equal(await inquiries.saveInquiry(db, { ...form, sourcePage: '/other' }), 'duplicate');
  for (const [field, value] of Object.entries(form)) {
    if (field === 'sourcePage') continue;
    const changed = { ...form, [field]: typeof value === 'boolean' ? !value : value + 'x' };
    assert.equal(await inquiries.saveInquiry(db, changed), 'saved', field);
  }
  const row = [...db.rows.values()][0];
  const { sourcePage, ...answers } = form;
  assert.deepEqual(JSON.parse(row.inquiryform), answers);
  assert.equal(row.inquirysourcepage, sourcePage);
  assert.equal(row.inquiryphone, form.phone);
  assert.equal(row.inquiryinterest, form.interest);
  assert.equal(row.inquiryorgtype, form.orgType);
  assert.equal(row.inquiryorganization, form.organization);
  assert.equal(row.inquirynewsletteroptin, true);
  assert.equal(row.inquirycontactconsent, true);
});

test('a fingerprint collision cannot be reported as a duplicate', async () => {
  const db = memoryDb();
  await inquiries.saveInquiry(db, form);
  const row = [...db.rows.values()][0];
  row.inquiryform = '{}';
  await assert.rejects(inquiries.saveInquiry(db, form), /fingerprint collision/);
});

test('submission fails closed, keeps inputs, and inbox requires staff', async (t) => {
  const db = memoryDb();
  let connected = true;
  let validCaptcha = false;
  const dbPath = require.resolve('../lib/db');
  const captchaPath = require.resolve('../lib/captcha');
  const publicPath = require.resolve('../routes/public');
  const adminPath = require.resolve('../routes/admin');
  const old = [dbPath, captchaPath, publicPath, adminPath].map((path) => require.cache[path]);
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
    getDb: () => connected ? Promise.resolve(db) : null, isConfigured: () => connected,
  } };
  require.cache[captchaPath] = { id: captchaPath, filename: captchaPath, loaded: true, exports: {
    consumeCaptcha: async () => validCaptcha,
  } };
  delete require.cache[publicPath];
  delete require.cache[adminPath];
  t.after(() => [dbPath, captchaPath, publicPath, adminPath].forEach((path, i) => {
    if (old[i]) require.cache[path] = old[i]; else delete require.cache[path];
  }));
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = req.get('x-test-role') ? { user: { role: req.get('x-test-role') } } : {};
    res.render = (view, locals) => res.json({ view, ...locals });
    next();
  });
  app.use('/admin', require('../routes/admin'));
  app.use(require('../routes/public'));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const body = new URLSearchParams({ ...form, newsletter: 'yes', consent: 'yes', privacyConsent: 'yes', altcha: 'proof' });
  async function send() {
    const response = await fetch(`${base}/get-involved`, { method: 'POST', body });
    return { status: response.status, body: await response.json() };
  }
  body.delete('privacyConsent');
  let rejected = await send();
  assert.equal(rejected.status, 400);
  assert.ok(rejected.body.errors.includes('Agree to the privacy policy.'));
  assert.equal(rejected.body.values.message, form.message);
  assert.equal(db.rows.size, 0);
  body.set('privacyConsent', 'no');
  rejected = await send();
  assert.equal(rejected.status, 400);
  assert.ok(rejected.body.errors.includes('Agree to the privacy policy.'));
  body.set('privacyConsent', 'yes');
  let result = await send();
  assert.equal(result.status, 400);
  assert.equal(result.body.values.message, form.message);
  assert.equal(db.rows.size, 0);
  connected = false;
  validCaptcha = true;
  result = await send();
  assert.equal(result.status, 503);
  assert.equal(result.body.values.organization, form.organization);
  const anonymous = await fetch(`${base}/admin/inquiries`, { redirect: 'manual' });
  assert.equal(anonymous.status, 302);
  const field = await fetch(`${base}/admin/inquiries`, { headers: { 'x-test-role': 'field' } });
  assert.equal(field.status, 403);
  const viewer = await fetch(`${base}/admin/inquiries`, { headers: { 'x-test-role': 'viewer' } });
  assert.equal(viewer.status, 200);
  connected = true;
  result = await send();
  assert.equal(result.body.duplicate, false);
  body.set('name', `  ${form.name}  `);
  result = await send();
  assert.equal(result.body.duplicate, true);
  const storedViewer = await fetch(`${base}/admin/inquiries`, { headers: { 'x-test-role': 'viewer' } });
  assert.equal(storedViewer.status, 200);
  const inbox = await storedViewer.json();
  const uncontacted = inbox.columns.find((c) => c.value === 'new');
  assert.equal(uncontacted.total, 1);
  assert.equal(uncontacted.cards[0].name, 'Ada Example');
  assert.equal(uncontacted.cards[0].organization, form.organization);
  const simple = new URLSearchParams({ name: 'Simple Visitor', email: 'simple@example.org', country: 'Fiji', message: 'Hello', privacyConsent: 'yes', altcha: 'proof' });
  const simpleResponse = await fetch(`${base}/get-involved`, { method: 'POST', body: simple });
  assert.equal(simpleResponse.status, 200);
  assert.equal((await simpleResponse.json()).duplicate, false);
  body.set('message', 'x'.repeat(5001));
  result = await send();
  assert.equal(result.status, 400);
  assert.equal(result.body.values.message.length, 5001);
  assert.equal(db.rows.size, 2);
  let limited;
  for (let i = 0; i < 21; i += 1) limited = await send();
  assert.equal(limited.status, 429);
  assert.equal(limited.body.values.message.length, 5001);
  assert.equal(limited.body.values.consent, true);
});
