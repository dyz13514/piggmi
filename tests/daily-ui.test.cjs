const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {createRuntime}=require('../miniprogram/services/client');
const {createEditPage}=require('../miniprogram/services/journal-pages');
const {createMemoryPage,monthGrid}=require('../miniprogram/services/memory-calendar');
const feedback=require('../miniprogram/services/feedback'),invites=require('../miniprogram/services/invite-state');
function bind(value) {return {...value,data:JSON.parse(JSON.stringify(value.data)),setData(data){Object.assign(this.data,data);}};}
function nativePage(name,s) {let value;const file=path.resolve('miniprogram/pages',name,'index.js');vm.runInNewContext(fs.readFileSync(file,'utf8'),{Page:page=>value=page,wx:s.wx,getApp:()=>s.app,require:name=>require(path.resolve(path.dirname(file),name))});return bind(value);}
async function setup(pair=true) {
 const storage=new Map(),routes=[],vibrations=[];
 const wx={getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,JSON.parse(JSON.stringify(v))),removeStorageSync:k=>storage.delete(k),navigateTo:v=>routes.push(v.url),redirectTo:v=>routes.push(v.url),switchTab:v=>routes.push(v.url),navigateBack:()=>routes.push('back'),vibrateShort:v=>vibrations.push(v),showToast(){},chooseMedia:opts=>opts.success({tempFiles:[{tempFilePath:'/tmp/one.png'},{tempFilePath:'/tmp/two.png'}]}),getFileSystemManager:()=>({saveFile:opts=>opts.success({savedFilePath:'wxfile://saved/'+opts.tempFilePath.split('/').pop()}),removeSavedFile:opts=>opts.success({})})};
 const app={globalData:{...createRuntime(wx,{dataMode:'local',localTestTools:true}),dataMode:'local'}},{client,session}=app.globalData;
 await client.call('profile.get');if(pair){await client.call('space.create');const invite=(await client.call('invite.create')).data;session.selectUser('demo-b');await client.call('profile.get');await client.call('invite.accept',{token:invite.token});session.selectUser('demo-a');}
 return {wx,app,client,session,routes,vibrations,storage};
}
const event=dataset=>({currentTarget:{dataset}}),input=value=>({detail:{value}});
test('calendar grid uses Monday start, leap dates and highlights selected/today independently',()=>{
 const cells=monthGrid('2024-02',[{date:'2024-02-29',count:25,moodSymbol:'♡'}],'2024-02-29',Date.parse('2024-02-01T00:00:00Z'));
 assert.equal(cells.length,35);assert.equal(cells[0].blank,true);assert.equal(cells[3].day,1);assert.equal(cells.find(c=>c.day===1).today,true);assert.equal(cells.find(c=>c.day===29).count,25);assert.equal(cells.find(c=>c.day===29).selected,true);
});
test('daily editor keeps mood/activity/date on failed save and returns after saving once',async()=>{
 const s=await setup(),page=bind(createEditPage('moment',s.wx,()=>s.app));page.onLoad({date:'2024-02-29'});await page.onShow();page.onMood(event({mood:'miss'}));page.onActivity(input('散步'));
 const call=s.client.call;s.client.call=(action,data)=>action==='moment.create'?Promise.resolve({ok:false,error:{message:'断网'}}):call(action,data);
 await page.onSave();page.onHide();await page.onShow();assert.equal(page.data.mood,'miss');assert.equal(page.data.date,'2024-02-29');assert.equal(page.data.activity,'散步');
 s.client.call=call;await page.onSave();assert.equal(s.routes.at(-1),'back');const record=(await s.client.call('moment.list')).data.items[0];assert.equal(record.recordDate,'2024-02-29');
});
test('calendar filters shared entries and backdate opens editor; gallery uses chosen cover and order',async()=>{
 const s=await setup(),editor=bind(createEditPage('memory',s.wx,()=>s.app));editor.onLoad({});await editor.onShow();await editor.onAddPhotos();const ids=editor.data.photos.map(p=>p._id);editor.onTitleInput(input('旅行'));editor.onCover(event({id:ids[1]}));editor.onMovePhoto(event({id:ids[1],step:'-1'}));await editor.onSave();
 const page=bind(createMemoryPage(s.wx,()=>s.app));await page.onShow();assert.equal(page.data.view,'calendar');await page.onView(event({view:'gallery'}));assert.equal(page.data.items[0].cover._id,ids[1]);assert.equal(page.data.items[0].photos[0]._id,ids[1]);
 await page.onView(event({view:'calendar'}));await s.client.call('moment.create',{requestId:'daily',activity:'运动',recordDate:'2024-02-29'});await page.onDay(event({date:'2024-02-29'}));assert.equal(page.data.dayItems.length,1);
 await page.onOwner(event({owner:'partner'}));assert.equal(page.data.dayItems.length,0);
 const openings=[];page.selectComponent=id=>String(id).replace('#','')==='create-entry'?{onOpen:()=>openings.push({kind:page.data.view==='calendar'?'moment':'memory',date:page.data.selectedDate})}:null;
 page.onCreate();assert.deepEqual(openings,[{kind:'moment',date:'2024-02-29'}]);assert.equal(s.routes.at(-1),'back');
});
test('calendar ignores results after page hides and failed month request retains previous selection',async()=>{
 const s=await setup(),page=bind(createMemoryPage(s.wx,()=>s.app));await page.onShow();const prior=page.data.month,call=s.client.call;
 s.client.call=(action,data)=>action==='moment.calendar'?Promise.resolve({ok:false,error:{message:'断网'}}):call(action,data);await page.onMonth(event({step:1}));assert.equal(page.data.month,prior);assert.equal(page.data.error,'断网');
 let finish;s.client.call=(action,data)=>action==='moment.calendar'?new Promise(resolve=>finish=resolve):call(action,data);const pending=page.onMonth(event({step:1}));page.onHide();finish({ok:true,data:{days:[]}});await pending;assert.equal(page.data.month,prior);
});
test('home checkin handoff opens a separate calendar layer and switching back restores daily records',async()=>{
 const s=await setup(),date=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 const project=(await s.client.call('checkin.create',{title:'喝水',requestId:'water'})).data.items[0];
 await s.client.call('checkin.set',{habitId:project._id,completed:true});await s.client.call('moment.create',{requestId:'daily',text:'今天的日常',recordDate:date});
 s.app.globalData.memoryCalendarDate=date;s.app.globalData.memoryCalendarSection='checkins';
 const page=bind(createMemoryPage(s.wx,()=>s.app));await page.onShow();assert.equal(page.data.recordSection,'checkins');assert.equal(page.data.dayItems.length,0);
 const cell=page.data.cells.find(value=>value.date===date);assert.equal(cell.habitMine,1);assert.equal(cell.habitPartner,0);assert.equal(cell.count,1);
 await page.onRecordSection(event({section:'daily'}));assert.equal(page.data.dayItems.length,1);assert.equal(page.data.cells.find(value=>value.date===date).habitMine,undefined);
 await page.onRecordSection(event({section:'checkins'}));assert.equal(page.data.dayItems.length,0);assert.equal(page.data.dayMoods.length,0);page.onHide();
});
test('haptics throttle and unsupported hardware never throws; preferences persist separately',()=>{
 const storage=new Map(),calls=[];const wx={getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),vibrateShort:v=>calls.push(v)};
 assert.equal(feedback.touch(wx,1000),true);assert.equal(feedback.touch(wx,1100),false);assert.equal(feedback.touch(wx,1300),true);assert.equal(calls[0].type,'light');
 feedback.savePreferences(wx,{motion:false,haptics:false});assert.equal(feedback.touch(wx,2000),false);assert.deepEqual(feedback.preferences(wx),{motion:false,haptics:false});
 assert.equal(feedback.touch({}),false);assert.equal(feedback.touch({vibrateShort(){throw Error('unsupported');}}),false);
});
test('share opens invite preview without binding and explicit confirmation joins same invitation',async()=>{
 const s=await setup(false);await s.client.call('space.create');const invite=(await s.client.call('invite.create')).data;
 const card=invites.share(invite);assert.ok(card.path.includes(encodeURIComponent(invite.token)));assert.ok(!card.title.includes('测试账号'));
 s.session.selectUser('demo-b');const page=nativePage('join',s);page.onLoad({token:invite.token});await page.onShow();assert.equal(page.data.preview.inviterNickname,'测试账号 A');assert.equal((await s.client.call('space.get')).data,null);
 await page.onConfirmJoin();assert.equal((await s.client.call('space.get')).data.memberIds.length,2);assert.equal(invites.pending(s.app,s.wx),'');
});
test('optional profile setup preserves a pending invitation; legacy account skips onboarding',async()=>{
 const s=await setup(false);await s.client.call('space.create');const invite=(await s.client.call('invite.create')).data;s.session.selectUser('demo-b');s.app.globalData.dataMode='cloud';
 const join=nativePage('join',s);join.onLoad({token:invite.token});await join.onShow();assert.equal(s.routes.length,0);assert.equal(join.data.profile.onboardingComplete,false);assert.equal((await s.client.call('space.get')).data,null);
 const welcome=nativePage('welcome',s);welcome.onLoad({});await welcome.onShow();welcome.onEnter();welcome.onNickname(input('小兔'));welcome.onGender({currentTarget:{dataset:{gender:'female'}}});await welcome.onSave();assert.equal(s.routes.at(-1),'/pages/join/index');assert.equal((await s.client.call('profile.get')).data.onboardingComplete,true);
 const resumed=nativePage('join',s);resumed.onLoad({});await resumed.onShow();assert.equal(resumed.data.previewToken,invite.token);assert.equal(resumed.data.profile.nickname,'小兔');
 const legacy={globalData:{dataMode:'cloud',client:{call:async action=>({ok:true,data:action==='profile.get'?{_id:'old',nickname:'原账号'}:null})},session:{currentUserId:()=> 'old'}}};
 const old=nativePage('join',{...s,app:legacy});old.onLoad({});await old.onShow();assert.equal(old.data.profile._id,'old');
});
test('warm invitation replaces older token; expired and malformed cached state is ignored',async()=>{
 const s=await setup(false);invites.remember(s.app,s.wx,'old');const page=nativePage('join',s);page.onLoad({});invites.remember(s.app,s.wx,'new');await page.onShow();assert.equal(page.data.token,'new');
 s.app.globalData.pendingInvite={token:'expired',savedAt:Date.now()-86400001};assert.equal(invites.pending(s.app,s.wx),'');assert.equal(invites.remember(s.app,s.wx,{}),'');
});
test('welcome retains nickname and blocks completing while avatar picker is pending',async()=>{
 const s=await setup(false);s.app.globalData.dataMode='cloud';let selected;s.wx.chooseMedia=options=>{selected=options;};
 const page=nativePage('welcome',s);page.onLoad({});await page.onShow();page.onEnter();page.onNickname(input('小兔'));
 page.onGender(event({gender:'female'}));const picking=page.onChooseAvatar();page.onHide();await page.onShow();assert.equal(page.data.busy,true);await page.onSave();assert.equal((await s.client.call('profile.get')).data.onboardingComplete,false);
 selected.fail({errMsg:'chooseMedia:fail cancel'});await picking;assert.equal(page.data.nickname,'小兔');assert.equal(page.data.busy,false);await page.onSave();assert.equal((await s.client.call('profile.get')).data.onboardingComplete,true);
});
test('cancel invitation clears cached token so unbound home does not reopen it',async()=>{
 const s=await setup(false);invites.remember(s.app,s.wx,'token');const page=nativePage('join',s);page.onLoad({});page.onCancelInvite();assert.equal(invites.pending(s.app,s.wx),'');assert.equal(s.routes.at(-1),'/pages/index/index');
});

