const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { setup, pair, ok, database } = require('./cloud-fixture.cjs');
const { createHandler } = require('../cloudfunctions/piggymiApi/handler');
const { createWeatherWidget } = require('../miniprogram/services/weather-widget');
const { customMood } = require('../miniprogram/domain/daily');
const { timelineRows, dailyMoodRows } = require('../miniprogram/services/journal-presentation');
const { segments, position } = require('../miniprogram/services/mood-drawing');
const city = { name:'新加坡', latitude:1.35, longitude:103.82 };
const reading = () => ({ temperature:28, weatherCode:1, isDay:true, observedAt:Date.now(), fetchedAt:Date.now() });
function weatherCloud(service) {
  const db = database(), calls = [];
  const callAs = openid => createHandler({ db, env:'test-env', appId:'test-app', cloud:{ getWXContext:() => ({ APPID:'test-app', OPENID:openid, SOURCE:'wx_client' }), getTempFileURL:async () => ({ fileList:[] }) }, weather:{ async call(action, data) { calls.push({ action, data }); return service ? service(action, data) : reading(); } } });
  return { db, calls, A:callAs('A'), B:callAs('B'), C:callAs('C') };
}
test('one member refreshes an offline partners fixed city without receiving its coordinates', async () => {
  const s = weatherCloud(); await pair(s);
  await ok(s.B, 'weather.configure', { mode:'city', city });
  await ok(s.B, 'weather.sharing', { enabled:true });
  const result = await ok(s.A, 'weather.refresh');
  assert.equal(result.partner.status, 'ready'); assert.equal(result.partner.weather.location, '新加坡');
  assert.equal(s.calls.length, 1); assert.equal(s.calls[0].data.latitude, 1.4);
  assert.equal(JSON.stringify(result).includes('latitude'), false);
  assert.equal((await ok(s.B, 'weather.pair')).settings.city.latitude, 1.4);
  await ok(s.B, 'weather.sharing', { enabled:false });
  assert.equal((await ok(s.A, 'weather.refresh')).partner.status, 'off'); assert.equal(s.calls.length, 1);
  await ok(s.C, 'profile.get'); await ok(s.C, 'space.create');
  await ok(s.C, 'weather.refresh'); assert.equal(s.calls.length, 1);
});
test('pending partner weather cannot republish after sharing, city or pairing changes', async () => {
  for (const change of ['off', 'city', 'unbind']) {
    let release;
    const s = weatherCloud(() => new Promise(resolve => { release = resolve; })); await pair(s);
    await ok(s.B, 'weather.configure', { mode:'city', city }); await ok(s.B, 'weather.sharing', { enabled:true });
    const pending = ok(s.A, 'weather.refresh');
    while (!release) await new Promise(resolve => setImmediate(resolve));
    if (change === 'off') await ok(s.B, 'weather.sharing', { enabled:false });
    if (change === 'city') await ok(s.B, 'weather.configure', { mode:'city', city:{ name:'上海', latitude:31.2, longitude:121.5 } });
    if (change === 'unbind') await ok(s.B, 'space.unbind');
    release(reading()); const result = await pending;
    assert.equal(result.partner.weather, null);
  }
});
test('device location is never retained as a refresh target; upstream failure keeps an existing snapshot', async () => {
  let fail = false;
  const s = weatherCloud(() => { if (fail) throw Error('offline'); return reading(); }); await pair(s);
  await ok(s.B, 'weather.configure', { mode:'city', city }); await ok(s.B, 'weather.sharing', { enabled:true });
  const first = await ok(s.A, 'weather.refresh'); fail = true;
  const failed = await ok(s.A, 'weather.refresh'); assert.deepEqual(failed.partner.weather, first.partner.weather); assert.ok(failed.refreshError);
  await ok(s.B, 'weather.configure', { mode:'location', latitude:1.352083, longitude:103.819836 });
  const settings = (await ok(s.B, 'weather.pair')).settings; assert.deepEqual(settings, { mode:'location' });
  const count = s.calls.length; await ok(s.A, 'weather.refresh'); assert.equal(s.calls.length, count);
});
test('widget migrates its selected city and starts own and partner refresh together', async () => {
  const saved = new Map([['piggymi.weather.v1:test:a', { mode:'city', city }]]), calls = [], releases = {}, view = {};
  let settings = null;
  const state = () => ({ cityRefresh:true, settings, sharing:true, canShare:true, version:'v', partnerId:'b', partner:{ status:'waiting', weather:null } });
  const client = { async call(action, data) {
    calls.push(action);
    if (action === 'weather.configure') { settings = data; return { ok:true, data:state() }; }
    if (action === 'weather.pair') return { ok:true, data:state() };
    return new Promise(resolve => { releases[action] = resolve; });
  } };
  const widget = createWeatherWidget({ client, userId:'a', partnerId:'b', environment:'test', platform:{ getStorageSync:key => saved.get(key), setStorageSync:(key,value) => saved.set(key, structuredClone(value)) }, onChange:patch => Object.assign(view, patch) });
  try {
    const pending = widget.show();
    while (!releases['weather.current'] || !releases['weather.refresh']) await new Promise(resolve => setImmediate(resolve));
    assert.ok(calls.includes('weather.configure')); assert.equal(settings.city.name, '新加坡');
    releases['weather.refresh']({ ok:true, data:{ ...state(), partner:{ status:'ready', weather:{ ...reading(), location:'上海' } } } });
    releases['weather.current']({ ok:true, data:reading() }); await pending;
    assert.equal(view.weather.location, '新加坡'); assert.equal(view.partnerWeather.location, '上海');
  } finally { widget.hide(); }
});
test('a failed city sync keeps the local selection and retries without publishing to the old city', async () => {
  const saved = new Map(), requests = [], view = {}; let fail = true, settings = {mode:'city', city:{name:'上海',latitude:31.2,longitude:121.5}};
  const state = () => ({cityRefresh:true,settings,sharing:true,canShare:true,version:'v',partnerId:'b',partner:{status:'off',weather:null}});
  const client = { async call(action, data) {
    requests.push({action, data});
    if (action === 'weather.configure') { if (fail) return {ok:false,error:{message:'offline'}}; settings = data; }
    return {ok:true,data:action === 'weather.current' ? reading() : state()};
  } };
  const widget = createWeatherWidget({client,userId:'a',partnerId:'b',environment:'test',platform:{getStorageSync:key => saved.get(key),setStorageSync:(key,value) => saved.set(key,structuredClone(value))},onChange:patch => Object.assign(view,patch)});
  try {
    await widget.show(); await widget.useCity(city);
    assert.equal(view.weather.location,'新加坡'); assert.ok(view.settingsError);
    assert.equal(requests.filter(item => item.action === 'weather.current').at(-1).data.shareVersion,undefined);
    widget.hide(); fail = false; await widget.show();
    assert.equal(settings.city.name,'新加坡'); assert.equal(view.settingsError,'');
    assert.equal(saved.get('piggymi.weather.v1:test:a').settingsPending,false);
  } finally { widget.hide(); }
});
test('keyboard emoji and drawings survive cloud reads, calendar summaries and replacing todays mood', async () => {
  const s = setup(); await pair(s);
  const emoji = { type:'emoji', emoji:'👩🏽‍❤️‍👨🏻', label:'一起开心' };
  const first = await ok(s.A, 'moment.setMood', { mood:'custom', customMood:emoji });
  const other = await ok(s.B, 'moment.get', { id:first._id }); assert.deepEqual(other.customMood, emoji);
  assert.equal(timelineRows([other], null)[0].moodLabel, '一起开心');
  const drawing = { type:'drawing', label:'困困脸', strokes:[[[35, 35]], [[65, 35]], [[40, 65], [50, 70], [60, 65]]] };
  const second = await ok(s.A, 'moment.setMood', { mood:'custom', customMood:drawing }); assert.equal(second._id, first._id);
  const summary = (await ok(s.B, 'moment.calendar', { month:second.recordDate.slice(0, 7) })).days.find(day => day.date === second.recordDate);
  assert.deepEqual(summary.moods[0].customMood, drawing);
  assert.deepEqual(dailyMoodRows(summary, { _id:second.ownerId, nickname:'我' })[0].customMood, drawing);
  await ok(s.C, 'profile.get'); await ok(s.C, 'space.create');
  assert.equal((await s.C({ action:'moment.get', data:{ id:first._id } })).error.code, 'FORBIDDEN');
  await ok(s.A, 'moment.setMood', { mood:'calm' });
  assert.equal((await ok(s.B, 'moment.get', { id:first._id })).customMood, null);
});
test('malformed and empty drawings fail without replacing a saved mood', async () => {
  const s = setup(); await pair(s); const first = await ok(s.A, 'moment.setMood', { mood:'happy' });
  for (const custom of [null, { type:'emoji', emoji:'' }, { type:'drawing', strokes:[] }, { type:'drawing', strokes:[[[NaN, 5]]] }, { type:'drawing', strokes:[[[0, 0]]] }]) {
    assert.throws(() => customMood(custom), { code:'INVALID_INPUT' });
    assert.equal((await s.A({ action:'moment.setMood', data:{ mood:'custom', customMood:custom } })).error.code, 'INVALID_INPUT');
  }
  assert.equal((await ok(s.B, 'moment.get', { id:first._id })).mood, 'happy');
});
test('face drawing uses normalized points, undo and clear, and emits the preview on save', () => {
  const file = path.resolve('miniprogram/components/mood-editor/index.js'); let definition, saved;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Component:value => { definition = value; }, require:name => require(path.resolve(path.dirname(file), name)) });
  const editor = { ...definition.methods, data:structuredClone(definition.data), setData(patch) { Object.assign(this.data, patch); }, triggerEvent(name, value) { saved = value; }, createSelectorQuery() { return { select() { return this; }, boundingClientRect(callback) { callback({left:10, top:20, width:200, height:200}); return this; }, exec() {} }; } };
  editor.onType({ currentTarget:{ dataset:{ type:'drawing' } } });
  editor.onStart({ touches:[{clientX:80, clientY:90}] }); editor.onMove({ touches:[{clientX:100, clientY:110}] }); editor.onEnd();
  assert.equal(editor.data.strokes[0].length, 2); assert.equal(segments(editor.data.strokes).length, 1);
  editor.onSave(); assert.equal(saved.customMood.type, 'drawing');
  editor.onUndo(); assert.equal(editor.data.strokes.length, 0);
  editor.onStart({ touches:[{clientX:110, clientY:120}] }); editor.onEnd(); editor.onClear(); assert.equal(editor.data.strokes.length, 0);
  let measure;
  editor.createSelectorQuery = () => ({ select() { return this; }, boundingClientRect(callback) { measure = callback; return this; }, exec() {} });
  editor.onStart({ touches:[{clientX:80, clientY:90}] }); editor.onMove({ touches:[{clientX:100, clientY:110}] }); editor.onEnd();
  measure({left:10, top:20, width:200, height:200});
  assert.equal(editor.data.strokes[0].length, 2, 'a quick stroke ending before layout measurement is retained');
  assert.ok(Math.hypot(...position({clientX:-50, clientY:-50}, {left:0, top:0, width:100, height:100}).map(n => n - 50)) < 49);
});
test('drawing beyond the old stroke and point caps stays editable and survives cloud storage', async () => {
  const file = path.resolve('miniprogram/components/mood-editor/index.js'); let definition, saved;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Component:value => { definition = value; }, require:name => require(path.resolve(path.dirname(file), name)) });
  const editor = { ...definition.methods, data:structuredClone(definition.data), setData(patch) { Object.assign(this.data, patch); }, triggerEvent(name, value) { saved = value; }, createSelectorQuery() { return { select() { return this; }, boundingClientRect(callback) { callback({left:0, top:0, width:100, height:100}); return this; }, exec() {} }; } };
  editor.onType({ currentTarget:{ dataset:{ type:'drawing' } } });
  for (let i = 0; i < 40; i++) {
    editor.onStart({ touches:[{clientX:35, clientY:35}] });
    for (let j = 0; j < 8; j++) editor.onMove({ touches:[{clientX:j % 2 ? 40 : 60, clientY:40 + j}] });
    editor.onEnd();
  }
  assert.equal(editor.data.strokes.length, 40);
  assert.ok(editor.data.strokes.flat().length > 160);
  editor.onUndo(); assert.equal(editor.data.strokes.length, 39);
  editor.onSave(); assert.equal(saved.customMood.strokes.length, 39);
  const s = setup(); await pair(s);
  const record = await ok(s.A, 'moment.setMood', saved);
  assert.deepEqual((await ok(s.B, 'moment.get', {id:record._id})).customMood, JSON.parse(JSON.stringify(saved.customMood)));
});
test('custom mood save failure keeps its editor open and account changes clear it', async () => {
  const file = path.resolve('miniprogram/pages/index/index.js'); let definition, failure = true;
  const state = { session:{ currentUserId:() => 'a' }, client:{ call:async () => failure ? { ok:false, error:{message:'离线，请重试'} } : {ok:true, data:{}} } };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Page:value => { definition = value; }, wx:{}, getApp:() => ({globalData:state}), require:name => require(path.resolve(path.dirname(file), name)) });
  const page = { ...definition, _visible:true, data:{ ...structuredClone(definition.data), moodSheet:true, customMoodOpen:true }, setData(patch) { Object.assign(this.data, patch); } };
  await page.saveMood({ mood:'custom', customMood:{type:'emoji', emoji:'🥹'} });
  assert.equal(page.data.moodSheet, true); assert.equal(page.data.customMoodOpen, true); assert.equal(page.data.error, '离线，请重试'); assert.equal(page.data.busy, false);
  page.setData({myMood:'custom',myCustomMood:{type:'emoji',emoji:'🥹'}});page.onScopeCleared();
  assert.equal(page.data.moodSheet, false); assert.equal(page.data.customMoodOpen, false); assert.equal(page.data.myCustomMood, null);
});

