const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {createRuntime}=require('../miniprogram/services/client');
const {today}=require('../miniprogram/domain/calendar');
const {timelineRows,galleryRows,dailyMoodRows}=require('../miniprogram/services/journal-presentation');
const {createMemoryPage}=require('../miniprogram/services/memory-calendar');
const tap=dataset=>({currentTarget:{dataset}});
function bind(value){return {...value,data:JSON.parse(JSON.stringify(value.data)),setData(patch){Object.assign(this.data,patch);}};}
function home(s){let value;const file=path.resolve('miniprogram/pages/index/index.js');vm.runInNewContext(fs.readFileSync(file,'utf8'),{Date,Page:page=>value=page,wx:s.wx,getApp:()=>s.app,require:name=>require(path.resolve(path.dirname(file),name))});return bind(value);}
async function setup(){
 const saved=new Map(),routes=[],previews=[];
 const wx={getStorageSync:key=>saved.get(key),setStorageSync:(key,value)=>saved.set(key,JSON.parse(JSON.stringify(value))),navigateTo:value=>routes.push(value.url),switchTab:value=>routes.push(value.url),previewImage:value=>previews.push(value)};
 const app={globalData:createRuntime(wx,{dataMode:'local',localTestTools:true})},{client,session}=app.globalData;
 await client.call('profile.get');await client.call('space.create');const invite=(await client.call('invite.create')).data;
 session.selectUser('demo-b');await client.call('profile.get');await client.call('invite.accept',{token:invite.token});session.selectUser('demo-a');
 return {app,client,session,wx,saved,routes,previews};
}
const members=[{_id:'a',nickname:'小猪',avatarKind:'pig'},{_id:'b',nickname:'小兔',avatarKind:'rabbit'}],profile={...members[0],partnerAlias:'兔宝'};
test('timeline uses Singapore clock time, real authors and explicit backdate labels',()=>{
 const rows=timelineRows([{_id:'1',ownerId:'a',createdAt:Date.parse('2026-10-15T16:20:00Z'),recordDate:'2026-10-16',mood:'calm'},
 {_id:'2',ownerId:'b',createdAt:Date.parse('2026-10-16T02:00:00Z'),recordDate:'2026-10-15',mood:'miss'}],profile,members);
 assert.equal(rows[0]._id,'2');assert.equal(rows[0].authorName,'兔宝');assert.equal(rows[0].timelineTime,'补记');assert.equal(rows[0].recordedAtLabel,'补记于 2026/10/16 10:00');
 assert.equal(rows[1].timelineTime,'00:20');assert.equal(rows[1].backdated,false);assert.equal(rows[1].moodSymbol,'😌');
});
test('home only pages through today and calendar renders the same timeline records',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-10-16T02:00:00Z')});
 const s=await setup();await s.client.call('moment.create',{requestId:'old',text:'昨天',recordDate:'2026-10-15'});
 for(let i=0;i<23;i++)await s.client.call('moment.create',{requestId:'today'+i,text:'今天'+i});
 const page=home(s);await page.onShow();assert.equal(page.data.items.length,20);assert.ok(page.data.items.every(item=>item.text!=='昨天'));
 await page.onLoadMore();assert.equal(page.data.items.length,23);assert.equal(page.data.nextCursor,null);
 const calendar=bind(createMemoryPage(s.wx,()=>s.app));await calendar.onShow();await calendar.onDayMore();
 assert.deepEqual(page.data.items.map(item=>[item._id,item.timelineTime]),calendar.data.dayItems.map(item=>[item._id,item.timelineTime]));
});
test('home clears yesterday on return after UTC+8 midnight and opens calendar from history link',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-10-15T15:59:59Z')});
 const s=await setup();await s.client.call('moment.create',{requestId:'old',text:'昨晚'});const page=home(s);await page.onShow();assert.equal(page.data.items.length,1);page.onHide();
 t.mock.timers.tick(2000);await page.onShow();assert.equal(page.data.timelineDate,'2026-10-16');assert.equal(page.data.items.length,0);
 page.onOpenCalendar();assert.equal(s.routes.at(-1),'/pages/memories/index');
 const calendar=bind(createMemoryPage(s.wx,()=>s.app));calendar.setData({view:'gallery'});await calendar.onShow();assert.equal(calendar.data.view,'calendar');assert.equal(calendar.data.selectedDate,'2026-10-16');assert.equal(s.app.globalData.memoryCalendarDate,undefined);
});
test('calendar keeps both member moods when filtering only one member timeline',async()=>{
 const s=await setup(),date=today(Date.now());
 await s.client.call('moment.create',{requestId:'mine',mood:'calm'});s.session.selectUser('demo-b');await s.client.call('moment.create',{requestId:'partner',mood:'happy'});s.session.selectUser('demo-a');
 const page=bind(createMemoryPage(s.wx,()=>s.app));await page.onShow();await page.onOwner(tap({owner:'partner'}));
 assert.equal(page.data.dayItems.length,1);assert.deepEqual(page.data.dayMoods.map(item=>item.mood),['calm','happy']);
 const cell=page.data.cells.find(cell=>cell.date===date);assert.equal(cell.count,2);assert.deepEqual(cell.moods.map(item=>item.mood),['calm','happy']);
});
test('legacy combined symbols never get assigned to a person; incomplete daily fallback stays explicit',async()=>{
 const s=await setup();s.session.selectUser('demo-b');await s.client.call('moment.create',{requestId:'partner',mood:'miss'});s.session.selectUser('demo-a');
 for(let i=0;i<25;i++)await s.client.call('moment.create',{requestId:'mine'+i,mood:'calm'});
 const call=s.client.call;s.client.call=async(action,data)=>{const result=await call(action,data);if(action==='moment.calendar')result.data.days.forEach(day=>delete day.moods);return result;};
 const page=bind(createMemoryPage(s.wx,()=>s.app));await page.onShow();assert.equal(page.data.dayMoods[0].mood,'calm');assert.equal(page.data.dayMoods[1].mood,'');assert.equal(page.data.dayMoods[1].moodLabel,'待同步');
 await page.onDayMore();assert.equal(page.data.dayMoods[1].mood,'miss');
 assert.equal(dailyMoodRows({moodSymbol:'♡'},profile,members)[0].mood,'');
});
test('scrapbook keeps chronology, selected covers, month boundaries and letter layouts',()=>{
 const records=[{_id:'1',date:'2026-10-16',ownerId:'a',title:'信',text:'想你',photos:[]},
 {_id:'2',date:'2026-10-15',ownerId:'b',title:'旅行',coverMediaId:'cover',photos:[{_id:'first'},{_id:'cover'}]},
 {_id:'3',date:'2026-10-14',ownerId:'a',title:'晚霞',photos:[{_id:'3'}]},
 {_id:'4',date:'2026-09-01',ownerId:'b',title:'上个月',photos:[{_id:'4'}]}];
 const rows=galleryRows(records,profile,members);
 assert.deepEqual(rows.map(item=>item._id),['1','2','3','4']);assert.deepEqual(rows.map(item=>item.showMonth),[true,false,false,true]);
 assert.equal(rows[0].variant,'letter');assert.equal(rows[1].variant,'featured');assert.equal(rows[1].cover._id,'cover');assert.equal(rows[1].authorName,'兔宝');assert.equal(rows[3].variant,'featured');
 const appended=galleryRows(rows.slice(0,2).concat(records.slice(2)),profile,members);assert.deepEqual(appended.map(item=>item.variant),rows.map(item=>item.variant));
});
test('switching identity clears timeline, mood summaries and scrapbook identity before new reads resolve',async()=>{
 const s=await setup();await s.client.call('moment.create',{requestId:'mine',mood:'calm'});const page=bind(createMemoryPage(s.wx,()=>s.app));await page.onShow();assert.equal(page.data.dayMoods[0].mood,'calm');
 s.session.selectUser('demo-outsider');const call=s.client.call;let release;s.client.call=(action,data)=>action==='profile.get'?new Promise(resolve=>release=resolve):call(action,data);
 const pending=page.onShow();assert.deepEqual(page.data.dayMoods,[]);assert.equal(page.data.galleryTitle,'');assert.equal(page.data.dayItems.length,0);
 release(await call('profile.get'));await pending;assert.equal(page.data.space,null);
});
test('cloud calendar returns per-member moods across paired spaces and excludes outsiders',async()=>{
 const {setup,pair,ok}=require('./cloud-fixture.cjs');const s=setup();await pair(s);
 const a=await ok(s.A,'profile.get'),b=await ok(s.B,'profile.get');
 await ok(s.A,'moment.create',{requestId:'a',mood:'calm',recordDate:'2026-10-16'});await ok(s.B,'moment.create',{requestId:'b',mood:'miss',recordDate:'2026-10-16'});
 await ok(s.C,'profile.get');await ok(s.C,'space.create');await ok(s.C,'moment.create',{requestId:'c',mood:'sad',recordDate:'2026-10-16'});
 const day=(await ok(s.A,'moment.calendar',{month:'2026-10'})).days[0];assert.equal(day.count,2);assert.equal(day.moods.find(item=>item.ownerId===a._id).mood,'calm');assert.equal(day.moods.find(item=>item.ownerId===b._id).mood,'miss');
 assert.equal((await ok(s.C,'moment.calendar',{month:'2026-10'})).days[0].count,1);
});
