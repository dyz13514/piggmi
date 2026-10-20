const test=require('node:test'),assert=require('node:assert/strict');
const {setup,ok,pair,database}=require('./cloud-fixture.cjs');
const {createWeatherService}=require('../cloudfunctions/piggymiApi/weather');
const {createWeatherWidget}=require('../miniprogram/services/weather-widget');
const {createHandler}=require('../cloudfunctions/piggymiApi/handler');
const {createRuntime}=require('../miniprogram/services/client');
const {createEditPage,createDetailPage}=require('../miniprogram/services/journal-pages');
const {location}=require('../miniprogram/domain/record-location');
const point={name:'海边的小店',address:'二楼靠窗',latitude:31.230416,longitude:121.473701};
const reading=()=>({temperature:22,weatherCode:1,isDay:true,observedAt:Date.now(),fetchedAt:Date.now()});
test('offline city recognition names Shanghai, Dublin and Singapore with no outbound lookup and no raw device coordinates',async()=>{
 let external=0;const service=createWeatherService({request:async()=>{external++;throw Error('must not request');}});
 for(const [latitude,longitude,name] of [[31.230416,121.473701,'上海'],[53.349805,-6.26031,'都柏林'],[1.352083,103.819836,'新加坡']]){
  const value=await service.call('weather.locate',{latitude,longitude});assert.equal(value.city.name,name);assert.equal(JSON.stringify(value).includes(String(latitude)),false);
 }
 assert.equal(external,0);await assert.rejects(service.call('weather.locate',{latitude:91,longitude:0}),{code:'INVALID_INPUT'});
});
test('located city can refresh offline partner weather while the response keeps city-centre coordinates private',async()=>{
 const db=database(),calls=[];const handler=id=>createHandler({db,env:'test-env',appId:'test-app',cloud:{getWXContext:()=>({APPID:'test-app',OPENID:id,SOURCE:'wx_client'}),getTempFileURL:async()=>({fileList:[]})},weather:{call:async(action,data)=>{calls.push({action,data});return reading();}}});
 const s={A:handler('A'),B:handler('B')};await pair(s);
 await ok(s.B,'weather.configure',{mode:'location',city:{name:'上海',latitude:31.2,longitude:121.5}});await ok(s.B,'weather.sharing',{enabled:true});
 const result=await ok(s.A,'weather.refresh');assert.equal(result.partner.weather.location,'上海');assert.equal(calls.length,1);assert.equal(JSON.stringify(result).includes('latitude'),false);
 await ok(s.B,'weather.sharing',{enabled:false});await ok(s.A,'weather.refresh');assert.equal(calls.length,1);
});
test('legacy location cache resolves a city on next show, publishes only its public centre and handles sharing refresh',async()=>{
 const saved=new Map([['piggymi.weather.v1:test:a',{mode:'location',result:reading()}]]),view={},calls=[];let settings={mode:'location'},sharing=false;
 const pairValue=()=>({cityRefresh:true,settings,defaultSharing:true,canShare:true,sharing,version:sharing?'v':null,partnerId:'b',partner:{status:'ready',weather:{...reading(),location:'都柏林'}}});
 const client={async call(action,data){calls.push({action,data});if(action==='weather.locate')return {ok:true,data:{city:{name:'上海',latitude:31.2,longitude:121.5}}};if(action==='weather.configure')settings=data;if(action==='weather.sharing')sharing=true;return {ok:true,data:action==='weather.current'?reading():pairValue()};}};
 const platform={getStorageSync:k=>saved.get(k),setStorageSync:(k,v)=>saved.set(k,structuredClone(v)),getSetting:o=>o.success({authSetting:{'scope.userFuzzyLocation':true}}),getFuzzyLocation:o=>o.success({latitude:31.230416,longitude:121.473701})};
 const widget=createWeatherWidget({platform,client,userId:'a',partnerId:'b',environment:'test',onChange:p=>Object.assign(view,p)});
 try{await widget.show();assert.equal(view.weather.location,'上海');assert.equal(view.partnerWeather.location,'都柏林');assert.equal(view.sharing,true);assert.ok(calls.some(c=>c.action==='weather.refresh'));assert.equal(JSON.stringify([...saved.values()]).includes('31.230416'),false);assert.equal(settings.city.name,'上海');}finally{widget.hide();}
});
test('journal map points round trip, are author editable, cherish snapshots survive source edits and clearing hides location',async()=>{
 const s=setup();await pair(s);await ok(s.C,'profile.get');await ok(s.C,'space.create');
 const m=await ok(s.A,'moment.create',{requestId:'map',text:'喝茶',location:point});assert.deepEqual((await ok(s.B,'moment.get',{id:m._id})).location,point);
 assert.equal((await s.B({action:'moment.update',data:{id:m._id,location:null}})).error.code,'FORBIDDEN');assert.equal((await s.C({action:'moment.get',data:{id:m._id}})).error.code,'FORBIDDEN');
 const memory=await ok(s.B,'moment.cherish',{id:m._id});assert.deepEqual(memory.location,point);
 await ok(s.A,'moment.update',{id:m._id,location:{...point,name:'改好的店名',address:'三楼'}});assert.equal((await ok(s.A,'moment.get',{id:m._id})).location.name,'改好的店名');assert.equal((await ok(s.B,'memory.get',{id:memory._id})).location.name,'海边的小店');
 await ok(s.B,'memory.update',{id:memory._id,location:null});assert.equal((await ok(s.A,'memory.get',{id:memory._id})).location,null);
 await ok(s.A,'moment.update',{id:m._id,text:'旧界面的修改'});assert.equal((await ok(s.A,'moment.get',{id:m._id})).location.name,'改好的店名');
 for(const bad of [{name:'x',latitude:91,longitude:0},{name:'x',latitude:0},{name:'x',longitude:'1',latitude:0},{name:'x'.repeat(81)},{name:'x',address:'y'.repeat(161)}])assert.throws(()=>location(bad),{code:'INVALID_INPUT'});
});
const bind=p=>({...p,data:structuredClone(p.data),setData(v){Object.assign(this.data,v);}});
async function editorSetup(){const values=new Map(),routes=[],maps=[];let picker;
 const platform={getStorageSync:k=>values.get(k),setStorageSync:(k,v)=>values.set(k,structuredClone(v)),navigateBack:()=>routes.push('back'),chooseLocation:o=>picker=o,openLocation:o=>maps.push(o),requirePrivacyAuthorize:o=>o.success({})};
 const app={globalData:createRuntime(platform,{dataMode:'local',localTestTools:true})};await app.globalData.client.call('profile.get');await app.globalData.client.call('space.create');
 const page=bind(createEditPage('moment',platform,()=>app));page.onLoad({});await page.onShow();return {platform,app,page,maps,pick:()=>picker};
}
test('map picker returning from background preserves text, saves edited names/details and detail opens the saved point',async()=>{
 const s=await editorSetup();s.page.onTextInput({detail:{value:'草稿不能丢'}});const pending=s.page.onChooseLocation();await new Promise(setImmediate);s.page.onHide();await s.page.onShow();s.pick().success(point);await pending;
 assert.equal(s.page.data.text,'草稿不能丢');assert.equal(s.page.data.locationName,point.name);s.page.onLocationName({detail:{value:'新的店名'}});await s.page.onSave();
 const record=(await s.app.globalData.client.call('moment.list')).data.items[0];assert.equal(record.location.name,'新的店名');assert.equal(record.location.latitude,point.latitude);
 const detail=bind(createDetailPage('moment',s.platform,()=>s.app));detail.onLoad({id:record._id});await detail.onShow();detail.onOpenLocation();assert.equal(s.maps[0].name,'新的店名');assert.equal(s.maps[0].longitude,point.longitude);
});
test('late map selection cannot fill another account draft; cancelled picker retains existing manual location',async()=>{
 const s=await editorSetup();s.page.onLocationName({detail:{value:'手写地点'}});let pending=s.page.onChooseLocation();await new Promise(setImmediate);s.pick().fail({errMsg:'chooseLocation:fail cancel'});await pending;assert.equal(s.page.data.locationName,'手写地点');
 pending=s.page.onChooseLocation();await new Promise(setImmediate);s.app.globalData.session.selectUser('demo-b');await s.app.globalData.client.call('profile.get');await s.app.globalData.client.call('space.create');s.pick().success(point);await pending;await s.page.onShow();assert.equal(s.page.data.locationName,'');assert.equal(s.page.data.location,null);
});
test('legacy shared Hangzhou name refreshes while partner is offline and is rechecked against changes',async()=>{
 const db=database(),requests=[];const handler=id=>createHandler({db,env:'test-env',appId:'test-app',cloud:{getWXContext:()=>({APPID:'test-app',OPENID:id,SOURCE:'wx_client'}),getTempFileURL:async()=>({fileList:[]})},weather:{call:async(action,data)=>{requests.push({action,data});return reading();}}});
 const s={A:handler('A'),B:handler('B')};await pair(s);const share=await ok(s.B,'weather.sharing',{enabled:true});await ok(s.B,'weather.current',{latitude:30.274,longitude:120.155,shareVersion:share.version,locationLabel:'杭州'});
 assert.equal((await ok(s.B,'weather.pair')).settings,null);requests.length=0;
 const refreshed=await ok(s.A,'weather.refresh');assert.equal(refreshed.partner.status,'ready');assert.equal(refreshed.partner.weather.location,'杭州');assert.equal(requests.length,1);assert.equal(requests[0].data.latitude,30.3);assert.equal(JSON.stringify(refreshed).includes('latitude'),false);
 await ok(s.B,'weather.sharing',{enabled:false});await ok(s.A,'weather.refresh');assert.equal(requests.length,1);
 assert.equal(require('../cloudfunctions/piggymiApi/weather-city').byName('当前位置'),null);assert.equal(require('../cloudfunctions/piggymiApi/weather-city').byName('Dublin'),null);
});
