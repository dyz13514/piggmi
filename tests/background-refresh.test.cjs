const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {createRuntime}=require('../miniprogram/services/client');
const {renewMedia}=require('../miniprogram/services/media-refresh');
function pageAt(name,s){const file=path.resolve('miniprogram/pages',name,'index.js');let value;vm.runInNewContext(fs.readFileSync(file,'utf8'),{Page:p=>value=p,wx:s.wx,getApp:()=>s.app,require:n=>require(path.resolve(path.dirname(file),n))});return {...value,data:JSON.parse(JSON.stringify(value.data)),updates:[],setData(patch){this.updates.push(JSON.parse(JSON.stringify(patch)));Object.assign(this.data,patch);}};}
async function setup(){let time=1000;const storage=new Map(),routes=[];const wx={getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,JSON.parse(JSON.stringify(v))),navigateTo:data=>routes.push(data.url),switchTab:data=>routes.push(data.url),redirectTo:data=>routes.push(data.url),showToast(){},stopPullDownRefresh(){}};
 const app={globalData:{...createRuntime(wx,{dataMode:'local',localTestTools:true,cacheNow:()=>time}),dataMode:'local'}},{client,session}=app.globalData;
 await client.call('profile.get');await client.call('space.create');const invite=(await client.call('invite.create')).data;session.selectUser('demo-b');await client.call('profile.get');await client.call('invite.accept',{token:invite.token});session.selectUser('demo-a');
 await client.call('moment.create',{requestId:'m',text:'原日常'});await client.call('wish.create',{requestId:'w',title:'共同',kind:'mine',visibility:'shared'});
 return {app,wx,client,session,routes,advance:ms=>time+=ms};}
const tap=dataset=>({currentTarget:{dataset}});
test('warm root tab traversal sends no business reads, retains content, expansion and carousel index',async()=>{
 const s=await setup();for(let i=0;i<2;i++)await s.client.call('countdown.create',{title:'日子'+i,targetDate:'2026-12-01',requestId:'c'+i});const pages=['index','wishes','memories'].map(name=>pageAt(name,s));for(const page of pages){await page.onShow();page.onHide();}
 pages[0].setData({countdownIndex:1});pages[1].onOpen(tap({id:pages[1].data.items[0]._id}));const expanded=pages[1].data.expandedId;
 const before=s.client.stats.reads;for(const page of pages){page.updates=[];await page.onShow();assert.ok(!page.updates.some(value=>value.loading===true));assert.ok(!page.updates.some(value=>Array.isArray(value.items)&&value.items.length===0 && page!==pages[2]));page.onHide();}
 assert.equal(s.client.stats.reads,before);assert.equal(pages[1].data.expandedId,expanded);assert.equal(pages[0].data.countdownIndex,1);
});
test('expired load and failures preserve content; forced pull retries and reads fresh results',async()=>{
 const s=await setup(),page=pageAt('index',s);await page.onShow();const original=page.data.items[0]._id;s.advance(30001);let finish;const call=s.client.call;
 s.client.call=(action,data)=>action==='moment.list'?new Promise(done=>finish=done):call(action,data);
 const pending=page.onShow();assert.equal(page.data.loading,false);assert.equal(page.data.items[0]._id,original);assert.equal(page.data.refreshing,true);
 // Wait for the overview metadata to resolve, then release just the content read.
 while(!finish)await Promise.resolve();finish({ok:false,error:{code:'CLOUD_CONNECTION_FAILED',message:'网络暂不可用'}});await pending;
 assert.equal(page.data.items[0]._id,original);assert.equal(page.data.error,'');assert.equal(page.data.refreshError,'网络暂不可用');
 s.client.call=call;const before=s.client.stats.reads;await page.onPullDownRefresh();assert.ok(s.client.stats.reads>before);assert.equal(page.data.refreshError,'');
});
test('creating/deleting own daily updates warm lists locally and refetches calendar summaries only',async()=>{
 const s=await setup(),home=pageAt('index',s),wish=pageAt('wishes',s),calendar=pageAt('memories',s);await home.onShow();await wish.onShow();await calendar.onShow();
 const before=s.client.stats.reads;const created=(await s.client.call('moment.create',{requestId:'new',mood:'happy'})).data;await home.onShow();assert.ok(home.data.items.some(value=>value._id===created._id));await calendar.onShow();assert.ok(calendar.data.dayItems.some(value=>value._id===created._id));assert.equal(s.client.stats.reads-before,1);
 const count=s.client.stats.reads;await wish.onShow();assert.equal(s.client.stats.reads,count);await s.client.call('moment.delete',{id:created._id});await home.onShow();assert.ok(!home.data.items.some(value=>value._id===created._id));
});
test('changing account clears old private data synchronously before new reads resolve',async()=>{
 const s=await setup();await s.client.call('wish.create',{requestId:'secret',title:'A 的惊喜',kind:'mine',visibility:'private'});const page=pageAt('wishes',s);await page.onShow();await page.onFilter(tap({visibility:'private'}));assert.equal(page.data.items[0].title,'A 的惊喜');
 s.session.selectUser('demo-b');let finish;const call=s.client.call;s.client.call=(action,data)=>action==='profile.get'?new Promise(done=>finish=done):call(action,data);
 const pending=page.onShow();assert.equal(page.data.items.length,0);assert.equal(page.data.profile,null);finish(await call('profile.get'));await pending;assert.equal(page.data.items.length,0);assert.equal(page.data.profile._id,'demo-b');
});
test('returning foreground refreshes metadata, clears former space content before displaying unbound view',async()=>{
 const s=await setup(),page=pageAt('index',s);await page.onShow();const call=s.client.call;let detached=false;s.client.call=(action,data)=>detached&&action==='profile.get'?Promise.resolve({ok:true,data:{_id:'demo-a',nickname:'A',spaceId:null}}):detached&&action==='space.get'?Promise.resolve({ok:true,data:null}):call(action,data);
 detached=true;s.app.globalData.needsScopeCheck=true;await page.onShow();assert.equal(page.data.space,null);assert.equal(page.data.items.length,0);assert.equal(s.app.globalData.needsScopeCheck,false);
});
test('calendar does not read gallery until selected and reuses month summary when changing day',async()=>{
 const s=await setup(),page=pageAt('memories',s),actions=[],call=s.client.call;s.client.call=(action,data)=>{actions.push(action);return call(action,data);};await page.onShow();assert.ok(!actions.includes('memory.list'));
 actions.length=0;const day=page.data.selectedDate.slice(0,8)+(page.data.selectedDate.endsWith('01')?'02':'01');await page.onDay(tap({date:day}));assert.deepEqual(actions,['moment.list']);
 await page.onView(tap({view:'gallery'}));assert.equal(actions.filter(value=>value==='memory.list').length,1);await page.onView(tap({view:'calendar'}));
});
test('signed photo URL refresh is bounded and ignores old page responses',async()=>{
 let calls=0,failed=0,applied=0,resolve;const state={session:{currentUserId:()=> 'a'},client:{call:async()=>{calls++;return {ok:true,data:{photos:[]}};},invalidate(){}}};const page={_visible:true,_epoch:1,getApplication:()=>({globalData:state})};
 await renewMedia(page,'moment','id','expired',()=>applied++,()=>failed++);await renewMedia(page,'moment','id','expired',()=>applied++,()=>failed++);assert.equal(calls,1);assert.equal(applied,1);assert.equal(failed,1);
 state.client.call=()=>new Promise(done=>resolve=done);const pending=renewMedia(page,'moment','id','another',()=>applied++,()=>failed++);page._epoch++;resolve({ok:true,data:{photos:[]}});await pending;assert.equal(applied,1);
});
test('unchanged first interaction snapshot adds no read; changed snapshot forces fetch despite cache',async()=>{
 const s=await setup();let onChange;const {readingClient}=require('../miniprogram/services/read-cache');const {subscribe}=require('../miniprogram/services/cloud-interactions');const page={_visible:true,data:{space:{_id:'s'},received:[]},setData(data){Object.assign(this.data,data);}};
 const state={...s.app.globalData,client:readingClient(s.client),watchInteractions(change){onChange=change;return {close(){}};}};
 await s.client.read('interaction.list');const before=s.client.stats.reads;subscribe(page,state);onChange({docs:[]});await new Promise(done=>setTimeout(done,180));assert.equal(s.client.stats.reads,before);
 onChange({docs:[{_id:'new',createdAt:1,readAt:null}]});await new Promise(done=>setTimeout(done,180));assert.equal(s.client.stats.reads,before+1);page._interactionStop();
});

