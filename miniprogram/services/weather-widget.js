const TTL = 30 * 60 * 1000, MAX_AGE = 6 * 60 * 60 * 1000;
const { readingClient } = require('./read-cache.js');
const { touch } = require('./feedback.js');
const initial = { weather: null, weatherLoading: false, weatherError: '', settingsError:'', locationDenied: false, cities: [], cityError: '', searching: false, sharing: false, sharingBusy: false, sharingAvailable: false, canShare: false, sharingError: '', partnerWeather: null, partnerStatus: 'waiting', partnerWeatherError: '', locationStatus: '' };
function describeWeather(code, isDay) {
  if (code === 0) return { label: '晴', icon: isDay ? '☀️' : '🌙', glyph:isDay ? 'sun' : 'moon' };
  if ([1, 2].includes(code)) return { label: '多云', icon: isDay ? '🌤️' : '☁️', glyph:isDay ? 'partly' : 'cloud' };
  if (code === 3) return { label: '阴', icon: '☁️', glyph:'cloud' };
  if ([45, 48].includes(code)) return { label: '雾', icon: '🌫️', glyph:'fog' };
  if ([51, 53, 55].includes(code)) return { label: '毛毛雨', icon: '🌦️', glyph:'rain' };
  if ([56, 57, 66, 67].includes(code)) return { label: '冻雨', icon: '🌧️', glyph:'rain' };
  if ([61, 63, 65].includes(code)) return { label: code === 65 ? '大雨' : '雨', icon: '🌧️', glyph:'rain' };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { label: '雪', icon: '🌨️', glyph:'snow' };
  if ([80, 81, 82].includes(code)) return { label: '阵雨', icon: '🌦️', glyph:'rain' };
  if ([95, 96, 99].includes(code)) return { label: '雷雨', icon: '⛈️', glyph:'storm' };
  return { label: '天气', icon: '🌡️', glyph:'temperature' };
}
function validWeather(value, now) {
  return value && Number.isFinite(value.temperature) && Math.abs(value.temperature) <= 100 && Number.isInteger(value.weatherCode) && typeof value.isDay === 'boolean' && Number.isFinite(value.fetchedAt) && value.fetchedAt <= now + 60000 && now - value.fetchedAt < MAX_AGE && Number.isFinite(value.observedAt) && value.observedAt <= now + 3600000 && now - value.observedAt < MAX_AGE;
}
function clock(value) { return new Date(value + 8 * 3600000).toISOString().slice(11, 16); }
function view(value, label, stale) {
  return { ...describeWeather(value.weatherCode, value.isDay), temperature: Math.round(value.temperature), location: label, updated: clock(value.fetchedAt), stale };
}
function invoke(platform, name, options = {}) {
  return new Promise((resolve, reject) => {
    if (typeof platform[name] !== 'function') { reject({ errMsg: 'unsupported' }); return; }
    platform[name]({ ...options, success: resolve, fail: reject });
  });
}
function point(value) {
  if (!value || !Number.isFinite(value.latitude) || Math.abs(value.latitude) > 90 || !Number.isFinite(value.longitude) || Math.abs(value.longitude) > 180) throw Error('无效位置');
  return { latitude: Math.round(value.latitude * 10) / 10, longitude: Math.round(value.longitude * 10) / 10 };
}
// `direct` is an optional Open-Meteo fallback used while the cloud function is still
// undeployed. When the cloud proxy answers UNKNOWN_ACTION the widget keeps working
// instead of showing "service pending".
function createWeatherWidget({ platform, client, userId, partnerId, environment = '', onChange, now = () => Date.now(), direct = null, locationEnabled = true, subscribeUpdates, autoRefresh = true }) {
  const key = `piggymi.weather.v1:${environment}:${userId}`;
  let settingsPending = false,pairAfterLocation=false;
  let visible = false, generation = 0, busy = false, searchGeneration = 0, timer, updatesStop, initializing = false, pairDirty = false, pairRefreshing = false, pairValue = null, pairSerial = 0, shareVersion = null, sharingAvailable = false, sharingBusy = false,defaultSharing=false,canShare=false, prefs = { mode: 'off' }, saved = null;
  const emit = patch => { if (visible) onChange(patch); };
  function read() {
    prefs = { mode: 'off' }; saved = null; settingsPending = false;
    try {
      const value = platform.getStorageSync(key);
      if (value && ['location', 'city', 'off'].includes(value.mode)) {
        prefs = { mode: value.mode };
        settingsPending = value.settingsPending === true;
        if (['city','location'].includes(value.mode) && value.city && typeof value.city.name === 'string') prefs.city = { name: value.city.name.slice(0, 80), ...point(value.city) };
        if (value.mode === 'city' && !prefs.city) prefs = { mode: 'off' };
        saved = validWeather(value.result, now()) ? value.result : null;
      }
    } catch (_) { prefs = { mode: 'off' }; saved = null; }
  }
  function write() { try { platform.setStorageSync(key, { ...prefs, result: saved, settingsPending }); } catch (_) { /* A session can still show weather when local storage is unavailable. */ } }
  const label = () => prefs.city ? prefs.city.name : '附近地区';
  function render(stale = false) { emit({ locationStatus: saved && validWeather(saved, now()) && prefs.mode === 'location' ? (prefs.city ? '已定位到'+prefs.city.name : '城市暂未识别，可手动选择天气城市') : '', weather: saved && validWeather(saved, now()) ? view(saved, label(), stale || now() - saved.fetchedAt >= TTL) : null }); }
  // The cloud proxy is preferred; the direct channel only answers when the deployed
  // cloud function is too old to know the action.
  async function currentWeather(coords) {
    const publish = shareVersion && (!settingsPending || !pairValue || pairValue.cityRefresh !== true);
    const result = await client.call('weather.current', { ...coords, ...(publish ? { shareVersion, locationLabel: label() } : {}) });
    if (result.ok) {
      if (!validWeather(result.data, now()) || now() - result.data.fetchedAt >= TTL) throw Error('天气数据已过期，稍后可以重试。');
      return result.data;
    }
    const code = result.error && result.error.code;
    if (!direct || !['UNKNOWN_ACTION', 'WEATHER_UNAVAILABLE'].includes(code)) throw Object.assign(Error((result.error && result.error.message) || '天气暂时没取到。'), { code });
    const value = await direct.current(coords);
    if (!validWeather(value, now()) || now() - value.fetchedAt >= TTL) throw Error('天气数据已过期，稍后可以重试。');
    return value;
  }
  async function load(explicit = false, force = false) {
    if (!visible || busy || prefs.mode === 'off') return;
    if (prefs.mode === 'location' && !locationEnabled) {
      saved = null; write();
      emit({ weather: null, weatherLoading: false, locationDenied: false, weatherError: '暂未开放定位，请选择城市查看天气。' });
      if (shareVersion) await setSharing(false,{automatic:true});
      return;
    }
    busy = true;
    const epoch = generation, active = () => visible && generation === epoch;
    emit({ weatherLoading: true, weatherError: '', locationDenied: false, locationStatus:'' });
    try {
      let coords;
      if (prefs.mode === 'location') {
        if (explicit && platform.requirePrivacyAuthorize) await invoke(platform, 'requirePrivacyAuthorize');
        if (!explicit && platform.getPrivacySetting) {
          const privacy = await invoke(platform, 'getPrivacySetting');
          if (!active()) return;
          if (privacy.needAuthorization) { saved = null; write(); emit({ weather: null, weatherError: '请点击「使用当前位置」重新授权，或选择城市。' }); if(shareVersion)await setSharing(false,{automatic:true});return; }
        }
        if (!active()) return;
        const settings = await invoke(platform, 'getSetting');
        if (!active()) return;
        const granted = settings.authSetting && settings.authSetting['scope.userFuzzyLocation'];
        if (granted === false || (!explicit && granted !== true)) {
          saved = null; write(); emit({ weather: null, locationDenied: true, locationStatus:'', weatherError: '未开启位置权限，可以选择城市。' });if(shareVersion)await setSharing(false,{automatic:true});return;
        }
        // Check permission even for a cache hit: revoked location must not remain visible.
        if (!force && saved && prefs.city && now() - saved.fetchedAt < TTL) { render(); return; }
        coords = point(await invoke(platform, 'getFuzzyLocation', { type: 'wgs84' }));
        if(!active())return;
        const located=await client.call('weather.locate',coords);
        if(!active())return;
        if(located.ok && located.data && located.data.city){
          const city={name:located.data.city.name,...point(located.data.city)};
          if(JSON.stringify(prefs.city)!==JSON.stringify(city)){prefs={mode:'location',city};pairAfterLocation=true;settingsPending=true;write();await saveSettings();}
          if(!active())return;await ensureDefaultSharing();
        }else emit({locationStatus:'城市暂时没识别到，可在天气设置里选择城市。'});
      } else {
        if (!force && saved && now() - saved.fetchedAt < TTL) { render(); return; }
        coords = point(prefs.city);
      }
      if (!active()) return;
      const result = await currentWeather(coords);
      if (!active()) return;
      saved = result; write(); render();
    } catch (error) {
      if (!active()) return;
      const message = String(error.errMsg || error.message || '');
      if (/not authorized|not declared|api.*declared|-80424|unsupported/i.test(message)) {
        saved = null; write();
        emit({ weather:null, weatherError: '微信暂未允许调用定位接口，请确认接口已开通并更新小程序，或先选择城市。', locationStatus: '' });
      } else if (/auth deny|auth denied|authorize:fail|permission|privacy/i.test(message)) {
        saved = null; write(); emit({ weather: null, locationDenied: true, locationStatus:'', weatherError: '未开启位置权限，可以选择城市。' });if(shareVersion)await setSharing(false,{automatic:true});
      } else {
        render(true);
        const hint = error.code === 'UNKNOWN_ACTION' ? '天气服务待更新，稍后再试。'
          : /unsupported|api.*(authorized|declared)|not.*permission/i.test(message) ? '当前暂不能定位，可以选择城市。'
          : error.code || (!error.errMsg && error.message) ? error.message : '暂时没取到天气，可以重试或选择城市。';
        emit({ weatherError: hint });
      }
    } finally { if (active()) { busy = false; emit({ weatherLoading: false }); } }
  }
  function applyPair(value) {
    if (!value || typeof value.sharing !== 'boolean' || typeof value.canShare !== 'boolean' || !value.partner) throw Error('天气共享服务待更新。');
    if(partnerId!==undefined && value.partnerId!==partnerId)throw Error('配对状态已变化，请重新进入此刻。');
    pairValue = value;
    sharingAvailable = true;defaultSharing=value.defaultSharing===true;canShare=value.canShare; shareVersion = value.sharing && typeof value.version === 'string' ? value.version : null;
    const incoming = value.partner.weather, valid = validWeather(incoming, now());
    emit({ sharingAvailable: true, canShare: value.canShare, sharing: !!shareVersion, sharingError: '', partnerWeatherError: value.refreshError || '', partnerStatus: value.partner.status === 'ready' && !valid ? 'expired' : value.partner.status,
      partnerWeather: value.partner.status === 'ready' && valid ? view(incoming, incoming.location || '附近地区', now() - incoming.fetchedAt >= TTL) : null });
  }
  async function loadPair(force = false, refresh = false) {
    if (refresh && (!pairValue || pairValue.cityRefresh !== true)) return;
    const epoch = generation, serial = ++pairSerial;
    try {
      let result = await (refresh ? client.call('weather.refresh') : readingClient(client,force).call('weather.pair'));
      if (refresh && !result.ok && result.error.code === 'UNKNOWN_ACTION') result = await readingClient(client, true).call('weather.pair');
      if (!visible || epoch !== generation || serial !== pairSerial) return;
      if (!result.ok) throw Error(result.error.code === 'UNKNOWN_ACTION' ? '天气共享服务待更新。' : result.error.message);
      applyPair(result.data);
    } catch (error) {
      if (!visible || epoch !== generation || serial !== pairSerial) return;
      if (refresh && pairValue) { emit({ partnerWeatherError: error.message || '对方天气暂时没取到。' }); return; }
      sharingAvailable = false; shareVersion = null; pairValue = null;
      emit({ sharingAvailable: false, canShare: false, sharing: false, partnerWeather: null, partnerStatus: 'unavailable', sharingError: error.message || '暂时无法读取共享天气。' });
    }
  }
  async function saveSettings() {
    if (!pairValue || pairValue.cityRefresh !== true) return false;
    const epoch = generation;
    try {
      const result = await client.call('weather.configure', prefs);
      if (!visible || epoch !== generation) return false;
      if (!result.ok) throw Error(result.error.code === 'UNKNOWN_ACTION' ? '天气服务待更新，城市暂未同步。' : result.error.message);
      applyPair(result.data); settingsPending = false; write(); emit({ settingsError:'' }); return true;
    } catch (_) {
      if (visible && epoch === generation) { settingsPending = true; write(); emit({ settingsError:'城市设置暂未同步，已保留你的选择，下次刷新会重试。' }); }
      return false;
    }
  }
  async function restoreSettings() {
    if (settingsPending) { await saveSettings(); return; }
    const settings = pairValue && pairValue.settings;
    if (settings && ['city', 'location', 'off'].includes(settings.mode)) {
      if (JSON.stringify(prefs) !== JSON.stringify(settings)) { prefs = settings; saved = null; write(); render(); }
    } else if (prefs.mode !== 'off') await saveSettings();
  }
  async function setSharing(enabled,{automatic=false}={}) {
    if (!visible || sharingBusy) return false;
    const epoch = generation, serial = ++pairSerial;
    sharingBusy = true; emit({ sharingBusy: true, sharingError: '' });
    try {
      const result = await client.call('weather.sharing', { enabled,...(automatic ? {automatic:true} : {}) });
      if (!visible || epoch !== generation || serial !== pairSerial) return false;
      if (!result.ok) {
        if (!enabled && result.error.code === 'UNKNOWN_ACTION') { shareVersion = null; return true; }
        throw Error(result.error.code === 'UNKNOWN_ACTION' ? '天气共享服务待更新。' : result.error.message);
      }
      applyPair(result.data); if(!automatic)touch(platform);
      if (enabled) await load(false, true);
      return true;
    } catch (error) { if (visible && epoch === generation) emit({ sharingError: error.message || '共享设置未保存，请重试。' }); return false; }
    finally { if (visible && epoch === generation) { sharingBusy = false; emit({ sharingBusy: false }); flushPair(); } }
  }
  async function ensureDefaultSharing() {
    if(visible && ['city','location'].includes(prefs.mode) && prefs.city && defaultSharing && canShare && sharingAvailable && !shareVersion && !sharingBusy)return setSharing(true,{automatic:true});
    return false;
  }
  async function flushPair() {
    if (!visible || initializing === generation || sharingBusy || pairRefreshing || !pairDirty) return;
    pairDirty = false; pairRefreshing = true;
    try { await loadPair(); }
    finally { pairRefreshing = false; if (pairDirty) flushPair(); }
  }
  function watchPair() {
    if (updatesStop) updatesStop();
    updatesStop = subscribeUpdates ? subscribeUpdates(event => {
      if ((event.topics || []).some(topic => ['weather','profile','space'].includes(topic))) {
        pairDirty = true; flushPair();
      }
    }) : null;
  }
  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { if (visible) { if(pairValue)applyPair(pairValue);if(!autoRefresh){render(true);return;}load(); loadPair(true, true); schedule(); } }, TTL);
    if (timer && timer.unref) timer.unref();
  }
  return {
    async show() {
      visible = true; pairDirty = false; generation++; initializing = generation; searchGeneration++; pairSerial++; busy = false; sharingBusy = false; shareVersion = null; read(); emit({ ...initial });
      const epoch=generation; watchPair();
      // Location cache is rendered only after confirming permission.
      if (prefs.mode === 'city') render();
      await loadPair(true); if (!visible || epoch!==generation) return;await restoreSettings();if (!visible || epoch!==generation) return;await ensureDefaultSharing();if(!visible || epoch!==generation)return; initializing = false; flushPair(); schedule(); await Promise.all([load(), loadPair(true, true)]);if(visible && epoch===generation && pairAfterLocation){pairAfterLocation=false;await loadPair(true);}
    },
    hide() { visible = false; generation++; searchGeneration++; pairSerial++; busy = false; if (timer) clearTimeout(timer); if (updatesStop) updatesStop(); updatesStop = null; },
    async refresh() { const epoch = generation; await loadPair(true); if (!visible || epoch !== generation) return; await restoreSettings(); if (!visible || epoch !== generation) return; if(!await ensureDefaultSharing())await Promise.all([load(false, true), loadPair(true, true)]); else await loadPair(true, true);if(visible && epoch===generation && pairAfterLocation){pairAfterLocation=false;await loadPair(true);} },
    setSharing,
    async enableLocation() {
      if (!locationEnabled) { emit({ weatherError: '暂未开放定位，请选择城市查看天气。' }); return; }
      if (busy) return;
      generation++; searchGeneration++; prefs = { mode: 'location' }; saved = null; settingsPending = true; write(); emit({ weather: null, locationStatus:'', weatherLoading:true, searching: false, cities: [], cityError: '' }); touch(platform);
      const epoch = generation; busy = true; await saveSettings(); if (visible && epoch === generation) { busy = false; await load(true, true);if(visible && epoch===generation)await loadPair(true,true); }
    },
    async useCity(city) {
      let coords;
      try { coords = point(city); } catch (_) { return; }
      if (typeof city.name !== 'string' || !city.name) return;
      generation++;pairSerial++;sharingBusy=false; busy = false; prefs = { mode: 'city', city: { name: city.name.slice(0, 80), ...coords } }; saved = null; settingsPending = true; write();
      emit({ weather: null, locationStatus:'', weatherLoading:true, cities: [], cityError: '', searching: false,sharingBusy:false, locationDenied: false });
      touch(platform);
      const epoch=generation;await saveSettings();if(!visible || epoch!==generation)return;await loadPair();if(!visible || epoch!==generation)return;const loaded=await ensureDefaultSharing();if(!visible || epoch!==generation)return;
      if(!loaded)return load(false, true);
    },
    async disable() {
      generation++; searchGeneration++; busy = false; emit({ weatherLoading: false, searching: false });
      if (!await setSharing(false)) return false;
      prefs = { mode: 'off' }; saved = null; settingsPending = true; write(); await saveSettings(); emit({ weather: null, locationStatus:'', weatherError: '', locationDenied: false, cities: [], cityError: '' }); return true;
    },
    async searchCities(query) {
      if (typeof query !== 'string' || query.trim().length < 2) { searchGeneration++; emit({ searching: false, cities: [], cityError: '请输入至少两个字的城市名。' }); return; }
      const epoch = generation, search = ++searchGeneration;
      const active = () => visible && generation === epoch && searchGeneration === search;
      const text = query.trim().slice(0, 40);
      emit({ searching: true, cities: [], cityError: '' });
      try {
        const result = await client.call('weather.cities', { query: text });
        if (!active()) return;
        if (result.ok) {
          if (!result.data || !Array.isArray(result.data.items)) throw Error('城市搜索未完成，请重试。');
          emit({ cities: result.data.items, cityError: result.data.items.length ? '' : '没有找到，试试城市的英文名。' });
          return;
        }
        if ((result.error && result.error.code) !== 'UNKNOWN_ACTION') throw Error((result.error && result.error.message) || '城市搜索未完成，请重试。');
        // A stale deployment can still use the direct lookup when available.
        if (direct) {
          const items = await direct.cities(text);
          if (!active()) return;
          emit({ cities: items, cityError: items.length ? '' : '没有找到，试试城市的英文名。' });
          return;
        }
        throw Error('城市搜索服务待更新，稍后再试。');
      } catch (error) { if (active()) emit({ cityError: error.message || '城市搜索未完成，请重试。' }); }
      finally { if (active()) emit({ searching: false }); }
    }
  };
}
module.exports = { createWeatherWidget, describeWeather, validWeather, initial, TTL };
