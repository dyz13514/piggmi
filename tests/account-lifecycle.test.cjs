const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const { createRuntime } = require('../miniprogram/services/client.js');
const { logout, deleteAccount } = require('../miniprogram/services/account-actions.js');
const invites = require('../miniprogram/services/invite-state.js');
const { setup, ok } = require('./cloud-fixture.cjs');
function device(server, openid = 'A') {
  const saved = new Map(), calls = [], routes = [];
  let account = openid;
  saved.set('piggymi.cloud.consent.v1:test-env', true);
  const wx = {
    getStorageSync: key => saved.get(key),
    setStorageSync: (key, value) => saved.set(key, JSON.parse(JSON.stringify(value))),
    removeStorageSync: key => saved.delete(key),
    reLaunch: options => routes.push(options.url), redirectTo: options => routes.push(options.url),
    switchTab: options => routes.push(options.url), navigateTo: options => routes.push(options.url),
    cloud: { init() {}, async callFunction({ data }) {
      calls.push(data.action);
      return { result: await server.callAs(account)(data) };
    } }
  };
  const config = { dataMode: 'cloud', env: 'test-env' };
  const app = { globalData: { ...config, ...createRuntime(wx, config) } };
  return { wx, app, calls, routes, saved, restart() { app.globalData = { ...config, ...createRuntime(wx, config) }; }, switchWeChat(id) { account = id; } };
}
function pageAt(name, device) {
  let definition;
  const file = path.resolve('miniprogram/pages', name, 'index.js');
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Page: value => definition = value, wx: device.wx, getApp: () => device.app, require: name => require(path.resolve(path.dirname(file), name)) });
  return { ...definition, data: JSON.parse(JSON.stringify(definition.data)), setData(value) { Object.assign(this.data, value); } };
}
test('fresh scan and deep link make no identity/profile requests until explicit WeChat login', async () => {
  const server = setup(), s = device(server);
  const join = pageAt('join', s); join.onLoad({ token: 'pending-token' }); await join.onShow();
  assert.equal(s.routes.at(-1), '/pages/welcome/index');
  const welcome = pageAt('welcome', s); welcome.onLoad({}); await welcome.onShow();
  assert.equal(welcome.data.authenticated, false); assert.deepEqual(s.calls, []); assert.equal(server.db.records.size, 0);
  assert.equal((await s.app.globalData.client.call('space.create')).error.code, 'AUTH_REQUIRED');
  assert.equal((await s.app.globalData.client.read('profile.get')).error.code, 'AUTH_REQUIRED');
  assert.deepEqual(s.calls, []);
  await welcome.onEnter();
  assert.equal(welcome.data.started, true); assert.equal(welcome.data.profile.nickname, '新用户');
  assert.equal(welcome.data.profile.spaceId, null); assert.equal(server.db.records.size, 1);
  welcome.onNickname({ detail: { value: '我的昵称' } }); welcome.onGender({currentTarget:{dataset:{gender:'female'}}});await welcome.onSave();
  assert.equal(s.routes.at(-1), '/pages/join/index');
  assert.equal(invites.pending(s.app, s.wx), 'pending-token');
});
test('two WeChat users create separate empty accounts; returning user restores own profile', async () => {
  const server = setup(), a = device(server, 'A'), b = device(server, 'B');
  await a.app.globalData.login(); await b.app.globalData.login();
  const pa = await a.app.globalData.client.call('profile.get'), pb = await b.app.globalData.client.call('profile.get');
  assert.notEqual(pa.data._id, pb.data._id); assert.equal(pa.data.nickname, '新用户'); assert.equal(pb.data.spaceId, null);
  await a.app.globalData.client.call('profile.update', { nickname: '我的账号', completeOnboarding: true, gender: 'female' });
  await a.app.globalData.client.call('space.create');
  await a.app.globalData.client.call('wish.create', { title: '我的私密', visibility: 'private', kind: 'mine', requestId: 'private' });
  assert.equal((await b.app.globalData.client.call('profile.get')).data.nickname, '新用户');
  assert.equal((await b.app.globalData.client.call('space.get')).data, null);
  a.restart(); await a.app.globalData.ensureReady();
  assert.equal((await a.app.globalData.client.call('profile.get')).data.nickname, '我的账号');
  assert.equal((await a.app.globalData.client.call('wish.list', { visibility: 'private' })).data.items[0].title, '我的私密');
});
test('logout clears all page data/cache/watchers, blocks calls after restart, and relogin preserves records', async () => {
  const server = setup(), s = device(server);
  await s.app.globalData.login();
  await s.app.globalData.client.call('profile.get');
  await s.app.globalData.client.call('profile.update', { nickname: '原来的我', completeOnboarding: true, gender: 'female' });
  await s.app.globalData.client.call('space.create');
  await s.app.globalData.client.call('moment.create', { text: '保留日常', requestId: 'm' });
  const home = pageAt('index', s), account = pageAt('me', s);
  await home.onShow(); await account.onShow();
  assert.equal(home.data.items[0].text, '保留日常'); assert.ok(s.app.globalData.client.inspect().entries);
  let closes = 0;
  s.wx.cloud.database = () => ({ collection: () => ({ where: () => ({ orderBy: () => ({ limit: () => ({ watch: () => ({ close() { closes++; } }) }) }) }) }) });
  s.app.globalData.watchInteractions(() => {}, () => {});
  invites.remember(s.app, s.wx, 'old-invite');
  const before = JSON.stringify([...server.db.records]);
  logout(account, s.wx, s.app, [home, account]);
  assert.equal(s.routes.at(-1), '/pages/welcome/index'); assert.equal(closes, 1);
  assert.equal(home.data.profile, null); assert.equal(home.data.items.length, 0); assert.equal(account.data.partner, null);
  assert.equal(s.app.globalData.session.currentUserId(), null); assert.equal(s.app.globalData.client.inspect().entries, 0);
  assert.equal(invites.pending(s.app, s.wx), ''); assert.equal(JSON.stringify([...server.db.records]), before);
  const calls = s.calls.length; s.restart(); await pageAt('index', s).onShow();
  assert.equal(s.calls.length, calls); assert.equal(s.app.globalData.session.isSignedIn(), false);
  await s.app.globalData.login();
  assert.equal((await s.app.globalData.client.call('profile.get')).data.nickname, '原来的我');
  assert.equal((await s.app.globalData.client.call('moment.list')).data.items[0].text, '保留日常');
});
test('restoring a login under a different WeChat identity requires an explicit new login', async () => {
  const server = setup(), s = device(server);
  await s.app.globalData.login(); await s.app.globalData.client.call('profile.get');
  s.switchWeChat('B'); s.restart();
  const home=pageAt('index', s);await home.onShow();
  assert.equal(home.data.guest,true);assert.deepEqual(s.routes,[]);assert.equal(s.app.globalData.session.isSignedIn(), false);
  assert.equal(server.db.records.size, 1);
  await s.app.globalData.login();
  assert.equal((await s.app.globalData.client.call('profile.get')).data.nickname, '新用户'); assert.equal(server.db.records.size, 2);
});
test('logout cancels pending login and old requests even when the same WeChat logs back in', async () => {
  const server = setup(), s = device(server), state = s.app.globalData;
  await state.login(); await state.client.call('profile.get');
  const send = s.wx.cloud.callFunction;
  let finish;
  s.wx.cloud.callFunction = options => options.data.action === 'profile.get' ? new Promise(done => { finish = () => send(options).then(done); }) : send(options);
  const old = state.client.read('profile.get');
  while (!finish) await Promise.resolve();
  state.logout(); await state.login(); finish();
  assert.equal((await old).ok, false); assert.equal(state.client.inspect().entries, 0);
  state.logout(); let identity;
  s.wx.cloud.callFunction = () => new Promise(done => { identity = done; });
  const pending = state.login(); state.logout();
  identity({ result: { ok: true, data: { userId: 'wx-old', watchOpenid: 'old' } } });
  await assert.rejects(pending, { code: 'AUTH_REQUIRED' }); assert.equal(state.session.isSignedIn(), false);
});
test('failed login-state persistence never claims successful login or logout', async () => {
  const s = device(setup()), save = s.wx.setStorageSync;
  s.wx.setStorageSync = () => { throw Error('full'); };
  await assert.rejects(s.app.globalData.login(), { code: 'STORAGE_WRITE_FAILED' });
  assert.equal(s.app.globalData.session.isSignedIn(), false);
  s.wx.setStorageSync = save; await s.app.globalData.login();
  s.wx.setStorageSync = () => { throw Error('full'); };
  assert.throws(() => s.app.globalData.logout(), { code: 'STORAGE_WRITE_FAILED' });
  assert.equal(s.app.globalData.session.isSignedIn(), true);
});
test('new receiver can log in, finish profile and accept an invitation from an existing account', async () => {
  const server = setup(); await ok(server.A, 'profile.get'); await ok(server.A, 'space.create');
  const invitation = await ok(server.A, 'invite.create'), s = device(server, 'B');
  const join = pageAt('join', s); join.onLoad({ token: invitation.token }); await join.onShow();
  const welcome = pageAt('welcome', s); welcome.onLoad({}); await welcome.onShow(); await welcome.onEnter();
  welcome.onNickname({ detail: { value: '小兔' } }); welcome.onGender({currentTarget:{dataset:{gender:'female'}}});await welcome.onSave();
  const resumed = pageAt('join', s); resumed.onLoad({}); await resumed.onShow();
  assert.equal(resumed.data.preview.status, 'ready'); await resumed.onConfirmJoin();
  assert.equal((await ok(server.A, 'space.get')).members.find(value => value.nickname === '小兔')._id, s.app.globalData.session.currentUserId());
});
test('creating an account from WeChat identity requires explicit consent first', async () => {
  const server = setup(), s = device(server);
  s.saved.delete('piggymi.cloud.consent.v1:test-env');
  s.restart();
  const welcome = pageAt('welcome', s); welcome.onLoad({}); await welcome.onShow();
  assert.equal(welcome.data.needsConsent, true); assert.equal(welcome.data.agreed, false);
  await welcome.onEnter();
  assert.equal(welcome.data.error, '请先阅读并同意《用户协议》和《隐私政策》。'); assert.deepEqual(s.calls, []);
  welcome.onShowAgreement({ currentTarget: { dataset: { kind: 'privacy' } } });
  assert.equal(welcome.data.showAgreement, 'privacy'); welcome.onCloseAgreement();
  welcome.onConsent();
  assert.equal(welcome.data.agreed, true); assert.equal(s.saved.get('piggymi.cloud.consent.v1:test-env'), true);
  await welcome.onEnter();
  assert.equal(welcome.data.started, true); assert.equal(welcome.data.profile.nickname, '新用户');
  assert.equal(server.db.records.size, 1);
});
test('server refuses to create a profile without a consent proof', async () => {
  const server = setup();
  const refused = await server.A({ action: 'profile.get', data: {} });
  assert.equal(refused.ok, false); assert.equal(refused.error.code, 'CONSENT_REQUIRED');
  assert.equal(server.db.records.size, 0);
  const created = await server.A({ action: 'profile.get', data: { consent: true } });
  assert.equal(created.ok, true); assert.equal(server.db.records.size, 1);
});
test('profile.delete removes a solo account, its space and all content after confirmation', async () => {
  const server = setup();
  await ok(server.A, 'profile.get'); await ok(server.A, 'space.create');
  await ok(server.A, 'wish.create', { title: '愿望', visibility: 'private', kind: 'mine', requestId: 'w' });
  await ok(server.A, 'moment.create', { text: '日常', requestId: 'm' });
  await ok(server.A, 'invite.create');
  const unconfirmed = await server.A({ action: 'profile.delete', data: {} });
  assert.equal(unconfirmed.ok, false); assert.equal(unconfirmed.error.code, 'INVALID_INPUT');
  assert.equal((await server.A({ action: 'profile.delete', data: { confirm: true } })).ok, true);
  assert.equal(server.db.records.size, 0);
  const recreated = await server.A({ action: 'profile.get', data: { consent: true } });
  assert.equal(recreated.data.nickname, '新用户'); assert.equal(recreated.data.spaceId, null);
});
test('profile.delete removes only the deleted account and leaves the partner everything', async () => {
  const server = setup();
  await ok(server.A, 'profile.get'); await ok(server.B, 'profile.get');
  await ok(server.A, 'space.create'); const invite = await ok(server.A, 'invite.create');
  await ok(server.B, 'invite.accept', { token: invite.token });
  await ok(server.A, 'wish.create', { title: '我的', visibility: 'shared', kind: 'mine', requestId: 'w' });
  await ok(server.B, 'wish.create', { title: '对方的', visibility: 'shared', kind: 'mine', requestId: 'w2' });
  assert.equal((await server.A({ action: 'profile.delete', data: { confirm: true } })).ok, true);
  const mine = await ok(server.B, 'space.get');
  assert.equal(mine.memberIds.length, 1);
  assert.equal((await ok(server.B, 'profile.get')).pairSpaceId, null);
  assert.deepEqual((await ok(server.B, 'wish.list')).items.map(v => v.title), ['对方的']);
  await ok(server.B, 'space.create');
  assert.equal((await ok(server.B, 'space.get')).members.length, 1);
});
test('account page deletion flow clears local state and blocks the removed account', async () => {
  const server = setup(), s = device(server);
  await s.app.globalData.login();
  await s.app.globalData.client.call('profile.get');
  await s.app.globalData.client.call('profile.update', { nickname: '要注销的我', completeOnboarding: true, gender: 'female' });
  await s.app.globalData.client.call('space.create');
  await s.app.globalData.client.call('moment.create', { text: '最后的日常', requestId: 'm' });
  const account = pageAt('account', s); await account.onShow();
  assert.equal(account.data.profile._id, s.app.globalData.session.currentUserId());
  s.wx.showModal = options => options.success({ confirm:true, content:'注销' });
  await account.onDeleteAccount();
  assert.equal(s.routes.at(-1), '/pages/welcome/index');
  assert.equal(server.db.records.size, 0);
  s.restart();
  assert.equal(s.app.globalData.session.isSignedIn(), false);
  const blocked = await s.app.globalData.client.call('space.create');
  assert.equal(blocked.error.code, 'AUTH_REQUIRED');
});
test('account deletion never proceeds without the typed confirmation or after switching account',async()=>{
 const server=setup(),s=device(server);await s.app.globalData.login();await s.app.globalData.client.call('profile.get');
 await s.app.globalData.client.call('profile.update',{nickname:'保留',completeOnboarding:true,gender:'female'});
 const account=pageAt('account',s);await account.onShow();const count=server.db.records.size;
 await account.onDeleteAccount();assert.match(account.data.error,/确认/);assert.equal(server.db.records.size,count);
 s.wx.showModal=options=>options.success({confirm:true,content:'不是确认文本'});
 await account.onDeleteAccount();assert.equal(server.db.records.size,count);
 let finish;s.wx.showModal=options=>{finish=options.success;};const pending=account.onDeleteAccount();
 s.app.globalData.logout();finish({confirm:true,content:'注销'});await pending;
 assert.equal(server.db.records.size,count);
});

