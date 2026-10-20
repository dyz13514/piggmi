const test = require('node:test'); const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');
const { createRuntime } = require('../miniprogram/services/client.js');
const { createAvatarTransition } = load('miniprogram/services/avatar-transition.js');
const { go, tabs } = load('miniprogram/services/navigation.js');
async function setup() {
  const saved = new Map(), removed = []; let selected; const files = { saveFile: opts => opts.success({ savedFilePath: 'wxfile://saved/profile.png' }), removeSavedFile: opts => { removed.push(opts.filePath); opts.success({}); } };
  const wx = { getStorageSync: key => saved.get(key), setStorageSync: (key, value) => saved.set(key, JSON.parse(JSON.stringify(value))), chooseMedia: opts => { selected = opts; }, getFileSystemManager: () => files };
  const runtime = createRuntime(wx, { dataMode: 'local', localTestTools: true }); await runtime.client.call('profile.get');
  return { runtime, wx, saved, removed, files, pick: () => selected };
}
test('navigation uses switchTab for all root tabs and navigateTo for secondary pages', () => {
  const calls = [], wx = { switchTab: data => calls.push(['tab', data.url]), navigateTo: data => calls.push(['page', data.url]) };
  assert.deepEqual(tabs.map(value => value.text), ['此刻', '心愿', '回忆']);
  go(wx, '/pages/wishes/index'); go(wx, '/pages/memories/index'); go(wx, '/pages/index/index'); go(wx, '/pages/me/index');
  assert.deepEqual(calls.map(value => value[0]), ['tab', 'tab', 'tab', 'page']);
});
test('old profile fields get safe defaults; avatar path payload cannot forge files', async () => {
  const { runtime } = await setup(); const profile = (await runtime.client.call('profile.get')).data;
  assert.equal(profile.avatarKind, 'pig'); assert.equal(profile.avatarPath, ''); assert.equal(profile.partnerAlias, '');
  await runtime.client.call('profile.update', { nickname: 'A', avatarKind: 'rabbit', avatarPath: 'private-other-file' });
  const updated = (await runtime.client.call('profile.get')).data; assert.equal(updated.avatarKind, 'rabbit'); assert.equal(updated.avatarPath, '');
});
test('partner alias is personal; guessed identities never edit partner or expose their alias', async () => {
  const { runtime: { client, session } } = await setup(); await client.call('space.create'); const invite = (await client.call('invite.create')).data;
  session.selectUser('demo-b'); await client.call('profile.get'); await client.call('invite.accept', { token: invite.token });
  await client.call('profile.alias', { alias: '我的小猪' }); session.selectUser('demo-a');
  await client.call('profile.alias', { alias: '小兔宝', userId: 'demo-b' });
  assert.equal((await client.call('profile.get')).data.partnerAlias, '小兔宝');
  assert.equal(JSON.stringify((await client.call('space.get')).data).includes('我的小猪'), false);
  session.selectUser('demo-b'); assert.equal((await client.call('profile.get')).data.partnerAlias, '我的小猪');
  session.selectUser('demo-outsider'); await client.call('profile.get'); assert.equal((await client.call('profile.alias', { alias: 'bad' })).ok, false);
});
test('unbound user can save persistent avatar; cancelled or stale picker cannot replace it', async () => {
  const state = await setup(); const { runtime } = state;
  const pending = runtime.avatars.choose(() => true); state.pick().success({ tempFiles: [{ tempFilePath: '/tmp/profile.png' }] }); await pending;
  assert.equal((await runtime.client.call('profile.get')).data.avatarPath, 'wxfile://saved/profile.png');
  let cancelled = runtime.avatars.choose(() => true); state.pick().fail({ errMsg: 'chooseMedia:fail cancel' }); assert.equal(await cancelled, false);
  cancelled = runtime.avatars.choose(() => true); runtime.session.selectUser('demo-b'); await runtime.client.call('profile.get'); state.pick().success({ tempFiles: [{ tempFilePath: '/tmp/profile.png' }] }); assert.equal(await cancelled, false);
  assert.equal((await runtime.client.call('profile.get')).data.avatarPath, '');
});
test('failed avatar cache write cleans the new copy and keeps original profile', async () => {
  const state = await setup();
  let first = state.runtime.avatars.choose(() => true); state.pick().success({ tempFiles: [{ tempFilePath: '/tmp/old.png' }] }); await first;
  const original = (await state.runtime.client.call('profile.get')).data;
  state.files.saveFile = opts => opts.success({ savedFilePath: 'wxfile://saved/new.png' });
  const write = state.wx.setStorageSync;
  state.wx.setStorageSync = () => { throw Error('full'); };
  const pending = state.runtime.avatars.choose(() => true); state.pick().success({ tempFiles: [{ tempFilePath: '/tmp/profile.png' }] });
  await assert.rejects(pending, { code: 'STORAGE_WRITE_FAILED' });
  assert.deepEqual(state.removed, ['wxfile://saved/new.png']);
  state.wx.setStorageSync = write;
  assert.deepEqual((await state.runtime.client.call('profile.get')).data, original);
});
test('legacy profile migration preserves bound content and never rewrites storage on read', () => {
  const { createStore } = load('miniprogram/data/local-store.js');
  const legacy = { users: [{ _id: 'demo-a', nickname: '旧昵称', spaceId: 'space' }, { _id: 'demo-b', nickname: '伴侣', spaceId: 'space' }], spaces: [{ _id: 'space', memberIds: ['demo-a', 'demo-b'], createdAt: 100 }], invitations: [] };
  const snapshot = JSON.stringify(legacy); let writes = 0;
  const store = createStore({ read: () => legacy, write: () => writes++ });
  assert.equal(JSON.stringify(legacy), snapshot); assert.equal(writes, 0);
  assert.deepEqual(store.read().spaces, legacy.spaces);
  assert.equal(store.read().users[1].avatarKind, 'rabbit'); assert.equal(store.read().users[0].nickname, '旧昵称');
});
test('failed replacement never removes an existing avatar when the platform reuses its path', async () => {
  const state = await setup();
  let pending = state.runtime.avatars.choose(); state.pick().success({ tempFiles: [{ tempFilePath: '/tmp/old.png' }] }); await pending;
  state.wx.setStorageSync = () => { throw Error('full'); };
  pending = state.runtime.avatars.choose(); state.pick().success({ tempFiles: [{ tempFilePath: '/tmp/same.png' }] });
  await assert.rejects(pending, { code: 'STORAGE_WRITE_FAILED' }); assert.deepEqual(state.removed, []);
});
test('existing corrupt avatar fields are rejected instead of overwritten by migration', () => {
  const { createStore } = load('miniprogram/data/local-store.js');
  const corrupt = { users: [{ _id: 'demo-a', nickname: 'A', spaceId: null, avatarPath: 42 }], spaces: [], invitations: [] }; let writes = 0;
  assert.throws(() => createStore({ read: () => corrupt, write: () => writes++ }), { code: 'STORAGE_CORRUPT' });
  assert.equal(corrupt.users[0].avatarPath, 42); assert.equal(writes, 0);
});
test('avatar transition stays open on one surface, closes in reverse and cancels stale identity work', () => {
  assert.equal(typeof createAvatarTransition, 'function'); let userId = 'a', navigations = 0; const queue = new Map(), states = []; let index = 0;
  const transition = createAvatarTransition({ identity: () => userId, isVisible: () => true, update: data => states.push(data), navigate: () => navigations++, timers: { set: fn => { queue.set(++index, fn); return index; }, clear: id => queue.delete(id) } });
  assert.equal(transition.open(), true); assert.equal(transition.open(), false); [...queue.values()][0](); assert.equal(states.at(-1).phase, 'joined'); assert.equal(navigations, 0);
  assert.equal(transition.close(),true);assert.equal(transition.close(),false);assert.equal(states.at(-1).phase,'closing');[...queue.values()][0]();assert.equal(states.at(-1).active,false);
  queue.clear(); transition.open(); userId = 'b'; [...queue.values()][0](); assert.equal(states.at(-1).active,false);assert.equal(navigations,0);
  userId = 'a'; transition.open(false);assert.equal(states.at(-1).phase,'joined');transition.close();assert.equal(states.at(-1).active,false);assert.equal(queue.size, 0);
});
