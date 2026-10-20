const test=require('node:test');
const assert=require('node:assert/strict');
const {createCloudMedia}=require('../miniprogram/services/cloud-media');
const {chooseEditorPhotos,hasUnfinishedPhotos,mediaIds}=require('../miniprogram/services/editor-photo-upload');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(count=5) {
  let sequence=0,active=true,inFlight=0,peak=0;
  const jobs=[],calls=[],snapshots=[];
  const files=Array.from({length:count},(_,i)=>({tempFilePath:`/photo-${i}.jpg`,size:100}));
  const platform={chooseMedia:o=>o.success({tempFiles:files}),getImageInfo:o=>o.success({width:100,height:100}),getFileSystemManager:()=>({getFileInfo:o=>o.success({size:100})}),cloud:{uploadFile(o){
    inFlight++;peak=Math.max(peak,inFlight);let progress;
    const job={path:o.filePath,progress:p=>progress && progress({progress:p}),finish(fail=false){inFlight--;fail ? o.fail(Error('offline')) : o.success({fileID:`cloud://test.bucket/${o.cloudPath}`});}};
    jobs.push(job);return {onProgressUpdate(fn){progress=fn;}};
  }}};
  const client={async call(action,data){calls.push({action,data});if(action==='media.prepare')return {ok:true,data:{id:`media-${++sequence}`,cloudPath:`photo/${sequence}.jpg`}};if(action==='media.complete')return {ok:true,data:{_id:data.id,path:`https://cloud/${data.id}`}};return {ok:true,data:true};}};
  const media=createCloudMedia({platform,client,session:{currentUserId:()=> 'user-a',version:()=>1}});
  return {media,jobs,calls,snapshots,files,active:()=>active,leave(){active=false;},peak:()=>peak,inFlight:()=>inFlight};
}
test('local previews precede uploads; the two-worker queue preserves selection order and reports real progress',async()=>{
  const s=setup();const pending=s.media.photos.choose(5,s.active,{onChange:rows=>s.snapshots.push(rows)});
  await tick();assert.equal(s.snapshots[0].length,5);assert.ok(s.snapshots[0].every(row=>row.uploadState==='queued' && row.path.startsWith('/photo-')));
  assert.equal(s.jobs.length,2);assert.equal(s.peak(),2);
  s.jobs[1].progress(43);assert.equal(s.snapshots.at(-1)[1].progress,43);
  s.jobs[1].finish();await tick();assert.equal(s.jobs.length,3);assert.equal(s.snapshots.at(-1)[1].uploadState,'ready');
  s.jobs[0].finish();await tick();assert.equal(s.jobs.length,4);
  s.jobs[3].finish();await tick();assert.equal(s.jobs.length,5);
  s.jobs[2].finish();s.jobs[4].finish();const rows=await pending;
  assert.deepEqual(rows.map(row=>row.path),s.files.map(file=>file.tempFilePath));
  assert.ok(rows.every(row=>row.uploadState==='ready' && row.progress===100));assert.equal(s.peak(),2);
});
test('failed photo can be retried alone without discarding or retransmitting successful siblings',async()=>{
  const s=setup(2);const page={data:{photos:[],coverMediaId:''},setData(patch){Object.assign(this.data,patch);}};
  const pending=chooseEditorPhotos(page,{photos:s.media.photos},2,s.active);
  await tick();s.jobs[0].finish();s.jobs[1].finish(true);await pending;
  assert.equal(page.data.photos[0].uploadState,'ready');assert.equal(page.data.photos[1].uploadState,'failed');
  assert.equal(hasUnfinishedPhotos(page),true);assert.deepEqual(mediaIds(page.data.photos),['media-1']);
  assert.deepEqual(s.calls.filter(c=>c.action==='media.discard').map(c=>c.data.ids),[['media-2']]);
  const ready=page.data.photos[0];const failed=page.data.photos[1];page.data.coverMediaId=failed._id;
  const retry=chooseEditorPhotos(page,{photos:s.media.photos},0,s.active,failed._id);
  await tick();assert.equal(s.jobs.length,3);assert.equal(s.jobs[2].path,failed.path);s.jobs[2].finish();await retry;
  assert.deepEqual(page.data.photos[0],ready);assert.equal(hasUnfinishedPhotos(page),false);
  assert.equal(page.data.coverMediaId,'media-3');assert.deepEqual(mediaIds(page.data.photos),['media-1','media-3']);
});
test('leaving during parallel uploads prevents new jobs and callbacks and abandons prepared IDs',async()=>{
  const s=setup(4);const pending=s.media.photos.choose(4,s.active,{onChange:rows=>s.snapshots.push(rows)});
  await tick();const events=s.snapshots.length;s.leave();s.jobs[0].finish();s.jobs[1].finish();assert.deepEqual(await pending,[]);
  assert.equal(s.jobs.length,2);assert.equal(s.snapshots.length,events);
  assert.deepEqual(s.calls.filter(c=>c.action==='media.discard').flatMap(c=>c.data.ids).sort(),['media-1','media-2']);
  assert.equal(s.calls.filter(c=>c.action==='media.complete').length,0);
});
test('session generation changes stop old uploads even if the same user logs back in',async()=>{
  const s=setup(2);let version=1;const media=createCloudMedia({platform:{getImageInfo:o=>o.success({width:100,height:100}),getFileSystemManager:()=>({getFileInfo:o=>o.success({size:100})}),cloud:{uploadFile(o){version++;return Promise.resolve({fileID:'cloud://test.bucket/x'});}}},client:{async call(action){return {ok:true,data:action==='media.prepare' ? {id:'m',cloudPath:'x'} : true};}},session:{currentUserId:()=> 'same',version:()=>version}});
  const rows=await media.photos.choose(2,()=>true,{files:s.files,onChange:()=>{}});assert.deepEqual(rows,[]);
});
test('canceling selection preserves the draft and the local adapter remains compatible',async()=>{
  const page={data:{photos:[{_id:'old',path:'/old'}]},setData(patch){Object.assign(this.data,patch);}};
  await chooseEditorPhotos(page,{photos:{choose:async()=>[]}},9,()=>true);assert.deepEqual(page.data.photos,[{_id:'old',path:'/old'}]);
  await chooseEditorPhotos(page,{photos:{choose:async()=>[{_id:'local',path:'/local'}]}},8,()=>true);assert.deepEqual(mediaIds(page.data.photos),['old','local']);
});
test('controlled transfer waves fall from five sequential waves to three with a two-worker queue',async()=>{
  async function waves(progressive){const s=setup();let done=false;const pending=s.media.photos.choose(5,s.active,progressive ? {onChange:()=>{}} : {}).then(()=>done=true);let wave=0,finished=0;while(!done){await tick();if(s.jobs.length>finished){const current=s.jobs.slice(finished);finished=s.jobs.length;wave++;current.forEach(job=>job.finish());}}await pending;return wave;}
  assert.equal(await waves(false),5);assert.equal(await waves(true),3);
});
test('both routed editor controllers reject save with failed draft IDs before any cloud write',()=>{
  const {createEditPage}=require('../miniprogram/services/journal-pages');
  const {createWishEditPage}=require('../miniprogram/services/wish-editor');
  for(const controller of [createEditPage('moment',{},()=>{throw Error('cloud accessed');}),createEditPage('memory',{},()=>{throw Error('cloud accessed');}),createWishEditPage({},()=>{throw Error('cloud accessed');})]){
    const page={...controller,data:{...controller.data,canEdit:true,photos:[{_id:'upload-1-0',path:'/draft',uploadState:'failed'}]},setData(patch){Object.assign(this.data,patch);}};
    page.onSave();assert.match(page.data.error,/重试或移除/);
  }
});