test('signed-out public pages display interfaces with no account, requests or login redirects',async()=>{
  const server=setup(),s=device(server);
  s.saved.delete('piggymi.cloud.consent.v1:test-env');s.restart();
  for(const name of ['index','wishes','memories','me']) {
    const page=pageAt(name,s);assert.equal(await page.onShow(),true,name);
    assert.equal(page.data.guest,true,name);assert.equal(page.data.profile,null,name);assert.equal(page.data.space,null,name);
    assert.equal(await page.onPullDownRefresh(),true,name);page.onHide();
  }
  assert.deepEqual(s.calls,[]);assert.deepEqual(s.routes,[]);assert.equal(server.db.records.size,0);
  assert.equal(s.app.globalData.session.consented(),false);
});
test('returning signed-out pages remove private records before showing the public interface',async()=>{
  const s=device(setup()),state=s.app.globalData;
  await state.login();await state.client.call('profile.get');await state.client.call('space.create');
  await state.client.call('moment.create',{text:'仅账号可见',requestId:'guest-privacy'});
  const page=pageAt('index',s);await page.onShow();assert.equal(page.data.items[0].text,'仅账号可见');
  state.logout();const calls=s.calls.length;await page.onShow();
  assert.equal(page.data.guest,true);assert.equal(page.data.profile,null);assert.equal(page.data.partner,null);assert.equal(page.data.items.length,0);
  assert.equal(s.calls.length,calls);page.onHide();
});
test('login can be declined and profile setup can be skipped without collecting avatar or nickname',async()=>{
  const s=device(setup()),welcome=pageAt('welcome',s);welcome.onLoad({});await welcome.onShow();
  welcome.onBrowse();assert.equal(s.routes.at(-1),'/pages/index/index');assert.deepEqual(s.calls,[]);
  await welcome.onEnter();assert.equal(welcome.data.started,true);assert.equal(welcome.data.profile.onboardingComplete,false);
  welcome.onBrowse();const home=pageAt('index',s);await home.onShow();
  assert.equal(home.data.guest,false);assert.equal(home.data.profile.nickname,'新用户');assert.equal(home.data.profile.gender,'');
  assert.equal(home.data.profile.avatarPath,'');assert.equal(s.routes.at(-1),'/pages/index/index');
  assert.equal(s.calls.includes('profile.update'),false);home.onHide();
});
test('public interface only prompts after a click; cancel stays, confirm opens login',()=>{
  const calls=[],routes=[];let modal,definition;
  const file=path.resolve('miniprogram/components/guest-view/index.js');
  const wx={showModal(options){modal=options;calls.push('modal');},navigateTo(options){routes.push(options.url);}};
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{Component:value=>definition=value,wx,require:name=>require(path.resolve(path.dirname(file),name))});
  const component={...definition.methods,data:structuredClone(definition.data),setData(value){Object.assign(this.data,value);}};
  definition.lifetimes.attached.call(component);assert.deepEqual(calls,[]);assert.ok(component.data.cells.length>=28);
  component.onRequireLogin();component.onRequireLogin();assert.equal(calls.length,1);assert.equal(modal.title,'需要登录');
  modal.success({confirm:false});modal.complete();assert.deepEqual(routes,[]);assert.equal(component.data.prompting,false);
  component.onRequireLogin();modal.success({confirm:true});modal.complete();assert.deepEqual(routes,['/pages/welcome/index']);
  component.onRequireLogin();definition.lifetimes.detached.call(component);modal.success({confirm:true});modal.complete();assert.equal(routes.length,1);
});
