const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load, root } = require('./helpers.cjs');
const { createRuntime } = load('miniprogram/services/client.js');
function pageAt(name, app, wx = {}) {
  const file = path.join(root, `miniprogram/pages/${name}/index.js`);
  let definition;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    Page: value => { definition = value; }, getApp: () => app, wx,
    require: module => require(path.resolve(path.dirname(file), module)), console
  });
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)), setData(values) { Object.assign(this.data, values); } };
  assert.equal(typeof page.onShow, 'function');
  return page;
}
function setup() {
  const saved = new Map();
  const wx = { getStorageSync: key => saved.get(key), setStorageSync: (key, value) => saved.set(key, JSON.parse(JSON.stringify(value))) };
  const app = { globalData: { ...createRuntime(wx, { dataMode: 'local', localTestTools: true }), localTestTools: true } };
  return { app, wx };
}
test('home refreshes account and shows unbound then bound state', async () => {
  const { app } = setup(), page = pageAt('index', app);
  await page.onShow(); assert.equal(page.data.space, null); assert.equal(page.data.profile.nickname, '测试账号 A');
  await page.onCreateSpace(); await page.onShow();
  assert.equal(page.data.members.length, 1);
});
test('avatar opens personal page', () => {
  const { app } = setup(); let target;
  const page = pageAt('index', app, { navigateTo: value => { target = value.url; } });
  page.onOpenMe(); assert.equal(target, '/pages/me/index');
});
test('failed operation never shows success', async () => {
  const { app } = setup(); const page = pageAt('index', app);
  await page.onShow();
  app.globalData.client.call = async () => ({ ok: false, error: { message: '存储已满' } });
  await page.onCreateSpace();
  assert.equal(page.data.error, '存储已满'); assert.equal(page.data.space, null); assert.equal(page.data.busy, false);
});
test('duplicate click submits once while request is pending', async () => {
  const { app } = setup(), page = pageAt('index', app); await page.onShow();
  let finish, calls = 0;
  app.globalData.client.call = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const first = page.onCreateSpace(); const second = page.onCreateSpace();
  assert.equal(calls, 1); finish({ ok: false, error: { message: '测试失败' } });
  await Promise.all([first, second]); assert.equal(page.data.busy, false);
});
test('old response after account switch cannot display prior account', async () => {
  const { app } = setup(), page = pageAt('me', app);
  const realCall = app.globalData.client.call; let release, first = true;
  app.globalData.client.call = (action, data) => {
    if (first) { first = false; return new Promise(resolve => { release = resolve; }); }
    return realCall(action, data);
  };
  const old = page.onShow();
  await page.onSwitchAccount({ currentTarget: { dataset: { userId: 'demo-b' } } });
  release({ ok: true, data: { _id: 'demo-a', nickname: 'OLD A', spaceId: null } }); await old;
  assert.equal(page.data.profile._id, 'demo-b'); assert.equal(page.data.nicknameInput, '测试账号 B');
});
test('partner nickname is refreshed from authorized member profiles', async () => {
  const { app } = setup(), client = app.globalData.client, session = app.globalData.session;
  await client.call('profile.get'); await client.call('space.create');
  const invite = (await client.call('invite.create')).data;
  session.selectUser('demo-b'); await client.call('profile.get'); await client.call('invite.accept', { token: invite.token });
  await client.call('profile.update', { nickname: '小米' }); session.selectUser('demo-a');
  const view = (await client.call('space.get')).data;
  assert.equal(view.members.find(u => u._id === 'demo-b').nickname, '小米');
});
test('typed code pairs immediately without waiting for the partner', async () => {
  const { app } = setup(), client = app.globalData.client, session = app.globalData.session;
  await client.call('profile.get'); await client.call('space.create'); const invite = (await client.call('invite.create')).data;
  session.selectUser('demo-b');
  const page = pageAt('join', app, { switchTab: () => {}, showToast: () => {} }); await page.onShow();
  page.onTokenInput({ detail: { value: invite.token } });
  await page.onPreviewInvite(); assert.equal(page.data.preview.inviterNickname, '测试账号 A');
  await page.onConfirmJoin();
  const mine = (await client.call('space.get')).data;
  assert.equal(mine.memberIds.length, 2);
  session.selectUser('demo-a');
  assert.equal((await client.call('space.get')).data.memberIds.length, 2);
});
test('hidden page ignores pending load result', async () => {
  const { app } = setup(), page = pageAt('me', app);
  let finish;
  app.globalData.client.call = () => new Promise(resolve => { finish = resolve; });
  const pending = page.onShow(); page.onHide();
  finish({ ok: true, data: { _id: 'demo-a', nickname: 'Hidden', spaceId: null } }); await pending;
  assert.equal(page.data.profile, null);
});
