const test=require('node:test');const assert=require('node:assert/strict');
const {createCloudMedia}=require('../miniprogram/services/cloud-media.js');
function setup() {
  const calls=[];let uploads=0,failAt=0,active=true;
  const platform={chooseMedia:options=>options.success({tempFiles:[{tempFilePath:'/tmp/a.jpg',size:3*1024*1024},{tempFilePath:'/tmp/b.jpg',size:100}]}),compressImage:options=>{calls.push(['compress',options.quality]);options.success({tempFilePath:'/tmp/small.jpg'});},cloud:{async uploadFile(options){calls.push(['upload',options.filePath]);if(++uploads===failAt)throw Error('offline');return {fileID:'cloud://test.bucket/'+options.cloudPath};}}};
  platform.getImageInfo=options=>options.success({width:1200,height:800});
  platform.getFileSystemManager=()=>({getFileInfo:options=>options.success({size:options.filePath==='/tmp/a.jpg' ? 3*1024*1024 : 100})});
  let ids=0;const client={async call(action,data){calls.push([action,data]);if(action==='media.prepare')return {ok:true,data:{id:'p'+(++ids),cloudPath:'photos/'+ids+'.jpg'}};if(action==='media.complete')return {ok:true,data:{_id:data.id,path:'https://test/photo'}};return {ok:true,data:null};}};
  return {platform,calls,client,media:createCloudMedia({platform,client,session:{currentUserId:()=> 'wx-A'}}),isActive:()=>active,setActive:value=>active=value,failAt:value=>failAt=value};
}
test('partial cloud upload failure discards completed drafts and never returns partial success',async()=>{
  const s=setup();s.failAt(2);await assert.rejects(s.media.photos.choose(2),{code:'MEDIA_UPLOAD_FAILED'});
  assert.deepEqual(s.calls.find(value=>value[0]==='media.discard')[1],{ids:['p1']});
  assert.deepEqual(s.calls.find(value=>value[0]==='upload'),['upload','/tmp/small.jpg']);
});
test('leaving the photo editor mid-upload prevents stale success and abandons earlier uploads',async()=>{
  const s=setup();const upload=s.platform.cloud.uploadFile;s.platform.cloud.uploadFile=async options=>{const result=await upload(options);if(options.cloudPath==='photos/2.jpg')s.setActive(false);return result;};
  assert.deepEqual(await s.media.photos.choose(2,s.isActive),[]);
  assert.deepEqual(s.calls.find(value=>value[0]==='media.discard')[1],{ids:['p1']});
  assert.equal(s.calls.filter(value=>value[0]==='media.complete').length,1);
});
