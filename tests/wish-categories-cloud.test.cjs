const test = require('node:test'), assert = require('node:assert/strict');
const { setup, pair, ok } = require('./cloud-fixture.cjs');
test('cloud bundle persists categories, searches notes, and keeps private wishes out of draw candidates', async () => {
  const s = setup(); await pair(s);
  const shared = await ok(s.A, 'wish.create', { title: '火锅店', note: 'CBD', category: 'food', visibility: 'shared', kind: 'mine', requestId: 'food' });
  const secret = await ok(s.A, 'wish.create', { title: '礼物', note: 'CBD', category: 'gift', visibility: 'private', kind: 'remembered', requestId: 'gift' });
  const result = await ok(s.B, 'wish.list', { category: 'food', query: 'cbd' });
  assert.equal(result.items.length, 1); assert.equal(result.items[0].category, 'food');
  assert.equal(s.db.records.get(`piggymi_wishes/${shared._id}`).category, 'food');
  assert.equal((await ok(s.B, 'wish.list', { category: 'gift', query: 'CBD' })).items.length, 0);
  const draw = await ok(s.B, 'wish.list', { ids: [shared._id, secret._id], pendingOnly: true, visibility: 'shared' });
  assert.deepEqual(draw.items.map(item => item._id), [shared._id]);
  await ok(s.A, 'wish.update', { id: shared._id, status: 'fulfilled' });
  assert.equal((await ok(s.B, 'wish.list', { pendingOnly: true })).items.length, 0);
  const stored = s.db.records.get(`piggymi_wishes/${shared._id}`); delete stored.category;
  const legacy = await ok(s.B, 'wish.list', { category: 'other' });
  assert.equal(legacy.items[0].category, 'other');
  assert.equal(s.db.records.get(`piggymi_wishes/${shared._id}`).category, undefined);
});
