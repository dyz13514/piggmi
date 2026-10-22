const test=require('node:test'),assert=require('node:assert/strict');
const {createRuntime}=require('../miniprogram/services/client');
const {createUpdateHub}=require('../miniprogram/services/update-hub');
const {createCloudRuntime}=require('../miniprogram/services/cloud-runtime');
const {setup:cloud,pair,ok}=require('./cloud-fixture.cjs');
async function local(){const storage=new Map(),platform={getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,structuredClone(v))};const runtime=createRuntime(platform,{dataMode:'local',localTestTools:true});await runtime.client.call('profile.get');await runtime.client.call('space.create');await runtime.client.read('profile.get');await runtime.client.read('space.get');return runtime;}
const data=async(c,a,p={})=>{const r=await c.call(a,p);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
test('saving cover, nickname and avatar preserves unrelated lists and updates canonical profile/space without a read',async()=>{
 const r=await local(),c=r.client;await data(c,'moment.create',{requestId:'nickname-record',text:'文字'});for(const a of ['moment.list','memory.list','wish.list'])await c.read(a);const count=c.stats.reads;
 await data(c,'space.cover',{patch:{title:'合照'}});assert.equal((await c.read('space.get')).data.wePage.title,'合照');
 await data(c,'profile.update',{nickname:'新名字'});await r.avatars.reset('rabbit');
 assert.equal((await c.read('profile.get')).data.avatarKind,'rabbit');assert.equal((await c.read('space.get')).data.members[0].nickname,'新名字');
 for(const a of ['moment.list','memory.list','wish.list'])await c.read(a);assert.equal((await c.read('moment.list')).data.items[0].ownerNickname,'新名字');assert.equal(c.stats.reads,count);
});
test('daily edits, comments, delete and cherish reconcile full lists and details while respecting owner and date filters',async()=>{
 const {client:c}=await local();const row=await data(c,'moment.create',{text:'原文',recordDate:'2026-10-18',requestId:'x'});
 for(const p of [{},{owner:'mine'},{owner:'partner'},{date:'2026-10-18'},{date:'2026-10-19'}])await c.read('moment.list',p);await c.read('moment.get',{id:row._id});await c.read('memory.list');let n=c.stats.reads;
 await data(c,'moment.update',{id:row._id,text:'改好',recordDate:'2026-10-19'});await data(c,'moment.comment',{id:row._id,text:'一句话'});
 assert.equal((await c.read('moment.list')).data.items[0].text,'改好');assert.equal((await c.read('moment.get',{id:row._id})).data.commentCount,1);
 assert.equal((await c.read('moment.list',{date:'2026-10-18'})).data.items.length,0);assert.equal((await c.read('moment.list',{date:'2026-10-19'})).data.items.length,1);assert.equal((await c.read('moment.list',{owner:'partner'})).data.items.length,0);
 const copy=await data(c,'moment.cherish',{id:row._id});assert.equal((await c.read('memory.list')).data.items[0]._id,copy._id);
 await data(c,'moment.delete',{id:row._id});assert.equal((await c.read('moment.list')).data.items.length,0);assert.equal(c.stats.reads,n);assert.equal(c.peek('moment.get',{id:row._id}),null);
});
test('wish visibility, category, pending and query filters move records correctly on save, partial pages still refresh',async()=>{
 const {client:c}=await local();let row=await data(c,'wish.create',{title:'一起吃饭',kind:'mine',visibility:'shared',category:'food',requestId:'w'});
 for(const p of [{},{visibility:'private'},{category:'food',query:'吃饭',pendingOnly:true},{query:'散步'}])await c.read('wish.list',p);const n=c.stats.reads;
 row=await data(c,'wish.update',{id:row._id,visibility:'private',title:'散步',status:'fulfilled'});
 assert.equal((await c.read('wish.list')).data.items.length,0);assert.equal((await c.read('wish.list',{visibility:'private'})).data.items[0].title,'散步');assert.equal((await c.read('wish.list',{category:'food',query:'吃饭',pendingOnly:true})).data.items.length,0);assert.equal(c.stats.reads,n);
 for(let i=0;i<21;i++)await data(c,'moment.create',{text:'记录'+i,requestId:'m'+i});const first=await c.read('moment.list');await c.read('moment.list',{cursor:first.data.nextCursor});
 await data(c,'moment.update',{id:first.data.items[0]._id,text:'改好'});assert.equal(c.peek('moment.list'),null);assert.equal(c.peek('moment.list',{cursor:first.data.nextCursor}),null);
});
test('own watcher echoes before/after response do not refetch; partner changes and skipped versions invalidate',async()=>{
 const s=cloud();await pair(s);let watch;const saved=new Map(),platform={getStorageSync:k=>saved.get(k),setStorageSync:(k,v)=>saved.set(k,v),cloud:{init(){},async callFunction({data}){const result=await s.A(data);if(data.action==='moment.update' && watch)watch.onChange({docs:[s.db.records.get('piggymi_users/'+r.session.currentUserId())]});return {result};},database(){return {collection(){return {where(){return {watch(options){watch=options;return {close(){}};}};}};}};}}};
 const r=createCloudRuntime(platform,{env:'test-env'});r.agreeToTerms();await r.login();await r.client.read('profile.get');await r.client.read('space.get');const stop=r.subscribeUpdates(()=>{});const snapshot=()=>watch.onChange({docs:[s.db.records.get('piggymi_users/'+r.session.currentUserId())]});snapshot();
 const row=await data(r.client,'moment.create',{text:'原文',requestId:'row'});snapshot();await r.client.read('moment.list');const n=r.client.stats.reads;
 await data(r.client,'moment.update',{id:row._id,text:'已修改'});snapshot();assert.equal((await r.client.read('moment.list')).data.items[0].text,'已修改');assert.equal(r.client.stats.reads,n);
 await ok(s.B,'moment.create',{text:'对方的新记录',requestId:'b'});snapshot();assert.equal(r.client.peek('moment.list'),null);await r.client.read('moment.list');
 // A missed partner write followed by our own write must not be swallowed by its last token.
 await ok(s.B,'moment.create',{text:'又一条',requestId:'b2'});await data(r.client,'moment.update',{id:row._id,text:'再改'});assert.equal(r.client.peek('moment.list'),null);
 stop();r.logout();
});
test('remote cover changes wait for manual refresh; unbinding still clears all content immediately',async()=>{
 const {client:c}=await local();let change;const hub=createUpdateHub({client:c,connect(fn){change=fn;return {close(){}};}});hub.observe({couple:1,space:1});hub.subscribe(()=>{});await c.read('moment.list');await data(c,'space.cover',{patch:{title:'留在本机'}});change({docs:[{_updates:{couple:2,space:1}}]});assert.equal(c.peek('space.get').data.wePage.title,'留在本机');change({docs:[{_updates:{couple:2,space:2}}]});assert.equal(c.peek('space.get'),null);assert.equal(c.peek('moment.list'),null);hub.reset();
});
test('manual refresh bypasses reconciled entries, expired lists are not revived and failures never seed false success',async()=>{
 let time=0;const {createReadClient}=require('../miniprogram/services/read-cache');let fail=false,calls=0;
 const c=createReadClient({async call(a){calls++;return fail ? {ok:false,error:{code:'CLOUD_CONNECTION_FAILED',message:'offline'}} : {ok:true,data:a==='moment.list' ? {items:[],nextCursor:null}:{_id:'m',ownerId:'a',text:'新',createdAt:1,recordDate:'2026-10-19',deletedAt:null}};}},{session:{currentUserId:()=> 'a'},now:()=>time});
 await c.read('moment.list');time=30001;await c.call('moment.create');assert.equal(c.peek('moment.list'),null);await c.read('moment.list');let n=calls;await c.read('moment.list',{}, {force:true});assert.equal(calls,n+1);fail=true;await c.call('moment.update',{id:'m'});assert.equal(c.peek('moment.list'),null);assert.equal(c.peek('moment.get',{id:'m'}),null);
});
test('cover/avatars hydrate media by ID and retain cross-account ownership checks',async()=>{
 const s=cloud();await pair(s);const prepared=await ok(s.A,'media.prepare');await ok(s.A,'media.complete',{id:prepared.id,fileID:`cloud://test-env.bucket/${prepared.cloudPath}`});s.db.reads.length=0;
 await ok(s.A,'space.cover',{patch:{coverMediaId:prepared.id}});assert.equal(s.db.reads.some(k=>k==='piggymi_media/query'),false);assert.equal(s.db.reads.filter(k=>k==='piggymi_media/'+prepared.id).length,1);
 assert.equal((await s.B({action:'space.cover',data:{patch:{coverMediaId:prepared.id}}})).ok,false);
 const avatar=await ok(s.A,'avatar.prepare');s.db.reads.length=0;const profile=await ok(s.A,'avatar.complete',{id:avatar.id,fileID:`cloud://test-env.bucket/${avatar.cloudPath}`});assert.match(profile.avatarPath,/https:/);assert.equal(s.db.reads.includes('piggymi_media/query'),false);assert.equal((await s.B({action:'avatar.complete',data:{id:avatar.id,fileID:`cloud://test-env.bucket/${avatar.cloudPath}`}})).ok,false);
});

test('wish status caches move records between unfinished, preparing and fulfilled views',async()=>{
 const {client:c}=await local();const row=await data(c,'wish.create',{title:'一起吃饭',kind:'mine',visibility:'shared',category:'food',requestId:'status-cache'});
 const filters=['pending','wanted','preparing','fulfilled','all'].map(status=>({status}));
 for(const p of filters)await c.read('wish.list',p);const reads=c.stats.reads;
 await data(c,'wish.update',{id:row._id,status:'preparing'});
 assert.equal((await c.read('wish.list',{status:'wanted'})).data.items.length,0);
 assert.equal((await c.read('wish.list',{status:'preparing'})).data.items.length,1);
 await data(c,'wish.update',{id:row._id,status:'fulfilled'});
 for(const status of ['pending','wanted','preparing'])assert.equal((await c.read('wish.list',{status})).data.items.length,0);
 for(const status of ['fulfilled','all'])assert.equal((await c.read('wish.list',{status})).data.items[0]._id,row._id);
 assert.equal(c.stats.reads,reads);
});
