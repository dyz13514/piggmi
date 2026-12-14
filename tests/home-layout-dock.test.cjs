const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const layout=require('../miniprogram/services/home-layout');
const navigation=require('../miniprogram/services/navigation');
const {createRuntime}=require('../miniprogram/services/client');
function home(platform,app){let def;const file=path.resolve('miniprogram/pages/index/index.js');vm.runInNewContext(fs.readFileSync(file,'utf8'),{Page:value=>def=value,wx:platform,getApp:()=>app,require:name=>require(path.resolve(path.dirname(file),name))});return {...def,data:structuredClone(def.data),setData(value){Object.assign(this.data,value);}};}
const tap=dataset=>({currentTarget:{dataset}});
async function setup(){const storage=new Map(),platform={getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,structuredClone(v)),showToast(){}},app={globalData:{...createRuntime(platform,{dataMode:'local',localTestTools:true}),dataMode:'local'}};await app.globalData.client.call('profile.get');await app.globalData.client.call('space.create');const bar={data:{hidden:false},setData(v){Object.assign(this.data,v);}},page=home(platform,app);page.getTabBar=()=>bar;await page.onShow();return {storage,platform,app,page,bar};}
test('module preferences reject unknown or duplicate ids, append new modules and isolate users and environments',()=>{
 const saved=new Map(),platform={getStorageSync:k=>saved.get(k),setStorageSync:(k,v)=>saved.set(k,structuredClone(v))};
 const order=layout.save(platform,'a','prod',['mood','weather','mood','unknown']);assert.deepEqual(order.slice(0,2),['mood','weather']);assert.equal(new Set(order).size,layout.MODULES.length);assert.equal(order.length,layout.MODULES.length);
 assert.deepEqual(layout.load(platform,'a','prod'),order);assert.deepEqual(layout.load(platform,'b','prod'),layout.DEFAULT_ORDER);assert.deepEqual(layout.load(platform,'a','test'),layout.DEFAULT_ORDER);
 assert.deepEqual(layout.move(order,'mood',-1),order);assert.deepEqual(layout.move(order,'unknown',1),order);assert.deepEqual(layout.move(order,'weather',-1).slice(0,2),['weather','mood']);
 assert.deepEqual(layout.load({getStorageSync(){throw Error('broken');}},'a'),layout.DEFAULT_ORDER);
});
test('home layout drafts cancel, save and survive reopening without database requests or replacing widget state',async()=>{
 const s=await setup(),p=s.page,reads=s.app.globalData.client.stats.reads,writes=s.app.globalData.client.stats.writes,items=p.data.items,countdowns=p.data.countdownItems,initial={...p.data.moduleOrder};
 p.onLayoutOpen();assert.equal(s.bar.data.hidden,true);p.onLayoutMove(tap({id:'weather',step:1}));p.onLayoutClose();assert.deepEqual(p.data.moduleOrder,initial);assert.equal(s.bar.data.hidden,false);
 p.onLayoutOpen();p.onLayoutMove(tap({id:'weather',step:1}));p.onLayoutSave();assert.equal(p.data.layoutSheet,false);assert.equal(p.data.moduleOrder.weather,initial.weather+1);assert.strictEqual(p.data.items,items);assert.strictEqual(p.data.countdownItems,countdowns);
 assert.equal(s.app.globalData.client.stats.reads,reads);assert.equal(s.app.globalData.client.stats.writes,writes);
 const next=home(s.platform,s.app);await next.onShow();assert.equal(next.data.moduleOrder.weather,initial.weather+1);assert.equal(s.app.globalData.client.stats.reads,reads);
 next.onLayoutOpen();next.onLayoutReset();next.onLayoutSave();assert.equal(next.data.moduleOrder.weather,initial.weather);p.onHide();next.onHide();
});
test('a storage failure preserves the layout draft; account switches cannot save another accounts draft',async()=>{
 const s=await setup(),p=s.page;p.onLayoutOpen();p.onLayoutMove(tap({id:'weather',step:1}));const before={...p.data.moduleOrder},save=s.platform.setStorageSync;s.platform.setStorageSync=()=>{throw Error('full');};p.onLayoutSave();assert.equal(p.data.layoutSheet,true);assert.match(p.data.layoutError,/没有保存/);assert.deepEqual(p.data.moduleOrder,before);s.platform.setStorageSync=save;
 s.app.globalData.session.selectUser('demo-b');p.onLayoutSave();assert.equal(p.data.layoutSheet,false);await p.onShow();assert.deepEqual(p.data.moduleOrder,layout.positions(layout.DEFAULT_ORDER));p.onHide();
});
function dock(){
 let def,visibleRoute='pages/index/index',nextId=0;const timers=new Map(),ticks=[];const wx={nextTick:callback=>ticks.push(callback),switchTab(){},getStorageSync(){},vibrateShort(){}};
 const file=path.resolve('miniprogram/custom-tab-bar/index.js');vm.runInNewContext(fs.readFileSync(file,'utf8'),{Component:value=>def=value,wx,getCurrentPages:()=>[{route:visibleRoute}],require:name=>name.includes('motion-behavior') ? {}:require(path.resolve(path.dirname(file),name)),setTimeout:callback=>{timers.set(++nextId,callback);return nextId;},clearTimeout:id=>timers.delete(id)});
 const instance=()=>({...def.methods,data:structuredClone(def.data),setData(p,callback){Object.assign(this.data,p);if(callback)callback();}});
 const paint=()=>{while(ticks.length)ticks.shift()();const work=[...timers];timers.clear();for(const [,callback]of work)callback();};
 return {def,instance,paint,timers,setRoute:route=>visibleRoute=route,wx};
}
test('destination mount cannot consume the slide before it is visible; repeated show syncs play one movement',()=>{
 navigation.cancelDockMove(0);navigation.beginDockMove(0,1);const s=dock(),bar=s.instance();s.setRoute('pages/wishes/index');s.def.lifetimes.attached.call(bar);assert.equal(bar.data.visualIndex,0);assert.equal(navigation.peekDockMove(1).from,0);s.paint();assert.equal(bar.data.visualIndex,0);
 s.def.pageLifetimes.show.call(bar);bar.syncSelection(1);s.paint();assert.equal(bar.data.selected,1);assert.equal(bar.data.visualIndex,1);assert.equal(bar.data.travel,true);assert.equal(navigation.peekDockMove(1),null);bar.syncSelection(1);assert.equal(bar.data.travel,true);s.def.pageLifetimes.hide.call(bar);
});
test('returning to the cached home tab slides from the outgoing tab and hidden bars do not run delayed animation',()=>{
 navigation.cancelDockMove(0);const s=dock(),bar=s.instance();s.def.lifetimes.attached.call(bar);s.def.pageLifetimes.show.call(bar);assert.equal(bar.data.travel,false);s.def.pageLifetimes.hide.call(bar);
 navigation.beginDockMove(2,0);bar.syncSelection(0);s.paint();assert.equal(bar.data.visualIndex,2);assert.ok(navigation.peekDockMove(0));s.def.pageLifetimes.show.call(bar);s.def.pageLifetimes.hide.call(bar);s.paint();assert.equal(bar.data.travel,false);assert.ok(navigation.peekDockMove(0));
 s.def.pageLifetimes.show.call(bar);s.paint();assert.equal(bar.data.visualIndex,0);assert.equal(bar.data.travel,true);s.def.lifetimes.detached.call(bar);
});
test('navigation failures cancel pending motion and reduced-motion selection settles without sliding',()=>{
 navigation.cancelDockMove(0);const s=dock(),bar=s.instance();s.def.lifetimes.attached.call(bar);s.def.pageLifetimes.show.call(bar);s.wx.switchTab=o=>{o.fail();o.complete();};bar.onSelect(tap({index:2}));s.paint();assert.equal(bar.data.selected,0);assert.equal(bar.data.visualIndex,0);assert.equal(bar.data.switching,false);assert.match(bar.data.error,/切换失败/);assert.equal(navigation.peekDockMove(2),null);
 navigation.beginDockMove(1,0);bar.data.motionClass='motion-off';bar.syncSelection(0);s.paint();assert.equal(bar.data.visualIndex,0);assert.equal(bar.data.travel,false);s.def.lifetimes.detached.call(bar);
});
test('programmatic root navigation uses the same pending slide and restores selection on failure',()=>{
 navigation.cancelDockMove(0);navigation.go({switchTab(){throw Error('should use mock');},navigateTo(){}},'/pages/me/index');
 let switched;navigation.go({switchTab:options=>switched=options},'/pages/memories/index');assert.equal(navigation.peekDockMove(2).from,0);assert.equal(navigation.dockSelection(),2);switched.fail({errMsg:'fail'});assert.equal(navigation.dockSelection(),0);assert.equal(navigation.peekDockMove(2),null);
});
test('page lifecycle explicitly starts and pauses the bar even when custom-tab pageLifetimes never fire',()=>{
 navigation.cancelDockMove(0);navigation.beginDockMove(0,1);const s=dock(),bar=s.instance(),page={getTabBar:()=>bar};s.def.lifetimes.attached.call(bar);
 navigation.select(page,1);s.paint();assert.equal(bar.data.visualIndex,1);assert.equal(bar.data.travel,true);navigation.pauseDock(page);assert.equal(bar._dockVisible,false);assert.equal(bar.data.travel,false);
 navigation.beginDockMove(2,1);navigation.select(page,1);s.paint();assert.equal(bar.data.visualIndex,1);assert.equal(bar.data.travel,true);s.def.lifetimes.detached.call(bar);
});
test('weather keeps location guidance inside settings while query and city-sync failures remain visible',()=>{
 let definition;const file=path.resolve('miniprogram/components/weather-card/index.js');vm.runInNewContext(fs.readFileSync(file,'utf8'),{Component:value=>definition=value,wx:{},require:name=>name.includes('motion-behavior') ? {}:require(path.resolve(path.dirname(file),name))});
 const card={...definition.methods,data:structuredClone(definition.data),setData(p){Object.assign(this.data,p);}};
 card.applyWeatherPatch({weatherError:'未开启位置权限，可以选择城市。',locationDenied:true});assert.equal(card.data.footerWeatherError,'');assert.match(card.data.weatherError,/位置权限/);
 card.applyWeatherPatch({weatherError:'微信暂未允许调用定位接口，请选择城市。',locationDenied:false});assert.equal(card.data.footerWeatherError,'');
 card.applyWeatherPatch({weatherError:'天气查询失败，请重试。',locationDenied:false,settingsError:'城市设置暂未同步'});assert.equal(card.data.footerWeatherError,'天气查询失败，请重试。');assert.equal(card.data.settingsError,'城市设置暂未同步');
 card.applyWeatherPatch({weatherError:'',settingsError:''});assert.equal(card.data.footerWeatherError,'');
});

