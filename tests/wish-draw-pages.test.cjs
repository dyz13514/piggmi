const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { createRuntime } = require('../miniprogram/services/client.js');
const { pickCandidate } = require('../miniprogram/services/wish-draw.js');
const tap = dataset => ({ currentTarget: { dataset } }), input = value => ({ detail: { value } });
function pageAt(name, s) {
  const file = path.resolve('miniprogram/pages', name, 'index.js'); let definition;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Page: value => definition = value, getApp: () => s.app, wx: s.wx, require: name => require(path.resolve(path.dirname(file), name)), setTimeout, clearTimeout });
  return { ...definition, data: JSON.parse(JSON.stringify(definition.data)), setData(patch) { Object.assign(this.data, patch); } };
}
async function setup(motion = false) {
  const saved = new Map([['piggymi.preferences.v1', { motion }]]), routes = [];
  const wx = { getStorageSync: key => saved.get(key), setStorageSync: (key, value) => saved.set(key, value), navigateTo: options => routes.push(options.url), navigateBack: () => routes.push('back') };
  const app = { globalData: createRuntime(wx, { dataMode: 'local', localTestTools: true }) }, { client, session } = app.globalData;
  await client.call('profile.get'); await client.call('space.create'); const invite = (await client.call('invite.create')).data;
  session.selectUser('demo-b'); await client.call('profile.get'); await client.call('invite.accept', { token: invite.token }); session.selectUser('demo-a');
  return { app, client, session, wx, saved, routes };
}
async function wish(s, requestId, extra = {}) {
  const result = await s.client.call('wish.create', { title: requestId, requestId, kind: 'mine', visibility: 'shared', category: 'food', ...extra });
  assert.equal(result.ok, true); return result.data;
}
function addTemp(page, value) { page.onDrawInput(input(value)); page.onDrawAdd(); }

