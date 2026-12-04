const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const knex = require('knex');
const b = require('./businesses');

const day = (over = {}) => ({ clientId: randomUUID(), workDate: '2026-11-03', hours: '24', employees: '4', wage: '10', revenue: '1500', ...over });

test('offers the current month and the 11 before it, newest first', () => {
  const months = b.recentMonths(new Date(2026, 1, 15));
  assert.equal(months.length, 12);
  assert.deepEqual(months[0], { key: '2026-02', label: 'February 2026' });
  assert.deepEqual(months[11], { key: '2025-03', label: 'March 2025' });
  assert.ok(b.isRecentMonth('2025-03', new Date(2026, 1, 15)));
  assert.ok(!b.isRecentMonth('2025-02', new Date(2026, 1, 15)));
});

test('a labor day needs a date, hours, employees and wage; blank expense rows are skipped', () => {
  const ok = b.validateLaborDay({ ...day(), expenseType: ['supplies', ''], expenseAmount: ['250', ''] }, new Date(2026, 11, 3));
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.values.expenses, [{ type: 'supplies', amount: '250' }]);

  const bad = b.validateLaborDay({ ...day({ workDate: '2026-12-25', employees: '2.5', hours: '' }), expenseType: 'rent', expenseAmount: '0' }, new Date(2026, 11, 3));
  assert.ok(bad.errors.some((e) => /future/.test(e)));
  assert.ok(bad.errors.some((e) => /employees/.test(e)));
  assert.ok(bad.errors.some((e) => /hours/.test(e)));
  assert.ok(bad.errors.some((e) => /expense 1/.test(e)));
  assert.ok(b.validateLaborDay({ ...day(), expenseType: 'bribes', expenseAmount: '5' }).errors.some((e) => /type/.test(e)));
});

test('a profile needs a title', () => {
  assert.deepEqual(b.validateProfile({ name: '  Bakery  ', description: 'Bread', active: 'on' }).values, { name: 'Bakery', description: 'Bread', active: true });
  assert.ok(b.validateProfile({ name: ' ' }).errors.length);
});

test('labor days save once, wait for review, and feed the monthly statement', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const url = process.env.TEST_DATABASE_URL;
  const schema = `business_test_${randomBytes(8).toString('hex')}`;
  const admin = knex({ client: 'pg', connection: url });
  const db = knex({ client: 'pg', connection: url, searchPath: [schema], pool: { min: 0, max: 4 } });
  try {
    await admin.schema.createSchema(schema);
    await db.raw('CREATE TABLE staff (staffid INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY, stafffirstname TEXT, stafflastname TEXT, staffemail TEXT);');
    const migration = readFileSync(join(__dirname, '../db/migrations/032_businesses.sql'), 'utf8');
    await db.raw(migration);
    await db.raw(migration); // safe to run twice
    await db.raw('ALTER TABLE business ADD COLUMN businessphotoid UUID'); // migration 033 (photo_library is not in this schema)
    const profiles = await b.listProfiles(db, { activeOnly: true });
    assert.deepEqual(profiles.map((p) => p.name), ['Café & shave ice shop', 'Farming & gardens', 'HER Project']);
    const cafe = profiles[0].id;

    const first = day({ expenses: [{ type: 'supplies', amount: '300' }, { type: 'transport', amount: '50' }] });
    assert.equal((await b.addLaborDay(db, cafe, first, null)).duplicate, false);
    assert.equal((await b.addLaborDay(db, cafe, first, null)).duplicate, true); // double tap
    const rejected = await b.addLaborDay(db, cafe, day({ revenue: '9999', expenses: [] }), null);
    await b.addLaborDay(db, cafe, day({ workDate: '2026-10-31', expenses: [] }), null); // another month

    const pending = await b.pendingReports(db);
    assert.equal(pending.length, 3);
    assert.equal(pending[0].businessName, 'Café & shave ice shop');
    await db.transaction((trx) => b.decide(trx, rejected.id, 'rejected', null));
    assert.equal(await db.transaction((trx) => b.decide(trx, rejected.id, 'approved', null)), false); // already reviewed

    const s = await b.monthStatement(db, cafe, '2026-11');
    assert.equal(s.days, 1);
    assert.equal(s.pending, 1);
    assert.equal(s.revenue, 1500);
    assert.equal(s.wages, 240); // 24 hours × 10
    assert.deepEqual(s.expenses.map((e) => [e.type, e.amount]), [['supplies', 300], ['transport', 50]]);
    assert.equal(s.net, 1500 - 240 - 350);

    const days = await b.laborDays(db, cafe);
    assert.equal(days.length, 3);
    assert.equal(days.find((d) => d.id === rejected.id).status, 'rejected');

    // Klin Koko arrives hidden, at the end (migration 035).
    await db.raw(readFileSync(join(__dirname, '../db/migrations/035_klin_koko_and_person_delete.sql'), 'utf8').split('-- Inquiry replies')[0]);
    let all = await b.listProfiles(db);
    assert.deepEqual(all.map((p) => [p.name, p.active]), [['Café & shave ice shop', true], ['Farming & gardens', true], ['HER Project', true], ['Klin Koko', false]]);
    const id = (name) => all.find((p) => p.name === name).id;
    // Drag order: HER first, Farming hidden, Klin Koko shown.
    assert.equal(await b.saveOrder(db, [id('HER Project'), id('Café & shave ice shop'), id('Klin Koko')], [id('Farming & gardens')]), true);
    all = await b.listProfiles(db);
    assert.deepEqual(all.map((p) => [p.name, p.active]), [['HER Project', true], ['Café & shave ice shop', true], ['Klin Koko', true], ['Farming & gardens', false]]);
    // A stale page (missing a business, or listing one twice) changes nothing.
    assert.equal(await b.saveOrder(db, [id('HER Project')], [id('Farming & gardens')]), false);
    assert.equal(await b.saveOrder(db, [id('HER Project'), id('HER Project'), id('Café & shave ice shop')], [id('Klin Koko'), id('Farming & gardens')]), false);
    // A new business goes to the end; showing one from its edit page moves it to the end too.
    const bakery = await b.saveProfile(db, 0, { name: 'Bakery', description: '', active: true });
    await b.saveProfile(db, id('Farming & gardens'), { name: 'Farming & gardens', description: '', active: true });
    all = await b.listProfiles(db, { activeOnly: true });
    assert.deepEqual(all.map((p) => p.name), ['HER Project', 'Café & shave ice shop', 'Klin Koko', 'Bakery', 'Farming & gardens']);
    assert.ok(all.some((p) => p.id === bakery));
  } finally {
    await db.destroy();
    await admin.schema.dropSchemaIfExists(schema, true);
    await admin.destroy();
  }
});
