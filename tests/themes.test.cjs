const test=require('node:test'),assert=require('node:assert/strict');
const {themes,KEY,themeData,saveTheme,watchTheme,attachTheme,detachTheme}=require('../miniprogram/services/themes');
const {createCouplePage}=require('../miniprogram/services/couple-page');
function platform(){const storage=new Map(),toasts=[];return {storage,toasts,getStorageSync:key=>storage.get(key),setStorageSync:(key,value)=>storage.set(key,structuredClone(value)),showToast:value=>toasts.push(value)};}
const target=()=>({data:{},setData(patch){Object.assign(this.data,patch);}});
const tap=id=>({currentTarget:{dataset:{theme:id}}});
function luminance(hex){const [r,g,b]=hex.slice(1).match(/../g).map(value=>parseInt(value,16)/255).map(value=>value<=.04045?value/12.92:Math.pow((value+.055)/1.055,2.4));return .2126*r+.7152*g+.0722*b;}
const contrast=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
test('eight themes restore safely, persist independently and keep essential text readable',()=>{
 const wx=platform();assert.equal(themeData(wx).themeId,'rose');assert.equal(new Set(themes.map(value=>value.id)).size,8);
 for(const theme of themes){assert.ok(contrast(theme.colors.ink,theme.colors.page)>=4.5);assert.ok(contrast(theme.colors.muted,theme.colors.page)>=4.5,theme.id);assert.ok(contrast(theme.colors.accentInk,theme.colors.accentSoft)>=4.5);saveTheme(wx,theme.id);assert.equal(themeData(wx).themeId,theme.id);assert.ok(themeData(wx).themeStyle.includes('--card-start:'+theme.colors.cardStart));assert.ok(!themeData(wx).themeStyle.includes('background-color:'));assert.ok(themeData(wx).pageStyle.includes('background-color:'+theme.colors.page));}
 wx.storage.set(KEY,{id:'obsolete'});assert.equal(themeData(wx).themeId,'rose');assert.equal(themeData({getStorageSync(){throw Error('corrupt');}}).themeId,'rose');
 assert.throws(()=>saveTheme(wx,'unknown'));assert.deepEqual(wx.storage.get(KEY),{id:'obsolete'});assert.equal(themeData(platform()).themeId,'rose');
});
test('open pages and components update together, detach cleanly and ignore failed storage writes',()=>{
 const wx=platform(),page=target(),dock=target();attachTheme(page,wx,true);attachTheme(dock,wx);
 saveTheme(wx,'sea');assert.equal(page.data.themeId,'sea');assert.equal(dock.data.themeId,'sea');
 detachTheme(dock);saveTheme(wx,'sage');assert.equal(page.data.themeId,'sage');assert.equal(dock.data.themeId,'sea');
 const before=page.data.themeStyle;wx.setStorageSync=()=>{throw Error('storage full');};assert.throws(()=>saveTheme(wx,'iris'));assert.equal(page.data.themeStyle,before);detachTheme(page);
});
test('We-page theme actions retain drafts, report persistence failures and do not call the content API',()=>{
 const wx=platform(),controller=createCouplePage(wx,()=>{throw Error('theme change must stay local');}),page={...controller,data:structuredClone(controller.data),setData(patch){Object.assign(this.data,patch);}};
 page.data.nicknameInput='未保存的昵称';page.onOpenTheme();page.onThemeChoose(tap('apricot'));assert.equal(page.data.themeId,'apricot');assert.equal(page.data.nicknameInput,'未保存的昵称');assert.equal(page.data.section,'theme');assert.equal(wx.toasts.length,1);
 page.onThemeChoose(tap('apricot'));assert.equal(wx.toasts.length,1);page.data.busy=true;page.onThemeChoose(tap('iris'));assert.equal(page.data.themeId,'apricot');page.data.busy=false;
 wx.setStorageSync=()=>{throw Error('空间不足');};page.onThemeChoose(tap('iris'));assert.equal(page.data.themeId,'apricot');assert.equal(page.data.themeError,'空间不足');assert.equal(wx.toasts.length,1);
});

test('isolated custom mood and cover editors follow all device themes without resetting drafts',()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const wx=platform(),mounted=[];
 for(const name of ['mood-editor','cover-cropper']){
  const file=path.resolve(`miniprogram/components/${name}/index.js`);let definition;
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{wx,Component:value=>{definition=value;},require:name=>require(path.resolve(path.dirname(file),name))});
  const component={...target(),...definition.methods,data:{...structuredClone(definition.data),strokes:[[[35,35],[50,60]]],label:'草稿',scale:175}};
  definition.lifetimes.attached.call(component);
  definition.pageLifetimes.show.call(component);
  mounted.push({component,definition,draft:JSON.stringify({strokes:component.data.strokes,label:component.data.label,scale:component.data.scale})});
 }
 try{
  for(const theme of themes){
   saveTheme(wx,theme.id);
   for(const {component,draft} of mounted){
    assert.equal(component.data.themeId,theme.id);
    assert.equal(component.data.themeAccent,theme.colors.accent);
    assert.equal(component.data.themeLine,theme.colors.line);
    assert.equal(JSON.stringify({strokes:component.data.strokes,label:component.data.label,scale:component.data.scale}),draft);
   }
  }
 }finally{for(const {component,definition} of mounted)definition.lifetimes.detached.call(component);}
 const last=mounted.map(({component})=>component.data.themeId);
 saveTheme(wx,'sea');
 assert.deepEqual(mounted.map(({component})=>component.data.themeId),last);
});

test('calendar and compose pencil inherit the selected icon filter, and notices and confirmations use the theme', async () => {
 const fs = require('node:fs');
 const read = file => fs.readFileSync('miniprogram/'+file,'utf8');
 const home = read('pages/index/index.wxml'), editor = read('components/entry-editor/index.wxml');
 assert.match(home, /<image class="[^"]*theme-icon[^"]*" src="\/images\/ui\/calendar\.png"/);
 assert.match(editor, /<image class="[^"]*theme-icon[^"]*" src="[^"]*'pencil'[^"]*"/);
 assert.match(editor, /class="entry-scroll" style="{{themeStyle}}"/);
 assert.match(read('app.wxss'), /\.theme-icon[^{}]*\{[^}]*filter:var\(--icon-filter/);
 assert.match(read('app.wxss'), /\.error \{[^}]*background:var\(--accent-soft[^}]*color:var\(--accent-ink/);
 const wx = platform();
 const {confirmation} = require('../miniprogram/services/content-ui');
 for (const theme of themes) {
   saveTheme(wx,theme.id);
   wx.showModal = options => {assert.equal(options.confirmColor,theme.colors.accentInk);options.success({confirm:true});};
   assert.equal(await confirmation(wx,'删除倒计时','确认删除？'),true);
 }
});