test('category editor persists choice; list searches notes and retains filters when paginating', async () => {
  const s = await setup(), editor = pageAt('wish-edit', s); editor.onLoad({ category: 'food' }); await editor.onShow();
  assert.equal(editor.data.category, 'food'); editor.onTitleInput(input('晚餐')); editor.onNoteInput(input('CBD 火锅')); await editor.onSave();
  for (let i = 0; i < 24; i++) await wish(s, '店' + i, { note: 'CBD' });
  await wish(s, '别的地方', { category: 'place', note: 'CBD' });
  const page = pageAt('wishes', s); await page.onShow(); await page.onCategory(tap({ category: 'food' }));
  page.setData({ searchInput: 'cbd' }); await page.onSearch(); assert.equal(page.data.items.length, 20);
  await page.onLoadMore(); assert.equal(page.data.items.length, 25); assert.equal(page.data.nextCursor, null);
  await page.onCategory(tap({ category: 'place' })); assert.equal(page.data.items.length, 1);
  await page.onClearSearch(); assert.equal(page.data.query, ''); assert.equal(page.data.category, 'place');
});
test('debounced search ignores old responses and hide cancels pending searches', async t => {
  const s = await setup(); await wish(s, '火锅'); await wish(s, '日料');
  const page = pageAt('wishes', s); await page.onShow();
  const call = s.client.call; let release;
  s.client.call = (action, data) => action === 'wish.list' && data.query === '火锅' ? new Promise(resolve => release = resolve) : call(action, data);
  page.setData({ searchInput: '火锅' }); const first = page.onSearch();
  for (let i = 0; i < 30 && !release; i++) await Promise.resolve();
  assert.ok(release);
  page.setData({ searchInput: '日料' }); await page.onSearch();
  release({ ok: true, data: { items: [{ title: '旧查询' }], nextCursor: null } }); await first;
  assert.equal(page.data.items[0].title, '日料');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  page.onSearchInput(input('火锅')); page.onHide(); t.mock.timers.tick(400);
  assert.equal(page.data.query, '日料'); assert.equal(page.data.searchInput, '日料');
});
test('draw defaults to shared unfinished wishes even from private tab; candidate pages load without losing selections', async () => {
  const s = await setup(); for (let i = 0; i < 23; i++) await wish(s, '店' + i);
  await wish(s, '秘密礼物', { visibility: 'private' }); await wish(s, '已经吃过', { status: 'fulfilled' });
  const page = pageAt('wishes', s); await page.onShow(); await page.onFilter(tap({ visibility: 'private' })); await page.onDrawOpen();
  assert.equal(page.data.drawItems.length, 20); assert.ok(page.data.drawCursor);
  page.onDrawToggle(tap({ id: page.data.drawItems[0]._id })); await page.onDrawMore();
  assert.equal(page.data.drawItems.length, 23); assert.equal(page.data.drawSelected.length, 1); assert.equal(page.data.drawItems[0].selected, true);
  assert.ok(!page.data.drawItems.some(item => /秘密|已经/.test(item.title)));
  await page.onDrawCategory(tap({ category: 'place' })); assert.equal(page.data.drawItems.length, 0); assert.equal(page.data.drawSelected.length, 1);
});
test('mixed draw and reroll only pick selected candidates and never write progress or temporary wishes', async () => {
  const s = await setup(), item = await wish(s, '火锅'); await wish(s, '不参与的餐厅');
  const page = pageAt('wishes', s); await page.onShow(); await page.onDrawOpen();
  page.onDrawToggle(tap({ id: item._id })); addTemp(page, ' 在家做饭 '); addTemp(page, '在家做饭');
  assert.equal(page.data.drawSelected.length, 2); assert.match(page.data.drawError, /已经/);
  const writes = s.client.stats.writes;
  await page.onDrawStart(); assert.equal(page.data.drawStage, 'result'); assert.equal(page.data.drawing, false);
  assert.ok(['火锅', '在家做饭'].includes(page.data.drawResult.title));
  page.onDrawChoose(); assert.equal(page.data.drawChosen, true);
  await page.onDrawStart(); assert.ok(['火锅', '在家做饭'].includes(page.data.drawResult.title)); assert.equal(page.data.drawChosen, false);
  assert.equal(s.client.stats.writes, writes); assert.equal((await s.client.call('wish.get', { id: item._id })).data.status, 'wanted');
  assert.equal((await s.client.call('wish.list')).data.items.length, 2);
});
test('empty/single pools are rejected and manual save only opens a prefilled form', async () => {
  const s = await setup(), page = pageAt('wishes', s); await page.onShow(); await page.onDrawOpen();
  await page.onDrawStart(); assert.match(page.data.drawError, /至少/); addTemp(page, '100% 满足');
  await page.onDrawStart(); assert.equal(page.data.drawResult, null); addTemp(page, '火锅');
  await page.onDrawStart(); page.setData({ drawResult: page.data.drawSelected[0] });
  page.onDrawSave(); const route = s.routes.at(-1); assert.match(route, /wish-edit/);
  const title = route.match(/title=([^&]+)/)[1], editor = pageAt('wish-edit', s); editor.onLoad({ title, category: 'other' }); await editor.onShow();
  assert.equal(editor.data.title, '100% 满足'); assert.equal((await s.client.call('wish.list')).data.items.length, 0);
  await editor.onSave(); assert.equal((await s.client.call('wish.list')).data.items[0].title, '100% 满足');
});
test('unavailable selected wish is removed with a review prompt before drawing', async () => {
  const s = await setup(), item = await wish(s, '今晚火锅'), page = pageAt('wishes', s);
  await page.onShow(); await page.onDrawOpen(); page.onDrawToggle(tap({ id: item._id })); addTemp(page, '在家做饭');
  await s.client.call('wish.update', { id: item._id, visibility: 'private' });
  await page.onDrawStart(); assert.equal(page.data.drawStage, 'choose'); assert.equal(page.data.drawSelected.length, 1);
  assert.equal(page.data.drawItems.length, 0);
  assert.equal(page.data.drawResult, null); assert.match(page.data.drawError, /重新确认/);
});
test('network failure retains candidates and retry recovers; closing ignores pending candidate response', async () => {
  const s = await setup(); await wish(s, '火锅'); const page = pageAt('wishes', s); await page.onShow();
  const call = s.client.call; s.client.call = (action, data) => action === 'wish.list' ? Promise.resolve({ ok: false, error: { message: '网络断开' } }) : call(action, data);
  await page.onDrawOpen(); assert.equal(page.data.drawError, '网络断开'); addTemp(page, '在家吃');
  s.client.call = call; await page.onDrawRetry(); assert.equal(page.data.drawSelected.length, 1); assert.equal(page.data.drawItems.length, 1);
  let release; s.client.call = (action, data) => action === 'wish.list' ? new Promise(resolve => release = resolve) : call(action, data);
  const pending = page.onDrawRetry(); assert.ok(release); page.onDrawClose(); release({ ok: true, data: { items: [{ title: '迟到内容' }], nextCursor: null } }); await pending;
  assert.equal(page.data.drawOpen, false); assert.equal(page.data.drawItems.length, 0); assert.equal(page.data.drawSelected.length, 0);
});
test('duplicate draw clicks schedule one reveal and hiding or switching identities clears the panel', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = await setup(true), page = pageAt('wishes', s); await page.onShow(); await page.onDrawOpen(); addTemp(page, '火锅'); addTemp(page, '日料');
  const first = page.onDrawStart(); await page.onDrawStart(); await first; assert.equal(page.data.drawing, true); assert.equal(page.data.drawResult, null);
  t.mock.timers.tick(1800); assert.ok(page.data.drawResult);
  await page.onDrawStart(); page.onHide(); t.mock.timers.tick(1800); assert.equal(page.data.drawResult, null); assert.equal(page.data.drawOpen, false);
  await page.onShow(); await page.onDrawOpen(); addTemp(page, 'A 的候选'); addTemp(page, 'A 的另一个候选'); await page.onDrawStart();
  s.session.selectUser('demo-b'); await page.onShow(); t.mock.timers.tick(1800);
  assert.equal(page.data.drawOpen, false); assert.equal(page.data.drawSelected.length, 0); assert.equal(page.data.drawResult, null);
});
test('candidate selection reaches either end of the pool without weighting by source', () => {
  const items = [{ title: '心愿' }, { title: '临时' }];
  assert.equal(pickCandidate(items, () => 0), items[0]); assert.equal(pickCandidate(items, () => 0.999), items[1]);
});
test('opening the draw hides the floating dock and both closing and hiding restore it', async () => {
  const s = await setup(), page = pageAt('wishes', s); let hidden = false;
  page.getTabBar = () => ({ setData: patch => { if (patch.hidden !== undefined) hidden = patch.hidden; } });
  await page.onShow(); await page.onDrawOpen(); assert.equal(hidden, true);
  page.onDrawClose(); assert.equal(hidden, false);
  await page.onDrawOpen(); assert.equal(hidden, true); page.onHide(); assert.equal(hidden, false);
});

