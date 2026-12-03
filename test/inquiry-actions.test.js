const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const inquiries = require('../lib/inquiries');
const ai = require('../lib/ai');
const ejs = require('ejs');
const triage = require('../lib/triage');
const replies = require('../lib/replies');
const cfg = require('../data/triage-config');
const display = require('../lib/display');

test('status posts enforce permission and token, report failures, and close only after saving', async (t) => {
  const dbPath = require.resolve('../lib/db');
  const routePath = require.resolve('../routes/admin');
  const oldDb = require.cache[dbPath];
  const oldRoute = require.cache[routePath];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { getDb: () => ({}) } };
  delete require.cache[routePath];
  t.after(() => {
    if (oldDb) require.cache[dbPath] = oldDb; else delete require.cache[dbPath];
    if (oldRoute) require.cache[routePath] = oldRoute; else delete require.cache[routePath];
  });
  let saved = true;
  const setStatus = t.mock.method(inquiries, 'setStatus', async () => {
    if (saved === 'error') throw new Error('database error');
    return saved;
  });
  let available = false;
  t.mock.method(ai, 'availability', async () => available ? { ok: true } : { ok: false, reason: 'auth' });
  const sort = t.mock.method(triage, 'runTriage', async () => ({ ok: true }));
  const draft = t.mock.method(replies, 'draftWithAi', async () => ({ ok: true, needsStaff: [] }));
  t.mock.method(inquiries, 'board', async () => inquiries.STATUSES.map((st) => ({ ...st, cards: [], total: 0 })));
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = { user: { role: req.get('x-role') || 'admin' }, inquiryStatusToken: 'secret' };
    res.render = (view, locals) => res.json({ view, ...locals });
    next();
  });
  app.use('/admin', require('../routes/admin'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (status, options = {}) => fetch(base + '/admin/inquiries/1/status', {
    method: 'POST', redirect: 'manual', headers: { Accept: 'application/json', ...(options.headers || {}) },
    body: new URLSearchParams({ token: options.token || 'secret', status }),
  });
  assert.equal((await post('contacted', { token: 'wrong' })).status, 403);
  assert.equal((await post('contacted', { headers: { 'x-role': 'viewer' } })).status, 403);
  assert.equal((await post('wrong')).status, 400);
  assert.equal(setStatus.mock.callCount(), 0);
  assert.deepEqual(await (await post('contacted')).json(), { status: 'contacted' });
  assert.deepEqual(await (await post('new')).json(), { status: 'new' });
  saved = false;
  assert.equal((await post('not_interested')).status, 404);
  saved = 'error';
  assert.equal((await post('not_interested')).status, 500);
  saved = true;
  const closed = await fetch(base + '/admin/inquiries/1/status', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ token: 'secret', status: 'not_interested' }) });
  assert.equal(closed.status, 303);
  assert.equal(closed.headers.get('location'), '/admin/inquiries');
  const list = await (await fetch(base + '/admin/inquiries')).json();
  assert.deepEqual(list.statuses, inquiries.STATUSES);
  for (const endpoint of ['triage', 'reply/draft']) {
    const response = await fetch(base + '/admin/inquiries/1/' + endpoint, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ mode: 'ai' }) });
    assert.equal(response.status, 303);
  }
  assert.equal(sort.mock.callCount(), 0);
  assert.equal(draft.mock.callCount(), 0);
  available = true;
  for (const endpoint of ['triage', 'reply/draft']) {
    await fetch(base + '/admin/inquiries/1/' + endpoint, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ mode: 'ai' }) });
  }
  assert.equal(sort.mock.callCount(), 1);
  assert.equal(draft.mock.callCount(), 1);
});
test('invalid reply text re-renders form with entered values', async (t) => {
  const database = require('../lib/db');
  const extras = require('../lib/crm-extras');
  const routePath = require.resolve('../routes/admin');
  delete require.cache[routePath];
  t.after(() => { delete require.cache[routePath]; });
  t.mock.method(database, 'getDb', () => ({}));
  t.mock.method(inquiries, 'getInquiry', async () => ({ id: 1, name: 'Visitor', message: 'Hello', email: null }));
  t.mock.method(replies, 'getReplies', async () => ({ draft: { subject: 'Earlier subject', body: 'Earlier body', needsStaff: [], unsupported: [] }, approved: [] }));
  t.mock.method(ai, 'availability', async () => ({ ok: false, reason: 'disabled' }));
  t.mock.method(extras, 'list', async () => ({ notes: [], contacts: [] }));
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    req.session = { user: { role: 'editor' } };
    res.render = (view, locals) => res.status(res.statusCode).json({ view, ...locals });
    next();
  });
  app.use('/admin', require('../routes/admin'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const response = await fetch(`http://127.0.0.1:${server.address().port}/admin/inquiries/1/reply/save`, {
    method: 'POST',
    body: new URLSearchParams({ subject: 'Keep this subject', body: 'Too short' }),
  });
  assert.equal(response.status, 400);
  const result = await response.json();
  assert.equal(result.view, 'admin/inquiry');
  assert.deepEqual(result.replyFormValues, { subject: 'Keep this subject', body: 'Too short', ack: false });
  assert.ok(result.replyFormErrors.length);
});