test('typed invitation is reachable and confirms for unbound recipient; joined link can return to shared space',async()=>{
 const s=await setup();
 // Create a separate receiver identity in a fresh local runtime without binding it.
 const receiverStorage=new Map(),wx={...s.wx,getStorageSync:k=>receiverStorage.get(k),setStorageSync:(k,v)=>receiverStorage.set(k,v)};
 // Use an unbound B in the same domain store by starting the sender flow from a clean fixture.
 const fresh={globalData:{...createRuntime(wx,{dataMode:'local',localTestTools:true}),dataMode:'local'}},client=fresh.globalData.client,session=fresh.globalData.session;
 await client.call('profile.get');await client.call('space.create');const token=(await client.call('invite.create')).data.token;
 session.selectUser('demo-b');const context={app:fresh,wx},home=pageAt('index',context);await home.onShow();home.onJoinSpace();assert.equal(s.routes.at(-1),'/pages/join/index');
 const join=pageAt('join',context);await join.onShow();join.onTokenInput({detail:{value:token}});await join.onPreviewInvite();assert.equal(join.data.preview.status,'ready');assert.equal(join.data.space,null);
 await join.onConfirmJoin();assert.equal((await client.call('space.get')).data.memberIds.length,2);
 const again=pageAt('join',context);again.onLoad({token});await again.onShow();assert.equal(again.data.preview.status,'joined');again.onEnterSpace();assert.equal(s.routes.at(-1),'/pages/index/index');
});
test('featured countdown outside first page does not fetch an unseen second page on warm return',async()=>{
 const s=await setup();let last;for(let i=1;i<=25;i++)last=(await s.client.call('countdown.create',{title:'日子'+i,targetDate:`2026-11-${String(i).padStart(2,'0')}`,requestId:'many-'+i})).data;
 await s.client.call('countdown.feature',{id:last._id,featured:true});const home=pageAt('index',s);await home.onShow();assert.equal(home.data.countdownItems.length,21);home.setData({countdownIndex:4});home.onHide();const count=s.client.stats.reads;await home.onShow();assert.equal(home.data.countdownItems.length,21);assert.equal(home.data.countdownIndex,4);assert.equal(s.client.stats.reads,count);
});
