const test = require('node:test');
const assert = require('node:assert/strict');
const { createReadClient } = require('../miniprogram/services/read-cache.js');
const { loadOverview, hide } = require('../miniprogram/services/page-state.js');
function fixture() {
  let partner = null, reads = 0;
  const session = { currentUserId: () => 'a' };
  const transport = { async call(action) {
    if (action === 'profile.get') return { ok:true, data:{ _id:'a', spaceId:'own', pairSpaceId:partner } };
    if (action === 'space.get') {const ids=partner ? ['a','b'] : ['a'];return { ok:true, data:{ _id:'own', pairSpaceId:partner, memberIds:ids, members:ids.map(_id=>({_id,nickname:_id})) } };}
    reads++; return { ok:true, data:{ items:partner ? [{ _id:'b-content' }] : [] } };
  } };
  const client = createReadClient(transport, { session });
  const state = { client, session, dataMode:'cloud', relationshipPollMs:10 };
  const page = { data:{profile:null,space:null,members:[],items:[],busy:false}, getApplication:()=>({globalData:state}), setData(value){Object.assign(this.data,value);},
    async onOverviewLoaded(profile, space, ticket) { this.setData({items:(await ticket.state.client.call('moment.list')).data.items}); } };
  return { state, page, client, reads:()=>reads, partner(value){partner=value;} };
}
test('pairing and unpairing invalidate cached content even when the personal space ID stays the same', async () => {
  const s=fixture(); await s.client.read('profile.get'); await s.client.read('space.get');
  await s.client.read('moment.list'); assert.equal(s.reads(),1);
  s.partner('theirs'); await s.client.call('profile.get');
  assert.equal((await s.client.read('moment.list')).data.items.length,1);
  s.partner(null); await s.client.call('space.get');
  assert.equal((await s.client.read('moment.list')).data.items.length,0); assert.equal(s.reads(),3);
});
test('reopening with a scope check detects remote pairing and unbinding', async () => {
  const s=fixture(); await loadOverview(s.page); assert.equal(s.page.data.items.length,0);
  s.partner('theirs'); s.state.needsScopeCheck=true;
  await loadOverview(s.page);
  assert.equal(s.page.data.members.length,2); assert.equal(s.page.data.items[0]._id,'b-content');
  s.partner(null); s.state.needsScopeCheck=true;
  await loadOverview(s.page);
  assert.equal(s.page.data.members.length,1); assert.equal(s.page.data.items.length,0);
  hide(s.page);
});
test('an idle visible page does not query its relationship on a timer', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const s=fixture(); let calls=0; const call=s.client.call;
  s.client.call=(...args)=>{calls++;return call(...args);};
  await loadOverview(s.page); const loaded=calls;
  t.mock.timers.tick(10*60*1000); await Promise.resolve();
  assert.equal(calls,loaded);
  hide(s.page);
});

test('a new editor gets a warm overview synchronously and foreground refresh checks each scope document once', async () => {
  const s = fixture();
  await s.client.read('profile.get');
  await s.client.read('space.get');
  const before = s.client.stats.reads;
  const editor = { ...s.page, data: {}, onOverviewLoaded() { this.setData({ canEdit: true }); } };
  const open = loadOverview(editor);
  assert.equal(editor.data.canEdit, true);
  assert.equal(editor.data.loading, false);
  await open;
  assert.equal(s.client.stats.reads, before);
  s.state.needsScopeCheck = true;
  await loadOverview(editor, { force: true });
  assert.equal(s.client.stats.reads - before, 2);
  hide(editor);
});