test('status enhancement updates actions and only navigates after a successful close', async () => {
  const buttons = ['new', 'contacted', 'call_scheduled', 'nurture', 'contract_signed', 'not_interested'].map((value) => ({ value, hidden: value === 'new', disabled: false, dataset: { label: { new: 'Uncontacted', contacted: 'Contacted', call_scheduled: 'Call scheduled', nurture: 'Nurture', contract_signed: 'Contract signed', not_interested: 'Not interested' }[value] } }));
  const status = { textContent: 'Uncontacted' };
  const message = { textContent: '' };
  let handler, result = { ok: true, status: 'contacted' }, destination;
  const form = { action: '/admin/inquiries/1/status', querySelectorAll: () => buttons, addEventListener: (_, fn) => { handler = fn; } };
  const document = { getElementById: (id) => ({ 'inquiry-status-form': form, 'inquiry-status': status, 'inquiry-status-message': message })[id] };
  class FormData { constructor() { return new URLSearchParams({ token: 'secret' }); } }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/inquiry-status.js'), 'utf8'), {
    document, FormData, URLSearchParams, window: { fetch: true, location: { assign: (url) => { destination = url; } } },
    fetch: async () => ({ ok: result.ok, json: async () => result }),
  });
  const submit = (button) => handler({ submitter: button, preventDefault() {} });
  await submit(buttons[1]);
  assert.equal(status.textContent, 'Contacted');
  assert.equal(buttons[1].hidden, true);
  assert.equal(buttons[0].hidden, false);
  result = { ok: false, error: 'Save failed' };
  await submit(buttons[2]);
  assert.equal(message.textContent, 'Save failed');
  assert.equal(destination, undefined);
  assert.equal(status.textContent, 'Contacted');
  result = { ok: true, status: 'new' };
  await submit(buttons[0]);
  assert.equal(status.textContent, 'Uncontacted');
  result = { ok: true, status: 'not_interested' };
  await submit(buttons[2]);
  assert.equal(destination, '/admin/inquiries');
});

test('unavailable AI retains earlier suggestions and manual reply without a spam warning', () => {
  const inquiry = {
    id: 1, name: 'Visitor', message: 'Hello', matches: [], status: 'new', statusLabel: 'New',
    triage: { confirmed: null, spamLikely: true, ai: { status: 'done', summary: 'Earlier suggestion', type: 'other', pillar: 'none', spam: 'high' } },
  };
  const locals = {
    title: 'Inquiry', inquiry, display, triageCfg: cfg, statuses: inquiries.STATUSES,
    canManageInquiries: true, canManageDonors: false, aiEnabled: false, aiReason: 'auth',
    explain: triage.explain, replyExplain: replies.explain, statusToken: 'token', assetVersion: 'test',
    replyData: { draft: null, approved: [] }, include: () => '',
  };
  const render = (name, data) => ejs.render(fs.readFileSync(path.join(__dirname, '../views/admin', name + '.ejs'), 'utf8'), data);
  const html = render('inquiry', locals);
  assert.match(html, /<details><summary>Earlier AI suggestion and status<\/summary>/);
  assert.match(html, /Earlier suggestion/);
  assert.doesNotMatch(html, /This looks like spam/);
  assert.match(html, /value="no" selected/);
  assert.match(html, /disabled>Ask AI to organize/);
  assert.match(render('_reply', locals), /Write one by hand/);
  assert.match(render('_reply', locals), /disabled>Draft a reply with AI/);
  const available = render('inquiry', { ...locals, aiEnabled: true });
  assert.match(available, /This looks like spam/);
  assert.doesNotMatch(available, /disabled>Ask AI to organize/);
});
