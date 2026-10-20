const test=require('node:test'),assert=require('node:assert/strict');
const {createMemoryStore}=require('../miniprogram/data/local-store');
const {createActions}=require('../miniprogram/domain/actions');
const {makeIds,makeClock}=require('./helpers.cjs');
const {setup:cloud,pair,ok}=require('./cloud-fixture.cjs');
const {summary,monthDays}=require('../miniprogram/domain/period-calendar');
async function registeredPair(s){await pair(s);for(const [client,gender] of [[s.A,'female'],[s.B,'male']]){const p=await ok(client,'profile.get');await ok(client,'profile.update',{nickname:p.nickname,gender});}}
async function local(){const store=createMemoryStore(),clock=makeClock(Date.parse('2026-10-20T08:00:00Z')),deps={clock,ids:makeIds()},as=id=>createActions(store,{userId:id},deps);const A=as('a'),B=as('b'),C=as('c');for(const c of [A,B,C]){const p=await c.call('profile.get');await c.call('profile.update',{nickname:p.nickname,gender:c===B ? 'male':'female'});await c.call('space.create');}await B.call('invite.accept',{token:(await A.call('invite.create')).token});const relationId=(await A.call('space.get')).relationId;const save=(c,patch={})=>c.call('period.save',{startDate:'2026-10-18',endDate:null,note:'想休息一下',requestId:'r',relationId,...patch});return {store,clock,A,B,C,save,relationId};}
test('record owner can start, finish, edit and supplement; partner receives a read-only view and outsiders see no history',async()=>{
 const s=await local();let view=await s.save(s.A);assert.equal(view.people[0].active.day,3);assert.equal(view.days.find(d=>d.date==='2026-10-20').actual[0],'a');const row=view.people[0].records[0];
 const partner=await s.B.call('period.get');const shared=partner.people.find(p=>p.ownerId==='a');assert.equal(shared.canEdit,false);assert.equal(shared.records[0].note,'想休息一下');assert.equal(shared.records[0].canEdit,false);assert.equal((await s.C.call('period.get')).people.length,1);
 for(const action of ['period.save','period.delete'])await assert.rejects(s.B.call(action,{id:row._id,startDate:'2026-10-18',relationId:s.relationId}),{code:'FORBIDDEN'});
 view=await s.save(s.A,{id:row._id,endDate:'2026-10-20',note:'已经结束'});assert.equal(view.people[0].active,null);assert.equal(view.people[0].periodDays,3);
 await s.save(s.A,{startDate:'2026-09-19',endDate:'2026-09-22',requestId:'previous'});view=await s.A.call('period.get');assert.equal(view.people[0].prediction.startDate,'2026-11-16');assert.equal(view.people[0].cycleDays,29);
});
test('invalid/future/reversed/overlapping dates and malformed settings do not partially save',async()=>{
 const s=await local();await s.save(s.A);const before=s.store.read();for(const patch of [{startDate:'2026-10-21'},{startDate:'2026-02-30'},{endDate:'2026-10-17'},{endDate:'2026-10-21'},{endDate:false},{note:'x'.repeat(161)}])await assert.rejects(s.save(s.A,{...patch,requestId:'bad-'+JSON.stringify(patch)}));assert.deepEqual(s.store.read(),before);
 await assert.rejects(s.save(s.A,{startDate:'2026-10-19',endDate:'2026-10-20',requestId:'overlap'}),{code:'PERIOD_OVERLAP'});
 for(const cycleDays of [0,-1,366,1.5,'28',false])await assert.rejects(s.A.call('period.configure',{enabled:true,cycleDays,relationId:s.relationId}),{code:'INVALID_INPUT'});
 assert.deepEqual(s.store.read(),before);
});
test('replayed create does not duplicate or resurrect a removed record',async()=>{
 const s=await local(),view=await s.save(s.A),id=view.people[0].records[0]._id;await s.save(s.A);assert.equal(s.store.read().periods.length,1);await s.A.call('period.delete',{id,relationId:s.relationId});await assert.rejects(s.save(s.A),{code:'REQUEST_ALREADY_USED'});assert.equal(s.store.read().periods.filter(r=>r.deletedAt===null).length,0);
});
test('turning sharing off removes partner history and estimates while preserving owner history',async()=>{
 const s=await local();await s.save(s.A);await s.A.call('period.configure',{enabled:false,relationId:s.relationId});const partner=(await s.B.call('period.get')).people.find(p=>p.ownerId==='a');assert.equal(partner.enabled,false);assert.deepEqual(partner.records,[]);assert.equal(partner.active,null);assert.equal(partner.prediction,null);assert.equal(JSON.stringify(partner).includes('2026-10-18'),false);assert.equal((await s.A.call('period.get')).people[0].records.length,1);
});
test('unbind and re-pair revoke former partner; new partner estimates never use old hidden records',async()=>{
 const s=await local();let view=await s.save(s.A,{startDate:'2026-09-10',endDate:'2026-09-13'});const old=view.people[0].records[0]._id;await s.A.call('space.unbind');assert.equal((await s.B.call('period.get')).people.length,0);assert.equal((await s.A.call('period.get')).people[0].records.length,1);
 await s.C.call('invite.accept',{token:(await s.A.call('invite.create')).token});const relationId=(await s.A.call('space.get')).relationId;
 await assert.rejects(s.save(s.A,{startDate:'2026-10-18',requestId:'stale'}),{code:'FORBIDDEN'});
 await s.A.call('period.configure',{enabled:true,relationId});let partner=(await s.C.call('period.get')).people.find(p=>p.ownerId==='a');assert.deepEqual(partner.records,[]);assert.equal(partner.prediction,null);
 await s.save(s.A,{startDate:'2026-10-18',endDate:'2026-10-20',requestId:'new',relationId});partner=(await s.C.call('period.get')).people.find(p=>p.ownerId==='a');assert.equal(partner.records.length,1);assert.equal(partner.prediction.startDate,'2026-11-15');assert.equal(partner.cycleDays,28);
 await s.save(s.A,{id:old,startDate:'2026-09-10',endDate:'2026-09-14',note:'旧关系的私密历史',relationId});assert.equal(JSON.stringify(await s.C.call('period.get')).includes('旧关系'),false);
});
test('predictions require data, honor manual settings, stay estimated and handle leap-year/month boundaries',()=>{
 const now=Date.parse('2024-03-01T08:00:00Z');assert.equal(summary([],{},now).prediction,null);const a={_id:'a',startDate:'2024-01-31',endDate:'2024-02-03'},b={_id:'b',startDate:'2024-02-29',endDate:null};assert.equal(summary([a],{},now).prediction.startDate,'2024-02-28');assert.equal(summary([a,b],{},now).active.day,2);
 b.endDate='2024-03-01';const person={ownerId:'a',canEdit:true,enabled:true,records:[a,b],...summary([a,b],{},now)};assert.equal(person.prediction.startDate,'2024-03-29');const days=monthDays('2024-02',[person],now);assert.equal(days.length,29);assert.deepEqual(days.at(-1).actual,['a']);const march=monthDays('2024-03',[person],now);assert.deepEqual(march.find(d=>d.date==='2024-03-29').actual,[]);assert.deepEqual(march.find(d=>d.date==='2024-03-29').estimated,['a']);assert.equal(summary([a,b],{cycleDays:30,periodDays:5},now).prediction.endDate,'2024-04-03');
 assert.equal(summary([{...a,startDate:'2100-12-30',endDate:'2100-12-31'}],{cycleDays:28},Date.parse('2100-12-31T08:00:00Z')).prediction,null);
});
test('cloud events notify only current authorized pair, unrelated reads do not query period collection and no-op reads write nothing',async()=>{
 const s=cloud();await registeredPair(s);let space=await ok(s.A,'space.get'),relationId=space.relationId;const before=(await ok(s.B,'profile.get'))._updates || {};s.db.reads.length=0;await ok(s.A,'period.get');assert.equal(s.db.reads.includes('piggymi_periods/query'),false);
 const view=await ok(s.A,'period.save',{startDate:'2024-01-01',endDate:'2024-01-05',note:'记录',requestId:'cloud',relationId});const id=view.people[0].records[0]._id;assert.equal((await ok(s.B,'profile.get'))._updates.period,(before.period || 0)+1);assert.equal((await ok(s.B,'period.get')).people.find(p=>!p.canEdit).records[0]._id,id);
 const db=JSON.stringify([...s.db.records]);await ok(s.A,'period.get');assert.equal(JSON.stringify([...s.db.records]),db);
 s.db.reads.length=0;for(const a of ['profile.get','space.get','moment.list','weather.pair','wish.list'])await ok(s.A,a);assert.equal(s.db.reads.includes('piggymi_periods/query'),false);
 await ok(s.A,'period.configure',{enabled:false,relationId});const off=await ok(s.B,'period.get');assert.deepEqual(off.people.find(p=>!p.canEdit).records,[]);
 await ok(s.A,'period.delete',{id,relationId});assert.equal((await s.A({action:'period.save',data:{startDate:'2024-01-01',requestId:'cloud',relationId}})).error.code,'REQUEST_ALREADY_USED');
});
test('cloud concurrent start attempts cannot create overlapping rows; forged owner and user identifiers never edit partner data',async()=>{
 const s=cloud();await registeredPair(s);const relationId=(await ok(s.A,'space.get')).relationId;const results=await Promise.all(['one','two'].map(requestId=>s.A({action:'period.save',data:{startDate:'2024-01-01',endDate:null,requestId,relationId}})));assert.equal(results.filter(r=>r.ok).length,1);assert.equal(results.find(r=>!r.ok).error.code,'PERIOD_OVERLAP');const id=results.find(r=>r.ok).data.people[0].records[0]._id;
 assert.equal((await s.B({action:'period.save',data:{id,ownerId:results.find(r=>r.ok).data.people[0].ownerId,userId:'A',startDate:'2024-01-01',relationId}})).ok,false);
});
test('create request normalization is idempotent and account deletion removes only that owners period history',async()=>{
 const s=await local();await s.save(s.A,{requestId:'  same  '});await s.save(s.A,{requestId:'same'});assert.equal(s.store.read().periods.length,1);await s.B.call('profile.update',{nickname:'B',gender:'female'});await s.save(s.B,{requestId:'other'});await s.A.call('profile.delete',{confirm:true});assert.equal(s.store.read().periods.length,1);assert.equal(s.store.read().periods[0].ownerId,'b');assert.equal((await s.B.call('period.get')).people.length,1);
});
test('editing old relationship records sends no activity counter to a new partner',async()=>{
 const s=cloud();await registeredPair(s);const first=(await ok(s.A,'space.get')).relationId;const view=await ok(s.A,'period.save',{startDate:'2024-01-01',endDate:'2024-01-05',note:'旧关系',requestId:'old',relationId:first}),id=view.people[0].records[0]._id;
 await ok(s.A,'space.unbind');await ok(s.C,'profile.get');await ok(s.C,'profile.update',{nickname:'C',gender:'male'});await ok(s.C,'space.create');await ok(s.C,'invite.accept',{token:(await ok(s.A,'invite.create')).token});const relationId=(await ok(s.A,'space.get')).relationId;
 await ok(s.A,'period.configure',{enabled:true,relationId});const before=(await ok(s.C,'profile.get'))._updates;
 await ok(s.A,'period.save',{id,startDate:'2024-01-01',endDate:'2024-01-06',note:'只给自己保留',relationId});assert.deepEqual((await ok(s.C,'profile.get'))._updates,before);assert.equal(JSON.stringify(await ok(s.C,'period.get')).includes('只给自己保留'),false);
 await ok(s.A,'period.delete',{id,relationId});assert.deepEqual((await ok(s.C,'profile.get'))._updates,before);
});
