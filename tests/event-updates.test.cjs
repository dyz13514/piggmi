const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, pair, ok } = require('./cloud-fixture.cjs');
const { createReadClient } = require('../miniprogram/services/read-cache.js');
const { createUpdateHub } = require('../miniprogram/services/update-hub.js');
const { createCloudRuntime } = require('../miniprogram/services/cloud-runtime.js');
const { createWeatherWidget, TTL } = require('../miniprogram/services/weather-widget.js');
const { attachUpdates, detachUpdates, flushUpdates } = require('../miniprogram/services/page-updates.js');
const settle = async () => { for(let i=0;i<30;i++)await Promise.resolve(); };

async function versions(s, call) { return (await ok(call,'profile.get'))._updates || {}; }
test('shared changes notify both accounts; private wish changes and aliases notify only their owner', async () => {
  const s=setup();await pair(s);
  const beforeA=await versions(s,s.A),beforeB=await versions(s,s.B);
  const wish=await ok(s.A,'wish.create',{title:'私密',kind:'mine',visibility:'private',requestId:'private'});
  assert.equal((await versions(s,s.A)).wish,(beforeA.wish || 0)+1);
  assert.deepEqual(await versions(s,s.B),beforeB);
  await ok(s.A,'profile.alias',{alias:'亲爱的'});
  assert.deepEqual(await versions(s,s.B),beforeB);
  await ok(s.A,'wish.update',{id:wish._id,visibility:'shared',confirmPublic:true});
  assert.equal((await versions(s,s.B)).wish,1);
  await ok(s.A,'wish.update',{id:wish._id,visibility:'private'});
  assert.equal((await versions(s,s.B)).wish,2);
  assert.equal((await ok(s.B,'wish.list')).items.length,0);
});
test('idle reads, replayed writes and interactions never emit content changes; unbinding notifies the former partner', async () => {
  const s=setup();await pair(s);
  const date=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const habit=(await ok(s.A,'checkin.create',{title:'散步',requestId:'walk'})).items[0]._id;
  await ok(s.A,'checkin.set',{habitId:habit,date,completed:true});
  const before=JSON.stringify([...s.db.records]);
  await ok(s.A,'checkin.set',{habitId:habit,date,completed:true});
  await ok(s.A,'checkin.create',{title:'散步',requestId:'walk'});
  for(const action of ['profile.get','space.get','weather.pair','wish.list','memory.list','moment.list','checkin.list'])await ok(s.A,action);
  assert.equal(JSON.stringify([...s.db.records]),before);
  const a=await versions(s,s.A),b=await versions(s,s.B);
  await ok(s.A,'interaction.send',{kind:'hug',requestId:'hug'});
  assert.deepEqual(await versions(s,s.A),a);assert.deepEqual(await versions(s,s.B),b);
  await ok(s.A,'space.unbind');
  assert.equal((await versions(s,s.B)).space,b.space+1);
  assert.equal((await ok(s.B,'space.get')).memberIds.length,1);
});
test('concurrent partner changes preserve both monotonically increasing counters',async()=>{
  const s=setup();await pair(s);const beforeA=await versions(s,s.A),beforeB=await versions(s,s.B);
  await Promise.all([ok(s.A,'moment.create',{text:'甲',requestId:'a'}),ok(s.B,'moment.create',{text:'乙',requestId:'b'})]);
  assert.equal((await versions(s,s.A)).moment,(beforeA.moment || 0)+2);
  assert.equal((await versions(s,s.B)).moment,(beforeB.moment || 0)+2);
});
function hubFixture() {
  let time=1000;const calls=[],connections=[],session={currentUserId:()=> 'a'};
  const client=createReadClient({async call(action){calls.push(action);return {ok:true,data:{items:[]}};}},{session,now:()=>time});
  let missing=0;
  const hub=createUpdateHub({client,connect(change,error){const handle={change,error,closed:0,close(){this.closed++;}};connections.push(handle);return handle;},onMissing(){missing++;hub.reset();}});
  const snapshot=value=>connections.at(-1).change({docs:[{_id:'a',_updates:value}]});
  return {client,calls,hub,connections,snapshot,advance:value=>{time+=value;},missing:()=>missing};
}
test('one shared watch keeps session caches warm without idle reads and refreshes only changed topics',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const s=hubFixture(),events=[];s.hub.observe({wish:1});
  const a=s.hub.subscribe(e=>events.push(e)),b=s.hub.subscribe(()=>{});
  assert.equal(s.connections.length,1);s.snapshot({wish:1});
  await s.client.read('wish.list');await s.client.read('moment.list');
  s.advance(600000);t.mock.timers.tick(600000);await settle();
  await s.client.read('wish.list');assert.deepEqual(s.calls,['wish.list','moment.list']);
  s.snapshot({wish:2});s.snapshot({wish:2});s.hub.observe({wish:1});
  assert.equal(events.filter(e=>e.topics.includes('wish')).length,1);
  await s.client.read('moment.list');await s.client.read('wish.list');
  assert.deepEqual(s.calls,['wish.list','moment.list','wish.list']);
  a();assert.equal(s.connections[0].closed,0);b();assert.equal(s.connections[0].closed,1);
});
test('disconnect falls back to expiring cache; offline/background stop retries and reconnect recovers missed changes',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const s=hubFixture(),events=[];s.hub.observe({wish:1});s.hub.subscribe(e=>events.push(e));s.snapshot({wish:1});
  await s.client.read('wish.list');s.connections[0].error(Error('temporary'));assert.equal(events.at(-1).connected,false);
  await s.client.read('wish.list');s.advance(31000);await s.client.read('wish.list');assert.equal(s.calls.length,3);
  s.hub.network(false);t.mock.timers.tick(600000);assert.equal(s.connections.length,1);
  s.hub.network(true);assert.equal(s.connections.length,2);s.snapshot({wish:3});assert.ok(events.some(e=>e.topics.includes('wish')));
  const old=s.connections.at(-1);s.hub.pause();old.change({docs:[{_updates:{wish:99}}]});
  t.mock.timers.tick(600000);assert.equal(s.connections.length,2);
  s.hub.resume();s.snapshot({wish:4});assert.equal(s.connections.length,3);s.hub.reset();
});
test('watch errors retry with a capped delay until recovery without polling business endpoints',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const s=hubFixture();s.hub.subscribe(()=>{});
  for(const delay of [1000,3000,10000,30000,60000,60000]) {
    s.connections.at(-1).error(Error('transient'));const count=s.connections.length;
    t.mock.timers.tick(delay-1);assert.equal(s.connections.length,count);
    t.mock.timers.tick(1);assert.equal(s.connections.length,count+1);
  }
  assert.deepEqual(s.calls,[]);s.snapshot({});s.hub.reset();
});
test('deleted user logs out once and old snapshots cannot notify a new session',()=>{
  const s=hubFixture(),events=[];s.hub.subscribe(e=>events.push(e));const old=s.connections[0];
  old.change({docs:[]});assert.equal(s.missing(),1);assert.equal(events.at(-1).accountRemoved,true);
  old.change({docs:[{_updates:{wish:5}}]});old.change({docs:[]});assert.equal(s.missing(),1);
  s.hub.subscribe(e=>events.push(e));s.snapshot({wish:1});assert.equal(events.filter(e=>e.topics.includes('wish')).length,0);s.hub.reset();
});
test('runtime watches only the authenticated user, updates cache from pushed counters, and closes on logout',async()=>{
  const s=setup();await pair(s);let options,filter,table,closes=0;const storage=new Map(),calls=[];
  const platform={getStorageSync:key=>storage.get(key),setStorageSync:(key,value)=>storage.set(key,value),cloud:{init(){},async callFunction({data}){calls.push(data.action);return {result:await s.A(data)};},database(){return {collection(name){table=name;return {where(value){filter=value;return {watch(value){options=value;return {close(){closes++;}};}};}};}};}}};
  const runtime=createCloudRuntime(platform,{env:'test-env'});runtime.agreeToTerms();await runtime.login();await runtime.client.read('profile.get');
  runtime.subscribeUpdates(()=>{});const userId=runtime.session.currentUserId();
  assert.equal(table,'piggymi_users');assert.deepEqual(filter,{_id:userId,_openid:'A'});
  options.onChange({docs:[s.db.records.get('piggymi_users/'+userId)]});
  assert.equal((await runtime.client.read('wish.list')).data.items.length,0);
  await ok(s.B,'wish.create',{title:'晚饭',kind:'mine',visibility:'shared',requestId:'dinner'});
  options.onChange({docs:[s.db.records.get('piggymi_users/'+userId)]});
  assert.equal((await runtime.client.read('wish.list')).data.items[0].title,'晚饭');
  runtime.logout();assert.equal(closes,1);const count=calls.length;
  options.onChange({docs:[{_updates:{wish:100}}]});await runtime.client.read('wish.list');assert.equal(calls.length,count);
});
test('page notifications coalesce while busy, preserve drafts, ignore unrelated topics and detach when hidden',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});let listener,stops=0,refreshes=0;
  const page={_visible:true,updateTopics:['wish'],data:{title:'未保存的草稿',busy:true},setData(patch){Object.assign(this.data,patch);}};
  const state={session:{currentUserId:()=> 'a'},subscribeUpdates(fn){listener=fn;return ()=>stops++;}};
  attachUpdates(page,state,async()=>{refreshes++;});listener({topics:['moment']});t.mock.timers.tick(100);assert.equal(refreshes,0);
  listener({topics:['wish']});listener({topics:['wish']});t.mock.timers.tick(100);assert.equal(refreshes,0);
  page.data.busy=false;flushUpdates(page);t.mock.timers.tick(100);await settle();assert.equal(refreshes,1);assert.equal(page.data.title,'未保存的草稿');
  page._visible=false;detachUpdates(page);listener({topics:['wish']});t.mock.timers.tick(100);assert.equal(refreshes,1);assert.equal(stops,1);
});
test('weather does not poll pair status while idle; partner sharing changes refresh it and own weather still refreshes normally',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});let listener,time=Date.now(),shared=true,stops=0;const calls=[],storage=new Map(),view={};
  const weather=()=>({temperature:28,weatherCode:1,isDay:true,observedAt:time,fetchedAt:time});
  const client=createReadClient({async call(action){calls.push(action);return {ok:true,data:action==='weather.pair' ? {sharing:false,canShare:true,defaultSharing:false,version:null,partnerId:'b',partner:{status:shared?'ready':'off',weather:shared?{...weather(),location:'杭州'}:null}} : weather()};}},{session:{currentUserId:()=> 'a'},now:()=>time,ttl:Infinity});
  const widget=createWeatherWidget({client,userId:'a',partnerId:'b',now:()=>time,platform:{getStorageSync:key=>storage.get(key),setStorageSync:(key,value)=>storage.set(key,value)},subscribeUpdates(fn){listener=fn;return ()=>stops++;},onChange:patch=>Object.assign(view,patch)});
  await widget.show();await widget.useCity({name:'新加坡',latitude:1.3,longitude:103.8});assert.equal(view.partnerWeather.location,'杭州');
  time+=600000;t.mock.timers.tick(600000);await settle();assert.deepEqual(calls,['weather.pair','weather.current']);
  shared=false;client.invalidate(['weather']);listener({topics:['weather']});await settle();assert.equal(view.partnerWeather,null);assert.equal(view.partnerStatus,'off');assert.equal(calls.at(-1),'weather.pair');
  time+=TTL;t.mock.timers.tick(TTL);await settle();assert.equal(calls.filter(a=>a==='weather.current').length,2);
  widget.hide();const count=calls.length;t.mock.timers.tick(TTL);listener({topics:['weather']});await settle();assert.equal(calls.length,count);assert.equal(stops,1);
});
test('cached countdowns recompute day labels locally and checkin management state refreshes after midnight',async()=>{
  let time=Date.parse('2026-10-16T15:59:59Z');const calls=[];
  const client=createReadClient({async call(action){calls.push(action);return {ok:true,data:action==='checkin.list'?{items:[],editable:true,canManage:time<Date.parse('2026-10-16T16:00:00Z')}:{items:[{targetDate:'2026-10-17',days:1,label:'还有 1 天'}]}};}},{session:{currentUserId:()=> 'a'},now:()=>time,ttl:Infinity});
  await client.read('countdown.list');await client.read('checkin.list',{date:'2026-10-16'});time+=2000;
  assert.equal((await client.read('countdown.list')).data.items[0].label,'就是今天');
  assert.equal((await client.read('checkin.list',{date:'2026-10-16'})).data.canManage,false);
  assert.deepEqual(calls,['countdown.list','checkin.list','checkin.list']);
});
test('an update arriving during the initial page load is not lost and reuses unaffected cached reads',async t=>{
  const {loadOverview,hide,resultData}=require('../miniprogram/services/page-state.js');
  t.mock.timers.enable({apis:['setTimeout']});let revision=0,initial=true;const calls=[];
  const client=createReadClient({async call(action){calls.push(action);return {ok:true,data:action==='profile.get'?{_id:'a',spaceId:'s'}:action==='space.get'?{_id:'s',members:[],memberIds:['a']}: {items:[revision]}};}},{session:{currentUserId:()=> 'a'}});
  let change;const hub=createUpdateHub({client,connect(fn){change=fn;return {close(){}};}});hub.observe({wish:0});
  const state={client,session:{currentUserId:()=> 'a'},subscribeUpdates:fn=>hub.subscribe(fn)};
  const page={updateTopics:['wish'],data:{profile:null},getApplication:()=>({globalData:state}),getPlatform:()=>({}),setData(value){Object.assign(this.data,value);},async onOverviewLoaded(profile,space,ticket){
    this.setData({items:resultData(await ticket.state.client.call('wish.list')).items});
    if(initial){initial=false;revision=1;change({docs:[{_updates:{wish:1}}]});}
  }};
  await loadOverview(page);t.mock.timers.tick(100);await settle();
  assert.deepEqual(page.data.items,[1]);assert.deepEqual(calls,['profile.get','space.get','wish.list','wish.list']);hide(page);hub.reset();
});
test('a remote checkin refresh preserves the annotation draft and hidden or switched-account panels ignore it',async()=>{
  const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
  let definition,listener,stops=0,partnerDone=false,user='a';const calls=[];
  const session={currentUserId:()=>user};
  const client=createReadClient({async call(action){calls.push(action);return {ok:true,data:{editable:true,items:[{_id:'habit',partnerDone}]}};}},{session});
  const app={globalData:{client,session,subscribeUpdates(fn){listener=fn;return ()=>stops++;}}};
  const file=path.resolve('miniprogram/components/checkin-panel/index.js');
  global.Behavior=value=>value;
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{Component:value=>definition=value,getApp:()=>app,wx:{},require:name=>require(path.resolve(path.dirname(file),name))});
  const panel={...definition.methods,properties:{userId:'a',date:'2026-10-17',partner:{_id:'b'}},data:structuredClone(definition.data),setData(patch){Object.assign(this.data,patch);}};
  definition.lifetimes.attached.call(panel);await settle();assert.equal(panel.data.items[0].partnerDone,false);
  panel.setData({sheetOpen:true,markNote:'正在输入'});partnerDone=true;client.invalidate(['checkin']);listener({topics:['checkin']});await settle();
  assert.equal(panel.data.items[0].partnerDone,true);assert.equal(panel.data.markNote,'正在输入');
  const count=calls.length;user='other';listener({topics:['checkin']});await settle();assert.equal(calls.length,count);
  definition.pageLifetimes.hide.call(panel);listener({topics:['checkin']});await settle();assert.equal(stops,1);assert.equal(calls.length,count);definition.lifetimes.detached.call(panel);
});
test('account removal reaches a visible page even after the runtime has cleared its user identity',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});let user='a',listener,refreshes=0;
  const page={_visible:true,data:{},setData(value){Object.assign(this.data,value);}};
  attachUpdates(page,{session:{currentUserId:()=>user},subscribeUpdates(fn){listener=fn;return ()=>{};}},async()=>{refreshes++;});
  user=null;listener({accountRemoved:true,topics:['space']});t.mock.timers.tick(100);await settle();assert.equal(refreshes,1);detachUpdates(page);
});
test('returning from photo selection restores update subscriptions without losing either editor draft',async t=>{
  const {createEditPage}=require('../miniprogram/services/journal-pages.js');
  const {createWishEditPage}=require('../miniprogram/services/wish-editor.js');
  t.mock.timers.enable({apis:['setTimeout']});
  for(const factory of [createWishEditPage,(platform,app)=>createEditPage('moment',platform,app)]) {
    let listener,release,nickname='原来的名字';const session={currentUserId:()=> 'a'};
    const client=createReadClient({async call(action){return {ok:true,data:action==='profile.get'?{_id:'a',nickname,spaceId:'s'}:{_id:'s',memberIds:['a'],members:[]}};}},{session});
    const state={client,session,subscribeUpdates(fn){listener=fn;return ()=>{};},photos:{choose:()=>new Promise(resolve=>release=resolve),discard:async()=>{}}};
    const controller=factory({},()=>({globalData:state}));
    const page={...controller,data:structuredClone(controller.data),setData(value){Object.assign(this.data,value);}};
    page.onLoad({});await page.onShow();page.setData({title:'自己的草稿'});
    const picking=page.onAddPhotos();page.onHide();page.onShow();nickname='更新的名字';client.invalidate(['profile']);listener({topics:['profile']});
    t.mock.timers.tick(100);assert.equal(page.data.profile.nickname,'原来的名字');
    release([]);await picking;t.mock.timers.tick(100);await settle();
    assert.equal(page.data.profile.nickname,'更新的名字');assert.equal(page.data.title,'自己的草稿');page.onUnload();
  }
});
test('selecting a city during initial weather loading does not block subsequent partner updates',async()=>{
  let release,listener,first=true,shared=false;const view={},time=Date.now();
  const pairValue=()=>({sharing:false,canShare:true,defaultSharing:false,version:null,partnerId:'b',partner:{status:shared?'ready':'off',weather:shared?{temperature:20,weatherCode:1,isDay:true,observedAt:time,fetchedAt:time,location:'杭州'}:null}});
  const client={async call(action){if(action==='weather.pair'){if(first){first=false;return new Promise(resolve=>release=resolve);}return {ok:true,data:pairValue()};}return {ok:true,data:{temperature:28,weatherCode:1,isDay:true,observedAt:time,fetchedAt:time}};}};
  const widget=createWeatherWidget({client,userId:'a',partnerId:'b',platform:{getStorageSync(){},setStorageSync(){}},subscribeUpdates(fn){listener=fn;return ()=>{};},onChange:patch=>Object.assign(view,patch)});
  const showing=widget.show();await widget.useCity({name:'新加坡',latitude:1.3,longitude:103.8});shared=true;listener({topics:['weather']});await settle();
  assert.equal(view.partnerWeather.location,'杭州');release({ok:true,data:pairValue()});await showing;widget.hide();
});