test('wish status menu filters results, resets and returns to unfinished on re-entry', async () => {
  const s = await setup();
  await wish(s, '想做的'); await wish(s, '准备的', { status: 'preparing' }); await wish(s, '完成的', { status: 'fulfilled' });
  const page = pageAt('wishes', s); await page.onShow();
  assert.equal(page.data.items.length, 2); assert.equal(page.data.status, 'pending');
  page.onToggleStatusMenu(); assert.equal(page.data.statusMenuOpen, true);
  await page.onStatusFilter(tap({ status: 'fulfilled' }));
  assert.equal(page.data.statusMenuOpen, false); assert.equal(page.data.statusLabel, '已实现');
  assert.equal(page.data.items.length, 1); assert.equal(page.data.items[0].title, '完成的');
  await page.onStatusFilter(tap({ status: 'all' })); assert.equal(page.data.items.length, 3);
  await page.onStatusFilter(tap({ status: 'preparing' })); assert.equal(page.data.items[0].title, '准备的');
  page.onHide(); await page.onShow(); assert.equal(page.data.status, 'pending'); assert.equal(page.data.items.length, 2);
  await page.onCategory(tap({ category: 'place' }));
  await page.onStatusFilter(tap({ status: 'fulfilled' }));
  page.setData({ searchInput: '空' }); await page.onSearch(); assert.equal(page.data.items.length, 0);
  await page.onResetFilters();
  assert.equal(page.data.category, 'all'); assert.equal(page.data.query, ''); assert.equal(page.data.searchInput, '');
  assert.equal(page.data.status, 'pending'); assert.equal(page.data.items.length, 2);
});

test('status saves remove nonmatching wishes, refill pagination and failures retain records without success toast', async () => {
  const s = await setup(), toasts = []; s.wx.showToast = value => toasts.push(value.title);
  for (let i = 0; i < 21; i++) await wish(s, '待实现' + i);
  const page = pageAt('wishes', s); await page.onShow();
  const id = page.data.items[0]._id;
  await page.onStatus(tap({ id, status: 'fulfilled' }));
  assert.equal(page.data.items.length, 20); assert.equal(page.data.nextCursor, null);
  assert.equal(page.data.items.some(v => v._id === id), false); assert.match(toasts[0], /已实现/);
  await page.onStatusFilter(tap({ status: 'fulfilled' })); assert.equal(page.data.items[0]._id, id);
  await page.onStatus(tap({ id, status: 'preparing' })); assert.equal(page.data.items.length, 0);
  await page.onStatusFilter(tap({ status: 'preparing' })); assert.equal(page.data.items[0]._id, id);
  const call = s.client.call, toastCount = toasts.length;
  s.client.call = (action, data) => action === 'wish.update' ? Promise.resolve({ ok: false, error: { message: '保存失败' } }) : call(action, data);
  await page.onStatus(tap({ id, status: 'fulfilled' }));
  assert.equal(page.data.items[0].status, 'preparing'); assert.equal(toasts.length, toastCount); assert.equal(page.data.error, '保存失败');
});
