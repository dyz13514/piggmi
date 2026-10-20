const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { load, makeClock, makeIds, root } = require('./helpers.cjs');
const { createStore } = load('miniprogram/data/local-store.js');
const { createLocalSession } = load('miniprogram/services/local-session.js');
const { createLocalTransport } = load('miniprogram/services/local-transport.js');
const { createClient, createRuntime } = load('miniprogram/services/client.js');
function setup() {
  assert.equal(typeof createClient, 'function');
  const saved = new Map();
  const wx = { getStorageSync: key => saved.get(key), setStorageSync: (key, value) => saved.set(key, JSON.parse(JSON.stringify(value))) };
  const config = { dataMode: 'local', env: '', localTestTools: true };
  return { saved, wx, config, runtime: createRuntime(wx, config) };
}
test('unknown operation returns stable error', async () => {
  const { runtime } = setup();
  const result = await runtime.client.call('missing');
  assert.equal(result.error.code, 'UNKNOWN_ACTION');
});
test('payload cannot impersonate the partner', async () => {
  const { runtime } = setup();
  await runtime.client.call('profile.get');
  await runtime.client.call('profile.update', { userId: 'demo-b', nickname: 'A edited' });
  runtime.session.selectUser('demo-b');
  assert.equal((await runtime.client.call('profile.get')).data.nickname, '测试账号 B');
});
test('restart retains account and binding data', async () => {
  const { runtime, wx, config } = setup();
  await runtime.client.call('profile.get'); await runtime.client.call('space.create');
  const invite = (await runtime.client.call('invite.create')).data;
  runtime.session.selectUser('demo-b'); await runtime.client.call('profile.get');
  await runtime.client.call('invite.accept', { token: invite.token });
  const reopened = createRuntime(wx, config);
  assert.equal(reopened.session.currentUserId(), 'demo-b');
  assert.equal((await reopened.client.call('space.get')).data.memberIds.length, 2);
});
test('storage failure is failure and does not expose exception details', async () => {
  assert.equal(typeof createLocalTransport, 'function');
  const store = createStore({ read: () => null, write: () => { throw Error('PRIVATE INTERNAL DETAILS'); } });
  const session = createLocalSession({ read: () => null, write: () => {} });
  const client = createClient(createLocalTransport({ store, session, clock: makeClock(), ids: makeIds() }));
  const result = await client.call('profile.get');
  assert.equal(result.ok, false); assert.equal(result.error.code, 'STORAGE_WRITE_FAILED');
  assert.equal(JSON.stringify(result).includes('PRIVATE INTERNAL DETAILS'), false);
});
test('local startup never initializes cloud', () => {
  let app, calls = 0;
  const wx = { getStorageSync: () => undefined, setStorageSync: () => {}, cloud: { init: () => { calls++; } } };
  const file = path.join(root, 'miniprogram/app.js');
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { App: value => { app = value; }, wx, require: module => module === './config/runtime.js' ? { dataMode: 'local', env: '', localTestTools: true } : require(path.resolve(path.dirname(file), module)), console });
  app.onLaunch();
  assert.equal(calls, 0); assert.equal(app.globalData.dataMode, 'local');
});
test('cloud mode cannot silently fall back to local storage', () => {
  assert.equal(typeof createRuntime, 'function');
  let reads = 0;
  assert.throws(() => createRuntime({ getStorageSync: () => { reads++; } }, { dataMode: 'cloud' }), { code: 'CLOUD_NOT_CONFIGURED' });
  assert.equal(reads, 0);
});
test('test tools disabled rejects identity switching', () => {
  const { wx, config } = setup();
  const runtime = createRuntime(wx, { ...config, localTestTools: false });
  assert.throws(() => runtime.session.selectUser('demo-b'), { code: 'TEST_TOOLS_DISABLED' });
});
test('formal release cannot run with local simulated accounts', () => {
  assert.equal(typeof createRuntime, 'function');
  assert.throws(() => createRuntime({ getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }) }, { dataMode: 'local' }), { code: 'LOCAL_MODE_DISABLED' });
});
test('trial versions and real phones cannot use local simulated accounts', () => {
  for (const platform of [
    { getAccountInfoSync: () => ({ miniProgram: { envVersion: 'trial' } }) },
    { getDeviceInfo: () => ({ platform: 'ios' }) },
    { getSystemInfoSync: () => ({ platform: 'android' }) }
  ]) assert.throws(() => createRuntime(platform, { dataMode: 'local' }), { code: 'LOCAL_MODE_DISABLED' });
});
test('invalid falsy storage is preserved without writes', () => {
  for (const value of [false, 0]) {
    let writes = 0;
    assert.throws(() => createRuntime({ getStorageSync: () => value, setStorageSync: () => { writes++; } }, { dataMode: 'local' }), { code: 'STORAGE_CORRUPT' });
    assert.equal(writes, 0);
  }
});
test('missing WeChat storage initializes normally', async () => {
  const runtime = createRuntime({ getStorageSync: () => '', setStorageSync: () => {} }, { dataMode: 'local' });
  assert.equal((await runtime.client.call('profile.get')).ok, true);
});
