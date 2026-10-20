const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {groups,avatars,isAvatarKind,presetPath}=require('../miniprogram/domain/avatars');
const {avatar}=require('../miniprogram/services/presentation');
const {createMemoryStore}=require('../miniprogram/data/local-store');
const {createActions}=require('../miniprogram/domain/actions');
const {createLocalAvatars}=require('../miniprogram/services/local-avatars');
const {makeClock,makeIds}=require('./helpers.cjs');
const {setup,pair,ok}=require('./cloud-fixture.cjs');
test('all twenty built-in animals have distinct, compact PNG files and safe presentation paths',()=>{
 assert.deepEqual(groups.map(group=>group.items.length),[12,8]);assert.equal(avatars.length,20);assert.equal(new Set(avatars.map(item=>item.id)).size,20);
 const hashes=new Set(),config=JSON.parse(fs.readFileSync('project.config.json','utf8'));
 const packed=new Set(config.packOptions.include.filter(item=>item.type==='file').map(item=>item.value));
 for(const item of avatars){
  assert.equal(packed.has(item.src.slice(1)),true,item.id+' must be included in the mini-program package');
  const file=path.resolve('miniprogram'+item.src),bytes=fs.readFileSync(file);
  assert.equal(bytes.toString('hex',0,8),'89504e470d0a1a0a',item.id);const size=['pig','rabbit'].includes(item.id)?256:160;assert.equal(bytes.readUInt32BE(16),size,item.id);assert.equal(bytes.readUInt32BE(20),size,item.id);
  assert.ok(bytes.length<70000,item.id+' thumbnail too large');hashes.add(require('node:crypto').createHash('sha256').update(bytes).digest('hex'));
  assert.equal(avatar({avatarKind:item.id,avatarPath:''}),item.src);assert.equal(presetPath(item.id),item.src);
 }
 assert.equal(hashes.size,20);assert.equal(avatar({avatarKind:'../unknown'}),'/images/pair/pig-small.png');assert.equal(avatar({avatarKind:'panda',avatarPath:'https://authorized.test/avatar'}),'https://authorized.test/avatar');
 for(const value of ['constructor','../../secret',null,{},''])assert.equal(isAvatarKind(value),false);
});
test('local animal selection persists all kinds, removes only the replaced uploaded avatar and keeps partner unchanged',async()=>{
 const store=createMemoryStore(),deps={clock:makeClock(1700000000000),ids:makeIds()},A=createActions(store,{userId:'a'},deps),B=createActions(store,{userId:'b'},deps);
 await A.call('profile.get');await B.call('profile.get');
 await store.transaction(state=>{state.users.find(user=>user._id==='a').avatarPath='wxfile://old-avatar';});
 const removed=[],picker=createLocalAvatars({store,session:{currentUserId:()=> 'a'},platform:{getFileSystemManager:()=>({removeSavedFile(options){removed.push(options.filePath);options.success({});}})}});
 for(const item of avatars){await picker.reset(item.id);const saved=await A.call('profile.get');assert.equal(saved.avatarKind,item.id);assert.equal(saved.avatarPath,'');}
 assert.deepEqual(removed,['wxfile://old-avatar']);assert.equal((await B.call('profile.get')).avatarKind,'pig');
 await assert.rejects(picker.reset('../../bad'),{code:'INVALID_INPUT'});assert.equal((await A.call('profile.get')).avatarKind,'penguin');
 const restored=createMemoryStore(store.read());assert.equal(restored.read().users.find(user=>user._id==='a').avatarKind,'penguin');
 await A.call('profile.update',{nickname:'A',avatarKind:'panda'});assert.equal((await A.call('profile.get')).avatarKind,'panda');
});
test('cloud avatar selection accepts the complete catalog, shares chosen animals and rejects forged kinds',async()=>{
 const s=setup();await pair(s);const a=await ok(s.A,'profile.get'),b=await ok(s.B,'profile.get');
 for(const item of avatars){
  const saved=await ok(s.A,'avatar.reset',{kind:item.id,userId:b._id});assert.equal(saved.avatarKind,item.id);assert.equal(saved.avatarPath,'');
  const visible=(await ok(s.B,'space.get')).members.find(member=>member._id===a._id);assert.equal(visible.avatarKind,item.id);
 }
 assert.equal((await ok(s.B,'profile.get')).avatarKind,b.avatarKind);
 for(const kind of ['../../private',null,'unknown-animal'])assert.equal((await s.A({action:'avatar.reset',data:{kind}})).error.code,'INVALID_INPUT');
 assert.equal((await ok(s.A,'profile.get')).avatarKind,'penguin');
 await ok(s.A,'profile.update',{nickname:a.nickname,avatarKind:'red-panda'});assert.equal((await ok(s.A,'profile.get')).avatarKind,'red-panda');
});
test('animal picker emits supported selections, blocks busy input and updates the selected label',()=>{
 const file=path.resolve('miniprogram/components/avatar-picker/index.js');let definition;const emitted=[];
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{Component:value=>definition=value,require:name=>name.includes('motion-behavior')?{}:require(path.resolve(path.dirname(file),name)),wx:{}});
 const picker={...definition.methods,properties:{selected:'pig',busy:false},data:structuredClone(definition.data),setData(value){Object.assign(this.data,value);},triggerEvent(name,value){emitted.push({name,...value});}};
 picker.onToggle();assert.equal(picker.data.expanded,true);picker.onSelect({currentTarget:{dataset:{kind:'panda'}}});assert.deepEqual(emitted,[{name:'select',kind:'panda'}]);
 definition.observers.selected.call(picker,'panda');assert.equal(picker.data.selectedName,'熊猫');assert.equal(picker.data.expanded,false);
 picker.properties.busy=true;picker.onToggle();picker.onSelect({currentTarget:{dataset:{kind:'cat'}}});assert.equal(emitted.length,1);assert.equal(picker.data.expanded,false);
 picker.properties.busy=false;picker.onSelect({currentTarget:{dataset:{kind:'unknown'}}});assert.equal(emitted.length,1);
});
