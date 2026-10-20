const test = require('node:test');
const assert = require('node:assert/strict');
const { load, makeState } = require('./helpers.cjs');
const { createMemoryStore } = load('miniprogram/data/local-store.js');
const { getOrCreateProfile, updateProfile } = load('miniprogram/domain/profile.js');
const { assertRecordReadable, assertSpaceMember } = load('miniprogram/domain/access.js');
const a = { userId: 'demo-a' }, b = { userId: 'demo-b' };
test('bootstrap is idempotent', async () => {
  assert.equal(typeof getOrCreateProfile, 'function');
  const store = createMemoryStore(makeState());
  const first = await getOrCreateProfile(store, a);
  assert.deepEqual(await getOrCreateProfile(store, a), first);
  assert.equal(store.read().users.length, 1);
});
test('profile updates only the context user', async () => {
  assert.equal(typeof updateProfile, 'function');
  const store = createMemoryStore(makeState());
  await getOrCreateProfile(store, a); await getOrCreateProfile(store, b);
  await updateProfile(store, a, { nickname: ' 小猪 ', userId: b.userId });
  assert.equal((await getOrCreateProfile(store, a)).nickname, '小猪');
  assert.equal((await getOrCreateProfile(store, b)).nickname, '测试账号 B');
});
test('nickname accepts 20 Unicode code points and rejects 21', async () => {
  assert.equal(typeof updateProfile, 'function');
  const store = createMemoryStore(); await getOrCreateProfile(store, a);
  assert.equal((await updateProfile(store, a, { nickname: '🐷'.repeat(20) })).nickname, '🐷'.repeat(20));
  await assert.rejects(updateProfile(store, a, { nickname: '🐷'.repeat(21) }), { code: 'INVALID_INPUT' });
});
test('blank and non-string nicknames are rejected', async () => {
  assert.equal(typeof updateProfile, 'function');
  const store = createMemoryStore(); await getOrCreateProfile(store, a);
  for (const nickname of ['  ', '', null, 123]) await assert.rejects(updateProfile(store, a, { nickname }), { code: 'INVALID_INPUT' });
});
const space = { _id: 'ours', memberIds: [a.userId, b.userId] };
const scopeOf = value => ({ space: value, spaceIds: value && value._id ? [value._id] : [] });
for (const [name, actor, record, allowed] of [
  ['shared record allows partner', b.userId, { spaceId: 'ours', ownerId: a.userId, visibility: 'shared' }, true],
  ['private record rejects partner', b.userId, { spaceId: 'ours', ownerId: a.userId, visibility: 'private' }, false],
  ['private record allows owner', a.userId, { spaceId: 'ours', ownerId: a.userId, visibility: 'private' }, true],
  ['shared record rejects outsider', 'demo-outsider', { spaceId: 'ours', ownerId: a.userId, visibility: 'shared' }, false],
  ['cross-space record rejects even its owner', a.userId, { spaceId: 'other', ownerId: a.userId, visibility: 'private' }, false],
  ['unknown visibility fails closed', a.userId, { spaceId: 'ours', ownerId: a.userId, visibility: 'unknown' }, false]
]) test(name, () => {
  assert.equal(typeof assertRecordReadable, 'function');
  if (allowed) assert.doesNotThrow(() => assertRecordReadable(actor, scopeOf(space), record));
  else assert.throws(() => assertRecordReadable(actor, scopeOf(space), record), { code: 'FORBIDDEN' });
});
test('space member guard rejects malformed or absent space', () => {
  assert.equal(typeof assertSpaceMember, 'function');
  for (const value of [null, {}, { memberIds: [] }]) assert.throws(() => assertSpaceMember(a.userId, value), { code: 'FORBIDDEN' });
});
test('records with missing or invalid identifiers fail closed', () => {
  const invalid = [
    [{ memberIds: [a.userId] }, { visibility: 'shared', ownerId: a.userId }],
    [space, { spaceId: 'ours', visibility: 'shared' }],
    [space, { spaceId: 'ours', ownerId: 1, visibility: 'shared' }],
    [{ ...space, _id: '' }, { spaceId: '', ownerId: a.userId, visibility: 'shared' }]
  ];
  for (const [s, r] of invalid) assert.throws(() => assertRecordReadable(a.userId, scopeOf(s), r), { code: 'FORBIDDEN' });
});
