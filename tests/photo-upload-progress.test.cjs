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
  return {media,client,platform,jobs,calls,snapshots,files,active:()=>active,leave(){active=false;},peak:()=>peak,inFlight:()=>inFlight};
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
test('moment, memory and wish drafts accept edits through upload progress and save the latest text once ready', async () => {
  const {createEditPage} = require('../miniprogram/services/journal-pages');
  const {createWishEditPage} = require('../miniprogram/services/wish-editor');
  for (const kind of ['moment','memory','wish']) {
    const calls = [];
    let release, progress;
    const state = {
      session:{currentUserId:()=>'author'},
      photos:{choose(count, active, options) {
        progress = options.onChange;
        return new Promise(resolve=>{release=resolve;});
      }},
      client:{async call(action, data) {
        calls.push({action,data});
        return {ok:true,data:{mediaIds:data.mediaIds}};
      }}
    };
    const app = ()=>({globalData:state}), wx = {navigateBack(){}};
    const editor = kind==='wish' ? createWishEditPage(wx,app) : createEditPage(kind,wx,app);
    const page = {...editor,data:{...editor.data,canEdit:true,date:'2026-12-06'},draftUserId:'author',setData(patch){Object.assign(this.data,patch);}};
    const pending = page.onAddPhotos();
    page.onHide(); page.onShow();
    assert.equal(page.data.busy,false);
    assert.equal(page.data.photoBusy,true);
    const input = {detail:{value:'照片上传时写下的文字'}};
    if (kind==='wish') page.onNoteInput(input); else page.onTextInput(input);
    progress([{_id:'pending',uploadState:'uploading',progress:42}]);
    await page.onSave();
    assert.equal(calls.length,0);
    const rows = [{_id:'photo',uploadState:'ready'}];
    progress(rows);release(rows);await pending;
    await page.onSave();
    assert.equal(calls.length,1);
    assert.equal(calls[0].data[kind==='wish' ? 'note':'text'],input.detail.value);
    assert.deepEqual(calls[0].data.mediaIds,['photo']);
  }
});

function editorFor(s,kind='moment') {
  const state={session:{currentUserId:()=> 'user-a', version:()=>1},photos:s.media.photos};
  const app=()=>({globalData:state});
  const platform={chooseLocation:o=>o.success({name:'海边',address:'海滨路',latitude:1,longitude:2})};
  const editor=kind==='wish' ? require('../miniprogram/services/wish-editor').createWishEditPage(platform,app)
    : require('../miniprogram/services/journal-pages').createEditPage(kind,platform,app);
  return {...editor,draftUserId:'user-a',data:{...editor.data,canEdit:true},setData(v){Object.assign(this.data,v);}};
}
const event=dataset=>({currentTarget:{dataset}});

test('map, cover, reordering and two independent retries survive out of order completion',async()=>{
  const s=setup(3),p=editorFor(s,'memory');
  const initial=p.onAddPhotos();await tick();
  assert.equal(p.data.photoBusy,true);assert.equal(p.data.photoPicking,false);
  s.jobs[0].finish(true);s.jobs[1].finish(true);await tick();
  const [a,b,c]=p.data.photos;
  const one=p.onAddPhotos(event({retry:a._id})),two=p.onAddPhotos(event({retry:b._id}));
  await p.onAddPhotos(event({retry:a._id}));await tick();
  assert.equal(s.jobs.length,4);assert.equal(s.peak(),2);
  p.onCover(event({id:p.data.photos[1]._id}));
  p.onMovePhoto(event({id:c._id,step:-1}));
  await p.onChooseLocation();assert.equal(p.data.locationName,'海边');
  p.onTextInput({detail:{value:'最新草稿'}});
  s.jobs[3].finish();await tick();
  assert.equal(s.jobs.length,5);s.jobs[4].finish();await Promise.all([one,two]);
  assert.equal(p.data.photoBusy,true);assert.equal(p.data.coverMediaId,'media-5');
  s.jobs[2].finish();await initial;
  assert.deepEqual(mediaIds(p.data.photos),['media-4','media-3','media-5']);
  assert.equal(p.data.photoBusy,false);assert.equal(p.data.photoFailed,false);
  assert.equal(p.data.text,'最新草稿');assert.equal(p.data.locationAddress,'海滨路');
  assert.equal(s.peak(),2);
});

