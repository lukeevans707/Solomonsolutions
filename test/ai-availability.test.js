const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ejs = require('ejs');
const Anthropic = require('@anthropic-ai/sdk');
const ai = require('../lib/ai');
const display = require('../lib/display');
const { PLACEHOLDER } = require('../lib/secrets');

test('availability checks authentication and model, shares and expires results', async (t) => {
  const originalKey = process.env.ANTHROPIC_API_KEY;
  const originalModel = process.env.ANTHROPIC_MODEL;
  t.after(() => {
    if (originalKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.ANTHROPIC_MODEL; else process.env.ANTHROPIC_MODEL = originalModel;
    ai.useClientForTests(null);
  });
  delete process.env.ANTHROPIC_API_KEY;
  assert.deepEqual(await ai.availability(), { ok: false, reason: 'disabled' });
  process.env.ANTHROPIC_API_KEY = PLACEHOLDER;
  assert.deepEqual(await ai.availability(), { ok: false, reason: 'disabled' });

  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  process.env.ANTHROPIC_API_KEY = 'test-key';
  process.env.ANTHROPIC_MODEL = 'test-model';
  let calls = 0;
  let fail = null;
  ai.useClientForTests({ models: { retrieve: async (model, params, options) => {
    calls++;
    assert.equal(model, process.env.ANTHROPIC_MODEL);
    assert.equal(params, null);
    assert.equal(options.maxRetries, 0);
    assert.equal(options.timeout, 3000);
    if (fail) throw fail;
    return { id: model };
  } } });
  assert.deepEqual(await Promise.all([ai.availability(), ai.availability()]), [{ ok: true }, { ok: true }]);
  assert.equal(calls, 1);
  assert.deepEqual(await ai.availability(), { ok: true });
  assert.equal(calls, 1);
  now += 30001;
  fail = new Anthropic.AuthenticationError(401, {}, 'bad key', new Headers());
  assert.deepEqual(await ai.availability(), { ok: false, reason: 'auth' });
  assert.deepEqual(await ai.availability(), { ok: false, reason: 'auth' });
  assert.equal(calls, 2);
  now += 10001;
  fail = new Anthropic.APIConnectionError({ message: 'offline' });
  assert.deepEqual(await ai.availability(), { ok: false, reason: 'network' });
  now += 10001;
  fail = new Anthropic.APIConnectionTimeoutError();
  assert.deepEqual(await ai.availability(), { ok: false, reason: 'timeout' });
  process.env.ANTHROPIC_MODEL = 'another-model';
  fail = null;
  assert.deepEqual(await ai.availability(), { ok: true });
  assert.equal(calls, 5);
});

test('availability times out and aborts an unresponsive model request', async (t) => {
  t.after(() => ai.useClientForTests(null));
  let signal;
  ai.useClientForTests({ models: { retrieve: (_model, _params, options) => {
    signal = options.signal;
    return new Promise(() => {});
  } } });
  assert.deepEqual(await ai.availability(), { ok: false, reason: 'timeout' });
  assert.equal(signal.aborted, true);
});

test('story list explains unavailable AI and only links when ready', async () => {
  const render = (aiStatus) => ejs.renderFile(path.join(__dirname, '../views/admin/editor.ejs'), {
    title: 'Stories', active: 'editor', currentUser: { role: 'editor' }, display, assetVersion: 'test',
    canManageStories: true, unavailable: false, posts: [], aiStatus,
  });
  const disabled = await render({ ok: false, reason: 'disabled' });
  assert.match(disabled, /<button[^>]*disabled[^>]*aria-describedby="ai-unavailable"[^>]*>Draft with AI<\/button>/);
  assert.match(disabled, /AI drafting is not configured/);
  assert.doesNotMatch(disabled, /href="\/admin\/editor\/assist"/);
  const offline = await render({ ok: false, reason: 'network' });
  assert.match(offline, /AI drafting is temporarily unavailable/);
  assert.match(offline, /write a story by hand/);
  const ready = await render({ ok: true });
  assert.match(ready, /href="\/admin\/editor\/assist">Draft with AI<\/a>/);
  assert.doesNotMatch(ready, /id="ai-unavailable"/);
});
