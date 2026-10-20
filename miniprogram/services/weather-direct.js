// A direct Open-Meteo channel used when the cloud function has not been deployed yet.
// The cloud proxy stays the preferred path: it hides the upstream, shares one cache and
// never exposes coordinates to the client. This file is only a fallback so weather keeps
// working before `piggymiApi` is updated. It requires api.open-meteo.com and
// geocoding-api.open-meteo.com to be listed as request domains in the MP console.
const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const GEOCODING = 'https://geocoding-api.open-meteo.com/v1/search';
const TIMEOUT = 8000;
const TTL = 30 * 60 * 1000;
function round(value) { return Math.round(value * 10) / 10; }
function point(value) {
  if (!value || !Number.isFinite(value.latitude) || Math.abs(value.latitude) > 90 || !Number.isFinite(value.longitude) || Math.abs(value.longitude) > 180) throw Error('无效位置');
  return { latitude: round(value.latitude), longitude: round(value.longitude) };
}
function query(params) {
  return Object.keys(params).map(key => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`).join('&');
}
function send(platform, url) {
  return new Promise((resolve, reject) => {
    if (typeof platform.request !== 'function') { reject(Error('unsupported')); return; }
    platform.request({ url, method: 'GET', timeout: TIMEOUT, success: resolve, fail: reject });
  });
}
function body(response) {
  const value = response && response.data;
  if (response && Number.isFinite(response.statusCode) && response.statusCode !== 200) throw Error(`weather ${response.statusCode}`);
  return typeof value === 'string' ? JSON.parse(value) : value;
}
function createWeatherDirect({ platform, request = send, now = () => Date.now() } = {}) {
  return {
    async current(data) {
      const exact = point(data);
      const response = await request(platform, `${FORECAST}?${query({ latitude: exact.latitude, longitude: exact.longitude, current: 'temperature_2m,weather_code,is_day', timeformat: 'unixtime', forecast_days: 1 })}`);
      const result = body(response), current = result && result.current;
      if (!current || !Number.isFinite(current.temperature_2m) || Math.abs(current.temperature_2m) > 100 || !Number.isInteger(current.weather_code) || ![0, 1].includes(current.is_day) || !Number.isFinite(current.time)) throw Error('天气数据不完整，稍后可以重试。');
      return { temperature: current.temperature_2m, weatherCode: current.weather_code, isDay: current.is_day === 1, observedAt: current.time * 1000, fetchedAt: now() };
    },
    async cities(text) {
      const name = String(text || '').trim().slice(0, 40);
      if (name.length < 2) throw Error('请输入至少两个字的城市名。');
      const response = await request(platform, `${GEOCODING}?${query({ name, count: 5, language: 'zh', format: 'json' })}`);
      const result = body(response), items = (result && result.results) || [];
      if (!Array.isArray(items)) throw Error('城市搜索未完成，请重试。');
      return items.slice(0, 5).filter(item => item && typeof item.name === 'string' && Number.isFinite(item.latitude) && Math.abs(item.latitude) <= 90 && Number.isFinite(item.longitude) && Math.abs(item.longitude) <= 180).map(item => ({
        id: String(item.id), name: item.name.slice(0, 80), detail: [item.admin1, item.country].filter(value => typeof value === 'string').join(' / ').slice(0, 160), latitude: round(item.latitude), longitude: round(item.longitude)
      }));
    }
  };
}
module.exports = { createWeatherDirect, point, query, body, FORECAST, GEOCODING, TTL };