test('visibility settings preserve legacy order, default new modules on and isolate accounts/environments',()=>{
 const stored=new Map(),platform={getStorageSync:k=>stored.get(k),setStorageSync:(k,v)=>stored.set(k,structuredClone(v))};
 const key='piggymi.home-layout.v1:prod:a';
 stored.set(key,['weather','mood']);
 const old=layout.loadSettings(platform,'a','prod');
 assert.deepEqual(old.order.slice(0,2),['weather','mood']);assert.deepEqual(old.hidden,[]);
 const saved=layout.saveSettings(platform,'a','prod',{order:old.order,hidden:['weather','weather','unknown','records']});
 assert.deepEqual(saved.hidden,['weather','records']);assert.equal(layout.visibility(saved.hidden).mood,true);
 assert.equal(layout.visibility(saved.hidden).weather,false);assert.deepEqual(layout.load(platform,'a','prod'),old.order);
 assert.deepEqual(layout.loadSettings(platform,'b','prod').hidden,[]);assert.deepEqual(layout.loadSettings(platform,'a','test').hidden,[]);
 assert.deepEqual(layout.loadSettings({getStorageSync(){throw Error('broken');}},'a','prod').hidden,[]);
 assert.equal(layout.rows(saved.order,saved.hidden).find(row=>row.id==='weather').visible,false);
});
const toggle=(id,value)=>({currentTarget:{dataset:{id}},detail:{value}});
test('module visibility drafts cancel, save, reopen and reset without replacing data or calling the database',async()=>{
 const s=await setup(),p=s.page,items=p.data.items,counts=p.data.countdownItems,client=s.app.globalData.client;
 const reads=client.stats.reads,writes=client.stats.writes;
 p.onLayoutOpen();p.onLayoutToggle(toggle('weather',false));
 assert.equal(p.data.layoutRows.find(row=>row.id==='weather').visible,false);assert.equal(p.data.moduleVisible.weather,true);
 p.onLayoutMove(tap({id:'weather',step:1}));assert.equal(p.data.layoutRows.find(row=>row.id==='weather').visible,false);
 p.onLayoutClose();assert.equal(p.data.moduleVisible.weather,true);
 p.onLayoutOpen();p.onLayoutToggle(toggle('weather',false));p.onLayoutToggle(toggle('records',false));p.onLayoutSave();
 assert.equal(p.data.moduleVisible.weather,false);assert.equal(p.data.moduleVisible.records,false);assert.equal(p.data.layoutSheet,false);
 assert.strictEqual(p.data.items,items);assert.strictEqual(p.data.countdownItems,counts);
 assert.equal(client.stats.reads,reads);assert.equal(client.stats.writes,writes);
 const next=home(s.platform,s.app);await next.onShow();assert.equal(next.data.moduleVisible.weather,false);assert.equal(next.data.moduleVisible.records,false);
 next.onLayoutOpen();next.onLayoutToggle(toggle('weather',true));next.onLayoutSave();
 assert.equal(next.data.moduleVisible.weather,true);assert.equal(next.data.moduleVisible.records,false);
 next.onLayoutOpen();next.onLayoutReset();next.onLayoutSave();
 assert.ok(Object.values(next.data.moduleVisible).every(Boolean));assert.deepEqual(next.data.moduleOrder,layout.positions(layout.DEFAULT_ORDER));
 p.onHide();next.onHide();
});
test('failed visibility saves retain drafts and account switches discard another users preferences',async()=>{
 const s=await setup(),p=s.page;
 p.onLayoutOpen();p.onLayoutToggle(toggle('mood',false));
 const save=s.platform.setStorageSync;s.platform.setStorageSync=()=>{throw Error('full');};p.onLayoutSave();
 assert.equal(p.data.layoutSheet,true);assert.equal(p.data.moduleVisible.mood,true);assert.equal(p.data.layoutRows.find(row=>row.id==='mood').visible,false);assert.match(p.data.layoutError,/没有保存/);
 s.platform.setStorageSync=save;s.app.globalData.session.selectUser('demo-b');p.onLayoutSave();await p.onShow();
 assert.equal(p.data.layoutSheet,false);assert.ok(Object.values(p.data.moduleVisible).every(Boolean));
 p.onHide();
});

