const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createReadClient}=require('../miniprogram/services/read-cache.js');
const {createMemoryStore}=require('../miniprogram/data/local-store.js');
const {createActions}=require('../miniprogram/domain/actions.js');
const {loadOverview,refresh,hide}=require('../miniprogram/services/page-state.js');
const {makeClock,makeIds}=require('./helpers.cjs');
const settle=async()=>{for(let i=0;i<35;i++)await Promise.resolve();};
function pageAt(name,s) {
  const file=path.resolve('miniprogram/pages',name,'index.js');let definition;
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{Page:value=>definition=value,wx:s.wx,getApp:()=>s.app,require:name=>require(path.resolve(path.dirname(file),name))});
  return {...definition,getPlatform:()=>s.wx,data:structuredClone(definition.data),setData(patch){Object.assign(this.data,patch);}};
}
async function fixture() {
  const context={userId:'a'},store=createMemoryStore(),actions=createActions(store,context,{clock:makeClock(Date.now()),ids:makeIds()});
  await actions.call('profile.get');await actions.call('space.create');
  const calls=[],toasts=[],stops=[],session={currentUserId:()=>context.userId};
  const client=createReadClient({async call(action,data){calls.push(action);try{return {ok:true,data:await actions.call(action,data)};}catch(error){return {ok:false,error:{code:error.code,message:error.message}};}}},{session,ttl:Infinity});
  const wx={getStorageSync(){},setStorageSync(){},showToast:value=>toasts.push(value),stopPullDownRefresh:()=>stops.push(true)};
  const app={globalData:{client,session,dataMode:'local',photos:{discard:async()=>{}}}};
  return {actions,calls,client,context,session,wx,app,toasts,stops};
}
test('every registered route enables pull refresh and exposes a handler, including routed editors',async()=>{
  const s=await fixture(),config=require('../miniprogram/app.json');
  for(const route of config.pages) {
    const options=JSON.parse(fs.readFileSync(path.resolve('miniprogram',route+'.json'),'utf8'));
    assert.equal(options.enablePullDownRefresh ?? config.window.enablePullDownRefresh,true,route);
    const page=pageAt(route.split('/')[1],s);assert.equal(typeof page.onPullDownRefresh,'function',route);
  }
});
test('pull bypasses a warm cache and reports completion only after the updated list is displayed',async()=>{
  const s=await fixture(),page=pageAt('wishes',s);await page.onShow();assert.equal(page.data.items.length,0);
  await s.actions.call('wish.create',{title:'新心愿',kind:'mine',visibility:'shared',requestId:'new'});
  await page.onShow();assert.equal(page.data.items.length,0);const before=s.calls.length;
  assert.equal(await page.onPullDownRefresh(),true);assert.ok(s.calls.length>before);
  assert.equal(page.data.items[0].title,'新心愿');assert.equal(s.toasts.at(-1).title,'已刷新');assert.equal(s.toasts.at(-1).icon,'success');
  assert.equal(page.data.pullRefreshing,false);assert.equal(s.stops.length,1);page.onHide();
});
test('refresh failure retains old content, stops the indicator, and never reports success',async()=>{
  const s=await fixture(),page=pageAt('wishes',s);await page.onShow();
  const call=s.client.call;s.client.call=(action,data)=>action==='wish.list'?Promise.resolve({ok:false,error:{code:'OFFLINE',message:'网络不可用'}}):call(action,data);
  assert.equal(await page.onPullDownRefresh(),false);assert.equal(page.data.refreshError,'网络不可用');assert.equal(page.data.pullRefreshing,false);
  assert.equal(s.toasts.at(-1).icon,'none');assert.equal(s.toasts.some(value=>value.title==='已刷新'),false);assert.equal(s.stops.length,1);page.onHide();
});
test('repeated pulls share one request and wait for all visible children before reporting success',async()=>{
  const s=await fixture();let reads=0,releaseList,releaseChild;
  const child={data:{},onRefresh:()=>new Promise(resolve=>releaseChild=resolve)};
  const page={_visible:true,data:{},getApplication:()=>s.app,getPlatform:()=>s.wx,getRefreshChildren:()=>[child],setData(value){Object.assign(this.data,value);},onShow(){reads++;return new Promise(resolve=>releaseList=resolve);}};
  const first=refresh(page),second=refresh(page);await settle();assert.equal(reads,1);assert.equal(page.data.pullRefreshing,true);
  releaseList(true);await settle();assert.equal(s.toasts.length,0);assert.equal(page.data.pullRefreshing,true);
  releaseChild(true);assert.equal(await first,true);assert.equal(await second,true);assert.equal(s.toasts.length,1);assert.equal(s.stops.length,1);
});
test('a failed child prevents a false success message even when the page overview refreshed',async()=>{
  const s=await fixture(),page={_visible:true,data:{},getApplication:()=>s.app,getPlatform:()=>s.wx,setData(value){Object.assign(this.data,value);},onShow:async()=>true,getRefreshChildren:()=>[{data:{},onRefresh:async()=>false}]};
  assert.equal(await refresh(page),false);assert.match(page.data.refreshError,/部分内容/);assert.equal(s.toasts.at(-1).icon,'none');assert.equal(page.data.pullRefreshing,false);
});
test('pull never interrupts saving, photo selection, or an existing weather read',async()=>{
  const s=await fixture();let reads=0;
  const page={_visible:true,data:{busy:true},getPlatform:()=>s.wx,setData(value){Object.assign(this.data,value);},onShow(){reads++;}};
  assert.equal(await refresh(page),false);assert.equal(page.data.busy,true);
  page.data.busy=false;page._picking=true;assert.equal(await refresh(page),false);
  page._picking=false;page.getRefreshChildren=()=>[{data:{weatherLoading:true}}];assert.equal(await refresh(page),false);
  assert.equal(reads,0);assert.equal(s.toasts.at(-1).title,'正在读取，请稍候');assert.equal(s.stops.length,3);
});
test('an old hidden refresh cannot reset or finish a newer refresh on the same page',async()=>{
  const s=await fixture(),releases=[];
  const page={_visible:true,_epoch:1,data:{},getApplication:()=>s.app,getPlatform:()=>s.wx,setData(value){Object.assign(this.data,value);},onShow(){this._visible=true;this._epoch++;return new Promise(resolve=>releases.push(resolve));}};
  const first=refresh(page);await settle();hide(page);page._visible=true;
  const second=refresh(page);await settle();releases[0](true);assert.equal(await first,false);assert.equal(page.data.pullRefreshing,true);assert.equal(s.toasts.length,0);
  releases[1](true);assert.equal(await second,true);assert.equal(page.data.pullRefreshing,false);assert.equal(s.toasts.length,1);assert.equal(s.stops.length,1);
});
test('synchronous errors clear the refresh lock so the user can retry',async()=>{
  const s=await fixture(),page={_visible:true,data:{},getApplication:()=>s.app,getPlatform:()=>s.wx,setData(value){Object.assign(this.data,value);},onShow(){throw Error('读取失败');}};
  assert.equal(await refresh(page),false);assert.equal(page._pullRefreshTask,null);assert.equal(page.data.pullRefreshing,false);
  page.onShow=async()=>true;assert.equal(await refresh(page),true);assert.equal(s.toasts.at(-1).title,'已刷新');
});
test('refreshing an editor retains unsaved text while updating account data',async()=>{
  const s=await fixture();for(const name of ['wish-edit','moment-edit','memory-edit','countdown-edit','profile-edit','partner-alias']) {
    const page=pageAt(name,s);if(page.onLoad)page.onLoad({});await page.onShow();
    const field=name==='profile-edit'?'nicknameInput':name==='partner-alias'?'alias':'title';page.setData({[field]:'未保存的输入'});
    await s.actions.call('profile.update',{nickname:'更新后的昵称'});
    assert.equal(await page.onPullDownRefresh(),true,name);assert.equal(page.data[field],'未保存的输入',name);assert.equal(page.data.profile.nickname,'更新后的昵称');page.onHide();
  }
});
test('home pull includes the actual checkin panel, bypassing its unchanged cached list',async()=>{
  const s=await fixture(),page=pageAt('index',s);await page.onShow();page.setData({homeSection:'checkins'});
  global.Behavior=value=>value;let definition;const file=path.resolve('miniprogram/components/checkin-panel/index.js');
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{Component:value=>definition=value,getApp:()=>s.app,wx:s.wx,require:name=>require(path.resolve(path.dirname(file),name))});
  const panel={...definition.methods,properties:{userId:'a',date:page.data.timelineDate,partner:null},data:structuredClone(definition.data),setData(value){Object.assign(this.data,value);}};
  definition.lifetimes.attached.call(panel);await settle();assert.equal(panel.data.items.length,0);
  await s.actions.call('checkin.create',{title:'喝水',requestId:'water'});
  let weatherRefreshes=0;const weather={data:{},async onRefresh(){weatherRefreshes++;return true;}};
  page.selectComponent=selector=>selector==='#checkin-panel'?panel:selector==='#weather-card'?weather:null;
  assert.equal(await page.onPullDownRefresh(),true);assert.equal(panel.data.items[0].title,'喝水');assert.equal(weatherRefreshes,1);
  assert.equal(s.calls.filter(action=>action==='checkin.list').length,2);assert.equal(s.toasts.at(-1).title,'已刷新');page.onHide();definition.lifetimes.detached.call(panel);
});
