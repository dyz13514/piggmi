const test = require('node:test'), assert = require('node:assert/strict');
const { createStore } = require('../miniprogram/data/local-store.js');
const { createLocalTransport } = require('../miniprogram/services/local-transport.js');
const { makeClock, makeIds } = require('./helpers.cjs');
async function setup() {
  let saved = null, userId = 'a', fail = false;
  const store = createStore({ read: () => saved, write: value => { if (fail) throw Error('full'); saved = value; } });
  const clock = makeClock(), client = createLocalTransport({ store, session: { currentUserId: () => userId }, clock, ids: makeIds() });
  const call = (action, data) => client.call({ action, data });
  await call('profile.get'); await call('space.create'); const invite = (await call('invite.create')).data;
  userId = 'b'; await call('profile.get'); await call('invite.accept', { token: invite.token }); userId = 'a';
  return { call, store, clock, select: id => { userId = id; }, fail: value => { fail = value; } };
}
test('send infers both identities; only actual recipient sees and acknowledges event', async () => {
  const s = await setup(), sent = await s.call('interaction.send', { kind: 'miss', requestId: 'one', fromId: 'b', toId: 'outsider' });
  assert.equal(sent.ok, true); assert.equal(sent.data.fromId, 'a'); assert.equal(sent.data.toId, 'b');
  assert.equal((await s.call('interaction.list')).data.unread, 0);
  assert.equal((await s.call('interaction.read', { id: sent.data._id })).error.code, 'FORBIDDEN');
  s.select('b'); assert.equal((await s.call('interaction.list')).data.unread, 1);
  await s.call('interaction.read', { id: sent.data._id }); assert.equal((await s.call('interaction.list')).data.unread, 0);
  const first = s.store.read().interactions[0].readAt; s.clock.advance(1000); await s.call('interaction.read', { id: sent.data._id }); assert.equal(s.store.read().interactions[0].readAt, first);
});
test('retries are idempotent, conflicting IDs fail, and fast double-send is limited', async () => {
  const s = await setup(), payload = { kind: 'hug', requestId: 'one' };
  const first = await s.call('interaction.send', payload), retry = await s.call('interaction.send', payload);
  assert.equal(retry.data._id, first.data._id); assert.equal(s.store.read().interactions.length, 1);
  assert.equal((await s.call('interaction.send', { kind: 'miss', requestId: 'one' })).error.code, 'REQUEST_CONFLICT');
  assert.equal((await s.call('interaction.send', { kind: 'hug', requestId: 'two' })).error.code, 'TOO_SOON');
  s.clock.advance(3000); assert.equal((await s.call('interaction.send', { kind: 'miss', requestId: 'two' })).ok, true);
});
test('unbound or single-member spaces cannot send or read another space', async () => {
  const s = await setup(), sent = await s.call('interaction.send', { kind: 'hug', requestId: 'one' });
  s.select('outsider'); await s.call('profile.get'); assert.equal((await s.call('interaction.list')).error.code, 'SPACE_REQUIRED');
  await s.call('space.create'); assert.equal((await s.call('interaction.send', { kind: 'miss', requestId: 'guess', toId: 'b' })).error.code, 'PARTNER_REQUIRED');
  assert.equal((await s.call('interaction.read', { id: sent.data._id })).error.code, 'FORBIDDEN');
});
test('failed send and acknowledgment roll back; retry creates one event', async () => {
  const s = await setup(), payload = { kind: 'hug', requestId: 'one' }; s.fail(true);
  assert.equal((await s.call('interaction.send', payload)).error.code, 'STORAGE_WRITE_FAILED'); assert.equal(s.store.read().interactions.length, 0);
  s.fail(false); const sent = await s.call('interaction.send', payload); s.select('b'); s.fail(true);
  assert.equal((await s.call('interaction.read', { id: sent.data._id })).error.code, 'STORAGE_WRITE_FAILED'); assert.equal(s.store.read().interactions[0].readAt, null);
  s.fail(false); await s.call('interaction.read', { id: sent.data._id }); assert.notEqual(s.store.read().interactions[0].readAt, null);
});
test('old cache gains an empty interaction collection without changing records', () => {
  const legacy = { users: [], spaces: [], invitations: [], wishes: [], countdowns: [], moments: [], memories: [], media: [] }; let writes = 0;
  const store = createStore({ read: () => legacy, write: () => writes++ }); assert.deepEqual(store.read().interactions, []); assert.equal('interactions' in legacy, false); assert.equal(writes, 0);
  assert.throws(() => createStore({ read: () => ({ ...legacy, interactions: [{ _id: 'broken' }] }), write: () => writes++ }), { code: 'STORAGE_CORRUPT' }); assert.equal(writes, 0);
});
test('older unread interactions remain reachable after acknowledging the visible three', async () => {
  const s = await setup();
  for (let i = 0; i < 5; i++) { await s.call('interaction.send', { kind: 'hug', requestId: 'many-' + i }); s.clock.advance(3000); }
  s.select('b'); const seen = new Set();
  for (let i = 0; i < 5; i++) { const result = (await s.call('interaction.list')).data; assert.equal(result.unread, 5 - i); const next = result.items.find(item => item.readAt === null); assert.ok(next); assert.equal(seen.has(next._id), false); seen.add(next._id); await s.call('interaction.read', { id: next._id }); }
  assert.equal((await s.call('interaction.list')).data.unread, 0); assert.equal(seen.size, 5);
});
