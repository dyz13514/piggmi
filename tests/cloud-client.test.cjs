const test=require('node:test'); const assert=require('node:assert/strict');
const {createRuntime}=require('../miniprogram/services/client.js');
const {loadOverview,hide}=require('../miniprogram/services/page-state.js');
function setup() {
  const calls=[],saved=new Map(); let fail=false,watch;
  const platform={getStorageSync(key){assert.ok(key.startsWith('piggymi.cloud.'));return saved.get(key);},setStorageSync(key,value){assert.ok(key.startsWith('piggymi.cloud.'));saved.set(key,value);},cloud:{init:value=>calls.push(value),async callFunction({data}){calls.push(data); if(fail)throw Error('network'); return {result:{ok:true,data:data.action==='identity.get'?{userId:'wx-A',watchOpenid:'openid-A'}:data.action==='profile.get'?{_id:'wx-A',nickname:'小猪'}:null}};},database:()=>({collection:()=>({where:filter=>{calls.push(filter);return {orderBy:()=>({limit:()=>({watch:options=>{watch=options;return {close:()=>calls.push('closed')};}})})};}})})}};
  saved.set('piggymi.cloud.consent.v1:test',true);
  const runtime=createRuntime(platform,{dataMode:'cloud',env:'test',localTestTools:false}); return {runtime,calls,setFail:value=>fail=value,getWatch:()=>watch};
}
test('cloud runtime uses real identity and disables test switching without local fallback',async()=>{
  const s=setup(); await Promise.all([s.runtime.login(),s.runtime.login()]);
  assert.equal(s.calls.filter(value=>value.action==='identity.get').length,1); assert.equal(s.runtime.session.currentUserId(),'wx-A');
  assert.throws(()=>s.runtime.session.selectUser('demo-b'),{code:'TEST_TOOLS_DISABLED'});
  s.setFail(true); const result=await s.runtime.client.call('wish.list'); assert.equal(result.ok,false); assert.equal(result.error.code,'CLOUD_CONNECTION_FAILED');
});
test('cloud identity can retry after network failure and does not reactivate a hidden page',async()=>{
  const s=setup();s.setFail(true);await assert.rejects(s.runtime.login());s.setFail(false);await s.runtime.login();
  let resolve; const ready=new Promise(done=>resolve=done); const state={...s.runtime,ensureReady:()=>ready};
  const page={data:{},getApplication:()=>({globalData:state}),setData(value){Object.assign(this.data,value);}};
  const loading=loadOverview(page);hide(page);resolve();await loading;assert.equal(page._visible,false);assert.equal(page.data.profile,null);
});
test('interaction listener uses own trusted openid and closes on page hide',async()=>{
  const s=setup();await s.runtime.login();const page={_visible:true,data:{space:{_id:'space'}},setData(value){Object.assign(this.data,value);}};
  require('../miniprogram/services/cloud-interactions.js').subscribe(page,s.runtime);
  assert.deepEqual(s.calls.at(-1),{_openid:'openid-A'});s.getWatch().onError(Error('offline'));assert.match(page.data.interactionError,/重连/);
  hide(page);assert.equal(s.calls.at(-1),'closed');
});
test('an older deployed backend cannot silently run the wrong pairing or account removal rules',async()=>{
 const s=setup();await s.runtime.login();
 for(const action of ['invite.accept','space.unbind','profile.delete']) {
   const count=s.calls.length,result=await s.runtime.client.call(action,{token:'code',confirm:true});
   assert.equal(result.error.code,'SERVICE_UPDATE_REQUIRED');assert.equal(s.calls.length,count);
 }
});
