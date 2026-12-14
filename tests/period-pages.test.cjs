const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createRuntime}=require('../miniprogram/services/client');
const {createPeriodPage}=require('../miniprogram/services/period-page');
const {today}=require('../miniprogram/domain/calendar');
const {createMemoryPage}=require('../miniprogram/services/memory-calendar');
const {setup:cloud,pair,ok}=require('./cloud-fixture.cjs');
const {createCloudRuntime}=require('../miniprogram/services/cloud-runtime');
const tap=dataset=>({currentTarget:{dataset}});
function instantiate(d){return {...d,data:structuredClone(d.data),setData(p,cb){Object.assign(this.data,p);if(cb)cb();}};}
async function setup(){const storage=new Map(),toasts=[];const platform={getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,structuredClone(v)),showToast:o=>toasts.push(o.title),navigateTo(){},stopPullDownRefresh(){},showModal:o=>o.success({confirm:true})},app={globalData:{...createRuntime(platform,{dataMode:'local',localTestTools:true}),dataMode:'local'}};const c=app.globalData.client;await c.call('profile.get');await c.call('profile.update',{nickname:'A',gender:'female'});await c.call('space.create');const invitation=(await c.call('invite.create')).data;app.globalData.session.selectUser('demo-b');await c.call('profile.get');await c.call('profile.update',{nickname:'B',gender:'male'});await c.call('invite.accept',{token:invitation.token});app.globalData.session.selectUser('demo-a');const page=instantiate(createPeriodPage(platform,()=>app));page.onLoad({});await page.onShow();return {platform,app,c,page,toasts};}
test('period page saves/finishes/edits/deletes without a subsequent read; cached month reuse and manual refresh work',async()=>{
 const s=await setup(),p=s.page;assert.equal(p.data.person.canEdit,true);const n=s.c.stats.reads;p.onNew();p.onInput({currentTarget:{dataset:{key:'note'}},detail:{value:'想安静一会儿'}});await p.onSave();assert.equal(p.data.person.active.day,1);assert.equal(p.data.formOpen,false);assert.equal(s.c.stats.reads,n);const id=p.data.person.records[0]._id;
 await p.onFinish();assert.equal(p.data.person.active,null);p.onEdit(tap({id}));p.onInput({currentTarget:{dataset:{key:'note'}},detail:{value:'好一些了'}});await p.onSave();assert.equal(p.data.person.records[0].note,'好一些了');await p.onShow();assert.equal(s.c.stats.reads,n);
 await p.onDelete(tap({id}));assert.equal(p.data.person.records.length,0);assert.equal(s.c.stats.reads,n);await p.onPullDownRefresh();assert.ok(s.c.stats.reads>n);p.onHide();
});
test('partner period controls are read-only and hugs stay in the dedicated interaction area',async()=>{
 const s=await setup(),p=s.page;p.onNew();await p.onSave();p.onHide();s.app.globalData.session.selectUser('demo-b');const other=instantiate(createPeriodPage(s.platform,()=>s.app));other.onLoad({owner:'demo-a'});await other.onShow();assert.equal(other.data.person.canEdit,false);other.onNew();other.onEdit(tap({id:other.data.person.records[0]._id}));assert.equal(other.data.formOpen,false);const n=s.c.stats.writes;
 other.onToday(tap({kind:'ovulation'}));assert.equal(other.data.formOpen,false);assert.equal(s.c.stats.writes,n);
 assert.equal(other.onHug,undefined);
 const template=page=>fs.readFileSync(path.join(__dirname,'../miniprogram/pages',page,'index.wxml'),'utf8');
 assert.doesNotMatch(template('period'),/onHug|抱抱/);
 assert.doesNotMatch(template('index'),/onPeriodHug|home-period-hug/);
 assert.match(template('index'),/data-kind="hug"/);
 other.onHide();
});
test('failed save keeps date and note draft; account switch clears old snapshots and late responses cannot display them',async()=>{
 const s=await setup(),p=s.page;p.onNew();p.onInput({currentTarget:{dataset:{key:'note'}},detail:{value:'未保存草稿'}});const call=s.c.call;s.c.call=async a=>a==='period.save' ? {ok:false,error:{code:'CLOUD_CONNECTION_FAILED',message:'离线'}}:call(a);
 await p.onSave();assert.equal(p.data.formOpen,true);assert.equal(p.data.note,'未保存草稿');assert.equal(p.data.error,'离线');s.c.call=call;
 let finish;s.c.call=(a,d)=>a==='period.get' ? new Promise(done=>finish=done):call(a,d);s.c.invalidate(['period']);const pending=p.onShow();while(!finish)await Promise.resolve();p.onHide();s.app.globalData.session.selectUser('demo-b');finish({ok:true,data:p.data.snapshot});await pending;assert.equal(p._visible,false);
 s.c.call=call;await p.onShow();assert.equal(p.data.note,'');assert.equal(p.data.formOpen,false);assert.equal(p.data.profile._id,'demo-b');p.onHide();
});
test('calendar actual/estimated markers reflect period records and clear after deletion; periods do not duplicate daily records',async()=>{
 const s=await setup(),p=s.page;p.onNew();await p.onSave();const calendar=instantiate(createMemoryPage(s.platform,()=>s.app));await calendar.onShow();const cell=calendar.data.cells.find(d=>d.date===today(Date.now()));assert.equal(cell.periodActual,true);assert.equal(calendar.data.dayItems.length,0);
 const id=p.data.person.records[0]._id;await p.onDelete(tap({id}));await calendar.onShow();assert.equal(calendar.data.cells.find(d=>d.date===today(Date.now())).periodActual,false);calendar.onHide();p.onHide();
});
test('cached period snapshots expire across UTC+8 midnight while unrelated records remain warm',async()=>{
 const {createReadClient}=require('../miniprogram/services/read-cache');let time=Date.parse('2026-10-20T15:59:59Z'),count=0;const c=createReadClient({async call(){count++;return {ok:true,data:{}};}},{session:{currentUserId:()=> 'a'},now:()=>time,ttl:Infinity});await c.read('period.get',{month:'2026-10'});await c.read('moment.list');time+=2000;await c.read('period.get',{month:'2026-10'});await c.read('moment.list');assert.equal(count,3);
});
test('remote partner writes and sharing revocation invalidate cached period data; own echoes reuse write response',async()=>{
 const s=cloud();await pair(s);for(const client of [s.A,s.B])await ok(client,'profile.update',{nickname:'记录者',gender:'female'});let watch;const saved=new Map(),platform={getStorageSync:k=>saved.get(k),setStorageSync:(k,v)=>saved.set(k,v),cloud:{init(){},async callFunction({data}){return {result:await s.A(data)};},database(){return {collection(){return {where(){return {watch(o){watch=o;return {close(){}};}};}};}};}}};const r=createCloudRuntime(platform,{env:'test-env'});r.agreeToTerms();await r.login();await r.client.read('profile.get');await r.client.read('space.get');const stop=r.subscribeUpdates(()=>{}),snapshot=()=>watch.onChange({docs:[s.db.records.get('piggymi_users/'+r.session.currentUserId())]});snapshot();const month=today(Date.now()).slice(0,7),view=(await r.client.read('period.get',{month})).data,n=r.client.stats.reads;
 await r.client.call('period.save',{startDate:'2024-01-01',endDate:'2024-01-05',requestId:'own',relationId:view.relationId,month});snapshot();await r.client.read('period.get',{month});assert.equal(r.client.stats.reads,n);
 await ok(s.B,'period.save',{startDate:'2024-02-01',endDate:'2024-02-05',requestId:'partner',relationId:view.relationId});snapshot();assert.equal(r.client.peek('period.get',{month}),null);assert.equal((await r.client.read('period.get',{month})).data.people[1].enabled,true);
 await ok(s.B,'period.configure',{enabled:false,relationId:view.relationId});snapshot();assert.equal((await r.client.read('period.get',{month})).data.people[1].records.length,0);stop();r.logout();
});
test('editing settings alone does not enable sharing and repeated new taps do not erase an open draft',async()=>{
 const s=await setup(),p=s.page;p.onSettings();p.onInput({currentTarget:{dataset:{key:'cycleInput'}},detail:{value:'29'}});await p.onSaveSettings();assert.equal(p.data.person.enabled,false);assert.equal(p.data.person.settings.cycleDays,29);p.onNew();p.onInput({currentTarget:{dataset:{key:'note'}},detail:{value:'保留草稿'}});p.onNew();assert.equal(p.data.note,'保留草稿');await p.onSharing({detail:{value:false}});assert.equal(p.data.formOpen,true);p.onHide();
});
test('existing accounts register gender before tracking; male view has only the female partner',async()=>{
 const s=await setup(),p=s.page;
 // Use a separate legacy session so no gender is inferred from the demo avatar.
 const saved=new Map(),platform={getStorageSync:k=>saved.get(k),setStorageSync:(k,v)=>saved.set(k,structuredClone(v)),showToast(){},stopPullDownRefresh(){}};
 const app={globalData:{...createRuntime(platform,{dataMode:'local',localTestTools:true}),dataMode:'local'}},c=app.globalData.client;await c.call('profile.get');await c.call('space.create');
 const legacy=instantiate(createPeriodPage(platform,()=>app));legacy.onLoad({});await legacy.onShow();assert.equal(legacy.data.registrationRequired,true);assert.equal(legacy.data.person,null);legacy.onNew();assert.equal(legacy.data.formOpen,false);
 legacy.onGender(tap({gender:'male'}));await legacy.onRegister();assert.equal(legacy.data.error,'');assert.equal(legacy.data.registrationRequired,false);assert.equal(legacy.data.profile.gender,'male');assert.equal(legacy.data.person,null);assert.equal(legacy.data.people.length,0);legacy.onHide();p.onHide();
});
test('ovulation form and adjustable forecasts save canonically without a second read, and actual corrections rebase them',async()=>{
 const s=await setup(),p=s.page;p.onToday(tap({kind:'period'}));await p.onSave();await p.onFinish();const id=p.data.person.records.find(r=>r.kind==='period')._id,n=s.c.stats.reads;
 p.onToday(tap({kind:'ovulation'}));assert.equal(p.data.formKind,'ovulation');assert.equal(p.data.endDate,p.data.today);await p.onSave();assert.equal(p.data.person.recordedOvulationLabel.length>0,true);assert.equal(p.data.person.title,'今天有排卵记录');assert.equal(p.data.person.records.length,2);
 p.onPrediction();const previous=p.data.person.prediction.startDate;const {add}=require('../miniprogram/domain/period-calendar');p.onInput({currentTarget:{dataset:{key:'predictedStart'}},detail:{value:add(previous,1)}});p.onInput({currentTarget:{dataset:{key:'predictedEnd'}},detail:{value:add(previous,3)}});await p.onSavePrediction();assert.equal(p.data.error,'');assert.equal(p.data.person.prediction.source,'adjusted');assert.equal(p.data.predictionOpen,false);assert.equal(s.c.stats.reads,n);
 p.onEdit(tap({id}));p.onInput({currentTarget:{dataset:{key:'startDate'}},detail:{value:add(p.data.startDate,-1)}});await p.onSave();assert.notEqual(p.data.person.prediction.source,'adjusted');assert.equal(p.data.person.records.length,2);assert.equal(s.c.stats.reads,n);p.onHide();
});
test('gender changes invalidate only relevant caches and remove female editing controls on return',async()=>{
 const s=await setup(),p=s.page;p.onNew();await p.onSave();await s.c.read('moment.list');const history=s.c.peek('moment.list');
 await s.c.call('profile.update',{nickname:p.data.profile.nickname,gender:'male'});assert.equal(s.c.peek('period.get',{month:p.data.month}),null);assert.deepEqual(s.c.peek('moment.list'),history);await p.onShow();assert.equal(p.data.person,null);assert.equal(p.data.formOpen,false);assert.equal(p.data.people.length,0);p.onHide();
});

