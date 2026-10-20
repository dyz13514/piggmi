const test=require('node:test'),assert=require('node:assert/strict');
const {createMemoryStore}=require('../miniprogram/data/local-store');
const {createActions}=require('../miniprogram/domain/actions');
const {makeClock,makeIds}=require('./helpers.cjs');
const {setup:cloud,pair,ok}=require('./cloud-fixture.cjs');
async function setup(){
 const store=createMemoryStore(),clock=makeClock(Date.parse('2026-10-20T08:00:00Z')),deps={clock,ids:makeIds()},A=createActions(store,{userId:'a'},deps),B=createActions(store,{userId:'b'},deps),C=createActions(store,{userId:'c'},deps);
 for(const client of [A,B,C]){await client.call('profile.get');await client.call('space.create');}
 await B.call('invite.accept',{token:(await A.call('invite.create')).token});
 const relationId=(await A.call('space.get')).relationId;
 const gender=(client,value)=>client.call('profile.update',{nickname:client===A ? '女方':'伴侣',gender:value});
 const save=(patch={})=>A.call('period.save',{relationId,kind:'period',startDate:'2026-10-01',endDate:'2026-10-05',requestId:'period',...patch});
 const own=view=>view.people.find(p=>p.ownerId==='a');
 return {store,clock,A,B,C,relationId,gender,save,own};
}
test('registration is explicit; male and unregistered clients cannot forge any health write',async()=>{
 const s=await setup();assert.equal((await s.A.call('profile.get')).gender,'');let v=await s.A.call('period.get');assert.equal(v.registrationRequired,true);assert.deepEqual(v.people,[]);
 await assert.rejects(s.save(),{code:'GENDER_REQUIRED'});
 await assert.rejects(s.A.call('profile.update',{nickname:'A',gender:'anything'}),{code:'INVALID_INPUT'});
 await assert.rejects(s.A.call('profile.update',{nickname:'A',completeOnboarding:true}),{code:'GENDER_REQUIRED'});
 await s.gender(s.A,'female');await s.gender(s.B,'male');const row=s.own(await s.save()).records[0];
 for(const action of ['period.save','period.configure','period.delete'])await assert.rejects(s.B.call(action,{id:row._id,gender:'female',ownerId:'a',userId:'a',enabled:true,startDate:'2026-10-01',requestId:'forged',relationId:s.relationId}),{code:'FORBIDDEN'});
 v=await s.B.call('period.get');assert.equal(v.people.length,1);assert.equal(v.people[0].ownerId,'a');assert.equal(v.people[0].canEdit,false);assert.equal(v.people[0].settings,null);
 await s.gender(s.A,'male');assert.deepEqual((await s.B.call('period.get')).people,[]);assert.deepEqual((await s.A.call('period.get')).people,[]);assert.equal(s.store.read().periods.length,1);
 await s.gender(s.A,'female');assert.equal(s.own(await s.A.call('period.get')).enabled,false);assert.equal(s.own(await s.A.call('period.get')).records.length,1);
});
test('actual period and ovulation ranges coexist and are editable independently; estimates never create records',async()=>{
 const s=await setup();await s.gender(s.A,'female');await s.gender(s.B,'male');let p=s.own(await s.save({startDate:'2026-10-01',endDate:null}));assert.equal(p.prediction.startDate,'2026-10-29');assert.equal(p.active.day,20);
 let v=await s.save({kind:'ovulation',startDate:'2026-10-14',endDate:'2026-10-16',requestId:'ovulation'});p=s.own(v);assert.equal(p.records.length,2);assert.equal(p.active.startDate,'2026-10-01');assert.equal(p.recordedOvulation.startDate,'2026-10-14');assert.equal(p.prediction.startDate,'2026-10-28');assert.equal(p.prediction.ovulationDate,'2026-11-11');
 const day=v.days.find(d=>d.date==='2026-10-15');assert.deepEqual(day.actual,['a']);assert.deepEqual(day.ovulationActual,['a']);assert.deepEqual(day.ovulationEstimated,[]);
 const actual=p.records.find(r=>r.kind==='period'),ovulation=p.records.find(r=>r.kind==='ovulation');
 v=await s.save({id:actual._id,endDate:'2026-10-06'});assert.equal(s.own(v).periodDays,6);assert.equal(s.own(v).prediction.endDate,'2026-11-02');
 await assert.rejects(s.save({kind:'ovulation',startDate:'2026-10-16',endDate:'2026-10-17',requestId:'overlap'}),{code:'PERIOD_OVERLAP'});
 v=await s.save({id:ovulation._id,kind:'ovulation',startDate:'2026-10-15',endDate:'2026-10-16'});assert.equal(s.own(v).prediction.startDate,'2026-10-29');assert.equal(s.own(v).records.find(r=>r._id===actual._id).endDate,'2026-10-06');
 const partner=(await s.B.call('period.get')).people[0];assert.deepEqual(partner.prediction,s.own(v).prediction);assert.equal(partner.records.find(r=>r.kind==='ovulation').endDate,'2026-10-16');assert.equal(s.store.read().periods.length,2);
});
test('manual estimates stay separate, reject stale drafts and rebase on actual start/end/ovulation changes',async()=>{
 const s=await setup();await s.gender(s.A,'female');await s.gender(s.B,'male');let p=s.own(await s.save());const id=p.records[0]._id;
 const adjust=prediction=>s.A.call('period.configure',{enabled:true,relationId:s.relationId,predictionBasis:p.prediction.basis,prediction});
 p=s.own(await adjust({startDate:'2026-10-30',endDate:'2026-11-03',ovulationDate:'2026-10-17'}));assert.equal(p.prediction.source,'adjusted');assert.equal(p.records[0].startDate,'2026-10-01');
 p=s.own(await s.save({id,note:'只改备注'}));assert.equal(p.prediction.source,'adjusted');const oldBasis=p.prediction.basis;
 p=s.own(await s.save({id,startDate:'2026-10-02',endDate:'2026-10-07'}));assert.equal(p.prediction.source,'default');assert.equal(p.prediction.startDate,'2026-10-30');assert.equal(p.prediction.endDate,'2026-11-04');
 await assert.rejects(s.A.call('period.configure',{enabled:true,relationId:s.relationId,predictionBasis:oldBasis,prediction:{startDate:'2026-10-31',endDate:'2026-11-05',ovulationDate:'2026-10-18'}}),{code:'CONCURRENT_UPDATE'});
 p=s.own(await s.save({kind:'ovulation',startDate:'2026-10-16',endDate:null,requestId:'ovu'}));assert.equal(p.prediction.source,'ovulation');assert.equal(p.prediction.startDate,'2026-10-30');assert.equal(p.records.find(r=>r.kind==='ovulation').endDate,'2026-10-16');
 p=s.own(await adjust({startDate:'2026-11-01',endDate:'2026-11-06',ovulationDate:'2026-11-15'}));assert.equal(p.prediction.source,'adjusted');
 s.clock.advance(20*86400000);p=s.own(await s.save({startDate:'2026-11-03',endDate:null,requestId:'next'}));assert.equal(p.active.startDate,'2026-11-03');assert.equal(p.cycleDays,32);assert.equal(p.ovulationLeadDays,18);assert.equal(p.prediction.startDate,'2026-12-05');assert.equal(p.prediction.ovulationDate,'2026-11-17');assert.notEqual(p.prediction.source,'adjusted');
});
test('fixed settings and reset are editable, while deleting ovulation restores a period-based forecast',async()=>{
 const s=await setup();await s.gender(s.A,'female');await s.save();let p=s.own(await s.A.call('period.configure',{enabled:true,relationId:s.relationId,cycleDays:30,periodDays:4,ovulationLeadDays:12}));assert.equal(p.prediction.startDate,'2026-10-31');assert.equal(p.prediction.ovulationDate,'2026-10-19');
 p=s.own(await s.save({kind:'ovulation',startDate:'2026-10-16',endDate:null,requestId:'ovu'}));assert.equal(p.prediction.startDate,'2026-10-28');assert.equal(p.prediction.endDate,'2026-10-31');
 p=s.own(await s.A.call('period.delete',{id:p.recordedOvulation.id,relationId:s.relationId}));assert.equal(p.prediction.startDate,'2026-10-31');
 p=s.own(await s.A.call('period.configure',{enabled:true,relationId:s.relationId,predictionBasis:p.prediction.basis,prediction:{startDate:'2026-11-01',endDate:'2026-11-04',ovulationDate:'2026-10-20'}}));assert.equal(p.prediction.source,'adjusted');
 p=s.own(await s.A.call('period.configure',{enabled:true,relationId:s.relationId,resetPrediction:true}));assert.equal(p.prediction.startDate,'2026-10-31');assert.equal(p.prediction.source,'manual');
});
test('new partners cannot derive dates or manual estimates based on hidden cycles',async()=>{
 const s=await setup();await s.gender(s.A,'female');await s.gender(s.B,'male');await s.gender(s.C,'male');await s.save({startDate:'2026-09-02',endDate:'2026-09-06'});await s.A.call('space.unbind');await s.C.call('invite.accept',{token:(await s.A.call('invite.create')).token});const relationId=(await s.A.call('space.get')).relationId;
 let p=s.own(await s.save({startDate:'2026-10-01',endDate:'2026-10-05',requestId:'new',relationId}));assert.equal(p.cycleDays,29);
 await s.A.call('period.configure',{enabled:true,relationId,predictionBasis:p.prediction.basis,prediction:{startDate:'2026-11-02',endDate:'2026-11-06',ovulationDate:'2026-10-20'}});
 const shared=(await s.C.call('period.get')).people[0];assert.equal(shared.records.length,1);assert.equal(shared.cycleDays,28);assert.equal(shared.prediction.startDate,'2026-10-29');assert.notEqual(shared.prediction.source,'adjusted');assert.equal(JSON.stringify(shared).includes('2026-09'),false);
});
test('legacy records remain menstrual records after explicit gender registration',async()=>{
 const s=await setup();await s.gender(s.A,'female');await s.save();const old=s.store.read();delete old.users.find(u=>u._id==='a').gender;delete old.periods[0].kind;const store=createMemoryStore(old),client=createActions(store,{userId:'a'},{clock:s.clock,ids:makeIds()});assert.equal((await client.call('period.get')).registrationRequired,true);await client.call('profile.update',{nickname:'A',gender:'female'});assert.equal((await client.call('period.get')).people[0].records[0].kind,'period');
});
test('cloud gender change revokes partner health access and emits a period update without reading health history',async()=>{
 const s=cloud();await pair(s);await ok(s.A,'profile.update',{nickname:'A',gender:'female'});await ok(s.B,'profile.update',{nickname:'B',gender:'male'});const relationId=(await ok(s.A,'space.get')).relationId;
 await ok(s.A,'period.save',{startDate:'2024-01-01',endDate:'2024-01-05',requestId:'one',relationId});assert.equal((await ok(s.B,'period.get')).people[0].records.length,1);
 const before=(await ok(s.B,'profile.get'))._updates.period;s.db.reads.length=0;await ok(s.A,'profile.update',{nickname:'A',gender:'male'});assert.equal(s.db.reads.includes('piggymi_periods/query'),false);assert.equal((await ok(s.B,'profile.get'))._updates.period,before+1);
 s.db.reads.length=0;assert.deepEqual((await ok(s.B,'period.get')).people,[]);assert.equal(s.db.reads.includes('piggymi_periods/query'),false);assert.equal((await s.B({action:'period.configure',data:{enabled:true,gender:'female',relationId}})).error.code,'FORBIDDEN');
});
test('ongoing period remains editable when browsing a future month after many ovulation records',async()=>{
 const s=await setup();await s.gender(s.A,'female');await s.save({startDate:'2026-09-01',endDate:null});
 for(let day=2;day<=23;day++)await s.save({kind:'ovulation',startDate:'2026-09-'+String(day).padStart(2,'0'),endDate:null,requestId:'ovu-'+day});
 const p=s.own(await s.A.call('period.get',{month:'2026-12'}));assert.equal(p.active.startDate,'2026-09-01');assert.equal(p.records.some(r=>r._id===p.active.id),true);
});
