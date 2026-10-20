const test = require('node:test');
const assert = require('node:assert/strict');
const { load, makeState } = require('./helpers.cjs');
const { createStore, createMemoryStore } = load('miniprogram/data/local-store.js');

test('read returns a detached snapshot', () => {
  assert.equal(typeof createMemoryStore, 'function');
  const store = createMemoryStore(makeState());
  store.read().users.push({ _id: 'intruder' });
  assert.equal(store.read().users.length, 0);
});
test('failed write does not commit draft and later transactions recover', async () => {
  assert.equal(typeof createStore, 'function');
  let fail = true;
  const store = createStore({ read: makeState, write: () => { if (fail) throw Error('disk full'); } });
  await assert.rejects(store.transaction(s => { s.users.push({ _id: 'a', nickname: 'A', spaceId: null, avatarKind: 'pig', avatarPath: '', partnerAlias: '' }); }), { code: 'STORAGE_WRITE_FAILED' });
  assert.equal(store.read().users.length, 0);
  fail = false;
  await store.transaction(s => { s.users.push({ _id: 'b', nickname: 'B', spaceId: null, avatarKind: 'pig', avatarPath: '', partnerAlias: '' }); });
  assert.equal(store.read().users[0]._id, 'b');
});
test('concurrent transactions serialize without lost updates', async () => {
  assert.equal(typeof createMemoryStore, 'function');
  const store = createMemoryStore(makeState());
  await Promise.all([
    store.transaction(async s => { await Promise.resolve(); s.users.push({ _id: 'a', nickname: 'A', spaceId: null, avatarKind: 'pig', avatarPath: '', partnerAlias: '' }); }),
    store.transaction(s => { s.users.push({ _id: 'b', nickname: 'B', spaceId: null, avatarKind: 'pig', avatarPath: '', partnerAlias: '' }); })
  ]);
  assert.deepEqual(store.read().users.map(u => u._id), ['a', 'b']);
});
test('mutated result does not alter stored state', async () => {
  assert.equal(typeof createMemoryStore, 'function');
  const store = createMemoryStore(makeState());
  const result = await store.transaction(s => { const user = { _id: 'a', nickname: 'A', spaceId: null, avatarKind: 'pig', avatarPath: '', partnerAlias: '' }; s.users.push(user); return user; });
  result.nickname = 'changed';
  assert.equal(store.read().users[0].nickname, 'A');
});
test('corrupt persisted state is not overwritten', () => {
  assert.equal(typeof createStore, 'function');
  let writes = 0;
  assert.throws(() => createStore({ read: () => ({ users: null }), write: () => { writes++; } }), { code: 'STORAGE_CORRUPT' });
  assert.equal(writes, 0);
});
test('malformed collection records fail before any write', () => {
  for (const patch of [{ users: [null] }, { users: [{ _id: 'a' }] }, { spaces: [null] }, { spaces: [{ _id: 's', memberIds: 'a', createdAt: 1 }] }, { invitations: [{}] }]) {
    let writes = 0;
    assert.throws(() => createStore({ read: () => ({ ...makeState(), ...patch }), write: () => { writes++; } }), { code: 'STORAGE_CORRUPT' });
    assert.equal(writes, 0);
  }
});
