const test=require('node:test'),assert=require('node:assert/strict');
const {setup,ok,pair}=require('./cloud-fixture.cjs');
const {createMemoryStore}=require('../miniprogram/data/local-store');
const {createActions}=require('../miniprogram/domain/actions');
const {makeIds,makeClock}=require('./helpers.cjs');
const {today}=require('../miniprogram/domain/calendar');
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=';
async function local(){const store=createMemoryStore(),clock=makeClock(Date.parse('2026-10-19T15:59:59Z')),deps={clock,ids:makeIds()};const as=id=>createActions(store,{userId:id},deps);const A=as('a'),B=as('b'),C=as('c');for(const a of [A,B,C]){await a.call('profile.get');await a.call('space.create');}const invite=await A.call('invite.create');await B.call('invite.accept',{token:invite.token});return {A,B,C,store,clock};}
const letter=(extra={})=>({requestId:'letter',title:'以后读',text:'秘密正文',openDate:'2026-10-20',mediaIds:[],send:true,...extra});
test('shared cover uses field patches, mirrors both spaces, validates ownership and clears when unbinding',async()=>{
 const s=await setup();await pair(s);await ok(s.C,'profile.get');await ok(s.C,'space.create');
 const a=await ok(s.A,'media.prepare');await ok(s.A,'media.complete',{id:a.id,fileID:`cloud://test-env.bucket/${a.cloudPath}`});
 await Promise.all([ok(s.A,'space.cover',{patch:{title:'我们的合照'}}),ok(s.B,'space.cover',{patch:{memo:'下次一起看海'}})]);
 await ok(s.A,'space.cover',{patch:{coverMediaId:a.id}});
 for(const caller of [s.A,s.B]){const space=await ok(caller,'space.get');assert.equal(space.wePage.title,'我们的合照');assert.equal(space.wePage.memo,'下次一起看海');assert.match(space.wePage.coverPath,/https:\/\/files.test/);}
 await ok(s.A,'media.discard',{ids:[a.id]});assert.equal(s.db.records.get('piggymi_media/'+a.id).abandonedAt,undefined);
 assert.equal((await s.C({action:'space.cover',data:{patch:{coverMediaId:a.id}}})).ok,false);
 await ok(s.B,'space.cover',{patch:{title:'',memo:'',caption:'',memoTitle:'',footer:''}});assert.equal((await ok(s.A,'space.get')).wePage.title,'');
 await ok(s.A,'space.unbind');for(const caller of [s.A,s.B])assert.equal((await ok(caller,'space.get')).wePage.coverPath,'');
});
test('meeting item operations survive concurrent adds and checks; private wish references redact and parent deletion closes access',async()=>{
 const s=setup();await pair(s);const day=await ok(s.A,'countdown.create',{requestId:'day',title:'见面',targetDate:'2026-11-04'});
 const wish=await ok(s.A,'wish.create',{requestId:'wish',title:'秘密也别泄漏',note:'note',visibility:'shared',kind:'mine'});
 await Promise.all([ok(s.A,'meeting.add',{id:day._id,title:'吃饭',requestId:'a'}),ok(s.B,'meeting.add',{id:day._id,title:'散步',requestId:'b'})]);
 let result=await ok(s.A,'meeting.add',{id:day._id,wishId:wish._id,requestId:'w'});assert.equal(result.items.length,3);
 await ok(s.A,'meeting.add',{id:day._id,title:'重复',requestId:'a'});assert.equal((await ok(s.B,'meeting.get',{id:day._id})).items.length,3);
 await Promise.all(result.items.slice(0,2).map(i=>ok(s.B,'meeting.check',{id:day._id,itemId:i._id,done:true})));
 assert.equal((await ok(s.A,'meeting.get',{id:day._id})).items.filter(i=>i.done).length,2);
 await ok(s.A,'meeting.update',{id:day._id,itemId:result.items[2]._id,title:'计划里的说明'});assert.equal((await ok(s.A,'wish.get',{id:wish._id})).title,'秘密也别泄漏');
 await ok(s.A,'wish.update',{id:wish._id,title:'不能看到的新标题',visibility:'private'});
 result=await ok(s.B,'meeting.get',{id:day._id});assert.equal(result.items[2].title,'原心愿已不可用');assert.equal(JSON.stringify(result).includes('不能看到'),false);
 const raw=await ok(s.B,'countdown.get',{id:day._id});assert.equal(raw.plan,undefined);
 assert.equal((await s.B({action:'meeting.remove',data:{id:day._id,itemId:result.items[0]._id}})).ok,false);
 await ok(s.A,'countdown.delete',{id:day._id});assert.equal((await s.B({action:'meeting.get',data:{id:day._id}})).ok,false);
});
test('letters keep drafts and private photos secret, unlock at server UTC+8 midnight, freeze and cherish idempotently',async()=>{
 const {A,B,C,store,clock}=await local();const media=await A.call('letterPhoto.add',{encoded:PNG,requestId:'photo'});
 const draft=await A.call('letter.save',letter({send:false,mediaIds:[media._id]}));
 assert.deepEqual((await B.call('letter.list')).items,[]);assert.equal((await B.call('letter.summary')).ready,0);
 await assert.rejects(B.call('letter.get',{id:draft._id}),{code:'FORBIDDEN'});
 const sent=await A.call('letter.save',letter({id:draft._id,mediaIds:[media._id]}));
 const locked=await B.call('letter.get',{id:sent._id,now:Date.parse('2099-01-01')});
 for(const key of ['text','photos','mediaIds','encoded','path','recipientId'])assert.equal(key in locked,false,key);
 assert.equal(JSON.stringify(await B.call('letter.list')).includes(PNG),false);
 await assert.rejects(B.call('letter.open',{id:sent._id}),{code:'LETTER_LOCKED'});await assert.rejects(C.call('letter.get',{id:sent._id}),{code:'FORBIDDEN'});
 clock.advance(1000);assert.equal((await B.call('letter.summary')).ready,1);
 const opened=await B.call('letter.open',{id:sent._id});assert.equal(opened.text,'秘密正文');assert.equal(opened.photos[0].encoded,PNG);
 assert.equal((await B.call('letter.summary')).ready,0);
 await assert.rejects(A.call('letter.save',letter({id:sent._id,text:'改掉'})),{code:'LETTER_FIXED'});
 await assert.rejects(A.call('letter.withdraw',{id:sent._id}),{code:'LETTER_FIXED'});
 const saved=await B.call('letter.cherish',{id:sent._id});assert.deepEqual(await B.call('letter.cherish',{id:sent._id}),saved);
 assert.equal((await B.call('memory.get',{id:saved._id})).photos[0].encoded,PNG);
 await A.call('space.unbind');await assert.rejects(B.call('letter.get',{id:sent._id}),{code:'FORBIDDEN'});assert.equal((await A.call('letter.get',{id:sent._id})).text,'秘密正文');
 assert.equal((await B.call('memory.get',{id:saved._id})).text,'秘密正文');
 const invite=await A.call('invite.create');await C.call('invite.accept',{token:invite.token});assert.deepEqual((await C.call('letter.list')).items,[]);
 assert.equal(store.read().letters.length,1);
});
test('cloud envelopes omit all attachment identifiers; private media cannot be repurposed by complete; drafts do not notify partner',async()=>{
 const s=setup();await pair(s);const a=await ok(s.A,'profile.get'),b=await ok(s.B,'profile.get');
 const media=await ok(s.A,'letterPhoto.add',{encoded:PNG,requestId:'photo'});
 const openDate=today(Date.now()+3*86400000);
 const draft=await ok(s.A,'letter.save',letter({send:false,openDate,mediaIds:[media._id]}));
 assert.deepEqual((await ok(s.B,'profile.get'))._updates,b._updates);
 assert.equal((await ok(s.B,'letter.list')).items.length,0);
 const sent=await ok(s.A,'letter.save',letter({id:draft._id,openDate,mediaIds:[media._id]}));
 const response=await ok(s.B,'letter.get',{id:sent._id});for(const secret of [PNG,media._id,'秘密正文','letter-private:'])assert.equal(JSON.stringify(response).includes(secret),false);
 assert.equal((await s.B({action:'letter.save',data:letter({id:sent._id,openDate})})).ok,false);
 assert.equal((await s.A({action:'media.complete',data:{id:media._id,fileID:'cloud://test-env.x/undefined'}})).ok,false);
 await ok(s.A,'media.discard',{ids:[media._id]});assert.equal(s.db.records.get('piggymi_media/'+media._id).abandonedAt,undefined);
 const same=await ok(s.A,'letter.save',letter({openDate,mediaIds:[media._id]}));assert.equal(same._id,sent._id);
 await ok(s.A,'letter.withdraw',{id:sent._id});assert.equal((await ok(s.B,'letter.list')).items.length,0);
 await ok(s.A,'space.unbind');const invite=await ok(s.A,'invite.create');await ok(s.B,'invite.accept',{token:invite.token});assert.equal((await ok(s.B,'letter.list')).items.length,0);
});
test('revisit only returns readable old content, excludes mood-only and today, deduplicates cherished moments and handles deletion',async()=>{
 const {A,B,C,clock}=await local();const moment=await A.call('moment.create',{requestId:'old',text:'往年的今天',recordDate:'2025-10-19'});
 await B.call('moment.cherish',{id:moment._id});await A.call('moment.setMood',{mood:'happy',date:'2025-10-18'});
 await A.call('moment.create',{requestId:'now',text:'今天'});await C.call('moment.create',{requestId:'outsider',text:'外人',recordDate:'2025-10-19'});
 let value=await B.call('revisit.pick',{seen:[]});assert.equal(value.total,1);assert.equal(value.anniversary,true);assert.equal(value.record._id,moment._id);
 value=await B.call('revisit.pick',{seen:[moment._id]});assert.equal(value.restarted,true);
 await A.call('moment.delete',{id:moment._id});value=await B.call('revisit.pick',{seen:[]});assert.equal(value.kind,'memory');assert.equal(value.record.text,'往年的今天');
 await B.call('memory.delete',{id:value.record._id});assert.equal((await B.call('revisit.pick',{})).record,null);
});
test('cover and letter schemas reject invalid data without partial writes',async()=>{
 const {A,store}=await local();const before=store.read();
 await assert.rejects(A.call('space.cover',{patch:{title:'😀'.repeat(21)}}),{code:'INVALID_INPUT'});
 await assert.rejects(A.call('letterPhoto.add',{encoded:'https://bad',requestId:'bad'}),{code:'INVALID_INPUT'});
 await assert.rejects(A.call('letter.save',letter({mediaIds:['guess']})),{code:'FORBIDDEN'});
 assert.deepEqual(store.read(),before);
});
test('stale relation guards reject saving a former partner draft into a new relationship; failed create replay remains idempotent',async()=>{
 const {A,B,C,store}=await local();const relation=(await A.call('space.get')).relationId;
 const created=await A.call('letter.save',letter({relationId:relation}));
 await A.call('space.unbind');const invite=await A.call('invite.create');await C.call('invite.accept',{token:invite.token});
 await assert.rejects(A.call('letter.save',letter({requestId:'new',relationId:relation})),{code:'FORBIDDEN'});
 await assert.rejects(A.call('space.cover',{patch:{title:'旧草稿'},relationId:relation}),{code:'FORBIDDEN'});
 assert.equal((await A.call('letter.save',letter({relationId:relation})))._id,created._id);assert.equal(store.read().letters.length,1);
});
test('meeting validates active-item limit, author editing and character limits',async()=>{
 const {A,B}=await local();const day=await A.call('countdown.create',{requestId:'limit',title:'见面',targetDate:'2026-11-01'});
 for(let i=0;i<20;i++)await A.call('meeting.add',{id:day._id,title:'项目'+i,requestId:'p'+i});
 await assert.rejects(A.call('meeting.add',{id:day._id,title:'更多',requestId:'overflow'}),{code:'INVALID_INPUT'});
 let result=await A.call('meeting.get',{id:day._id});await assert.rejects(B.call('meeting.update',{id:day._id,itemId:result.items[0]._id,title:'别人的'}),{code:'FORBIDDEN'});
 await A.call('meeting.remove',{id:day._id,itemId:result.items[0]._id});await assert.rejects(A.call('meeting.add',{id:day._id,title:'😀'.repeat(81),requestId:'long'}),{code:'INVALID_INPUT'});
 await A.call('meeting.add',{id:day._id,title:'😀'.repeat(80),requestId:'max'});assert.equal((await A.call('meeting.get',{id:day._id})).items.length,20);
});
test('cherished letter gallery pages bound private image payload and preserve all records through cursors',async()=>{
 const {A,B,clock}=await local(),mediaIds=[];
 for(let i=0;i<3;i++)mediaIds.push((await A.call('letterPhoto.add',{encoded:'/9j/'+'A'.repeat(219996),requestId:'large'+i}))._id);
 const letters=[];for(let i=0;i<3;i++)letters.push(await A.call('letter.save',letter({requestId:'largeLetter'+i,mediaIds})));
 clock.advance(1000);for(const r of letters)await B.call('letter.cherish',{id:r._id});
 let cursor,seen=[];do{const result=await B.call('memory.list',{cursor});assert.ok(JSON.stringify(result).length<1000000);seen.push(...result.items.map(i=>i._id));cursor=result.nextCursor;}while(cursor);
 assert.equal(new Set(seen).size,3);
});
