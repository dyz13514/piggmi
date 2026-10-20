const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler, userIdentity } = require('../cloudfunctions/piggymiApi/handler.js');
const { setup, ok, pair, clone } = require('./cloud-fixture.cjs');
test('cloud trusts only matching WeChat context and refuses payload impersonation', async () => {
  assert.throws(() => userIdentity({APPID:'other',OPENID:'A'},'test-app'),{code:'UNAUTHORIZED'});
  assert.throws(() => userIdentity({APPID:'test-app',OPENID:'A',SOURCE:'http'},'test-app'),{code:'UNAUTHORIZED'});
  assert.equal(userIdentity({APPID:'test-app',OPENID:'A',SOURCE:'wx_devtools'},'test-app'),userIdentity({APPID:'test-app',OPENID:'A',SOURCE:'wx_client'},'test-app'));
  const s = setup(); const a = await ok(s.A,'profile.get',{userId:'fake'});
  assert.equal(a._id,userIdentity({APPID:s.appId,OPENID:'A'},s.appId)); assert.equal(a._openid,undefined);
  const identity = await ok(s.A,'identity.get'); assert.equal(identity.watchOpenid,'A');
  const result = await s.A({ action:'__proto__' }); assert.equal(result.error.code,'UNKNOWN_ACTION');
  await ok(s.A,'profile.update',{nickname:'小猪',userId: 'B'}); assert.equal((await ok(s.B,'profile.get')).nickname,'新用户');
});
test('cloud invitations are atomic with concurrent partner acceptance and isolate private wishes', async () => {
  const s = setup(); for (const call of [s.A,s.B,s.C]) await ok(call,'profile.get');
  await ok(s.A,'space.create'); const invite = await ok(s.A,'invite.create');
  const accepted = await Promise.all([s.B({action:'invite.accept',data:{token:invite.token}}),s.C({action:'invite.accept',data:{token:invite.token}})]);
  assert.equal(accepted.filter(value=>value.ok).length,1); const partner = accepted[0].ok ? s.B : s.C, outsider = accepted[0].ok ? s.C : s.B;
  assert.equal((await ok(s.A,'space.get')).memberIds.length,2);
  const wish = await ok(s.A,'wish.create',{requestId:'private',title:'惊喜',note:'私密备注',kind:'mine',visibility:'private'});
  assert.equal((await ok(partner,'wish.list',{visibility:'private'})).items.length,0);
  assert.equal((await partner({action:'wish.get',data:{id:wish._id}})).error.code,'FORBIDDEN');
  assert.equal((await outsider({action:'wish.get',data:{id:wish._id}})).ok,false);
  assert.equal((await ok(s.A,'wish.create',{requestId:'private',title:'忽略重试修改',kind:'mine',visibility:'shared'}))._id,wish._id);
});
test('cloud scoped reads never load another couples content and concurrent countdown features serialize', async () => {
  const s = setup(); await pair(s);
  const foreign = s.callAs('foreign'); await ok(foreign,'profile.get'); await ok(foreign,'space.create');
  await ok(foreign,'wish.create',{requestId:'x',title:'other space',kind:'mine',visibility:'shared'});
  s.db.reads.length=0; assert.equal((await ok(s.A,'wish.list')).items.length,0);
  assert.equal(s.db.reads.some(value=>value.includes(userIdentity({APPID:s.appId,OPENID:'foreign'},s.appId))),false);
  const data = {title:'见面',targetDate:'2026-12-01'};
  const a=await ok(s.A,'countdown.create',{...data,requestId:'c1'}),b=await ok(s.B,'countdown.create',{...data,requestId:'c2'});
  const featured=await Promise.all([s.A({action:'countdown.feature',data:{id:a._id,featured:true}}),s.B({action:'countdown.feature',data:{id:b._id,featured:true}})]);
  assert.equal(featured.every(value=>value.ok),true);
  assert.equal((await ok(s.A,'countdown.list')).items.filter(value=>value.featured).length,2);
});
test('cloud photo registration rejects foreign paths and pending media, preserves cherished content and authorizes URLs', async () => {
  const s=setup(); await pair(s); const prepared=await ok(s.A,'media.prepare');
  assert.equal((await s.A({action:'media.complete',data:{id:prepared.id,fileID:'cloud://other.bucket/'+prepared.cloudPath}})).ok,false);
  assert.equal((await s.A({action:'moment.create',data:{requestId:'m',text:'',mediaIds:[prepared.id]}})).ok,false);
  const fileID='cloud://test-env.bucket/'+prepared.cloudPath;
  const photo=await ok(s.A,'media.complete',{id:prepared.id,fileID}); assert.ok(photo.path.startsWith('https://'));
  const moment=await ok(s.A,'moment.create',{requestId:'m',text:'日常',mediaIds:[prepared.id]});
  const memory=await ok(s.B,'moment.cherish',{id:moment._id}); await ok(s.A,'moment.delete',{id:moment._id});
  assert.equal((await ok(s.B,'memory.get',{id:memory._id})).photos[0].path,photo.path);
  assert.equal((await s.B({action:'memory.update',data:{id:memory._id,title:'旅行',date:'2026-12-01',text:'回忆',mediaIds:[prepared.id]}})).ok,true);
  assert.equal((await s.B({action:'media.complete',data:{id:prepared.id,fileID}})).ok,false);
});
test('cloud interaction recipient ACL is server derived; partner profiles omit personal aliases and openids', async () => {
  const s=setup(); await pair(s); await ok(s.A,'profile.alias',{alias:'仅我看到'});
  const sent=await ok(s.A,'interaction.send',{kind:'miss',requestId:'i',toId:'forged'});
  assert.equal(sent._openid,undefined); const stored=s.db.records.get('piggymi_interactions/'+sent._id); assert.equal(stored._openid,'B');
  assert.equal((await ok(s.A,'interaction.list')).items.length,0); assert.equal((await ok(s.B,'interaction.list')).unread,1);
  assert.equal((await s.A({action:'interaction.read',data:{id:sent._id}})).ok,false);
  await ok(s.B,'interaction.read',{id:sent._id}); assert.equal((await ok(s.B,'interaction.list')).unread,0);
  assert.equal(JSON.stringify(await ok(s.B,'space.get')).includes('仅我看到'),false);
});
test('failed cloud transaction leaves no partial space or user binding', async () => {
  const s=setup(); await ok(s.A,'profile.get');
  const before=clone([...s.db.records]);
  s.db.runTransaction=async callback=>{
    const transaction={collection:name=>({doc:id=>({get:async()=>({data:clone(s.db.records.get(name+'/'+id)||null)}),set:async()=>{throw Object.assign(Error('write failed'),{code:'TEST_WRITE_FAILED'});}})})};
    return callback(transaction);
  };
  assert.equal((await s.A({action:'space.create'})).error.code,'CLOUD_OPERATION_FAILED');
  assert.deepEqual([...s.db.records],before);
});
test('cloud daily calendar shares mood-only entries, keeps explicit date and gallery cover/order',async()=>{
 const s=setup();await pair(s);
 const daily=await ok(s.A,'moment.create',{requestId:'daily',mood:'miss',activity:'散步',recordDate:'2024-02-29'});
 assert.equal((await ok(s.B,'moment.get',{id:daily._id})).moodLabel,'想你');
 assert.equal((await ok(s.B,'moment.calendar',{month:'2024-02',owner:'partner'})).days[0].count,1);
 const prepared=[];
 for(let i=0;i<2;i++){const p=await ok(s.A,'media.prepare');await ok(s.A,'media.complete',{id:p.id,fileID:'cloud://test-env.bucket/'+p.cloudPath});prepared.push(p.id);}
 const memory=await ok(s.A,'memory.create',{requestId:'gallery',title:'旅行',date:'2024-02-29',text:'',mediaIds:prepared,coverMediaId:prepared[1]});
 await ok(s.A,'memory.update',{id:memory._id,mediaIds:prepared.slice().reverse(),coverMediaId:prepared[1]});
 const other=await ok(s.B,'memory.get',{id:memory._id});assert.equal(other.coverMediaId,prepared[1]);assert.equal(other.photos[0]._id,prepared[1]);assert.ok(other.photos[0].path.startsWith('https://'));
 await ok(s.C,'profile.get');await ok(s.C,'space.create');assert.equal((await ok(s.C,'moment.calendar',{month:'2024-02'})).days.length,0);
 assert.equal((await s.C({action:'memory.get',data:{id:memory._id}})).error.code,'FORBIDDEN');
});
test('cloud pairs two solo accounts atomically, keeps both spaces and revokes stale invitations', async () => {
  const s = setup();
  for (const call of [s.A, s.B]) { await ok(call, 'profile.get'); await ok(call, 'space.create'); }
  const invitation = await ok(s.A, 'invite.create'), old = await ok(s.B, 'space.get'), stale = await ok(s.B, 'invite.create');
  const before = JSON.stringify([...s.db.records]);
  assert.equal((await ok(s.B, 'invite.preview', { token: invitation.token })).status, 'ready');
  assert.equal(JSON.stringify([...s.db.records]), before);
  await ok(s.B, 'invite.accept', { token: invitation.token });
  assert.equal(s.db.records.has('piggymi_spaces/' + old._id), true);
  const mine = await ok(s.B, 'space.get'), theirs = await ok(s.A, 'space.get');
  assert.equal(mine._id, old._id); assert.equal(theirs._id !== old._id, true);
  assert.deepEqual([...mine.memberIds].sort(), [...theirs.memberIds].sort());
  assert.equal(s.db.records.get('piggymi_invitations/' + stale._id).status, 'revoked');
});
for (const kind of ['private wish', 'deleted moment', 'pending media']) test(`cloud keeps ${kind} when pairing instead of closing the old space`, async () => {
  const s = setup();
  for (const call of [s.A, s.B]) { await ok(call, 'profile.get'); await ok(call, 'space.create'); }
  const invitation = await ok(s.A, 'invite.create');
  if (kind === 'private wish') await ok(s.B, 'wish.create', { title: '保留私密', visibility: 'private', kind: 'mine', requestId: 'keep' });
  if (kind === 'deleted moment') { const moment = await ok(s.B, 'moment.create', { text: '保留', requestId: 'keep' }); await ok(s.B, 'moment.delete', { id: moment._id }); }
  if (kind === 'pending media') await ok(s.B, 'media.prepare');
  const mine = await ok(s.B, 'space.get');
  const preview = await ok(s.B, 'invite.preview', { token: invitation.token });
  assert.equal(preview.status, 'ready'); assert.equal(JSON.stringify(preview).includes('保留私密'), false);
  assert.equal((await s.B({ action: 'invite.accept', data: { token: invitation.token } })).ok, true);
  assert.equal(s.db.records.has('piggymi_spaces/' + mine._id), true);
  assert.equal((await ok(s.B, 'space.get'))._id, mine._id);
});
test('content created during pairing stays in its own space', async () => {
  const s = setup();
  for (const call of [s.A, s.B]) { await ok(call, 'profile.get'); await ok(call, 'space.create'); }
  const invitation = await ok(s.A, 'invite.create'), original = s.db.runTransaction;
  let inserted = false;
  s.db.runTransaction = async callback => {
    if (!inserted) { inserted = true; await ok(s.B, 'moment.create', { text: '刚写下的日常', requestId: 'race' }); }
    return original(callback);
  };
  const result = await s.B({ action: 'invite.accept', data: { token: invitation.token } });
  assert.equal(result.ok, true);
  assert.equal((await ok(s.B, 'moment.list')).items[0].text, '刚写下的日常');
  assert.equal((await ok(s.A, 'space.get')).memberIds.length, 2);
  assert.equal((await ok(s.A, 'moment.list')).items[0].text, '刚写下的日常');
});
test('paired accounts keep separate spaces and both see each others records', async () => {
  const s = setup(); await pair(s);
  const mine = await ok(s.A, 'space.get'), theirs = await ok(s.B, 'space.get');
  assert.notEqual(mine._id, theirs._id);
  assert.equal(mine.memberIds.length, 2); assert.equal(theirs.memberIds.length, 2);
  await ok(s.A, 'wish.create', { title: '我写下的', visibility: 'shared', kind: 'mine', requestId: 'a' });
  await ok(s.B, 'wish.create', { title: '对方写下的', visibility: 'shared', kind: 'mine', requestId: 'b' });
  const seenByA = (await ok(s.A, 'wish.list')).items.map(v => v.title).sort();
  const seenByB = (await ok(s.B, 'wish.list')).items.map(v => v.title).sort();
  assert.deepEqual(seenByA, ['对方写下的', '我写下的']);
  assert.deepEqual(seenByB, ['对方写下的', '我写下的']);
  assert.equal((await ok(s.A, 'wish.list', { visibility: 'private' })).items.length, 0);
});
test('unbinding hides partner records without deleting anything', async () => {
  const s = setup(); await pair(s);
  await ok(s.A, 'moment.create', { text: '我的日常', requestId: 'm1' });
  await ok(s.B, 'moment.create', { text: '对方的日常', requestId: 'm2' });
  const count = [...s.db.records.keys()].filter(key => key.startsWith('piggymi_moments/')).length;
  assert.equal((await s.A({ action: 'space.unbind', data: {} })).ok, true);
  assert.deepEqual((await ok(s.A, 'moment.list')).items.map(v => v.text), ['我的日常']);
  assert.deepEqual((await ok(s.B, 'moment.list')).items.map(v => v.text), ['对方的日常']);
  assert.equal([...s.db.records.keys()].filter(key => key.startsWith('piggymi_moments/')).length, count);
  assert.equal((await ok(s.A, 'space.get')).memberIds.length, 1);
  assert.equal((await ok(s.B, 'space.get')).memberIds.length, 1);
  assert.equal((await s.A({ action: 'interaction.send', data: { kind: 'miss', requestId: 'i' } })).error.code, 'PARTNER_REQUIRED');
  const rebound = await ok(s.A, 'invite.create');
  assert.equal((await ok(s.B, 'invite.accept', { token: rebound.token }))._id, (await ok(s.B, 'space.get'))._id);
  assert.deepEqual((await ok(s.A, 'moment.list')).items.map(v => v.text).sort(), ['对方的日常', '我的日常']);
});
for(const ending of ['space.unbind','profile.delete']) test(`a partners cherished photo memory stays with its author after ${ending}`,async()=>{
  const s=setup();await pair(s);
  const prepared=await ok(s.A,'media.prepare');
  await ok(s.A,'media.complete',{id:prepared.id,fileID:'cloud://test-env.bucket/'+prepared.cloudPath});
  const source=await ok(s.A,'moment.create',{requestId:'photo',text:'原始照片',mediaIds:[prepared.id]});
  const snapshot=await ok(s.B,'moment.cherish',{id:source._id});
  await ok(s.A,ending,ending==='profile.delete'?{confirm:true}:{});
  const kept=await ok(s.B,'memory.get',{id:snapshot._id});
  assert.equal(kept.ownerId,(await ok(s.B,'profile.get'))._id);
  assert.equal(kept.photos.length,1);assert.ok(kept.photos[0].path.startsWith('https://'));
  assert.equal((await ok(s.B,'memory.list')).items[0]._id,snapshot._id);
});
