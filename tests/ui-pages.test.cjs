const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { root } = require('./helpers.cjs'); const { createRuntime } = require('../miniprogram/services/client.js');
function pageAt(name, state) {
  const file = path.join(root,'miniprogram/pages',name,'index.js'); let definition;
  vm.runInNewContext(fs.readFileSync(file,'utf8'), { Page: data => { definition = data; }, getApp: () => state.app, wx: state.wx, require: name => require(path.resolve(path.dirname(file),name)), console });
  return { ...definition, data: JSON.parse(JSON.stringify(definition.data)), setData(data) { Object.assign(this.data,data); }, getTabBar: () => ({ setData(data) { state.barData = { ...state.barData, ...data }; state.selection = state.barData.selected; } }) };
}
async function setup() {
  const saved = new Map(), destinations = []; let selected;
  const wx = { getStorageSync: key => saved.get(key), setStorageSync: (key,value) => saved.set(key,JSON.parse(JSON.stringify(value))), navigateTo: data => destinations.push(data.url), switchTab: data => destinations.push(data.url), navigateBack: () => destinations.push('back'), chooseMedia: options => { selected = options; }, getFileSystemManager: () => ({ saveFile: options => options.success({ savedFilePath: 'wxfile://saved/avatar.png' }), removeSavedFile: options => options.success({}) }) };
  const app = { globalData: { ...createRuntime(wx,{ dataMode:'local',localTestTools:true }),localTestTools:true } }, { client,session } = app.globalData;
  await client.call('profile.get'); await client.call('space.create'); const invite = (await client.call('invite.create')).data;
  session.selectUser('demo-b'); await client.call('profile.get'); await client.call('invite.accept',{token:invite.token}); session.selectUser('demo-a');
  return { app,wx,client,session,saved,destinations,pick:()=>selected };
}
const input=value=>({detail:{value}});
test('root pages select correct menus, feed refreshes after posting, and album groups real dates',async()=>{
  const state=await setup(); const home=pageAt('index',state); await home.onShow(); assert.equal(state.selection,0);
  await state.client.call('moment.create',{requestId:'one',text:'刚看见晚霞',mediaIds:[]}); await home.onShow(); assert.equal(home.data.items[0].text,'刚看见晚霞');
  await state.client.call('memory.create',{requestId:'first',title:'海边',date:'2026-09-01',text:'海边',mediaIds:[]});
  await state.client.call('memory.create',{requestId:'second',title:'早餐',date:'2026-10-01',text:'早餐',mediaIds:[]});
  const album=pageAt('memories',state); await album.onShow(); assert.equal(state.selection,2); await album.onView({currentTarget:{dataset:{view:'gallery'}}}); assert.equal(album.data.items[0].monthLabel,'2026年10月'); assert.equal(album.data.items[1].showMonth,true);
  const wishes=pageAt('wishes',state); await wishes.onShow(); assert.equal(state.selection,1);
});
test('profile picker return retains nickname and blocks preset until selection finishes',async()=>{
  const state=await setup(); const editor=pageAt('profile-edit',state); await editor.onShow(); editor.onNicknameInput(input('新的昵称'));
  const pending=editor.onChoosePhoto(); editor.onHide(); await editor.onShow(); assert.equal(editor.data.busy,true);
  await editor.onPreset({currentTarget:{dataset:{kind:'rabbit'}}});
  state.pick().success({tempFiles:[{tempFilePath:'/tmp/avatar.png'}]}); await pending;
  assert.equal(editor.data.nicknameInput,'新的昵称'); assert.equal(editor.data.avatarSrc,'wxfile://saved/avatar.png'); await editor.onSave();
  assert.equal((await state.client.call('profile.get')).data.nickname,'新的昵称'); assert.equal(state.destinations.at(-1),'back');
});
test('alias save failure keeps draft; identity switch clears it and hub reflects personal name',async()=>{
  const state=await setup(),editor=pageAt('partner-alias',state); await editor.onShow(); editor.onInput(input('兔宝'));
  const real=state.client.call; state.client.call=(action,data)=>action==='profile.alias'?Promise.resolve({ok:false,error:{message:'保存失败'}}):real(action,data);
  await editor.onSave(); assert.equal(editor.data.alias,'兔宝'); editor.onHide(); await editor.onShow(); assert.equal(editor.data.alias,'兔宝');
  state.client.call=real; await editor.onSave(); const hub=pageAt('me',state); await hub.onShow(); assert.equal(hub.data.partner.displayName,'兔宝');
  state.session.selectUser('demo-b'); await editor.onShow(); assert.equal(editor.data.alias,''); await hub.onShow(); assert.equal(hub.data.partner.displayName,'测试账号 A');
});
test('return to cached private wish tab after account change never displays former owner data',async()=>{
  const state=await setup(); await state.client.call('wish.create',{requestId:'s',title:'惊喜',kind:'mine',visibility:'private'});
  const wishes=pageAt('wishes',state); await wishes.onShow(); await wishes.onFilter({currentTarget:{dataset:{visibility:'private'}}}); assert.equal(wishes.data.items.length,1);
  wishes.onHide(); const account=pageAt('account',state); await account.onShow(); await account.onSwitchAccount({currentTarget:{dataset:{userId:'demo-b'}}});
  await wishes.onShow(); assert.equal(wishes.data.items.length,0); assert.equal(wishes.data.headerUser._id,'demo-b');
});
