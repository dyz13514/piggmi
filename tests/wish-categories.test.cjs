const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore, createStore } = require('../miniprogram/data/local-store.js');
const profile = require('../miniprogram/domain/profile.js');
const spaces = require('../miniprogram/domain/spaces.js');
const wishes = require('../miniprogram/domain/wishes.js');
const { makeClock, makeIds } = require('./helpers.cjs');
const a = { userId: 'demo-a' }, b = { userId: 'demo-b' };
const input = (requestId, extra = {}) => ({ title: '晚餐', kind: 'mine', visibility: 'shared', requestId, ...extra });
async function setup() {
  const store = createMemoryStore(), deps = { clock: makeClock(), ids: makeIds() };
  await profile.getOrCreateProfile(store, a); await profile.getOrCreateProfile(store, b);
  await spaces.createSpace(store, a, deps);
  await spaces.acceptInvite(store, b, { token: (await spaces.createInvite(store, a, deps)).token }, deps);
  return { store, deps };
}
test('categories survive edits and missing legacy category reads as other without migrating storage', async () => {
  const { store, deps } = await setup();
  const food = await wishes.create(store, a, input('food', { category: 'food' }), deps);
  assert.equal(food.category, 'food');
  assert.equal((await wishes.update(store, a, { id: food._id, status: 'preparing' }, deps)).category, 'food');
  assert.equal((await wishes.update(store, a, { id: food._id, category: 'place' }, deps)).category, 'place');
  const seed = store.read(); delete seed.wishes[0].category;
  let writes = 0;
  const legacy = createStore({ read: () => seed, write: () => writes++ });
  assert.equal((await wishes.get(legacy, a, { id: food._id })).category, 'other');
  assert.equal((await wishes.list(legacy, a, { category: 'other' })).items.length, 1);
  assert.equal(writes, 0);
  assert.equal((await wishes.update(legacy, a, { id: food._id, note: '旧记录仍可编辑' }, deps)).category, 'other');
});
test('search and category filtering run before pagination and respect private access', async () => {
  const { store, deps } = await setup();
  for (let i = 0; i < 25; i++) await wishes.create(store, a, input('f' + i, { title: '店 ' + i, note: 'CBD 火锅', category: 'food' }), deps);
  await wishes.create(store, a, input('place', { category: 'place', title: 'CBD' }), deps);
  await wishes.create(store, a, input('secret', { category: 'food', title: 'CBD 私密', visibility: 'private' }), deps);
  const first = await wishes.list(store, b, { category: 'food', query: 'cbd' });
  const second = await wishes.list(store, b, { category: 'food', query: 'cbd', cursor: first.nextCursor });
  assert.equal(first.items.length, 20); assert.equal(second.items.length, 5); assert.equal(second.nextCursor, null);
  assert.equal(new Set([...first.items, ...second.items].map(v => v._id)).size, 25);
  assert.equal((await wishes.list(store, b, { query: '私密' })).items.length, 0);
  for (const invalid of [{ category: 'bad' }, { query: 42 }, { query: 'x'.repeat(101) }, { pendingOnly: 'yes' }, { ids: [''] }, { ids: 'bad' }]) {
    await assert.rejects(wishes.list(store, a, invalid), { code: 'INVALID_INPUT' });
  }
  await assert.rejects(wishes.create(store, a, input('bad', { category: 'bad' }), deps), { code: 'INVALID_INPUT' });
});
test('draw candidate revalidation excludes fulfilled, deleted, private and foreign wishes', async () => {
  const { store, deps } = await setup();
  const good = await wishes.create(store, a, input('good', { category: 'food' }), deps);
  const done = await wishes.create(store, a, input('done', { status: 'fulfilled' }), deps);
  const secret = await wishes.create(store, a, input('private', { visibility: 'private' }), deps);
  const removed = await wishes.create(store, a, input('deleted'), deps);
  await wishes.remove(store, a, { id: removed._id }, deps);
  const data = { pendingOnly: true, ids: [good._id, done._id, secret._id, removed._id, 'foreign'] };
  assert.deepEqual((await wishes.list(store, b, data)).items.map(v => v._id), [good._id]);
  await wishes.update(store, a, { id: good._id, visibility: 'private' }, deps);
  assert.equal((await wishes.list(store, b, data)).items.length, 0);
});

test('status filtering precedes pagination, combines with search/category and protects private wishes', async () => {
  const { store, deps } = await setup();
  for (let i = 0; i < 23; i++) await wishes.create(store, a, input('ready' + i, { category: 'food', title: '晚餐 ' + i, status: 'preparing' }), deps);
  await wishes.create(store, a, input('wanted', { category: 'food', status: 'wanted' }), deps);
  await wishes.create(store, a, input('done', { category: 'food', status: 'fulfilled' }), deps);
  await wishes.create(store, a, input('secret-ready', { category: 'food', status: 'preparing', visibility: 'private' }), deps);
  const filters = { category: 'food', query: '晚餐', status: 'preparing' };
  const first = await wishes.list(store, b, filters);
  const second = await wishes.list(store, b, { ...filters, cursor: first.nextCursor });
  assert.equal(first.items.length, 20); assert.equal(second.items.length, 3);
  assert.equal(new Set([...first.items, ...second.items].map(v => v._id)).size, 23);
  assert.equal(second.nextCursor, null);
  assert.equal((await wishes.list(store, b, { status: 'wanted' })).items.length, 1);
  assert.equal((await wishes.list(store, b, { status: 'fulfilled' })).items.length, 1);
  assert.equal((await wishes.list(store, b, { status: 'pending' })).items.every(v => v.status !== 'fulfilled'), true);
  assert.equal((await wishes.list(store, b, { status: 'preparing', visibility: 'private' })).items.length, 0);
  assert.equal((await wishes.list(store, a, { status: 'preparing', visibility: 'private' })).items.length, 1);
  for (const status of ['bad', null, 42]) await assert.rejects(wishes.list(store, a, { status }), { code: 'INVALID_INPUT' });
});