test('preset faces resolve packaged icons and never leak into custom or empty moods', () => {
  const file = path.resolve('miniprogram/components/mood-face/index.js'); let definition;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Component:value => { definition = value; }, require:name => require(path.resolve(path.dirname(file), name)) });
  const face = { data:structuredClone(definition.data), setData(patch) { Object.assign(this.data, patch); } };
  const select = (mood, custom) => definition.observers['mood, custom'].call(face, mood, custom);
  for (const { id, label } of require('../miniprogram/domain/daily').moods) {
    select(id);
    assert.equal(face.data.label, label);
    const bytes = fs.readFileSync(path.resolve('miniprogram', face.data.presetIcon.slice(1)));
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
  }
  select('custom', { type:'emoji', emoji:'🥰', label:'被爱着' });
  assert.equal(face.data.presetIcon, ''); assert.equal(face.data.emoji, '🥰');
  select('happy'); assert.equal(face.data.emoji, '');
  select('custom', { type:'drawing', strokes:[[[40, 40], [50, 50]]], label:'画的心情' });
  assert.equal(face.data.presetIcon, ''); assert.ok(face.data.lines.length);
  select(''); assert.equal(face.data.presetIcon, ''); assert.equal(face.data.lines.length, 0); assert.equal(face.data.label, '未记录');
});

