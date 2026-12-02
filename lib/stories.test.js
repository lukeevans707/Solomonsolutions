const { test } = require('node:test');
const assert = require('node:assert/strict');
const stories = require('./stories');

const valid = { title: 'A story', pillar: 'Education', summary: 'A summary', body: 'The story', consentName: 'Contributor', consentDate: '2020-01-01', child: 'no', guardianName: '', guardianDate: '', consentConfirmed: 'yes' };

test('publishing requires valid permission including guardian consent for children', () => {
  assert.deepEqual(stories.validate(valid), []);
  assert.ok(stories.validate({ ...valid, child: 'yes' }).some((error) => error.includes('guardian')));
  assert.deepEqual(stories.validate({ ...valid, child: 'yes', guardianName: 'Guardian', guardianDate: '2020-01-01' }), []);
  assert.ok(stories.validate({ ...valid, consentDate: '2020-02-30', consentConfirmed: '' }).length >= 2);
  assert.ok(stories.validate({ ...valid, pillar: '' }).some((error) => error.includes('pillar')));
});

test('invalid story ids do not reach the database', async () => {
  assert.equal(await stories.find(() => { throw new Error('unexpected query'); }, 'not-an-id', true), null);
});