test('calendar edits its selected historical mood while preserving today, partner and owner filter',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-10-20T03:00:00Z')});
 const s=await setup(),date='2026-10-19';
 const past=(await s.client.call('moment.setMood',{date,mood:'calm'})).data;
 await s.client.call('moment.setMood',{mood:'happy'});
 s.session.selectUser('demo-b');await s.client.call('moment.setMood',{date,mood:'miss'});s.session.selectUser('demo-a');
 const page=bind(createMemoryPage(s.wx,()=>s.app));await page.onShow();await page.onDay(event({date}));await page.onOwner(event({owner:'partner'}));
 page.onMoodOpen(event({owner:'demo-b'}));assert.equal(page.data.moodSheet,false);
 page.onMoodOpen(event({owner:'demo-a'}));assert.equal(page.data.moodDate,date);assert.equal(page.data.myMood,'calm');
 await page.onMoodPick(event({mood:'sad'}));assert.equal(page.data.moodSheet,false);assert.equal(page.data.selectedDate,date);assert.equal(page.data.owner,'partner');
 assert.deepEqual(page.data.dayMoods.map(item=>item.mood),['sad','miss']);assert.equal(page.data.dayItems.every(item=>item.ownerId==='demo-b'),true);
 assert.equal((await s.client.call('moment.get',{id:past._id})).data.mood,'sad');assert.equal((await s.client.call('moment.calendar',{month:'2026-10'})).data.days.find(day=>day.date==='2026-10-20').moods[0].mood,'happy');
 page.onMoodOpen(event({owner:'demo-a'}));await page.onCustomMoodSave({detail:{mood:'custom',customMood:{type:'emoji',emoji:'🥹',label:'补记'}}});
 assert.equal(page.data.dayMoods[0].customMood.emoji,'🥹');assert.equal((await s.client.call('moment.get',{id:past._id})).data.customMood.emoji,'🥹');page.onHide();
});
test('calendar adds a missing past mood, rejects future editing and keeps failed drafts',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-10-20T03:00:00Z')});
 const s=await setup(),page=bind(createMemoryPage(s.wx,()=>s.app));await page.onShow();await page.onDay(event({date:'2026-10-18'}));
 assert.equal(page.data.dayMoods[0].editable,true);page.onMoodOpen(event({owner:'demo-a'}));
 const call=s.client.call;s.client.call=async(action,data)=>action==='moment.setMood'?{ok:false,error:{message:'保存失败'}}:call(action,data);
 await page.onMoodPick(event({mood:'tired'}));assert.equal(page.data.moodSheet,true);assert.equal(page.data.moodDate,'2026-10-18');assert.equal(page.data.error,'保存失败');
 s.client.call=call;await page.onMoodPick(event({mood:'tired'}));assert.equal(page.data.dayMoods[0].mood,'tired');
 await page.onDay(event({date:'2026-10-21'}));assert.equal(page.data.dayMoods[0].editable,false);page.onMoodOpen(event({owner:'demo-a'}));assert.equal(page.data.moodSheet,false);page.onHide();
});
test('calendar mood editor clears across account changes and ignores save results after hiding',async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-10-20T03:00:00Z')});
 const s=await setup(),page=bind(createMemoryPage(s.wx,()=>s.app));await page.onShow();await page.onDay(event({date:'2026-10-19'}));page.onMoodOpen(event({owner:'demo-a'}));
 s.session.selectUser('demo-b');await page.onShow();assert.equal(page.data.moodSheet,false);assert.equal(page.data.myCustomMood,null);
 page.onMoodOpen(event({owner:'demo-b'}));const call=s.client.call;let finish;
 s.client.call=(action,data)=>action==='moment.setMood'?new Promise(resolve=>finish=resolve):call(action,data);
 const task=page.onMoodPick(event({mood:'happy'}));while(!finish)await new Promise(resolve=>setImmediate(resolve));page.onHide();finish({ok:true,data:{}});await task;
 assert.equal(page.data.dayMoods[0].mood,'');assert.equal(page.data.busy,false);
});
