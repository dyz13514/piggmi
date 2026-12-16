const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
const { root } = require('./helpers.cjs');
const { createRuntime } = require('../miniprogram/services/client.js');
function pageAt(name, app, wx = {}) {
  const file = path.join(root, 'miniprogram/pages', name, 'index.js'); let definition;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Page: value => { definition = value; }, getApp: () => app, wx, require: name => require(path.resolve(path.dirname(file), name)), console });
  return { ...definition, data: JSON.parse(JSON.stringify(definition.data)), setData(value) { Object.assign(this.data, value); } };
}
async function setup() {
  const saved = new Map(); const wx = { getStorageSync: key => saved.get(key), setStorageSync: (key, value) => saved.set(key, JSON.parse(JSON.stringify(value))) };
  const app = { globalData: createRuntime(wx, { dataMode: 'local', localTestTools: true }) };
  const client = app.globalData.client, session = app.globalData.session;
  await client.call('profile.get'); await client.call('space.create'); const invite = (await client.call('invite.create')).data;
  session.selectUser('demo-b'); await client.call('profile.get'); await client.call('invite.accept', { token: invite.token }); session.selectUser('demo-a');
  return { app, client, session, wx };
}
const input = value => ({ detail: { value } });
const tap = data => ({ currentTarget: { dataset: data } });
test('wish editor persists a simple wish and list/detail display authorized record', async () => {
  const { app, client } = await setup(); let returned = false;
  const editor = pageAt('wish-edit', app, { navigateBack: () => { returned = true; } }); editor.onLoad({}); await editor.onShow();
  editor.onTitleInput(input('去海边')); editor.onNoteInput(input('记住你说过')); editor.onKindChange(input('1'));
  await editor.onSave(); assert.equal(returned, true);
  const list = pageAt('wishes', app); await list.onShow(); assert.equal(list.data.items[0].title, '去海边');
  const detail = pageAt('wish-detail', app); detail.onLoad({ id: list.data.items[0]._id }); await detail.onShow(); assert.equal(detail.data.canManage, true);
  assert.equal((await client.call('wish.get', { id: list.data.items[0]._id })).data.kind, 'remembered');
});
test('failed form save retains input and retries reuse the request id', async () => {
  const { app } = await setup(); const editor = pageAt('wish-edit', app, { navigateBack: () => {} }); editor.onLoad({}); await editor.onShow();
  editor.onTitleInput(input('不要丢失')); const realCall = app.globalData.client.call; const payloads = [];
  app.globalData.client.call = async (action, data) => { if (action === 'wish.create') { payloads.push(data); return { ok: false, error: { message: '存储已满' } }; } return realCall(action, data); };
  await editor.onSave(); await editor.onSave();
  assert.equal(editor.data.title, '不要丢失'); assert.equal(editor.data.error, '存储已满'); assert.equal(payloads[0].requestId, payloads[1].requestId);
});
test('private list and draft reset on account change; partner cannot manage shared detail', async () => {
  const { app, client, session } = await setup();
  const secret = (await client.call('wish.create', { title: '给你惊喜', kind: 'mine', visibility: 'private', requestId: 'secret' })).data;
  const shared = (await client.call('wish.create', { title: '一起旅行', kind: 'mine', visibility: 'shared', requestId: 'shared' })).data;
  const list = pageAt('wishes', app); await list.onShow(); await list.onFilter(tap({ visibility: 'private' })); assert.equal(list.data.items.length, 1);
  const editor = pageAt('wish-edit', app); editor.onLoad({}); await editor.onShow(); editor.onTitleInput(input('我的私密草稿'));
  session.selectUser('demo-b'); await list.onShow(); await editor.onShow(); assert.equal(list.data.items.length, 0); assert.equal(editor.data.title, '');
  const detail = pageAt('wish-detail', app); detail.onLoad({ id: shared._id }); await detail.onShow(); assert.equal(detail.data.canManage, false);
  detail.onLoad({ id: secret._id }); await detail.onShow(); assert.equal(detail.data.record, null); assert.ok(detail.data.error);
});
test('public conversion waits for confirmation; cancellation and hidden confirmation do not write', async () => {
  const { app, client } = await setup(); const secret = (await client.call('wish.create', { title: '惊喜', kind: 'mine', visibility: 'private', requestId: 's' })).data;
  let answer, returned = false;
  const editor = pageAt('wish-edit', app, { showModal: opts => { answer = opts.success; }, navigateBack: () => { returned = true; } }); editor.onLoad({ id: secret._id }); await editor.onShow(); editor.onVisibilityChange(input('0'));
  const cancelled = editor.onSave(); answer({ confirm: false }); await cancelled;
  assert.equal((await client.call('wish.get', { id: secret._id })).data.visibility, 'private'); assert.equal(returned, false);
  const hidden = editor.onSave(); editor.onHide(); answer({ confirm: true }); await hidden;
  assert.equal((await client.call('wish.get', { id: secret._id })).data.visibility, 'private');
  await editor.onShow(); editor.onVisibilityChange(input('0')); const accepted = editor.onSave(); answer({ confirm: true }); await accepted;
  assert.equal((await client.call('wish.get', { id: secret._id })).data.visibility, 'shared');
});
test('old private content response is ignored after identity switch', async () => {
  const { app, client, session } = await setup();
  await client.call('wish.create', { title: 'A private', kind: 'mine', visibility: 'private', requestId: 'p' });
  const list = pageAt('wishes', app); await list.onShow(); const original = client.call; let release, delay = true;
  client.call = (action, data) => { if (action === 'wish.list' && delay) { delay = false; return new Promise(resolve => { release = resolve; }); } return original(action, data); };
  const pending = list.onFilter(tap({ visibility: 'private' })); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  // Wait until profile and space have resolved before the controlled content response.
  for (let i = 0; i < 20 && !release; i++) await Promise.resolve();
  assert.equal(typeof release, 'function'); session.selectUser('demo-b'); await list.onShow();
  release({ ok: true, data: { items: [{ _id: 'secret', title: 'A private' }], nextCursor: null } }); await pending;
  assert.equal(list.data.items.length, 0);
});
test('countdown is managed within home flow and cancel deletion preserves event', async () => {
  const { app, client } = await setup(); let back = false;
  const editor = pageAt('countdown-edit', app, { navigateBack: () => { back = true; } }); editor.onLoad({}); await editor.onShow(); editor.onTitleInput(input('下次见面')); editor.onDateChange(input('2026-10-20'));
  editor.onReminderChange({ ...tap({ field: 'repeat' }), ...input('3') });
  editor.onReminderChange({ ...tap({ field: 'remindDays' }), ...input('2') });
  await editor.onSave(); assert.equal(back, true);
  let confirm = false;
  const list = pageAt('countdowns', app, { showModal: opts => opts.success({ confirm }) }); await list.onShow(); const id = list.data.items[0]._id;
  assert.equal(list.data.items[0].repeat, 'yearly');
  const home = pageAt('index', app); await home.onShow(); assert.equal(home.data.countdownItems[0].title, '下次见面');
  assert.equal(home.data.countdownItems[0].remindDays, 2);
  await list.onDelete(tap({ id })); assert.equal((await client.call('countdown.get', { id })).ok, true);
  confirm = true; await list.onDelete(tap({ id })); await home.onShow(); assert.equal(home.data.countdownItems.length, 0);
});
test('unbound new pages keep forms disabled and home navigation is correct', async () => {
  const { app, session } = await setup(); session.selectUser('demo-outsider');
  const editor = pageAt('wish-edit', app); editor.onLoad({}); await editor.onShow(); assert.equal(editor.data.space, null);
  let destination; const home = pageAt('index', app, { navigateTo: data => { destination = data.url; }, switchTab: data => { destination = data.url; } });
  home.onOpenCountdowns(); assert.equal(destination, '/pages/countdowns/index'); home.onOpenWishes(); assert.equal(destination, '/pages/wishes/index');
});
test('pagination appends authorized records and retains loaded pages on refreshing', async () => {
  const { app, client } = await setup();
  for (let i = 0; i < 23; i++) await client.call('wish.create', { title: `共同${i}`, kind: 'mine', visibility: 'shared', requestId: `page-${i}` });
  const list = pageAt('wishes', app); await list.onShow(); assert.equal(list.data.items.length, 20); assert.ok(list.data.nextCursor);
  await list.onLoadMore(); assert.equal(list.data.items.length, 23); assert.equal(new Set(list.data.items.map(v => v._id)).size, 23); assert.equal(list.data.nextCursor, null);
  await list.onRetry(); assert.equal(list.data.items.length, 23); assert.equal(new Set(list.data.items.map(v=>v._id)).size,23); assert.equal(list.data.nextCursor,null);
});
