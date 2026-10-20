const https = require('node:https');
const { DomainError } = require('./domain/errors.js');
const TTL = 30 * 60 * 1000;
function coordinates(data) {
  const { latitude, longitude } = data;
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
    throw new DomainError('INVALID_INPUT', '请选择有效的位置。');
  }
  // Weather needs an area, not a precise location. Never forward precise coordinates.
  return { latitude: Math.round(latitude * 10) / 10, longitude: Math.round(longitude * 10) / 10 };
}
function getJson(url) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { 'User-Agent': 'Piggymi/1.0' } }, response => {
      if (response.statusCode !== 200) { response.resume(); reject(Error('Weather upstream unavailable')); return; }
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; if (body.length > 128 * 1024) response.destroy(Error('Weather response too large')); });
      response.on('error', reject);
      response.on('end', () => { try { resolve(JSON.parse(body)); } catch (error) { reject(error); } });
    });
    const timer = setTimeout(() => request.destroy(Error('Weather timeout')), 7000);
    request.on('close', () => clearTimeout(timer));
    request.on('error', reject);
  });
}
function createWeatherService({ request = getJson, now = () => Date.now() } = {}) {
  const cache = new Map(), flights = new Map();
  async function cached(key, read) {
    const saved = cache.get(key);
    if (saved && now() - saved.at < TTL) return saved.value;
    if (flights.has(key)) return flights.get(key);
    const pending = Promise.resolve().then(async () => {
      try {
        const value = await read();
        cache.delete(key); cache.set(key, { at: now(), value });
        while (cache.size > 128) cache.delete(cache.keys().next().value);
        return value;
      } catch (error) {
        if (error instanceof DomainError) throw error;
        throw new DomainError('WEATHER_UNAVAILABLE', '天气暂时没取到，稍后可以重试。');
      } finally { flights.delete(key); }
    });
    flights.set(key, pending); return pending;
  }
  return {
    async call(action, data) {
      if(action==='weather.locate')return require('./weather-city.js').locate(data);
      if (action === 'weather.current') {
        const point = coordinates(data);
        return cached(`weather:${point.latitude}:${point.longitude}`, async () => {
          const url = new URL('https://api.open-meteo.com/v1/forecast');
          Object.entries({ ...point, current: 'temperature_2m,weather_code,is_day', timeformat: 'unixtime', forecast_days: 1 }).forEach(([key, value]) => url.searchParams.set(key, value));
          const result = await request(url.toString()), current = result.current;
          if (!current || !Number.isFinite(current.temperature_2m) || Math.abs(current.temperature_2m) > 100 || !Number.isInteger(current.weather_code) || ![0, 1].includes(current.is_day) || !Number.isFinite(current.time)) throw Error('Invalid weather response');
          return { temperature: current.temperature_2m, weatherCode: current.weather_code, isDay: current.is_day === 1, observedAt: current.time * 1000, fetchedAt: now() };
        });
      }
      if (action === 'weather.cities') {
        if (typeof data.query !== 'string' || data.query.trim().length < 2 || data.query.trim().length > 40) throw new DomainError('INVALID_INPUT', '请输入 2—40 个字的城市名称。');
        const query = data.query.trim();
        return cached(`city:${query}`, async () => {
          const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
          Object.entries({ name: query, count: 5, language: 'zh', format: 'json' }).forEach(([key, value]) => url.searchParams.set(key, value));
          const result = await request(url.toString());
          if (!result || (result.results !== undefined && !Array.isArray(result.results))) throw Error('Invalid city response');
          return { items: (result.results || []).slice(0, 5).filter(item => typeof item.name === 'string' && Number.isFinite(item.latitude) && Math.abs(item.latitude) <= 90 && Number.isFinite(item.longitude) && Math.abs(item.longitude) <= 180).map(item => ({
            id: String(item.id), name: item.name.slice(0, 80), detail: [item.admin1, item.country].filter(value => typeof value === 'string').join(' / ').slice(0, 160), ...coordinates(item)
          })) };
        });
      }
      throw new DomainError('UNKNOWN_ACTION', '这项操作尚未开放。');
    }
  };
}
module.exports = { createWeatherService, coordinates, getJson, TTL };
