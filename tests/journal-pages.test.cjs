const test = require('node:test'); const assert = require('node:assert/strict');
const { createRuntime } = require('../miniprogram/services/client.js');
const pages = require('../miniprogram/services/journal-pages.js');
function page(factory, kind, app, wx) { const value = pages[factory](kind, wx, () => app); return { ...value, data: JSON.parse(JSON.stringify(value.data)), setData(data) { Object.assign(this.data, data); } }; }
const input = value => ({ detail: { value } });
async function setup() {
  const saved = new Map(); let selected, back = 0, destination;
  const wx = { getStorageSync: key => saved.get(key), setStorageSync: (key, value) => saved.set(key, JSON.parse(JSON.stringify(value))), navigateBack: () => back++, navigateTo: data => { destination = data.url; }, showModal: opts => opts.success({ confirm: true }), chooseMedia: opts => { selected = opts; }, getFileSystemManager: () => ({ saveFile: opts => opts.success({ savedFilePath: `wxfile://saved/${opts.tempFilePath.split('/').pop()}` }), removeSavedFile: opts => opts.success({}) }), previewImage: opts => { destination = opts.current; } };
  const app = { globalData: createRuntime(wx, { dataMode: 'local', localTestTools: true }) }, { client, session } = app.globalData;
  await client.call('profile.get'); await client.call('space.create'); const invite = (await client.call('invite.create')).data;
  session.selectUser('demo-b'); await client.call('profile.get'); await client.call('invite.accept', { token: invite.token }); session.selectUser('demo-a');
  return { app, wx, client, session, saved, pick: () => selected, back: () => back, destination: () => destination };
}
test('editor keeps draft across album hide/show; photos publish and survive runtime restart', async () => {
  const state = await setup(); const { app, wx, client } = state;
  const editor = page('createEditPage', 'moment', app, wx); editor.onLoad({}); await editor.onShow(); editor.onTextInput(input('一张测试照片'));
  const pending = editor.onAddPhotos(); editor.onHide(); await editor.onShow(); state.pick().success({ tempFiles: [{ tempFilePath: '/tmp/test.png' }] }); await pending;
  assert.equal(editor.data.text, '一张测试照片'); assert.equal(editor.data.photos.length, 1); assert.equal(editor.data.busy, false);
  editor.onHide(); await editor.onShow(); assert.equal(editor.data.photos.length, 1); assert.equal(editor.data.text, '一张测试照片');
  await editor.onSave(); assert.equal(state.back(), 1); editor.onUnload();
  const restarted = createRuntime(wx, { dataMode: 'local', localTestTools: true });
  const items = (await restarted.client.call('moment.list')).data.items; assert.equal(items[0].photos[0].path, 'wxfile://saved/test.png');
  const detail = page('createDetailPage', 'moment', app, wx); detail.onLoad({ id: items[0]._id }); await detail.onShow(); detail.onPreview({ currentTarget: { dataset: { path: items[0].photos[0].path } } }); assert.equal(state.destination(), 'wxfile://saved/test.png');
  assert.equal((await client.call('moment.get', { id: items[0]._id })).ok, true);
});
test('identity switch during selection clears draft and does not show old photos', async () => {
  const state = await setup(); const { app, wx, session } = state;
  const editor = page('createEditPage', 'moment', app, wx); editor.onLoad({}); await editor.onShow(); editor.onTextInput(input('A的草稿'));
  const pending = editor.onAddPhotos(); session.selectUser('demo-b'); await editor.onShow(); state.pick().success({ tempFiles: [{ tempFilePath: '/tmp/test.png' }] }); await pending;
  assert.equal(editor.data.text, ''); assert.equal(editor.data.photos.length, 0); assert.equal(editor.data.profile._id, 'demo-b');
});
test('partner can cherish and browse memory; source deletion preserves snapshot and author guard', async () => {
  const state = await setup(); const { app, wx, client, session } = state;
  const source = (await client.call('moment.create', { text: '原来的日常', mediaIds: [], requestId: 'one' })).data;
  session.selectUser('demo-b'); const detail = page('createDetailPage', 'moment', app, wx); detail.onLoad({ id: source._id }); await detail.onShow(); assert.equal(detail.data.canManage, false); await detail.onCherish(); assert.match(state.destination(), /memory-detail/);
  const list = page('createListPage', 'memory', app, wx); await list.onShow(); assert.equal(list.data.items[0].text, '原来的日常');
  session.selectUser('demo-a'); await detail.onShow(); await detail.onDelete();
  await list.onShow(); assert.equal(list.data.items[0].text, '原来的日常');
  const memory = page('createDetailPage', 'memory', app, wx); memory.onLoad({ id: list.data.items[0]._id }); await memory.onShow(); assert.equal(memory.data.canManage, false);
});
test('manual memory dates and failed save retain form and stable request id', async () => {
  const { app, wx, client } = await setup(); const editor = page('createEditPage', 'memory', app, wx); editor.onLoad({}); await editor.onShow();
  editor.onTitleInput(input('我们的第一次旅行')); editor.onTextInput(input('一起吃早餐')); editor.onDateChange(input('2026-10-01'));
  const realCall = client.call, ids = []; client.call = async (action, data) => { if (action === 'memory.create') { ids.push(data.requestId); return { ok: false, error: { message: '存储已满' } }; } return realCall(action, data); };
  await editor.onSave(); editor.onHide(); await editor.onShow(); await editor.onSave(); assert.equal(editor.data.title, '我们的第一次旅行'); assert.equal(editor.data.date, '2026-10-01'); assert.equal(ids[0], ids[1]);
  client.call = realCall; await editor.onSave(); assert.equal((await client.call('memory.list')).data.items[0].date, '2026-10-01');
});
test('cancelled picker, unbound editor and unloaded selection perform no publication', async () => {
  const state = await setup(); const { app, wx, session, client } = state;
  const editor = page('createEditPage', 'moment', app, wx); editor.onLoad({}); await editor.onShow(); editor.onTextInput(input('文字还在'));
  let pending = editor.onAddPhotos(); state.pick().fail({ errMsg: 'chooseMedia:fail cancel' }); await pending; assert.equal(editor.data.error, ''); assert.equal(editor.data.text, '文字还在');
  pending = editor.onAddPhotos(); editor.onUnload(); state.pick().success({ tempFiles: [{ tempFilePath: '/tmp/test.png' }] }); await pending; assert.equal(editor.data.photos.length, 0); assert.equal((await client.call('moment.list')).data.items.length, 0);
  session.selectUser('demo-outsider'); const unbound = page('createEditPage', 'memory', app, wx); unbound.onLoad({}); await unbound.onShow(); assert.equal(unbound.data.canEdit, false);
});
test('identity switch releases only unreferenced draft files from former account', async () => {
  const state = await setup(); const { app, wx, session, saved } = state;
  const editor = page('createEditPage', 'moment', app, wx); editor.onLoad({}); await editor.onShow();
  const pending = editor.onAddPhotos(); state.pick().success({ tempFiles: [{ tempFilePath: '/tmp/test.png' }] }); await pending;
  assert.equal(saved.get('piggymi.local.foundation.v1').media.length, 1);
  session.selectUser('demo-b'); await editor.onShow();
  // Wait for the queued cleanup transaction, not for any arbitrary timer.
  await app.globalData.client.call('profile.get');
  assert.equal(saved.get('piggymi.local.foundation.v1').media.length, 0); assert.equal(editor.data.photos.length, 0);
});
