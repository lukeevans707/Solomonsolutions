const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const session = require('express-session');

const db = require('../lib/db');
const events = require('../field/events');
const originalGetDb = db.getDb;
const originalSaveEvent = events.saveEvent;
let saveCalls = 0;
db.getDb = () => { throw new Error('invalid event must not access database'); };
events.saveEvent = async () => { saveCalls += 1; };
const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(session({ secret: 'route-test-secret', resave: false, saveUninitialized: true }));
app.use((req, res, next) => { req.session.user = { role: 'field', staffId: 1, email: 'agent@example.test' }; next(); });
app.use('/field', require('../field/router'));
app.set('view engine', 'ejs');
let server;

test('invalid event fields return validation errors without saving or losing form values', async (t) => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.getDb = originalGetDb;
    events.saveEvent = originalSaveEvent;
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = await fetch(`${base}/field/api/events`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: '123e4567-e89b-42d3-a456-426614174000', eventType: 'home_checkin', date: '2025-01-02', site: 12 }),
  });
  assert.equal(api.status, 400);
  assert.match((await api.json()).errors.join(' '), /Village or place must be text/);

  const form = await fetch(`${base}/field/events`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ clientId: '123e4567-e89b-42d3-a456-426614174000', eventType: 'home_checkin', date: '2025-02-29', site: 'Saved place' }),
  });
  assert.equal(form.status, 400);
  const html = await form.text();
  assert.match(html, /Enter the date of the event/);
  assert.match(html, /value="2025-02-29"/);
  assert.match(html, /value="Saved place"/);
  assert.equal(saveCalls, 0);
});
