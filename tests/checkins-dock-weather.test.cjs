const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createMemoryStore}=require('../miniprogram/data/local-store');
const {createActions}=require('../miniprogram/domain/actions');
const {makeClock,makeIds}=require('./helpers.cjs');
const {setup,pair,ok}=require('./cloud-fixture.cjs');
const {createWeatherWidget}=require('../miniprogram/services/weather-widget');
const {setDockHidden,syncDock}=require('../miniprogram/services/dock-visibility');
async function local(){
 const store=createMemoryStore(),deps={clock:makeClock(Date.parse('2026-10-16T03:00:00Z')),ids:makeIds()};
 const clients=['a','b','c'].map(userId=>createActions(store,{userId},deps));
 for(const client of clients){await client.call('profile.get');await client.call('space.create');}
 const [a,b,c]=clients,invite=await a.call('invite.create');await b.call('invite.accept',{token:invite.token});return {store,deps,a,b,c};
}
test('checkins are shared projects with independent own-only marks and explicit idempotent completion',async()=>{
 const {a,b,c,store}=await local(),date='2026-10-16';
 const created=await a.call('checkin.create',{title:'健身',requestId:'fitness',date}),id=created.items[0]._id;
 await a.call('checkin.create',{title:'健身',requestId:'fitness',date});assert.equal(store.read().habits.length,1);
 await a.call('checkin.set',{habitId:id,date,completed:true,ownerId:'b'});await a.call('checkin.set',{habitId:id,date,completed:true});
 const partner=await b.call('checkin.list',{date});assert.equal(partner.items[0].mineDone,false);assert.equal(partner.items[0].partnerDone,true);assert.equal(store.read().checkins.length,1);
 await b.call('checkin.set',{habitId:id,date,completed:true});assert.equal((await a.call('checkin.list',{date})).items[0].bothDone,true);
 await a.call('checkin.set',{habitId:id,date,completed:false});assert.equal((await b.call('checkin.list',{date})).items[0].mineDone,true);
 await assert.rejects(c.call('checkin.set',{habitId:id,date,completed:true}),{code:'FORBIDDEN'});assert.equal((await c.call('checkin.list',{date})).items.length,0);
 assert.equal((await a.call('moment.calendar',{month:'2026-10'})).days.length,0);
 assert.deepEqual((await a.call('checkin.calendar',{month:'2026-10'})).days,[{date,mine:0,partner:1,count:1}]);
});
test('checkin dates reject future and invalid days; archived historical projects remain editable',async()=>{
 const {a,b,deps}=await local(),date='2026-10-16',id=(await a.call('checkin.create',{title:'喝水',requestId:'water'})).items[0]._id;
 for(const date of ['2026-10-17','2026-02-30'])await assert.rejects(async()=>a.call('checkin.set',{habitId:id,date,completed:true}),{code:'INVALID_INPUT'});
 await assert.rejects(async()=>a.call('checkin.set',{habitId:id,date:'2026-10-15',completed:true}),{code:'FORBIDDEN'});
 await assert.rejects(async()=>a.call('checkin.create',{title:'过期草稿',requestId:'old',date:'2026-10-15'}),{code:'INVALID_INPUT'});
 await assert.rejects(b.call('checkin.archive',{id}),{code:'FORBIDDEN'});
 await a.call('checkin.set',{habitId:id,date,completed:true});await a.call('checkin.archive',{id});
 assert.equal((await a.call('checkin.list',{date})).items[0].mineDone,true);
 await assert.rejects(async()=>a.call('checkin.set',{habitId:id,date,completed:true}),{code:'FORBIDDEN'});
 deps.clock.advance(86400000);assert.equal((await a.call('checkin.list')).items.length,0);assert.equal((await a.call('checkin.list',{date})).editable,true);assert.equal((await a.call('checkin.list',{date})).canManage,false);
 assert.equal((await a.call('checkin.list',{date})).items[0].mineDone,true);
 await a.call('checkin.set',{habitId:id,date,completed:true,emoji:'🥹',note:'补改的标注'});assert.equal((await b.call('checkin.list',{date})).items[0].partnerEmoji,'🥹');
 await a.call('checkin.set',{habitId:id,date,completed:false});assert.equal((await a.call('checkin.list',{date})).items[0].mineDone,false);
 await a.call('checkin.set',{habitId:id,date,completed:true});assert.equal((await b.call('checkin.list',{date})).items[0].partnerDone,true);
});
test('unbinding keeps my own check on a former partners project without exposing former partners checks',async()=>{
 const {a,b}=await local(),date='2026-10-16',id=(await a.call('checkin.create',{title:'散步',requestId:'walk'})).items[0]._id;
 await a.call('checkin.set',{habitId:id,date,completed:true});await b.call('checkin.set',{habitId:id,date,completed:true});await a.call('space.unbind');
 const day=await b.call('checkin.list',{date});assert.equal(day.items[0].title,'散步');assert.equal(day.items[0].mineDone,true);assert.equal(day.items[0].partnerDone,false);assert.equal(day.items[0].canArchive,false);
 assert.equal((await b.call('checkin.calendar',{month:'2026-10'})).days[0].count,1);
});
test('cloud checkin routes hydrate and persist both collections and profile deletion removes own records',async()=>{
 const s=setup();await pair(s);const id=(await ok(s.A,'checkin.create',{title:'健身',requestId:'cloud'})).items[0]._id;
 await Promise.all([ok(s.A,'checkin.set',{habitId:id,completed:true}),ok(s.B,'checkin.set',{habitId:id,completed:true})]);
 assert.equal((await ok(s.A,'checkin.list')).items[0].bothDone,true);
 await ok(s.A,'profile.delete',{confirm:true});assert.equal((await ok(s.B,'checkin.list')).items[0].mineDone,true);assert.equal((await ok(s.B,'checkin.list')).items[0].partnerDone,false);
});
test('album return cannot reveal the dock beneath an open home composer, even when other overlays reset',()=>{
 global.Behavior=value=>value;
 const bar={data:{hidden:false},setData(patch){Object.assign(this.data,patch);}},host={getTabBar:()=>bar};
 let definition;const file=path.resolve('miniprogram/components/compose-entry/index.js');
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{Component:value=>definition=value,wx:{},getCurrentPages:()=>[host],require:name=>require(path.resolve(path.dirname(file),name)),setTimeout,clearTimeout});
 const composer={...definition.methods,data:{active:true}};definition.pageLifetimes.show.call(composer);assert.equal(bar.data.hidden,true);
 definition.pageLifetimes.hide.call(composer);setDockHidden(host,'home-sheets',false);syncDock(host);assert.equal(bar.data.hidden,true);
 setDockHidden(host,{},false);definition.pageLifetimes.show.call(composer);assert.equal(bar.data.hidden,true);
 setDockHidden(host,'weather',true);composer.setDock(false);assert.equal(bar.data.hidden,true);setDockHidden(host,'weather',false);assert.equal(bar.data.hidden,false);
});
test('weather defaults to sharing but an explicit off survives later automatic enables',async()=>{
 const {a}=await local();assert.equal((await a.call('weather.pair')).defaultSharing,true);
 assert.equal((await a.call('weather.sharing',{enabled:true,automatic:true})).sharing,true);
 await a.call('weather.sharing',{enabled:false});const refused=await a.call('weather.sharing',{enabled:true,automatic:true});assert.equal(refused.sharing,false);assert.equal(refused.defaultSharing,false);
 assert.equal((await a.call('weather.sharing',{enabled:true})).defaultSharing,true);
});
test('city selection automatically shares once, never locates and remembers a manual off across reopening',async()=>{
 const saved=new Map(),calls=[],view={};let shared=false,preference=true;
 const state=()=>({sharing:shared,canShare:true,defaultSharing:preference,version:shared?'v1':null,partnerId:'b',partner:{status:'off',weather:null}});
 const client={async call(action,data){calls.push({action,data});if(action==='weather.pair')return {ok:true,data:state()};if(action==='weather.sharing'){shared=data.enabled;if(!data.automatic)preference=shared;return {ok:true,data:state()};}return {ok:true,data:{temperature:28,weatherCode:1,isDay:true,observedAt:Date.now(),fetchedAt:Date.now()}};}};
 const widget=createWeatherWidget({client,userId:'a',partnerId:'b',platform:{getStorageSync:key=>saved.get(key),setStorageSync:(key,value)=>saved.set(key,value),getFuzzyLocation(){throw Error('must not locate');}},onChange:patch=>Object.assign(view,patch)});
 try{await widget.show();assert.equal(calls.some(item=>item.action==='weather.sharing'),false);await widget.useCity({name:'新加坡',latitude:1.35,longitude:103.82});assert.equal(view.sharing,true);assert.equal(calls.filter(item=>item.action==='weather.current').length,1);assert.equal(calls.find(item=>item.action==='weather.current').data.shareVersion,'v1');await widget.setSharing(false);widget.hide();await widget.show();assert.equal(view.sharing,false);assert.equal(calls.filter(item=>item.action==='weather.sharing' && item.data.enabled).length,1);}finally{widget.hide();}
});