test('overlapping additions share two slots, removals never resurrect or start queued transfers',async()=>{
  const s=setup(3),p=editorFor(s);
  const first=p.onAddPhotos();await tick();
  const second=p.onAddPhotos();await tick();
  assert.equal(p.data.photos.length,6);assert.equal(s.jobs.length,2);
  for(const id of [p.data.photos[0]._id,p.data.photos[2]._id])p.onRemovePhoto(event({id}));
  s.jobs[0].finish();s.jobs[1].finish();await tick();
  s.jobs[2].finish();s.jobs[3].finish();await tick();s.jobs[4].finish();
  await Promise.all([first,second]);
  assert.equal(s.peak(),2);assert.equal(s.jobs.length,5);
  assert.deepEqual(mediaIds(p.data.photos),['media-2','media-3','media-4','media-5']);
  assert.equal(s.calls.filter(c=>c.action==='media.complete').length,4);
  assert.equal(p.data.photoBusy,false);
});

test('wish retry is not blocked by its sibling and removing the last failure unlocks save',async()=>{
  const s=setup(2),p=editorFor(s,'wish');
  const first=p.onAddPhotos();await tick();s.jobs[0].finish(true);await tick();
  const retry=p.onAddPhotos(event({retry:p.data.photos[0]._id}));await tick();
  s.jobs[2].finish(true);await retry;s.jobs[1].finish();await first;
  assert.equal(p.data.photoFailed,true);
  p.onRemovePhoto(event({id:p.data.photos[0]._id}));
  assert.equal(p.data.photoFailed,false);assert.equal(p.data.error,'');
});

function nativeFixture(statuses, confirmations=[]) {
  const counts={read:0,prepare:0,put:0,complete:0};
  const platform={
    getFileSystemManager:()=>({readFile(o){counts.read++;o.success({data:new ArrayBuffer(120)});}}),
    getImageInfo:o=>o.success({width:120,height:100}),
    cloud:{uploadFile(o){
      assert.equal(o.cloudPath,'photos/sample.jpg');
      counts.put++;
      const status=statuses.shift();
      if(status==='blocked')return o.fail({errMsg:'request:fail url not in domain list'});
      if(status===0)o.fail({errMsg:'request:fail timeout'});else if(status===200)o.success({fileID:"file"});else o.fail({statusCode:status});
    }
    }
  };
  const client={async call(action,data){
    if(action==='media.prepare'){counts.prepare++;return {ok:true,data:{id:'same',cloudPath:'photos/sample.jpg'}};}
    if(action==='media.complete'){
      counts.complete++;assert.deepEqual(data,{id:'same',fileID:'file'});
      if(confirmations.shift()===false)return {ok:false,error:{code:'CLOUD_CONNECTION_FAILED',message:'lost'}};
      return {ok:true,data:{_id:'same',path:'file'}};
    }
    return {ok:true,data:true};
  }};
  const {photos}=createCloudMedia({platform,client,session:{currentUserId:()=> 'user-a'}});
  return {counts,run:(count=1)=>photos.choose(count,()=>true,{files:Array.from({length:count},()=>({tempFilePath:'file',size:120})),onChange(){}})};
}
test('cloud upload recovers after timeout and 503; lost confirmation never uploads the bytes again',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const f=nativeFixture([0,503,200],[false,true]);
  const done=f.run();
  for(let i=0;i<3;i++){await tick();t.mock.timers.tick(3000);}
  assert.equal((await done)[0].uploadState,'ready');
  assert.deepEqual(f.counts,{read:0,prepare:1,put:3,complete:2});
});
test('cloud upload does not loop on authorization errors or after exhausting retries',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const denied=nativeFixture([403]);assert.equal((await denied.run())[0].uploadState,'failed');
  assert.equal(denied.counts.put,1);assert.equal(denied.counts.complete,0);
  const unstable=nativeFixture([502,502,502]);const done=unstable.run();
  for(let i=0;i<2;i++){await tick();t.mock.timers.tick(3000);}
  assert.equal((await done)[0].uploadState,'failed');assert.equal(unstable.counts.put,3);
});