test('home overflow keeps the existing layout panel, countdown and letter entry points', async () => {
  const {page, platform, bar} = await setup();
  const routes = [];
  platform.navigateTo = ({url}) => routes.push(url);
  page.onToggleMoreMenu();
  assert.equal(page.data.moreMenuOpen, true);
  page.onOpenCountdowns();
  assert.equal(page.data.moreMenuOpen, false);
  page.onToggleMoreMenu();
  page.onLetters();
  assert.deepEqual(routes, ['/pages/countdowns/index', '/pages/letters/index']);
  assert.equal(page.data.moreMenuOpen, false);
  page.onToggleMoreMenu();
  page.onLayoutOpen();
  assert.equal(page.data.moreMenuOpen, false);
  assert.equal(page.data.layoutSheet, true);
  assert.equal(bar.data.hidden, true);
  page.onLayoutClose();
  page.onToggleMoreMenu();
  page.onHide();
  assert.equal(page.data.moreMenuOpen, false);
});

test('dock press moves its reflection and clears it on release or hiding', () => {
  const {def, instance, wx} = dock();
  const bar = instance();
  wx.getWindowInfo = () => ({windowWidth:375});
  bar.onTabPress({ ...tap({index:0}), touches:[{clientX:100}] });
  assert.equal(bar.data.pressed, true);
  assert.ok(bar.data.lightX > 50);
  bar.onTabRelease();
  assert.equal(bar.data.pressed, false);
  assert.equal(bar.data.lightX, 50);
  bar.onTabPress(tap({index:2}));
  def.pageLifetimes.hide.call(bar);
  assert.equal(bar.data.pressed, false);
  bar.data.motionClass = 'motion-off';
  bar.onTabPress(tap({index:0}));
  assert.equal(bar.data.pressed, false);
});