test('custom keyboard checkin marks preserve joined emoji, partner visibility and historical records',async()=>{
 const {a,b,c,deps}=await local(),id=(await a.call('checkin.create',{title:'跑步',requestId:'emoji'})).items[0]._id;
 const emoji='👩🏽‍❤️‍👨🏻';
 await a.call('checkin.set',{habitId:id,completed:true,emoji:' '+emoji+' ',note:'一起坚持'});
 let day=await b.call('checkin.list');assert.equal(day.items[0].partnerEmoji,emoji);assert.equal(day.items[0].mineEmoji,'');
 assert.equal((await c.call('checkin.list')).items.length,0);
 for(const emoji of ['x'.repeat(25),'😊\n😊',{},null]) await assert.rejects(async()=>a.call('checkin.set',{habitId:id,completed:true,emoji}),{code:'INVALID_INPUT'});
 assert.equal((await b.call('checkin.list')).items[0].partnerEmoji,emoji);
 deps.clock.advance(86400000);day=await b.call('checkin.list',{date:'2026-10-16'});assert.equal(day.items[0].partnerEmoji,emoji);
 await a.call('space.unbind');assert.equal((await b.call('checkin.list',{date:'2026-10-16'})).items.length,0);
});
test('cloud checkin marks accept custom text and emoji, allow clearing and preserve completion',async()=>{
 const s=setup();await pair(s);const id=(await ok(s.A,'checkin.create',{title:'健身',requestId:'custom-mark'})).items[0]._id;
 for(const emoji of ['🏋🏽‍♀️','٩(ˊᗜˋ*)و','']){
  await ok(s.A,'checkin.set',{habitId:id,completed:true,emoji});
  const item=(await ok(s.B,'checkin.list')).items[0];assert.equal(item.partnerEmoji,emoji);assert.equal(item.partnerDone,true);
 }
});
test('checkin annotation input saves typed emoji and keeps an invalid draft open',async()=>{
 let definition,submission;const file=path.resolve('miniprogram/components/checkin-panel/index.js');
 global.Behavior=value=>value;
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{Component:value=>definition=value,require:name=>require(path.resolve(path.dirname(file),name))});
 const panel={...definition.methods,data:{...structuredClone(definition.data),annotation:{_id:'habit'},sheetOpen:true},setData(value){Object.assign(this.data,value);},write(action,data){submission={action,data};}};
 panel.onCustomEmoji({detail:{value:' 🏃🏽‍♀️ '}});panel.onSaveMark();assert.equal(submission.data.emoji,'🏃🏽‍♀️');assert.equal(submission.data.habitId,'habit');
 submission=null;panel.onCustomEmoji({detail:{value:'x'.repeat(25)}});panel.onSaveMark();assert.equal(submission,null);assert.equal(panel.data.sheetOpen,true);assert.ok(panel.data.error);
 panel.data.busy=true;panel.onCustomEmoji({detail:{value:'🥹'}});assert.equal(panel.data.markEmoji,'x'.repeat(25));
});

