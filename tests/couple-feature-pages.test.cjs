const test=require('node:test'),assert=require('node:assert/strict');
const {createRuntime}=require('../miniprogram/services/client');
const pages=require('../miniprogram/services/couple-features');
const {createEditPage}=require('../miniprogram/services/journal-pages');
const bind=options=>({...options,data:structuredClone(options.data),setData(data,done){Object.assign(this.data,data);if(done)done();}});
const tap=dataset=>({currentTarget:{dataset}}),input=(key,value)=>({...tap({key}),detail:{value}});
async function setup(){const saved=new Map(),routes=[],writes=[],removed=[];let picker;const files={writeFile(o){writes.push(o);o.success({});},unlink(o){removed.push(o.filePath);o.success({});}};
 const wx={env:{USER_DATA_PATH:'/sandbox'},getStorageSync:k=>saved.get(k),setStorageSync:(k,v)=>saved.set(k,structuredClone(v)),navigateTo:o=>routes.push(o.url),navigateBack:()=>routes.push('back'),getFileSystemManager:()=>files,chooseMedia:o=>picker=o};
 const app={globalData:createRuntime(wx,{dataMode:'local',localTestTools:true})},state=app.globalData;
 await state.client.call('profile.get');await state.client.call('space.create');let invite=(await state.client.call('invite.create')).data;
 state.session.selectUser('demo-b');await state.client.call('profile.get');await state.client.call('invite.accept',{token:invite.token});state.session.selectUser('demo-a');
 return {wx,app,state,routes,writes,removed,pick:()=>picker};}
