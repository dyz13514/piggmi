const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
// Components pull in motion-behavior.js, which is built with the Mini Program
// Behavior() factory that does not exist outside the runtime.
global.Behavior=definition=>definition;
const {setup,pair,ok}=require('./cloud-fixture.cjs');
const {createHandler}=require('../cloudfunctions/piggymiApi/handler');
const {createRuntime}=require('../miniprogram/services/client');
const {createWeatherWidget}=require('../miniprogram/services/weather-widget');
const reading=()=>({temperature:28.2,weatherCode:2,isDay:true,observedAt:Date.now(),fetchedAt:Date.now()});
function weatherAs(s,openid,service={call:async()=>reading()}){return createHandler({db:s.db,env:s.env,appId:s.appId,cloud:{getWXContext:()=>({APPID:s.appId,OPENID:openid,SOURCE:'wx_client'})},weather:service});}
async function share(s,call=s.A){return ok(call,'weather.sharing',{enabled:true});}
test('both accounts start private; only current paired member can read a trusted shared weather snapshot',async()=>{
 const s=setup();await ok(s.A,'profile.get');assert.equal((await ok(s.A,'weather.pair')).canShare,false);assert.equal((await s.A({action:'weather.sharing',data:{enabled:true}})).error.code,'SPACE_REQUIRED');await pair(s);
 assert.equal((await ok(s.B,'weather.pair')).sharing,false);assert.equal((await ok(s.A,'weather.pair')).partner.status,'off');
 const consent=await share(s),A=weatherAs(s,'A');await ok(A,'weather.current',{latitude:1.352083,longitude:103.819836,shareVersion:consent.version,locationLabel:'新加坡',temperature:999,userId:'C'});
 const b=await ok(s.B,'weather.pair');assert.equal(b.partner.status,'ready');assert.equal(b.partner.weather.temperature,28.2);assert.equal(b.partner.weather.location,'新加坡');assert.equal(b.version,null);
 assert.equal(JSON.stringify(b).includes('latitude'),false);assert.equal(JSON.stringify(b).includes('longitude'),false);
 await ok(s.C,'profile.get');assert.equal((await ok(s.C,'weather.pair',{userId:(await ok(s.A,'profile.get'))._id})).partner.weather,null);
 assert.equal((await ok(s.B,'space.get')).members.some(item=>item.weatherShare),false);assert.equal((await A({action:'weather.publish',data:{weather:reading()}})).error.code,'UNKNOWN_ACTION');
});
test('revoking and re-enabling sharing cannot resurrect a weather request with an old consent version',async()=>{
 const s=setup();await pair(s);const old=await share(s);let release;const A=weatherAs(s,'A',{call:()=>new Promise(resolve=>release=resolve)});
 const pending=A({action:'weather.current',data:{latitude:1,longitude:103,shareVersion:old.version}});
 await ok(s.A,'weather.sharing',{enabled:false});const fresh=await share(s);assert.notEqual(old.version,fresh.version);
 release(reading());assert.equal((await pending).ok,true);assert.equal((await ok(s.B,'weather.pair')).partner.status,'waiting');
 await ok(weatherAs(s,'A'),'weather.current',{latitude:1,longitude:103,shareVersion:fresh.version});assert.equal((await ok(s.B,'weather.pair')).partner.status,'ready');
 await ok(s.A,'weather.sharing',{enabled:false});assert.equal((await ok(s.B,'weather.pair')).partner.weather,null);assert.equal((await ok(s.A,'profile.get')).weatherShare,undefined);
});
test('unbinding and pairing with another person clears both prior weather consents and snapshots',async()=>{
 const s=setup();await pair(s);const a=await share(s),b=await share(s,s.B);await ok(weatherAs(s,'A'),'weather.current',{latitude:1,longitude:103,shareVersion:a.version});await ok(weatherAs(s,'B'),'weather.current',{latitude:31,longitude:121,shareVersion:b.version});
 await ok(s.A,'space.unbind');assert.equal((await ok(s.A,'weather.pair')).partner.weather,null);assert.equal((await ok(s.B,'weather.pair')).partner.weather,null);assert.equal((await ok(s.B,'profile.get')).weatherShare,undefined);
 await ok(s.C,'profile.get');await ok(s.C,'space.create');const invite=await ok(s.A,'invite.create');await ok(s.C,'invite.accept',{token:invite.token});
 const paired=await ok(s.C,'weather.pair');assert.equal(paired.partner.status,'off');assert.equal((await ok(s.A,'weather.pair')).sharing,false);
 await ok(weatherAs(s,'A'),'weather.current',{latitude:1,longitude:103,shareVersion:a.version});assert.equal((await ok(s.C,'weather.pair')).partner.weather,null);
});
test('deleting an account clears its partners sharing state; old weather expires without exposing stale temperatures',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-10-16T03:00:00Z')});const s=setup();await pair(s);const a=await share(s);await share(s,s.B);await ok(weatherAs(s,'A'),'weather.current',{latitude:1,longitude:103,shareVersion:a.version});
 t.mock.timers.tick(6*3600000);const expired=await ok(s.B,'weather.pair');assert.equal(expired.partner.status,'expired');assert.equal(expired.partner.weather,null);
 await ok(s.A,'profile.delete',{confirm:true});assert.equal((await ok(s.B,'profile.get')).weatherShare,undefined);assert.equal((await ok(s.B,'weather.pair')).canShare,false);
});
test('weather sharing ignores forged recipients and rejects malformed consent flags',async()=>{
 const s=setup();await pair(s);await ok(s.C,'profile.get');const outsider=(await ok(s.C,'profile.get'))._id;
 assert.equal((await s.A({action:'weather.sharing',data:{enabled:'true'}})).error.code,'INVALID_INPUT');
 const value=await ok(s.A,'weather.sharing',{enabled:true,partnerId:outsider});assert.notEqual(value.partnerId,outsider);assert.equal((await ok(s.C,'weather.pair')).partner.weather,null);
});
function localPage(file,s){let definition;const full=path.resolve(file);vm.runInNewContext(fs.readFileSync(full,'utf8'),{Date,wx:s.wx,getApp:()=>s.app,Page:value=>definition=value,require:name=>require(path.resolve(path.dirname(full),name))});return {...definition,data:structuredClone(definition.data),setData(patch){Object.assign(this.data,patch);}};}
async function local(){const saved=new Map(),vibrations=[],routes=[];const wx={getStorageSync:key=>saved.get(key),setStorageSync:(key,value)=>saved.set(key,structuredClone(value)),vibrateShort:options=>vibrations.push(options.type),navigateBack:()=>routes.push('back'),navigateTo:options=>routes.push(options.url)};const app={globalData:createRuntime(wx,{dataMode:'local',localTestTools:true})};await app.globalData.client.call('profile.get');await app.globalData.client.call('space.create');return {wx,app,saved,vibrations,routes};}
const tap=dataset=>({currentTarget:{dataset}}),input=value=>({detail:{value}});
test('wish and countdown drafts survive hide/show and a failed save, but clear on account change',async()=>{
 const s=await local();for(const type of ['wish','countdown']){
  const page=localPage(`miniprogram/pages/${type}-edit/index.js`,s);page.onLoad({});await page.onShow();page.onTitleInput(input('留住输入'));page.onNoteInput(input('一段没有提交的备注'));page.onHide();await page.onShow();assert.equal(page.data.title,'留住输入');assert.equal(page.data.note,'一段没有提交的备注');
  page.onTitleInput(input(''));await page.onSave();assert.ok(page.data.error);assert.equal(page.data.note,'一段没有提交的备注');
  s.app.globalData.session.selectUser('demo-outsider');await s.app.globalData.client.call('profile.get');await s.app.globalData.client.call('space.create');await page.onShow();assert.equal(page.data.note,'');assert.equal(page.data.title,'');s.app.globalData.session.selectUser('demo-a');
 }
});
test('wish choices only vibrate on changes; save failure, disabled choices, typing and haptics-off stay silent',async t=>{
 t.mock.timers.enable({apis:['Date'],now:1000000});const s=await local(),page=localPage('miniprogram/pages/wish-edit/index.js',s);page.onLoad({});await page.onShow();
 page.onTitleInput(input('想一起看海'));assert.equal(s.vibrations.length,0);page.onCategoryChange(tap({category:'place'}));assert.equal(s.vibrations.length,1);
 t.mock.timers.tick(300);page.onCategoryChange(tap({category:'place'}));assert.equal(s.vibrations.length,1);page.data.busy=true;page.onKindChange(tap({index:1}));assert.equal(s.vibrations.length,1);page.data.busy=false;
 page.onTitleInput(input(''));await page.onSave();assert.equal(s.vibrations.length,1);s.saved.set('piggymi.preferences.v1',{haptics:false});page.onCategoryChange(tap({category:'food'}));assert.equal(s.vibrations.length,1);
});
test('independent countdown save acknowledges only a successful write',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-10-16T03:00:00Z')});const s=await local(),page=localPage('miniprogram/pages/countdown-edit/index.js',s);page.onLoad({});await page.onShow();await page.onSave();assert.equal(s.vibrations.length,0);assert.deepEqual(s.routes,[]);
 page.onTitleInput(input('下次见面'));await page.onSave();assert.equal(s.vibrations.length,1);assert.deepEqual(s.routes,['back']);
});
test('weather widget shares only after consent and removes partner weather on an authorization-read failure',async()=>{
 const view={},saved=new Map(),requests=[];let shared=false,failPair=false;
 const state=()=>({canShare:true,sharing:shared,version:shared?'consent':null,partnerId:'b',partner:{status:'ready',weather:{...reading(),location:'上海'}}});
 const client={async call(action,data){requests.push({action,data});if(action==='weather.pair')return failPair?{ok:false,error:{message:'连接失败'}}:{ok:true,data:state()};if(action==='weather.sharing'){shared=data.enabled;return {ok:true,data:state()};}return {ok:true,data:reading()};}};
 const widget=createWeatherWidget({platform:{getStorageSync:key=>saved.get(key),setStorageSync:(key,value)=>saved.set(key,value)},client,userId:'a',onChange:patch=>Object.assign(view,patch)});
 try{await widget.show();assert.equal(view.partnerWeather.location,'上海');await widget.useCity({name:'新加坡',latitude:1.35,longitude:103.82});assert.equal(requests.find(item=>item.action==='weather.current').data.shareVersion,undefined);
 await widget.setSharing(true);assert.equal(view.sharing,true);assert.equal(requests.filter(item=>item.action==='weather.current').at(-1).data.shareVersion,'consent');await widget.setSharing(false);assert.equal(view.sharing,false);
 failPair=true;await widget.show();assert.equal(view.partnerWeather,null);assert.equal(view.sharingAvailable,false);
 }finally{widget.hide();}
});
test('avatar entry measures its real anchor, opens in place once, and never routes after a timeout',()=>{
 const file=path.resolve('miniprogram/components/avatar-entry/index.js'),queue=new Map(),docks=[],vibrations=[];let value,id=0,user='a',callback;
 const bar={data:{hidden:false},setData(patch){Object.assign(this.data,patch);docks.push(patch.hidden);}};
 const wx={getStorageSync(){},getWindowInfo:()=>({windowWidth:390}),vibrateShort:()=>vibrations.push(1),createSelectorQuery:()=>({in(){return this;},select(){return this;},boundingClientRect(fn){callback=fn;return this;},exec(){}})};
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{Component:definition=>value=definition,wx,getApp:()=>({globalData:{session:{currentUserId:()=>user}}}),getCurrentPages:()=>[{getTabBar:()=>bar}],setTimeout:fn=>{queue.set(++id,fn);return id;},clearTimeout:key=>queue.delete(key),require:name=>require(path.resolve(path.dirname(file),name))});
 const component={...value.methods,data:structuredClone(value.data),properties:{me:{_id:'a'},navTop:48},setData(patch){Object.assign(this.data,patch);}};value.lifetimes.attached.call(component);
 component.onOpen();component.onOpen();callback({left:18,top:49,width:44});assert.equal(component.data.source.top,49);assert.equal(component.data.active,true);assert.equal(vibrations.length,1);[...queue.values()][0]();assert.equal(component.data.phase,'joined');assert.equal(queue.size,1);
 component.selectComponent=()=>({data:{section:'preferences'}});value.pageLifetimes.hide.call(component);assert.equal(component.data.active,false);value.pageLifetimes.show.call(component);callback({left:18,top:49,width:44});assert.equal(component.data.phase,'joined');assert.equal(component.data.resumeSection,'preferences');assert.equal(vibrations.length,1);assert.equal(queue.size,0);
 component.onCancel();assert.equal(component.data.phase,'closing');[...queue.values()][0]();assert.equal(component.data.active,false);assert.equal(docks.at(-1),false);
 component.onOpen();user='b';callback({left:18,top:49,width:44});assert.equal(component.data.active,false);assert.equal(vibrations.length,1);
});
test('new foreground interactions vibrate once, while initial sync, repeats, and hidden-page responses stay silent',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const {subscribe}=require('../miniprogram/services/cloud-interactions');let snapshot,items=[],vibrations=0,reads=0;
 const old={_id:'old',toId:'a',fromId:'b',kind:'miss',createdAt:1,readAt:null};items=[old];
 const platform={getStorageSync(){},vibrateShort(){vibrations++;}};
 const page={_visible:true,data:{space:{},received:[old]},getPlatform:()=>platform,setData(patch){Object.assign(this.data,patch);}};
 const state={session:{currentUserId:()=> 'a'},watchInteractions(onChange){snapshot=onChange;return {close(){}};},client:{async call(){reads++;return {ok:true,data:{items,unread:items.length}};}}};
 subscribe(page,state);snapshot({docs:[old]});t.mock.timers.tick(200);await Promise.resolve();assert.equal(vibrations,0);assert.equal(reads,0);
 const recent={...old,_id:'recent',createdAt:2};items=[recent,old];snapshot({docs:[recent]});t.mock.timers.tick(200);for(let i=0;i<4;i++)await Promise.resolve();assert.equal(vibrations,1);assert.equal(reads,1);
 snapshot({docs:[recent]});t.mock.timers.tick(200);await Promise.resolve();assert.equal(vibrations,1);assert.equal(reads,1);
 snapshot({docs:[{...recent,readAt:3}]});t.mock.timers.tick(200);for(let i=0;i<4;i++)await Promise.resolve();assert.equal(vibrations,1);
 let release;state.client.call=()=>new Promise(resolve=>release=resolve);snapshot({docs:[{...recent,_id:'last'}]});t.mock.timers.tick(200);page._visible=false;page._interactionStop();release({ok:true,data:{items:[{...recent,_id:'last'}],unread:1}});for(let i=0;i<4;i++)await Promise.resolve();assert.equal(vibrations,1);
});
test('shared weather is not attributed to a stale partner label when pairing metadata has changed',async()=>{
 const data={},widget=createWeatherWidget({platform:{getStorageSync(){}},userId:'a',partnerId:'old-partner',client:{async call(){return {ok:true,data:{canShare:true,sharing:false,version:null,partnerId:'new-partner',partner:{status:'ready',weather:{...reading(),location:'新加坡'}}}};}},onChange:patch=>Object.assign(data,patch)});
 try{await widget.show();assert.equal(data.partnerWeather,null);assert.equal(data.canShare,false);assert.match(data.sharingError,/配对状态/);}finally{widget.hide();}
});
