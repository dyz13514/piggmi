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
test('carousel sorts by nearest date before paging and ignores previous pinning', async () => {
  const s = await setup(); let last;
  for (let i = 25; i >= 1; i--) last = (await s.client.call('countdown.create', { title: '日子' + i, targetDate: `2099-11-${String(i).padStart(2, '0')}`, requestId: String(i) })).data;
  const items = (await s.client.call('countdown.list')).data.items;
  await s.client.call('countdown.feature', { id: items[19]._id, featured: true });
  const page = pageAt('index', s); await page.onShow();
  assert.equal(page.data.countdownItems[0]._id, last._id); assert.equal(page.data.countdownItems.length, 20);
  await page.onCountdownMore(); assert.equal(page.data.countdownItems.length, 25); assert.equal(new Set(page.data.countdownItems.map(v => v._id)).size, 25); assert.equal(page.data.countdownCursor, null);
  assert.doesNotMatch(fs.readFileSync('miniprogram/pages/index/index.wxml','utf8'), /autoplay=/);
});

test('inline countdown failure preserves draft; retry saves once and refreshes carousel', async () => {
  const s = await setup(), page = pageAt('index', s); await page.onShow(); page.onCountdownNew(); assert.equal(s.tab.hidden, true); page.onCountdownInput({ ...event({ field: 'title' }), detail: { value: '一起旅行' } });
  page.onReminderChange({ ...event({field:'repeat'}), detail:{value:'2'} });
  s.fail(true); await page.onCountdownSave(); assert.equal(page.data.countdownSheet, true); assert.equal(page.data.countdownDraft.title, '一起旅行'); assert.ok(page.data.widgetError);
  s.fail(false); await page.onCountdownSave(); assert.equal(page.data.countdownSheet, false); assert.equal(s.tab.hidden, false); assert.equal(page.data.countdownItems.length, 1);
  const id = page.data.countdownItems[0]._id; page.onCountdownEdit(event({ id })); assert.equal(page.data.countdownReminder.repeat, 'monthly'); await page.onCountdownDelete(event({ id })); assert.equal(page.data.countdownItems.length, 0); assert.equal(page.data.countdownSheet, false);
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
test('personal hiding skips empty pages and preserves the partner’s countdowns and the original records', async () => {
  const s = await setup();
  const records = [];
  for (let i = 0; i < 21; i++) {
    const response = await s.client.call('countdown.create', {requestId:'display-'+i, title:'日子'+i, targetDate:'2099-01-'+String(i+1).padStart(2,'0')});
    records.push(response.data._id);
  }
  const past = (await s.client.call('countdown.create', {requestId:'past',title:'旧日子',targetDate:'2001-01-01'})).data;
  const manager = pageAt('countdowns', s), home = pageAt('index', s);
  await manager.onShow();
  manager.onHidePast({detail:{value:true}});
  for (const id of records.slice(0,-1)) manager.onToggle({...event({id}),detail:{value:false}});
  await home.onShow();
  assert.deepEqual(home.data.countdownItems.map(row=>row._id),[records.at(-1)]);
  assert.equal(home.data.countdownCursor,null);
  assert.equal((await s.client.call('countdown.get',{id:past._id})).ok,true);
  const reopened = pageAt('countdowns',s);
  await reopened.onShow();
  assert.equal(reopened.data.items[0].visible,false);
  s.fail(true);
  reopened.onHidePast({detail:{value:false}});
  assert.match(reopened.data.error,/未保存/);
  assert.equal(reopened.data.hidePast,true);
  s.fail(false);
  reopened.onHidePast({detail:{value:false}});
  reopened.onToggle({...event({id:records[0]}),detail:{value:true}});
  await home.onShow();
  await home.onCountdownMore();
  assert.deepEqual(home.data.countdownItems.map(row=>row._id),[records[0],records.at(-1),past._id]);
  s.session.selectUser('demo-b');
  await home.onShow();
  assert.equal(home.data.countdownItems.length,20);
  assert.equal(home.data.countdownItems[0]._id,records[0]);
});

test('adding a nearer event while viewing a later card brings the nearest event to the front',async()=>{
  const s=await setup(),home=pageAt('index',s);
  for(const day of ['08','12'])await s.client.call('countdown.create',{title:day,targetDate:'2099-06-'+day,requestId:day});
  await home.onShow();
  home.onCountdownChange({detail:{current:1}});
  await s.client.call('countdown.create',{title:'最近',targetDate:'2099-06-05',requestId:'nearest'});
  await home.onShow();
  assert.equal(home.data.countdownItems[home.data.countdownIndex].title,'最近');
});

test('home paints the daily timeline while the period request is still pending',async()=>{
  const s=await setup(),home=pageAt('index',s);
  await s.client.call('moment.create',{text:'先看到这条日常',requestId:'fast-record'});
  const original=s.client.read.bind(s.client);
  let release;
  const slow=new Promise(resolve=>{release=resolve;});
  let entered;
  const started=new Promise(resolve=>{entered=resolve;});
  s.client.read=async(action,...args)=>{
    if(action==='period.get'){entered();await slow;}
    return original(action,...args);
  };
  const load=home.onShow();
  try{
    await started;
    await new Promise(resolve=>setImmediate(resolve));
    assert(home.data.items.some(item=>item.text==='先看到这条日常'));
  }finally{release();await load;}
});
