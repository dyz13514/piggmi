const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const path=require('node:path');
const {database}=require('./cloud-fixture.cjs');
const {createDispatcher}=require('../cloudfunctions/piggymiApi/notify-dispatch');
const {runTimer}=require('../cloudfunctions/piggymiApi/notify-timer');
const {createCouplePage}=require('../miniprogram/services/couple-page');
const {requestModuleSubscriptions}=require('../miniprogram/services/notifications');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(){const db=database();for(const [id,user] of Object.entries({a:{_id:'a',nickname:'A',spaceId:'sa',pairSpaceId:'sb',_openid:'oa'},b:{_id:'b',nickname:'B',spaceId:'sb',pairSpaceId:'sa',_openid:'ob',notifyQuota:{journal:3,countdown:3},notifyLog:[]}}))db.records.set('piggymi_users/'+id,user);for(const id of ['sa','sb'])db.records.set('piggymi_spaces/'+id,{_id:id,memberIds:['a','b']});return db;}
const event=id=>({action:'moment.create',data:{requestId:id},result:{_id:id,text:'Test'},userId:'a'});
test('trusted timer source is required even when the client supplies all timer fields',async()=>{
 let source='wx_client',timerCalls=0,normalCalls=0;
 const sandbox={exports:{},console,require(name){if(name==='wx-server-sdk')return {init(){},getWXContext:()=>({SOURCE:source,OPENID:source==='wx_trigger' ? '' : 'client'}),database:()=>({})};if(name==='./handler.js')return {createHandler:()=>async()=>{normalCalls++;return {ok:true};}};if(name==='./notify-timer.js')return {runTimer:async()=>{timerCalls++;return {ok:true};}};throw Error(name);}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../cloudfunctions/piggymiApi/index.js'),'utf8'),sandbox);
 for(source of ['wx_client','wx_devtools','wx_http','wx_client,scf',undefined]){const result=await sandbox.exports.main({Type:'Timer',TriggerName:'notifyDaily'});assert.equal(result.error.code,'UNAUTHORIZED');}
 assert.equal(timerCalls,0);source='wx_trigger';await sandbox.exports.main({Type:'Timer',TriggerName:'notifyDaily'});assert.equal(timerCalls,1);
 await sandbox.exports.main({Type:'Timer',TriggerName:'wrong'});assert.equal(timerCalls,1);
 source='wx_client';await sandbox.exports.main({action:'profile.get'});assert.equal(normalCalls,1);
});
test('concurrent duplicate event sends once and reserves quota once',async()=>{
 const db=setup();let release;const gate=new Promise(r=>release=r),sent=[];
 const dispatch=createDispatcher({db,cloud:{openapi:{subscribeMessage:{async send(payload){sent.push(payload);await gate;return {errCode:0};}}}}});
 const tasks=[dispatch.afterAction(event('same')),dispatch.afterAction(event('same'))];await tick();assert.equal(sent.length,1);release();await Promise.all(tasks);
 assert.equal(db.records.get('piggymi_users/b').notifyQuota.journal,2);assert.equal(db.records.get('piggymi_users/b').notifyLog.length,1);
});
test('different simultaneous notifications each consume their own quota without overwriting logs',async()=>{
 const db=setup();let sent=0;const dispatch=createDispatcher({db,cloud:{openapi:{subscribeMessage:{async send(){sent++;await tick();return {errCode:0};}}}}});
 await Promise.all(['one','two','three','four'].map(id=>dispatch.afterAction(event(id))));assert.equal(sent,3);const user=db.records.get('piggymi_users/b');assert.equal(user.notifyQuota.journal,0);assert.equal(user.notifyLog.length,3);
});
test('a real grant committed during send survives success and stale-authorization rejection',async()=>{
 for(const code of [0,43101,-604101]){
  const fixture=require('./cloud-fixture.cjs'),s=fixture.setup();await fixture.pair(s);
  const actor=(await fixture.ok(s.A,'profile.get'))._id,id=(await fixture.ok(s.B,'profile.get'))._id,db=s.db;
  const recipient=db.records.get('piggymi_users/'+id);db.records.set('piggymi_users/'+id,{...recipient,notifyQuota:{journal:3}});
  let started,release;const began=new Promise(r=>started=r),gate=new Promise(r=>release=r);
  const cloud={openapi:{subscribeMessage:{async send(){started();await gate;return {errCode:code};}}}};
  const dispatch=createDispatcher({db,cloud});const pending=dispatch.afterAction({...event('grant'),userId:actor});await began;
  await fixture.ok(s.B,'notify.grant',{grants:[{module:'journal',result:'accept'}]});
  release();await pending;const remaining=db.records.get('piggymi_users/'+id).notifyQuota.journal;
  assert.equal(remaining,code===43101 ? 1 : code ? 4 : 3);
 }
});
test('unknown network outcomes are not blindly retried; explicit rejection refunds quota and allows retry',async()=>{
 for(const uncertain of [true,false]){
  const db=setup();let attempts=0;const cloud={openapi:{subscribeMessage:{async send(){attempts++;if(attempts===1){if(uncertain)throw Error('network timeout');return {errCode:47003};}return {errCode:0};}}}};
  const dispatch=createDispatcher({db,cloud});await dispatch.afterAction(event('retry'));await dispatch.afterAction(event('retry'));assert.equal(attempts,uncertain ? 1 : 2);
  assert.equal(db.records.get('piggymi_users/b').notifyQuota.journal,2);
 }
});
test('two timer invocations cannot double-send a date reminder',async()=>{
 const db=setup(),date='2026-10-20';db.records.set('piggymi_countdowns/c',{_id:'c',spaceId:'sa',targetDate:date,title:'Test',deletedAt:null});let sent=0;
 const args={db,clock:{now:()=>Date.parse(date+'T00:30:00Z')},cloud:{openapi:{subscribeMessage:{async send(){sent++;await tick();return {errCode:0};}}}}};
 await Promise.all([runTimer(args),runTimer(args)]);assert.equal(sent,1);assert.equal(db.records.get('piggymi_users/b').notifyQuota.countdown,2);
});
function subscriptionPage(){let callback;const calls=[],toasts=[];let version=1,user='A';const state={dataMode:'cloud',session:{currentUserId:()=>user,version:()=>version},client:{async call(action,data){calls.push({user,action,data});return {ok:true,data:{modules:[],supported:true}};}}};const app={globalData:state};const c=createCouplePage({requestSubscribeMessage:o=>{callback=o.success;},showToast:o=>toasts.push(o.title)},()=>app);const page={...c,data:{...c.data,profile:{_id:'A'},notify:{modules:[{key:'journal',tmplId:'T',configured:true,enabled:true}]}},setData(patch){for(const [key,value] of Object.entries(patch)){if(key.startsWith('notify.'))this.data.notify[key.slice(7)]=value;else this.data[key]=value;}}};return {page,state,calls,toasts,resolve:()=>callback({T:'accept'}),switchUser:()=>{user='B';version++;},newLogin:()=>{version++;}};}
test('closing, switching accounts or relogging in drops late subscription results',async()=>{
 for(const change of ['dispose','switch','relogin']){const s=subscriptionPage(),pending=s.page.onNotifySubscribe();if(change==='dispose')s.page._disposed=true;else if(change==='switch')s.switchUser();else s.newLogin();s.resolve();await pending;assert.equal(s.calls.length,0);assert.equal(s.toasts.length,0);}
 const s=subscriptionPage(),pending=s.page.onNotifySubscribe();s.resolve();await pending;assert.equal(s.calls[0].user,'A');assert.equal(s.calls[0].action,'notify.grant');assert.equal(s.page.data.notify.subscribing,false);
});
test('an invalidated subscription ignores late authorization',async()=>{
 let active=true,count=0;const modules=Array.from({length:6},(_,i)=>({key:'m'+i,tmplId:'t'+i}));
 const grants=await requestModuleSubscriptions({requestSubscribeMessage(o){count++;active=false;o.success({t0:'accept'});}},modules,()=>active);
 assert.equal(count,1);assert.deepEqual(grants,[]);
});
function commonSubscriptionPage(request, save) {
 const modules=['journal','comment','interaction','wish','countdown','period'].map(key=>({key,tmplId:'T-'+key,configured:true,enabled:true}));
 const state={dataMode:'cloud',session:{currentUserId:()=> 'A',version:()=>1},client:{async call(action,data){return save(action,data,{modules,supported:true});}}};
 const app={globalData:state};const controller=createCouplePage({requestSubscribeMessage:request},()=>app);
 return {...controller,data:{...controller.data,profile:{_id:'A'},notify:{modules}},setData(patch){for(const [key,value] of Object.entries(patch)){if(key.startsWith('notify.'))this.data.notify[key.slice(7)]=value;else this.data[key]=value;}}};
}
test('common top-up uses a stable order for equal balances and low-frequency reminders still support individual top-up',async()=>{
 const calls=[],grants=[];
 const page=commonSubscriptionPage(options=>{calls.push(options.tmplIds);options.success(Object.fromEntries(options.tmplIds.map(id=>[id,'accept'])));},
 (_,data,value)=>{grants.push(data.grants.map(grant=>grant.module));return {ok:true,data:value};});
 await page.onNotifySubscribe();
 await page.onNotifySubscribe();
 await page.onNotifySubscribe({currentTarget:{dataset:{key:'period'}}});
 assert.deepEqual(calls,[['T-journal','T-comment','T-interaction'],['T-journal','T-comment','T-interaction'],['T-period']]);
 assert.deepEqual(grants,[['journal','comment','interaction'],['journal','comment','interaction'],['period']]);
});
test('top-up prefers lower balances, and requests one low-frequency template per tap',async()=>{
 const calls=[];
 const page=commonSubscriptionPage(options=>{
   calls.push(options.tmplIds);
   options.success(Object.fromEntries(options.tmplIds.map(id=>[id,'accept'])));
 },(_,data,value)=>{
   for(const grant of data.grants){const module=value.modules.find(item=>item.key===grant.module);module.quota=(module.quota || 0)+1;}
   return {ok:true,data:value};
 });
 for(const module of page.data.notify.modules)module.label=module.key;
 const optionalTap={currentTarget:{dataset:{key:'optional'}}};
 await page.onNotifySubscribe();
 await page.onNotifySubscribe();
 await page.onNotifySubscribe(optionalTap);
 assert.equal(page.data.notify.nextOptionalLabel,'countdown');
 await page.onNotifySubscribe(optionalTap);
 await page.onNotifySubscribe(optionalTap);
 assert.deepEqual(calls,[['T-journal','T-comment','T-interaction'],['T-journal','T-comment','T-interaction'],['T-wish'],['T-countdown'],['T-period']]);
});
test('native failures retain the actual error and a save retry reuses the original authorization',async()=>{
 let nativeCalls=0;
 const saves=[];
 const page=commonSubscriptionPage(options=>{
   nativeCalls++;
   if(nativeCalls===1)options.fail({errCode:20001});
   else options.success({'T-period':'accept'});
 },(_,data,value)=>{
   saves.push(data);
   return saves.length===1 ? {ok:false,error:{message:'timeout'}} : {ok:true,data:value};
 });
 const tap={currentTarget:{dataset:{key:'period'}}};
 await page.onNotifySubscribe(tap);
 assert.match(page.data.notify.error,/找不到.*20001/);
 assert.equal(saves.length,0);
 await page.onNotifySubscribe(tap);
 assert.equal(page.data.notify.savePending,true);
 await page.onNotifySubscribe();
 assert.equal(nativeCalls,2);
 assert.equal(saves.length,2);
 assert.equal(saves[0].requestId,saves[1].requestId);
 assert.equal(page.data.notify.savePending,false);
});
