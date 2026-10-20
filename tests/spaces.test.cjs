const test = require('node:test');
const assert = require('node:assert/strict');
const { load, makeClock, makeIds, makeState } = require('./helpers.cjs');
const { createMemoryStore, createStore } = load('miniprogram/data/local-store.js');
const { getOrCreateProfile } = load('miniprogram/domain/profile.js');
const spaceApi = load('miniprogram/domain/spaces.js');
const a = { userId: 'demo-a' }, b = { userId: 'demo-b' }, c = { userId: 'demo-outsider' };
async function fixture() {
  assert.equal(typeof spaceApi.createSpace, 'function');
  const store = createMemoryStore();
  for (const actor of [a, b, c]) await getOrCreateProfile(store, actor);
  const deps = { clock: makeClock(), ids: makeIds() };
  const space = await spaceApi.createSpace(store, a, deps);
  const invite = await spaceApi.createInvite(store, a, deps);
  return { store, deps, space, invite };
}
test('create space is idempotent and owner is first member', async () => {
  const { store, deps, space } = await fixture();
  assert.deepEqual(await spaceApi.createSpace(store, a, deps), space);
  assert.equal(store.read().spaces.length, 1);
  assert.deepEqual(space.memberIds, [a.userId]);
});
test('A invites B and both keep their own space while gaining access to each other', async () => {
  const { store, deps, invite, space } = await fixture();
  const preview = await spaceApi.previewInvite(store, b, { token: invite.token }, deps);
  assert.deepEqual(Object.keys(preview).sort(), ['expiresAt', 'inviterNickname', 'reason', 'status']);
  await spaceApi.acceptInvite(store, b, { token: invite.token }, deps);
  const state = store.read(), userA = state.users.find(u => u._id === a.userId), userB = state.users.find(u => u._id === b.userId);
  assert.equal(userA.spaceId, space._id);
  assert.ok(userB.spaceId && userB.spaceId !== space._id);
  assert.equal(userA.pairSpaceId, userB.spaceId);
  assert.equal(userB.pairSpaceId, space._id);
  assert.equal((await spaceApi.getCurrentSpace(store, b)).memberIds.length, 2);
  assert.equal((await spaceApi.getCurrentSpace(store, a)).memberIds.length, 2);
});
test('unbinding withdraws access without deleting anything on either side', async () => {
  const { store, deps, invite, space } = await fixture();
  await spaceApi.acceptInvite(store, b, { token: invite.token }, deps);
  const own = await spaceApi.getCurrentSpace(store, b);
  await require('../miniprogram/domain/countdowns.js').create(store, b, { title: '我的日子', targetDate: '2026-12-01', requestId: 'mine' }, deps);
  await require('../miniprogram/domain/countdowns.js').create(store, a, { title: '对方的日子', targetDate: '2026-12-02', requestId: 'theirs' }, deps);
  const before = store.read().countdowns.map(v => v._id).sort();
  await spaceApi.unbindSpace(store, b);
  const after = store.read();
  assert.deepEqual(after.countdowns.map(v => v._id).sort(), before);
  assert.equal(after.users.find(u => u._id === b.userId).pairSpaceId, null);
  assert.equal(after.users.find(u => u._id === a.userId).pairSpaceId, null);
  assert.deepEqual(after.spaces.find(v => v._id === space._id).memberIds, [a.userId]);
  assert.deepEqual(after.spaces.find(v => v._id === own._id).memberIds, [b.userId]);
  assert.equal((await spaceApi.getCurrentSpace(store, b)).memberIds.length, 1);
  await assert.rejects(spaceApi.unbindSpace(store, b), { code: 'SPACE_REQUIRED' });
});
test('concurrent acceptance admits exactly one partner', async () => {
  const { store, deps, invite } = await fixture();
  const outcomes = await Promise.allSettled([b, c].map(actor => spaceApi.acceptInvite(store, actor, { token: invite.token }, deps)));
  assert.equal(outcomes.filter(o => o.status === 'fulfilled').length, 1);
  assert.equal(store.read().spaces[0].memberIds.length, 2);
  assert.equal(store.read().users.filter(u => u.spaceId !== null).length, 2);
});
for (const kind of ['expired', 'wrong', 'revoked', 'already-bound', 'self', 'full']) test(`invalid ${kind} acceptance changes no state`, async () => {
  const { store, deps, invite } = await fixture();
  let actor = b, token = invite.token;
  if (kind === 'expired') deps.clock.advance(24 * 60 * 60 * 1000);
  if (kind === 'wrong') token = 'wrong';
  if (kind === 'revoked') await spaceApi.createInvite(store, a, deps);
  if (kind === 'already-bound') { await spaceApi.createSpace(store, b, deps); const other = await spaceApi.createInvite(store, b, deps); await spaceApi.acceptInvite(store, c, { token: other.token }, deps); }
  if (kind === 'self') actor = a;
  if (kind === 'full') { await spaceApi.acceptInvite(store, b, { token }, deps); actor = c; }
  const before = store.read();
  await assert.rejects(spaceApi.acceptInvite(store, actor, { token }, deps));
  assert.deepEqual(store.read(), before);
});
test('same accepter can retry but another account cannot reuse invitation', async () => {
  const { store, deps, invite } = await fixture();
  const result = await spaceApi.acceptInvite(store, b, { token: invite.token }, deps);
  assert.deepEqual(await spaceApi.acceptInvite(store, b, { token: invite.token }, deps), result);
  await assert.rejects(spaceApi.acceptInvite(store, c, { token: invite.token }, deps), { code: 'INVITE_UNAVAILABLE' });
});
test('failed binding write rolls back profiles space and invitation', async () => {
  const { store: source, deps, invite } = await fixture();
  const before = source.read();
  const store = createStore({ read: () => before, write: () => { throw Error('disk full'); } });
  await assert.rejects(spaceApi.acceptInvite(store, b, { token: invite.token }, deps), { code: 'STORAGE_WRITE_FAILED' });
  assert.deepEqual(store.read(), before);
});
test('uninitialized account cannot create a space', async () => {
  assert.equal(typeof spaceApi.createSpace, 'function');
  await assert.rejects(spaceApi.createSpace(createMemoryStore(makeState()), a, { clock: makeClock(), ids: makeIds() }), { code: 'PROFILE_REQUIRED' });
});
test('invitation preview explains self/bound and recognizes previously accepted invitation',async()=>{
 const {store,deps}=await fixture();
 const invitation=await spaceApi.createInvite(store,a,deps);
 assert.equal((await spaceApi.previewInvite(store,a,{token:invitation.token},deps)).status,'self');
 const other={userId:'receiver'};await getOrCreateProfile(store,other);
 assert.equal((await spaceApi.previewInvite(store,other,{token:invitation.token},deps)).status,'ready');
 await spaceApi.acceptInvite(store,other,{token:invitation.token},deps);
 assert.equal((await spaceApi.previewInvite(store,other,{token:invitation.token},deps)).status,'joined');
 // An already paired account cannot take another invitation.
 const third=await spaceApi.createSpace(store,c,deps),thirdInvite=await spaceApi.createInvite(store,c,deps);
 assert.equal(third._id===third._id,true);
 const bound=await spaceApi.previewInvite(store,other,{token:thirdInvite.token},deps);assert.equal(bound.status,'bound');assert.ok(bound.reason);
});
test('two solo accounts pair without deleting either space and revoke only old invites', async () => {
  const { store, deps, invite, space } = await fixture();
  const old = await spaceApi.createSpace(store, b, deps), oldInvite = await spaceApi.createInvite(store, b, deps);
  const before = store.read();
  const preview = await spaceApi.previewInvite(store, b, { token: invite.token }, deps);
  assert.equal(preview.status, 'ready'); assert.match(preview.reason, /内容都会保留/);
  assert.deepEqual(store.read(), before);
  await spaceApi.acceptInvite(store, b, { token: invite.token }, deps);
  const state = store.read();
  assert.equal(state.spaces.some(value => value._id === old._id), true);
  assert.equal(state.spaces.length, 2);
  assert.deepEqual(state.spaces.find(v => v._id === space._id).memberIds, [a.userId, b.userId]);
  assert.deepEqual(state.spaces.find(v => v._id === old._id).memberIds, [b.userId, a.userId]);
  assert.equal(state.users.find(value => value._id === b.userId).spaceId, old._id);
  assert.equal(state.invitations.find(value => value._id === oldInvite._id).status, 'revoked');
  await assert.rejects(spaceApi.acceptInvite(store, c, { token: oldInvite.token }, deps), { code: 'INVITE_UNAVAILABLE' });
});
test('when both people generated codes, the second code reports the existing pair instead of another confirmation',async()=>{
  const {store,deps,invite}=await fixture();
  await spaceApi.createSpace(store,b,deps);const other=await spaceApi.createInvite(store,b,deps);
  await spaceApi.acceptInvite(store,b,{token:invite.token},deps);
  assert.equal((await spaceApi.previewInvite(store,a,{token:other.token},deps)).status,'joined');
  const before=store.read();
  await spaceApi.acceptInvite(store,a,{token:other.token},deps);
  assert.deepEqual(store.read(),before);
});
for (const table of ['wishes', 'countdowns', 'moments', 'memories', 'media', 'interactions']) test(`solo ${table} content is preserved when pairing, including hidden/deleted records`, async () => {
  const { store, deps, invite } = await fixture();
  const old = await spaceApi.createSpace(store, b, deps);
  await store.transaction(state => state[table].push({
    _id: 'keep', spaceId: old._id, ownerId: b.userId, requestId: 'keep', createdAt: 100, updatedAt: 100, deletedAt: 101,
    title: '保留', text: '保留', note: '', kind: table === 'interactions' ? 'miss' : 'mine', visibility: 'private', status: 'wanted', featured: false,
    targetDate: '2026-12-01', date: '2026-10-15', mediaIds: [], sourceMomentId: null, coverMediaId: '',
    path: 'wxfile://keep', fromId: b.userId, toId: a.userId, readAt: null
  }));
  assert.equal((await spaceApi.previewInvite(store, b, { token: invite.token }, deps)).status, 'ready');
  await spaceApi.acceptInvite(store, b, { token: invite.token }, deps);
  const state = store.read();
  assert.equal(state.users.find(u => u._id === b.userId).spaceId, old._id);
  assert.equal(state[table].filter(v => v._id === 'keep' && v.spaceId === old._id).length, 1);
});