test('cover editor sends only changed fields and preserves remote changes, blank fields survive round trip',async()=>{
 const s=await setup(),p=bind(pages.coupleEdit(s.wx,()=>s.app));await p.onShow();p.onInput(input('title','这就是我们'));
 s.state.session.selectUser('demo-b');await s.state.client.call('space.cover',{patch:{memo:'另一人写的话'}});s.state.session.selectUser('demo-a');
 await p.onSave();assert.equal(s.routes.at(-1),'back');const result=(await s.state.client.call('space.get')).data.wePage;assert.equal(result.title,'这就是我们');assert.equal(result.memo,'另一人写的话');
 const q=bind(pages.coupleEdit(s.wx,()=>s.app));await q.onShow();q.onInput(input('title',''));await q.onSave();assert.equal((await s.state.client.call('space.get')).data.wePage.title,'');
});
test('cover editor failed save keeps draft and identity change clears it',async()=>{
 const s=await setup(),p=bind(pages.coupleEdit(s.wx,()=>s.app));await p.onShow();p.onInput(input('caption','不要丢失'));
 const call=s.state.client.call;s.state.client.call=async a=>a==='space.cover' ? {ok:false,error:{code:'NETWORK',message:'连接失败'}} : call(a);
 await p.onSave();assert.equal(p.data.wePage.caption,'不要丢失');assert.equal(p.data.error,'连接失败');assert.equal(s.routes.length,0);
 s.state.client.call=call;s.state.session.selectUser('demo-b');await p.onShow();assert.equal(p.data.wePage.caption,undefined);
});
test('meeting completed projects prefill a memory editor and never auto-create memory',async()=>{
 const s=await setup(),c=s.state.client;const d=(await c.call('countdown.create',{requestId:'day',title:'见面的日子',targetDate:'2026-11-04'})).data;
 const p=bind(pages.meeting(s.wx,()=>s.app));p.onLoad({id:d._id});await p.onShow();p.onInput({detail:{value:'去散步'}});await p.onAdd(tap({}));await p.onCheck(tap({id:p.data.record.items[0]._id,done:false}));p.onMemory();assert.match(s.routes.at(-1),/memory-edit\/index\?meetingId=/);
 const editor=bind(createEditPage('memory',s.wx,()=>s.app));editor.onLoad({meetingId:d._id});await editor.onShow();assert.equal(editor.data.title,'见面的日子');assert.equal(editor.data.date,'2026-11-04');assert.equal(editor.data.text,'✓ 去散步');assert.equal((await c.call('memory.list')).data.items.length,0);
});
test('letter editor retries failed detail loading, retains failed draft, and switches accounts without leaking input',async()=>{
 const s=await setup(),p=bind(pages.letterEdit(s.wx,()=>s.app)),date='2099-01-01';p.onLoad({});await p.onShow();p.onInput(input('title','明天见'));p.onInput(input('text','要保留的正文'));p.onInput(input('openDate',date));
 const call=s.state.client.call;s.state.client.call=async a=>a==='letter.save' ? {ok:false,error:{code:'NETWORK',message:'稍后重试'}} : call(a);
 await p.onSave(tap({send:true}));assert.equal(p.data.text,'要保留的正文');assert.equal(p.data.error,'稍后重试');
 s.state.client.call=call;await p.onSave(tap({send:false}));assert.equal(s.routes.at(-1),'back');const id=p.id;
 const q=bind(pages.letterEdit(s.wx,()=>s.app));q.onLoad({id});let failed=true;s.state.client.call=async(a,d)=>a==='letter.get' && failed ? {ok:false,error:{code:'NETWORK',message:'未读到'}} : call(a,d);
 await q.onShow();assert.equal(q.data.canEdit,false);failed=false;await q.onShow();assert.equal(q.data.canEdit,true);assert.equal(q.data.text,'要保留的正文');
 s.state.client.call=call;s.state.session.selectUser('demo-b');await q.onShow();assert.equal(q.data.text,'');assert.equal(q.data.record,null);
});
test('private attachment response is materialized in sandbox; locked recipient never receives image bytes',async()=>{
 const s=await setup(),c=s.state.client,PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=';
 const media=(await c.call('letterPhoto.add',{encoded:PNG,requestId:'photo'})).data;assert.match(media.path,/\/sandbox\/letter-/);assert.equal(media.encoded,undefined);assert.equal(s.writes.length,1);
 const letter=(await c.call('letter.save',{requestId:'send',title:'以后见',text:'正文',mediaIds:[media._id],openDate:'2099-01-01',send:true})).data;
 s.state.session.selectUser('demo-b');const locked=(await c.call('letter.get',{id:letter._id})).data;assert.equal(locked.photos,undefined);assert.equal(s.writes.length,1);assert.equal(s.removed.length,1);
});
test('revisit clears deleted preview on resume and failed reroll retains current visible record',async()=>{
 const s=await setup(),c=s.state.client;const m=(await c.call('moment.create',{requestId:'old',text:'旧事',recordDate:'2025-01-01'})).data;
 const p=bind(pages.revisit(s.wx,()=>s.app));await p.onShow();assert.equal(p.data.record._id,m._id);
 const call=c.call;c.call=async(a,d)=>a==='revisit.pick' ? {ok:false,error:{code:'NETWORK',message:'连接失败'}} : call(a,d);
 await p.onNext();assert.equal(p.data.record._id,m._id);c.call=call;await c.call('moment.delete',{id:m._id});await p.onShow();assert.equal(p.data.record,null);
});
test('private photo cache cancels pending materialization when scope is cleared and removes only its own cached files',async()=>{
 const {createPrivatePhotoCache}=require('../miniprogram/services/private-photo-cache');let finish;const removed=[];
 const cache=createPrivatePhotoCache({env:{USER_DATA_PATH:'/sandbox'},getFileSystemManager:()=>({writeFile:o=>finish=o,unlink:o=>{removed.push(o.filePath);o.success({});}})});
 const pending=cache.resolve({_id:'photo',path:'letter-private:photo',encoded:'iVBORw0KGgo='});await new Promise(setImmediate);cache.clear();finish.success({});
 await assert.rejects(pending,/账号状态/);assert.equal(removed.length,1);assert.match(removed[0],/^\/sandbox\/letter-/);
});