test('compression falls back to a verified under-limit pass when a later pass fails',async()=>{
  const {preparePhoto}=require('../miniprogram/services/photo-processing');
  let pass=0;
  const platform={
    getImageInfo:o=>o.success({width:4000,height:3000}),
    compressImage:o=>++pass===1 ? o.success({tempFilePath:'small',size:720000}) : o.fail(Error('compression failed'))
  };
  assert.deepEqual(await preparePhoto(platform,{tempFilePath:'a',size:4000000}),{tempFilePath:'small',size:720000});
  assert.equal(pass,2);
});

test('a blocked WeChat request domain stops allocating uploads for the rest of this batch',async()=>{
  const f=nativeFixture(['blocked','blocked']);
  const rows=await f.run(6);
  assert.equal(rows.length,6);
  assert.ok(rows.every(row=>row.uploadState==='failed' && row.uploadCode==='MEDIA_DOMAIN_BLOCKED'));
  assert.equal(f.counts.prepare,2);
  assert.equal(f.counts.put,2);
  assert.equal(f.counts.complete,0);
});

test('slow confirmations leave both upload slots available and remain bounded',async()=>{
  const s=setup(5),call=s.client.call,release=[];
  s.client.call=async(action,data)=>{
    if(action==='media.complete')await new Promise(resolve=>release.push(resolve));
    return call(action,data);
  };
  const pending=s.media.photos.choose(5,s.active,{onChange:rows=>s.snapshots.push(rows)});
  await tick();
  s.jobs[0].finish();s.jobs[1].finish();await tick();
  assert.equal(release.length,2);
  assert.equal(s.jobs.length,4);
  s.jobs[2].finish();s.jobs[3].finish();await tick();
  s.jobs[4].finish();await tick();
  assert.equal(release.length,2);
  assert.ok(s.snapshots.at(-1).every(row=>row.uploadState==='confirming'));
  release[1]();release[0]();await tick();
  release[2]();release[3]();await tick();
  release[4]();
  const rows=await pending;
  assert.deepEqual(rows.map(r=>r.path),s.files.map(f=>f.tempFilePath));
  assert.ok(rows.every(r=>r.uploadState==='ready'));
});

test('compression overlaps allocation and failed compression cleans up a late allocation',async()=>{
  const s=setup(1),call=s.client.call;
  let allocate,compress;
  s.platform.getImageInfo=o=>o.success({width:3200,height:2000});
  s.platform.compressImage=o=>{compress=o;};
  s.client.call=async(action,data)=>{
    if(action==='media.prepare')await new Promise(resolve=>{allocate=resolve;});
    return call(action,data);
  };
  const pending=s.media.photos.choose(1,s.active,{onChange(){}});
  await tick();
  assert.equal(typeof allocate,'function');
  assert.ok(compress);
  for(let i=0;i<3;i++){compress.fail(Error('failed'));await tick();}
  allocate();
  assert.equal((await pending)[0].uploadState,'failed');
  assert.equal(s.jobs.length,0);
  assert.deepEqual(s.calls.at(-1),{action:'media.discard',data:{ids:['media-1']}});
});

test('compressed upload reuses its early allocation and ignores stale progress',async()=>{
  const s=setup(1);
  s.platform.getImageInfo=o=>o.success({width:3200,height:2000});
  s.platform.compressImage=o=>o.success({tempFilePath:'small.jpg'});
  const pending=s.media.photos.choose(1,s.active,{onChange:rows=>s.snapshots.push(rows)});
  await tick();
  assert.equal(s.jobs[0].path,'small.jpg');
  s.jobs[0].progress(51);
  const events=s.snapshots.length;
  s.jobs[0].progress(51);s.jobs[0].progress(23);
  assert.equal(s.snapshots.length,events);
  s.jobs[0].finish();
  assert.equal((await pending)[0].uploadState,'ready');
  assert.deepEqual(s.calls.map(c=>c.action),['media.prepare','media.complete']);
});
