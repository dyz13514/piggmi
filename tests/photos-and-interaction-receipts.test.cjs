const test=require('node:test'),assert=require('node:assert/strict');
const {setup,pair,ok}=require('./cloud-fixture.cjs');
const {preparePhoto}=require('../miniprogram/services/photo-processing');
const {hapticSequence}=require('../miniprogram/services/feedback');
async function photo(s,caller=s.A){
  const draft=await ok(caller,'media.prepare');
  return ok(caller,'media.complete',{id:draft.id,fileID:`cloud://${s.env}.bucket/${draft.cloudPath}`});
}
const wish=(mediaIds,visibility='private')=>({title:'一张参考图',note:'',kind:'mine',visibility,requestId:'photo-wish',mediaIds});
test('private wish photos remain hidden from partner lists, guessed detail IDs, and attachment reuse',async()=>{
  const s=setup();await pair(s);const image=await photo(s),record=await ok(s.A,'wish.create',wish([image._id]));
  assert.equal(record.photos.length,1);assert.match(record.photos[0].path,/^https:\/\/files.test/);
  assert.deepEqual((await ok(s.B,'wish.list',{visibility:'private'})).items,[]);
  assert.equal((await s.B({action:'wish.get',data:{id:record._id}})).error.code,'FORBIDDEN');
  assert.equal((await s.B({action:'wish.create',data:{...wish([image._id],'shared'),requestId:'stolen'}})).error.code,'FORBIDDEN');
  assert.equal(JSON.stringify(await ok(s.B,'wish.list',{visibility:'shared'})).includes(image._id),false);
  await ok(s.A,'wish.update',{id:record._id,status:'preparing'});
  assert.equal((await ok(s.A,'wish.get',{id:record._id})).photos.length,1);
  assert.equal((await s.A({action:'wish.update',data:{id:record._id,visibility:'shared'}})).error.code,'PUBLIC_CONFIRMATION_REQUIRED');
  await ok(s.A,'wish.update',{id:record._id,visibility:'shared',confirmPublic:true});
  assert.equal((await ok(s.B,'wish.get',{id:record._id})).photos.length,1);
  await ok(s.A,'space.unbind');
  assert.equal((await s.B({action:'wish.get',data:{id:record._id}})).error.code,'FORBIDDEN');
});
test('saved wish photos survive editor cleanup and attachment limits are enforced on the server',async()=>{
  const s=setup();await pair(s);const images=[];for(let i=0;i<4;i++)images.push(await photo(s));
  assert.equal((await s.A({action:'wish.create',data:wish(images.map(value=>value._id))})).error.code,'INVALID_INPUT');
  const record=await ok(s.A,'wish.create',wish([images[0]._id]));
  await ok(s.A,'media.discard',{ids:[images[0]._id]});
  assert.equal(s.db.records.get('piggymi_media/'+images[0]._id).abandonedAt,undefined);
  await ok(s.A,'wish.update',{id:record._id,mediaIds:[]});await ok(s.A,'media.discard',{ids:[images[0]._id]});
  assert.equal(typeof s.db.records.get('piggymi_media/'+images[0]._id).abandonedAt,'number');
});
test('collecting one envelope acknowledges its backlog but leaves later interactions unread',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-10-16T15:00:00Z')});
  const s=setup();await pair(s);let anchor;
  for(let i=0;i<4;i++){anchor=await ok(s.A,'interaction.send',{kind:i%2 ? 'hug' : 'miss',requestId:'receipt-'+i});t.mock.timers.tick(3000);}
  const newer=await ok(s.A,'interaction.send',{kind:'hug',requestId:'newer'});
  assert.equal((await s.A({action:'interaction.collect',data:{id:anchor._id}})).error.code,'FORBIDDEN');
  const receipt=await ok(s.B,'interaction.collect',{id:anchor._id});assert.equal(receipt.readCount,4);
  const pending=await ok(s.B,'interaction.list');assert.equal(pending.unread,1);assert.equal(pending.items[0]._id,newer._id);
  assert.equal((await ok(s.B,'interaction.collect',{id:anchor._id})).readCount,0);
});
test('photo compression fits the long edge and checks actual output bytes before accepting',async()=>{
  const calls=[],sizes=new Map([['original',4*1024*1024]]);
  const platform={getFileSystemManager:()=>({getFileInfo:opts=>opts.success({size:sizes.get(opts.filePath)})}),getImageInfo:opts=>opts.success({width:4000,height:3000}),compressImage:opts=>{calls.push(opts);const path='compressed-'+calls.length;sizes.set(path,calls.length===1 ? 700*1024 : 420*1024);opts.success({tempFilePath:path});}};
  const result=await preparePhoto(platform,{tempFilePath:'original',size:1});
  assert.equal(result.size,420*1024);assert.equal(calls.length,2);assert.equal(calls[0].compressedWidth,1600);assert.equal(calls[0].compressedHeight,1200);
  sizes.set('original',21*1024*1024);await assert.rejects(preparePhoto(platform,{tempFilePath:'original'}),{code:'MEDIA_TOO_LARGE'});
  assert.equal(calls.length,2);
});
test('oversized compressed photos are rejected and a cancelled operation never returns an upload candidate',async()=>{
  let active=true;
  const platform={getFileSystemManager:()=>({getFileInfo:opts=>opts.success({size:2*1024*1024})}),getImageInfo:opts=>opts.success({width:3000,height:2000}),compressImage:opts=>opts.success({tempFilePath:'still-large'})};
  await assert.rejects(preparePhoto(platform,{tempFilePath:'original'}),{code:'MEDIA_TOO_LARGE'});
  platform.compressImage=opts=>{active=false;opts.success({tempFilePath:'ignored'});};
  assert.equal(await preparePhoto(platform,{tempFilePath:'original'},{active:()=>active}),null);
});
test('bounded haptic sequences stop on cancellation, backgrounding, or preference changes',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:10000});let visible=true,count=0,enabled=true;
  const platform={getStorageSync:()=>({haptics:enabled}),vibrateShort:()=>count++};
  const stop=hapticSequence(platform,[0,320,720,1160],()=>visible);
  t.mock.timers.tick(1);assert.equal(count,1);t.mock.timers.tick(349);assert.equal(count,2);visible=false;t.mock.timers.tick(400);assert.equal(count,2);
  stop();visible=true;t.mock.timers.tick(1000);assert.equal(count,2);
  enabled=false;hapticSequence(platform,[0,320],()=>visible);t.mock.timers.tick(500);assert.equal(count,2);
});
