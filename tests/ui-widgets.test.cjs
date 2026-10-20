const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { createRuntime } = require('../miniprogram/services/client.js');
function pageAt(name, s) { const file = path.resolve('miniprogram/pages', name, 'index.js'); let page;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Page: value => page = value, getApp: () => s.app, wx: s.wx, require: name => require(path.resolve(path.dirname(file), name)) });
  return { ...page, data: JSON.parse(JSON.stringify(page.data)), setData(value) { Object.assign(this.data, value); }, getTabBar: () => ({ setData(value) { s.tab = { ...s.tab, ...value }; } }) };
}
async function setup() { const storage = new Map(), routes = []; let writesFail = false;
  const wx = { getStorageSync: key => storage.get(key), setStorageSync: (key, value) => { if (writesFail) throw Error('full'); storage.set(key, JSON.parse(JSON.stringify(value))); }, navigateTo: data => routes.push(data.url), showModal: options => options.success({ confirm: true }), showToast() {} };
  const app = { globalData: { ...createRuntime(wx, { dataMode: 'local', localTestTools: true }), localTestTools: true } }, { client, session } = app.globalData;
  await client.call('profile.get'); await client.call('space.create'); const invite = (await client.call('invite.create')).data;
  session.selectUser('demo-b'); await client.call('profile.get'); await client.call('invite.accept', { token: invite.token }); session.selectUser('demo-a');
  return { app, wx, client, session, routes, fail: value => writesFail = value };
}
const event = dataset => ({ currentTarget: { dataset } });
test('carousel includes featured event outside first page and loads remaining without duplicates', async () => {
  const s = await setup(); let last;
  for (let i = 1; i <= 25; i++) last = (await s.client.call('countdown.create', { title: '日子' + i, targetDate: `2026-11-${String(i).padStart(2, '0')}`, requestId: String(i) })).data;
  await s.client.call('countdown.feature', { id: last._id, featured: true }); const page = pageAt('index', s); await page.onShow();
  assert.equal(page.data.countdownItems[0]._id, last._id); assert.equal(page.data.countdownItems.length, 21);
  await page.onCountdownMore(); assert.equal(page.data.countdownItems.length, 25); assert.equal(new Set(page.data.countdownItems.map(v => v._id)).size, 25); assert.equal(page.data.countdownCursor, null);
});
test('inline countdown failure preserves draft; retry saves once and refreshes carousel', async () => {
  const s = await setup(), page = pageAt('index', s); await page.onShow(); page.onCountdownNew(); assert.equal(s.tab.hidden, true); page.onCountdownInput({ ...event({ field: 'title' }), detail: { value: '一起旅行' } });
  s.fail(true); await page.onCountdownSave(); assert.equal(page.data.countdownSheet, true); assert.equal(page.data.countdownDraft.title, '一起旅行'); assert.ok(page.data.widgetError);
  s.fail(false); await page.onCountdownSave(); assert.equal(page.data.countdownSheet, false); assert.equal(s.tab.hidden, false); assert.equal(page.data.countdownItems.length, 1);
  const id = page.data.countdownItems[0]._id; page.onCountdownEdit(event({ id })); await page.onCountdownDelete(event({ id })); assert.equal(page.data.countdownItems.length, 0); assert.equal(page.data.countdownSheet, false);
});
test('account change closes stale countdown sheet and clears former received interactions', async () => {
  const s = await setup(); s.session.selectUser('demo-b'); await s.client.call('interaction.send', { kind: 'hug', requestId: 'one' }); s.session.selectUser('demo-a');
  const page = pageAt('index', s); await page.onShow(); assert.equal(page.data.unread, 1); page.onCountdownNew(); page.onHide(); s.session.selectUser('demo-b'); await page.onShow(); assert.equal(page.data.countdownSheet, false); assert.equal(page.data.received.length, 0);
});
test('wish expansion is local, author updates inline, and partner cannot mutate progress', async () => {
  const s = await setup(), record = (await s.client.call('wish.create', { requestId: 'w', title: '看海', note: '听你随口说过', kind: 'remembered', visibility: 'shared' })).data;
  const page = pageAt('wishes', s); await page.onShow(); page.onOpen(event({ id: record._id })); assert.equal(s.routes.length, 0); assert.equal(page.data.expandedId, record._id);
  await page.onStatus(event({ id: record._id, status: 'preparing' })); assert.equal(page.data.items[0].status, 'preparing');
  page.onHide(); s.session.selectUser('demo-b'); await page.onShow(); await page.onStatus(event({ id: record._id, status: 'fulfilled' })); assert.equal((await s.client.call('wish.get', { id: record._id })).data.status, 'preparing');
});
test('short personal alias and account information expand without navigating', async () => {
  const s = await setup(), page = pageAt('me', s); await page.onShow(); page.onOpenAlias(); assert.equal(page.data.section, 'alias'); page.onAliasInput({ detail: { value: '兔宝' } }); await page.onAliasSave(); assert.equal(page.data.partner.displayName, '兔宝'); page.onOpenAccount(); assert.equal(page.data.section, 'account'); assert.equal(s.routes.length, 0);
});
test('corrupt or unavailable runtime renders its startup error without throwing from widgets', async () => {
  const s = { app: { globalData: { startupError: '本地缓存异常' } }, wx: {} }, page = pageAt('index', s);
  await page.onShow(); assert.equal(page.data.error, '本地缓存异常'); assert.equal(page.data.loading, false); assert.equal(page.data.countdownSheet, false); assert.equal(page.data.received.length, 0);
});
