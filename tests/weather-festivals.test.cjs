const test = require('node:test'), assert = require('node:assert/strict');
const { createWeatherService, coordinates, TTL } = require('../cloudfunctions/piggymiApi/weather');
const { createWeatherWidget, describeWeather, initial } = require('../miniprogram/services/weather-widget');
const { festivalOn, upcomingFestival } = require('../miniprogram/services/festivals');
const { createHandler } = require('../cloudfunctions/piggymiApi/handler');
const { database } = require('./cloud-fixture.cjs');
const NOW = Date.parse('2026-10-16T03:00:00Z');
function weather(at = NOW) { return { temperature: 28.4, weatherCode: 2, isDay: true, fetchedAt: at, observedAt: at }; }
function upstream(at = NOW) { return { current: { temperature_2m: 28.4, weather_code: 2, is_day: 1, time: at / 1000 } }; }
function fixture(autoRefresh = true) {
  let time = NOW, granted, privacy = false;
  const saved = new Map(), calls = [], view = { ...initial }, locationCalls = [], city = { id: '1', name: '新加坡', latitude: 1.35, longitude: 103.82 };
  const platform = {
    getStorageSync: key => saved.get(key), setStorageSync: (key, value) => saved.set(key, structuredClone(value)),
    getSetting: ({ success }) => success({ authSetting: { 'scope.userFuzzyLocation': granted } }),
    requirePrivacyAuthorize: ({ success }) => { locationCalls.push('privacy'); success({}); },
    getPrivacySetting: ({ success }) => success({ needAuthorization: privacy }),
    getFuzzyLocation: ({ type, success }) => { locationCalls.push(type); granted = true; success({ latitude: 1.352083, longitude: 103.819836 }); }
  };
  let handler=async(action,data)=>{calls.push({action,data});return {ok:true,data:action==='weather.cities'?{items:[city]}:action==='weather.locate'?{city:{name:'新加坡',latitude:1.3,longitude:103.9}}:weather(time)};};
  const paired={canShare:false,sharing:false,version:null,partnerId:null,partner:{status:'unpaired',weather:null}};
  const client={get call(){return async(action,data)=>['weather.pair','weather.sharing'].includes(action)?{ok:true,data:paired}:handler(action,data);},set call(value){handler=value;}};
  const widget = createWeatherWidget({ autoRefresh, platform, client, userId: 'a', environment: 'test', now: () => time, onChange: patch => Object.assign(view, patch) });
  return { widget, platform, client, view, saved, calls, locationCalls, city, tick: value => { time += value; }, grant: value => { granted = value; }, privacy: value => { privacy = value; } };
}
test('weather proxy rounds coordinates before external calls, joins requests and expires cache', async () => {
  let time = NOW, release; const urls = [];
  const service = createWeatherService({ now: () => time, request: url => { urls.push(new URL(url)); return new Promise(resolve => { release = resolve; }); } });
  const first = service.call('weather.current', { latitude: 1.352083, longitude: 103.819836 });
  const second = service.call('weather.current', { latitude: 1.36, longitude: 103.81 });
  await Promise.resolve();
  assert.equal(urls.length, 1); assert.equal(urls[0].searchParams.get('latitude'), '1.4'); assert.equal(urls[0].searchParams.get('longitude'), '103.8');
  assert.equal(urls[0].searchParams.get('timeformat'), 'unixtime'); release(upstream());
  const [a, b] = await Promise.all([first, second]); assert.deepEqual(a, b); assert.equal(a.temperature, 28.4); assert.equal(a.isDay, true); assert.equal(a.latitude, undefined);
  await service.call('weather.current', { latitude: 1.4, longitude: 103.8 }); assert.equal(urls.length, 1);
  time += TTL; const expired = service.call('weather.current', { latitude: 1.4, longitude: 103.8 }); await Promise.resolve(); assert.equal(urls.length, 2); release(upstream(time)); assert.equal((await expired).fetchedAt, time);
});
test('weather proxy rejects malformed inputs and upstream failures without caching a false temperature', async () => {
  let calls = 0; const service = createWeatherService({ request: async () => { calls++; return { current: { temperature_2m: null } }; } });
  for (const data of [{}, { latitude: null, longitude: 0 }, { latitude: 91, longitude: 0 }, { latitude: 0, longitude: '1' }]) await assert.rejects(service.call('weather.current', data), { code: 'INVALID_INPUT' });
  for (let i = 0; i < 2; i++) await assert.rejects(service.call('weather.current', { latitude: 0, longitude: 0 }), { code: 'WEATHER_UNAVAILABLE' });
  assert.equal(calls, 2); assert.deepEqual(coordinates({ latitude: -1.36, longitude: -103.82 }), { latitude: -1.4, longitude: -103.8 });
});
test('city search encodes user text, limits results, and returns rounded city data', async () => {
  let url; const service = createWeatherService({ request: async value => { url = new URL(value); return { results: [{ id: 1, name: '新加坡', country: '新加坡', latitude: 1.352, longitude: 103.819 }] }; } });
  const result = await service.call('weather.cities', { query: ' 新加坡&count=999 ' });
  assert.equal(url.hostname, 'geocoding-api.open-meteo.com'); assert.equal(url.searchParams.get('name'), '新加坡&count=999'); assert.equal(url.searchParams.get('count'), '5');
  assert.deepEqual(result.items[0], { id: '1', name: '新加坡', detail: '新加坡', latitude: 1.4, longitude: 103.8 });
  await assert.rejects(service.call('weather.cities', { query: 'a' }), { code: 'INVALID_INPUT' });
});
test('weather handler requires trusted WeChat identity and performs no couple database reads or writes', async () => {
  const db = database(), calls = [];
  let context = { APPID: 'test', OPENID: 'a', SOURCE: 'wx_client' };
  const handler = createHandler({ db, env: 'test', appId: 'test', cloud: { getWXContext: () => context }, weather: { call: async (action, data) => { calls.push({ action, data }); return weather(); } } });
  assert.equal((await handler({ action: 'weather.current', data: { latitude: 1, longitude: 103 } })).ok, true);
  assert.deepEqual(db.reads, []); assert.equal(db.records.size, 0);
  context = { APPID: 'foreign', OPENID: 'a' };
  assert.equal((await handler({ action: 'weather.current' })).error.code, 'UNAUTHORIZED'); assert.equal(calls.length, 1);
});
test('weather never locates before opting in, coarsens the request, and persists no current coordinates', async () => {
  const s = fixture(); try {
    await s.widget.show(); assert.equal(s.calls.length, 0); assert.deepEqual(s.locationCalls, []);
    await s.widget.enableLocation(); assert.deepEqual(s.locationCalls, ['privacy', 'wgs84']);
    assert.deepEqual(s.calls.find(c=>c.action==='weather.current'), { action: 'weather.current', data: { latitude: 1.4, longitude: 103.8 } });
    assert.equal(s.view.weather.temperature, 28); assert.equal(s.view.weather.location, '新加坡');
    assert.equal(JSON.stringify([...s.saved.values()]).includes('1.352083'),false);assert.equal(JSON.stringify([...s.saved.values()]).includes('103.819836'),false);assert.deepEqual([...s.saved.values()][0].city,{name:'新加坡',latitude:1.3,longitude:103.9});
    await s.widget.show(); assert.equal(s.calls.filter(c=>c.action==='weather.current').length, 1); assert.equal(s.locationCalls.length, 2);
    s.tick(TTL); await s.widget.show(); assert.equal(s.calls.filter(c=>c.action==='weather.current').length, 2); assert.equal(s.locationCalls.length, 3);
  } finally { s.widget.hide(); }
});
test('revoked permission clears the weather and never prompts or locates on automatic return', async () => {
  const s = fixture(); try {
    await s.widget.show(); await s.widget.enableLocation(); s.grant(false); await s.widget.show();
    assert.equal(s.view.weather, null); assert.equal(s.view.locationDenied, true); assert.equal(s.calls.filter(c=>c.action==='weather.current').length, 1); assert.equal(s.locationCalls.length, 2);
    assert.equal([...s.saved.values()][0].result, null);
    s.grant(true); s.privacy(true); await s.widget.show(); assert.equal(s.view.weather, null); assert.equal(s.locationCalls.length, 2);
  } finally { s.widget.hide(); }
});
test('declining first location authorization allows manual city weather without any further location access', async () => {
  const s = fixture(); try {
    s.platform.getFuzzyLocation = ({ fail }) => { s.locationCalls.push('denied'); fail({ errMsg: 'getFuzzyLocation:fail auth deny' }); };
    await s.widget.show(); await s.widget.enableLocation(); assert.equal(s.view.weather, null); assert.equal(s.view.locationDenied, true); assert.equal(s.calls.length, 0);
    await s.widget.searchCities('新加坡'); assert.equal(s.view.cities[0].name, '新加坡');
    await s.widget.useCity(s.view.cities[0]); assert.equal(s.view.weather.location, '新加坡'); assert.equal(s.view.locationDenied, false);
    await s.widget.show(); assert.equal(s.calls.filter(value => value.action === 'weather.current').length, 1); assert.equal(s.locationCalls.length, 2);
    await s.widget.disable(); await s.widget.show(); assert.equal(s.view.weather, null); assert.equal([...s.saved.values()][0].mode, 'off'); assert.equal([...s.saved.values()][0].result, null);
  } finally { s.widget.hide(); }
});
test('weather failure retains a marked recent cache, hides expired data and never shows null temperature as zero', async () => {
  const s = fixture(); try {
    await s.widget.show(); await s.widget.useCity(s.city); s.tick(TTL);
    s.client.call = async () => ({ ok: false, error: { code: 'WEATHER_UNAVAILABLE', message: '天气暂不可用' } });
    await s.widget.show(); assert.equal(s.view.weather.stale, true); assert.match(s.view.weatherError, /暂不可用/);
    s.tick(6 * 3600000); await s.widget.show(); assert.equal(s.view.weather, null);
    s.client.call = async () => ({ ok: true, data: { ...weather(), temperature: null } });
    await s.widget.refresh(); assert.equal(s.view.weather, null); assert.ok(s.view.weatherError);
  } finally { s.widget.hide(); }
});
test('hidden or replaced weather requests cannot update the view or persist an old result', async () => {
  const s = fixture(); try {
    await s.widget.show(); let release; s.client.call = () => new Promise(resolve => { release = resolve; });
    const pending = s.widget.useCity(s.city); await new Promise(resolve=>setImmediate(resolve)); s.widget.hide(); const snapshot = structuredClone(s.view);
    release({ ok: true, data: weather() }); await pending; assert.deepEqual(s.view, snapshot); assert.equal([...s.saved.values()][0].result, null);
    const otherView = {}, other = createWeatherWidget({ platform: s.platform, client: s.client, userId: 'b', environment: 'test', onChange: patch => Object.assign(otherView, patch) });
    await other.show(); assert.equal(otherView.weather, null); other.hide();
  } finally { s.widget.hide(); }
});
test('out-of-order city searches and disabled widgets ignore earlier responses', async () => {
  const s = fixture(); try {
    await s.widget.show(); const releases = []; s.client.call = () => new Promise(resolve => releases.push(resolve));
    const first = s.widget.searchCities('上海'), second = s.widget.searchCities('新加坡');
    releases[1]({ ok: true, data: { items: [s.city] } }); await second; releases[0]({ ok: true, data: { items: [{ name: '上海' }] } }); await first;
    assert.equal(s.view.cities[0].name, '新加坡');
    const pending = s.widget.searchCities('上海'); await s.widget.disable(); releases[2]({ ok: true, data: { items: [s.city] } }); await pending;
    assert.deepEqual(s.view.cities, []); assert.equal(s.view.searching, false);
  } finally { s.widget.hide(); }
});
test('weather code labels distinguish nights, rain, snow and unknown conditions', () => {
  assert.equal(describeWeather(0, false).icon, '🌙'); assert.equal(describeWeather(0, true).icon, '☀️');
  assert.equal(describeWeather(65, true).label, '大雨'); assert.equal(describeWeather(95, true).label, '雷雨'); assert.equal(describeWeather(85, true).label, '雪'); assert.equal(describeWeather(999, true).label, '天气');
});
test('festival labels include lunar dates, new year eve, overlaps and ignore leap months or ordinary days', () => {
  assert.equal(festivalOn('2026-02-16'), '除夕'); assert.equal(festivalOn('2026-02-17'), '春节');
  assert.equal(festivalOn('2026-06-19'), '端午节'); assert.equal(festivalOn('2026-09-25'), '中秋节');
  assert.equal(festivalOn('2020-10-01'), '中秋节 · 国庆节'); assert.equal(festivalOn('2023-03-22'), '');
  assert.deepEqual(upcomingFestival('2026-12-22'), { label:'圣诞节', days:3 });
  assert.equal(upcomingFestival('2026-12-21'), null);
  assert.deepEqual(upcomingFestival('2026-09-24'), { label:'中秋节', days:1 });
  assert.equal(festivalOn('2026-10-16'), ''); assert.equal(festivalOn('2027-01-01'), '元旦'); assert.equal(festivalOn(null), '');
});
test('weather reads do not invalidate couple records in the shared read cache', async () => {
  const { createReadClient } = require('../miniprogram/services/read-cache');
  const calls = [], client = createReadClient({ async call(action) { calls.push(action); return { ok: true, data: action.startsWith('weather.') ? weather() : { items: [] } }; } }, { session: { currentUserId: () => 'a' } });
  await client.read('wish.list'); await client.call('weather.current', { latitude: 1, longitude: 103 }); await client.call('weather.cities', { query: '上海' }); await client.read('wish.list');
  assert.deepEqual(calls, ['wish.list', 'weather.current', 'weather.cities']); assert.equal(client.stats.writes, 0);
});
test('a visible weather widget refreshes after thirty minutes and cancels its timer on hide', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = fixture(); try {
    await s.widget.show(); await s.widget.useCity(s.city); assert.equal(s.calls.length, 1);
    s.tick(TTL); t.mock.timers.tick(TTL);
    for (let i = 0; i < 8; i++) await Promise.resolve();
    assert.equal(s.calls.length, 2); assert.equal(s.view.weather.stale, false);
    s.widget.hide(); s.tick(TTL); t.mock.timers.tick(TTL); await Promise.resolve(); assert.equal(s.calls.length, 2);
  } finally { s.widget.hide(); }
});
test('home updates its festival and daily timeline after midnight while still visible', async t => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const { createRuntime } = require('../miniprogram/services/client');
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-09-24T15:59:59Z') });
  const store = new Map(), timers = new Map(); let nextTimer = 0;
  const platform = { getStorageSync: key => store.get(key), setStorageSync: (key, value) => store.set(key, structuredClone(value)) };
  const app = { globalData: createRuntime(platform, { dataMode: 'local', localTestTools: true }) };
  await app.globalData.client.call('profile.get'); await app.globalData.client.call('space.create'); await app.globalData.client.call('moment.create', { requestId: 'before', mood: 'calm' });
  const file = path.resolve('miniprogram/pages/index/index.js'); let definition;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Date, Page: value => { definition = value; }, wx: platform, getApp: () => app, require: name => require(path.resolve(path.dirname(file), name)), setTimeout: (callback, delay) => { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; }, clearTimeout: id => timers.delete(id) });
  const page = { ...definition, data: structuredClone(definition.data), setData: patch => Object.assign(page.data, patch) };
  await page.onShow(); assert.equal(page.data.festival, ''); assert.equal(page.data.festivalHint, '还有 1 天 · 中秋节'); assert.equal(page.data.items.length, 1);
  const midnight = timers.get(page._midnightTimer); assert.equal(midnight.delay, 1050);
  t.mock.timers.tick(2000); await midnight.callback();
  assert.equal(page.data.festival, '中秋节'); assert.equal(page.data.festivalHint, ''); assert.equal(page.data.timelineDate, '2026-09-25'); assert.equal(page.data.items.length, 0);
  page.onHide(); assert.equal(timers.has(page._midnightTimer), false);
});
test('logout removes the signed-in users local weather city and cached reading', () => {
  const { logout } = require('../miniprogram/services/account-actions');
  const saved = new Map([['piggymi.weather.v1:test:a', { mode: 'city', result: weather() }]]), platform = { removeStorageSync: key => saved.delete(key), reLaunch() {} };
  const app = { globalData: { env: 'test', session: { currentUserId: () => 'a' }, logout() {} } };
  const page = { data: { busy: false, loading: false }, setData: patch => Object.assign(page.data, patch) };
  logout(page, platform, app, [page]); assert.equal(saved.has('piggymi.weather.v1:test:a'), false);
});

test('every weather condition resolves a packaged compact glyph, including night and unknown codes',()=>{
 const fs=require('node:fs'),path=require('node:path');
 for(const code of [0,1,2,3,45,48,51,56,61,65,67,71,85,80,95,99,999])for(const day of [true,false]){
   const value=describeWeather(code,day),bytes=fs.readFileSync(path.resolve('miniprogram/images/weather',value.glyph+'.png'));
   assert.equal(bytes.subarray(1,4).toString(),'PNG');
 }
 assert.equal(describeWeather(0,false).glyph,'moon');assert.equal(describeWeather(0,true).glyph,'sun');
});

test('polling environment marks idle weather stale without periodic network access', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const s = fixture(false);
  try {
    await s.widget.show();
    await s.widget.useCity(s.city);
    const count = s.calls.length;
    s.tick(TTL);
    t.mock.timers.tick(TTL);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(s.calls.length, count);
    assert.equal(s.view.weather.stale, true);
    await s.widget.refresh();
    assert.ok(s.calls.length > count);
  } finally { s.widget.hide(); }
});