test('cloud backdated checkins change only the selected day and current users mark',async()=>{
 const s=setup();await pair(s);const project=(await ok(s.A,'checkin.create',{title:'喝水',requestId:'past'})).items[0];
 const {today}=require('../miniprogram/domain/calendar');const now=Date.now(),date=today(now-86400000),db=s.db;
 db.records.get('piggymi_habits/'+project._id).createdAt=now-3*86400000;
 await ok(s.A,'checkin.set',{habitId:project._id,date,completed:true,emoji:'🏃🏽‍♀️',ownerId:'B'});
 const partner=(await ok(s.B,'checkin.list',{date})).items[0];assert.equal(partner.partnerDone,true);assert.equal(partner.mineDone,false);assert.equal(partner.partnerEmoji,'🏃🏽‍♀️');
 assert.equal((await ok(s.A,'checkin.list')).items[0].mineDone,false);
 await ok(s.A,'checkin.set',{habitId:project._id,date,completed:false});assert.equal((await ok(s.B,'checkin.calendar',{month:date.slice(0,7)})).days.length,0);
 await ok(s.C,'profile.get');await ok(s.C,'space.create');assert.equal((await s.C({action:'checkin.set',data:{habitId:project._id,date,completed:true}})).error.code,'FORBIDDEN');
});