test('single-day observations follow the date picker and today shortcuts reopen existing records',async()=>{
 const {page:p}=await setup(),{add}=require('../miniprogram/domain/period-calendar');
 const date=p.data.today,yesterday=add(date,-1),event=tap({kind:'ovulation'});
 p.onToday(event);
 assert.equal(p.data.ended,false);
 assert.equal(p.data.legacyRange,false);
 p.onInput({...tap({key:'startDate'}),detail:{value:yesterday}});
 await p.onSave();
 assert.equal(p.data.person.records[0].endDate,yesterday);
 p.onToday(event);await p.onSave();
 const id=p.data.person.observedTodayId;
 assert.ok(id);
 p.onToday(event);assert.equal(p.data.formId,id);
 await p.onSave();assert.equal(p.data.person.records.length,2);
 p.onToday(tap({kind:'period'}));await p.onSave();assert.equal(p.data.person.phase,'active');
 await p.onFinish();p.onToday(tap({kind:'period'}));
 assert.ok(p.data.formId);assert.equal(p.data.ended,true);p.onHide();
});
test('editing a legacy observation note preserves the full date range',async()=>{
 const {page:p,c}=await setup(),{add}=require('../miniprogram/domain/period-calendar');
 const endDate=p.data.today,startDate=add(endDate,-2);
 const result=await c.call('period.save',{kind:'ovulation',startDate,endDate,note:'',requestId:'legacy-range-123',month:p.data.month,relationId:p.data.snapshot.relationId});
 assert.equal(result.ok,true);p.apply(result.data);
 p.onToday(tap({kind:'ovulation'}));assert.equal(p.data.legacyRange,true);
 p.onInput({...tap({key:'note'}),detail:{value:'保留日期'}});await p.onSave();
 const [r]=p.data.person.records;assert.deepEqual([r.startDate,r.endDate,r.note],[startDate,endDate,'保留日期']);p.onHide();
});
test('home and detail distinguish observed, estimated, upcoming and past days without assuming a period started',()=>{
 const {personView}=require('../miniprogram/services/period-presentation');
 const now=Date.parse('2026-12-14T05:00:00Z'),date=today(now);
 const view=(fields={})=>personView({ownerId:'a',records:[],...fields},{_id:'b'},now);
 const forecast=(startDate,ovulationDate)=>view({prediction:{startDate,endDate:startDate,ovulationDate}});
 assert.equal(view().phase,'empty');
 assert.equal(forecast('2026-12-28').phase,'between');
 assert.equal(forecast('2026-12-28',date).phase,'estimated');
 assert.equal(forecast('2026-12-21').phase,'soon');
 assert.equal(forecast(date).phase,'due');
 assert.equal(forecast('2026-12-13').phase,'past');
 assert.equal(view({records:[{kind:'ovulation',startDate:date}]}).phase,'observed');
 assert.equal(view({records:[{startDate:'2026-12-11',endDate:date}]}).phase,'finished');
 assert.equal(view({active:{startDate:date,day:1},prediction:{startDate:date,endDate:date}}).phase,'active');
});
