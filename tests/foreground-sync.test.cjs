const test = require('node:test');
const assert = require('node:assert/strict');
const {createCloudPoll} = require('../miniprogram/services/cloud-poll');
const {createReadClient} = require('../miniprogram/services/read-cache');
const settle = () => new Promise(resolve => setImmediate(resolve));

test('one foreground request survives remount, ignores signout and background responses',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const pending=[], events=[];
  const poll=createCloudPoll(()=>new Promise(resolve=>pending.push(resolve)));
  const watch=()=>poll.subscribe('updates.read',data=>events.push(data),assert.fail);
  const first=watch();
  first.close(); watch();
  assert.equal(pending.length,1);
  pending[0]({ok:true,data:{_updates:{memory:1}}});
  await settle();
  assert.equal(events.length,1);
  poll.pause();
  t.mock.timers.tick(60000);
  assert.equal(pending.length,1);
  poll.resume();
  assert.equal(pending.length,2);
  poll.network(false);
  pending[1]({ok:true,data:null}); await settle();
  assert.equal(events.length,1);
  poll.network(true);
  assert.equal(pending.length,3);
  poll.reset();
  pending[2]({ok:true,data:null}); await settle();
  assert.equal(events.length,1);
});

test('foreground checks stop after 30 seconds, then resume on writes or manual refresh',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const times=[];
  const poll=createCloudPoll(async ({action})=>{
    times.push([action,Date.now()]);
    return {ok:true,data:{_updates:{moment:2}}};
  });
  for(const action of ['updates.read','interactions.latest'])poll.subscribe(action,()=>{},assert.fail);
  async function advance(n){await settle();for(let i=0;i<n;i++){t.mock.timers.tick(1000);await settle();}}
  await advance(60);
  assert.equal(times.length,5);
  times.length=0;
  await advance(3600);
  assert.equal(times.length,0);
  poll.activity('interaction.send');poll.activity('moment.create');
  await advance(5);
  assert.equal(times.length,2);
  await advance(10);
  assert.equal(times.length,4);
  await advance(60);
  assert.equal(times.length,5);
  poll.refresh();await settle();
  assert.equal(times.length,7);
  poll.reset();
});

test('default daily feed joins calendar requests but separates member filters and forced refreshes',async()=>{
  let calls=0;
  const client=createReadClient({call:async()=>({ok:true,data:{items:[],count:++calls}})},{session:{currentUserId:()=> 'A'}});
  const date='2026-12-14';
  await Promise.all([client.read('moment.list',{date}),client.read('moment.list',{date,owner:'all'})]);
  await client.read('moment.list',{owner:'all',date});
  assert.equal(calls,1);
  await client.read('moment.list',{date,owner:'mine'});
  await client.read('moment.list',{date,owner:'partner'});
  await client.read('moment.list',{date},{force:true});
  assert.equal(calls,4);
});

test('quick switches do not restart checks, a remote change shortens the next interval',async t=>{
  t.mock.timers.enable({apis:['setTimeout','Date']});
  let calls=0, version=1;
  const poll=createCloudPoll(async()=>{ calls++; return {ok:true,data:{_updates:{memory:version}}}; });
  const watch=()=>poll.subscribe('updates.read',()=>{},assert.fail);
  let handle=watch();await settle();
  for(let i=0;i<4;i++){
    t.mock.timers.tick(1000);
    handle.close();handle=watch();await settle();
  }
  assert.equal(calls,1);
  version++;
  t.mock.timers.tick(2000);await settle();
  assert.equal(calls,2);
  t.mock.timers.tick(15000);await settle();
  assert.equal(calls,3);
  handle.close();
  t.mock.timers.tick(60000);await settle();
  assert.equal(calls,3);
});