test('the sixth preset mood saves in cloud and is readable by the paired partner',async()=>{
 const s=setup();await pair(s);
 const saved=await ok(s.A,'moment.setMood',{mood:'restless'});
 const read=await ok(s.B,'moment.get',{id:saved._id});assert.equal(read.mood,'restless');
 assert.equal(require('../miniprogram/domain/daily').moodFor(read.mood).label,'烦躁');
});

test('saved faces and check-in text expand, dismiss on hide and leave picker taps alone',()=>{
  const file=path.resolve('miniprogram/components/mood-face/index.js');
  let component;
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{Component:value=>{component=value;},require:name=>require(path.resolve(path.dirname(file),name))});
  const face={data:{...component.data,mood:'happy'},setData(data){Object.assign(this.data,data);},...component.methods};
  face.openPreview();assert.equal(face.data.expanded,false);
  face.data.zoomable=true;face.openPreview();assert.equal(face.data.expanded,true);
  component.pageLifetimes.hide.call(face);assert.equal(face.data.expanded,false);
  face.data={mark:'👨‍👩‍👧‍👧'};
  component.observers.mark.call(face,face.data.mark);
  const large=face.data.markSize;
  face.openPreview();assert.equal(face.data.expanded,true);
  component.observers.mark.call(face,'(✿◠‿◠)');
  assert.equal(face.data.expanded,false);assert.ok(face.data.markSize<large);
});
