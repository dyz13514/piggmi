const test=require('node:test'),assert=require('node:assert/strict');
const {createReadClient}=require('../miniprogram/services/read-cache');
function setup(options={}){let time=1000,user='a',calls=[];const client=createReadClient({async call(action,data){calls.push({action,data});return {ok:true,data:action==='profile.get'?{_id:user,spaceId:'s'}:{items:[{_id:'one',text:'value'}],nextCursor:null}};}},{session:{currentUserId:()=>user},environment:'test',now:()=>time,...options});return {client,calls,advance:ms=>time+=ms,user:value=>user=value};}
test('read cache reuses within 30s, normal calls remain authoritative, force bypasses freshness',async()=>{
 const s=setup();await s.client.read('wish.list',{visibility:'private'});const value=await s.client.read('wish.list',{visibility:'private'});value.data.items[0].text='mutated';assert.equal((await s.client.read('wish.list',{visibility:'private'})).data.items[0].text,'value');assert.equal(s.calls.length,1);
 s.advance(30000);await s.client.read('wish.list',{visibility:'private'});assert.equal(s.calls.length,2);await s.client.read('wish.list',{visibility:'private'},{force:true});await s.client.call('wish.list');assert.equal(s.calls.length,4);
});
test('complete parameters and viewer separate private/shared, filters, cursors and identities',async()=>{
 const s=setup();for(const data of [{visibility:'private'},{visibility:'shared'},{visibility:'shared',cursor:'x'},{visibility:'shared',owner:'mine'}])await s.client.read('wish.list',data);
 await s.client.read('wish.list',{owner:'mine',visibility:'shared'});assert.equal(s.calls.length,4);s.user('b');await s.client.read('wish.list',{visibility:'private'});assert.equal(s.calls.length,5);assert.equal(s.client.inspect().entries,1);
});
test('same flight coalesces but writes invalidate only related data and pending old response retries',async()=>{
 const s=setup();await s.client.read('memory.list');let resolve,reads=0;const call=s.client.call;s.client.call=async(action,data)=>{if(action==='moment.list'&&++reads===1)return new Promise(done=>resolve=done);return call(action,data);};
 const a=s.client.read('moment.list'),b=s.client.read('moment.list');await Promise.resolve();assert.equal(reads,1);
 await s.client.call('moment.create',{text:'new'});resolve({ok:true,data:{items:[{_id:'old'}],nextCursor:null}});assert.equal((await a).data.items[0]._id,'one');assert.equal((await b).data.items[0]._id,'one');assert.equal(reads,2);
 const count=s.calls.length;await s.client.read('memory.list');assert.equal(s.calls.length,count);
});
test('identity switch rejects old in-flight result, failed reads do not cache and invitations never cache',async()=>{
 const s=setup();let resolve;const call=s.client.call;s.client.call=(action,data)=>action==='wish.list'?new Promise(done=>resolve=done):call(action,data);const pending=s.client.read('wish.list');await Promise.resolve();s.user('b');resolve({ok:true,data:{items:[{_id:'private-a'}]}});assert.equal((await pending).ok,false);
 s.client.call=async()=>({ok:false,error:{code:'CLOUD_CONNECTION_FAILED',message:'offline'}});await s.client.read('wish.list');assert.equal(s.client.peek('wish.list'),null);
 s.client.call=call;await s.client.read('invite.preview',{token:'x'});await s.client.read('invite.preview',{token:'x'});assert.equal(s.calls.filter(v=>v.action==='invite.preview').length,2);
});
test('cache enforces entry and memory bounds with least recently used eviction',async()=>{
 const s=setup({maxEntries:2,maxBytes:1000});await s.client.read('moment.get',{id:'a'});await s.client.read('moment.get',{id:'b'});await s.client.read('moment.get',{id:'a'});await s.client.read('moment.get',{id:'c'});assert.equal(s.client.peek('moment.get',{id:'b'}),null);assert.ok(s.client.inspect().bytes<=1000);assert.equal(s.client.inspect().entries,2);
});

test('a restarted cloud client reuses only a verified recent mailbox count',async()=>{
  const map = new Map();
  const storage = {getStorageSync:k=>map.get(k),setStorageSync:(k,v)=>map.set(k,v),removeStorageSync:k=>map.delete(k)};
  let user='a', revision=1, time=1000, reads=0;
  async function launch(){
    const client=createReadClient({async call(action){
      if(action==='profile.get')return {ok:true,data:{_id:user,spaceId:'s',_updates:{letter:revision}}};
      if(action==='space.get')return {ok:true,data:{_id:'s',memberIds:['a','b']}};
      return {ok:true,data:{ready:++reads}};
    }},{storage,session:{currentUserId:()=>user},now:()=>time});
    await client.read('profile.get');await client.read('space.get');
    return client;
  }
  const count=async(client,force=false)=>(await client.read('letter.summary',{},{force})).data.ready;
  assert.equal(await count(await launch()),1);
  assert.equal(await count(await launch()),1);
  revision++;assert.equal(await count(await launch()),2);
  user='b';assert.equal(await count(await launch()),3);
  time+=31000;assert.equal(await count(await launch()),4);
  assert.equal(await count(await launch(),true),5);
});
